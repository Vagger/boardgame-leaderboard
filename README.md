# TableTalk

A small, responsive board game scorekeeper for your group.

## Run

Python 3.9+ is all you need. No packages or build step.

```sh
python3 main.py
```

Open http://localhost:8000. Use `python3 main.py --port 8080` for a different port.

## Leagues

On Overview, choose **Create league**, enter a name and an end date, then save. Leagues survive refresh in this browser. The end date includes the entire selected day in local time; past leagues display as ended. Click a league card to open its dedicated page and add named participants, choosing boy or girl to assign a default 90s cartoon avatar. You can change this choice on their participant card. Each participant receives a random pastel color and hair color (brown, blond, ginger, or black) that stay saved across refreshes, including existing participants. Participants without a boy/girl choice keep their initials until a choice is made. Names must be unique within a league; the same name can join different leagues. Ended leagues remain viewable, but cannot accept new participants. League games currently use manually entered points. BoardGameGeek search is disabled by default; its integration is retained for future use. Final league awards will be added in a subsequent step. Existing room players and games are unchanged.

## First round

Add at least two players, select **Log a game**, include the people who played, and enter their scores. Choose highest or lowest score wins. Ties count as a win for each tied player. The leaderboard sorts by wins, then win rate, then name. Raw scores stay with their game; points from different board games are not combined.

The overview shows four recent games; Game history shows every result. You can remove an incorrectly logged game. An optional, labeled demo is available while the room is empty; **Start fresh** clears that demo room, including anything added while in demo mode.

## Storage

Results are saved in this browser's local storage for this address. They survive a refresh but are not synced between devices or browsers. Clearing site data removes results. Use the same hostname and port to return to your room. This starter version has no accounts, backend database, or shared online room.

## Check

```sh
node --check static/app.js
node --test tests/scoring.test.cjs
python3 -m unittest discover -s tests
```

## BoardGameGeek league games (currently disabled)

BGG search is disabled by `BGG_SEARCH_ENABLED = false` in `static/league-games.js`. Logging a league game opens manual name and points entry directly. Existing BGG results remain readable and count toward standings.

To re-enable search, set `BGG_SEARCH_ENABLED` to `true` and serve the app with the Python backend configured below. GitHub Pages only hosts the static frontend and cannot run this backend. To enable BGG on a Pages deployment later, host the API separately, update the search URL in `static/league-games.js`, and configure that API to allow requests from your site. Keep the API token on the server; never put it in static files.

1. Register an application at https://boardgamegeek.com/using_the_xml_api and wait for approval.
2. Copy `.env.example` to `.env` if the local file does not already exist. Set `BGG_API_TOKEN=your_approved_token` in `.env`. This file is ignored by git and is outside the served static directory. You can also set the `BGG_API_TOKEN` environment variable.
3. Run `python3 main.py`, open a league, add at least two participants, and choose **Log a game**.
4. Search BGG, inspect matching games (description, year, player count, play time, complexity), and choose **This is our game**. More results are available with pagination.
5. Select everyone who played, choose the winner from those participants, and save. Only the winner earns the BGG complexity rating in points; everyone’s participation is saved. Games without a complexity rating cannot be logged for points.

Search requests go through the Python server to BGG's XML API2, including a fresh details lookup for each search. Search never substitutes mock or offline BGG results; **Add custom game** is available separately for manual logging. The token is never sent to the browser. Requests are spaced to avoid flooding BGG; rate limits, queued responses, unavailable service, and missing or rejected tokens show actionable messages. Token changes in `.env` are picked up on the next request.

League game history stores BGG's ID, title, and the exact complexity value at logging time, plus the played date, winner and all participants. Later rating changes do not change previously awarded points. Dates must be within the league's lifetime and no later than today. After the end date, no new logs are accepted, even for past dates. Equal point totals share a displayed rank. Browser-local storage still applies; this is not a shared server database.

League end dates use this device’s local date and clock. This local starter app does not enforce dates or standings against deliberate browser storage edits.

Run API adapter and server tests with `python3 -m unittest discover -s tests`. Adapter tests use explicit XML fixtures; a real BGG lookup requires an approved token.

## Custom league games (no API token needed)

Open a league, choose **Log a game**, enter its name and the points for the winner, and continue to the result form. Select everyone who played and choose the winner. Points can be 0–1,000,000 with up to four decimal places. Only the winner earns those points. All selected participants have their participation recorded.

Custom games are labeled **Custom game · Manual points** in league history and have no BGG link or complexity rating. They count alongside BGG games in standings. Both paths use the same league date limits and browser-local storage. Existing BGG logs retain their scoring and remain readable.

## Appearance

Use the **Dark mode** switch in the header to change between light and dark themes. The app follows your system appearance until you choose a mode, then remembers your selection in this browser. Participant pastel colors remain the same in both themes.
