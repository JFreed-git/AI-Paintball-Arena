/**
 * verify-editor-walk-collider.js — behavioural proof of the task-129 map-editor fix.
 *
 * THE BUG. The map editor's "walk the map" preview — its most trust-bearing feature, used to
 * validate that spawns and cover work for a real player — resolved the walker with the LEGACY
 * r=0.3 2D push-out (resolveCollisions2D) and pinned the camera at y=2. The real player is
 * window.PLAYER_RADIUS (0.5) resolved by the shared 3D engine mover (updateFullPhysics /
 * resolveCollisions3D), with ramps, steps, falls and head-clearance. So an author could walk
 * 0.2 closer to every wall than a real player can, approve a spawn a 0.5 player cannot occupy,
 * and ship it.
 *
 * THE FIX. stepPlayerWalk() now drives window.updateFullPhysics with a real player body whose
 * radius is READ from window.PLAYER_RADIUS (never hardcoded). Same entry point every player
 * uses; the editor asks the engine instead of keeping its own copy.
 *
 * HOW THIS IS HONEST (not a re-implementation, and non-vacuous — Standards 10/12/14):
 *   • It loads the REAL physics.js AND the REAL mapEditor.js in a vm, and drives the module's
 *     OWN stepPlayerWalk() through the task-091/129 __mapEditorTestApi seam. The collision that
 *     runs is physics.js's actual resolver — no stubbed engine.
 *   • GREEN arm = the current (fixed) mapEditor.js.
 *   • RED arm   = the SAME fixed scaffold with stepPlayerWalk() replaced by its committed
 *                 pre-129 body (tools/fixtures/mapEditor-walk-pre129.js — the verbatim base
 *                 walk logic: resolveCollisions2D at 0.3, camera at y=2).
 *   • Discrimination is REQUIRED: the fixed arm must stop the walker at PLAYER_RADIUS (0.5)
 *     from a wall face; the base arm must let it reach ~0.3. A check that cannot tell them
 *     apart is reported as a HARD failure, never a pass.
 *   • MECHANISM, not just consequence: the fixed arm must call updateFullPhysics with a body
 *     whose radius === window.PLAYER_RADIUS and must NOT call the legacy resolveCollisions2D;
 *     the base arm must call resolveCollisions2D(…, 0.3, …) and must NOT call updateFullPhysics.
 *
 * Pure Node (fs/path/vm). No server, no browser, no port, no clock, no sleeps — deterministic
 * and load-immune (safe to run during a measurement freeze; it spawns nothing). Runs 3x and
 * asserts bit-identical outcomes (a red is not a coin — Standard 20).
 *
 * EXIT: 0 the fix discriminates on every check · 1 a check failed or went vacuous · 2 could
 *       not run (missing seam / fixture / engine export).
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const EDITOR = path.join(ROOT, 'mapEditor.js');
const PHYSICS = path.join(ROOT, 'physics.js');
const BASE_FIXTURE = path.join(ROOT, 'tools', 'fixtures', 'mapEditor-walk-pre129.js');

let failures = 0;
const covered = [];
function pass(msg) { console.log('  ✅ ' + msg); }
function fail(msg) { console.log('  ❌ ' + msg); failures++; }
function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
function blocked(msg) {
  console.log('\n[BLOCKED] COULD NOT VERIFY: ' + msg);
  console.log('   (A failure, not a pass. Nothing was learned about the code.)');
  process.exit(2);
}

// ── Slice a function definition out of source by brace-matching (the 090/091-net technique) ──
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

// Build the RED arm: fixed scaffold with the pre-129 stepPlayerWalk body spliced in.
function buildBaseArm(fixedSrc, baseFnSrc) {
  const inFixed = extractFn(fixedSrc, 'stepPlayerWalk');
  if (!inFixed) blocked('could not locate function stepPlayerWalk in the fixed mapEditor.js');
  const inBase = extractFn(baseFnSrc, 'stepPlayerWalk');
  if (!inBase) blocked('could not locate function stepPlayerWalk in the base fixture');
  if (inFixed.text.trim() === inBase.text.trim()) {
    blocked('stepPlayerWalk is IDENTICAL in fixed and base — the RED arm would not differ, so any ' +
      '"red" would be a coincidence, not this fix. The fixture must hold the real pre-129 body.');
  }
  return fixedSrc.slice(0, inFixed.start) + inBase.text + fixedSrc.slice(inFixed.end);
}

// ── A Vector3 real enough for BOTH physics.js and mapEditor.js (full math, not the survivability
//    no-op stub — physics normalizes, clones and measures for real). ──
function makeThree() {
  function V3(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; }
  V3.prototype.set = function (x, y, z) { this.x = x; this.y = y; this.z = z; return this; };
  V3.prototype.copy = function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; };
  V3.prototype.clone = function () { return new V3(this.x, this.y, this.z); };
  V3.prototype.add = function (v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; };
  V3.prototype.sub = function (v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; };
  V3.prototype.addScaledVector = function (v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; };
  V3.prototype.lengthSq = function () { return this.x * this.x + this.y * this.y + this.z * this.z; };
  V3.prototype.length = function () { return Math.sqrt(this.lengthSq()); };
  V3.prototype.normalize = function () { const l = this.length() || 1; this.x /= l; this.y /= l; this.z /= l; return this; };
  V3.prototype.crossVectors = function (a, b) {
    const ax = a.x, ay = a.y, az = a.z, bx = b.x, by = b.y, bz = b.z;
    this.x = ay * bz - az * by; this.y = az * bx - ax * bz; this.z = ax * by - ay * bx; return this;
  };
  V3.prototype.distanceTo = function (v) { const dx = this.x - v.x, dy = this.y - v.y, dz = this.z - v.z; return Math.sqrt(dx * dx + dy * dy + dz * dz); };
  function noop() { return {}; }
  function Box3() { this.min = new V3(); this.max = new V3(); }
  Box3.prototype.setFromObject = function () { return this; };
  Box3.prototype.getSize = function (t) { return t || new V3(); };
  Box3.prototype.getCenter = function (t) { return t || new V3(); };
  function Obj3D() { this.position = new V3(); this.rotation = new V3(); this.rotation.order = 'XYZ';
    this.scale = new V3(1, 1, 1); this.children = []; this.userData = {}; }
  Obj3D.prototype.add = function (c) { this.children.push(c); return this; };
  Obj3D.prototype.remove = function () { return this; };
  Obj3D.prototype.traverse = function (fn) { fn(this); };
  function Group() { Obj3D.call(this); }
  Group.prototype = Object.create(Obj3D.prototype);
  function Mesh() { Obj3D.call(this); this.geometry = { dispose: function () {} }; this.material = { dispose: function () {} }; }
  Mesh.prototype = Object.create(Obj3D.prototype);
  function BoxHelper() { Obj3D.call(this); }
  BoxHelper.prototype = Object.create(Obj3D.prototype);
  BoxHelper.prototype.update = function () {};
  return {
    Vector2: function (x, y) { this.x = x || 0; this.y = y || 0; }, Vector3: V3, Box3: Box3,
    Raycaster: function () { this.set = function () {}; this.setFromCamera = function () {}; this.intersectObjects = function () { return []; }; this.ray = { intersectPlane: function (p, t) { return t; } }; },
    Plane: function () {}, Group: Group, Mesh: Mesh, BoxHelper: BoxHelper, Line: Mesh, LineSegments: Mesh,
    BoxGeometry: noop, CylinderGeometry: noop, ConeGeometry: noop, SphereGeometry: noop, RingGeometry: noop,
    BufferGeometry: function () { this.setAttribute = function () {}; this.dispose = function () {}; this.computeBoundingBox = function () {}; },
    ExtrudeGeometry: noop, Shape: function () { this.moveTo = function () {}; this.lineTo = function () {}; this.absarc = function () {}; },
    Float32BufferAttribute: function () {}, MeshBasicMaterial: noop, MeshLambertMaterial: noop,
    LineBasicMaterial: noop, LineDashedMaterial: noop, PerspectiveCamera: function () { Obj3D.call(this); }, DoubleSide: 2
  };
}

// A universal DOM element stub (writes far outnumber reads in the exercised paths).
function domEl() {
  const cl = { add: function () {}, remove: function () {}, contains: function () { return false; }, toggle: function () {} };
  const handler = {
    get: function (t, k) {
      if (k === 'classList') return cl;
      if (k === 'style') return {};
      if (k === 'value' || k === 'textContent' || k === 'innerHTML' || k === 'innerText') return '';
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
    body: domEl(), documentElement: domEl(), pointerLockElement: null, exitPointerLock: function () {}
  };
  win.innerWidth = 1280; win.innerHeight = 720;
  win.addEventListener = function () {}; win.removeEventListener = function () {};
  win.requestAnimationFrame = function () { return 0; };
  win.cancelAnimationFrame = function () {};
  win.confirm = function () { return true; };
  win.alert = function () {};
  win.safeRequestPointerLock = function () {};
  win.getTeamColor = function () { return 0xffffff; };
  const sandbox = {
    window: win, document: doc, THREE: three, console: console,
    performance: { now: function () { return 0; } },
    requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: win.cancelAnimationFrame,
    setTimeout: function () { return 0; }, clearTimeout: function () {},
    Math: Math, JSON: JSON, Object: Object, Array: Array, parseInt: parseInt, parseFloat: parseFloat,
    isFinite: isFinite, isNaN: isNaN, Date: Date, String: String, Number: Number, Boolean: Boolean, Symbol: Symbol, Error: Error
  };
  return sandbox;
}

// Load one arm: physics.js (real engine) then the given mapEditor source into one context.
function loadArm(editorSrc, label) {
  const three = makeThree();
  const sandbox = makeSandbox(three);
  vm.createContext(sandbox);
  try {
    new vm.Script(fs.readFileSync(PHYSICS, 'utf8'), { filename: label + ':physics.js' }).runInContext(sandbox);
  } catch (e) {
    blocked('the ' + label + ' arm threw while LOADING physics.js: ' + String((e && e.stack) || e).split('\n').slice(0, 4).join(' | '));
  }
  if (typeof sandbox.window.updateFullPhysics !== 'function' || typeof sandbox.window.PLAYER_RADIUS !== 'number') {
    blocked('physics.js did not export window.updateFullPhysics + window.PLAYER_RADIUS (task 066/072 APIs) — the fix depends on them');
  }
  try {
    new vm.Script(editorSrc, { filename: label + ':mapEditor.js' }).runInContext(sandbox);
  } catch (e) {
    blocked('the ' + label + ' arm threw while LOADING mapEditor.js: ' + String((e && e.stack) || e).split('\n').slice(0, 4).join(' | '));
  }
  const api = sandbox.window.__mapEditorTestApi;
  if (!api) blocked('the ' + label + ' arm did not expose window.__mapEditorTestApi (the test seam is missing)');
  for (const verb of ['setArena', 'enterWalkAt', 'setPlayerKeys', 'walkStep', 'walkBodyRadius']) {
    if (typeof api[verb] !== 'function') blocked('the ' + label + ' arm seam is missing __mapEditorTestApi.' + verb + '() (task-129 walk verbs)');
  }
  return { api: api, sandbox: sandbox, three: three };
}

// A tall solid wall whose near face (max.x) sits at x = 0. A walker driven in -X must be
// stopped at radius units from it. Far from any step-up (3 tall) and any ground (feet on floor).
function wallArena(three) {
  const GROUND_Y = -1;
  const wall = { min: { x: -6, y: GROUND_Y, z: -6 }, max: { x: 0, y: GROUND_Y + 3, z: 6 } };
  const group = new three.Group();
  return { colliders: [wall], solids: [], group: group, _wallFaceX: wall.max.x };
}

// Install spies over the engine + legacy resolvers. physics.js is bare top-level, so each
// function exists BOTH as a sandbox global (reached by a BARE call — the pre-129 base code's
// `resolveCollisions2D(...)`) and as a window.* property (reached by `window.updateFullPhysics`,
// the fixed code's convention). We wrap BOTH bindings so the spy catches the call whichever
// way the code under test reaches it.
function spyArm(arm) {
  const win = arm.sandbox.window;
  const g = arm.sandbox;
  const rec = { fullPhysics: [], legacy2D: [] };
  const realFP = win.updateFullPhysics;
  const fpSpy = function (state, input, arena, dt) {
    rec.fullPhysics.push({ radius: state && state.radius });
    return realFP.call(this, state, input, arena, dt);
  };
  win.updateFullPhysics = fpSpy; g.updateFullPhysics = fpSpy;
  const real2D = win.resolveCollisions2D;
  const legacySpy = function (position, radius, aabbs, feetY) {
    rec.legacy2D.push({ radius: radius });
    return real2D.call(this, position, radius, aabbs, feetY);
  };
  win.resolveCollisions2D = legacySpy; g.resolveCollisions2D = legacySpy;
  return rec;
}

// Drive one arm: enter walk at startX, hold W, and step until the walker settles against the
// wall. Returns { camX, radius, rec } — camX is the walker's resting X (its clearance = camX).
function walkIntoWall(arm) {
  const three = arm.three;
  const arena = wallArena(three);
  // The camera the module reaches; getWorldDirection points straight into the wall (-X).
  const camera = new three.PerspectiveCamera();
  camera.getWorldDirection = function (t) { t.set(-1, 0, 0); return t; };
  arm.api._boot({ add: function () {}, remove: function () {} }, { domElement: {} }, camera);
  arm.api.setArena(arena);
  const rec = spyArm(arm);
  arm.api.enterWalkAt(3, 0);                 // start 3 units in front of the face
  arm.api.setPlayerKeys({ w: true, a: false, s: false, d: false, shift: false, jump: false });
  for (let i = 0; i < 240; i++) arm.api.walkStep(1 / 60);  // ~4s of walking into the wall
  return { camX: camera.position.x, radius: arm.api.walkBodyRadius(), rec: rec, faceX: arena._wallFaceX };
}

// ── Run ────────────────────────────────────────────────────────────────────────────────────
console.log('\nverify-editor-walk-collider (task 129): the walk preview validates at the ENGINE radius\n');

const fixedSrc = fs.readFileSync(EDITOR, 'utf8');
const baseFnSrc = fs.readFileSync(BASE_FIXTURE, 'utf8');
const baseSrc = buildBaseArm(fixedSrc, baseFnSrc);

// Determinism (Standard 20): the same run, 3x, must be bit-identical. A pure-Node net has no
// excuse to flake; if it does, its red/green is a coin and nothing below is trustworthy.
let sig = null;
for (let n = 0; n < 3; n++) {
  const g = walkIntoWall(loadArm(fixedSrc, 'fixed'));
  const b = walkIntoWall(loadArm(baseSrc, 'base'));
  const thisSig = JSON.stringify({ gx: g.camX.toFixed(6), br: g.radius, bx: b.camX.toFixed(6),
    gfp: g.rec.fullPhysics.length > 0, g2d: g.rec.legacy2D.length > 0,
    bfp: b.rec.fullPhysics.length > 0, b2d: b.rec.legacy2D.length > 0 });
  if (sig === null) sig = thisSig;
  else if (sig !== thisSig) blocked('the net is non-deterministic across runs — its red/green is a coin (run ' + n + ' differed)');
}

const green = walkIntoWall(loadArm(fixedSrc, 'fixed'));
const base = walkIntoWall(loadArm(baseSrc, 'base'));
const R = green.radius;            // the engine radius the fixed walk body adopted
const faceX = green.faceX;         // wall near face at x=0

// 1. The fix READS window.PLAYER_RADIUS into the walk body (mechanism at the source of the number).
(function () {
  const enginePR = loadArm(fixedSrc, 'probe').sandbox.window.PLAYER_RADIUS;
  if (green.radius === enginePR && enginePR === 0.5) { pass('walk body radius === window.PLAYER_RADIUS (' + enginePR + '), not a hardcoded copy'); covered.push(slug('walk body radius is engine PLAYER_RADIUS')); }
  else fail('walk body radius is ' + green.radius + ', expected window.PLAYER_RADIUS (' + enginePR + ')');
})();

// 2. MECHANISM: fixed drives updateFullPhysics with that radius and never the legacy 2D path.
(function () {
  const drovEngine = green.rec.fullPhysics.length > 0 && green.rec.fullPhysics.every(c => c.radius === R);
  const usedLegacy = green.rec.legacy2D.length > 0;
  if (drovEngine && !usedLegacy) { pass('fixed arm drives window.updateFullPhysics @ radius ' + R + ' and NEVER resolveCollisions2D'); covered.push(slug('fixed calls updateFullPhysics not legacy 2D')); }
  else fail('fixed mechanism wrong: updateFullPhysics calls=' + green.rec.fullPhysics.length + ' (radii ' + JSON.stringify(green.rec.fullPhysics.map(c => c.radius)) + '), resolveCollisions2D calls=' + green.rec.legacy2D.length);
})();

// 3. MECHANISM (base control): the pre-129 arm DOES call the legacy resolver at 0.3, not the engine.
(function () {
  const usedLegacy03 = base.rec.legacy2D.length > 0 && base.rec.legacy2D.every(c => c.radius === 0.3);
  const drovEngine = base.rec.fullPhysics.length > 0;
  if (usedLegacy03 && !drovEngine) { pass('base arm calls resolveCollisions2D @ 0.3 and NEVER updateFullPhysics (the bug, reproduced)'); covered.push(slug('base calls legacy 2D at 0.3')); }
  else fail('base mechanism not reproduced: resolveCollisions2D calls=' + base.rec.legacy2D.length + ' (radii ' + JSON.stringify(base.rec.legacy2D.map(c => c.radius)) + '), updateFullPhysics calls=' + base.rec.fullPhysics.length);
})();

// 4. BEHAVIOUR + DISCRIMINATION: fixed stops the walker at PLAYER_RADIUS from the face; base
//    reaches ~0.3. The 0.3..0.5 band is exactly where the editor said "clear" but a real 0.5
//    player is embedded — the shipped bad-spawn window.
(function () {
  const greenClear = green.camX - faceX;   // distance from wall face
  const baseClear = base.camX - faceX;
  const greenOk = Math.abs(greenClear - R) < 0.02;      // rests at the engine radius (0.5)
  const baseInside = baseClear < R - 0.1;               // base gets meaningfully closer than a real player fits
  const discriminates = (greenClear - baseClear) > 0.1; // and the two arms genuinely differ
  if (greenOk && baseInside && discriminates) {
    pass('fixed stops at ' + greenClear.toFixed(3) + ' from the face (= radius ' + R + '); base reaches ' + baseClear.toFixed(3) + ' — a spot a real player cannot occupy');
    covered.push(slug('fixed stops at engine radius base embeds'));
  } else if (!discriminates) {
    fail('VACUOUS — fixed (' + greenClear.toFixed(3) + ') and base (' + baseClear.toFixed(3) + ') clearances do not differ; the check cannot tell the fix from the bug');
  } else {
    fail('clearance wrong: fixed=' + greenClear.toFixed(3) + ' (expected ~' + R + '), base=' + baseClear.toFixed(3) + ' (expected ~0.3)');
  }
})();

console.log('\n' + (failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'));
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + covered.join(',') + ']');
process.exit(failures === 0 ? 0 : 1);
