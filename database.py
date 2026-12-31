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
            CREATE TABLE IF NOT EXISTS league_members (
                owner_id INTEGER NOT NULL REFERENCES users(id), league_id TEXT NOT NULL,
                user_id INTEGER NOT NULL REFERENCES users(id), participant_id TEXT NOT NULL,
                PRIMARY KEY(owner_id, league_id, user_id)
            );
            CREATE TABLE IF NOT EXISTS league_invites (
                token_hash TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id),
                league_id TEXT NOT NULL, expires_at INTEGER NOT NULL
            );
            PRAGMA user_version=2;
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


def own_collection(db, user_id, kind):
    row = db.execute('SELECT revision, payload FROM collections WHERE user_id=? AND kind=?',
                     (user_id, kind)).fetchone()
    result = {'revision': row['revision'], 'value': json.loads(row['payload'])} if row else {'revision': 0, 'value': json.loads(json.dumps(EMPTY[kind]))}
    # Normalize old snapshots on read; the next save persists the new field.
    groups = [result['value']['players']] if kind == 'room' else [l.get('participants', []) for l in result['value']]
    for group in groups:
        for participant in group:
            if 'sex' in participant:
                legacy = participant.pop('sex')
                if 'gender' not in participant and legacy in ('boy', 'girl'):
                    participant['gender'] = {'boy': 'male', 'girl': 'female'}[legacy]
    return result


def read_collection(db, user_id, kind):
    result = own_collection(db, user_id, kind)
    if kind == 'leagues':
        for member in db.execute('SELECT * FROM league_members WHERE user_id=? AND owner_id<>?', (user_id, user_id)):
            league = next((l for l in own_collection(db, member['owner_id'], kind)['value'] if l['id'] == member['league_id']), None)
            if league:
                result['value'].append({**league, 'id': f"shared:{member['owner_id']}:{league['id']}", 'readOnly': True})
    return result


def store_collection(db, user_id, kind, value):
    revision = own_collection(db, user_id, kind)['revision'] + 1
    db.execute('''INSERT INTO collections VALUES (?, ?, ?, ?)
                  ON CONFLICT(user_id, kind) DO UPDATE SET
                  revision=excluded.revision, payload=excluded.payload''',
               (user_id, kind, revision, json.dumps(value, allow_nan=False)))
    return revision


def store_leagues(db, owner_id, value):
    members = db.execute('SELECT * FROM league_members WHERE owner_id=?', (owner_id,)).fetchall()
    for member in members:
        league = next((l for l in value if l['id'] == member['league_id']), None)
        if not league or not any(p['id'] == member['participant_id'] and not p.get('removed') for p in league.get('participants', [])):
            db.execute('DELETE FROM league_members WHERE owner_id=? AND league_id=? AND user_id=?',
                       (owner_id, member['league_id'], member['user_id']))
    for user_id in {m['user_id'] for m in members} - {owner_id}:
        store_collection(db, user_id, 'leagues', own_collection(db, user_id, 'leagues')['value'])
    ids = {l['id'] for l in value}
    for invite in db.execute('SELECT * FROM league_invites WHERE owner_id=?', (owner_id,)).fetchall():
        if invite['league_id'] not in ids:
            db.execute('DELETE FROM league_invites WHERE token_hash=?', (invite['token_hash'],))
    return store_collection(db, owner_id, 'leagues', value)


def write_collection(db, user_id, kind, revision, value):
    db.execute('BEGIN IMMEDIATE')
    current = read_collection(db, user_id, kind)
    if current['revision'] != revision:
        db.rollback()
        return None
    try:
        if kind == 'leagues':
            shared = [l for l in current['value'] if l.get('readOnly')]
            if [l for l in value if l.get('readOnly')] != shared:
                raise PermissionError('Only the league owner can change this league.')
            value = [l for l in value if not l.get('readOnly')]
            if any(l['id'].startswith('shared:') for l in value):
                raise PermissionError('Invalid league identifier.')
            # Account links are created only by the membership endpoints.
            old = {l['id']: {p['id']: p.get('userId') for p in l.get('participants', [])} for l in own_collection(db, user_id, kind)['value']}
            if any(p.get('userId') != old.get(l['id'], {}).get(p['id']) for l in value for p in l.get('participants', [])):
                raise PermissionError('Use Add participant to link an account.')
            result = store_leagues(db, user_id, value)
        else:
            result = store_collection(db, user_id, kind, value)
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise
