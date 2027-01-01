'use strict';
const KEY = 'tabletalk.v1';
const $ = id => document.getElementById(id);
const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => crypto.randomUUID();
let state = {players: [], games: [], demo: false};
let storageWarning = '';
try {
  const saved = JSON.parse(localStorage.getItem(KEY));
  if (saved) {
    if (!Array.isArray(saved.players) || !Array.isArray(saved.games) || !saved.players.every(p => typeof p.id === 'string' && typeof p.name === 'string') || !saved.games.every(g => typeof g.name === 'string' && typeof g.date === 'string' && Array.isArray(g.scores) && g.scores.length >= 2 && g.scores.every(s => saved.players.some(p => p.id === s.playerId) && Number.isFinite(s.score)))) throw Error('Invalid data');
    state = saved;
  }
} catch { storageWarning = 'Saved data could not be read. Browser storage may be unavailable.'; }
const LEAGUES_KEY = 'tabletalk.leagues.v1';
// Keep stored color values stable; swatches define their current appearance.
const COLOR_OPTIONS = [
  {name:'Red',value:'#f3c3c3',swatch:'#ef4444'}, {name:'Green',value:'#cfe9e3',swatch:'#22c55e'},
  {name:'Blue',value:'#d4e5f6',swatch:'#3b82f6'}, {name:'Yellow',value:'#f8e4bc',swatch:'#facc15'},
  {name:'Pink',value:'#f6d7df',swatch:'#f472b6'}, {name:'Purple',value:'#dcd8f5',swatch:'#8b5cf6'},
  {name:'Grey',value:'#dde0e4',swatch:'#94a3b8'}, {name:'Black',value:'#b7bdc7',swatch:'#374151'},
  {name:'Orange',value:'#f5d0ad',swatch:'#f97316'}, {name:'Peach',value:'#efd8c9',swatch:'#fdba8c'},
  {name:'Teal',value:'#c9e5e5',swatch:'#14b8a6'}, {name:'Lime',value:'#e3ebc9',swatch:'#a3e635'},
  {name:'Rose',value:'#f3d5ed',swatch:'#e11d48'}
];
const PASTEL_COLORS = COLOR_OPTIONS.map(option => option.value);
const DEFAULT_PARTICIPANT_COLOR = '#cfe9e3';
const HAIR_COLORS = ['brown','blond','ginger','black'];
const AVATAR_OPTIONS = [
  ...['male','female'].flatMap(gender => HAIR_COLORS.map(hair => ({id:`${gender}-${hair}`, label:`${gender === 'male' ? 'Male' : 'Female'} · ${hair}`, gender, hair}))),
  ...[1,2,3,4,5].map((i,index) => ({id:`friend-${i}`, label:['Portrait with upswept hair and stubble','Vahe','Portrait with a full beard and gray sweater','Portrait with wavy hair and stubble','Portrait with a beard and green shirt'][index], gender:'male', file:i === 2 ? 'vahe.png' : `friend-${i}.png`})),
  {id:'friend-6', label:'Portrait with long wavy dark hair and a black top', gender:'female', file:'friend-6.png'},
  {id:'suzie', label:'Suzie', gender:'female', file:'suzie.png'},
  {id:'levon', label:'Levon', gender:'male', file:'levon.png'},
  {id:'norayr', label:'Norayr', gender:'male', file:'norayr.png'},
  {id:'nane', label:'Nane', gender:'female', file:'nane.png'},
  {id:'shai-hulud', label:'Shai-Hulud', file:'shai-hulud.png'}
];
const validAvatar = id => AVATAR_OPTIONS.some(a => a.id === id);
const avatarMatchesGender = (id, gender) => AVATAR_OPTIONS.some(a => a.id === id && (!a.gender || a.gender === gender));
const randomHairColor = () => HAIR_COLORS[Math.floor(Math.random() * HAIR_COLORS.length)];
const randomPastel = () => PASTEL_COLORS[Math.floor(Math.random() * PASTEL_COLORS.length)];
const participantColor = p => PASTEL_COLORS.includes(p.color) ? p.color : DEFAULT_PARTICIPANT_COLOR;
const participantPaint = p => COLOR_OPTIONS.find(option => option.value === participantColor(p)).swatch;
let leagues = [];
try {
  const saved = JSON.parse(localStorage.getItem(LEAGUES_KEY));
  if (saved !== null) {
    if (!Array.isArray(saved) || !saved.every(l => typeof l.id === 'string' && typeof l.name === 'string' && validLeagueDate(l.endDate) && (l.participants === undefined || (Array.isArray(l.participants) && l.participants.every(p => typeof p.id === 'string' && typeof p.name === 'string' && (p.gender === undefined || ['male','female'].includes(p.gender)) && (p.sex === undefined || ['boy','girl'].includes(p.sex))))))) throw Error('Invalid leagues');
    if (!saved.every(l => l.games === undefined || (Array.isArray(l.games) && l.games.every(g => validStoredLeagueGame(g, l.participants || []))))) throw Error('Invalid league games');
    if (!saved.every(l => (l.participants || []).every(p => p.avatarId === undefined || validAvatar(p.avatarId)))) throw Error('Invalid avatar');
    if (!saved.every(l => l.snackAwards === undefined || (Array.isArray(l.snackAwards) && l.snackAwards.length <= 10000 && new Set(l.snackAwards.map(a => a.id)).size === l.snackAwards.length && l.snackAwards.every(a => validStoredSnackAward(a, l.participants || []))))) throw Error('Invalid snack bonuses');
    let appearanceAdded = false;
    leagues = saved.map(l => ({...l, games:l.games || [], participants:(l.participants || []).map(p => {
      if ('sex' in p) {
        appearanceAdded = true;
        p = {...p, gender:p.gender || {boy:'male', girl:'female'}[p.sex]};
        delete p.sex;
      }
      if (PASTEL_COLORS.includes(p.color) && HAIR_COLORS.includes(p.hairColor)) return p;
      appearanceAdded = true;
      return {...p, color:PASTEL_COLORS.includes(p.color) ? p.color : randomPastel(), hairColor:HAIR_COLORS.includes(p.hairColor) ? p.hairColor : randomHairColor()};
    })}));
    if (appearanceAdded) {
      try { localStorage.setItem(LEAGUES_KEY, JSON.stringify(leagues)); }
      catch { storageWarning = 'Participant appearance could not be saved. Browser storage may be unavailable.'; }
    }
  }
} catch { storageWarning = 'Saved leagues could not be read. Browser storage may be unavailable.'; }
function validCustomPoints(points) {
  return Number.isFinite(points) && points >= 0 && points <= 1000000 && Math.abs(points * 10000 - Math.round(points * 10000)) < 0.00001;
}
function validStoredLeagueGame(g, participants) {
  const validScoring = g.source === 'custom'
    ? validCustomPoints(g.points)
    : (g.source === undefined || g.source === 'bgg') && typeof g.bggId === 'string' && /^\d+$/.test(g.bggId) && Number.isFinite(g.complexity) && g.complexity >= 1 && g.complexity <= 5;
  return typeof g.id === 'string' && typeof g.name === 'string' && !!g.name.trim() && validScoring && validLeagueDate(g.date) && Array.isArray(g.participantIds) && g.participantIds.length >= 2 && new Set(g.participantIds).size === g.participantIds.length && g.participantIds.every(id => participants.some(p => p.id === id)) && g.participantIds.includes(g.winnerId);
}
function validStoredSnackAward(award, participants) {
  return !!award && typeof award.id === 'string' && !!award.id.trim() && award.id.length <= 100 && Number.isFinite(award.createdAt) && award.createdAt >= 0 && award.createdAt <= 253402300799999
    && Array.isArray(award.participantIds) && award.participantIds.length > 0 && new Set(award.participantIds).size === award.participantIds.length
    && award.participantIds.every(id => typeof id === 'string' && participants.some(p => p.id === id));
}
function validLeagueDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return false;
  const date = new Date(value + 'T12:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0,10) === value;
}
// The account layer supplies an asynchronous SQLite writer after sign-in.
// Local mode remains available without a backend; account data never enters localStorage.
let cloudWriter = null;
let accountActions = null;
let selectedParticipantUser = null;
const currentParticipants = league => league.participants.filter(p => !p.removed);
function persistCollection(key, next, commit, failure) {
  if (cloudWriter) {
    const kind = key === KEY ? 'room' : 'leagues';
    return cloudWriter(kind, next).then(() => { commit(); render(); return ''; })
      .catch(error => error.message || 'Could not save. Please try again.');
  }
  try { localStorage.setItem(key, JSON.stringify(next)); }
  catch { return failure; }
  commit(); render(); return '';
}
function createLeague(name, endDate) {
  name = name.trim();
  if (!name || name.length > 80) return 'Enter a league name of up to 80 characters.';
  if (!validLeagueDate(endDate) || endDate < localDate()) return 'Choose an end date of today or later.';
  if (accountActions) {
    return accountActions.createLeague(name, endDate).then(() => '')
      .catch(error => error.message || 'Could not save the league. Please try again.');
  }
  const next = [...leagues, {id:uid(), name, endDate, participants:[], games:[], createdAt:Date.now()}];
  return persistCollection(LEAGUES_KEY, next, () => { leagues = next; }, 'Could not save the league. Browser storage is full or unavailable.');
}
function openLeague() {
  $('league-form').reset();
  $('league-error').textContent = '';
  $('league-end-date').min = localDate();
  $('league-dialog').showModal();
}
let activeLeagueId = null;
function activeLeague() { return leagues.find(l => l.id === activeLeagueId); }
function openLeaguePage(id) { activeLeagueId = id; setView('league'); }
function addParticipant(leagueId, name, gender, avatarId, color = DEFAULT_PARTICIPANT_COLOR) {
  const league = leagues.find(l => l.id === leagueId);
  if (!league) return 'Choose a league first.';
  if (league.readOnly) return 'Only the league owner can edit this league.';
  if (league.endDate < localDate()) return 'This league has ended. Participants can no longer be added.';
  name = name.trim();
  if (!name || name.length > 40) return 'Enter a participant name of up to 40 characters.';
  if (!['male','female'].includes(gender)) return 'Choose male or female for the participant.';
  if (!avatarMatchesGender(avatarId, gender)) return 'Choose an avatar for the participant.';
  if (!PASTEL_COLORS.includes(color)) return 'Choose a favorite color from the palette.';
  if (currentParticipants(league).some(p => p.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return 'That name is already in this league.';
  const next = leagues.map(l => l.id === leagueId ? {...l, participants:[...l.participants, {id:uid(), name, gender, avatarId, color, hairColor:'brown'}]} : l);
  return persistCollection(LEAGUES_KEY, next, () => { leagues = next; }, 'Could not save the participant. Browser storage is full or unavailable.');
}
async function setParticipantGender(leagueId, participantId, gender) {
  const league = leagues.find(l => l.id === leagueId);
  const participant = league?.participants.find(p => p.id === participantId && !p.removed);
  if (!league || league.endDate < localDate() || !participant || !canEditParticipantGender(league, participant) || !['male','female'].includes(gender)) return;
  if (league.readOnly) {
    try { await accountActions.setGender(leagueId, gender); }
    catch (error) { toast(error.message); render(); }
    return;
  }
  const next = leagues.map(l => l.id === leagueId ? {...l, participants:l.participants.map(p => p.id === participantId ? {...p, gender} : p)} : l);
  const error = await persistCollection(LEAGUES_KEY, next, () => { leagues = next; }, 'Could not save the avatar. Browser storage is full or unavailable.');
  if (error) { toast(error); render(); }
}
function canEditParticipantGender(league, participant) {
  return !league.readOnly || !!(accountActions && participant.userId === accountActions.userId);
}
function avatarPickerLeague(prefix) {
  if (prefix === 'profile') return leagues.find(l => l.id === profileTarget?.leagueId);
  if (prefix === 'participant') return activeLeague();
  return null;
}
function avatarPicker(prefix, selected, gender, color = DEFAULT_PARTICIPANT_COLOR, league = avatarPickerLeague(prefix)) {
  if (!['male','female'].includes(gender)) return '<p class="avatar-picker-hint">Choose your gender to see the available avatars.</p>';
  const wanderers = league?.name?.trim().toLowerCase() === 'wanderers';
  const suggestions = ['suzie','levon','norayr','nane','friend-2','shai-hulud'];
  const options = AVATAR_OPTIONS.filter(option => (!option.gender || option.gender === gender) && (!wanderers || suggestions.includes(option.id)));
  return `<fieldset class="avatar-picker"><legend>Choose your avatar</legend><div class="avatar-options">${options.map(option => `<label class="avatar-option"><input type="radio" name="${prefix}-avatar" value="${option.id}" required ${option.id === selected ? 'checked' : ''} aria-label="${escapeHTML(option.label)}"><span class="avatar-option-content" aria-hidden="true">${avatar({id:'preview',name:option.label,avatarId:option.id,color})}</span></label>`).join('')}</div></fieldset>`;
}
function colorPicker(prefix, selected = DEFAULT_PARTICIPANT_COLOR) {
  return `<fieldset class="color-picker"><legend>Favorite color</legend><div class="color-options">${COLOR_OPTIONS.map(option => `<label class="color-option"><input type="radio" name="${prefix}-color" value="${option.value}" required ${option.value === selected ? 'checked' : ''} aria-label="${option.name}"><span class="color-option-content"><span class="color-swatch" style="--swatch-color:${option.swatch}" aria-hidden="true"></span><span>${option.name}</span></span></label>`).join('')}</div></fieldset>`;
}
function selectedColor(prefix) {
  const value = [...document.querySelectorAll(`input[name="${prefix}-color"]:checked`)][0]?.value;
  return PASTEL_COLORS.includes(value) ? value : DEFAULT_PARTICIPANT_COLOR;
}
function selectedAvatar(prefix) {
  return [...document.querySelectorAll(`input[name="${prefix}-avatar"]:checked`)][0]?.value || '';
}
let profileTarget = null;
function openParticipantProfile(leagueId, participantId) {
  const league = leagues.find(l => l.id === leagueId);
  const participant = league?.participants.find(p => p.id === participantId && !p.removed);
  if (!participant || league.endDate < localDate() || !canEditParticipantGender(league, participant)) return;
  profileTarget = {leagueId, participantId};
  $('profile-name').textContent = `${participant.name} · ${league.name}`;
  $('profile-gender').value = participant.gender || '';
  $('profile-colors').innerHTML = colorPicker('profile', participantColor(participant));
  $('profile-avatars').innerHTML = avatarPicker('profile', participant.avatarId, participant.gender, participantColor(participant));
  $('profile-error').textContent = '';
  $('profile-dialog').showModal();
}
function promptMissingProfile() {
  if (!accountActions || $('profile-dialog').open) return;
  for (const league of leagues) {
    const participant = currentParticipants(league).find(p => p.userId === accountActions.userId && (p.needsProfileSetup || !p.gender || !validAvatar(p.avatarId)));
    if (participant && league.endDate >= localDate()) { openParticipantProfile(league.id, participant.id); return; }
  }
}
async function saveParticipantProfile(leagueId, participantId, gender, avatarId, color) {
  const league = leagues.find(l => l.id === leagueId);
  const participant = league?.participants.find(p => p.id === participantId && !p.removed);
  if (!participant || !canEditParticipantGender(league, participant)) return 'You can only customize your own participant profile.';
  if (league.endDate < localDate()) return 'This league has ended.';
  if (!['male','female'].includes(gender) || !avatarMatchesGender(avatarId, gender)) return 'Choose a gender and an avatar.';
  color = color === undefined ? participantColor(participant) : color;
  if (!PASTEL_COLORS.includes(color)) return 'Choose a favorite color from the palette.';
  if (accountActions && participant.userId === accountActions.userId) {
    try { await accountActions.setProfile(leagueId, gender, avatarId, color); return ''; }
    catch (error) { return error.message; }
  }
  const next = leagues.map(l => l.id === leagueId ? {...l, participants:l.participants.map(p => p.id === participantId ? {...p,gender,avatarId,color} : p)} : l);
  return persistCollection(LEAGUES_KEY, next, () => {leagues = next;}, 'Could not save your appearance. Browser storage is unavailable.');
}
function openParticipant() {
  const league = activeLeague();
  if (!league || league.readOnly || league.endDate < localDate()) return;
  $('participant-form').reset();
  $('participant-avatars').innerHTML = avatarPicker('participant');
  $('participant-colors').innerHTML = colorPicker('participant');
  selectedParticipantUser = null;
  ++suggestionRequest; clearTimeout(suggestionTimer);
  $('participant-suggestions').innerHTML = '';
  $('participant-account-choice').textContent = 'Add a participant without an account, or choose an existing user above.';
  $('participant-error').textContent = '';
  $('participant-league-name').textContent = league.name;
  $('participant-dialog').showModal();
}
let view = 'overview', toastTimer;
function toast(message) { $('toast').textContent = message; $('toast').classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('visible'), 4000); }
function save(next) {
  const finish = error => { if (error) toast(error); return !error; };
  const result = persistCollection(KEY, next, () => { state = next; }, 'Could not save. Browser storage is full or unavailable.');
  return result instanceof Promise ? result.then(finish) : finish(result);
}
function winners(game) {
  const best = (game.scoring === 'low' ? Math.min : Math.max)(...game.scores.map(s => s.score));
  return game.scores.filter(s => s.score === best).map(s => s.playerId);
}
function ranking() {
  return state.players.map(p => {
    const played = state.games.filter(g => g.scores.some(s => s.playerId === p.id));
    const wins = played.filter(g => winners(g).includes(p.id)).length;
    return {...p, played: played.length, wins, rate: played.length ? Math.round(wins / played.length * 100) : 0};
  }).sort((a,b) => b.wins-a.wins || b.rate-a.rate || a.name.localeCompare(b.name));
}
function avatar(p, index = state.players.findIndex(x => x.id === p.id)) {
  const chosen = AVATAR_OPTIONS.find(a => a.id === p.avatarId);
  if (chosen?.file) return `<span class="avatar participant-avatar" style="--participant-color:${participantPaint(p)}"><img src="avatars/${chosen.file}" alt="${escapeHTML(chosen.label)} avatar" class="chosen-avatar"></span>`;
  const gender = chosen?.gender || p.gender;
  if (['male','female'].includes(gender)) {
    const hairIndex = Math.max(0, HAIR_COLORS.indexOf(chosen?.hair || p.hairColor));
    return `<span class="avatar participant-avatar" style="--participant-color:${participantPaint(p)}"><span class="avatar-portrait" role="img" aria-label="${gender === 'male' ? 'Male' : 'Female'} avatar with ${HAIR_COLORS[hairIndex]} hair" style="background-image:url('avatars/${gender === 'male' ? 'boy' : 'girl'}-90s-hair.png');--hair-position:${hairIndex * 100 / 3}%"></span></span>`;
  }
  const colors = [['#e8eddc','#738352'],['#f3e8dc','#ac8e67'],['#e5eaf1','#7a8ca5'],['#eee5ed','#a185a0'],['#e1ece7','#6b8c7b']];
  const c = colors[Math.max(0,index) % colors.length];
  return `<span class="avatar" style="--bg:${p.color ? participantPaint(p) : c[0]};--ink:${c[1]}">${escapeHTML(p.name.trim().split(/\s+/).map(w => Array.from(w)[0]).slice(0,2).join('').toUpperCase())}</span>`;
}
function participantAvatar(p, league, index) {
  const portrait = avatar(p, index);
  if (league.endDate < localDate() || !canEditParticipantGender(league, p)) return portrait;
  return `<button type="button" class="avatar-edit" data-customize-participant="${escapeHTML(p.id)}" aria-label="Change avatar for ${escapeHTML(p.name)}" title="Change avatar">${portrait}</button>`;
}
function player(id) { return state.players.find(p => p.id === id); }
function setView(next) { view = next; render(); }
function render() {
  const ranks = ranking();
  const league = view === 'league' ? activeLeague() : null;
  $('league-detail').hidden = !league;
  if (league) {
    const ended = league.endDate < localDate();
    const date = new Date(league.endDate + 'T12:00:00').toLocaleDateString(undefined,{month:'long',day:'numeric',year:'numeric'});
    $('league-detail-date').textContent = `${ended ? 'Ended' : 'Runs through'} ${date} · ${ended ? 'League closed' : 'Active league'}${league.readOnly ? ' · Member' : ''}`;
    $('league-participant-count').textContent = `${currentParticipants(league).length} ${currentParticipants(league).length === 1 ? 'participant' : 'participants'}`;
    $('add-participant').hidden = ended || league.readOnly;
    $('delete-league').hidden = !!league.readOnly;
    $('invite-league').hidden = ended || !!league.readOnly;
    $('award-snacks').hidden = ended || !!league.readOnly;
    $('invite-league').textContent = accountActions ? 'Invite with a link' : 'Sign in to invite';
    $('league-participants').innerHTML = currentParticipants(league).length ? currentParticipants(league).map((p,i) => `<div class="player-card league-participant-card" style="--participant-color:${participantPaint(p)}"><div class="participant-heading">${participantAvatar(p,league,i)}<h3>${escapeHTML(p.name)}</h3></div>${ended || !canEditParticipantGender(league, p) ? '<p>League participant</p>' : `<label for="gender-${escapeHTML(p.id)}">Gender</label><select id="gender-${escapeHTML(p.id)}" data-participant-gender="${escapeHTML(p.id)}"><option value="" disabled ${!p.gender ? 'selected' : ''}>Choose male or female</option><option value="male" ${p.gender === 'male' ? 'selected' : ''}>Male</option><option value="female" ${p.gender === 'female' ? 'selected' : ''}>Female</option></select><button type="button" class="text-button color-customize" data-customize-participant="${escapeHTML(p.id)}" aria-label="Change favorite color for ${escapeHTML(p.name)}"><span class="participant-color-dot" aria-hidden="true"></span>Favorite color</button>`}${league.readOnly ? '' : `<button type="button" class="text-button danger" data-remove-participant="${escapeHTML(p.id)}">Remove participant</button>`}</div>`).join('') : '<div class="empty"><strong>Take the first seat.</strong>Add the people joining this league.</div>';
  }
  document.querySelectorAll('[data-remove-participant]').forEach(b => b.addEventListener('click', () => confirmLeagueRemoval('participant', b.dataset.removeParticipant)));
  document.querySelectorAll('[data-participant-gender]').forEach(s => s.addEventListener('change', () => setParticipantGender(activeLeagueId, s.dataset.participantGender, s.value)));
  $('add-player').hidden = !!league;
  $('log-game').hidden = !!league && (league.readOnly || league.endDate < localDate());
  $('stats').hidden = !!league;
  $('leagues-panel').hidden = view !== 'overview';
  $('leagues-list').innerHTML = leagues.length ? leagues.map(l => {
    const ended = l.endDate < localDate();
    const date = new Date(l.endDate + 'T12:00:00').toLocaleDateString(undefined, {month:'short', day:'numeric', year:'numeric'});
    return `<button type="button" class="league-card" data-open-league="${escapeHTML(l.id)}"><span><strong>${escapeHTML(l.name)}</strong><span class="league-card-meta">${ended ? 'Ended' : 'Ends'} ${escapeHTML(date)} · ${currentParticipants(l).length} ${currentParticipants(l).length === 1 ? 'participant' : 'participants'}</span></span><span class="league-status ${ended ? 'ended' : ''}">${ended ? 'Ended' : 'Active'} ↗</span></button>`;
  }).join('') : '<div class="empty"><strong>Your next rivalry starts here.</strong>Create a league and choose when the competition ends.</div>';
  document.querySelectorAll('[data-open-league]').forEach(b => b.addEventListener('click', () => openLeaguePage(b.dataset.openLeague)));
  document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $('view-label').textContent = {overview:'Overview',history:'Game history',players:'Players',league:league?.name}[view];
  $('title').innerHTML = {overview:'Every game counts<span>.</span>',history:'Nights worth remembering<span>.</span>',players:'Your kind of competition<span>.</span>',league:escapeHTML(league?.name || '') + '<span>.</span>'}[view];
  $('subtitle').textContent = {overview:'The wins, the close calls, and the “one more round” nights.',history:'Every score, every victory, every friendly rematch.',players:'Good company is the most important part of the game.',league:'Your league, your people, your next friendly rivalry.'}[view];
  $('hero').hidden = view !== 'overview'; $('leaderboard-panel').hidden = view !== 'overview';
  $('history-panel').hidden = view === 'players' || !!league; $('players-panel').hidden = view !== 'players';
  $('all-history').hidden = view !== 'overview'; $('history-title').textContent = view === 'history' ? 'All games' : 'Recent games';
  $('demo-banner').hidden = !state.demo || !!league;
  const counts = new Map(); state.games.forEach(g => counts.set(g.name,(counts.get(g.name)||0)+1));
  const favorite = [...counts].sort((a,b) => b[1]-a[1])[0];
  const leader = ranks.find(p => p.wins > 0);
  const leaders = leader ? ranks.filter(p => p.wins === leader.wins) : [];
  $('stats').innerHTML = [
    ['Games played',state.games.length,'Good times and counting','⚄'],
    ['At the table',state.players.length,'Friends in the game room','♧'],
    ['Current leader',leaders.length > 1 ? 'Tied at the top' : leader?.name || 'Up for grabs', leader ? `${leader.wins} ${leader.wins === 1 ? 'win' : 'wins'} · ${leaders.length > 1 ? leaders.length + ' players' : 'Bragging rights earned'}` : 'Your first win is waiting','♜'],
    ['Table favorite',favorite?.[0] || 'Your next pick',favorite ? `${favorite[1]} ${favorite[1] === 1 ? 'time' : 'times'} on the table` : 'Find your next obsession','◇']
  ].map(([label,value,detail,icon]) => `<div class="stat"><span class="stat-label">${label}</span><span class="stat-icon">${icon}</span><div class="stat-value" title="${escapeHTML(value)}">${escapeHTML(value)}</div><div class="stat-detail">${detail}</div></div>`).join('');
  $('leaderboard').innerHTML = ranks.length ? `<table><thead><tr><th>Rank</th><th>Player</th><th>Played</th><th>Wins</th><th>Win rate</th></tr></thead><tbody>${ranks.map((p,i) => `<tr><td class="rank ${i===0 && p.wins ? 'first' : ''}">${i===0 && p.wins ? '♛' : String(i+1).padStart(2,'0')}</td><td><div class="player-name">${avatar(p)}${escapeHTML(p.name)}</div></td><td>${p.played}</td><td class="wins">${p.wins}</td><td><span class="bar"><i style="width:${p.rate}%"></i></span>${p.rate}%</td></tr>`).join('')}</tbody></table>` : `<div class="empty"><strong>Your table is waiting.</strong>Add your friends, then log your first game.<br><button class="button primary" id="empty-add">＋ Add your first player</button><button class="button secondary" id="load-demo">Explore a demo</button></div>`;
  $('empty-add')?.addEventListener('click',openPlayer); $('load-demo')?.addEventListener('click',loadDemo);
  const games = [...state.games].sort((a,b) => b.date.localeCompare(a.date) || b.createdAt-a.createdAt);
  $('history').innerHTML = games.length ? (view === 'overview' ? games.slice(0,4) : games).map(g => {
    const win = winners(g); const date = new Date(g.date + 'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
    return `<div class="history-row"><div class="game-icon">⚄</div><div class="game-info"><strong>${escapeHTML(g.name)}</strong><p>${escapeHTML(date)} · ${g.scores.length} players · ${g.scoring === 'low' ? 'Lowest' : 'Highest'} score wins</p><p>${g.scores.map(s => `${escapeHTML(player(s.playerId).name)} ${s.score}`).join(' &nbsp;·&nbsp; ')}</p>${g.notes ? `<p class="note">${escapeHTML(g.notes)}</p>` : ''}</div><span class="winner">${win.length > 1 ? 'Shared win' : '♛ ' + escapeHTML(player(win[0]).name)}</span><button class="delete" data-delete="${escapeHTML(g.id)}" aria-label="Delete ${escapeHTML(g.name)} game" title="Delete game">×</button></div>`;
  }).join('') : '<div class="empty"><strong>The first chapter is yours.</strong>Your game nights will appear here. Let’s get a round in.</div>';
  document.querySelectorAll('[data-delete]').forEach(b => b.addEventListener('click',async () => {
    if (confirm('Delete this game? Its scores and wins will be removed.')) {
      if(await save({...state,games:state.games.filter(g => g.id !== b.dataset.delete)})) toast('Game removed.');
    }
  }));
  if (typeof renderLeagueResults === 'function') renderLeagueResults();
  document.querySelectorAll('[data-customize-participant]').forEach(b => b.addEventListener('click', () => openParticipantProfile(activeLeagueId, b.dataset.customizeParticipant)));
  $('players-list').innerHTML = ranks.length ? ranks.map(p => `<div class="player-card">${avatar(p)}<h3>${escapeHTML(p.name)}</h3><p>${p.played} played · ${p.wins} wins · ${p.rate}% win rate</p></div>`).join('') : '<div class="empty">Add a player to take the first seat.</div>';
}
function openPlayer() { $('player-form').reset(); $('player-error').textContent = ''; $('player-dialog').showModal(); }
function localDate() { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`; }
function openGame() {
  if (view === 'league') { openLeagueGame(); return; }
  if (state.players.length < 2) { toast('Add at least two players to log a game.'); openPlayer(); return; }
  $('game-form').reset(); $('game-error').textContent = ''; $('game-date').value = localDate(); $('game-date').max = localDate();
  $('suggestions').innerHTML = [...new Set(state.games.map(g => g.name))].map(n => `<option value="${escapeHTML(n)}"></option>`).join('');
  $('score-rows').innerHTML = state.players.map((p,i) => `<div class="score-row"><label><input type="checkbox" data-player="${escapeHTML(p.id)}" aria-label="Include ${escapeHTML(p.name)}">${avatar(p)}${escapeHTML(p.name)}</label><input type="number" step="any" min="-1000000000" max="1000000000" aria-label="Score for ${escapeHTML(p.name)}" placeholder="Score" disabled></div>`).join('');
  document.querySelectorAll('[data-player]').forEach(c => c.addEventListener('change',() => { const score = c.closest('.score-row').querySelector('[type=number]'); score.disabled = !c.checked; score.required = c.checked; if(c.checked) score.focus(); }));
  $('game-dialog').showModal();
}
$('back-to-leagues').addEventListener('click', () => setView('overview'));
$('add-participant').addEventListener('click', openParticipant);
$('participant-form').addEventListener('submit', async e => {
  e.preventDefault();
  let error;
  if (selectedParticipantUser && accountActions) {
    try { await accountActions.addParticipant(activeLeagueId, selectedParticipantUser.id, $('participant-gender').value, selectedAvatar('participant'), selectedColor('participant')); error = ''; }
    catch (failure) { error = failure.message; }
  } else error = await addParticipant(activeLeagueId, $('participant-name').value, $('participant-gender').value, selectedAvatar('participant'), selectedColor('participant'));
  $('participant-error').textContent = error;
  if (!error) { $('participant-dialog').close(); toast('Participant added to the league.'); }
});
$('create-league').addEventListener('click',openLeague);
$('league-form').addEventListener('submit',async e => {
  e.preventDefault();
  const error = await createLeague($('league-name').value, $('league-end-date').value);
  $('league-error').textContent = error;
  if (!error) { $('league-dialog').close(); toast('League created.'); promptMissingProfile(); }
});
$('player-form').addEventListener('submit',async e => {
  e.preventDefault(); const name = $('player-name').value.trim();
  if (!name) { $('player-error').textContent = 'Please enter a name.'; return; }
  if(state.players.some(p => p.name.toLocaleLowerCase() === name.toLocaleLowerCase())) { $('player-error').textContent = 'That name is already at the table.'; return; }
  if(await save({...state,players:[...state.players,{id:uid(),name}]})) { $('player-dialog').close(); toast(`${name} has a seat at the table.`); }
});
$('game-form').addEventListener('submit',async e => {
  e.preventDefault(); const name = $('game-name').value.trim();
  const scores = [...document.querySelectorAll('[data-player]:checked')].map(c => ({playerId:c.dataset.player,score:Number(c.closest('.score-row').querySelector('[type=number]').value)}));
  if(!name || scores.length < 2 || scores.some(s => !Number.isFinite(s.score))) { $('game-error').textContent = 'Enter a game name and scores for at least two players.'; return; }
  const date = $('game-date').value;
  if(!date || date > localDate()) { $('game-error').textContent = 'Choose a date up to today.'; return; }
  const game = {id:uid(),name,date,scoring:$('scoring').value,scores,notes:$('notes').value.trim(),createdAt:Date.now()};
  if(await save({...state,games:[...state.games,game]})) { $('game-dialog').close(); toast('Game saved. Bragging rights updated.'); }
});
async function loadDemo() {
  if(state.players.length || state.games.length) return;
  const players = ['Alex','Jamie','Sam','Riley'].map(name => ({id:uid(),name}));
  const samples = [['Catan',[10,8,7,6]],['Ticket to Ride',[92,118,103,97]],['Azul',[72,65,81,59]],['Catan',[8,7,10,9]],['Wingspan',[85,91,78,88]],['Azul',[89,72,81,68]]];
  const games = samples.map(([name,values],i) => { const d = new Date(); d.setDate(d.getDate()-(samples.length-i)*3); return {id:uid(),name,date:`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`,scoring:'high',scores:players.map((p,j) => ({playerId:p.id,score:values[j]})),notes:i===5 ? 'One more round turned into three.' : '',createdAt:i}; });
  await save({players,games,demo:true});
}
$('clear-demo').addEventListener('click',async () => { if(confirm('Clear this demo room, including any players or games you added to it?')) { await save({players:[],games:[],demo:false}); } });
$('add-player').addEventListener('click',openPlayer);
$('log-game').addEventListener('click',openGame); $('hero-log').addEventListener('click',openGame);
$('all-history').addEventListener('click',() => setView('history'));
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click',() => setView(b.dataset.view)));
document.querySelectorAll('.close').forEach(b => b.addEventListener('click',() => b.closest('dialog').close()));
render(); if(storageWarning) toast(storageWarning);


function removeLeagueItem(leagueId, kind, id) {
  const league = leagues.find(l => l.id === leagueId);
  if (!league || league.readOnly) return 'Only the league owner can remove items.';
  let next;
  if (kind === 'league') next = leagues.filter(l => l.id !== leagueId);
  else next = leagues.map(l => l.id !== leagueId ? l : kind === 'snack bonus'
    ? {...l, snackAwards:(l.snackAwards || []).filter(a => a.id !== id)} : kind === 'game'
    ? {...l, games:l.games.filter(g => g.id !== id)}
    : {...l, participants:l.participants.map(p => p.id === id ? {...p, removed:true} : p)});
  return persistCollection(LEAGUES_KEY, next, () => {
    leagues = next;
    if (kind === 'league') { activeLeagueId = null; view = 'overview'; }
  }, 'Could not save the removal. Browser storage is unavailable.');
}
let pendingRemoval = null;
function confirmLeagueRemoval(kind, id) {
  const league = activeLeague();
  if (!league || league.readOnly) return;
  pendingRemoval = {leagueId:league.id, kind, id};
  const name = kind === 'league' ? league.name : kind === 'snack bonus' ? 'Snack bonus' : kind === 'game'
    ? league.games.find(g => g.id === id)?.name : league.participants.find(p => p.id === id)?.name;
  $('confirm-title').textContent = `${kind === 'league' ? 'Delete league' : 'Remove ' + kind}?`;
  $('confirm-description').textContent = kind === 'league'
    ? `Delete “${name}”, all its participants and logged games? It will disappear from every member’s dashboard. This cannot be undone.`
    : kind === 'snack bonus' ? 'Remove this snack bonus? Each selected participant will lose the 1 point awarded by this submission.'
    : kind === 'game' ? `Remove “${name}” from this league? Its points will be removed from the standings. This cannot be undone.`
    : `Remove “${name}” from this league? They will lose access and leave the standings and future games. Past game results will be kept.`;
  $('confirm-error').textContent = '';
  $('confirm-submit').textContent = kind === 'league' ? 'Delete league' : 'Remove ' + kind;
  $('confirm-dialog').showModal();
}
$('delete-league').addEventListener('click', () => confirmLeagueRemoval('league'));
$('confirm-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!pendingRemoval) return;
  $('confirm-submit').disabled = true;
  try {
    const {leagueId, kind, id} = pendingRemoval;
    const error = await removeLeagueItem(leagueId, kind, id);
    $('confirm-error').textContent = error;
    if (!error) { $('confirm-dialog').close(); pendingRemoval = null; toast('Removed from the league.'); }
  } finally { $('confirm-submit').disabled = false; }
});
$('invite-league').addEventListener('click', async () => {
  if (!accountActions) { toast('Sign in to create league invitation links.'); return; }
  const league = activeLeague();
  if (!league || league.readOnly) return;
  $('invite-league').disabled = true;
  try {
    const result = await accountActions.invite(league.id);
    $('invite-url').value = result.url; $('invite-dialog').showModal();
  } catch (error) { toast(error.message); }
  finally { $('invite-league').disabled = false; }
});
$('copy-invite').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('invite-url').value); toast('Invitation link copied.'); }
  catch { $('invite-url').select(); toast('Select and copy the invitation link.'); }
});
let suggestionRequest = 0, suggestionTimer;
$('participant-name').addEventListener('input', () => {
  selectedParticipantUser = null;
  $('participant-account-choice').textContent = 'Add a participant without an account, or choose an existing user above.';
  $('participant-suggestions').innerHTML = '';
  clearTimeout(suggestionTimer);
  const request = ++suggestionRequest;
  const query = $('participant-name').value.trim();
  if (!accountActions || query.length < 2) return;
  suggestionTimer = setTimeout(async () => {
    try {
      const result = await accountActions.users(query);
      if (request !== suggestionRequest) return;
      const league = activeLeague();
      const users = result.users.filter(u => !currentParticipants(league).some(p => p.userId === u.id));
      $('participant-suggestions').innerHTML = users.map(u => `<button type="button" class="button secondary" data-user-suggestion="${u.id}">${escapeHTML(u.name)} · Account #${u.id}</button>`).join('');
      document.querySelectorAll('[data-user-suggestion]').forEach(b => b.addEventListener('click', () => {
        selectedParticipantUser = users.find(u => String(u.id) === b.dataset.userSuggestion);
        $('participant-name').value = selectedParticipantUser.name.slice(0,40);
        $('participant-account-choice').textContent = `Selected account: ${selectedParticipantUser.name} (#${selectedParticipantUser.id}). This league will appear on their dashboard.`;
        $('participant-suggestions').innerHTML = '';
      }));
    } catch (error) {
      if (request === suggestionRequest) $('participant-account-choice').textContent = 'User suggestions are unavailable. You can still add a participant without an account.';
    }
  }, 250);
});

