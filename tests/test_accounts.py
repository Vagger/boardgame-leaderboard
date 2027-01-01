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

    def post(self, info, path, body=None, client=None):
        return (client or self.client).post(path, base_url=ORIGIN, json=body or {}, headers=self.headers(info))

    def test_invite_acceptance_sharing_permissions_and_removal(self):
        owner = self.login()
        self.put(owner, 'leagues', LEAGUES)
        created = self.post(owner, '/api/leagues/l/invites')
        self.assertEqual(created.status_code, 200)
        token = created.json['url'].split('#invite=')[1]
        path = '/api/invites/' + token + '/accept'
        guest = app.test_client()
        self.assertEqual(guest.get('/api/invites/' + token, base_url=ORIGIN).status_code, 401)
        self.assertEqual(guest.post(path, base_url=ORIGIN).status_code, 401)
        member = self.login('member', guest)
        preview = guest.get('/api/invites/' + token, base_url=ORIGIN)
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.json, {'name': 'Friday'})
        self.assertEqual(guest.get('/api/data/leagues', base_url=ORIGIN).json['value'], [])
        self.assertEqual(guest.get('/api/invites/invalid', base_url=ORIGIN).status_code, 404)
        self.assertEqual(guest.post(path, base_url=ORIGIN).status_code, 403)
        self.assertEqual(self.post(member, path, {'gender':'female', 'avatarId':'female-brown'}, client=guest).status_code, 200)
        self.assertEqual(self.post(member, path, {'gender':'female', 'avatarId':'female-brown'}, client=guest).status_code, 200)
        shared = guest.get('/api/data/leagues', base_url=ORIGIN).json
        self.assertEqual(len(shared['value']), 1)
        self.assertTrue(shared['value'][0]['readOnly'])
        league = self.client.get('/api/data/leagues', base_url=ORIGIN).json
        participants = league['value'][0]['participants']
        linked = [p for p in participants if p.get('userId') == member['user']['id']]
        self.assertEqual(len(linked), 1)
        changed = copy.deepcopy(shared['value'])
        changed[0]['name'] = 'Hijacked'
        self.assertEqual(self.put(member, 'leagues', changed, shared['revision'], guest).status_code, 403)
        self.assertEqual(self.post(member, '/api/leagues/l/invites', client=guest).status_code, 404)
        # Members can create their own leagues while retaining their shared view.
        self.assertEqual(self.put(member, 'leagues', shared['value'] + [{**LEAGUES[0], 'id':'mine'}], shared['revision'], guest).status_code, 200)
        linked[0]['removed'] = True
        self.assertEqual(self.put(owner, 'leagues', league['value'], league['revision']).status_code, 200)
        member_leagues = guest.get('/api/data/leagues', base_url=ORIGIN).json['value']
        self.assertEqual([l['id'] for l in member_leagues], ['mine'])
        # Acceptance after removal creates one fresh active participant.
        self.assertEqual(self.post(member, path, {'gender':'female', 'avatarId':'female-brown'}, client=guest).status_code, 200)
        league = self.client.get('/api/data/leagues', base_url=ORIGIN).json
        self.assertEqual(sum(not p.get('removed') and p.get('userId') == member['user']['id'] for p in league['value'][0]['participants']), 1)
        self.assertEqual(self.put(owner, 'leagues', [], league['revision']).status_code, 200)
        self.assertEqual(self.post(member, path, {'gender':'female', 'avatarId':'female-brown'}, client=guest).status_code, 404)
        self.assertEqual(len(guest.get('/api/data/leagues', base_url=ORIGIN).json['value']), 1)

    def test_account_suggestions_addition_and_invite_expiry(self):
        owner = self.login()
        other = app.test_client()
        member = self.login('other', other)
        self.put(owner, 'leagues', LEAGUES)
        results = self.client.get('/api/users?q=Play', base_url=ORIGIN)
        self.assertEqual(results.status_code, 200)
        self.assertEqual(set(results.json['users'][0]), {'id', 'name'})
        self.assertEqual(app.test_client().get('/api/users?q=Play', base_url=ORIGIN).status_code, 401)
        self.assertEqual(self.client.get('/api/users?q=P', base_url=ORIGIN).json['users'], [])
        path = '/api/leagues/l/participants'
        self.assertEqual(self.post(owner, path, {'userId':member['user']['id'], 'gender':'female', 'avatarId':'female-brown'}).status_code, 200)
        self.assertEqual(len(other.get('/api/data/leagues', base_url=ORIGIN).json['value']), 1)
        # The owner's old revision must not overwrite a concurrently added member.
        self.assertEqual(self.put(owner, 'leagues', LEAGUES, 1).status_code, 409)
        token = self.post(owner, '/api/leagues/l/invites').json['url'].split('#invite=')[1]
        with database.connect(self.path) as db:
            db.execute('UPDATE league_invites SET expires_at=0')
        self.assertEqual(other.get('/api/invites/' + token, base_url=ORIGIN).status_code, 404)
        self.assertEqual(self.post(member, '/api/invites/'+token+'/accept', {'gender':'male', 'avatarId':'male-brown'}, client=other).status_code, 404)
        saved = self.client.get('/api/data/leagues', base_url=ORIGIN).json
        forged = copy.deepcopy(saved['value'])
        forged[0]['participants'][0]['userId'] = member['user']['id']
        self.assertEqual(self.put(owner, 'leagues', forged, saved['revision']).status_code, 403)

    def test_invited_member_chooses_and_updates_own_gender(self):
        owner = self.login()
        self.put(owner, 'leagues', LEAGUES)
        token = self.post(owner, '/api/leagues/l/invites').json['url'].split('#invite=')[1]
        guest = app.test_client()
        member = self.login('member', guest)
        path = '/api/invites/' + token + '/accept'
        for body in ({}, {'gender':'boy'}, {'gender':'other'}, {'gender':['male']}):
            self.assertEqual(self.post(member, path, body, guest).status_code, 400)
        self.assertEqual(guest.get('/api/data/leagues', base_url=ORIGIN).json['value'], [])
        self.assertEqual(self.post(member, path, {'gender':'female', 'avatarId':'female-brown'}, guest).status_code, 200)
        shared = guest.get('/api/data/leagues', base_url=ORIGIN).json
        linked = next(p for p in shared['value'][0]['participants'] if p.get('userId') == member['user']['id'])
        self.assertEqual(linked['gender'], 'female')
        update = '/api/leagues/shared:1:l/participant/gender'
        old = self.client.get('/api/data/leagues', base_url=ORIGIN).json
        self.assertEqual(guest.post(update, base_url=ORIGIN, json={'gender':'male', 'avatarId':'male-brown'}).status_code, 403)
        stranger = app.test_client()
        stranger_info = self.login('stranger', stranger)
        self.assertEqual(self.post(stranger_info, update, {'gender':'male', 'avatarId':'male-brown'}, stranger).status_code, 404)
        self.assertEqual(self.post(member, update, {'gender':'girl'}, guest).status_code, 400)
        self.assertEqual(self.post(member, update, {'gender':'male', 'participantId':'a'}, guest).status_code, 200)
        current = self.client.get('/api/data/leagues', base_url=ORIGIN).json
        participants = current['value'][0]['participants']
        self.assertNotIn('gender', participants[0])
        self.assertEqual(next(p for p in participants if p['id'] == linked['id'])['gender'], 'male')
        self.assertEqual(self.put(owner, 'leagues', old['value'], old['revision']).status_code, 409)
        self.assertEqual(self.put(member, 'leagues', shared['value'], shared['revision'], guest).status_code, 409)
        # A fresh session reads the saved choice; removed members lose edit access.
        self.assertEqual(guest.get('/api/data/leagues', base_url=ORIGIN).json['value'][0]['participants'][-1]['gender'], 'male')
        participants[-1]['removed'] = True
        self.assertEqual(self.put(owner, 'leagues', current['value'], current['revision']).status_code, 200)
        self.assertEqual(self.post(member, update, {'gender':'female', 'avatarId':'female-brown'}, guest).status_code, 404)

    def test_legacy_avatar_choices_are_preserved_and_gender_is_validated(self):
        owner = self.login()
        legacy = copy.deepcopy(LEAGUES)
        legacy[0]['participants'][0].update(sex='boy', hairColor='ginger', color='#cfe9e3')
        legacy[0]['participants'][1]['sex'] = 'girl'
        self.assertEqual(self.put(owner, 'leagues', legacy).status_code, 200)
        saved = self.client.get('/api/data/leagues', base_url=ORIGIN).json
        first, second = saved['value'][0]['participants']
        self.assertEqual((first['gender'], second['gender']), ('male', 'female'))
        self.assertNotIn('sex', first)
        self.assertEqual((first['hairColor'], first['color']), ('ginger', '#cfe9e3'))
        first['gender'] = 'boy'
        self.assertEqual(self.put(owner, 'leagues', saved['value'], saved['revision']).status_code, 400)

    def test_gender_changes_are_blocked_after_league_ends(self):
        owner = self.login()
        guest = app.test_client()
        member = self.login('member', guest)
        self.put(owner, 'leagues', LEAGUES)
        self.post(owner, '/api/leagues/l/participants', {'userId':member['user']['id'], 'gender':'male', 'avatarId':'male-brown'})
        saved = self.client.get('/api/data/leagues', base_url=ORIGIN).json
        saved['value'][0]['games'] = []
        saved['value'][0]['endDate'] = '2000-01-01'
        self.assertEqual(self.put(owner, 'leagues', saved['value'], saved['revision']).status_code, 200)
        self.assertEqual(self.post(member, '/api/leagues/shared:1:l/participant/gender', {'gender':'female', 'avatarId':'female-brown'}, guest).status_code, 400)

    def test_create_league_automatically_adds_authenticated_creator(self):
        owner = self.login()
        response = self.post(owner, '/api/leagues', {'name':'  Friday Night  ', 'endDate':'2099-12-31',
                                                   'userId':999, 'participants':[{'id':'forged'}]})
        self.assertEqual(response.status_code, 201, response.json)
        league_id = response.json['leagueId']
        saved = self.client.get('/api/data/leagues', base_url=ORIGIN).json
        self.assertEqual(len(saved['value']), 1)
        league = saved['value'][0]
        self.assertEqual(league['name'], 'Friday Night')
        self.assertEqual(league['id'], league_id)
        self.assertNotIn('readOnly', league)
        self.assertEqual(len(league['participants']), 1)
        creator = league['participants'][0]
        self.assertEqual((creator['name'], creator['userId']), ('Player', owner['user']['id']))
        with database.connect(self.path) as db:
            membership = db.execute('SELECT * FROM league_members WHERE league_id=?', (league_id,)).fetchone()
            self.assertEqual(membership['participant_id'], creator['id'])
            self.assertEqual(membership['owner_id'], owner['user']['id'])
        # The creator can customize themselves, and adding their account again is idempotent.
        self.assertEqual(self.post(owner, '/api/leagues/'+league_id+'/participant/gender', {'gender':'female', 'avatarId':'female-brown'}).status_code, 200)
        self.assertEqual(self.post(owner, '/api/leagues/'+league_id+'/participants',
                                   {'userId':owner['user']['id'], 'gender':'female', 'avatarId':'female-brown'}).status_code, 200)
        again = self.client.get('/api/data/leagues', base_url=ORIGIN).json
        self.assertEqual(len(again['value']), 1)
        self.assertEqual(len(again['value'][0]['participants']), 1)
        self.assertEqual(again['value'][0]['participants'][0]['gender'], 'female')
        # Later saves preserve the creator's account link; no extra participant is added.
        self.assertEqual(self.put(owner, 'leagues', again['value'], again['revision']).status_code, 200)
        self.assertEqual(self.post(owner, '/api/leagues', {'name':'Second', 'endDate':'2099-12-31'}).status_code, 201)
        leagues = self.client.get('/api/data/leagues', base_url=ORIGIN).json['value']
        self.assertEqual(len(leagues), 2)
        self.assertTrue(all(len(l['participants']) == 1 for l in leagues))
        self.assertNotEqual(leagues[0]['participants'][0]['id'], leagues[1]['participants'][0]['id'])

    def test_create_league_requires_login_csrf_and_valid_fields(self):
        path = '/api/leagues'
        body = {'name':'Friday', 'endDate':'2099-12-31'}
        self.assertEqual(self.post(self.session(), path, body).status_code, 401)
        owner = self.login()
        self.assertEqual(self.client.post(path, base_url=ORIGIN, json=body).status_code, 403)
        for invalid in ({}, {'name':' ', 'endDate':'2099-12-31'}, {'name':'x'*81, 'endDate':'2099-12-31'},
                        {'name':42, 'endDate':'2099-12-31'}, {'name':'Friday', 'endDate':'2000-01-01'},
                        {'name':'Friday', 'endDate':'2099-02-30'}, {'name':'Friday', 'endDate':None}):
            self.assertEqual(self.post(owner, path, invalid).status_code, 400)
        self.assertEqual(self.client.get('/api/data/leagues', base_url=ORIGIN).json['value'], [])

    def test_snack_awards_persist_and_members_cannot_change_them(self):
        owner = self.login()
        self.put(owner, 'leagues', LEAGUES)
        guest = app.test_client()
        member = self.login('snack-member', guest)
        token = self.post(owner, '/api/leagues/l/invites').json['url'].split('#invite=')[1]
        self.post(member, '/api/invites/'+token+'/accept', {'gender':'male', 'avatarId':'male-brown'}, guest)
        saved = self.client.get('/api/data/leagues', base_url=ORIGIN).json
        award = {'id':'snacks-1', 'participantIds':['a','b'], 'createdAt':1798630000000}
        saved['value'][0]['snackAwards'] = [award]
        self.assertEqual(self.put(owner, 'leagues', saved['value'], saved['revision']).status_code, 200)
        shared = guest.get('/api/data/leagues', base_url=ORIGIN).json
        self.assertEqual(shared['value'][0]['snackAwards'], [award])
        shared['value'][0]['snackAwards'][0]['participantIds'] = [shared['value'][0]['participants'][-1]['id']]
        self.assertEqual(self.put(member, 'leagues', shared['value'], shared['revision'], guest).status_code, 403)
        current = self.client.get('/api/data/leagues', base_url=ORIGIN).json
        self.assertEqual(current['value'][0]['snackAwards'], [award])
        current['value'][0]['snackAwards'] = []
        self.assertEqual(self.put(owner, 'leagues', current['value'], current['revision']).status_code, 200)
        self.assertEqual(guest.get('/api/data/leagues', base_url=ORIGIN).json['value'][0]['snackAwards'], [])

    def test_invalid_snack_awards_do_not_replace_saved_data(self):
        owner = self.login()
        self.put(owner, 'leagues', LEAGUES)
        award = {'id':'snacks', 'participantIds':['a','b'], 'createdAt':1798630000000}
        bad_awards = [None, {}, [None], [{**award, 'participantIds':[]}],
                      [{**award, 'participantIds':['a','a']}], [{**award, 'participantIds':['outside']}],
                      [{**award, 'participantIds':[{}]}], [{**award, 'createdAt':-1}],
                      [{**award, 'createdAt':True}], [award, award]]
        for awards in bad_awards:
            bad = copy.deepcopy(LEAGUES)
            bad[0]['snackAwards'] = awards
            self.assertEqual(self.put(owner, 'leagues', bad, 1).status_code, 400)
        self.assertEqual(self.client.get('/api/data/leagues', base_url=ORIGIN).json['value'], LEAGUES)

    def test_invited_avatar_choice_and_profile_permissions(self):
        owner = self.login()
        self.put(owner, 'leagues', LEAGUES)
        token = self.post(owner, '/api/leagues/l/invites').json['url'].split('#invite=')[1]
        guest = app.test_client()
        member = self.login('avatar-member', guest)
        accept = '/api/invites/'+token+'/accept'
        for avatar in (None, 'https://example.com/a.png', '../../secret', [], 'unknown'):
            self.assertEqual(self.post(member, accept, {'gender':'male','avatarId':avatar}, guest).status_code, 400)
        self.assertEqual(self.post(member, accept, {'gender':'female','avatarId':'shai-hulud'}, guest).status_code, 200)
        shared = guest.get('/api/data/leagues', base_url=ORIGIN).json
        self.assertEqual(shared['value'][0]['participants'][-1]['avatarId'], 'shai-hulud')
        profile = '/api/leagues/shared:1:l/participant/profile'
        self.assertEqual(guest.post(profile, base_url=ORIGIN, json={'gender':'male','avatarId':'friend-1'}).status_code, 403)
        self.assertEqual(self.post(owner, profile, {'gender':'male','avatarId':'friend-1'}).status_code, 404)
        self.assertEqual(self.post(member, profile, {'gender':'male','avatarId':'../bad'}, guest).status_code, 400)
        self.assertEqual(self.post(member, profile, {'gender':'male','avatarId':'friend-3','participantId':'a'}, guest).status_code, 200)
        saved = self.client.get('/api/data/leagues', base_url=ORIGIN).json
        self.assertNotIn('avatarId', saved['value'][0]['participants'][0])
        self.assertEqual(saved['value'][0]['participants'][-1]['avatarId'], 'friend-3')
        self.assertEqual(self.put(member, 'leagues', shared['value'], shared['revision'], guest).status_code, 409)

    def test_added_account_requires_self_profile_confirmation(self):
        owner = self.login()
        guest = app.test_client()
        member = self.login('added-avatar-member', guest)
        self.put(owner, 'leagues', LEAGUES)
        self.assertEqual(self.post(owner, '/api/leagues/l/participants',
                                   {'userId':member['user']['id'],'gender':'male','avatarId':'friend-1'}).status_code, 200)
        before = guest.get('/api/data/leagues', base_url=ORIGIN).json
        self.assertTrue(before['value'][0]['participants'][-1]['needsProfileSetup'])
        self.assertEqual(self.post(member, '/api/leagues/shared:1:l/participant/profile',
                                   {'gender':'female','avatarId':'friend-6'}, guest).status_code, 200)
        saved = guest.get('/api/data/leagues', base_url=ORIGIN).json
        self.assertEqual(saved['value'][0]['participants'][-1]['avatarId'], 'friend-6')
        self.assertNotIn('needsProfileSetup', saved['value'][0]['participants'][-1])
        # Collections also reject arbitrary avatar paths, even for the owner.
        owned = self.client.get('/api/data/leagues', base_url=ORIGIN).json
        owned['value'][0]['participants'][0]['avatarId'] = '../../bad'
        self.assertEqual(self.put(owner, 'leagues', owned['value'], owned['revision']).status_code, 400)

    def test_members_choose_colors_and_preserve_them_across_profile_updates(self):
        owner = self.login()
        self.put(owner, 'leagues', LEAGUES)
        guest = app.test_client()
        member = self.login('color-member', guest)
        token = self.post(owner, '/api/leagues/l/invites').json['url'].split('#invite=')[1]
        accept = '/api/invites/'+token+'/accept'
        profile = {'gender':'female','avatarId':'friend-6','color':'#f3c3c3'}
        for color in ('red;bad', '#000000', None, [], 'url(https://example.com)'):
            self.assertEqual(self.post(member, accept, {**profile, 'color':color}, guest).status_code, 400)
        self.assertEqual(self.post(member, accept, profile, guest).status_code, 200)
        shared = guest.get('/api/data/leagues', base_url=ORIGIN).json
        self.assertEqual(shared['value'][0]['participants'][-1]['color'], '#f3c3c3')
        update = '/api/leagues/shared:1:l/participant/profile'
        self.assertEqual(self.post(member, update, {**profile, 'color':'#b7bdc7','participantId':'a'}, guest).status_code, 200)
        saved = self.client.get('/api/data/leagues', base_url=ORIGIN).json
        self.assertEqual(saved['value'][0]['participants'][-1]['color'], '#b7bdc7')
        self.assertNotIn('color', saved['value'][0]['participants'][0])
        self.assertEqual(self.put(member, 'leagues', shared['value'], shared['revision'], guest).status_code, 409)
        self.assertEqual(self.post(owner, update, profile).status_code, 404)
        self.assertEqual(self.post(member, update, {**profile,'color':'bad'}, guest).status_code, 400)
        # Older clients that omit color preserve the saved favorite.
        self.assertEqual(self.post(member, update, {'gender':'female','avatarId':'female-brown'}, guest).status_code, 200)
        self.assertEqual(guest.get('/api/data/leagues', base_url=ORIGIN).json['value'][0]['participants'][-1]['color'], '#b7bdc7')
        current = guest.get('/api/data/leagues', base_url=ORIGIN).json
        current['value'][0]['participants'][-1]['color'] = '#f5d0ad'
        self.assertEqual(self.put(member, 'leagues', current['value'], current['revision'], guest).status_code, 403)

    def test_new_palette_colors_are_validated_in_saved_collections(self):
        from validation import PARTICIPANT_COLORS
        owner = self.login()
        value = copy.deepcopy(LEAGUES)
        for revision, color in enumerate(PARTICIPANT_COLORS):
            value[0]['participants'][0]['color'] = color
            self.assertEqual(self.put(owner, 'leagues', value, revision).status_code, 200)
        self.assertEqual(self.client.get('/api/data/leagues', base_url=ORIGIN).json['value'], value)
        value[0]['participants'][0]['color'] = 'red; background:url(bad)'
        self.assertEqual(self.put(owner, 'leagues', value, len(PARTICIPANT_COLORS)).status_code, 400)
