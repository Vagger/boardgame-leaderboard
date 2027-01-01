"""Validate stored snapshots without trusting browser-side validation."""
from datetime import date
import math

AVATAR_IDS = tuple(f'{gender}-{hair}' for gender in ('male', 'female')
                   for hair in ('brown', 'blond', 'ginger', 'black')) + tuple(f'friend-{i}' for i in range(1, 7)) + ('suzie', 'levon', 'norayr', 'nane', 'shai-hulud')
PARTICIPANT_COLORS = ('#f3c3c3', '#cfe9e3', '#d4e5f6', '#f8e4bc', '#f6d7df', '#dcd8f5',
                      '#dde0e4', '#b7bdc7', '#f5d0ad', '#efd8c9', '#c9e5e5', '#e3ebc9', '#f3d5ed')


def valid_color(value):
    return isinstance(value, str) and value in PARTICIPANT_COLORS


def valid_avatar(value):
    return isinstance(value, str) and value in AVATAR_IDS


def require(condition):
    if not condition:
        raise ValueError('Invalid game room or league data.')


def text(value, limit=100):
    return isinstance(value, str) and 0 < len(value.strip()) <= limit


def number(value, low, high):
    return type(value) in (int, float) and math.isfinite(value) and low <= value <= high


def day(value):
    if not isinstance(value, str) or len(value) != 10:
        return False
    try:
        return date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def records(value, limit):
    require(isinstance(value, list) and len(value) <= limit)
    require(all(isinstance(x, dict) and text(x.get('id'), 100) for x in value))
    require(len({x['id'] for x in value}) == len(value))


def players(value):
    records(value, 1000)
    for p in value:
        require(text(p.get('name'), 100))
        require(type(p.get('removed', False)) is bool)
        require(p.get('userId') is None or type(p['userId']) is int)
        require(p.get('sex') in (None, 'boy', 'girl'))
        require(p.get('gender') in (None, 'male', 'female'))
        require(p.get('avatarId') is None or valid_avatar(p['avatarId']))
        require(type(p.get('needsProfileSetup', False)) is bool)
        require(p.get('color') is None or valid_color(p['color']))
        require(p.get('hairColor') in (None, 'brown', 'blond', 'ginger', 'black'))
    return {p['id'] for p in value}


def validate(kind, value):
    if kind == 'room':
        require(isinstance(value, dict))
        ids = players(value.get('players'))
        games = value.get('games')
        records(games, 10000)
        require(type(value.get('demo', False)) is bool)
        for game in games:
            require(text(game.get('name'), 100) and day(game.get('date')))
            require(game.get('scoring') in ('high', 'low'))
            require(isinstance(game.get('notes', ''), str) and len(game.get('notes', '')) <= 240)
            scores = game.get('scores')
            require(isinstance(scores, list) and 2 <= len(scores) <= len(ids))
            require(all(isinstance(s, dict) and isinstance(s.get('playerId'), str) and s['playerId'] in ids and number(s.get('score'), -1e9, 1e9) for s in scores))
            require(len({s['playerId'] for s in scores}) == len(scores))
    else:
        records(value, 1000)
        for league in value:
            require(text(league.get('name'), 80) and day(league.get('endDate')))
            require(number(league.get('createdAt'), 0, 253402300799999))
            ids = players(league.get('participants', []))
            awards = league.get('snackAwards', [])
            records(awards, 10000)
            for award in awards:
                require(number(award.get('createdAt'), 0, 253402300799999))
                chosen = award.get('participantIds')
                require(isinstance(chosen, list) and 1 <= len(chosen) <= len(ids))
                require(all(isinstance(p, str) and p in ids for p in chosen))
                require(len(set(chosen)) == len(chosen))
            games = league.get('games', [])
            records(games, 10000)
            for game in games:
                require(text(game.get('name'), 100) and day(game.get('date')) and game['date'] <= league['endDate'])
                chosen = game.get('participantIds')
                require(isinstance(chosen, list) and len(chosen) >= 2)
                require(all(isinstance(p, str) and p in ids for p in chosen))
                require(len(set(chosen)) == len(chosen) and game.get('winnerId') in chosen)
                if game.get('source') == 'custom':
                    points = game.get('points')
                    require(number(points, 0, 1000000) and abs(points * 10000 - round(points * 10000)) < .00001)
                else:
                    require(game.get('source') in (None, 'bgg'))
                    require(isinstance(game.get('bggId'), str) and game['bggId'].isascii() and game['bggId'].isdigit())
                    require(number(game.get('complexity'), 1, 5))
