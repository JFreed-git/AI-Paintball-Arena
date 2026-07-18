/**
 * physics-invariants.test.js — the character-controller CONTRACT.
 *
 * Run: node tests/physics-invariants.test.js
 *
 * These tests describe what a correct character controller must do, written WITHOUT
 * reference to how the resolver is implemented. They are the yardstick for task 053:
 * measure the current (MTV + patches) resolver against them, and only rewrite if it fails
 * invariants a different model would satisfy. A working heuristic beats a broken principle,
 * so the rewrite has to earn its place here.
 *
 * Invariants are grouped by the SEMANTIC CATEGORY of the contact, which is precisely the
 * distinction a minimum-translation-vector resolver cannot make:
 *   WALL    -> block horizontally, PRESERVE vertical velocity, keep sliding along the face
 *   FLOOR   -> ground the player, ZERO vertical velocity, feet on the surface
 *   CEILING -> ZERO upward velocity, push the head clear, never below the world floor
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const sandbox = {
  window: {},
  document: { getElementById: () => null, createElement: () => ({ style: {} }), body: { appendChild() {} } },
  performance: { now: () => 0 },
  THREE: {
    // Vector3 carries the handful of methods computeMoveDirXZ / updateFullPhysics call, so a
    // FLOOR invariant can be driven through the real tick (below). Existing WALL/slide tests
    // only read .x/.y/.z; the extra methods are additive.
    Vector3: class {
      constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
      clone() { return new sandbox.THREE.Vector3(this.x, this.y, this.z); }
      set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
      lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
      length() { return Math.sqrt(this.lengthSq()); }
      normalize() { const l = this.length(); if (l > 1e-9) { this.x /= l; this.y /= l; this.z /= l; } return this; }
      divideScalar(s) { this.x /= s; this.y /= s; this.z /= s; return this; }
      addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
      crossVectors(a, b) { this.x = a.y * b.z - a.z * b.y; this.y = a.z * b.x - a.x * b.z; this.z = a.x * b.y - a.y * b.x; return this; }
    },
    // A functional downward raycaster over box tops (solids carry their AABB in __box). Only
    // getGroundHeight uses it, and only the full-tick FLOOR test below passes it any solids.
    Raycaster: class {
      set(origin) { this.origin = origin; }
      intersectObjects(objs) {
        const out = [];
        for (const o of (objs || [])) {
          const b = o.__box; if (!b) continue;
          if (this.origin.x >= b.min.x && this.origin.x <= b.max.x &&
              this.origin.z >= b.min.z && this.origin.z <= b.max.z) out.push({ point: { y: b.max.y } });
        }
        return out;
      }
    },
  },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'physics.js'), 'utf8'), sandbox);

const { resolveCollisions3D, updateFullPhysics, GROUND_Y, EYE_HEIGHT, MAX_STEP_HEIGHT } = sandbox.window;
const V3 = sandbox.THREE.Vector3;

let failures = 0, ran = 0;
const failed = [];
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
  catch (e) { failures++; failed.push(name); console.log(`  FAIL ${name}\n       ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function near(a, b, tol, msg) { if (Math.abs(a - b) > tol) throw new Error(`${msg} (expected ~${b}, got ${a})`); }

function makePlayer(over) {
  return Object.assign({
    position: { x: 0, y: 0, z: 0 },
    feetY: GROUND_Y,
    verticalVelocity: 0,
    grounded: true,
    radius: 0.5,
  }, over);
}
// A tall wall: x in [2, 2.5], full height. Cannot be stepped onto.
const WALL = { min: { x: 2.0, y: GROUND_Y, z: -5 }, max: { x: 2.5, y: 2.5, z: 5 } };
// A low ledge, top exactly at step height.
const LEDGE = { min: { x: 2.0, y: GROUND_Y, z: -5 }, max: { x: 4.0, y: GROUND_Y + MAX_STEP_HEIGHT, z: 5 } };

console.log('\n=== CHARACTER-CONTROLLER CONTRACT ===');
console.log('(measuring the CURRENT resolver — failures here are the case for a rewrite)\n');

console.log('WALL contacts');

test('W1: walking into a wall is blocked horizontally', () => {
  const p = makePlayer({ position: { x: 1.6, y: 0, z: 0 } }); // inside expanded band (bMinX = 1.5)
  resolveCollisions3D(p, [WALL]);
  assert(p.position.x <= 1.5 + 1e-3, `not blocked: x=${p.position.x}`);
});

test('W2: a wall does NOT change vertical state (it is not a floor)', () => {
  const p = makePlayer({ position: { x: 1.6, y: 0, z: 0 }, feetY: 0.4, verticalVelocity: 5, grounded: false });
  resolveCollisions3D(p, [WALL]);
  assert(p.verticalVelocity === 5, `wall stole vertical velocity: ${p.verticalVelocity}`);
  assert(p.grounded === false, 'wall grounded an airborne player');
  near(p.feetY, 0.4, 1e-9, 'wall moved the player vertically');
});

test('W3: moving diagonally into a wall SLIDES along it (tangential motion survives)', () => {
  const p = makePlayer({ position: { x: 1.6, y: 0, z: 0.5 } });
  resolveCollisions3D(p, [WALL]);
  near(p.position.z, 0.5, 1e-6, 'tangential (Z) motion must be preserved when sliding on an X-facing wall');
});

console.log('\nFLOOR contacts');

test('F1: a grounded player is not shoved away from a legal step-up', () => {
  const p = makePlayer({ position: { x: 1.6, y: 0, z: 0 }, feetY: GROUND_Y });
  const x0 = p.position.x;
  resolveCollisions3D(p, [LEDGE]);
  near(p.position.x, x0, 1e-9, 'a legal step must not be treated as a wall');
});

// Landing is a FULL-TICK contract, not a bare-resolver one — and after task 115 that distinction
// is load-bearing. In updateFullPhysics ground detection lands a falling player (step 5) BEFORE
// the resolver runs (step 7), so the resolver never sees an airborne body embedded in a block.
// Testing this invariant against resolveCollisions3D in isolation asserted a state the tick never
// produces, and depended on the resolver's block-top up-snap to resolve it — the very snap that
// teleported a jumping player onto a wall (task 115). The up-snap is now grounded-only, so the
// isolated form is meaningless; this drives the real tick, where the contract genuinely holds.
test('F2: a falling player landing on a block top ends grounded with zero vertical velocity', () => {
  const b = { min: { x: 2.0, y: GROUND_Y, z: -5 }, max: { x: 20.0, y: GROUND_Y + 1.0, z: 5 } };
  const arena = { colliders: [b], solids: [{ __box: b }] };
  const p = makePlayer({
    position: new V3(6.0, GROUND_Y + 1.0 + 2.0, 0),  // over the block footprint, up in the air
    feetY: GROUND_Y + 3.0,                            // well above the top, about to fall onto it
    verticalVelocity: 0, grounded: false,
  });
  for (let i = 0; i < 60; i++) updateFullPhysics(p, { moveX: 0, moveZ: 0 }, arena, 1 / 60);
  near(p.feetY, GROUND_Y + 1.0, 1e-3, 'must come to rest on the block top');
  assert(p.grounded === true, 'must be grounded after landing');
  near(p.verticalVelocity, 0, 1e-6, 'a settled landing has zero vertical velocity');
});

test('F3: NO STANDING ON AIR — if grounded on a block, the feet must be OVER the block', () => {
  // Falling just outside the ledge's real footprint, but inside the radius-expanded band.
  // A snap-to-top here plants the player on thin air beside the block.
  const p = makePlayer({
    position: { x: 1.6, y: 0, z: 0 },              // real footprint starts at x = 2.0
    feetY: GROUND_Y + MAX_STEP_HEIGHT - 0.05,
    verticalVelocity: -2,
    grounded: false,
  });
  resolveCollisions3D(p, [LEDGE]);
  if (p.grounded && Math.abs(p.feetY - (GROUND_Y + MAX_STEP_HEIGHT)) < 1e-6) {
    assert(p.position.x >= LEDGE.min.x - 1e-6,
      `standing on air: grounded on the ledge top at x=${p.position.x}, but the ledge starts at x=${LEDGE.min.x}`);
  }
});

console.log('\nCEILING contacts');

test('C1: a ceiling zeroes upward velocity and pushes the head clear', () => {
  const slab = { min: { x: -2, y: 1.0, z: -2 }, max: { x: 2, y: 2.0, z: 2 } };
  const p = makePlayer({ position: { x: 0, y: 0, z: 0 }, feetY: -0.9, verticalVelocity: 6, grounded: false });
  resolveCollisions3D(p, [slab]);
  assert(p.verticalVelocity <= 0, 'ceiling must kill upward velocity');
  assert(p.feetY + EYE_HEIGHT <= slab.min.y + 1e-3, 'head must be pushed below the slab');
});

test('C2: a ceiling must NEVER push the player below the world floor', () => {
  // A low overhang: pushing the head clear of it would put the feet under GROUND_Y.
  const overhang = { min: { x: -2, y: 0.5, z: -2 }, max: { x: 2, y: 3.0, z: 2 } };
  const p = makePlayer({ position: { x: 0, y: 0, z: 0 }, feetY: -0.4, verticalVelocity: 3, grounded: false });
  resolveCollisions3D(p, [overhang]);
  assert(p.feetY >= GROUND_Y - 1e-6,
    `ceiling shoved the player through the floor: feetY=${p.feetY}, world floor=${GROUND_Y}`);
});

console.log('\nSTABILITY');

test('S1: pressing into a concave corner does not oscillate between the two faces', () => {
  // A concave (inside) corner: two walls meeting, player pressed diagonally into both.
  // The failure mode this pins is the "sideways teleport" class (commit 9b7ed11): when the
  // X and Z penetrations are near-equal, a min-penetration resolver can pick a different
  // axis each frame and jitter the player back and forth between the two faces.
  // NOTE: sliding along a single face is CORRECT and is not oscillation — what must not
  // happen is the resolved position flip-flopping between two distinct values.
  const wallX = { min: { x: 2.0, y: GROUND_Y, z: -5 }, max: { x: 6.0, y: 2.0, z: 6.0 } };
  const wallZ = { min: { x: -5, y: GROUND_Y, z: 2.0 }, max: { x: 6.0, y: 2.0, z: 6.0 } };
  const p = makePlayer({ position: { x: 1.55, y: 0, z: 1.55 } });

  const xs = [], zs = [];
  for (let i = 0; i < 8; i++) {
    p.position.x += 0.05;   // keep pressing into the corner
    p.position.z += 0.05;
    resolveCollisions3D(p, [wallX, wallZ]);
    xs.push(+p.position.x.toFixed(4));
    zs.push(+p.position.z.toFixed(4));
  }
  // In a concave corner the player must come to rest: both axes pinned, no flip-flop.
  const settledX = xs.slice(-3).every(v => Math.abs(v - xs[xs.length - 1]) < 1e-6);
  const settledZ = zs.slice(-3).every(v => Math.abs(v - zs[zs.length - 1]) < 1e-6);
  assert(settledX && settledZ,
    `corner oscillates instead of settling:\n       x: ${xs.join(' ')}\n       z: ${zs.join(' ')}`);
});

test('S1b: sliding along a single wall face is smooth and monotonic (not jittery)', () => {
  // The counterpart to S1: motion ALONG a face must be preserved and never reverse.
  const p = makePlayer({ position: { x: 1.6, y: 0, z: 0 } });
  let prevZ = p.position.z;
  for (let i = 0; i < 6; i++) {
    p.position.x += 0.08;   // into the wall
    p.position.z += 0.08;   // along it
    resolveCollisions3D(p, [WALL]);
    assert(p.position.z >= prevZ - 1e-9, `slide reversed direction: ${prevZ} -> ${p.position.z}`);
    assert(p.position.x <= 1.5 + 1e-6, `slide leaked through the wall: x=${p.position.x}`);
    prevZ = p.position.z;
  }
});

test('S2: wedged between two blocks resolves to a finite position (no NaN, no escape)', () => {
  const left = { min: { x: -3, y: GROUND_Y, z: -5 }, max: { x: -0.6, y: 2, z: 5 } };
  const right = { min: { x: 0.6, y: GROUND_Y, z: -5 }, max: { x: 3, y: 2, z: 5 } };
  const p = makePlayer({ position: { x: 0.0, y: 0, z: 0 } });  // gap narrower than the player
  resolveCollisions3D(p, [left, right]);
  assert(Number.isFinite(p.position.x) && Number.isFinite(p.position.z) && Number.isFinite(p.feetY),
    'wedge produced a non-finite position');
});

test('S3: a malformed collider must not poison the player position with NaN', () => {
  const bad = { min: { x: NaN, y: GROUND_Y, z: -1 }, max: { x: NaN, y: 1, z: 1 } };
  const p = makePlayer({ position: { x: 0, y: 0, z: 0 } });
  resolveCollisions3D(p, [bad]);
  assert(Number.isFinite(p.position.x), 'NaN collider poisoned position.x (NaN is sticky — it never recovers)');
});

test('C3: a grounded player who does not fit under an overhang is BLOCKED, not shoved down', () => {
  // COMPOSITION BUG this pins: updateFullPhysics re-snaps a GROUNDED player to the ground height
  // immediately AFTER the resolver runs. So pushing a grounded player DOWN to clear a ceiling is
  // a no-op — the re-snap cancels it four lines later and the player strolls on with their head
  // inside the geometry. The correct response to "your head is in a block and your feet are on
  // the floor" is the same as a wall: you do not fit, so you are blocked horizontally.
  const lintel = { min: { x: -2, y: 0.5, z: -2 }, max: { x: 2, y: 3.0, z: 2 } };
  const p = makePlayer({ position: { x: 0, y: 0, z: 0 }, feetY: GROUND_Y, verticalVelocity: 0, grounded: true });
  const feetBefore = p.feetY;

  resolveCollisions3D(p, [lintel]);

  near(p.feetY, feetBefore, 1e-9, 'a grounded player must never be pushed down — they are on the floor');
  assert(p.feetY >= GROUND_Y - 1e-9, 'must not be pushed below the world floor');
  const ejected = Math.abs(p.position.x) >= 2.0 - 1e-6 || Math.abs(p.position.z) >= 2.0 - 1e-6;
  assert(ejected,
    `must be blocked out of a space it cannot fit in (still inside at x=${p.position.x}, z=${p.position.z})`);
});

console.log('\nTUNNELLING (the strongest argument for a swept resolver — test it, do not assume)');

test('T1: normal movement cannot tunnel a wall at max sprint speed and the dt clamp', () => {
  // The discrete overlap test can only miss a collider if one frame's displacement exceeds the
  // collider's radius-expanded band. Sprint is ~15 u/s and dt is clamped at 0.05s => 0.75u,
  // against a 0.5-thick wall whose expanded band is 1.5u. Assert that headroom really exists.
  const SPRINT = 15, MAX_DT = 0.05;
  const step = SPRINT * MAX_DT;
  const p = makePlayer({ position: { x: 1.0, y: 0, z: 0 } });
  for (let i = 0; i < 12; i++) {
    p.position.x += step;              // integrate exactly as updateFullPhysics does
    resolveCollisions3D(p, [WALL]);
    assert(p.position.x <= 1.5 + 1e-6,
      `normal movement tunnelled the wall at ${SPRINT} u/s (step ${step}u): x=${p.position.x}`);
  }
});

console.log(`\n${ran - failures}/${ran} invariants hold`);
if (failures) console.log(`${failures} FAILED`);

// Emitted after the work, never before it: a declaration printed at startup is a promise, not
// a measurement. Emitted even on failure, because a shorter list is exactly the signal.
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + _covered.join(',') + ']');

process.exit(failures === 0 ? 0 : 1);
