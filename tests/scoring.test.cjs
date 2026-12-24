const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const crypto = require('node:crypto');
function app() {
  const elements = new Map();
  const storage = new Map();
  const context = vm.createContext({crypto, console, setTimeout, clearTimeout,
    document: {getElementById(id) { if(!elements.has(id)) elements.set(id, {addEventListener(){},classList:{add(){},remove(){},toggle(){}}}); return elements.get(id); }, querySelectorAll(){return [];}},
    localStorage: {getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},
  });
  vm.runInContext(fs.readFileSync('static/app.js','utf8'),context);
  return source => vm.runInContext(source,context);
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
  assert.equal(run(`addParticipant(leagues[0].id, '  Alex Smith  ')`), '');
  assert.equal(run(`leagues[0].participants[0].name`), 'Alex Smith');
  assert.equal(run(`leagues[1].participants.length`), 0);
  assert.notEqual(run(`addParticipant(leagues[0].id, 'alex smith')`), '');
  assert.equal(run(`addParticipant(leagues[1].id, 'Alex Smith')`), '');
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
  assert.notEqual(run(`addParticipant(leagues[0].id, ' ')`), '');
  run(`leagues[0].endDate = '2000-01-01'`);
  assert.match(run(`addParticipant(leagues[0].id, 'Alex')`), /ended/);
  run(`leagues[0].endDate = '9999-12-31'; localStorage.setItem = () => { throw Error('Full'); }`);
  assert.match(run(`addParticipant(leagues[0].id, 'Alex')`), /Could not save/);
  assert.equal(run(`leagues[0].participants.length`), 0);
});
