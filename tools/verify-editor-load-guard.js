/**
 * verify-editor-load-guard.js — behavioural red-first proof of task-111 (D6b).
 *
 * THE BUG. mapEditor.js's Load (onLoadConfirm) replaced the whole map with no
 * unsaved-changes guard. Task 091 added a `_dirty` confirm to Exit AND New but left
 * Load out — the one remaining door that silently threw away an edit session.
 *
 * THE FIX (task-111). onLoadConfirm now runs, before touching the map:
 *     if (_dirty && !confirm(...)) return;
 * i.e. when the map is dirty it ASKS, and if the author says no it does NOT load.
 *
 * HOW THIS IS HONEST (not a re-implementation):
 *   • It loads the REAL mapEditor.js in a vm and drives the module's OWN onLoadConfirm
 *     through the window.__mapEditorTestApi seam (loadConfirm/setDirty/mapName).
 *   • THREE/DOM are stubbed; the guard logic under test runs for real.
 *
 * RED-FIRST, BUILT IN (Std 12/14 — prove non-vacuity by showing the red):
 *   • GREEN arm = the current (fixed) mapEditor.js.
 *   • RED arm   = the SAME file with the ONE guard line string-removed. The removal is
 *     asserted to apply exactly once — a sabotage that silently fails to apply would
 *     make the RED arm identical to GREEN and counterfeit a pass, so that is a HARD fail.
 *
 * Every scenario is asserted to behave one way on GREEN and the other on RED, AND a
 * positive control (confirm→true still LOADS) guards against a vacuous "always blocks" fix.
 *
 * Pure Node. No server, no browser, no port, no clock, no sleeps — deterministic and
 * load-immune (safe during a measurement freeze; it spawns nothing).
 *
 * EXIT: 0 all scenarios discriminate · 1 a scenario failed / went vacuous · 2 could not run.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const EDITOR = path.join(ROOT, 'mapEditor.js');

// The exact guard line the fix added. Removing it reproduces the pre-111 (unguarded) Load.
const GUARD_LINE =
  "    if (_dirty && !confirm('Load \"' + name + '\"? Unsaved changes will be lost.')) return;";

let failures = 0;
function pass(msg) { console.log('  ✅ ' + msg); }
function fail(msg) { console.log('  ❌ ' + msg); failures++; }
function blocked(msg) {
  console.log('\n🚧 BLOCKED — COULD NOT VERIFY: ' + msg);
  console.log('   (A failure, not a pass. Nothing was learned about the code.)');
  process.exit(2);
}

// ── A universal, chainable DOM stub. Every access returns another stub; writes no-op. ──
function domEl() {
  const cl = { add: function () {}, remove: function () {}, contains: function () { return false; }, toggle: function () {} };
  const handler = {
    get: function (t, k) {
      if (k === 'classList') return cl;
      if (k === 'style') return {};
      if (k === 'value') return '';
      if (k === 'textContent' || k === 'innerHTML' || k === 'innerText') return '';
      if (k === 'checked') return false;
      if (k === 'children' || k === 'childNodes') return [];
      if (k === 'appendChild') return function (c) { return c; };
      if (k === 'parentNode' || k === 'parentElement') return null;
      if (k === 'dataset') return {};
      if (k === Symbol.toPrimitive) return function () { return ''; };
      return domEl();
    },
    set: function () { return true; },
    apply: function () { return domEl(); }
  };
  return new Proxy(function () {}, handler);
}

// A THREE that survives module load and any stray construct/call with a benign object.
function makeThree() {
  const obj = function () {
    return { position: { set: function () {} }, rotation: {}, scale: {}, children: [],
      add: function () {}, remove: function () {}, traverse: function (fn) { fn(this); },
      userData: {}, dispose: function () {}, getWorldDirection: function (t) { return t; } };
  };
  const handler = {
    get: function () { return new Proxy(obj, handler); },
    construct: function () { return obj(); },
    apply: function () { return obj(); }
  };
  return new Proxy(obj, handler);
}

// Build the sandbox. `spies` lets a scenario observe confirm() and fetchMapData().
function makeSandbox(spies) {
  const selectEl = { value: spies.selectValue };
  const doc = {
    getElementById: function (id) { return id === 'editorLoadSelect' ? selectEl : domEl(); },
    querySelector: function () { return domEl(); },
    querySelectorAll: function () { return []; },
    createElement: function () { return domEl(); },
    addEventListener: function () {}, removeEventListener: function () {},
    body: domEl(), documentElement: domEl(), pointerLockElement: null,
    exitPointerLock: function () {},
    get activeElement() { return { tagName: 'BODY' }; }
  };
  const win = {};
  win.innerWidth = 1280; win.innerHeight = 720;
  win.addEventListener = function () {}; win.removeEventListener = function () {};
  win.requestAnimationFrame = function () { return 0; }; win.cancelAnimationFrame = function () {};
  win.confirm = function () { spies.confirmCalls++; return spies.confirmReturns; };
  win.alert = function () {};
  win.spawnFacingRadians = function (sp) { return ((sp && sp.facing) || 0) * Math.PI / 180; };
  win.safeRequestPointerLock = function () {};
  win.normalizeSpawns = function (s) { return s || {}; };
  // onLoadConfirm calls a BARE fetchMapData(name). Return a dead thenable so the guard's
  // early-return is the only thing that decides whether we ever reach it — and so the
  // .then() scene-rebuild never runs (we only measure whether the load was REACHED).
  const fetchStub = function (name) { spies.fetchCalls++; spies.fetchArg = name; return { then: function () { return { catch: function () {} }; } }; };
  win.fetchMapData = fetchStub;
  win.fetchMapList = function () { return { then: function () { return { catch: function () {} }; } }; };
  const sandbox = {
    window: win, document: doc, THREE: makeThree(), console: { log: function () {}, warn: function () {}, error: function () {} },
    requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: win.cancelAnimationFrame,
    setTimeout: function () { return 0; }, clearTimeout: function () {},
    fetch: function () { return { then: function () { return { catch: function () {} }; } }; },
    confirm: win.confirm, alert: win.alert,   // onLoadConfirm calls BARE confirm(...)
    fetchMapData: fetchStub, fetchMapList: win.fetchMapList, normalizeSpawns: win.normalizeSpawns,
    Math: Math, JSON: JSON, Object: Object, Array: Array, parseInt: parseInt, parseFloat: parseFloat,
    isFinite: isFinite, isNaN: isNaN, Date: Date, String: String, Number: Number, Boolean: Boolean, Proxy: Proxy, Symbol: Symbol
  };
  return sandbox;
}

function loadArm(src, label, spies) {
  const sandbox = makeSandbox(spies);
  vm.createContext(sandbox);
  try {
    new vm.Script(src, { filename: label + ':mapEditor.js' }).runInContext(sandbox);
  } catch (e) {
    blocked('the ' + label + ' arm threw while LOADING mapEditor.js: ' + String((e && e.stack) || e).split('\n').slice(0, 4).join(' | '));
  }
  const api = sandbox.window.__mapEditorTestApi;
  if (!api) blocked('the ' + label + ' arm did not expose window.__mapEditorTestApi');
  if (typeof api.loadConfirm !== 'function' || typeof api.setDirty !== 'function' || typeof api.mapName !== 'function') {
    blocked('the ' + label + ' arm is missing the task-111 test hooks (loadConfirm/setDirty/mapName)');
  }
  return { api: api, sandbox: sandbox };
}

// Drive one Load attempt. Returns the observed spies + the map name AFTER the attempt.
function runLoad(src, label, opts) {
  const spies = { confirmCalls: 0, confirmReturns: opts.confirmReturns, fetchCalls: 0, fetchArg: null, selectValue: 'other-map' };
  const arm = loadArm(src, label, spies);
  const api = arm.api;
  api._boot({ add: function () {}, remove: function () {} },
            { domElement: { getBoundingClientRect: function () { return { left: 0, top: 0, width: 1280, height: 720 }; } } }, {});
  api.setMapData({ name: 'ORIGINAL', width: 40, height: 40, objects: [], spawns: { ffa: [{ id: 's1', position: [0, 0, 0], team: 0 }] } });
  api.setDirty(opts.dirty);
  api.loadConfirm();
  return { confirmCalls: spies.confirmCalls, fetchCalls: spies.fetchCalls, mapName: api.mapName() };
}

// ─────────────────────────────────────────────────────────────────────────────────────
console.log('verify-editor-load-guard.js — behavioural red-first proof of task-111 (D6b)\n');

if (!fs.existsSync(EDITOR)) blocked('mapEditor.js not found at ' + EDITOR);
const fixedSrc = fs.readFileSync(EDITOR, 'utf8');

// Build the RED arm by removing the ONE guard line. Assert it applied exactly once.
const occurrences = fixedSrc.split(GUARD_LINE).length - 1;
if (occurrences !== 1) {
  blocked('expected the D6b guard line exactly once in mapEditor.js, found ' + occurrences +
    '. The RED arm cannot be built by removing it — refusing to conclude (a silent no-op here ' +
    'would counterfeit a pass, Std 14). Guard line:\n    ' + GUARD_LINE);
}
const baseSrc = fixedSrc.replace(GUARD_LINE, '    /* task-111 D6b guard removed for the RED arm */');

