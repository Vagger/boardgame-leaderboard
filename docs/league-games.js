'use strict';
// Requests use the Python backend; the BGG token stays on the server.
const BGG_SEARCH_ENABLED = true;
const formatPoints = value => Number(value).toLocaleString(undefined, {maximumFractionDigits:2});
// Round each award before summing, retaining the original logged rating/points.
const gamePoints = game => {
  const value = game.source === 'custom' ? game.points : game.complexity;
  // Shift the decimal in base 10 so half-cent values like 4.015 round up reliably.
  const [significand, exponent] = value.toExponential().split('e');
  return Math.round(Number(`${significand}e${Number(exponent) + 2}`)) / 100;
};
let gameSource = BGG_SEARCH_ENABLED ? 'bgg' : 'custom';
let loggingLeagueId = null;
let selectedBggGame = null;
let searchResults = [];
let searchQuery = '';
let searchPage = 0;
let searchRequest = 0;
let searchController = null;

function leagueRanking(league) {
  return currentParticipants(league).map(p => {
    const games = (league.games || []).filter(g => g.participantIds.includes(p.id));
    const wins = games.filter(g => g.winnerId === p.id);
    const snackPoints = (league.snackAwards || []).filter(a => a.participantIds.includes(p.id)).length;
    return {...p, played:games.length, wins:wins.length, snackPoints,
      points:wins.reduce((total,g) => total + Math.round(gamePoints(g) * 100), snackPoints * 100) / 100};
  }).sort((a,b) => b.points-a.points || a.name.localeCompare(b.name));
}
function renderLeagueResults() {
  const league = view === 'league' ? activeLeague() : null;
  if (!league) return;
  const ranks = leagueRanking(league);
  let lastPoints = null, lastRank = 0;
  $('league-standings').innerHTML = ranks.length ? `<div class="table-scroll"><table><thead><tr><th>Rank</th><th>Participant</th><th>Played</th><th>Wins</th><th>Snack points</th><th>Points</th></tr></thead><tbody>${ranks.map((p,i) => {
    if (p.points !== lastPoints) { lastRank = i + 1; lastPoints = p.points; }
    return `<tr class="participant-standing" style="--participant-color:${participantPaint(p)}"><td>${lastRank}</td><td><div class="player-name">${participantAvatar(p,league)}${escapeHTML(p.name)}</div></td><td>${p.played}</td><td>${p.wins}</td><td>${p.snackPoints}</td><td class="wins">${formatPoints(p.points)}</td></tr>`;
  }).join('')}</tbody></table></div>` : '<div class="empty">Add participants to start the standings.</div>';
  const games = [...(league.games || [])].sort((a,b) => b.date.localeCompare(a.date) || b.createdAt-a.createdAt);
  const name = id => escapeHTML(league.participants.find(p => p.id === id)?.name || 'Unknown participant');
  $('league-games').innerHTML = games.length ? games.map(g => `<article class="history-row"><div class="game-info"><strong>${g.source === 'custom' ? escapeHTML(g.name) : `<a href="https://boardgamegeek.com/boardgame/${escapeHTML(g.bggId)}" target="_blank" rel="noopener noreferrer">${escapeHTML(g.name)}</a>`}</strong><p>${escapeHTML(new Date(g.date + 'T12:00:00').toLocaleDateString())} · ${g.participantIds.length} players · ${g.source === 'custom' ? 'Custom game · Manual points' : `Complexity ${formatPoints(g.complexity)} / 5`}</p><p>Winner: ${name(g.winnerId)} · Other players: ${g.participantIds.filter(id => id !== g.winnerId).map(name).join(', ')}</p></div><span class="winner">${name(g.winnerId)}<br>+${formatPoints(gamePoints(g))} points</span>${league.readOnly ? '' : `<button type="button" class="text-button danger" data-remove-league-game="${escapeHTML(g.id)}">Remove game</button>`}</article>`).join('') : '<div class="empty"><strong>Your first league game is waiting.</strong>Use Log a game to search BoardGameGeek or add a custom game.</div>';
  document.querySelectorAll('[data-remove-league-game]').forEach(b => b.addEventListener('click', () => confirmLeagueRemoval('game', b.dataset.removeLeagueGame)));
  const awards = [...(league.snackAwards || [])].sort((a,b) => b.createdAt-a.createdAt);
  $('league-snacks').innerHTML = awards.length ? awards.map(a => `<article class="history-row"><div class="game-info"><strong>Snack bonus</strong><p>${escapeHTML(new Date(a.createdAt).toLocaleString())}</p><p>${a.participantIds.map(name).join(', ')} · +1 point each</p></div>${league.readOnly ? '' : `<button type="button" class="text-button danger" data-remove-snack-award="${escapeHTML(a.id)}">Remove snack bonus</button>`}</article>`).join('') : '<div class="empty">Snack heroes earn 1 extra league point each.</div>';
  document.querySelectorAll('[data-remove-snack-award]').forEach(b => b.addEventListener('click', () => confirmLeagueRemoval('snack bonus', b.dataset.removeSnackAward)));
}

