"""Run TableTalk with python3 main.py, then open http://localhost:8000."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from functools import partial
from urllib.parse import urlparse, parse_qs
import argparse
import json
from bgg import BGGError, search_games


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        parsed = urlparse(self.path)
        if not parsed.path.startswith('/api/'):
            return super().do_GET()
        try:
            if parsed.path != '/api/bgg/search':
                raise BGGError('API route not found.', 404)
            params = parse_qs(parsed.query)
            try:
                page = int(params.get('page', ['0'])[0])
            except ValueError:
                raise BGGError('Invalid search page.', 400) from None
            result = search_games(params.get('q', [''])[0], page)
            self.send_json(200, result)
        except BGGError as error:
            self.send_json(error.status, {'error': str(error)})

    def send_json(self, status, data):
        payload = json.dumps(data).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(payload)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8000)
    args = parser.parse_args()
    server = ThreadingHTTPServer(('127.0.0.1', args.port), partial(Handler, directory=str(Path(__file__).parent / 'static')))
    print(f'TableTalk is ready at http://localhost:{args.port}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()
