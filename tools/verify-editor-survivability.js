/**
 * verify-editor-survivability.js — behavioural proof of the task-091 map-editor fixes.
 *
 * WHY THIS EXISTS. The 091 fixes (D1 unsaved-guard/Ctrl+S, D2 spawn copy/paste/duplicate,
 * B1 undo-not-polluted-by-select, B4 no implicit globals) shipped and MERGED with only
 * `node -c` + tier-1 behind them — i.e. NO behavioural proof. mapEditor.js loads only in
 * dev.html, which no test/net/validate boots, so the editor was "executed by nothing" and
 * its runtime behaviour was never driven. This net closes that gap.
 *
 * HOW IT IS HONEST (not a re-implementation):
 *   • It loads the REAL mapEditor.js in a vm and drives the module's OWN functions through
 *     the minimal `window.__mapEditorTestApi` seam (task 091). Every verb calls a real
 *     internal — copySelected(), duplicateSelected(), pasteClipboard(), onMouseDown(), etc.
 *   • The THREE/DOM objects are stubbed, but the DATA logic under test (which spawns get
 *     cloned, whether undo grows, whether a counter leaks to the global) runs for real.
 *
 * RED-FIRST, BUILT IN (Standard 12/14 — prove non-vacuity by showing the red, committed):
 *   • GREEN arm = the current (fixed) mapEditor.js.
 *   • RED arm   = the SAME fixed scaffold with copySelected / duplicateSelected /
 *                 pasteClipboard / onMouseDown / onMouseMove / onMouseUp REPLACED by their
 *                 verbatim pre-091 bodies, extracted at run time from the committed negative
 *                 control tools/fixtures/mapEditor-pre091.js (byte-identical to b820b25).
 *   Every scenario is asserted to FAIL on the RED arm and PASS on the GREEN arm. A scenario
 *   that cannot red on the base is vacuous and is reported as a HARD failure, not a pass.
 *
 * Pure Node. No server, no browser, no port, no clock, no sleeps — deterministic and
 * load-immune (safe to run during a measurement freeze; it spawns nothing).
 *
 * EXIT: 0 all scenarios discriminate correctly · 1 a scenario failed to discriminate
 *       (the fix is not doing what it claims, OR a check went vacuous) · 2 could not run.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const EDITOR = path.join(ROOT, 'mapEditor.js');
const BASE_FIXTURE = path.join(ROOT, 'tools', 'fixtures', 'mapEditor-pre091.js');

// Functions whose bodies differ between pre-091 and the fix. The RED arm runs THESE, verbatim
// from the base. (D1's _dirty, B4's `var` decls, and the __mapEditorTestApi live OUTSIDE these
// bodies, so they stay present in both arms — exactly what lets the same net drive both.)
const SWAPPED = ['copySelected', 'duplicateSelected', 'pasteClipboard',
                 'onMouseDown', 'onMouseMove', 'onMouseUp'];

let failures = 0;
const covered = [];
function pass(msg) { console.log('  ✅ ' + msg); }
function fail(msg) { console.log('  ❌ ' + msg); failures++; }
function blocked(msg) {
  console.log('\n🚧 BLOCKED — COULD NOT VERIFY: ' + msg);
  console.log('   (A failure, not a pass. Nothing was learned about the code.)');
  process.exit(2);
}

// ── Slice a function definition out of source by brace-matching (the 090-net technique) ──
function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) return null;
  const open = src.indexOf('{', start);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return { start: start, end: i + 1, text: src.slice(start, i + 1) };
  }
  return null;
}

// Build the RED arm: fixed scaffold with the 6 pre-091 bodies spliced in.
function buildBaseArm(fixedSrc, baseSrc) {
  const edits = [];
  for (const name of SWAPPED) {
    const inFixed = extractFn(fixedSrc, name);
    const inBase = extractFn(baseSrc, name);
    if (!inFixed) blocked('could not locate function ' + name + ' in the fixed mapEditor.js');
    if (!inBase) blocked('could not locate function ' + name + ' in the base fixture');
    if (inFixed.text === inBase.text) {
      blocked('function ' + name + ' is IDENTICAL in fixed and base — the RED arm would not differ, ' +
        'so any "red" it produced would be a coincidence, not this fix. Pick real diverging functions.');
    }
    edits.push({ start: inFixed.start, end: inFixed.end, text: inBase.text });
  }
  // splice from the end so earlier offsets stay valid
  edits.sort((a, b) => b.start - a.start);
  let out = fixedSrc;
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);

  // B4: the fix ADDED module-scope `var` declarations for these two counters (pre-091 had none,
  // so recalcNextSpawnMirrorIds()'s assignment leaked them to the global). Reproduce the pre-091
  // state by removing those declarations from the RED arm. Assert they were actually present and
  // removed — a silent no-op here would make the B4 scenario vacuous (Standard 14).
  const B4_DECLS = ['var _nextSpawnMirrorPairId = 1;', 'var _nextSpawnQuadGroupId = 1;'];
  for (const decl of B4_DECLS) {
    if (out.indexOf(decl) < 0) blocked('B4 decl "' + decl + '" not found in the scaffold to strip for the RED arm');
    out = out.replace(decl, '/* B4: decl removed for the pre-091 RED arm */');
  }
  return out;
}

// ── Stubs ────────────────────────────────────────────────────────────────────────────
// The ground point the raycaster "hits". Fixed & finite so paste offsets are deterministic.
const GROUND = { x: 4, y: -1, z: 6 };

function makeThree() {
  function V2(x, y) { this.x = x || 0; this.y = y || 0; }
  V2.prototype.set = function (x, y) { this.x = x; this.y = y; return this; };
  V2.prototype.copy = function (v) { this.x = v.x; this.y = v.y; return this; };
  function V3(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; }
  V3.prototype.set = function (x, y, z) { this.x = x; this.y = y; this.z = z; return this; };
  V3.prototype.copy = function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; };
  V3.prototype.clone = function () { return new V3(this.x, this.y, this.z); };
  V3.prototype.add = function (v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; };
  V3.prototype.sub = function (v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; };
  V3.prototype.addScaledVector = function (v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; };
  V3.prototype.crossVectors = function () { return this; };
  V3.prototype.normalize = function () { return this; };
  V3.prototype.distanceTo = function () { return 0; };

  function Ray() { this.origin = new V3(); this.direction = new V3(); }
  Ray.prototype.intersectPlane = function (plane, target) { target.set(GROUND.x, GROUND.y, GROUND.z); return target; };
  function Raycaster() { this.ray = new Ray(); }
  Raycaster.prototype.setFromCamera = function () {};
  // Controllable hit: getHitObject passes candidate-mesh arrays; we "hit" __nextHit iff it is
  // among them. This feeds only the RAY INPUT — the real getHitObject decides everything else.
  Raycaster.prototype.intersectObjects = function (arr) {
    const hit = Raycaster.__nextHit;
    if (hit && arr && arr.indexOf(hit) >= 0) return [{ object: hit, distance: 1 }];
    return [];
  };
  Raycaster.__nextHit = null;

  function Obj3D() { this.position = new V3(); this.rotation = new V3(); this.rotation.order = 'XYZ';
    this.scale = new V3(1, 1, 1); this.children = []; this.parent = null; this.userData = {}; this.name = ''; }
  Obj3D.prototype.add = function (c) { this.children.push(c); if (c) c.parent = this; return this; };
  Obj3D.prototype.remove = function (c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); if (c) c.parent = null; return this; };
  Obj3D.prototype.traverse = function (fn) { fn(this); for (let i = 0; i < this.children.length; i++) this.children[i].traverse(fn); };
  Obj3D.prototype.getWorldDirection = function (t) { return t; };
  function Group() { Obj3D.call(this); }
  Group.prototype = Object.create(Obj3D.prototype);
  function Mesh() { Obj3D.call(this); this.geometry = { dispose: function () {} }; this.material = { dispose: function () {} }; }
  Mesh.prototype = Object.create(Obj3D.prototype);
  function BoxHelper() { Obj3D.call(this); }
  BoxHelper.prototype = Object.create(Obj3D.prototype);
  BoxHelper.prototype.update = function () {};
  function noop() { return {}; }
  function Box3() { this.min = new V3(); this.max = new V3(); }
  Box3.prototype.setFromObject = function () { return this; };
  Box3.prototype.getSize = function (t) { return t || new V3(); };
  Box3.prototype.getCenter = function (t) { return t || new V3(); };

  return {
    Vector2: V2, Vector3: V3, Raycaster: Raycaster, Plane: function () {}, Box3: Box3,
    Group: Group, Mesh: Mesh, BoxHelper: BoxHelper, Line: Mesh, LineSegments: Mesh,
    BoxGeometry: noop, CylinderGeometry: noop, ConeGeometry: noop, SphereGeometry: noop,
    RingGeometry: noop, BufferGeometry: function () { this.setAttribute = function () {}; this.dispose = function () {}; this.computeBoundingBox = function () {}; },
    ExtrudeGeometry: noop, Shape: function () { this.moveTo = function () {}; this.lineTo = function () {}; this.absarc = function () {}; },
    Float32BufferAttribute: function () {}, MeshBasicMaterial: noop, MeshLambertMaterial: noop,
    LineBasicMaterial: noop, LineDashedMaterial: noop, PerspectiveCamera: function () { Obj3D.call(this); },
    DoubleSide: 2
  };
}

