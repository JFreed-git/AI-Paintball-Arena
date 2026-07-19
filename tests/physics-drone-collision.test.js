/**
 * physics-drone-collision.test.js — headless regression tests for the VOLUMETRIC collision
 * primitive (resolveVolumeCollisions3D / moveVolumeWithCollisions), the ONE shared path a
 * flyer/deployable moves through. Run: node tests/physics-drone-collision.test.js
 *
 * WHY THIS FILE EXISTS (task 127, operator's headline bug): the Drone Pilot's drone hand-rolled
 * its OWN collision push-out in abilities.js, and that copy handled boxes + OBBs but silently
 * OMITTED cylinders — so the drone flew straight through Tower.json's radius-12 pillars. The fix
 * moves the drone onto a shared physics.js resolver that honours box, OBB AND cylinder colliders.
 *
 * The load-bearing test is `flying into a CYLINDER is stopped`, and its NEGATIVE CONTROL —
 * `_preFixResolver`, a faithful port of the deleted OBB+AABB-only push-out — is committed right
 * here and RUN against the same scenario, where it clips straight through. That is the RED this
 * batch demands: a check that passes on the fix AND is shown to fail on the bug (crew Std 12/14).
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

// --- Load physics.js with a minimal stub (the volume resolver is pure object math) ---------
const sandbox = {
  window: {},
  document: { getElementById: () => null, createElement: () => ({ style: {} }), body: { appendChild() {} } },
  performance: { now: () => 0 },
  THREE: { Vector3: class { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } }, Raycaster: class { set() {} intersectObjects() { return []; } } },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'physics.js'), 'utf8'), sandbox);

const { resolveVolumeCollisions3D, moveVolumeWithCollisions, GROUND_Y } = sandbox.window;

// --- Tiny test harness --------------------------------------------------------------
let failures = 0, ran = 0;
const _covered = [];
function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
function test(name, fn) {
  ran++;
  try { fn(); console.log(`  ok   ${name}`); _covered.push(slug(name)); }
  catch (e) { failures++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function near(a, b, tol, msg) { if (Math.abs(a - b) > tol) throw new Error(`${msg} (expected ~${b}, got ${a})`); }

// A tall radius-12 cylinder like Tower.json's pillars, centred at (10, ., 0), spanning y[-1, 20].
function tower(centerX = 10, centerZ = 0, radius = 12) {
  return { isCylinder: true, centerX: centerX, centerZ: centerZ, radius: radius, min: { y: -1 }, max: { y: 20 } };
}
// A drone-shaped volumetric body: radius 0.5, half-height 0.2, owns its own y.
function drone(over) {
  return Object.assign({ position: { x: 0, y: 3, z: 0 }, velocity: { x: 0, y: 0, z: 0 }, radius: 0.5, halfHeight: 0.2 }, over);
}

// NEGATIVE CONTROL: a faithful port of the DELETED hand-rolled drone push-out (OBB + AABB only,
// NO cylinder branch). Committed so the cylinder fix can be shown RED against the actual pre-fix
// behaviour, not merely asserted. If this ever starts stopping the drone at a cylinder, the
// control is broken — a cylinder-less resolver cannot.
function _preFixResolver(body, colliders) {
  var R = body.radius, H = body.halfHeight, pos = body.position;
  for (var i = 0; i < colliders.length; i++) {
    var col = colliders[i];
    if (!col) continue;
    if (col.isCylinder) continue;                 // THE BUG: no cylinder handling at all
    if (col.isOBB) {
      var odx = pos.x - col.centerX, ody = pos.y - col.centerY, odz = pos.z - col.centerZ;
      var olx = col.cos * odx + col.sin * odz, olz = -col.sin * odx + col.cos * odz;
      var ox = (col.halfW + R) - Math.abs(olx), oy = (col.halfH + H) - Math.abs(ody), oz = (col.halfD + R) - Math.abs(olz);
      if (ox > 0 && oy > 0 && oz > 0) {
        if (ox <= oy && ox <= oz) { var px = (olx > 0 ? ox : -ox); pos.x += col.cos * px; pos.z += col.sin * px; }
        else if (oy <= ox && oy <= oz) { pos.y += (ody > 0 ? oy : -oy); }
        else { var pz = (olz > 0 ? oz : -oz); pos.x += -col.sin * pz; pos.z += col.cos * pz; }
      }
      continue;
    }
    if (col.min && col.max && typeof col.min.x === 'number') {
      var cx = (col.min.x + col.max.x) / 2, cy = (col.min.y + col.max.y) / 2, cz = (col.min.z + col.max.z) / 2;
      var hw = (col.max.x - col.min.x) / 2, hh = (col.max.y - col.min.y) / 2, hd = (col.max.z - col.min.z) / 2;
      var dx = pos.x - cx, dy = pos.y - cy, dz = pos.z - cz;
      var ax = (hw + R) - Math.abs(dx), ay = (hh + H) - Math.abs(dy), az = (hd + R) - Math.abs(dz);
      if (ax > 0 && ay > 0 && az > 0) {
        if (ax <= ay && ax <= az) pos.x += (dx > 0 ? ax : -ax);
        else if (ay <= ax && ay <= az) pos.y += (dy > 0 ? ay : -ay);
        else pos.z += (dz > 0 ? az : -az);
      }
    }
  }
}

console.log('\nphysics: volumetric (drone) collision — the operator\'s cylinder bug');

// ===================================================================================
// THE OPERATOR'S BUG. A drone driven into a radius-12 cylinder must be STOPPED at its face,
// not fly through it. Assert the MECHANISM (pushed to exactly the surface, inward velocity
// killed), not merely "didn't clip".
// ===================================================================================
// Body just past the pillar's near face at mid-height — the realistic "flew into the side of a
// pillar" state a swept drone reaches. centerX-radius = -2 is the near surface; x=-1 is 1 unit in.
test('a body inside a cylinder is pushed out to its surface (radial mechanism)', () => {
  const cyl = tower(10, 0, 12);          // near surface at x = 10 - 12 = -2
  const d = drone({ position: { x: -1, y: 10, z: 0 }, velocity: { x: 5, y: 0, z: 0 } }); // 1u past the face, mid-height
  resolveVolumeCollisions3D(d, [cyl]);
  const dist = Math.hypot(d.position.x - cyl.centerX, d.position.z - cyl.centerZ);
  near(dist, cyl.radius + d.radius, 1e-6, 'must be pushed to exactly (cylinder radius + body radius) from the axis');
  assert(d.position.x < -2 + 1e-6, `must end on the near side of the pillar face (x=${d.position.x})`);
  near(d.velocity.x, 0, 1e-9, 'the inward (radial) velocity component must be zeroed — the body stops on contact');
});

test('NEGATIVE CONTROL: the deleted OBB+AABB-only resolver does NOT stop the body at a cylinder', () => {
  const cyl = tower(10, 0, 12);
  const d = drone({ position: { x: -1, y: 10, z: 0 }, velocity: { x: 5, y: 0, z: 0 } });
  _preFixResolver(d, [cyl]);   // the bug, replayed
  const dist = Math.hypot(d.position.x - cyl.centerX, d.position.z - cyl.centerZ);
  assert(dist < cyl.radius + d.radius - 1e-6,
    `the pre-fix resolver must leave the body embedded (it has no cylinder branch); dist=${dist}`);
  // Prove the two resolvers DISAGREE on this exact input — that disagreement IS the fix.
  const d2 = drone({ position: { x: -1, y: 10, z: 0 }, velocity: { x: 5, y: 0, z: 0 } });
  resolveVolumeCollisions3D(d2, [cyl]);
  assert(Math.abs(d2.position.x - d.position.x) > 0.5,
    'the shared resolver and the pre-fix copy must produce different X — else the cylinder branch is inert');
});

test('SWEPT: a fast body does not tunnel through a cylinder between frames', () => {
  // Start outside the pillar, aim a full-frame velocity straight through its centre.
  const cyl = tower(10, 0, 12);
  const d = drone({ position: { x: -6, y: 3, z: 0 }, velocity: { x: 120, y: 0, z: 0 } }); // 120 u/s * dt would leap the pillar
  moveVolumeWithCollisions(d, 1 / 60, { colliders: [cyl] });
  const dist = Math.hypot(d.position.x - cyl.centerX, d.position.z - cyl.centerZ);
  assert(dist >= cyl.radius + d.radius - 1e-3, `tunnelled through the cylinder (dist ${dist} < ${cyl.radius + d.radius})`);
  assert(d.position.x < cyl.centerX, `must be stopped on the NEAR side of the pillar, not past it (x=${d.position.x})`);
});

// ===================================================================================
// The cases the OLD copy DID handle must still work — the migration lost nothing.
// ===================================================================================
console.log('\nphysics: volumetric collision — box / OBB / vertical / floor');

test('a body is pushed out of an axis-aligned box (AABB)', () => {
  const box = { min: { x: 8, y: -1, z: -2 }, max: { x: 12, y: 6, z: 2 } };
  const d = drone({ position: { x: 8.3, y: 2, z: 0 }, velocity: { x: 4, y: 0, z: 0 } }); // just inside the -X face
  resolveVolumeCollisions3D(d, [box]);
  assert(d.position.x <= 8 - d.radius + 1e-6, `must be pushed clear of the box -X face (x=${d.position.x})`);
  near(d.velocity.x, 0, 1e-9, 'velocity into the face is zeroed');
});

test('a body is pushed out of a rotated OBB', () => {
  const yaw = Math.PI / 4, cos = Math.cos(yaw), sin = Math.sin(yaw);
  const obb = { isOBB: true, centerX: 0, centerY: 2, centerZ: 0, halfW: 2, halfH: 2, halfD: 2, cos: cos, sin: sin };
  const d = drone({ position: { x: 0.1, y: 2, z: 0 }, velocity: { x: 0, y: 0, z: 0 } }); // near the OBB centre
  resolveVolumeCollisions3D(d, [obb]);
  // Back into local space: the body must now sit outside the local box in at least one lateral axis.
  const lx = cos * (d.position.x) + sin * (d.position.z);
  const lz = -sin * (d.position.x) + cos * (d.position.z);
  const outside = Math.abs(lx) >= obb.halfW + d.radius - 1e-6 || Math.abs(lz) >= obb.halfD + d.radius - 1e-6 || Math.abs(d.position.y - 2) >= obb.halfH + d.halfHeight - 1e-6;
  assert(outside, 'OBB push-out must clear the body from the rotated box in some axis');
});

test('a body flying ABOVE a short cylinder is NOT pushed (the vertical gate is not a blanket block)', () => {
  const shortCyl = { isCylinder: true, centerX: 0, centerZ: 0, radius: 12, min: { y: -1 }, max: { y: 1 } };
  const d = drone({ position: { x: 0, y: 5, z: 0 }, velocity: { x: 2, y: 0, z: 0 } }); // above the cylinder top (y=1)
  const before = { x: d.position.x, y: d.position.y, z: d.position.z };
  resolveVolumeCollisions3D(d, [shortCyl]);
  near(d.position.x, before.x, 1e-9, 'must not be pushed — the body clears the cylinder vertically');
  near(d.position.y, before.y, 1e-9, 'must not be lifted/dropped when there is no vertical overlap');
});

test('floorY lifts a body that has sunk below the hover plane and kills its downward velocity', () => {
  const d = drone({ position: { x: 0, y: -5, z: 0 }, velocity: { x: 0, y: -3, z: 0 }, floorY: GROUND_Y + 0.5 });
  resolveVolumeCollisions3D(d, []);
  near(d.position.y, GROUND_Y + 0.5, 1e-9, 'must be clamped up to floorY');
  near(d.velocity.y, 0, 1e-9, 'downward velocity into the floor is zeroed');
});

// ===================================================================================
// The mover REFUSES a player (mirrors moveWithCollisions / movePlayerWithCollisions): a player
// walks and must not be flown by the volumetric mover with no ground rules (crew Std 8).
// ===================================================================================
console.log('\nphysics: the volumetric mover refuses players, moves flyers');

test('moveVolumeWithCollisions THROWS on a player body', () => {
  const p = { isPlayerBody: true, position: { x: 0, y: 0, z: 0 }, velocity: { x: 1, y: 0, z: 0 }, radius: 0.5, feetY: -1 };
  let threw = false;
  try { moveVolumeWithCollisions(p, 1 / 60, { colliders: [] }); } catch (e) { threw = /player body/.test(e.message); }
  assert(threw, 'the volumetric mover must refuse a player body — a player walks, it does not fly');
});

test('an unobstructed body moves the full swept distance', () => {
  const d = drone({ position: { x: 0, y: 3, z: 0 }, velocity: { x: 6, y: 0, z: 0 } });
  moveVolumeWithCollisions(d, 1 / 60, { colliders: [] });
  near(d.position.x, 6 / 60, 1e-6, 'free flight must cover velocity*dt with nothing in the way');
});

// --- Report --------------------------------------------------------------------------
console.log(`\n${ran - failures}/${ran} passed`);
if (failures) console.log(`${failures} FAILED`);
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + _covered.join(',') + ']');
process.exit(failures === 0 ? 0 : 1);
