/**
 * physics-edge-standing.test.js — a player standing still on a block EDGE must not vibrate. (task 095)
 *
 * Run: node tests/physics-edge-standing.test.js   (invoked by validate.js tier 1)
 *
 * THE OPERATOR'S BUG (play-test of integration/fix-batch-1 @ de92e5b):
 *   "when I stand on the edge of a block I vibrate up and down."
 *
 * ROOT CAUSE: two subsystems disagreed about how far a block's top supports the player.
 *   - resolveCollisions3D treats a block as solid out to the FULL radius-expanded AABB
 *     (PLAYER_RADIUS = 0.5): while the player's center is within r of the block top it
 *     snaps the feet UP onto that top (the surface-snap bias).
 *   - getGroundHeight probed the ground with foot rays at only 0.7*r = 0.35. So in the band
 *     between 0.7*r and r past the edge, the raycast found NO block under the feet and reported
 *     a full drop to the floor, while the resolver kept putting the feet back on the block top.
 *
 * Every frame: getGroundHeight -> "fall" -> gravity pulls feetY down -> resolver snaps it back up
 * -> repeat. The player's feetY oscillated 1.00 <-> 0.95 forever, grounded flickering false.
 * The dropThreshold hysteresis could not damp it because the raycast reported a FULL 2m drop, not
 * a small flicker.
 *
 * THE FIX: probe the ground under the player's whole footprint at the FULL collision radius (and
 * add the 4 diagonal corners), so getGroundHeight and resolveCollisions3D agree by construction.
 *
 * WHY THESE DRIVE updateFullPhysics(): the bug lives in the SEAM between getGroundHeight and
 * resolveCollisions3D across frames. A test that called either in isolation could not see it — it
 * only appears when the real per-frame loop runs the two against each other. That is the whole point.
 *
 * NON-VACUITY (Standard 12/20): every STANDING test in this file was watched go RED against the
 * pre-095 physics.js (feetY spread 0.05, grounded=false) and GREEN after. The FALL controls below
 * pass on BOTH builds on purpose — they exist so the fix cannot be "safe because it glues everyone
 * to the block top". A fix that stopped the vibration by never letting anyone fall would turn them RED.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

// A Vector3 real enough for updateFullPhysics — same shape the sibling physics nets use.
class V3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  clone() { return new V3(this.x, this.y, this.z); }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
  length() { return Math.sqrt(this.lengthSq()); }
  normalize() { const l = this.length() || 1; this.x /= l; this.y /= l; this.z /= l; return this; }
  addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  crossVectors(a, b) { this.x=a.y*b.z-a.z*b.y; this.y=a.z*b.x-a.x*b.z; this.z=a.x*b.y-a.y*b.x; return this; }
  divideScalar(s) { this.x/=s; this.y/=s; this.z/=s; return this; }
}

// --- the world: one raised block, floor everywhere else -----------------------------
// The ground surface function is an EXACT model of what a downward raycast against the block
// mesh reports — getGroundHeight reads exactly hits[i].point.y. Over the block's XZ footprint it
// returns the block top; off it, the floor. This is the ONLY geometry the raycast can see; the
// resolver sees the matching AABB collider below. That the two representations meet only at the
// true edge (x=BX1) — while the collider is radius-expanded past it — is precisely the seam.
const GROUND_Y = -1;
const BX0 = -2, BX1 = 2, BZ0 = -2, BZ1 = 2, BTOP = 1;
function onBlock(x, z) { return x >= BX0 && x <= BX1 && z >= BZ0 && z <= BZ1; }
let GROUND_SURFACE = (x, z) => (onBlock(x, z) ? BTOP : GROUND_Y);

const sandbox = {
  window: {},
  document: { getElementById: () => null, createElement: () => ({ style: {} }), body: { appendChild() {} } },
  performance: { now: () => 0 },
  THREE: {
    Vector3: V3,
    Raycaster: class {
      set(origin) { this._x = origin.x; this._z = origin.z; }
      intersectObjects() { return [{ point: { y: GROUND_SURFACE(this._x, this._z) } }]; }
    },
  },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'physics.js'), 'utf8'), sandbox);

const { updateFullPhysics, PLAYER_RADIUS, EYE_HEIGHT, GROUND_Y: PGY } = sandbox.window;

// --- harness ------------------------------------------------------------------------
let failures = 0, ran = 0;
const _covered = [];
function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
function test(name, fn) {
  ran++;
  try { fn(); console.log(`  ok   ${name}`); _covered.push(slug(name)); }
  catch (e) { failures++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

// Precondition guard (Standard 16): the fixture must actually MODEL a radius-0.5 capsule on a
// block whose top ends at x=2. If PLAYER_RADIUS ever changes, the hand-picked X offsets below
// stop landing in the support band and the scenario silently stops happening — FAIL LOUD instead.
assert(Math.abs(PLAYER_RADIUS - 0.5) < 1e-9,
  `this net's edge offsets are hand-placed for PLAYER_RADIUS=0.5; it is now ${PLAYER_RADIUS}. Re-pick the standing/fall X values.`);
assert(PGY === GROUND_Y, `physics GROUND_Y (${PGY}) != this fixture's floor (${GROUND_Y})`);

const MAX_DT = 0.05;   // modeFFA.js — the worst-case frame both modes tick at
const blockCollider = { min: { x: BX0, y: GROUND_Y, z: BZ0 }, max: { x: BX1, y: BTOP, z: BZ1 } };
const arena = { colliders: [blockCollider], solids: [{}], group: { userData: { arenaHalfW: 40, arenaHalfL: 40 } } };

// Stand a perfectly STILL player (no input at all) at (sx,sz), feet on the block top, and tick the
// REAL engine entry point. Return the per-frame feetY trace and the final grounded flag.
function standStill(sx, sz, frames = 40) {
  const p = {
    isPlayerBody: true,
    position: new V3(sx, BTOP + EYE_HEIGHT, sz),
    feetY: BTOP, verticalVelocity: 0, grounded: true,
    radius: PLAYER_RADIUS, walkSpeed: 4.5, sprintSpeed: 15,
  };
  const input = { moveX: 0, moveZ: 0, sprint: false, jump: false, jumpHeld: false, worldMoveDir: new V3(0, 0, 0) };
  const feet = [];
  for (let i = 0; i < frames; i++) { updateFullPhysics(p, input, arena, MAX_DT); feet.push(p.feetY); }
  return { feet, grounded: p.grounded, p };
}
function spread(a) { return Math.max(...a) - Math.min(...a); }

// The visible symptom is a repeating up/down wobble. Pin it as: once settled, feetY must not move
// by more than a hair across MANY frames. On the pre-095 engine this is 0.05 and never decays.
const SETTLE = 1e-6;

console.log('\nphysics: a still player on a block edge must not vibrate (task 095)');

// STANDING band: center is past the true edge (x=2) but within the capsule radius (<=2.5), so the
// resolver holds the player on the block. These are the frames that oscillated. n>=3 X positions.
test('a still player on a STRAIGHT edge does not oscillate (x=2.40)', () => {
  const r = standStill(2.40, 0);
  assert(spread(r.feet) < SETTLE,
    `feetY oscillated by ${spread(r.feet).toFixed(4)} while standing still on the edge: [${r.feet.slice(0,6).map(f=>f.toFixed(2)).join(' ')} ...]`);
  assert(r.grounded === true, 'a player resting on the edge must stay grounded, not flicker airborne');
});

test('a still player on a STRAIGHT edge does not oscillate (x=2.45)', () => {
  const r = standStill(2.45, 0);
  assert(spread(r.feet) < SETTLE, `feetY oscillated by ${spread(r.feet).toFixed(4)} at x=2.45`);
  assert(r.grounded === true, 'must stay grounded at x=2.45');
});

test('a still player on a STRAIGHT edge does not oscillate (x=2.30, just inside the old drop band)', () => {
  const r = standStill(2.30, 0);
  assert(spread(r.feet) < SETTLE, `feetY oscillated by ${spread(r.feet).toFixed(4)} at x=2.30`);
});

test('a still player on a block CORNER does not oscillate (2.30, 2.30)', () => {
  // The corner is the WORST case: axis rays never reach a diagonal corner, so the pre-095 engine
  // oscillated here from as little as 0.2 past the corner. Requires the diagonal corner rays.
  const r = standStill(2.30, 2.30);
  assert(spread(r.feet) < SETTLE,
    `feetY oscillated by ${spread(r.feet).toFixed(4)} standing on the corner: [${r.feet.slice(0,6).map(f=>f.toFixed(2)).join(' ')} ...]`);
  assert(r.grounded === true, 'must stay grounded on the corner');
});

test('a still player on a block CORNER does not oscillate (2.40, 2.40)', () => {
  const r = standStill(2.40, 2.40);
  assert(spread(r.feet) < SETTLE, `feetY oscillated by ${spread(r.feet).toFixed(4)} on the corner at 2.40,2.40`);
});

// --- NEGATIVE CONTROLS: the fix must not glue everyone to the block top --------------
// These PASS on both the broken and fixed engines. They are here so a future "fix" that stops the
// wobble by refusing to ever drop the player turns them RED. A settled y is only correct if it is
// the RIGHT y — on the block when supported, on the FLOOR when the capsule has cleared it.
console.log('\nphysics: the player must still FALL when the capsule clears the block (no false levitation)');

test('CONTROL: center well past the edge (x=2.9 > 2.5) falls to the floor', () => {
  const r = standStill(2.9, 0, 60);
  assert(Math.abs(r.feet[r.feet.length - 1] - GROUND_Y) < 1e-6,
    `a player whose capsule fully clears the block must fall to the floor, ended feetY=${r.feet[r.feet.length-1].toFixed(3)}`);
});

test('CONTROL: diagonally past the corner (3.0,3.0) falls to the floor', () => {
  const r = standStill(3.0, 3.0, 60);
  assert(Math.abs(r.feet[r.feet.length - 1] - GROUND_Y) < 1e-6,
    `off the corner the player must fall, ended feetY=${r.feet[r.feet.length-1].toFixed(3)}`);
});

test('CONTROL: dead center on the block top stays put', () => {
  const r = standStill(0, 0);
  assert(spread(r.feet) < SETTLE && Math.abs(r.feet[0] - BTOP) < 1e-6,
    `standing in the middle of the block must be rock-steady on top, feet=[${r.feet.slice(0,3).map(f=>f.toFixed(2)).join(' ')}]`);
});

console.log(`\n${ran - failures}/${ran} passed`);
if (failures) console.log(`${failures} FAILED`);
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + _covered.join(',') + ']');
process.exit(failures === 0 ? 0 : 1);