// A universal DOM element: callable + indexable, every access returns another stub. The
// exercised paths WRITE to the DOM (classList/textContent/value) far more than they read it.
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

function makeSandbox(three) {
  const win = {};
  const doc = {
    getElementById: function () { return domEl(); },
    querySelector: function () { return domEl(); },
    querySelectorAll: function () { return []; },
    createElement: function () { return domEl(); },
    addEventListener: function () {}, removeEventListener: function () {},
    body: domEl(), documentElement: domEl(), pointerLockElement: null,
    exitPointerLock: function () {}
  };
  win.innerWidth = 1280; win.innerHeight = 720;
  win.addEventListener = function () {}; win.removeEventListener = function () {};
  win.requestAnimationFrame = function () { return 0; };
  win.cancelAnimationFrame = function () {};
  win.spawnFacingRadians = function (sp) { return ((sp && sp.facing) || 0) * Math.PI / 180; };
  win.confirm = function () { return win.__confirmReturns; };  // configurable per scenario
  win.__confirmReturns = true;
  win.alert = function () {};
  win.safeRequestPointerLock = function () {};
  // task 110 made rebuildSpawnMeshes (which copy/paste/duplicate drive through) read
  // window.getTeamColor for the marker colour. This net predates 110 and drove GREEN only
  // against a pre-110 mapEditor.js; on the integrated tip it threw here. The colour is
  // cosmetic to what this net checks (clipboard/undo/dirty data state), so any hex is fine.
  win.getTeamColor = function () { return 0xffffff; };
  const sandbox = {
    window: win, document: doc, THREE: three, console: console,
    requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: win.cancelAnimationFrame,
    setTimeout: function () { return 0; }, clearTimeout: function () {}, fetch: function () { return Promise.reject(new Error('no fetch in net')); },
    Math: Math, JSON: JSON, Object: Object, Array: Array, parseInt: parseInt, parseFloat: parseFloat,
    isFinite: isFinite, isNaN: isNaN, Date: Date, String: String, Number: Number, Boolean: Boolean
  };
  return sandbox;
}

// Load one arm. Returns { api, sandbox } or blocks if the module didn't expose its test seam.
function loadArm(src, label) {
  const three = makeThree();
  const sandbox = makeSandbox(three);
  vm.createContext(sandbox);
  try {
    new vm.Script(src, { filename: label + ':mapEditor.js' }).runInContext(sandbox);
  } catch (e) {
    blocked('the ' + label + ' arm threw while LOADING mapEditor.js: ' + String((e && e.stack) || e).split('\n').slice(0, 4).join(' | '));
  }
  const api = sandbox.window.__mapEditorTestApi;
  if (!api) blocked('the ' + label + ' arm did not expose window.__mapEditorTestApi (the task-091 test seam is missing)');
  return { api: api, sandbox: sandbox, three: three };
}

// A fresh single-spawn TDM fixture (deep-cloned each use so arms never share state).
function freshMap() {
  return {
    name: 'net', width: 40, height: 40,
    objects: [],
    spawns: { ffa: [], tdm: [{ id: 'spawn_1', position: [3, 0, 3], team: 1, facing: 90 }], ctf: [] }
  };
}

// Boot an arm to a selected single TDM spawn, ready to drive.
function bootEditor(arm) {
  const api = arm.api;
  api._boot({ add: function () {}, remove: function () {} },
            { domElement: { getBoundingClientRect: function () { return { left: 0, top: 0, width: 1280, height: 720 }; } } },
            {});
  api.setMapData(freshMap());
  api.setSpawnMode('tdm');
  api.rebuildSpawnMeshes();
  return api;
}