console.log('Arms: GREEN = current mapEditor.js;  RED = same file with the D6b guard line removed\n');

// ── Scenario 1 (the bug): dirty map + author declines → GREEN blocks, RED discards ──
console.log('D6b — Load with unsaved changes, author declines the confirm:');
const gDecline = runLoad(fixedSrc, 'GREEN', { dirty: true, confirmReturns: false });
const rDecline = runLoad(baseSrc, 'RED', { dirty: true, confirmReturns: false });

// GREEN must ASK and, on "no", must NOT reach the load (map stays ORIGINAL).
if (gDecline.confirmCalls === 1 && gDecline.fetchCalls === 0 && gDecline.mapName === 'ORIGINAL') {
  // RED must NOT ask, and must reach the load (the discard the bug allows).
  if (rDecline.confirmCalls === 0 && rDecline.fetchCalls === 1) {
    pass('GREEN asks + blocks the load (fetch not reached, map unchanged); RED never asks and proceeds to discard. RED≠GREEN.');
  } else {
    fail('VACUOUS — the RED (unguarded) arm did not proceed unguarded (confirmCalls=' + rDecline.confirmCalls +
      ', fetchCalls=' + rDecline.fetchCalls + '). The check cannot tell the fix from the bug.');
  }
} else {
  fail('GREEN arm did not guard: confirmCalls=' + gDecline.confirmCalls + ' (want 1), fetchCalls=' +
    gDecline.fetchCalls + ' (want 0), mapName=' + gDecline.mapName + ' (want ORIGINAL).');
}

