const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const crypto = require('node:crypto');
function app(initialStorage = {}) {
  const elements = new Map();
  const storage = new Map(Object.entries(initialStorage));
  const context = vm.createContext({crypto, console, setTimeout, clearTimeout, AbortController,
    document: {getElementById(id) { if(!elements.has(id)) elements.set(id, {setAttribute(){},addEventListener(event, handler){this.listeners ||= {}; this.listeners[event] = handler;},classList:{add(){},remove(){},toggle(){}}}); return elements.get(id); }, querySelectorAll(){return [];}},
    localStorage: {getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},
  });
  vm.runInContext(fs.readFileSync('docs/app.js','utf8'),context);
  vm.runInContext(fs.readFileSync('docs/league-games.js','utf8'),context);
  return Object.assign(source => vm.runInContext(source,context), {context, storage, elements});
}
test('highest and lowest scores award all tied winners', () => {
  const run = app();
  assert.equal(run(`JSON.stringify(winners({scoring:'high',scores:[{playerId:'a',score:10},{playerId:'b',score:10},{playerId:'c',score:-2}]}))`),'["a","b"]');
  assert.equal(run(`JSON.stringify(winners({scoring:'low',scores:[{playerId:'a',score:10},{playerId:'b',score:-2}]}))`),'["b"]');
});
test('rankings use participation and wins, and saved games survive reload data', () => {
  const run = app();
  run(`save({players:[{id:'a',name:'Alex'},{id:'b',name:'Sam'},{id:'c',name:'Riley'}],games:[{id:'g',name:'Azul',date:'2026-01-01',createdAt:1,scoring:'high',scores:[{playerId:'a',score:9},{playerId:'b',score:10}]}]})`);
  assert.equal(run(`JSON.stringify(ranking().map(p=>[p.name,p.played,p.wins,p.rate]))`),'[["Sam",1,1,100],["Alex",1,0,0],["Riley",0,0,0]]');
  assert.equal(run(`JSON.parse(localStorage.getItem(KEY)).games[0].name`),'Azul');
});
test('user content is escaped before rendering', () => {
  const run = app();
  assert.equal(run(`escapeHTML('<img src=x onerror="alert(1)">')`),'&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
});
test('league creation validates dates and persists trimmed names without changing the room', () => {
  const run = app();
  assert.equal(run(`createLeague('  Friday Night  ', '9999-12-31')`), '');
  assert.equal(run(`JSON.parse(localStorage.getItem(LEAGUES_KEY))[0].name`), 'Friday Night');
  assert.equal(run(`leagues[0].endDate`), '9999-12-31');
  assert.equal(run(`state.players.length + state.games.length`), 0);
  assert.notEqual(run(`createLeague('   ', '9999-12-31')`), '');
  assert.notEqual(run(`createLeague('Past league', '2000-01-01')`), '');
  assert.notEqual(run(`createLeague('Invalid date', '9999-02-30')`), '');
  assert.equal(run(`leagues.length`), 1);
});
test('failed storage leaves leagues unchanged and reports the failure', () => {
  const run = app();
  run(`localStorage.setItem = () => { throw Error('Storage full'); }`);
  assert.match(run(`createLeague('Friday Night', '9999-12-31')`), /Could not save/);
  assert.equal(run(`leagues.length`), 0);
});
test('league participants are isolated, persisted, and unique within each league', () => {
  const run = app();
  run(`createLeague('One', '9999-12-31'); createLeague('Two', '9999-12-31')`);
  assert.equal(run(`addParticipant(leagues[0].id, '  Alex Smith  ', 'male', 'male-brown')`), '');
  assert.equal(run(`leagues[0].participants[0].name`), 'Alex Smith');
  assert.equal(run(`leagues[1].participants.length`), 0);
  assert.notEqual(run(`addParticipant(leagues[0].id, 'alex smith', 'male', 'male-brown')`), '');
  assert.equal(run(`addParticipant(leagues[1].id, 'Alex Smith', 'male', 'male-brown')`), '');
  assert.equal(run(`JSON.parse(localStorage.getItem(LEAGUES_KEY))[1].participants[0].name`), 'Alex Smith');
  assert.equal(run(`state.players.length`), 0);
  run(`openLeaguePage(leagues[0].id)`);
  assert.equal(run(`document.getElementById('view-label').textContent`), 'One');
  assert.equal(run(`document.getElementById('history-panel').hidden`), true);
  assert.match(run(`document.getElementById('league-participants').innerHTML`), /Alex Smith/);
});
test('ended leagues and unavailable storage reject participant changes', () => {
  const run = app();
  run(`createLeague('One', '9999-12-31')`);
  assert.notEqual(run(`addParticipant(leagues[0].id, ' ', 'male', 'male-brown')`), '');
  run(`leagues[0].endDate = '2000-01-01'`);
  assert.match(run(`addParticipant(leagues[0].id, 'Alex', 'male', 'male-brown')`), /ended/);
  run(`leagues[0].endDate = '9999-12-31'; localStorage.setItem = () => { throw Error('Full'); }`);
  assert.match(run(`addParticipant(leagues[0].id, 'Alex', 'male', 'male-brown')`), /Could not save/);
  assert.equal(run(`leagues[0].participants.length`), 0);
});

test('participant gender is required and explicit avatar choice stays independent', () => {
  const run = app();
  run(`createLeague('One', '9999-12-31')`);
  assert.match(run(`addParticipant(leagues[0].id, 'Alex')`), /Choose male or female/);
  assert.equal(run(`addParticipant(leagues[0].id, 'Alex', 'female', 'female-brown')`), '');
  assert.equal(run(`JSON.parse(localStorage.getItem(LEAGUES_KEY))[0].participants[0].gender`), 'female');
  assert.match(run(`avatar(leagues[0].participants[0])`), /Female avatar/);
  run(`setParticipantGender(leagues[0].id, leagues[0].participants[0].id, 'male')`);
  assert.match(run(`avatar(leagues[0].participants[0])`), /Female avatar/);
  assert.equal(run(`JSON.parse(localStorage.getItem(LEAGUES_KEY))[0].participants[0].gender`), 'male');
  assert.match(run(`avatar({id:'legacy',name:'Alex Smith'})`), /AS/);
});

test('pastel colors stay saved when avatars change and existing participants get migrated', () => {
  const run = app();
  run(`createLeague('One','9999-12-31'); addParticipant(leagues[0].id,'Alex', 'female', 'female-brown')`);
  const color = run(`leagues[0].participants[0].color`);
  assert.equal(run(`PASTEL_COLORS.includes(leagues[0].participants[0].color)`), true);
  run(`setParticipantGender(leagues[0].id,leagues[0].participants[0].id,'male')`);
  assert.equal(run(`leagues[0].participants[0].color`), color);
  assert.match(run(`avatar(leagues[0].participants[0])`), /avatars\/girl-90s-hair.png/);
  const saved = run(`localStorage.getItem(LEAGUES_KEY)`);
  assert.equal(app({'tabletalk.leagues.v1':saved})(`leagues[0].participants[0].color`), color);
  const legacy = JSON.stringify([{id:'l',name:'Legacy',endDate:'9999-12-31',participants:[{id:'p',name:'Sam',sex:'girl'}]}]);
  const migrated = app({'tabletalk.leagues.v1':legacy});
  assert.equal(migrated(`leagues[0].participants[0].gender`), 'female');
  assert.equal(migrated(`'sex' in leagues[0].participants[0]`), false);
  assert.equal(migrated(`PASTEL_COLORS.includes(leagues[0].participants[0].color)`), true);
  assert.equal(migrated(`JSON.parse(localStorage.getItem(LEAGUES_KEY))[0].participants[0].color === leagues[0].participants[0].color`), true);
});

test('hair colors persist across reloads and avatar changes, including migrated participants', () => {
  const run = app();
  run(`createLeague('One','9999-12-31'); addParticipant(leagues[0].id,'Alex', 'female', 'female-brown')`);
  const hair = run(`leagues[0].participants[0].hairColor`);
  assert.equal(run(`HAIR_COLORS.includes(leagues[0].participants[0].hairColor)`), true);
  run(`setParticipantGender(leagues[0].id,leagues[0].participants[0].id,'male')`);
  assert.equal(run(`leagues[0].participants[0].hairColor`), hair);
  const saved = run(`localStorage.getItem(LEAGUES_KEY)`);
  assert.equal(app({'tabletalk.leagues.v1':saved})(`leagues[0].participants[0].hairColor`), hair);
  const legacy = JSON.stringify([{id:'l',name:'Old',endDate:'9999-12-31',participants:[{id:'p',name:'Sam',sex:'girl',color:'#f6d7df'}]}]);
  const migrated = app({'tabletalk.leagues.v1':legacy});
  assert.equal(migrated(`HAIR_COLORS.includes(leagues[0].participants[0].hairColor)`), true);
  assert.equal(migrated(`leagues[0].participants[0].color`), '#f6d7df');
  assert.equal(migrated(`JSON.parse(localStorage.getItem(LEAGUES_KEY))[0].participants[0].hairColor === leagues[0].participants[0].hairColor`), true);
});

function leagueGameSetup() {
  const run = app();
  run(`createLeague('League','9999-12-31'); createLeague('Other','9999-12-31'); addParticipant(leagues[0].id,'Alex', 'male', 'male-brown'); addParticipant(leagues[0].id,'Sam', 'female', 'female-brown'); addParticipant(leagues[0].id,'Riley', 'female', 'female-brown');`);
  run(`const fixtureGame = {bggId:'13',name:'Catan',complexity:2.3217}; const fixtureIds = leagues[0].participants.slice(0,2).map(p=>p.id);`);
  return run;
}
test('each game rounds to hundredths before totaling, including existing logs and half-cent values', () => {
  const run = leagueGameSetup();
  for (const [rating, expected] of [[2.8456,2.85],[2.8449,2.84],[1.005,1.01],[4.015,4.02],[0,0],[8.7654,8.77]]) {
    assert.equal(run(`gamePoints({source:'custom',points:${rating}})`), expected);
    if (rating >= 1 && rating <= 5) assert.equal(run(`gamePoints({complexity:${rating}})`), expected);
  }
  for (let i = 0; i < 2; i++) {
    assert.equal(run(`recordLeagueGame(leagues[0].id,{...fixtureGame,complexity:2.8456},fixtureIds,fixtureIds[0],localDate())`), '');
  }
  assert.equal(run(`leagueRanking(leagues[0])[0].points`), 5.7);
  assert.match(run(`bggCard({...fixtureGame,complexity:2.8456},false)`), /2\.85 points for a win/);
  run(`openLeaguePage(leagues[0].id)`);
  assert.match(run(`document.getElementById('league-games').innerHTML`), /\+2\.85 points/);
  const restored = app({'tabletalk.leagues.v1':run(`localStorage.getItem(LEAGUES_KEY)`)});
  assert.equal(restored(`leagueRanking(leagues[0])[0].points`), 5.7);
  assert.equal(restored(`leagues[0].games[0].complexity`), 2.8456);
});
test('league games award only the winner complexity points and preserve participation on reload', () => {
  const run = leagueGameSetup();
  assert.equal(run(`recordLeagueGame(leagues[0].id,fixtureGame,fixtureIds,fixtureIds[1],localDate())`), '');
  assert.equal(run(`recordLeagueGame(leagues[0].id,{...fixtureGame,complexity:1.2345},fixtureIds,fixtureIds[1],localDate())`), '');
  assert.equal(run(`JSON.stringify(leagueRanking(leagues[0]).map(p=>[p.name,p.played,p.wins,p.points]))`), '[["Sam",2,2,3.55],["Alex",2,0,0],["Riley",0,0,0]]');
  assert.equal(run(`leagues[1].games.length`), 0);
  const saved = run(`localStorage.getItem(LEAGUES_KEY)`);
  const reloaded = app({'tabletalk.leagues.v1':saved});
  assert.equal(reloaded(`leagueRanking(leagues[0])[0].points`), 3.55);
  assert.equal(reloaded(`leagues[0].games[0].complexity`), 2.3217);
});
test('league game validation rejects unknown players, unrated games, invalid winners and dates', () => {
  const run = leagueGameSetup();
  for (const source of [
    `recordLeagueGame(leagues[0].id,fixtureGame,fixtureIds,'unknown',localDate())`,
    `recordLeagueGame(leagues[0].id,fixtureGame,[fixtureIds[0],'outside'],fixtureIds[0],localDate())`,
    `recordLeagueGame(leagues[0].id,fixtureGame,[fixtureIds[0],fixtureIds[0]],fixtureIds[0],localDate())`,
    `recordLeagueGame(leagues[0].id,{...fixtureGame,complexity:null},fixtureIds,fixtureIds[0],localDate())`,
    `recordLeagueGame(leagues[0].id,fixtureGame,fixtureIds,fixtureIds[0],'2000-01-01')`,
    `recordLeagueGame(leagues[0].id,fixtureGame,fixtureIds,fixtureIds[0],'9999-12-31')`
  ]) assert.notEqual(run(source), '');
  assert.equal(run(`leagues[0].games.length`), 0);
  run(`leagues[0].endDate='2000-01-01'`);
  assert.match(run(`recordLeagueGame(leagues[0].id,fixtureGame,fixtureIds,fixtureIds[0],localDate())`), /ended/);
});
test('failed game storage does not award points; BGG descriptions are escaped', () => {
  const run = leagueGameSetup();
  run(`localStorage.setItem=()=>{throw Error('Full')}`);
  assert.match(run(`recordLeagueGame(leagues[0].id,fixtureGame,fixtureIds,fixtureIds[0],localDate())`), /Could not save/);
  assert.equal(run(`leagueRanking(leagues[0])[0].points`), 0);
  assert.match(run(`bggCard({...fixtureGame,description:'<script>bad()</script>'})`), /&lt;script&gt;/);
});
test('custom and BGG games share standings and survive reload without inventing BGG metadata', () => {
  const run = leagueGameSetup();
  assert.equal(run(`recordLeagueGame(leagues[0].id,{source:'custom',name:'  House Rules  ',points:7.5},fixtureIds,fixtureIds[1],localDate())`), '');
  assert.equal(run(`recordLeagueGame(leagues[0].id,fixtureGame,fixtureIds,fixtureIds[1],localDate())`), '');
  assert.equal(run(`leagueRanking(leagues[0])[0].points`), 9.82);
  assert.equal(run(`leagues[0].games[0].name`), 'House Rules');
  assert.equal(run(`'bggId' in leagues[0].games[0] || 'complexity' in leagues[0].games[0]`), false);
  const restored = app({'tabletalk.leagues.v1':run(`localStorage.getItem(LEAGUES_KEY)`)});
  assert.equal(restored(`leagueRanking(leagues[0])[0].points`), 9.82);
  restored(`openLeaguePage(leagues[0].id)`);
  assert.match(restored(`document.getElementById('league-games').innerHTML`), /Custom game · Manual points/);
  assert.doesNotMatch(restored(`document.getElementById('league-games').innerHTML`), /boardgame\/undefined/);
});
test('custom points accept four decimals, round awards to hundredths, and reject invalid amounts', () => {
  const run = leagueGameSetup();
  for (const points of ['-1','NaN','Infinity','1000001','1.12345',"'2'"])
    assert.notEqual(run(`recordLeagueGame(leagues[0].id,{source:'custom',name:'House Rules',points:${points}},fixtureIds,fixtureIds[0],localDate())`), '');
  assert.equal(run(`recordLeagueGame(leagues[0].id,{source:'custom',name:'House Rules',points:0},fixtureIds,fixtureIds[0],localDate())`), '');
  assert.equal(run(`recordLeagueGame(leagues[0].id,{source:'custom',name:'House Rules',points:8.7654},fixtureIds,fixtureIds[0],localDate())`), '');
  assert.equal(run(`leagueRanking(leagues[0]).find(p=>p.id===fixtureIds[0]).points`), 8.77);
  assert.equal(run(`leagueRanking(leagues[0]).find(p=>p.id===fixtureIds[1]).played`), 2);
  run(`leagues[0].endDate='2000-01-01'`);
  assert.match(run(`recordLeagueGame(leagues[0].id,{source:'custom',name:'No more games',points:1},fixtureIds,fixtureIds[0],localDate())`), /ended/);
});
test('custom game source switches clear the previous game selection', () => {
  const run = leagueGameSetup();
  run(`selectedBggGame={source:'bgg',...fixtureGame}; chooseGameSource('custom')`);
  assert.equal(run(`selectedBggGame`), null);
  assert.equal(run(`document.getElementById('custom-game-step').hidden`), false);
  assert.equal(run(`document.getElementById('bgg-search-step').hidden`), true);
  run(`selectedBggGame={source:'custom',name:'Manual',points:2}; chooseGameSource('bgg')`);
  assert.equal(run(`selectedBggGame`), null);
  assert.equal(run(`document.getElementById('custom-game-step').hidden`), true);
  assert.equal(run(`gameSource`), 'bgg');
  assert.equal(run(`document.getElementById('game-source-options').hidden`), false);
});

test('BGG search requests server previews and passes the chosen game to results', async () => {
  const run = leagueGameSetup();
  const calls = [];
  run(`document.getElementById('league-result-form').reset=()=>{}`);
  run.context.fetch = async (url, options) => {
    calls.push([url, options]);
    return {ok:true, json:async()=>({games:[{bggId:'13',name:'Catan',complexity:2.3217}],hasMore:true})};
  };
  run(`loggingLeagueId=leagues[0].id`);
  await run(`searchBgg(' Catan & friends ')`);
  assert.equal(calls[0][0], '/api/bgg/search?q=Catan%20%26%20friends&page=0');
  assert.equal(run(`document.getElementById('bgg-next').hidden`), false);
  assert.equal(run(`document.getElementById('bgg-search-submit').disabled`), false);
  assert.match(run(`document.getElementById('bgg-results').innerHTML`), /Catan/);
  run(`confirmBggGame('13')`);
  assert.equal(run(`selectedBggGame.source`), 'bgg');
  assert.equal(run(`selectedBggGame.complexity`), 2.3217);
  assert.equal(run(`document.getElementById('league-result-step').hidden`), false);
});

test('BGG failures keep manual entry available and stale searches cannot replace new results', async () => {
  const run = app();
  run.context.fetch = async () => ({ok:false,json:async()=>({error:'BGG is busy'})});
  await run(`searchBgg('Catan')`);
  assert.equal(run(`document.getElementById('bgg-search-status').textContent`), 'BGG is busy');
  run(`chooseGameSource('custom')`);
  assert.equal(run(`document.getElementById('custom-game-step').hidden`), false);
  let resolveOld;
  run.context.fetch = () => new Promise(resolve => { resolveOld=resolve; });
  const old = run(`searchBgg('Old search')`);
  run.context.fetch = async () => ({ok:true,json:async()=>({games:[],hasMore:false})});
  await run(`searchBgg('New search')`);
  resolveOld({ok:true,json:async()=>({games:[{name:'Old result'}],hasMore:true})});
  await old;
  assert.equal(run(`searchResults.length`), 0);
  assert.equal(run(`document.getElementById('bgg-next').hidden`), true);
});

test('account saves commit only after server confirmation and never write local storage', async () => {
  const run = app();
  run(`cloudWriter = async () => {};`);
  assert.equal(await run(`createLeague('Account league','9999-12-31')`), '');
  assert.equal(run(`leagues.length`), 1);
  assert.equal(run(`localStorage.getItem(LEAGUES_KEY)`), null);
  run(`cloudWriter = async () => { throw Error('Server unavailable'); };`);
  assert.equal(await run(`addParticipant(leagues[0].id,'Alex', 'male', 'male-brown')`), 'Server unavailable');
  assert.equal(run(`leagues[0].participants.length`), 0);
  assert.equal(await run(`save({players:[{id:'x',name:'X'}],games:[]})`), false);
  assert.equal(run(`state.players.length`), 0);
});

test('signed-in startup loads the account, preserves guest data, and writes revisions', async () => {
  const run = app({'tabletalk.v1':JSON.stringify({players:[{id:'guest',name:'Guest'}],games:[],demo:false})});
  run(`document.body = {classList:{add(){},remove(){}}};`);
  const calls = [];
  run.context.fetch = async (path, options) => {
    calls.push([path, options]);
    const body = path === '/api/session' ? {user:{name:'Account'},csrf:'csrf',nonce:'nonce',clientId:'client'}
      : path === '/api/data/room' ? {revision:4,value:{players:[],games:[],demo:false}}
      : options.method === 'PUT' ? {revision:3} : {revision:2,value:[]};
    return {ok:true,status:200,json:async()=>body};
  };
  await vm.runInContext(fs.readFileSync('docs/account.js','utf8'), run.context);
  assert.equal(run(`state.players.length`), 0);
  assert.equal(run(`document.getElementById('import-browser').hidden`), false);
  assert.equal(await run(`save({players:[{id:'p',name:'Saved'}],games:[],demo:false})`), true);
  const last = calls.at(-1);
  assert.equal(last[0], '/api/data/room');
  assert.equal(last[1].headers['X-CSRF-Token'], 'csrf');
  assert.equal(JSON.parse(last[1].body).revision, 4);
  assert.equal(JSON.parse(run.storage.get('tabletalk.v1')).players[0].name, 'Guest');
  assert.equal(run.storage.has('tabletalk.leagues.v1'), false);
});

test('account startup failure blocks editing instead of overwriting browser or server data', async () => {
  const run = app();
  run(`document.body = {classList:{add(){},remove(){}}};`);
  run.context.fetch = async () => { throw Error('Offline'); };
  await vm.runInContext(fs.readFileSync('docs/account.js','utf8'), run.context);
  assert.match(await run(`createLeague('Cloud','9999-12-31')`), /unavailable/);
  assert.equal(run(`leagues.length`), 0);
  assert.equal(run(`document.getElementById('account-retry').hidden`), false);
});

test('participant removal preserves history, excludes future games and recalculates standings', () => {
  const run = leagueGameSetup();
  run(`recordLeagueGame(leagues[0].id,{source:'custom',name:'Cards',points:3},fixtureIds,fixtureIds[0],localDate())`);
  assert.equal(run(`removeLeagueItem(leagues[0].id,'participant',fixtureIds[0])`), '');
  assert.equal(run(`currentParticipants(leagues[0]).length`), 2);
  assert.equal(run(`leagueRanking(leagues[0]).length`), 2);
  assert.equal(run(`leagues[0].games.length`), 1);
  assert.match(run(`recordLeagueGame(leagues[0].id,{source:'custom',name:'Cards',points:3},fixtureIds,fixtureIds[0],localDate())`), /participants/);
  assert.equal(run(`removeLeagueItem(leagues[0].id,'game',leagues[0].games[0].id)`), '');
  assert.equal(run(`leagues[0].games.length`), 0);
  assert.equal(run(`removeLeagueItem(leagues[0].id,'league')`), '');
  assert.equal(run(`leagues.length`), 1);
  assert.equal(run(`view`), 'overview');
});

test('shared league management is blocked and failed removals preserve data', async () => {
  const run = leagueGameSetup();
  run(`cloudWriter = async () => { throw Error('Offline'); }`);
  assert.equal(await run(`removeLeagueItem(leagues[0].id,'league')`), 'Offline');
  assert.equal(run(`leagues.length`), 2);
  run(`leagues[0].readOnly = true`);
  assert.match(run(`removeLeagueItem(leagues[0].id,'league')`), /owner/);
  assert.match(run(`addParticipant(leagues[0].id,'Other', 'female', 'female-brown')`), /owner/);
  assert.match(run(`recordLeagueGame(leagues[0].id,{source:'custom',name:'Cards',points:3},fixtureIds,fixtureIds[0],localDate())`), /owner/);
});

test('league removals first show a confirmation and explain preserved history', () => {
  const run = leagueGameSetup();
  run(`document.getElementById('confirm-dialog').showModal = () => {}; openLeaguePage(leagues[0].id)`);
  run(`confirmLeagueRemoval('participant',fixtureIds[0])`);
  assert.equal(run(`currentParticipants(leagues[0]).length`), 3);
  assert.match(run(`document.getElementById('confirm-description').textContent`), /Past game results will be kept/);
  run(`confirmLeagueRemoval('league')`);
  assert.equal(run(`leagues.length`), 2);
  assert.match(run(`document.getElementById('confirm-description').textContent`), /every member/);
});

test('invitation survives signed-in startup and acceptance reloads the dashboard', async () => {
  const run = app();
  let invitation;
  let chosenGender;
  run.context.location = {hash:'#invite=test-link',pathname:'/',search:''};
  run.context.URLSearchParams = URLSearchParams;
  run.context.history = {replaceState(){}};
  run.context.document.body = {classList:{add(){},remove(){}}};
  run.context.document.createElement = () => ({remove(){}, reportValidity(){return !!chosenGender.value;}, append(...children){this.children = children;}});
  run.context.document.getElementById('account-panel').appendChild = form => {invitation = form; chosenGender = form.children[1];};
  let accepted = false;
  run.context.fetch = async (path, options) => {
    if (path === '/api/invites/test-link/accept') {
      assert.equal(JSON.parse(options.body).gender, 'female');
      assert.equal(JSON.parse(options.body).avatarId, 'nane');
      assert.equal(JSON.parse(options.body).color, '#dcd8f5');
      accepted = true;
    }
    const body = path === '/api/session' ? {user:{name:'Member'},csrf:'csrf'}
      : path === '/api/invites/test-link' ? {name:'Wanderers'}
      : path === '/api/data/room' ? {revision:0,value:{players:[],games:[]}}
      : path === '/api/data/leagues' ? {revision:accepted ? 1 : 0,value:accepted ? [{id:'shared:1:l',name:'Joined league',endDate:'9999-12-31',participants:[],games:[],readOnly:true}] : []}
      : {ok:true};
    return {ok:true,status:200,json:async()=>body};
  };
  await vm.runInContext(fs.readFileSync('docs/account.js','utf8'), run.context);
  assert.equal(accepted, false);
  assert.equal(invitation.children[0].textContent, 'Gender');
  assert.equal(invitation.children[4].textContent, 'Accept league invitation');
  assert.match(invitation.children[3].innerHTML, /Favorite color/);
  assert.match(invitation.children[2].innerHTML, /Choose your gender/);
  await invitation.onsubmit({preventDefault(){}});
  assert.equal(accepted, false);
  chosenGender.value = 'female';
  chosenGender.onchange();
  assert.match(invitation.children[2].innerHTML, /Shai-Hulud/);
  assert.doesNotMatch(invitation.children[2].innerHTML, /friend-1/);
  assert.doesNotMatch(invitation.children[2].innerHTML, /value="female-|value="friend-6"/);
  assert.match(invitation.children[2].innerHTML, /value="suzie"/);
  assert.match(invitation.children[2].innerHTML, /value="nane"/);
  run.context.document.querySelectorAll = selector => selector === 'input[name="invite-avatar"]:checked' ? [{value:'nane'}] : selector === 'input[name="invite-color"]:checked' ? [{value:'#dcd8f5'}] : [];
  invitation.children[3].onchange();
  assert.match(invitation.children[2].innerHTML, /--participant-color:#8b5cf6/);
  await invitation.onsubmit({preventDefault(){}});
  assert.equal(accepted, true);
  assert.equal(run(`leagues[0].name`), 'Joined league');
  assert.equal(run(`leagues[0].readOnly`), true);
});

test('shared members can edit only their own gender and failed saves preserve the choice', async () => {
  const run = app();
  run(`leagues = [{id:'shared:1:l',name:'League',endDate:'9999-12-31',readOnly:true,games:[],participants:[
    {id:'self',name:'Me',userId:2,gender:'male'}, {id:'other',name:'Other',userId:3,gender:'female'}]}];
    let genderCalls = 0;
    accountActions = {userId:2, setGender:async (id, gender) => {genderCalls++; throw Error('Offline');}};
    openLeaguePage(leagues[0].id);`);
  const html = run(`document.getElementById('league-participants').innerHTML`);
  assert.match(html, /data-participant-gender="self"/);
  assert.doesNotMatch(html, /data-participant-gender="other"/);
  await run(`setParticipantGender(leagues[0].id, 'other', 'male')`);
  assert.equal(run(`genderCalls`), 0);
  await run(`setParticipantGender(leagues[0].id, 'self', 'female')`);
  assert.equal(run(`genderCalls`), 1);
  assert.equal(run(`leagues[0].participants[0].gender`), 'male');
  assert.equal(run(`document.getElementById('toast').textContent`), 'Offline');
});

test('signed-in league creation immediately loads the creator and preserves shared leagues', async () => {
  const run = app();
  run.context.document.body = {classList:{add(){},remove(){}}};
  const shared = {id:'shared:2:other',name:'Shared',endDate:'9999-12-31',participants:[],games:[],readOnly:true};
  const created = {id:'new',name:'Friday',endDate:'9999-12-31',participants:[{id:'creator',name:'Account',userId:1}],games:[]};
  let saved = false;
  let fail = false;
  const calls = [];
  run.context.fetch = async (path, options) => {
    calls.push([path, options]);
    if (path === '/api/leagues' && fail) return {ok:false,status:503,json:async()=>({error:'Unavailable'})};
    if (path === '/api/leagues') {
      assert.deepEqual(JSON.parse(options.body), {name:'Friday',endDate:'9999-12-31'});
      assert.equal(options.headers['X-CSRF-Token'], 'csrf');
      saved = true;
    }
    const body = path === '/api/session' ? {user:{id:1,name:'Account'},csrf:'csrf'}
      : path === '/api/data/room' ? {revision:0,value:{players:[],games:[],demo:false}}
      : path === '/api/data/leagues' ? {revision:saved ? 1 : 0,value:saved ? [created, shared] : [shared]}
      : {leagueId:'new'};
    return {ok:true,status:200,json:async()=>body};
  };
  await vm.runInContext(fs.readFileSync('docs/account.js','utf8'), run.context);
  assert.equal(await run(`createLeague('  Friday  ','9999-12-31')`), '');
  assert.equal(run(`leagues[0].participants[0].userId`), 1);
  assert.equal(run(`leagues[1].id`), shared.id);
  run(`openLeaguePage('new')`);
  assert.match(run(`document.getElementById('league-participants').innerHTML`), /Account/);
  assert.equal(run(`leagueRanking(leagues[0])[0].played`), 0);
  fail = true;
  assert.equal(await run(`createLeague('Friday','9999-12-31')`), 'Unavailable');
  assert.equal(run(`leagues.length`), 2);
  assert.equal(run(`localStorage.getItem(LEAGUES_KEY)`), null);
  assert.equal(calls.some(([,options]) => options.method === 'PUT'), false);
});

test('snack awards give each selected participant one point without changing games or wins', () => {
  const run = leagueGameSetup();
  run(`recordLeagueGame(leagues[0].id,{source:'custom',name:'Cards',points:2.5},fixtureIds,fixtureIds[0],localDate())`);
  assert.equal(run(`awardSnackPoints(leagues[0].id, fixtureIds)`), '');
  assert.equal(run(`JSON.stringify(leagueRanking(leagues[0]).map(p => [p.name,p.played,p.wins,p.snackPoints,p.points]))`),
    '[["Alex",1,1,1,3.5],["Sam",1,0,1,1],["Riley",0,0,0,0]]');
  assert.equal(run(`leagues[1].snackAwards`), undefined);
  const reloaded = app({'tabletalk.leagues.v1':run(`localStorage.getItem(LEAGUES_KEY)`)});
  assert.equal(reloaded(`leagueRanking(leagues[0])[0].points`), 3.5);
  assert.equal(reloaded(`awardSnackPoints(leagues[0].id, [leagues[0].participants[1].id])`), '');
  assert.equal(reloaded(`leagueRanking(leagues[0]).find(p => p.name === 'Sam').points`), 2);
  reloaded(`openLeaguePage(leagues[0].id)`);
  assert.match(reloaded(`document.getElementById('league-snacks').innerHTML`), /Alex, Sam · \+1 point each/);
  assert.match(reloaded(`document.getElementById('league-standings').innerHTML`), /Snack points/);
});

test('snack awards reject empty, duplicate, removed, outside and closed league selections', () => {
  const run = leagueGameSetup();
  for (const ids of ['[]', "['outside']", '[fixtureIds[0],fixtureIds[0]]', 'null']) {
    assert.notEqual(run(`awardSnackPoints(leagues[0].id, ${ids})`), '');
  }
  run(`removeLeagueItem(leagues[0].id,'participant',fixtureIds[0])`);
  assert.notEqual(run(`awardSnackPoints(leagues[0].id,[fixtureIds[0]])`), '');
  run(`leagues[0].endDate = '2000-01-01'`);
  assert.match(run(`awardSnackPoints(leagues[0].id,[fixtureIds[1]])`), /ended/);
  run(`leagues[0].endDate = '9999-12-31'; leagues[0].readOnly = true; openLeaguePage(leagues[0].id)`);
  assert.match(run(`awardSnackPoints(leagues[0].id,[fixtureIds[1]])`), /owner/);
  assert.equal(run(`document.getElementById('award-snacks').hidden`), true);
  assert.equal(run(`leagues[0].snackAwards`), undefined);
});

test('failed snack saves leave points unchanged; removal reverses only its own award', async () => {
  const run = leagueGameSetup();
  run(`cloudWriter = async () => {throw Error('Offline')}`);
  assert.equal(await run(`awardSnackPoints(leagues[0].id,fixtureIds)`), 'Offline');
  assert.equal(run(`leagueRanking(leagues[0])[0].points`), 0);
  run(`cloudWriter = null; awardSnackPoints(leagues[0].id,fixtureIds); awardSnackPoints(leagues[0].id,[fixtureIds[1]])`);
  assert.equal(run(`removeLeagueItem(leagues[0].id,'snack bonus',leagues[0].snackAwards[0].id)`), '');
  assert.equal(run(`leagueRanking(leagues[0]).find(p => p.name === 'Alex').points`), 0);
  assert.equal(run(`leagueRanking(leagues[0]).find(p => p.name === 'Sam').points`), 1);
  run(`removeLeagueItem(leagues[0].id,'participant',fixtureIds[1])`);
  assert.equal(run(`leagues[0].snackAwards.length`), 1);
  assert.equal(run(`leagueRanking(leagues[0]).some(p => p.name === 'Sam')`), false);
  const reloaded = app({'tabletalk.leagues.v1':run(`localStorage.getItem(LEAGUES_KEY)`)});
  assert.equal(reloaded(`leagues[0].snackAwards.length`), 1);
});

test('snack dialog lists current participants and prevents a second submit during saving', async () => {
  const run = leagueGameSetup();
  run(`document.getElementById('snacks-form').reset = () => {};
    document.getElementById('snacks-dialog').showModal = () => {};
    document.getElementById('snacks-dialog').close = () => {};
    removeLeagueItem(leagues[0].id,'participant',leagues[0].participants[2].id);
    openLeaguePage(leagues[0].id); openSnacks();
    let snackWrites = 0;
    let finishSnackSave;
    cloudWriter = () => {snackWrites++; return new Promise(resolve => {finishSnackSave = resolve;});};`);
  assert.match(run(`document.getElementById('snack-participants').innerHTML`), /Alex/);
  assert.match(run(`document.getElementById('snack-participants').innerHTML`), /Sam/);
  assert.doesNotMatch(run(`document.getElementById('snack-participants').innerHTML`), /Riley/);
  const id = run(`fixtureIds[0]`);
  run.context.document.querySelectorAll = selector => selector === '[data-snack-participant]:checked' ? [{dataset:{snackParticipant:id}}] : [];
  const submit = run.elements.get('snacks-form').listeners.submit;
  const first = submit({preventDefault(){}});
  await submit({preventDefault(){}});
  assert.equal(run(`snackWrites`), 1);
  assert.equal(run(`document.getElementById('submit-snacks').disabled`), true);
  run(`finishSnackSave()`);
  await first;
  assert.equal(run(`leagueRanking(leagues[0]).find(p=>p.id===fixtureIds[0]).points`), 1);
  assert.equal(run(`document.getElementById('submit-snacks').disabled`), false);
});

test('avatar selection is required and the shared sandworm persists across gender changes', async () => {
  const run = app();
  run(`createLeague('Avatars','9999-12-31')`);
  assert.match(run(`addParticipant(leagues[0].id,'Alex','male')`), /Choose an avatar/);
  assert.match(run(`addParticipant(leagues[0].id,'Alex','male','../../secret')`), /Choose an avatar/);
  assert.equal(run(`addParticipant(leagues[0].id,'Alex','female','shai-hulud')`), '');
  assert.match(run(`avatar(leagues[0].participants[0])`), /avatars\/shai-hulud.png/);
  await run(`setParticipantGender(leagues[0].id,leagues[0].participants[0].id,'male')`);
  assert.equal(run(`leagues[0].participants[0].avatarId`), 'shai-hulud');
  assert.equal(await run(`saveParticipantProfile(leagues[0].id,leagues[0].participants[0].id,'male','friend-4')`), '');
  const reloaded = app({'tabletalk.leagues.v1':run(`localStorage.getItem(LEAGUES_KEY)`)});
  assert.equal(reloaded(`leagues[0].participants[0].avatarId`), 'friend-4');
  assert.match(reloaded(`avatar(leagues[0].participants[0])`), /friend-4.png/);
  assert.equal(run(`AVATAR_OPTIONS.length`), 19);
  assert.equal((run(`avatarPicker('test', null, 'male')`).match(/type="radio"/g) || []).length, 12);
  for (const [name, gender] of [['suzie','female'], ['levon','male'], ['norayr','male'], ['nane','female']]) {
    assert.equal(await run(`saveParticipantProfile(leagues[0].id,leagues[0].participants[0].id,'${gender}','${name}')`), '');
    const saved = app({'tabletalk.leagues.v1':run(`localStorage.getItem(LEAGUES_KEY)`)});
    assert.equal(saved(`leagues[0].participants[0].avatarId`), name);
    assert.match(saved(`avatar(leagues[0].participants[0])`), new RegExp(`avatars/${name}.png`));
  }
  for (const option of JSON.parse(run(`JSON.stringify(AVATAR_OPTIONS)`))) {
    if (option.file) assert.equal(fs.existsSync('docs/avatars/'+option.file), true);
  }
});

test('added account members are prompted to confirm their profile and cannot customize others', async () => {
  const run = app();
  run(`leagues = [{id:'shared:1:l',name:'League',endDate:'9999-12-31',readOnly:true,games:[],participants:[
    {id:'me',name:'Me',userId:2,gender:'male',avatarId:'friend-1',needsProfileSetup:true},
    {id:'other',name:'Other',userId:3,gender:'female',avatarId:'friend-2'}]}];
    let openedProfile = false;
    document.getElementById('profile-dialog').showModal = () => {openedProfile = true;};
    let selectedProfile;
    accountActions = {userId:2,setProfile:async (id,gender,avatarId) => {selectedProfile = {id,gender,avatarId};}};
    promptMissingProfile();`);
  assert.equal(run(`openedProfile`), true);
  assert.match(run(`document.getElementById('profile-avatars').innerHTML`), /friend-1" required checked/);
  assert.equal(await run(`saveParticipantProfile(leagues[0].id,'me','female','shai-hulud')`), '');
  assert.equal(run(`selectedProfile.avatarId`), 'shai-hulud');
  assert.match(await run(`saveParticipantProfile(leagues[0].id,'other','male','friend-1')`), /own/);
  run(`accountActions.setProfile = async () => {throw Error('Offline')}`);
  assert.equal(await run(`saveParticipantProfile(leagues[0].id,'me','male','friend-5')`), 'Offline');
  assert.equal(run(`leagues[0].participants[0].avatarId`), 'friend-1');
});

test('avatar picker hides captions and filters portraits by gender with the sandworm shared', () => {
  const run = app();
  const male = run(`avatarPicker('test', 'friend-3', 'male')`);
  const female = run(`avatarPicker('test', 'friend-3', 'female')`);
  assert.equal((male.match(/type="radio"/g) || []).length, 12);
  assert.equal((female.match(/type="radio"/g) || []).length, 8);
  assert.match(male, /value="norayr" required\s+aria-label="Norayr"/);
  assert.match(female, /value="nane" required\s+aria-label="Nane"/);
  assert.doesNotMatch(male, /value="nane"/);
  assert.doesNotMatch(female, /value="norayr"/);
  assert.match(male, /value="levon" required\s+aria-label="Levon"/);
  assert.match(female, /value="suzie" required\s+aria-label="Suzie"/);
  assert.doesNotMatch(male, /value="suzie"/);
  assert.doesNotMatch(female, /value="levon"/);
  assert.match(male, /value="friend-3" required checked/);
  assert.doesNotMatch(male, /value="female-|value="friend-6"/);
  assert.match(female, /value="friend-6"/);
  assert.doesNotMatch(female, /value="male-|value="friend-[1-5]"|checked/);
  for (const html of [male, female]) {
    assert.match(html, /value="shai-hulud"/);
    assert.match(html, /aria-label=/);
    assert.doesNotMatch(html, />Friend [1-5]</);
    assert.doesNotMatch(html, />Shai-Hulud</);
  }
  assert.doesNotMatch(run(`avatarPicker('test')`), /type="radio"/);
});

test('changing gender clears incompatible avatar selection and keeps the shared sandworm', () => {
  const run = app();
  run.context.document.querySelectorAll = () => [{value:'friend-2'}];
  run.elements.get('participant-gender').value = 'female';
  run.elements.get('participant-gender').listeners.change();
  assert.doesNotMatch(run.elements.get('participant-avatars').innerHTML, /friend-[1-5]"|checked/);
  run.context.document.querySelectorAll = () => [{value:'shai-hulud'}];
  run.elements.get('profile-gender').value = 'female';
  run.elements.get('profile-gender').listeners.change();
  assert.match(run.elements.get('profile-avatars').innerHTML, /value="shai-hulud" required checked/);
});

test('editable current avatars are buttons while other members and ended leagues stay view-only', () => {
  const run = app();
  run(`accountActions = {userId:2};`);
  assert.match(run(`participantAvatar({id:'me',name:'Me',userId:2,avatarId:'friend-1'},{readOnly:true,endDate:'9999-12-31'})`), /<button[^>]+aria-label="Change avatar for Me"/);
  assert.doesNotMatch(run(`participantAvatar({id:'other',name:'Other',userId:3,avatarId:'friend-1'},{readOnly:true,endDate:'9999-12-31'})`), /<button/);
  assert.doesNotMatch(run(`participantAvatar({id:'me',name:'Me',userId:2,avatarId:'friend-1'},{endDate:'2000-01-01'})`), /<button/);
});

test('favorite colors include the requested palette and persist across league appearance changes', async () => {
  const run = app();
  for (const name of ['Red','Green','Blue','Yellow','Pink','Purple','Grey','Black']) {
    assert.equal(run(`COLOR_OPTIONS.some(option => option.name === '${name}')`), true);
  }
  assert.equal(run(`COLOR_OPTIONS.length`), 13);
  const black = run(`COLOR_OPTIONS.find(option => option.name === 'Black').value`);
  assert.notEqual(black, '#000000');
  assert.match(run(`colorPicker('test', '${black}')`), new RegExp(`value="${black}" required checked`));
  run(`createLeague('Colors','9999-12-31'); addParticipant(leagues[0].id,'Alex','male','friend-1','#f3c3c3')`);
  assert.equal(run(`leagues[0].participants[0].color`), '#f3c3c3');
  assert.equal(await run(`saveParticipantProfile(leagues[0].id,leagues[0].participants[0].id,'male','friend-4','${black}')`), '');
  const saved = run(`localStorage.getItem(LEAGUES_KEY)`);
  const reloaded = app({'tabletalk.leagues.v1':saved});
  assert.equal(reloaded(`leagues[0].participants[0].color`), black);
  reloaded(`openLeaguePage(leagues[0].id)`);
  for (const id of ['league-participants','league-standings']) {
    assert.match(reloaded(`document.getElementById('${id}').innerHTML`), new RegExp('--participant-color:'+reloaded(`participantPaint(leagues[0].participants[0])`)));
  }
  await reloaded(`saveParticipantProfile(leagues[0].id,leagues[0].participants[0].id,'male','friend-1')`);
  assert.equal(reloaded(`leagues[0].participants[0].color`), black);
});

test('members send only their own color updates and failed saves preserve their appearance', async () => {
  const run = app();
  run(`leagues = [{id:'shared:1:l',name:'League',endDate:'9999-12-31',readOnly:true,games:[],participants:[
    {id:'me',name:'Me',userId:2,gender:'male',avatarId:'friend-1',color:'#cfe9e3'},
    {id:'other',name:'Other',userId:3,gender:'female',avatarId:'friend-6',color:'#dcd8f5'}]}];
    let savedColor = null;
    accountActions = {userId:2,setProfile:async (id,gender,avatarId,color) => {savedColor = color;}};`);
  assert.equal(await run(`saveParticipantProfile(leagues[0].id,'me','male','friend-1','#b7bdc7')`), '');
  assert.equal(run(`savedColor`), '#b7bdc7');
  assert.match(await run(`saveParticipantProfile(leagues[0].id,'other','female','friend-6','#f3c3c3')`), /own/);
  assert.match(await run(`saveParticipantProfile(leagues[0].id,'me','male','friend-1','red;bad')`), /palette/);
  run(`accountActions.setProfile = async () => {throw Error('Offline')}`);
  assert.equal(await run(`saveParticipantProfile(leagues[0].id,'me','male','friend-1','#b7bdc7')`), 'Offline');
  assert.equal(run(`leagues[0].participants[0].color`), '#cfe9e3');
});

test('color previews update without clearing the selected avatar', () => {
  const run = app();
  run.context.document.querySelectorAll = selector => selector === 'input[name="profile-avatar"]:checked' ? [{value:'friend-6'}] : selector === 'input[name="profile-color"]:checked' ? [{value:'#f6d7df'}] : [];
  run.elements.get('profile-gender').value = 'female';
  run.elements.get('profile-colors').listeners.change();
  const html = run.elements.get('profile-avatars').innerHTML;
  assert.match(html, /value="friend-6" required checked/);
  assert.match(html, /--participant-color:#f472b6/);
  assert.doesNotMatch(html, /value="friend-[1-5]"/);
});


test('Wanderers suggestions follow the league in participant and shared profile dialogs', () => {
  const run = app();
  run(`leagues = [{id:'w',name:'  WANDERERS  ',endDate:'9999-12-31',participants:[],games:[]},
    {id:'other',name:'Other',endDate:'9999-12-31',participants:[],games:[]}]; activeLeagueId = 'w';`);
  const ids = html => [...html.matchAll(/name="[^" ]+-avatar" value="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(ids(run(`avatarPicker('participant', null, 'male')`)), ['friend-2','levon','norayr','shai-hulud']);
  assert.deepEqual(ids(run(`avatarPicker('participant', null, 'female')`)), ['suzie','nane','shai-hulud']);
  run(`profileTarget = {leagueId:'w'}; activeLeagueId = 'other';`);
  assert.deepEqual(ids(run(`avatarPicker('profile', 'nane', 'female')`)), ['suzie','nane','shai-hulud']);
  assert.equal(ids(run(`avatarPicker('participant', null, 'male')`)).length, 12);
  assert.match(run(`avatar({avatarId:'friend-2',name:'Vahe'})`), /avatars\/vahe.png/);
  assert.match(run(`avatarPicker('profile', null, 'male')`), /aria-label="Vahe"/);
  run(`leagues[0].readOnly = true; leagues[0].id = 'shared:1:w'; profileTarget.leagueId = 'shared:1:w';`);
  assert.deepEqual(ids(run(`avatarPicker('profile', null, 'male')`)), ['friend-2','levon','norayr','shai-hulud']);
});