// ── Scenario runner: assert RED on base, GREEN on fixed (Standard 12) ──────────────────
// probe(api, sandbox) -> truthy when the FIXED behaviour is present. We require it FALSY on
// the base arm and TRUTHY on the fixed arm; anything else is a non-discriminating (vacuous)
// check and a hard failure.
function scenario(name, fixedArm, baseArm, probe) {
  let baseOk, fixedOk, baseErr = null, fixedErr = null;
  try { baseOk = !!probe(baseArm); } catch (e) { baseErr = e; baseOk = 'THREW'; }
  try { fixedOk = !!probe(fixedArm); } catch (e) { fixedErr = e; fixedOk = 'THREW'; }

  if (fixedOk !== true) {
    fail(name + ': FIXED arm did not show the fixed behaviour (got ' + fixedOk + ')' +
      (fixedErr ? ' — threw: ' + String((fixedErr && fixedErr.message) || fixedErr) : ''));
    return;
  }
  if (baseOk === true) {
    fail(name + ': VACUOUS — the base (pre-091) arm ALSO shows the fixed behaviour, so this ' +
      'check cannot tell the fix from the bug. It proves nothing.');
    return;
  }
  covered.push(name);
  pass(name + ': RED on pre-091 (' + (baseOk === 'THREW' ? 'threw/again the bug' : 'bug present') +
    '), GREEN on the fix.');
}

// ─────────────────────────────────────────────────────────────────────────────────────
console.log('verify-editor-survivability.js — behavioural red-first proof of task-091\n');

if (!fs.existsSync(EDITOR)) blocked('mapEditor.js not found at ' + EDITOR);
if (!fs.existsSync(BASE_FIXTURE)) blocked('negative-control fixture not found at ' + BASE_FIXTURE);

const fixedSrc = fs.readFileSync(EDITOR, 'utf8');
const baseSrc = fs.readFileSync(BASE_FIXTURE, 'utf8');
const baseArmSrc = buildBaseArm(fixedSrc, baseSrc);

// Sanity gate: the spliced RED source must still PARSE. A brace-mismatch in the splice would
// otherwise surface as a confusing load error and could mask a real result.
try { new vm.Script(baseArmSrc, { filename: 'baseArm:mapEditor.js' }); }
catch (e) { blocked('the spliced RED-arm source does not parse (splice bug): ' + String((e && e.message) || e)); }

console.log('Arms: GREEN = current mapEditor.js;  RED = same scaffold + ' + SWAPPED.length +
  ' pre-091 bodies spliced from tools/fixtures/mapEditor-pre091.js\n');

// ── D2 (priority): copy / duplicate / paste operate on a selected SPAWN ────────────────
console.log('D2 — copy / paste / duplicate a selected spawn:');

scenario('D2 copy sets a spawn clipboard', loadArm(fixedSrc, 'fixed'), loadArm(baseArmSrc, 'base'), function (arm) {
  const api = bootEditor(arm);
  api.selectSpawn(0);
  api.copySelected();
  const c = api.clipboardState();
  return c.kind === 'spawn' && c.len >= 1;   // base copySelected no-ops on a spawn: clipboard stays null
});

scenario('D2 duplicate clones the selected spawn', loadArm(fixedSrc, 'fixed'), loadArm(baseArmSrc, 'base'), function (arm) {
  const api = bootEditor(arm);
  api.selectSpawn(0);
  const before = api.spawnCount();
  api.duplicateSelected();
  return api.spawnCount() === before + 1;      // base duplicateSelected returns early (no spawn branch)
});

scenario('D2 duplicate pushes exactly one undo', loadArm(fixedSrc, 'fixed'), loadArm(baseArmSrc, 'base'), function (arm) {
  const api = bootEditor(arm);
  api.selectSpawn(0);
  const u = api.undoDepth();
  api.duplicateSelected();
  return api.undoDepth() === u + 1;            // base: no mutation, no undo pushed
});

scenario('D2 copy+paste round-trips a spawn into the map', loadArm(fixedSrc, 'fixed'), loadArm(baseArmSrc, 'base'), function (arm) {
  const api = bootEditor(arm);
  api.selectSpawn(0);
  const before = api.spawnCount();
  api.copySelected();
  api.pasteClipboard();
  return api.spawnCount() === before + 1;      // base: copy no-ops -> clipboard null -> paste no-ops
});

// ── B1: a plain select must NOT pollute the undo stack; a drag must push once ───────────
console.log('\nB1 — undo stack is not polluted by selection:');

