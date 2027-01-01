# TableTalk

A small, responsive board game scorekeeper for your group.

## Run

For browser-local development, Python 3.9+ is all you need. The account backend additionally requires `requirements.txt`; production runs on Python 3.12.

```sh
python3 main.py
```

Open http://localhost:8000. Use `python3 main.py --port 8080` for a different port.

## Leagues

On Overview, choose **Create league**, enter a name and an end date, then save. Leagues survive refresh; signed-in leagues also load on other devices. The end date includes the entire selected day in local time; past leagues display as ended. Click a league card to open its dedicated page and add named participants, choosing a gender (Male or Female), an avatar, and a favorite color. Avatar choices follow the selected gender, with Shai-Hulud available to both. The picker includes classic portraits in four hair colors, ten friend portraits based on the supplied photos (including Suzie, Levon, Norayr, and Nane), and Shai-Hulud. Leagues named **Wanderers** (ignoring capitalization and surrounding spaces) suggest only Suzie, Levon, Norayr, Nane, Vahe, and Shai-Hulud, filtered by gender, including when accepting an invitation. Click or tap a participant’s current avatar to change it. Existing portrait appearances are preserved until changed. Names must be unique within a league; the same name can join different leagues. Ended leagues remain viewable, but cannot accept new participants. League games can be found on BoardGameGeek and scored by complexity, or entered manually with custom points. Final league awards will be added in a subsequent step. Existing room players and games are unchanged.

## First round

Add at least two players, select **Log a game**, include the people who played, and enter their scores. Choose highest or lowest score wins. Ties count as a win for each tied player. The leaderboard sorts by wins, then win rate, then name. Raw scores stay with their game; points from different board games are not combined.

The overview shows four recent games; Game history shows every result. You can remove an incorrectly logged game. An optional, labeled demo is available while the room is empty; **Start fresh** clears that demo room, including anything added while in demo mode.

## Storage and Google accounts

The VPS deployment uses Flask and Gunicorn (`wsgi:app`). Signed-in accounts save
room players, logged games, leagues, participants, avatar choices, and scoring
details in SQLite. Users are identified by Google's stable account ID; passwords
and Google access/refresh tokens are not stored. Game rooms remain private. League owners manage participants, results and deletion;
invited members can view the same league and standings on their own dashboards.

Signed-out use and `python3 main.py` retain browser-local storage. After signing
in, an empty account offers **Import browser data**. Import copies both the room
and leagues atomically, keeps the original browser copy, and refuses to overwrite
an account that already contains data. Browser data is never imported automatically.
Signing out returns to the separate browser-local room.

Server saves use revision checks to reject stale tabs. Failed saves leave the
current view unchanged and show an error. Reload a stale tab before editing again.
Google sign-in requires cookies and an internet connection; SQLite itself needs
no external database service.

See [deployment instructions](deploy/README.md) for Google setup, storage,
backups, and restore steps. The original local server does not provide account APIs.

## League management and invitations

Creating a league while signed in automatically adds the creator's account as its
first participant. They are prompted to choose their gender and avatar and
appear in standings and game result selection immediately. Browser-local leagues
still use manually added participants because there is no signed-in account.

Open a league to remove a participant, remove a logged game, or delete the entire
league. Each action has a confirmation dialog. Removing a participant excludes them
from standings and future games and revokes their account access, while preserving
past results. Removing a game recalculates points. Deleting a league removes it from
all members’ dashboards.

When signed in, type at least two characters in **Add participant** to suggest
existing accounts by display name. Select an account to add the league to that
person’s dashboard, or enter a name to add someone without an account.

Owners can select **Invite with a link** and copy a link valid for seven days.
Recipients sign in, choose their **Gender** (**Male** or **Female**) and avatar, and select
**Accept league invitation** to join automatically as
an account participant. Repeated acceptance does not duplicate active participants.
Links can be used by multiple people; deleting the league invalidates its links.
Members can change their own gender, avatar, and favorite color while the league is active.
Accounts added by an owner are prompted to confirm their own choices on their next sign-in.
The creator also receives this setup prompt after creating a league. Missing profiles can
be completed later by clicking or tapping the current avatar. Male participants see the
classic male portraits and five friend portraits; female participants see the classic
female portraits and the custom female friend portrait. Shai-Hulud is available to both. The picker displays portraits without
visible names, with descriptive labels for assistive technology.
Other league management remains with the owner. Members see updates on reload.
Existing boy/girl avatar choices are preserved as Male/Female.

