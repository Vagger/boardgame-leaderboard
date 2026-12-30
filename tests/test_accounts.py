"""Integration tests with real SQLite and mocked Google verification only."""
import copy
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

import database
from backup import backup
try:
    from wsgi import app
except ModuleNotFoundError as error:
    if error.name not in ('flask', 'google'):
        raise
    app = None

ORIGIN = 'https://games.vahe.info'
ROOM = {'players':[{'id':'a', 'name':'Alex'}, {'id':'b', 'name':'Jamie'}], 'games':[], 'demo':False}
LEAGUES = [{'id':'l', 'name':'Friday', 'endDate':'2099-12-31', 'createdAt':1798630000000,
            'participants':[{'id':'a', 'name':'Alex'}, {'id':'b', 'name':'Jamie'}],
            'games':[{'id':'g', 'source':'custom', 'name':'Azul', 'date':'2026-12-30', 'points':2.5,
                      'participantIds':['a','b'], 'winnerId':'a'}]}]


@unittest.skipIf(app is None, 'Install requirements.txt for account integration tests')
class AccountTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = str(Path(self.temp.name) / 'tabletalk.sqlite3')
        self.previous = {k:app.config.get(k) for k in ('TESTING','DATABASE','GOOGLE_CLIENT_ID','APP_ORIGIN')}
        app.config.update(TESTING=True, DATABASE=self.path, GOOGLE_CLIENT_ID='test-client', APP_ORIGIN=ORIGIN)
        self.addCleanup(lambda: app.config.update(self.previous))
        self.client = app.test_client()

    def session(self, client=None):
        return (client or self.client).get('/api/session', base_url=ORIGIN).json

    def login(self, sub='google-a', client=None):
        client = client or self.client
        info = self.session(client)
        identity = {'sub':sub, 'email':sub+'@example.com', 'name':'Player', 'nonce':info['nonce']}
        with patch('accounts.id_token.verify_oauth2_token', return_value=identity) as verifier:
            response = client.post('/api/login/google', base_url=ORIGIN, json={'credential':'test-token'}, headers=self.headers(info))
            self.assertEqual(response.status_code, 200, response.json)
            self.assertEqual(verifier.call_args.args[2], 'test-client')
        return self.session(client)

    def headers(self, info):
        return {'Origin':ORIGIN, 'X-CSRF-Token':info['csrf']}

    def put(self, info, kind='room', value=None, revision=0, client=None):
        return (client or self.client).put('/api/data/'+kind, base_url=ORIGIN,
                 json={'revision':revision, 'value':ROOM if value is None else value}, headers=self.headers(info))

    def test_anonymous_access_and_cookie_flags(self):
        self.assertEqual(self.client.get('/api/data/room').status_code, 401)
        response = self.client.get('/api/session', base_url=ORIGIN)
        self.assertIsNone(response.json['user'])
        cookie = response.headers['Set-Cookie']
        for flag in ['__Host-tabletalk=', 'Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/']:
            self.assertIn(flag, cookie)
        self.assertNotIn('Domain=', cookie)

    def test_roundtrip_isolation_conflicts_and_reopen(self):
        info = self.login()
        self.assertEqual(self.put(info).status_code, 200)
        self.assertEqual(self.put(info, 'leagues', LEAGUES).status_code, 200)
        self.assertEqual(self.client.get('/api/data/room', base_url=ORIGIN).json['value'], ROOM)
        self.assertEqual(self.put(info).status_code, 409)
        other = app.test_client()
        other_info = self.login('google-b', other)
        self.assertEqual(other.get('/api/data/room', base_url=ORIGIN).json['value']['players'], [])
        self.assertEqual(self.put(other_info, value={'players':[], 'games':[]}, client=other).status_code, 200)
        # Fresh DB connection simulates process restart; both collections persist.
        with database.connect(self.path) as db:
            self.assertEqual(database.read_collection(db, info['user']['id'], 'leagues')['value'], LEAGUES)
            self.assertEqual(database.read_collection(db, info['user']['id'], 'room')['value'], ROOM)

    def test_csrf_and_origin_required(self):
        info = self.login()
        for headers in [{}, {'Origin':'https://evil.example', 'X-CSRF-Token':info['csrf']}, {'Origin':ORIGIN,'X-CSRF-Token':'wrong'}]:
            response = self.client.put('/api/data/room', base_url=ORIGIN, json={'revision':0,'value':ROOM}, headers=headers)
            self.assertEqual(response.status_code, 403)
        self.assertEqual(self.client.post('/api/logout', base_url=ORIGIN).status_code, 403)

    def test_google_rejection_nonce_and_config(self):
        info = self.session()
        with patch('accounts.id_token.verify_oauth2_token', side_effect=ValueError('invalid')):
            self.assertEqual(self.client.post('/api/login/google', base_url=ORIGIN, json={'credential':'bad'}, headers=self.headers(info)).status_code, 401)
        with patch('accounts.id_token.verify_oauth2_token', return_value={'sub':'a','nonce':'wrong'}):
            self.assertEqual(self.client.post('/api/login/google', base_url=ORIGIN, json={'credential':'bad'}, headers=self.headers(info)).status_code, 401)
        app.config['GOOGLE_CLIENT_ID'] = ''
        self.assertEqual(self.client.post('/api/login/google', base_url=ORIGIN, json={'credential':'bad'}, headers=self.headers(info)).status_code, 503)

    def test_rotation_logout_and_expiry(self):
        before = self.session()
        cookie = self.client.get_cookie('__Host-tabletalk', domain='games.vahe.info').value
        info = self.login()
        self.assertNotEqual(before['csrf'], info['csrf'])
        old = app.test_client()
        old.set_cookie('__Host-tabletalk', cookie, domain='games.vahe.info')
        self.assertEqual(old.get('/api/data/room', base_url=ORIGIN).status_code, 401)
        self.assertEqual(self.client.post('/api/logout', base_url=ORIGIN, json={}, headers=self.headers(info)).status_code, 200)
        self.assertEqual(self.client.get('/api/data/room', base_url=ORIGIN).status_code, 401)
        self.login()
        with database.connect(self.path) as db:
            db.execute('UPDATE sessions SET expires_at=?', (int(time.time())-1,))
        self.assertEqual(self.client.get('/api/data/room', base_url=ORIGIN).status_code, 401)

    def test_invalid_data_cannot_replace_saved_collection(self):
        info = self.login()
        self.assertEqual(self.put(info).status_code, 200)
        bad = copy.deepcopy(LEAGUES)
        bad[0]['games'][0]['winnerId'] = 'stranger'
        self.assertEqual(self.put(info, 'leagues', bad).status_code, 400)
        for value in [{'players':'wrong','games':[]}, {'players':[], 'games':[{}]}, {'players':[{'id':'x','name':'X','color':'red;bad'}], 'games':[]}]:
            self.assertEqual(self.put(info, value=value, revision=1).status_code, 400)
        self.assertEqual(self.client.get('/api/data/room', base_url=ORIGIN).json['value'], ROOM)

    def test_import_atomic_and_repeat_safe(self):
        info = self.login()
        bad = self.client.post('/api/import', base_url=ORIGIN, json={'room':ROOM,'leagues':[{}]}, headers=self.headers(info))
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(self.client.get('/api/data/room', base_url=ORIGIN).json['revision'], 0)
        response = self.client.post('/api/import', base_url=ORIGIN, json={'room':ROOM,'leagues':LEAGUES}, headers=self.headers(info))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.client.get('/api/data/leagues', base_url=ORIGIN).json['value'], LEAGUES)
        response = self.client.post('/api/import', base_url=ORIGIN, json={'room':ROOM,'leagues':[]}, headers=self.headers(info))
        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.client.get('/api/data/leagues', base_url=ORIGIN).json['value'], LEAGUES)

    def test_backup_restore(self):
        info = self.login()
        self.put(info)
        target = backup(self.path, Path(self.temp.name)/'backups')
        with database.connect(target) as db:
            self.assertEqual(database.read_collection(db, info['user']['id'], 'room')['value'], ROOM)
        self.assertEqual(target.stat().st_mode & 0o777, 0o600)