// Dispatch a real select-click on the spawn marker: feed the ray hit, then run onMouseDown.
// getHitObject() resolves __nextHit -> {spawnEntry}; the REAL handler decides whether to pushUndo.
function selectClick(arm) {
  const api = arm.api;
  arm.three.Raycaster.__nextHit = api.spawnMesh(0);
  api.mouseDown({ button: 0, clientX: 200, clientY: 200, shiftKey: false });
}
function dragMove(arm, clientX) {
  arm.api.mouseMove({ button: 0, clientX: clientX, clientY: 260, shiftKey: false, movementX: 5, movementY: 0 });
}

scenario('B1 select-click does not push undo', loadArm(fixedSrc, 'fixed'), loadArm(baseArmSrc, 'base'), function (arm) {
  bootEditor(arm);
  const u0 = arm.api.undoDepth();
  selectClick(arm);                            // click to select, no drag
  arm.api.mouseUp({ button: 0 });
  return arm.api.hasSpawnSelected() && arm.api.undoDepth() === u0;  // base: pushUndo fired on select -> u0+1
});

scenario('B1 a drag pushes exactly one undo (gated)', loadArm(fixedSrc, 'fixed'), loadArm(baseArmSrc, 'base'), function (arm) {
  bootEditor(arm);
  selectClick(arm);                            // mousedown selects + arms the drag (isDragging)
  const uAfterSelect = arm.api.undoDepth();
  dragMove(arm, 240);                          // first move -> one snapshot
  const uAfterFirst = arm.api.undoDepth();
  dragMove(arm, 280);                          // second move -> gated, no extra snapshot
  const uAfterSecond = arm.api.undoDepth();
  arm.api.mouseUp({ button: 0 });
  // FIXED: select pushed 0, first move pushed 1, second pushed 0 -> exactly one for the whole drag.
  // BASE: select ALREADY pushed one, and every move pushes again (no _dragUndoPushed gate) -> >1.
  return (uAfterSelect === 0) && (uAfterFirst === 1) && (uAfterSecond === 1);
});

// ── B4: the spawn mirror/quad id counters must NOT leak to the global (implicit globals) ─
console.log('\nB4 — spawn mirror/quad id counters are not implicit globals:');

scenario('B4 recalc does not leak counters to the global', loadArm(fixedSrc, 'fixed'), loadArm(baseArmSrc, 'base'), function (arm) {
  bootEditor(arm);                  // fixture has a spawn, so recalc has data to scan
  arm.api.recalcSpawnMirrorIds();              // pre-091 assigns these with no `var` -> non-strict global leak
  const g = arm.sandbox;                       // the vm's global object is where an implicit global lands
  return g._nextSpawnMirrorPairId === undefined && g._nextSpawnQuadGroupId === undefined;
});

// ── D1: a real mutation marks the map dirty; a fresh boot is clean ──────────────────────
console.log('\nD1 — unsaved-changes (_dirty) tracking:');

scenario('D1 a mutation marks the map dirty', loadArm(fixedSrc, 'fixed'), loadArm(baseArmSrc, 'base'), function (arm) {
  const api = bootEditor(arm);
  if (api.dirty() !== false) return false;     // a freshly-booted editor must be clean
  api.selectSpawn(0);
  api.duplicateSelected();                      // real edit -> pushUndo -> _dirty=true (fixed)
  return api.dirty() === true;                  // base: duplicate no-ops on a spawn -> never dirty
});
// NOTE: D1's Ctrl+S key binding (onKeyDown) and the Exit-confirm guard (requestExitEditor -> confirm)
// are verified by inspection of the 091 diff, NOT driven here — onSave() POSTs to the server and the
// key/exit wiring lives in DOM event binding this seam deliberately does not expose. See NOT COVERED
// in task-091-proof-result.md.

console.log('\n' + '─'.repeat(70));
if (failures === 0) {
  console.log('✅ ALL ' + covered.length + ' SCENARIOS DISCRIMINATED (red on pre-091, green on the fix).');
} else {
  console.log('❌ ' + failures + ' scenario(s) failed to discriminate.');
}
// Coverage axes: this is a DEV-TOOL net (mapEditor.js), not gameplay — MODES/ROLES/HEROES/MAPS are
// an audited ZERO (a valid declaration; an empty axis is not a missing one). NET carries the checks.
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + covered.join(',') + ']');
process.exit(failures === 0 ? 0 : 1);
