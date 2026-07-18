/**
 * verify-spawn-primary-team.js — behavioural red-first proof of task 113.
 *
 * THE BUG. In the map editor, placing TDM/CTF spawns with mirror OFF assigned the PRIMARY
 * spawn's team by a running 1,2,1,2 counter (`placeSpawnAt`), ignoring WHERE you clicked.
 * So two clicks in the SAME base produced a team-1 AND a team-2 spawn in one base — a player
 * spawns in the enemy base. (B3 already fixed the mirror PARTNER's team; this is the primary.)
 *
 * THE FIX (task 113). `autoTeamForPrimary(sx,sz,spawns)` decides the team by GEOMETRY — the
 * side of the team axis (deriveTeamAxis), the same rule B3 gave partners — so same-side clicks
 * get the same team.
 *
 * HOW THIS IS HONEST: loads the REAL mapEditor.js in a vm and drives the module's OWN
 * placeSpawnAt through the __mapEditorTestApi seam (setMirrorMode/placeSpawnAt/spawnTeams).
 *
 * RED-FIRST, BUILT IN (Std 12/14): GREEN arm = current file. RED arm = the SAME file with
 * autoTeamForPrimary's body replaced by the OLD counter (brace-matched + asserted to apply —
 * a silent no-op would counterfeit a pass). Same harness drives both; the counter alternates
 * (bug) where the geometry rule stays consistent.
 *
 * Pure Node — no server/browser/clock. Load-immune.
 * EXIT: 0 all discriminate · 1 a scenario failed / went vacuous · 2 could not run.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const EDITOR = path.join(ROOT, 'mapEditor.js');

let failures = 0;
function pass(m) { console.log('  ✅ ' + m); }
function fail(m) { console.log('  ❌ ' + m); failures++; }
function blocked(m) { console.log('\n🚧 BLOCKED — COULD NOT VERIFY: ' + m); process.exit(2); }

// Brace-match a function body out of source.
function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) return null;
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return { start, end: i + 1, text: src.slice(start, i + 1) };
  }
  return null;
}

// The RED arm: autoTeamForPrimary replaced by the pre-113 counter (position-blind alternation).
function buildRed(src) {
  const fn = extractFn(src, 'autoTeamForPrimary');
  if (!fn) blocked('could not locate autoTeamForPrimary in mapEditor.js to build the RED arm ' +
    '(a silent no-op here would counterfeit a pass — Std 14)');
  const counter =
    'function autoTeamForPrimary(sx, sz, spawns) { var c1 = 0, c2 = 0; for (var i = 0; i < spawns.length; i++) { ' +
    'if (spawns[i].team === 1) c1++; if (spawns[i].team === 2) c2++; } return (c1 <= c2) ? 1 : 2; }';
  return src.slice(0, fn.start) + counter + src.slice(fn.end);
}

// ── universal DOM + THREE stubs (enough to load + run placeSpawnAt/rebuildSpawnMeshes) ──
function domEl() {
  const cl = { add() {}, remove() {}, contains() { return false; }, toggle() {} };
  return new Proxy(function () {}, {
    get(t, k) {
      if (k === 'classList') return cl;
      if (k === 'style') return {};
      if (k === 'value') return '';
      if (k === 'textContent' || k === 'innerHTML') return '';
      if (k === 'children' || k === 'childNodes') return [];
      if (k === 'appendChild') return (c) => c;
      if (k === Symbol.toPrimitive) return () => '';
      return domEl();
    }, set() { return true; }, apply() { return domEl(); }
  });
}
function makeThree() {
  const obj = function () {
    return { position: { set() {} }, rotation: {}, scale: { set() {} }, children: [],
      add() {}, remove() {}, traverse(fn) { fn(this); }, userData: {}, dispose() {},
      getWorldDirection(t) { return t; } };
  };
  const h = { get() { return new Proxy(obj, h); }, construct() { return obj(); }, apply() { return obj(); } };
  return new Proxy(obj, h);
}
function makeSandbox() {
  const doc = { getElementById: () => domEl(), querySelector: () => domEl(), querySelectorAll: () => [],
    createElement: () => domEl(), addEventListener() {}, removeEventListener() {},
    body: domEl(), documentElement: domEl(), get activeElement() { return { tagName: 'BODY' }; }, exitPointerLock() {} };
  const win = { innerWidth: 1280, innerHeight: 720, addEventListener() {}, removeEventListener() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, confirm: () => true, alert() {},
    spawnFacingRadians: (sp) => ((sp && sp.facing) || 0) * Math.PI / 180, safeRequestPointerLock() {},
    // task 110 made rebuildSpawnMeshes read window.getTeamColor for the marker colour.
    // placeSpawnAt drives through rebuildSpawnMeshes AFTER autoTeamForPrimary has already
    // decided the team, so this is cosmetic to the thing under test — any hex is fine.
    getTeamColor: () => 0xffffff };
  return { window: win, document: doc, THREE: makeThree(), console: { log() {}, warn() {}, error() {} },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, setTimeout: () => 0, clearTimeout() {},
    confirm: win.confirm, alert: win.alert, Math, JSON, Object, Array, parseInt, parseFloat,
    isFinite, isNaN, Date, String, Number, Boolean, Proxy, Symbol };
}
function loadArm(src, label) {
  const sb = makeSandbox(); vm.createContext(sb);
  try { new vm.Script(src, { filename: label + ':mapEditor.js' }).runInContext(sb); }
  catch (e) { blocked(label + ' arm threw on load: ' + String((e && e.stack) || e).split('\n').slice(0, 4).join(' | ')); }
  const api = sb.window.__mapEditorTestApi;
  if (!api) blocked(label + ' arm did not expose __mapEditorTestApi');
  for (const h of ['placeSpawnAt', 'setMirrorMode', 'spawnTeams', 'setSpawnMode', 'setMapData', '_boot'])
    if (typeof api[h] !== 'function') blocked(label + ' arm missing test hook ' + h + ' (task-113 seam)');
  return api;
}

// Drive: fresh TDM map, mirror OFF, place spawns at the given [x,z] points; return their teams.
function placeAll(src, label, points) {
  const api = loadArm(src, label);
  api._boot({ add() {}, remove() {} },
    { domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }) } }, {});
  api.setMapData({ name: 't', arena: { width: 80, length: 80, wallHeight: 3 }, objects: [], spawns: { tdm: [] } });
  api.setSpawnMode('tdm');
  api.setMirrorMode('off');
  for (const p of points) api.placeSpawnAt(p[0], p[1]);
  return api.spawnTeams();
}

console.log('verify-spawn-primary-team.js — task 113 (geometry-decided primary spawn team)\n');
if (!fs.existsSync(EDITOR)) blocked('mapEditor.js not found');
const fixedSrc = fs.readFileSync(EDITOR, 'utf8');
const redSrc = buildRed(fixedSrc);
console.log('Arms: GREEN = current mapEditor.js;  RED = autoTeamForPrimary replaced by the pre-113 counter\n');

// Team axis for the default map is Z. z<0 is one base, z>0 the other.
// Scenario A — TWO clicks in the SAME base (both z<0): the bug is opposing teams in one base.
console.log('A — two spawns in the SAME base (mirror off, both z = -20):');
const gA = placeAll(fixedSrc, 'GREEN', [[-5, -20], [5, -20]]);
const rA = placeAll(redSrc, 'RED', [[-5, -20], [5, -20]]);
if (gA.length === 2 && gA[0] === gA[1]) {
  if (rA.length === 2 && rA[0] !== rA[1]) pass('GREEN same team ' + JSON.stringify(gA) + '; RED opposing teams in one base ' + JSON.stringify(rA) + ' (the bug). RED≠GREEN.');
  else fail('VACUOUS — RED did not reproduce the counter bug (got ' + JSON.stringify(rA) + ')');
} else fail('GREEN did not give both spawns the same team (got ' + JSON.stringify(gA) + ')');

// Scenario B — opposite bases get opposite teams (the feature still works).
console.log('\nB — spawns in OPPOSITE bases (z = -20 then z = +20) get different teams:');
const gB = placeAll(fixedSrc, 'GREEN', [[0, -20], [0, 20]]);
if (gB.length === 2 && gB[0] !== gB[1]) pass('GREEN opposite bases → opposite teams ' + JSON.stringify(gB) + ' (not everyone one team).');
else fail('GREEN should give opposite bases different teams (got ' + JSON.stringify(gB) + ')');

// Scenario C — TWO spawns in base 1 then ONE in base 2 (the realistic uneven-authoring case).
// Geometry gives [1,1,2] (by side); the counter alternates to [1,2,1] — wrong on both the 2nd
// (enemy team in base 1) and the 3rd (team 1 in base 2).
console.log('\nC — two spawns in base 1 (z=-20) then one in base 2 (z=+20): geometry [1,1,2], counter alternates:');
const gC = placeAll(fixedSrc, 'GREEN', [[-5, -20], [5, -20], [0, 20]]);
const rC = placeAll(redSrc, 'RED', [[-5, -20], [5, -20], [0, 20]]);
if (JSON.stringify(gC) === JSON.stringify([1, 1, 2])) {
  if (JSON.stringify(rC) !== JSON.stringify(gC)) pass('GREEN by side ' + JSON.stringify(gC) + '; RED counter ' + JSON.stringify(rC) + ' (enemy team in base 1, own team in base 2). RED≠GREEN.');
  else fail('VACUOUS — RED counter matched geometry (got ' + JSON.stringify(rC) + ')');
} else fail('GREEN should be [1,1,2] by side (got ' + JSON.stringify(gC) + ')');

console.log('\n' + '─'.repeat(70));
console.log('COVERAGE MODES=[tdm] ROLES=[] HEROES=[] MAPS=[] NET=[primary spawn team by geometry: same base → same team, opposite bases → opposite teams]');
if (failures === 0) { console.log('✅ Primary spawn team is geometry-decided; the same-base opposing-teams bug is gone.'); process.exit(0); }
console.log('❌ ' + failures + ' scenario(s) failed.'); process.exit(1);
