"""SQLite accounts, expiring sessions, and versioned per-account collections."""
import hashlib
import json
from contextlib import closing
from pathlib import Path
import secrets
import sqlite3
import time

EMPTY = {'room': {'players': [], 'games': [], 'demo': False}, 'leagues': []}


def connect(path):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON')
    db.execute('PRAGMA busy_timeout=10000')
    return db


def initialize(path):
    with closing(connect(path)) as db:
        db.execute('PRAGMA journal_mode=WAL')
        db.executescript('''
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY, google_sub TEXT NOT NULL UNIQUE,
                email TEXT NOT NULL, name TEXT NOT NULL, created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id),
                csrf TEXT NOT NULL, nonce TEXT NOT NULL, expires_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
            CREATE TABLE IF NOT EXISTS collections (
                user_id INTEGER NOT NULL REFERENCES users(id),
                kind TEXT NOT NULL CHECK(kind IN ('room', 'leagues')),
                revision INTEGER NOT NULL DEFAULT 0, payload TEXT NOT NULL,
                PRIMARY KEY(user_id, kind)
            );
            PRAGMA user_version=1;
        ''')


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def new_session(db, user_id=None):
    token, csrf, nonce = (secrets.token_urlsafe(32) for _ in range(3))
    lifetime = 30 * 86400 if user_id is not None else 600
    db.execute('DELETE FROM sessions WHERE expires_at <= ?', (int(time.time()),))
    db.execute('INSERT INTO sessions VALUES (?, ?, ?, ?, ?)',
               (digest(token), user_id, csrf, nonce, int(time.time()) + lifetime))
    return token, lifetime


def read_collection(db, user_id, kind):
    row = db.execute('SELECT revision, payload FROM collections WHERE user_id=? AND kind=?',
                     (user_id, kind)).fetchone()
    return {'revision': row['revision'], 'value': json.loads(row['payload'])} if row else {'revision': 0, 'value': EMPTY[kind]}


def write_collection(db, user_id, kind, revision, value):
    # BEGIN IMMEDIATE serializes the revision check with the write across connections.
    db.execute('BEGIN IMMEDIATE')
    if read_collection(db, user_id, kind)['revision'] != revision:
        db.rollback()
        return None
    db.execute('''INSERT INTO collections VALUES (?, ?, ?, ?)
                  ON CONFLICT(user_id, kind) DO UPDATE SET
                  revision=excluded.revision, payload=excluded.payload''',
               (user_id, kind, revision + 1, json.dumps(value, allow_nan=False)))
    db.commit()
    return revision + 1