$('profile-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!profileTarget || $('profile-submit').disabled) return;
  $('profile-submit').disabled = true;
  try {
    const error = await saveParticipantProfile(profileTarget.leagueId, profileTarget.participantId, $('profile-gender').value, selectedAvatar('profile'), selectedColor('profile'));
    $('profile-error').textContent = error;
    if (!error) { $('profile-dialog').close(); profileTarget = null; toast('Your league appearance has been saved.'); }
  } finally { $('profile-submit').disabled = false; }
});

$('participant-gender').addEventListener('change', () => {
  $('participant-avatars').innerHTML = avatarPicker('participant', selectedAvatar('participant'), $('participant-gender').value, selectedColor('participant'));
});
$('profile-gender').addEventListener('change', () => {
  $('profile-avatars').innerHTML = avatarPicker('profile', selectedAvatar('profile'), $('profile-gender').value, selectedColor('profile'));
});

$('participant-colors').addEventListener('change', () => {
  $('participant-avatars').innerHTML = avatarPicker('participant', selectedAvatar('participant'), $('participant-gender').value, selectedColor('participant'));
});
$('profile-colors').addEventListener('change', () => {
  $('profile-avatars').innerHTML = avatarPicker('profile', selectedAvatar('profile'), $('profile-gender').value, selectedColor('profile'));
});
