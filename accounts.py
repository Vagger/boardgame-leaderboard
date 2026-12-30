"""Google identity verification and opaque, server-side application sessions."""
import hmac
import json
import os
import time

from flask import Blueprint, abort, current_app, g, jsonify, request
from google.auth.exceptions import GoogleAuthError, TransportError
from google.auth.transport.requests import Request
from google.oauth2 import id_token

import database
from validation import validate

bp = Blueprint('accounts', __name__)
COOKIE = '__Host-tabletalk'


def register(app):
    app.config.setdefault('DATABASE', os.environ.get('TABLETALK_DATABASE', str(os.path.join(os.path.dirname(__file__), 'data', 'tabletalk.sqlite3'))))
    app.config.setdefault('GOOGLE_CLIENT_ID', os.environ.get('GOOGLE_CLIENT_ID', ''))
    app.config.setdefault('APP_ORIGIN', os.environ.get('APP_ORIGIN', 'https://games.vahe.info'))
    app.register_blueprint(bp)
    app.teardown_appcontext(close_db)


def db():
    if 'db' not in g:
        # Lazy initialization also allows isolated temporary databases in tests.
        database.initialize(current_app.config['DATABASE'])
        g.db = database.connect(current_app.config['DATABASE'])
    return g.db


def close_db(error=None):
    if 'db' in g:
        g.pop('db').close()


def session(required=False):
    token = request.cookies.get(COOKIE, '')
    row = db().execute('SELECT * FROM sessions WHERE token_hash=? AND expires_at>?',
                       (database.digest(token), int(time.time()))).fetchone() if token else None
    if required and (row is None or row['user_id'] is None):
        abort(401, 'Sign in to access your saved data.')
    return row


def check_csrf(row):
    if request.headers.get('Origin') != current_app.config['APP_ORIGIN'] or row is None or not hmac.compare_digest(request.headers.get('X-CSRF-Token', '').encode(), row['csrf'].encode()):
        abort(403, 'Session verification failed. Reload the page and try again.')


def cookie(response, token, lifetime):
    response.set_cookie(COOKIE, token, max_age=lifetime, secure=True, httponly=True, samesite='Lax', path='/')
    return response


@bp.get('/api/session')
def get_session():
    row = session()
    token = None
    if row is None:
        token, lifetime = database.new_session(db())
        db().commit()
        row = db().execute('SELECT * FROM sessions WHERE token_hash=?', (database.digest(token),)).fetchone()
    user = db().execute('SELECT id, name, email FROM users WHERE id=?', (row['user_id'],)).fetchone() if row['user_id'] else None
    response = jsonify(user=dict(user) if user else None, csrf=row['csrf'], nonce=row['nonce'], clientId=current_app.config['GOOGLE_CLIENT_ID'])
    return cookie(response, token, lifetime) if token else response


@bp.post('/api/login/google')
def login():
    row = session()
    check_csrf(row)
    client_id = current_app.config['GOOGLE_CLIENT_ID']
    if not client_id:
        abort(503, 'Google sign-in is awaiting configuration.')
    body = request.get_json()
    credential = body.get('credential') if isinstance(body, dict) else None
    if not isinstance(credential, str) or len(credential) > 16384:
        abort(400, 'Missing Google credential.')
    try:
        identity = id_token.verify_oauth2_token(credential, Request(), client_id)
    except TransportError:
        abort(503, 'Google verification is temporarily unavailable. Try again.')
    except (ValueError, GoogleAuthError):
        abort(401, 'Google sign-in could not be verified.')
    if not isinstance(identity.get('nonce'), str) or not hmac.compare_digest(identity['nonce'].encode(), row['nonce'].encode()):
        abort(401, 'Google sign-in expired. Reload and try again.')
    if not isinstance(identity.get('sub'), str) or not identity['sub']:
        abort(401, 'Google account identifier is missing.')
    with db():
        db().execute('''INSERT INTO users (google_sub, email, name, created_at) VALUES (?, ?, ?, ?)
                        ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email, name=excluded.name''',
                     (identity['sub'], str(identity.get('email', ''))[:320], str(identity.get('name', 'Player'))[:100], int(time.time())))
        user = db().execute('SELECT id FROM users WHERE google_sub=?', (identity['sub'],)).fetchone()
        # Consume the old session atomically; prevents reuse of a login nonce.
        deleted = db().execute('DELETE FROM sessions WHERE token_hash=?', (row['token_hash'],))
        if deleted.rowcount != 1:
            abort(401, 'Sign-in already used. Reload the page.')
        token, lifetime = database.new_session(db(), user['id'])
    return cookie(jsonify(ok=True), token, lifetime)


@bp.post('/api/logout')
def logout():
    row = session(required=True)
    check_csrf(row)
    with db():
        db().execute('DELETE FROM sessions WHERE token_hash=?', (row['token_hash'],))
    response = jsonify(ok=True)
    response.delete_cookie(COOKIE, secure=True, httponly=True, samesite='Lax', path='/')
    return response


@bp.route('/api/data/<kind>', methods=['GET', 'PUT'])
def collection(kind):
    row = session(required=True)
    if kind not in database.EMPTY:
        abort(404)
    if request.method == 'GET':
        return jsonify(database.read_collection(db(), row['user_id'], kind))
    check_csrf(row)
    body = request.get_json()
    if not isinstance(body, dict) or type(body.get('revision')) is not int or body['revision'] < 0:
        abort(400, 'Missing data revision.')
    try:
        json.dumps(body.get('value'), allow_nan=False)
        validate(kind, body.get('value'))
    except (ValueError, TypeError, OverflowError, KeyError, RecursionError):
        abort(400, 'Invalid game room or league data.')
    revision = database.write_collection(db(), row['user_id'], kind, body['revision'], body['value'])
    if revision is None:
        abort(409, 'Another tab saved newer data. Reload before editing again.')
    return jsonify(revision=revision)


@bp.post('/api/import')
def import_browser():
    row = session(required=True)
    check_csrf(row)
    body = request.get_json()
    try:
        if not isinstance(body, dict):
            raise ValueError()
        json.dumps(body, allow_nan=False)
        for kind in database.EMPTY:
            validate(kind, body.get(kind))
    except (ValueError, TypeError, OverflowError, KeyError, RecursionError):
        abort(400, 'Browser data could not be imported. The original copy is unchanged.')
    db().execute('BEGIN IMMEDIATE')
    current = {kind:database.read_collection(db(), row['user_id'], kind) for kind in database.EMPTY}
    room = current['room']['value']
    if room['players'] or room['games'] or current['leagues']['value']:
        db().rollback()
        abort(409, 'Import requires an empty account. Your existing data is unchanged.')
    with db():
        for kind in database.EMPTY:
            db().execute('''INSERT INTO collections VALUES (?, ?, ?, ?)
                            ON CONFLICT(user_id, kind) DO UPDATE SET
                            revision=excluded.revision, payload=excluded.payload''',
                         (row['user_id'], kind, current[kind]['revision'] + 1, json.dumps(body[kind], allow_nan=False)))
    return jsonify(ok=True)
