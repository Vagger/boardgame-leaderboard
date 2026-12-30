"""Production routing checks; requires the production dependencies."""
import unittest

try:
    from wsgi import app
except ModuleNotFoundError as error:
    if error.name != 'flask':
        raise
    app = None


@unittest.skipIf(app is None, 'Install requirements.txt to check production routing')
class ProductionRoutesTest(unittest.TestCase):
    def test_routes_and_private_files(self):
        client = app.test_client()
        self.assertEqual(client.get('/api/health').json, {'status': 'ok'})
        with client.get('/') as response:
            self.assertIn(b'TableTalk', response.data)
        with client.get('/app.js') as response:
            self.assertEqual(response.status_code, 200)
        for path in ['/main.py', '/.env', '/../.env', '/%2e%2e/bgg.py', '/api/missing']:
            self.assertEqual(client.get(path).status_code, 404, path)
        response = client.get('/api/bgg/search?page=invalid')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.headers['Cache-Control'], 'no-store')
