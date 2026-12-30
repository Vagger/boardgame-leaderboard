"""Read approved deployment settings on startup and graceful HUP reloads."""
import os
from pathlib import Path

settings = Path(os.environ.get('TABLETALK_CONFIG', Path(__file__).resolve().parent.parent / 'config.env'))
allowed = {'TABLETALK_DATABASE', 'APP_ORIGIN', 'GOOGLE_CLIENT_ID', 'BGG_API_TOKEN'}
raw_env = []
if settings.is_file():
    for line in settings.read_text().splitlines():
        key, separator, value = line.strip().partition('=')
        if separator and key in allowed:
            raw_env.append(f'{key}={value.strip()}')