// ── Scenario 2 (positive control): dirty map + author confirms → still LOADS ──
console.log('\nD6b positive control — Load with unsaved changes, author CONFIRMS:');
const gConfirm = runLoad(fixedSrc, 'GREEN', { dirty: true, confirmReturns: true });
if (gConfirm.confirmCalls === 1 && gConfirm.fetchCalls === 1) {
  pass('GREEN asks and, on "yes", PROCEEDS to load — the guard blocks a decline, not every load (not vacuous).');
} else {
  fail('the guard over-blocks: on confirm=true it should load (confirmCalls=' + gConfirm.confirmCalls +
    ' want 1, fetchCalls=' + gConfirm.fetchCalls + ' want 1).');
}

// ── Scenario 3 (clean map): not dirty → no prompt, loads straight through ──
console.log('\nD6b clean-map control — Load with NO unsaved changes:');
const gClean = runLoad(fixedSrc, 'GREEN', { dirty: false, confirmReturns: false });
if (gClean.confirmCalls === 0 && gClean.fetchCalls === 1) {
  pass('GREEN does not prompt when the map is clean — no nag on an unmodified map.');
} else {
  fail('a clean map should load without a prompt (confirmCalls=' + gClean.confirmCalls +
    ' want 0, fetchCalls=' + gClean.fetchCalls + ' want 1).');
}

console.log('\n' + '─'.repeat(70));
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[D6b Load unsaved-guard: blocks a declined load, allows a confirmed one, no nag when clean]');
if (failures === 0) {
  console.log('✅ D6b Load-guard PROVEN: RED (unguarded) discards without asking; GREEN asks and honors the answer.');
  process.exit(0);
} else {
  console.log('❌ ' + failures + ' scenario(s) failed.');
  process.exit(1);
}
