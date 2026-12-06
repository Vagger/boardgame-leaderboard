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
