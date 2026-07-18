/**
 * verify-map-geometry-shared.js — proves task 064: ONE shared shape-geometry builder,
 * and it can't silently re-drift.
 *
 * Two arms:
 *   FUNCTIONAL — loads the REAL mapGeometry.js in a vm (THREE stubbed to record which
 *     geometry each shape builds) and asserts every shape maps to the RIGHT geometry:
 *     ramp/wedge/lshape/arch → ExtrudeGeometry (NOT a box — that box IS the thumbnail
 *     drift this task killed), box/cylinder/sphere → their own, correct yCenter, and the
 *     arch flagged double-sided.
 *   DELEGATION (Std 4 — test the delegation, not just the answer) — reads the three
 *     caller sources and asserts each CALLS MapGeometry.createObjectGeometry and no longer
 *     open-codes the shape geometry itself (mapFormat/mapEditor build zero ExtrudeGeometry;
 *     mapThumbnail has no `case 'ramp'` switch). If someone re-inlines a shape (re-drift),
 *     this goes RED naming the file.
 *
 * The DELEGATION arm is the red-first discriminator: run against the pre-064 tree it goes
 * RED (callers don't reference MapGeometry; mapThumbnail still boxes ramps). See the task
 * result for the base-tree run.
 *
 * Pure Node — no server, no browser, no clock. Load-immune.
 * EXIT: 0 all pass · 1 a check failed · 2 could not run.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const GEOM = path.join(ROOT, 'mapGeometry.js');

let failures = 0;
function pass(m) { console.log('  ✅ ' + m); }
function fail(m) { console.log('  ❌ ' + m); failures++; }
function blocked(m) { console.log('\n🚧 BLOCKED — COULD NOT VERIFY: ' + m); process.exit(2); }

// THREE stub: each geometry constructor tags itself so we can read back what was built.
function makeThree() {
  function geom(kind) { return function () { this._kind = kind; this.translate = function () { return this; };
    this.rotateX = function () { return this; }; }; }
  function Shape() { this.moveTo = function () {}; this.lineTo = function () {}; this.closePath = function () {};
    this.absarc = function () {}; }
  return {
    BoxGeometry: geom('BoxGeometry'), CylinderGeometry: geom('CylinderGeometry'),
    SphereGeometry: geom('SphereGeometry'), ExtrudeGeometry: geom('ExtrudeGeometry'),
    Shape: Shape
  };
}

if (!fs.existsSync(GEOM)) blocked('mapGeometry.js not found — the shared builder is the whole point of 064');

// ── FUNCTIONAL arm ──
const sandbox = { window: {}, THREE: makeThree(), Math: Math };
vm.createContext(sandbox);
try { new vm.Script(fs.readFileSync(GEOM, 'utf8'), { filename: 'mapGeometry.js' }).runInContext(sandbox); }
catch (e) { blocked('mapGeometry.js threw on load: ' + String((e && e.stack) || e).split('\n').slice(0, 3).join(' | ')); }
const MG = sandbox.window.MapGeometry;
if (!MG || typeof MG.createObjectGeometry !== 'function') blocked('window.MapGeometry.createObjectGeometry not exported');

console.log('verify-map-geometry-shared.js — task 064 (one shared shape builder)\n');
console.log('FUNCTIONAL — every shape builds the right geometry:');

const CASES = [
  { obj: { type: 'box', size: [4, 6, 2] }, kind: 'BoxGeometry', yCenter: 3, dbl: false },
  { obj: { type: 'cylinder', radius: 2, height: 5 }, kind: 'CylinderGeometry', yCenter: 2.5, dbl: false },
  { obj: { type: 'halfCylinder', radius: 2, height: 5 }, kind: 'CylinderGeometry', yCenter: 2.5, dbl: false },
  { obj: { type: 'sphere', radius: 3 }, kind: 'SphereGeometry', yCenter: 3, dbl: false },
  { obj: { type: 'ramp', size: [4, 3, 7] }, kind: 'ExtrudeGeometry', yCenter: 0, dbl: false },
  { obj: { type: 'wedge', size: [4, 3, 7] }, kind: 'ExtrudeGeometry', yCenter: 0, dbl: false },
  { obj: { type: 'lshape', size: [7, 3, 7], thickness: 1.6 }, kind: 'ExtrudeGeometry', yCenter: 0, dbl: false },
  { obj: { type: 'arch', size: [7, 4, 3] }, kind: 'ExtrudeGeometry', yCenter: 0, dbl: true }
];
for (const c of CASES) {
  const g = MG.createObjectGeometry(c.obj);
  if (!g) { fail(c.obj.type + ': returned null'); continue; }
  const gotKind = g.geometry && g.geometry._kind;
  if (gotKind !== c.kind) { fail(c.obj.type + ': built ' + gotKind + ', expected ' + c.kind +
    (c.kind === 'ExtrudeGeometry' && gotKind === 'BoxGeometry' ? ' (THIS is the box-not-extrude drift)' : '')); continue; }
  if (g.yCenter !== c.yCenter) { fail(c.obj.type + ': yCenter ' + g.yCenter + ', expected ' + c.yCenter); continue; }
  if (!!g.doubleSide !== c.dbl) { fail(c.obj.type + ': doubleSide ' + !!g.doubleSide + ', expected ' + c.dbl); continue; }
  pass(c.obj.type + ' → ' + c.kind + ', yCenter=' + c.yCenter + (c.dbl ? ', doubleSide' : ''));
}
if (MG.createObjectGeometry({ type: 'not-a-shape' }) !== null) fail('unknown type should return null');
else pass('unknown type → null');

// ── DELEGATION arm ──
console.log('\nDELEGATION — the three callers use the shared builder, none open-codes a shape:');
function src(name) { const p = path.join(ROOT, name); if (!fs.existsSync(p)) blocked(name + ' not found'); return fs.readFileSync(p, 'utf8'); }
const callers = [
  { file: 'mapFormat.js', mustCall: true, extrudeMax: 0 },
  { file: 'mapEditor.js', mustCall: true, extrudeMax: 0 },
  { file: 'mapThumbnail.js', mustCall: true, extrudeMax: 0, noSwitch: true }
];
for (const c of callers) {
  const s = src(c.file);
  if (c.mustCall && s.indexOf('MapGeometry.createObjectGeometry') < 0)
    fail(c.file + ': does NOT call MapGeometry.createObjectGeometry (re-drift / not delegating)');
  else pass(c.file + ': calls MapGeometry.createObjectGeometry');
  const nExtrude = (s.match(/new THREE\.ExtrudeGeometry/g) || []).length;
  if (nExtrude > c.extrudeMax)
    fail(c.file + ': builds its own ExtrudeGeometry ' + nExtrude + 'x (shape geometry re-inlined — the drift is back)');
  else pass(c.file + ': open-codes no ExtrudeGeometry (' + nExtrude + ')');
  if (c.noSwitch && /case\s+'ramp'/.test(s))
    fail(c.file + ": still has its own `case 'ramp'` shape switch (the drifted copy is back)");
  else if (c.noSwitch) pass(c.file + ": no private shape switch (case 'ramp' gone)");
}

console.log('\n' + '─'.repeat(70));
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[map object shapes: box,cylinder,sphere,ramp,wedge,lshape,arch → one shared builder; 3 callers delegate]');
if (failures === 0) { console.log('✅ One shared shape builder; all shapes correct; no caller re-drifts.'); process.exit(0); }
console.log('❌ ' + failures + ' check(s) failed.'); process.exit(1);
