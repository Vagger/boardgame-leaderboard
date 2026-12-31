"""Small server-side BoardGameGeek XML API2 adapter (no third-party packages)."""
import html
from collections import OrderedDict
import math
import os
from pathlib import Path
import re
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlparse
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET


class BGGError(Exception):
    def __init__(self, message, status=502):
        super().__init__(message)
        self.status = status


def token():
    value = os.environ.get('BGG_API_TOKEN', '').strip()
    if value:
        return value
    path = Path(__file__).parent / '.env'
    if path.exists():
        for line in path.read_text().splitlines():
            key, separator, value = line.strip().partition('=')
            if separator and key.strip() == 'BGG_API_TOKEN':
                return value.strip().strip('\"\'')
    return ''


_lock = threading.Lock()
_last_request = 0.0
_cache = OrderedDict()
_cache_bytes = 0
_cache_token = None
CACHE_MAX_BYTES = 8 * 1024 * 1024
CACHE_MAX_ENTRIES = 256
SEARCH_CACHE_SECONDS = 15 * 60
DETAIL_CACHE_SECONDS = 24 * 60 * 60


def request_xml(endpoint, **params):
    global _last_request, _cache_bytes, _cache_token
    secret = token()
    if not secret:
        raise BGGError('BoardGameGeek search needs an approved API token. Add BGG_API_TOKEN to the local .env file. See the README for setup.', 503)
    request = Request('https://boardgamegeek.com/xmlapi2/' + endpoint + '?' + urlencode(params),
                      headers={'Authorization': 'Bearer ' + secret, 'User-Agent': 'TableTalk/1.0', 'Accept': 'application/xml'})
    key = (endpoint, tuple(sorted(params.items())))
    try:
        with _lock:
            # Keep successful responses in this worker only. The lock also merges
            # simultaneous identical lookups into a single upstream request.
            if _cache_token != secret:
                _cache.clear()
                _cache_bytes = 0
                _cache_token = secret
            now = time.monotonic()
            for expired in [k for k, (expires, _) in _cache.items() if expires <= now]:
                _cache_bytes -= len(_cache.pop(expired)[1])
            if key in _cache:
                _cache.move_to_end(key)
                return ET.fromstring(_cache[key][1])
            time.sleep(max(0, 1.1 - (time.monotonic() - _last_request)))
            _last_request = time.monotonic()
            with urlopen(request, timeout=18) as response:
                if response.status == 202:
                    raise BGGError('BoardGameGeek is preparing these results. Please search again in a few seconds.', 503)
                data = response.read(4_000_001)
            if len(data) > 4_000_000:
                raise BGGError('BoardGameGeek returned too much data. Try a more specific game name.')
            root = ET.fromstring(data)
            if root.tag != 'items':
                raise BGGError('BoardGameGeek returned an unexpected response. Please try again.')
            ttl = SEARCH_CACHE_SECONDS if endpoint == 'search' else DETAIL_CACHE_SECONDS
            while _cache and (_cache_bytes + len(data) > CACHE_MAX_BYTES or len(_cache) >= CACHE_MAX_ENTRIES):
                _cache_bytes -= len(_cache.popitem(last=False)[1][1])
            if len(data) <= CACHE_MAX_BYTES:
                _cache[key] = (time.monotonic() + ttl, data)
                _cache_bytes += len(data)
            return root
    except HTTPError as error:
        if error.code in (401, 403):
            raise BGGError('BoardGameGeek rejected the API token. Check that your application is approved and the local token is correct.', 503) from None
        if error.code in (429, 500, 502, 503, 504):
            raise BGGError('BoardGameGeek is busy. Please try again in a few seconds.', 503) from None
        raise BGGError('BoardGameGeek could not complete this request. Please try again.') from None
    except (URLError, TimeoutError, OSError):
        raise BGGError('Could not reach BoardGameGeek. Check your connection and try again.', 503) from None
    except ET.ParseError:
        raise BGGError('BoardGameGeek returned unreadable game data. Please try again.') from None


def value(item, path):
    element = item.find(path)
    return element.get('value', '') if element is not None else ''


def game_preview(item):
    weight = value(item, 'statistics/ratings/averageweight')
    try:
        weight = float(weight)
        if not math.isfinite(weight) or not 1 <= weight <= 5:
            weight = None
    except (ValueError, TypeError):
        weight = None
    description = html.unescape(item.findtext('description', ''))
    description = re.sub(r'<[^>]*>', ' ', description)
    description = ' '.join(description.split())
    thumbnail = item.findtext('thumbnail', '')
    parsed = urlparse(thumbnail)
    if parsed.scheme != 'https' or not (parsed.hostname or '').endswith('.geekdo-images.com'):
        thumbnail = ''
    return {'bggId': item.get('id'), 'name': value(item, "name[@type='primary']") or value(item, 'name'),
            'year': value(item, 'yearpublished'), 'minPlayers': value(item, 'minplayers'),
            'maxPlayers': value(item, 'maxplayers'), 'playingTime': value(item, 'playingtime'),
            'description': description[:420] + ('…' if len(description) > 420 else ''),
            'thumbnail': thumbnail, 'complexity': weight,
            'url': 'https://boardgamegeek.com/boardgame/' + item.get('id', '')}


def search_games(query, page=0):
    query = query.strip()
    if not 2 <= len(query) <= 100:
        raise BGGError('Enter a game name between 2 and 100 characters.', 400)
    if not 0 <= page <= 200:
        raise BGGError('Invalid search page.', 400)
    root = request_xml('search', query=query, type='boardgame')
    matches = []
    seen = set()
    for item in root.findall('item'):
        identifier = item.get('id', '')
        if identifier.isdigit() and identifier not in seen:
            seen.add(identifier)
            matches.append(item)
    # Exact title matches first; retain BGG's order for other matches.
    matches.sort(key=lambda item: value(item, 'name').casefold() != query.casefold())
    batch = matches[page * 8:page * 8 + 8]
    if not batch:
        return {'games': [], 'hasMore': False, 'page': page}
    details = request_xml('thing', id=','.join(item.get('id') for item in batch), stats=1)
    by_id = {item.get('id'): game_preview(item) for item in details.findall('item') if item.get('type') == 'boardgame'}
    return {'games': [by_id[item.get('id')] for item in batch if item.get('id') in by_id],
            'hasMore': (page + 1) * 8 < len(matches), 'page': page}