The database migration creates membership and invitation tables automatically on
startup; existing leagues stay with their owners.

## Participant colors

Click or tap your current avatar or **Favorite color** to open appearance settings.
Choose red, green, blue, yellow, pink, purple, grey, black, orange, peach, teal,
lime, or rose. Colors use distinct, vibrant shades; black is a deep charcoal. Existing saved color choices automatically use the refreshed palette.
The selected color coats your avatar backdrop, participant card gradient, and
standings row, including dark mode. The picker previews your color immediately;
**Save appearance** saves it with your participant profile. Existing colors are
preserved, and each league keeps its own participant choices. Members can edit
their own appearance; owners can also customize participants without accounts.
The same picker is available when accepting an invitation or adding a participant.

## Snack bonus points

In an active league, the owner can select **Who brought the snacks?**, choose one
or more current participants, and submit. Each selected person receives exactly
1 league point per submission. Snack points appear separately in the standings
and are included in total points, without counting as games played or wins.
The **Snack bonuses** history records each submission; owners can remove an
incorrect bonus to reverse its points. Members can view the bonuses. Awards save
with the league in browser-local storage or the signed-in account.

## Check

```sh
node --check docs/app.js
node --test tests/scoring.test.cjs
python3 -m unittest discover -s tests
```

## BoardGameGeek league games

BGG search is enabled in `docs/league-games.js`. The Python backend searches BGG XML API2 and fetches previews with complexity ratings. **Add custom game** remains available for manual name and points entry. The linked official **Powered by BGG** logo appears in the footer.

The production VPS serves the frontend and API together. A static-only host such as GitHub Pages cannot run this backend. Keep the API token on the server; never put it in static files.

1. Register an application at https://boardgamegeek.com/using_the_xml_api and wait for approval.
2. Copy `.env.example` to `.env` if the local file does not already exist. Set `BGG_API_TOKEN=your_approved_token` in `.env`. This file is ignored by git and is outside the served static directory. You can also set the `BGG_API_TOKEN` environment variable.
3. Run `python3 main.py`, open a league, add at least two participants, and choose **Log a game**.
4. Search BGG, inspect matching games (description, year, player count, play time, complexity), and choose **This is our game**. More results are available with pagination.
5. Select everyone who played, choose the winner from those participants, and save. Only the winner earns the BGG complexity rating in points; everyone’s participation is saved. Games without a complexity rating cannot be logged for points.

Search requests go through the Python server to BGG's XML API2, with successful title searches cached for 15 minutes and game-detail batches cached for 24 hours in worker memory (up to 8 MiB and 256 entries). Simultaneous identical requests share the lookup, and failed or queued responses are never cached. Cache entries expire or are cleared when the token changes or the worker restarts. Search never substitutes mock or offline BGG results; **Add custom game** is available separately for manual logging. The token is never sent to the browser. Requests are spaced to avoid flooding BGG; rate limits, queued responses, unavailable service, and missing or rejected tokens show actionable messages. Token changes in `.env` are picked up on the next request.

League game history stores BGG's ID, title, and the exact complexity value at logging time, plus the played date, winner and all participants. Each game awards points rounded to the nearest hundredth (for example, 2.8456 becomes 2.85), including previously logged games. Standings sum these rounded awards. Later BGG rating changes do not affect the stored rating. Dates must be within the league's lifetime and no later than today. After the end date, no new logs are accepted, even for past dates. Equal point totals share a displayed rank. Storage follows the current mode: signed-in accounts use SQLite; signed-out use stays in this browser.

League end dates use this device’s local date and clock. League owners control their own results; this app is not intended as a tamper-proof tournament system.

Run API adapter and server tests with `python3 -m unittest discover -s tests`. Adapter tests use explicit XML fixtures; a real BGG lookup requires an approved token.

## Custom league games (no API token needed)

Open a league, choose **Log a game**, enter its name and the points for the winner, and continue to the result form. Select everyone who played and choose the winner. Points can be 0–1,000,000 with up to four decimal places. Only the winner earns those points, rounded to the nearest hundredth per game. All selected participants have their participation recorded.

Custom games are labeled **Custom game · Manual points** in league history and have no BGG link or complexity rating. They count alongside BGG games in standings. Both paths use the same league date limits and account or browser storage mode. Existing BGG logs retain their scoring and remain readable.

## Appearance

Use the **Dark mode** switch in the header to change between light and dark themes. The app follows your system appearance until you choose a mode, then remembers your selection in this browser. Participant colors remain vibrant in both themes.