let snackLeagueId = null;
let savingSnacks = false;
function openSnacks() {
  const league = activeLeague();
  if (!league || league.readOnly || league.endDate < localDate() || savingSnacks) return;
  if (!currentParticipants(league).length) { toast('Add league participants first.'); return; }
  snackLeagueId = league.id;
  $('snacks-form').reset();
  $('snacks-error').textContent = '';
  $('snacks-league-name').textContent = league.name;
  $('snack-participants').innerHTML = currentParticipants(league).map(p => `<label class="league-player-choice"><input type="checkbox" data-snack-participant="${escapeHTML(p.id)}">${avatar(p)}<span>${escapeHTML(p.name)}</span></label>`).join('');
  $('snacks-dialog').showModal();
}
function awardSnackPoints(leagueId, participantIds) {
  const league = leagues.find(l => l.id === leagueId);
  if (!league || league.readOnly) return 'Only the league owner can award snack points.';
  if (league.endDate < localDate()) return 'This league has ended. Snack points cannot be added.';
  if (!Array.isArray(participantIds) || !participantIds.length || new Set(participantIds).size !== participantIds.length || participantIds.some(id => !currentParticipants(league).some(p => p.id === id))) return 'Choose at least one current league participant.';
  if ((league.snackAwards || []).length >= 10000) return 'This league has reached its snack bonus limit.';
  const award = {id:uid(), participantIds:[...participantIds], createdAt:Date.now()};
  const next = leagues.map(l => l.id === leagueId ? {...l, snackAwards:[...(l.snackAwards || []), award]} : l);
  return persistCollection(LEAGUES_KEY, next, () => { leagues = next; }, 'Could not save snack points. Browser storage is full or unavailable.');
}
$('award-snacks').addEventListener('click', openSnacks);
$('snacks-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (savingSnacks) return;
  savingSnacks = true; $('submit-snacks').disabled = true;
  try {
    const ids = [...document.querySelectorAll('[data-snack-participant]:checked')].map(c => c.dataset.snackParticipant);
    const error = await awardSnackPoints(snackLeagueId, ids);
    $('snacks-error').textContent = error;
    if (!error) { $('snacks-dialog').close(); toast('Snack points awarded! +1 point for each selected participant.'); }
  } finally { savingSnacks = false; $('submit-snacks').disabled = false; }
});
function openLeagueGame() {
  const league = activeLeague();
  if (!league || league.readOnly || league.endDate < localDate()) { toast('This league has ended. New games cannot be logged.'); return; }
  if (currentParticipants(league).length < 2) { toast('Add at least two league participants first.'); return; }
  searchController?.abort(); searchRequest++;
  loggingLeagueId = league.id;
  selectedBggGame = null; searchResults = []; searchQuery = ''; searchPage = 0;
  $('logging-league-name').textContent = league.name;
  $('bgg-search-form').reset(); $('custom-game-form').reset(); $('league-result-form').reset();
  $('custom-game-error').textContent = '';
  gameSource = BGG_SEARCH_ENABLED ? 'bgg' : 'custom';
  $('bgg-results').innerHTML = '';
  $('bgg-search-status').textContent = 'Search for a game, then confirm the matching edition and complexity rating.';
  $('bgg-search-submit').disabled = false;
  $('bgg-previous').hidden = true; $('bgg-next').hidden = true;
  showSearchStep();
  $('league-game-dialog').showModal();
}
function showSearchStep() {
  selectedBggGame = null;
  if (!BGG_SEARCH_ENABLED) gameSource = 'custom';
  $('game-source-options').hidden = !BGG_SEARCH_ENABLED;
  $('bgg-search-step').hidden = gameSource !== 'bgg';
  $('custom-game-step').hidden = gameSource !== 'custom';
  $('league-result-step').hidden = true;
  $('choose-bgg').setAttribute('aria-pressed', String(gameSource === 'bgg'));
  $('choose-custom').setAttribute('aria-pressed', String(gameSource === 'custom'));
  $('search-step-label').classList.add('current'); $('result-step-label').classList.remove('current');
}
function bggCard(game, selectable = true) {
  const rated = Number.isFinite(game.complexity) && game.complexity >= 1 && game.complexity <= 5;
  return `<article class="bgg-card">${game.thumbnail ? `<img src="${escapeHTML(game.thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="bgg-placeholder" aria-hidden="true">⚄</span>'}<div class="bgg-card-body"><h3>${escapeHTML(game.name)} ${game.year ? `<small>(${escapeHTML(game.year)})</small>` : ''}</h3><p class="bgg-meta">${escapeHTML(game.minPlayers || '?')}–${escapeHTML(game.maxPlayers || '?')} players · ${escapeHTML(game.playingTime || '?')} min</p><span class="complexity-badge">${rated ? `Complexity ${formatPoints(game.complexity)} / 5 · ${formatPoints(game.complexity)} points for a win` : 'No complexity rating yet — cannot score this game'}</span><p>${escapeHTML(game.description || 'No description available.')}</p><div class="bgg-card-actions"><a href="https://boardgamegeek.com/boardgame/${escapeHTML(game.bggId)}" target="_blank" rel="noopener noreferrer">View on BoardGameGeek ↗</a>${selectable ? `<button type="button" class="button primary" data-bgg-id="${escapeHTML(game.bggId)}" ${rated ? '' : 'disabled'}>This is our game →</button>` : ''}</div></div></article>`;
}
async function searchBgg(query, page = 0) {
  if (!BGG_SEARCH_ENABLED) return;
  searchController?.abort();
  const request = ++searchRequest;
  searchController = new AbortController();
  searchQuery = query.trim(); searchPage = page;
  selectedBggGame = null; searchResults = [];
  $('bgg-results').innerHTML = '';
  $('bgg-search-status').textContent = 'Looking up games and complexity ratings on BoardGameGeek…';
  $('bgg-search-submit').disabled = true;
  $('bgg-previous').hidden = true; $('bgg-next').hidden = true;
  try {
    const response = await fetch(`/api/bgg/search?q=${encodeURIComponent(searchQuery)}&page=${page}`, {signal:searchController.signal, cache:'no-store'});
    const data = await response.json();
    if (request !== searchRequest) return;
    if (!response.ok) throw Error(data.error || 'BoardGameGeek search failed. Please try again.');
    searchResults = data.games;
    $('bgg-search-status').textContent = searchResults.length ? 'Check the preview and complexity, then select the game you played.' : 'No matches found. Try another title or spelling.';
    $('bgg-results').innerHTML = searchResults.map(g => bggCard(g)).join('');
    document.querySelectorAll('[data-bgg-id]').forEach(b => b.addEventListener('click', () => confirmBggGame(b.dataset.bggId)));
    $('bgg-previous').hidden = page === 0;
    $('bgg-next').hidden = !data.hasMore;
  } catch (error) {
    if (error.name !== 'AbortError' && request === searchRequest) $('bgg-search-status').textContent = error.message;
  } finally {
    if (request === searchRequest) $('bgg-search-submit').disabled = false;
  }
}
function confirmBggGame(id) {
  if (!BGG_SEARCH_ENABLED) return;
  const game = searchResults.find(g => g.bggId === id);
  const league = leagues.find(l => l.id === loggingLeagueId);
  if (!game || !league || !Number.isFinite(game.complexity) || game.complexity < 1 || game.complexity > 5) return;
  if (league.endDate < localDate()) { toast('This league has ended.'); return; }
  showResultStep({...game, source:'bgg'}, league);
}
function showResultStep(game, league) {
  selectedBggGame = {...game};
  $('game-source-options').hidden = true; $('custom-game-step').hidden = true;
  $('bgg-search-step').hidden = true; $('league-result-step').hidden = false;
  $('search-step-label').classList.remove('current'); $('result-step-label').classList.add('current');
  $('confirmed-bgg-game').innerHTML = game.source === 'custom' ? `<article class="bgg-card"><div class="bgg-card-body"><h3>${escapeHTML(game.name)}</h3><p>Custom game · Manually entered</p><span class="complexity-badge">${formatPoints(game.points)} points for a win</span></div></article>` : bggCard(game, false);
  $('league-result-form').reset(); $('league-result-error').textContent = '';
  $('league-game-date').value = localDate(); $('league-game-date').max = league.endDate < localDate() ? league.endDate : localDate();
  const createdDate = league.createdAt ? new Date(league.createdAt) : null;
  $('league-game-date').min = createdDate ? `${createdDate.getFullYear()}-${String(createdDate.getMonth()+1).padStart(2,'0')}-${String(createdDate.getDate()).padStart(2,'0')}` : '';
  $('league-game-players').innerHTML = currentParticipants(league).map(p => `<label class="league-player-choice"><input type="checkbox" data-league-player="${escapeHTML(p.id)}">${avatar(p)}<span>${escapeHTML(p.name)}</span></label>`).join('');
  document.querySelectorAll('[data-league-player]').forEach(c => c.addEventListener('change', updateWinnerOptions));
  updateWinnerOptions();
}
function updateWinnerOptions() {
  const league = leagues.find(l => l.id === loggingLeagueId);
  const previous = $('league-game-winner').value;
  const ids = [...document.querySelectorAll('[data-league-player]:checked')].map(c => c.dataset.leaguePlayer);
  $('league-game-winner').innerHTML = '<option value="">Select the winner</option>' + (league?.participants || []).filter(p => ids.includes(p.id)).map(p => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.name)}</option>`).join('');
  $('league-game-winner').value = ids.includes(previous) ? previous : '';
  updatePointsPreview();
}
function updatePointsPreview() {
  const league = leagues.find(l => l.id === loggingLeagueId);
  const winner = league?.participants.find(p => p.id === $('league-game-winner').value);
  $('league-points-preview').textContent = selectedBggGame ? `${winner?.name || 'The winner'} earns ${formatPoints(gamePoints(selectedBggGame))} points. Other participants earn 0 points, and their participation is recorded.` : '';
}
function recordLeagueGame(leagueId, game, participantIds, winnerId, date) {
  const league = leagues.find(l => l.id === leagueId);
  if (!league) return 'Choose a league first.';
  if (league.readOnly) return 'Only the league owner can edit this league.';
  if (league.endDate < localDate()) return 'This league has ended. New games cannot be logged.';
  if (!game || typeof game.name !== 'string' || !game.name.trim()) return 'Enter a game name first.';
  if (game.source === 'custom') {
    if (game.name.trim().length > 100 || !validCustomPoints(game.points)) return 'Enter a name up to 100 characters and 0–1,000,000 points with up to four decimal places.';
  } else if ((game.source !== undefined && game.source !== 'bgg') || !/^\d+$/.test(game.bggId) || !Number.isFinite(game.complexity) || game.complexity < 1 || game.complexity > 5) return 'Choose a BoardGameGeek game with a complexity rating first.';
  if (!Array.isArray(participantIds) || participantIds.length < 2 || new Set(participantIds).size !== participantIds.length || participantIds.some(id => !currentParticipants(league).some(p => p.id === id))) return 'Choose at least two participants from this league.';
  if (!participantIds.includes(winnerId)) return 'Choose a winner from the people who played.';
  const start = league.createdAt ? new Date(league.createdAt) : null;
  const startDate = start ? `${start.getFullYear()}-${String(start.getMonth()+1).padStart(2,'0')}-${String(start.getDate()).padStart(2,'0')}` : '';
  if (!validLeagueDate(date) || date > localDate() || date > league.endDate || (startDate && date < startDate)) return 'Choose a played date within this league, up to today.';
  const scoring = game.source === 'custom' ? {source:'custom', points:game.points} : {source:'bgg', bggId:game.bggId, year:game.year || '', complexity:game.complexity};
  const result = {id:uid(), name:game.name.trim(), ...scoring,
    participantIds:[...participantIds], winnerId, date, createdAt:Date.now()};
  const next = leagues.map(l => l.id === leagueId ? {...l, games:[...(l.games || []), result]} : l);
  return persistCollection(LEAGUES_KEY, next, () => { leagues = next; }, 'Could not save the result. Browser storage is full or unavailable.');
}
function chooseGameSource(source) {
  searchController?.abort(); searchRequest++;
  $('bgg-search-submit').disabled = false;
  gameSource = source === 'bgg' && !BGG_SEARCH_ENABLED ? 'custom' : source;
  showSearchStep();
}
$('choose-bgg').addEventListener('click', () => chooseGameSource('bgg'));
$('choose-custom').addEventListener('click', () => chooseGameSource('custom'));
$('custom-game-form').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('custom-game-name').value.trim();
  const rawPoints = $('custom-game-points').value.trim();
  const points = Number(rawPoints);
  const league = leagues.find(l => l.id === loggingLeagueId);
  if (!league || league.readOnly || league.endDate < localDate()) { $('custom-game-error').textContent = 'This league has ended.'; return; }
  if (!name || name.length > 100 || !rawPoints || !validCustomPoints(points)) { $('custom-game-error').textContent = 'Enter a game name and valid points (0–1,000,000, up to four decimal places).'; return; }
  $('custom-game-error').textContent = '';
  showResultStep({source:'custom', name, points}, league);
});
$('bgg-search-form').addEventListener('submit', e => { e.preventDefault(); searchBgg($('bgg-query').value); });
$('bgg-next').addEventListener('click', () => searchBgg(searchQuery, searchPage + 1));
$('bgg-previous').addEventListener('click', () => searchBgg(searchQuery, searchPage - 1));
$('change-bgg-game').addEventListener('click', showSearchStep);
$('league-game-winner').addEventListener('change', updatePointsPreview);
$('league-game-dialog').addEventListener('close', () => { searchController?.abort(); searchRequest++; selectedBggGame = null; });
$('league-result-form').addEventListener('submit', async e => {
  e.preventDefault();
  const ids = [...document.querySelectorAll('[data-league-player]:checked')].map(c => c.dataset.leaguePlayer);
  const error = await recordLeagueGame(loggingLeagueId, selectedBggGame, ids, $('league-game-winner').value, $('league-game-date').value);
  $('league-result-error').textContent = error;
  if (!error) { selectedBggGame = null; $('league-game-dialog').close(); toast('League result saved. Points awarded!'); }
});
renderLeagueResults();
