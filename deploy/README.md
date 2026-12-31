# DigitalOcean deployment

The production entry point is `wsgi:app` (Flask + Gunicorn). The original
`python3 main.py` remains available for dependency-free local development.
Signed-in accounts use Google login and SQLite. Signed-out use retains browser localStorage.

Layout:

- `/home/vaheek/tabletalk/app`: application release (no `.env`, `.git`, or IDE files)
- `/home/vaheek/tabletalk/venv`: Python dependencies
- `/home/vaheek/tabletalk/data`: persistent SQLite database and backups, outside releases
- `/home/vaheek/tabletalk/config.env`: optional server environment; mode 600

Install dependencies using `uv venv /home/vaheek/tabletalk/venv`, followed by
`uv pip install --python /home/vaheek/tabletalk/venv/bin/python -r requirements.txt`.

After installing Caddy using its official package instructions, run:

```sh
sudo install -m 644 /home/vaheek/tabletalk/app/deploy/tabletalk.service /etc/systemd/system/tabletalk.service
sudo install -m 644 /home/vaheek/tabletalk/app/deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl daemon-reload
sudo systemctl enable --now tabletalk
sudo systemctl reload caddy
```

These instructions assume a new Caddy installation. Merge the site block if
Caddy already serves other applications. Allow inbound TCP 80 and 443 through
both the OS firewall and DigitalOcean firewall without removing SSH access.

Change the DNS `games` record to an A record pointing to the VPS IPv4 address.
Remove obsolete records for this hostname, including an old AAAA record if
IPv6 is not configured. For initial certificate issuance, use Cloudflare's
DNS-only mode. Once HTTPS works, proxying can be enabled with Full (strict) TLS.

Verify `curl -fsS https://games.vahe.info/api/health` and the site in a browser.
Google login requires a configured Google web client ID. On the current VPS,
daily SQLite backups run at 03:00 UTC and retain 14 snapshots. Configure an
off-server copy separately to protect against loss of the VPS.


## Google sign-in configuration

Create a Google Auth Platform web client. Configure branding and the audience
(test users while in testing), and add `https://games.vahe.info` to **Authorized
JavaScript origins**. This implementation uses the JavaScript callback flow, so
no redirect URI or client secret is needed. It requests identity only, without
Drive, Calendar, or other API permissions.

In `/home/vaheek/tabletalk/config.env` (mode 600), set:

```ini
TABLETALK_DATABASE=/home/vaheek/tabletalk/data/tabletalk.sqlite3
APP_ORIGIN=https://games.vahe.info
GOOGLE_CLIENT_ID=YOUR_CLIENT_ID.apps.googleusercontent.com
```

Gunicorn reads these approved settings from `../config.env` through
`gunicorn.conf.py`, including on graceful reload. Alternatively set environment
variables directly; `TABLETALK_CONFIG` can select another configuration file.
Reload after changes with `kill -HUP "$(systemctl show --property MainPID --value tabletalk)"`
as the service user, or `sudo systemctl restart tabletalk`. Never put secrets or
SQLite databases in `docs/`. Without the client ID the website clearly offers
browser-only storage; Google login becomes available once configured.

Sessions use a Secure, HttpOnly, SameSite=Lax host-only cookie, expire after 30
days, and are revoked on sign-out. Login challenges expire after 10 minutes.
Mutation routes check both the exact Origin and a session-bound CSRF token.
Google tokens are verified by google-auth, including the audience and a
session-bound nonce. No identity token is retained in browser storage.

## SQLite layout and backups

The database contains users, hashed session identifiers, and two versioned JSON
collections per account (`room` and `leagues`). Keeping the existing game format
avoids a larger rewrite; transactions and revision checks protect whole-collection
saves. WAL mode and short transactions support this small single-server app.
Collections are capped at 2 MB per request. Future cross-account leagues will
need membership tables and explicit permissions.

Create a consistent backup with:

```sh
/home/vaheek/tabletalk/venv/bin/python /home/vaheek/tabletalk/app/backup.py /home/vaheek/tabletalk/data/tabletalk.sqlite3 /home/vaheek/tabletalk/data/backups
```

The helper checks integrity, uses private file permissions, and keeps the newest
14 snapshots. Schedule it daily using the service user's crontab. These backups
are on the same VPS; copy them off-server to survive VPS loss. No off-server
backup destination is configured automatically.

To restore: stop TableTalk, take a safety backup, replace the database with a
chosen backup, remove the stopped database's `-wal` and `-shm` sidecars, ensure
ownership is `vaheek` and mode is 600, then start TableTalk and verify your data.
Restoring a backup can also restore old sessions; clear the `sessions` table
before restarting if you need to force everyone to sign in again.

Run integration tests with the production environment:

```sh
/home/vaheek/tabletalk/venv/bin/python -m unittest discover -s tests
node --test tests/scoring.test.cjs
```

Google verification is mocked in integration tests; a real browser sign-in must
also be checked after the Google client ID is configured.

## BoardGameGeek search

Create a token for the approved application at https://boardgamegeek.com/applications.
Set `BGG_API_TOKEN` in `/home/vaheek/tabletalk/config.env` (mode 600), then gracefully
reload Gunicorn as described above. The token stays outside the release and static
files. Verify `/api/bgg/search?q=Wingspan` returns real previews and complexity
ratings. Search and detail responses are cached in the single worker for 15 minutes
and 24 hours respectively, bounded to 8 MiB and 256 entries; reloads clear this cache.
Manual game entry remains available. The footer uses BGG’s official logo from
https://boardgamegeek.com/image/7779581, linked to BoardGameGeek.
