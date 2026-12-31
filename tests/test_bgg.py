"""API adapter tests use fixtures, never substitute data in the running app."""
import io
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError
import xml.etree.ElementTree as ET
import bgg

SEARCH = '<items><item id="13" type="boardgame"><name value="Catan"/></item><item id="13" type="boardgame"><name value="CATAN"/></item><item id="99" type="boardgame"><name value="Catan Junior"/></item></items>'
DETAILS = '''<items><item id="13" type="boardgame"><name type="primary" value="Catan"/><yearpublished value="1995"/><minplayers value="3"/><maxplayers value="4"/><playingtime value="120"/><description>Trade &amp;amp; build. &amp;lt;p&amp;gt;Settle an island.&amp;lt;/p&amp;gt;</description><thumbnail>https://cf.geekdo-images.com/test.jpg</thumbnail><statistics><ratings><averageweight value="2.3217"/></ratings></statistics></item><item id="99" type="boardgame"><name type="primary" value="Catan Junior"/><statistics><ratings><averageweight value="0"/></ratings></statistics></item></items>'''


class BGGTest(unittest.TestCase):
    def setUp(self):
        bgg._cache.clear()
        bgg._cache_bytes = 0
        bgg._cache_token = None
        bgg._last_request = 0.0

    @patch('bgg.request_xml')
    def test_search_enriches_and_deduplicates(self, request):
        request.side_effect = [ET.fromstring(SEARCH), ET.fromstring(DETAILS)]
        result = bgg.search_games('Catan')
        self.assertEqual(len(result['games']), 2)
        game = result['games'][0]
        self.assertEqual(game['bggId'], '13')
        self.assertEqual(game['complexity'], 2.3217)
        self.assertEqual(game['description'], 'Trade & build. Settle an island.')
        self.assertEqual(game['minPlayers'], '3')
        self.assertIsNone(result['games'][1]['complexity'])
        self.assertFalse(result['hasMore'])
        request.assert_any_call('thing', id='13,99', stats=1)

    @patch('bgg.request_xml')
    def test_empty_and_paged_results(self, request):
        request.return_value = ET.fromstring('<items/>')
        self.assertEqual(bgg.search_games('No match')['games'], [])
        self.assertEqual(request.call_count, 1)
        search = '<items>' + ''.join('<item id="%s"><name value="Game"/></item>' % i for i in range(1, 11)) + '</items>'
        request.side_effect = [ET.fromstring(search), ET.fromstring('<items/>')]
        result = bgg.search_games('Game', 1)
        request.assert_called_with('thing', id='9,10', stats=1)
        self.assertFalse(result['hasMore'])

    def test_query_validation_and_missing_token(self):
        for query, page in [('a', 0), ('Catan', -1), ('x' * 101, 0)]:
            with self.assertRaises(bgg.BGGError) as error:
                bgg.search_games(query, page)
            self.assertEqual(error.exception.status, 400)
        with patch('bgg.token', return_value=''):
            with self.assertRaisesRegex(bgg.BGGError, 'approved API token'):
                bgg.request_xml('search', query='Catan')

    @patch('bgg.time.sleep')
    @patch('bgg.token', return_value='test-only-not-a-real-token')
    @patch('bgg.urlopen')
    def test_authorization_and_bad_upstream(self, fetch, token, sleep):
        response = fetch.return_value.__enter__.return_value
        response.status = 200
        response.read.return_value = b'<items/>'
        self.assertEqual(bgg.request_xml('search', query='Catan').tag, 'items')
        request = fetch.call_args[0][0]
        self.assertEqual(request.get_header('Authorization'), 'Bearer test-only-not-a-real-token')
        self.assertTrue(request.full_url.startswith('https://boardgamegeek.com/xmlapi2/search?'))
        for status in (401, 429, 503):
            bgg._cache.clear()
            bgg._cache_bytes = 0
            fetch.side_effect = HTTPError('https://boardgamegeek.com', status, 'Error', {}, io.BytesIO())
            with self.assertRaises(bgg.BGGError) as error:
                bgg.request_xml('search', query='Catan')
            self.assertEqual(error.exception.status, 503)
            self.assertNotIn('test-only-not-a-real-token', str(error.exception))
        fetch.side_effect = URLError('offline')
        with self.assertRaisesRegex(bgg.BGGError, 'Could not reach'):
            bgg.request_xml('search', query='Catan')

    @patch('bgg.time.sleep')
    @patch('bgg.token', return_value='test-only')
    @patch('bgg.urlopen')
    def test_queued_and_malformed_data(self, fetch, token, sleep):
        response = fetch.return_value.__enter__.return_value
        response.status = 202
        with self.assertRaisesRegex(bgg.BGGError, 'preparing'):
            bgg.request_xml('search', query='Catan')
        response.status = 200
        response.read.return_value = b'not xml'
        with self.assertRaisesRegex(bgg.BGGError, 'unreadable'):
            bgg.request_xml('search', query='Catan')

    @patch('bgg.time.sleep')
    @patch('bgg.time.monotonic', return_value=100)
    @patch('bgg.token', return_value='test-only')
    @patch('bgg.urlopen')
    def test_cache_reuses_results_expires_and_returns_independent_xml(self, fetch, token, now, sleep):
        response = fetch.return_value.__enter__.return_value
        response.status = 200
        response.read.return_value = b'<items><item id="13"/></items>'
        first = bgg.request_xml('search', query='Catan')
        first.clear()
        self.assertEqual(bgg.request_xml('search', query='Catan').find('item').get('id'), '13')
        self.assertEqual(fetch.call_count, 1)
        now.return_value = 100 + bgg.SEARCH_CACHE_SECONDS
        bgg.request_xml('search', query='Catan')
        self.assertEqual(fetch.call_count, 2)
        bgg.request_xml('thing', id='13', stats=1)
        now.return_value += bgg.SEARCH_CACHE_SECONDS
        bgg.request_xml('thing', stats=1, id='13')
        self.assertEqual(fetch.call_count, 3)
        token.return_value = 'replacement-test-token'
        bgg.request_xml('thing', id='13', stats=1)
        self.assertEqual(fetch.call_count, 4)
        now.return_value += bgg.DETAIL_CACHE_SECONDS
        bgg.request_xml('thing', id='13', stats=1)
        self.assertEqual(fetch.call_count, 5)

    @patch('bgg.time.sleep')
    @patch('bgg.token', return_value='test-only')
    @patch('bgg.urlopen')
    def test_cache_is_bounded_and_does_not_cache_upstream_errors(self, fetch, token, sleep):
        response = fetch.return_value.__enter__.return_value
        response.status = 202
        for _ in range(2):
            with self.assertRaises(bgg.BGGError):
                bgg.request_xml('search', query='Catan')
        self.assertEqual(fetch.call_count, 2)
        self.assertEqual(len(bgg._cache), 0)
        response.status = 200
        response.read.return_value = b'<items/>'
        with patch('bgg.CACHE_MAX_BYTES', 8), patch('bgg.CACHE_MAX_ENTRIES', 1):
            bgg.request_xml('search', query='Catan')
            bgg.request_xml('search', query='Azul')
            self.assertEqual(len(bgg._cache), 1)
            self.assertEqual(bgg._cache_bytes, 8)
            bgg.request_xml('search', query='Catan')
            self.assertEqual(fetch.call_count, 5)

    def test_invalid_complexity_and_untrusted_thumbnail(self):
        for weight in ('NaN', 'inf', '0', '6'):
            item = ET.fromstring('<item id="1"><thumbnail>https://example.com/x.png</thumbnail><statistics><ratings><averageweight value="%s"/></ratings></statistics></item>' % weight)
            game = bgg.game_preview(item)
            self.assertIsNone(game['complexity'])
            self.assertEqual(game['thumbnail'], '')
