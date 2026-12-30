"""Production entry point. Run behind an HTTPS reverse proxy."""
from pathlib import Path

from flask import Flask, jsonify, request, send_from_directory

from bgg import BGGError, search_games
from accounts import register
from werkzeug.exceptions import HTTPException


STATIC = Path(__file__).resolve().parent / 'docs'
app = Flask(__name__, static_folder=None)
app.config['MAX_CONTENT_LENGTH'] = 2 * 1024 * 1024
register(app)


@app.errorhandler(HTTPException)
def http_error(error):
    return jsonify(error=error.description), error.code


@app.get('/api/health')
def health():
    return jsonify(status='ok')


@app.get('/api/bgg/search')
def bgg_search():
    try:
        try:
            page = int(request.args.get('page', '0'))
        except ValueError:
            raise BGGError('Invalid search page.', 400) from None
        return jsonify(search_games(request.args.get('q', ''), page))
    except BGGError as error:
        return jsonify(error=str(error)), error.status


@app.get('/')
def index():
    return send_from_directory(STATIC, 'index.html')


@app.get('/<path:filename>')
def asset(filename):
    if filename.startswith('api/') or any(part.startswith('.') for part in filename.split('/')):
        return jsonify(error='Not found.'), 404
    return send_from_directory(STATIC, filename)


@app.after_request
def response_headers(response):
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Referrer-Policy'] = 'strict-origin-when-cross-origin'
    if request.path.startswith('/api/'):
        response.headers['Cache-Control'] = 'no-store'
    return response
