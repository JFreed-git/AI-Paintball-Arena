/**
 * physics-pointclear.test.js — the engine is the single authority on "can a player stand here?"
 *
 * Run: node tests/physics-pointclear.test.js
 *
 * WHY: two separate tasks shipped their own copy of the player collision radius (0.2 and 0.45)
 * against the engine's real 0.5, so a spawn validator could certify a point the engine treats as
 * embedded in a wall — and show green while doing it. isPointClear() exists so nobody has to copy
 * the number again. These tests pin that it answers with the ENGINE's geometry, and that the
 * coupling is real rather than decorative.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'physics.js'), 'utf8');

function loadPhysics(source) {
  const sandbox = {
    window: {},
    document: { getElementById: () => null, createElement: () => ({ style: {} }), body: { appendChild() {} } },
    performance: { now: () => 0 },
    THREE: {
      Vector3: class { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } },
      Raycaster: class { set() {} intersectObjects() { return []; } },
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return sandbox.window;
}

const P = loadPhysics(SRC);
const { isPointClear, PLAYER_RADIUS, GROUND_Y } = P;

let failures = 0, ran = 0;
// ── COVERAGE (070 aggregator format) ─────────────────────────────────────────────────
// DERIVED FROM THE RUN, NEVER TYPED. A name lands here only when its check has actually
// PASSED — so deleting a check, renaming it, or breaking it makes the emitted list SHRINK,
// and 070's gate sees that. This line can under-claim. It can never over-claim.
//
// MODES / ROLES / HEROES / MAPS are EMPTY BY CONSTRUCTION and that is the honest answer, not
// modesty: this is a tier-1 net. It runs physics.js under `vm` against plain objects. It boots
// no mode, joins no socket, instantiates no hero and loads no map. Claiming any of them would
// make a real blind spot INVISIBLE rather than merely unmeasured — which is worse than silence.
const _covered = [];
function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }

function test(name, fn) {
  ran++;
  try { fn(); console.log(`  ok   ${name}`); _covered.push(slug(name)); }
  catch (e) { failures++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const arenaOf = (...colliders) => ({ colliders, group: { userData: {} } });

// A solid box occupying x[2,4], z[-1,1], from the ground up.
const BOX = { min: { x: 2, y: GROUND_Y, z: -1 }, max: { x: 4, y: 2.5, z: 1 } };

console.log('\nisPointClear — the engine answers\n');

test('open ground is clear', () => {
  assert(isPointClear(0, 0, GROUND_Y, arenaOf(BOX)) === true, 'open ground reported solid');
});

test('a point INSIDE a box is not clear', () => {
  assert(isPointClear(3, 0, GROUND_Y, arenaOf(BOX)) === false, 'a point inside a box reported clear');
});

test('a point inside a ROTATED (OBB) box is not clear', () => {
  // 45-degree rotated wall centred at the origin — this is the Drone Pilot command-centre case.
  const c = Math.cos(Math.PI / 4), s = Math.sin(Math.PI / 4);
  const obb = {
    isOBB: true, centerX: 0, centerZ: 0, halfW: 2, halfD: 0.5, cos: c, sin: s,
    min: { x: -2.5, y: GROUND_Y, z: -2.5 }, max: { x: 2.5, y: 2.5, z: 2.5 },
  };
  assert(isPointClear(0, 0, GROUND_Y, arenaOf(obb)) === false, 'a point inside a rotated box reported clear');
  // Well off the rotated slab's long axis, outside it.
  assert(isPointClear(2.2, -2.2, GROUND_Y, arenaOf(obb)) === true, 'a point outside the rotated box reported solid');
});

test('a point inside a CYLINDER is not clear', () => {
  const cyl = {
    isCylinder: true, centerX: 0, centerZ: 0, radius: 2,
    min: { y: GROUND_Y }, max: { y: 2.5 },
  };
  assert(isPointClear(0, 0, GROUND_Y, arenaOf(cyl)) === false, 'a point inside a cylinder reported clear');
  assert(isPointClear(5, 0, GROUND_Y, arenaOf(cyl)) === true, 'a point well outside a cylinder reported solid');
});

test('the boundary is exactly PLAYER_RADIUS from the face (not a guessed clearance)', () => {
  // The box face is at x = 2. A player fits iff their centre is at least PLAYER_RADIUS away.
  const justOutside = 2 - PLAYER_RADIUS - 0.01;
  const justInside = 2 - PLAYER_RADIUS + 0.01;
  assert(isPointClear(justOutside, 0, GROUND_Y, arenaOf(BOX)) === true,
    `a point ${PLAYER_RADIUS + 0.01} from the face should be clear`);
  assert(isPointClear(justInside, 0, GROUND_Y, arenaOf(BOX)) === false,
    `a point ${PLAYER_RADIUS - 0.01} from the face must NOT be clear — this is the 0.45-vs-0.5 bug`);
});

test('THE BUG THAT CAUSED TWO SEND-BACKS: a 0.45 clearance would wrongly pass here', () => {
  // The exact defect: an allocator using its own 0.45 clearance accepts a point 0.47 from the
  // face, while the engine (radius 0.5) considers the player embedded and push-out fires on spawn.
  const x = 2 - 0.47;                      // 0.47 from the face: passes a 0.45 check...
  assert(isPointClear(x, 0, GROUND_Y, arenaOf(BOX)) === false,
    'the engine must reject a point a 0.45-clearance check would have accepted');
});

test('no colliders / no arena is clear (and does not throw)', () => {
  assert(isPointClear(0, 0, GROUND_Y, arenaOf()) === true, 'empty arena should be clear');
  assert(isPointClear(0, 0, GROUND_Y, null) === true, 'null arena should not throw');
});

console.log('\nthe coupling is REAL, not decorative\n');

test('changing PLAYER_RADIUS changes the answer — with NO consumer edited', () => {
  // The whole point of task 066: consumers must not carry their own copy. Rebuild the engine with
  // a bigger radius and show the SAME query flips, without touching a single line of consumer code.
  const fat = loadPhysics(SRC.replace('var PLAYER_RADIUS = 0.5;', 'var PLAYER_RADIUS = 1.5;'));
  assert(fat.PLAYER_RADIUS === 1.5, 'test harness failed to rebuild the engine with a new radius');

  // A point 1.0 from the box face: comfortably clear at radius 0.5, embedded at radius 1.5.
  const x = 2 - 1.0;
  assert(isPointClear(x, 0, GROUND_Y, arenaOf(BOX)) === true, 'should be clear at radius 0.5');
  assert(fat.isPointClear(x, 0, GROUND_Y, arenaOf(BOX)) === false,
    'a consumer calling isPointClear did NOT follow the radius change — the coupling is broken');
});

test('the engine exposes exactly one radius, and it is the one the resolver uses', () => {
  assert(typeof PLAYER_RADIUS === 'number' && PLAYER_RADIUS > 0, 'PLAYER_RADIUS must be exported');
  // Prove the resolver itself uses it: a state with no explicit radius must be treated as
  // PLAYER_RADIUS-sized, not some other default. (physics.js used to fall back to 0.3 here.)
  const probe = { position: { x: 2 - PLAYER_RADIUS + 0.01, y: 0, z: 0 }, feetY: GROUND_Y, verticalVelocity: 0, grounded: true };
  P.resolveCollisions3D(probe, [BOX]);   // no .radius set — must default to PLAYER_RADIUS
  assert(Math.abs(probe.position.x - (2 - PLAYER_RADIUS + 0.01)) > 1e-9,
    'the resolver did not treat a radius-less state as PLAYER_RADIUS-sized (silent drift is back)');
});

console.log(`\n${ran - failures}/${ran} passed`);
if (failures) console.log(`${failures} FAILED`);

// Emitted after the work, never before it: a declaration printed at startup is a promise, not
// a measurement. Emitted even on failure, because a shorter list is exactly the signal.
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + _covered.join(',') + ']');

process.exit(failures === 0 ? 0 : 1);
