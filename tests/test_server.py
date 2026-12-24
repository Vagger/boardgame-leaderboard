"""Smoke test the dependency-free web server and its served assets."""
import subprocess
import sys
import time
import unittest
from urllib.request import urlopen
from pathlib import Path


class ServerTest(unittest.TestCase):
    def test_assets(self):
        root = Path(__file__).resolve().parents[1]
        process = subprocess.Popen([sys.executable, str(root / 'main.py'), '--port', '18743'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for attempt in range(40):
                try:
                    response = urlopen('http://localhost:18743/', timeout=1)
                    break
                except OSError:
                    if attempt == 39:
                        raise
                    time.sleep(.05)
            self.assertIn(b'TableTalk', response.read())
            for asset, content_type in [('app.js', 'javascript'), ('theme.js', 'javascript'), ('league-games.js', 'javascript'), ('style.css', 'text/css'), ('avatars/boy-90s.png', 'image/png'), ('avatars/girl-90s.png', 'image/png'), ('avatars/boy-90s-hair.png', 'image/png'), ('avatars/girl-90s-hair.png', 'image/png')]:
                with urlopen('http://localhost:18743/' + asset) as result:
                    self.assertEqual(result.status, 200)
                    self.assertIn(content_type, result.headers['Content-Type'])
                    self.assertTrue(result.read())
        finally:
            process.terminate()
            process.wait(timeout=5)
