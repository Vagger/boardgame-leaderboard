# TableTalk

A small, responsive board game scorekeeper for your group.

## Run

Python 3.9+ is all you need. No packages or build step.

```sh
python3 main.py
```

Open http://localhost:8000. Use `python3 main.py --port 8080` for a different port.

## Leagues

On Overview, choose **Create league**, enter a name and an end date, then save. Leagues survive refresh in this browser. The end date includes the entire selected day in local time; past leagues display as ended. Click a league card to open its dedicated page and add named participants, choosing boy or girl to assign a default 90s cartoon avatar. You can change this choice on their participant card. Each participant receives a random pastel color and hair color (brown, blond, ginger, or black) that stay saved across refreshes, including existing participants. Participants without a boy/girl choice keep their initials until a choice is made. Names must be unique within a league; the same name can join different leagues. Ended leagues remain viewable, but cannot accept new participants. Game assignment and final awards will be added in subsequent steps. Existing room players and games are unchanged.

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
