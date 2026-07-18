/**
 * physics-collision.test.js — headless regression tests for the collision resolver.
 *
 * Run: node tests/physics-collision.test.js   (also invoked by validate.js tier 1)
 *
 * WHY THIS FILE EXISTS: resolveCollisions3D took six consecutive fix commits to stabilise
 * and shipped every one of them with no regression net, which is why the "teleport up" bug
 * survived. It is a pure function over a plain state object — no THREE, no DOM, no browser —
 * so there was never a reason it couldn't be tested. These tests pin the invariants that the
 * six fixes were each reaching for, so the next change to this resolver cannot silently undo
 * one of them.
 *
 * Every test here FAILED against the pre-fix resolver. A test that has never failed is not
 * a test.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

// --- Load physics.js with a minimal THREE stub -------------------------------------
// physics.js only touches THREE inside getGroundHeight/hasBlockingBetween/computeMoveDirXZ,
// none of which the collision resolver needs, so a stub is enough to load the file.
const sandbox = {
  window: {},
  document: { getElementById: () => null, createElement: () => ({ style: {} }), body: { appendChild() {} } },
  performance: { now: () => 0 },
  THREE: {
    // Vector3 gains the methods computeMoveDirXZ / the full tick use, so the one landing test
    // below can drive updateFullPhysics. The resolver/dash tests only read .x/.y/.z — additive.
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
    // Functional downward raycaster over box tops (solids carry their AABB in __box). Only
    // getGroundHeight uses it, and only the full-tick landing test passes it any solids.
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

const {
  resolveCollisions3D, updateFullPhysics, moveWithCollisions, movePlayerWithCollisions,
  clampToArenaBounds, MAX_STEP_HEIGHT, EYE_HEIGHT, GROUND_Y,
} = sandbox.window;
const V3 = sandbox.THREE.Vector3;

// --- Tiny test harness --------------------------------------------------------------
let failures = 0;
let ran = 0;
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
  try {
    fn();
    console.log(`  ok   ${name}`);
    _covered.push(slug(name));
  } catch (e) {
    failures++;
    console.log(`  FAIL ${name}\n       ${e.message}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function near(a, b, tol, msg) {
  if (Math.abs(a - b) > tol) throw new Error(`${msg} (expected ~${b}, got ${a})`);
}

// A player standing at the origin, 0.5 radius, feet on the ground plane.
//
// `isPlayerBody` is not decoration and it is not here to satisfy the guard. This factory is the
// suite's MODEL OF A PLAYER, and a real one declares the marker in its constructor (player.js:69)
// — every body that reaches movePlayerWithCollisions in production carries it. Without it, this
// fixture modelled a body with a position and no player contract... which is EXACTLY the shape of
// the practice target that NaN'd in the Training Range. The fixture was the bug, and it was green.
function makePlayer(over) {
  return Object.assign({
    isPlayerBody: true,
    position: { x: 0, y: 0, z: 0 },
    feetY: -1,
    verticalVelocity: 0,
    grounded: true,
    radius: 0.5,
  }, over);
}
// Axis-aligned crate. Defaults to 0.8m tall (top at -0.2 above GROUND_Y = -1).
function crate(minX = 0, maxX = 2, topY = -0.2) {
  return { min: { x: minX, y: -1, z: -1 }, max: { x: maxX, y: topY, z: 1 } };
}

console.log('\nphysics: collision resolver');

// ===================================================================================
// THE OPERATOR'S #1 BUG. Walking into a crate and jumping must NOT teleport you onto it.
//
// Pre-fix: the surface-snap bias checked neither `grounded` nor `verticalVelocity`, so a
// rising player whose feet passed within MAX_STEP_HEIGHT of the crate top got snapped to
// the top (a +0.289 pop in one frame), had their jump velocity zeroed mid-arc, and was
// left hovering outside the crate face because the bias `continue`d past the lateral
// push-out entirely.
// ===================================================================================
test('rising into a crate face is BLOCKED laterally, not snapped onto the roof', () => {
  const p = makePlayer({
    position: { x: -0.425, y: 0, z: 0 },  // inside the radius-expanded band, outside the crate
    feetY: -0.489,                        // 0.289 below the crate top => within MAX_STEP_HEIGHT
    verticalVelocity: 7.5,                // RISING (mid-jump)
    grounded: false,
  });
  const feetBefore = p.feetY;

  resolveCollisions3D(p, [crate()]);

  assert(p.feetY === feetBefore, `feet must not move vertically while rising (was ${feetBefore}, now ${p.feetY})`);
  assert(p.verticalVelocity === 7.5, `jump must survive: velocity zeroed mid-arc (${p.verticalVelocity})`);
  assert(p.grounded === false, 'must not be grounded in mid-air against a wall');
  near(p.position.x, -0.5, 1e-3, 'must be pushed out laterally to the crate face');
});

test('the pop is impossible: feet never rise while verticalVelocity > 0', () => {
  // Sweep the whole band where the bias used to fire and assert it never lifts a riser.
  for (let d = 0.01; d <= MAX_STEP_HEIGHT; d += 0.01) {
    const p = makePlayer({
      position: { x: -0.4, y: 0, z: 0 },
      feetY: -0.2 - d,
      verticalVelocity: 5,
      grounded: false,
    });
    const before = p.feetY;
    resolveCollisions3D(p, [crate()]);
    assert(p.feetY <= before + 1e-9, `feet rose by ${p.feetY - before} at penUp=${d.toFixed(2)} while rising`);
  }
});

// ===================================================================================
// The two cases the snap bias legitimately exists for MUST still work. If either of these
// breaks, the fix has regressed cf5e956 (edge-of-block stutter) or normal step-up.
// ===================================================================================
test('REGRESSION: a grounded player at a low step is not blocked by the resolver', () => {
  // NOTE ON MECHANISM: grounded step-up is NOT done by the snap bias. When grounded, the
  // resolver's ySkipTol is MAX_STEP_HEIGHT, so a block whose top is within step height is
  // skipped outright and the lift is performed by ground detection (getGroundHeight) in
  // updateFullPhysics. The resolver's only job here is to NOT push the player away from the
  // step. That is what this pins — and it is why gating the bias on "not rising" cannot
  // break walking up a ledge: the bias was never what made walking up a ledge work.
  const p = makePlayer({
    position: { x: -0.4, y: 0, z: 0 },
    feetY: -0.45,            // 0.25 below the ledge top => a legal step
    verticalVelocity: 0,     // grounded players are always exactly 0 here
    grounded: true,
  });
  const xBefore = p.position.x;
  resolveCollisions3D(p, [crate(0, 2, -0.2)]);
  near(p.position.x, xBefore, 1e-9, 'a grounded player must not be shoved away from a legal step');
  near(p.feetY, -0.45, 1e-9, 'the resolver must leave the step-up to ground detection');
});

test('REGRESSION: a FALLING player lands cleanly on a block edge (cf5e956 stutter, via the tick)', () => {
  // cf5e956 fixed edge-of-block stutter with THREE parts; part 3 was a resolver surface-snap that
  // lifted an airborne player onto a nearby block top. Task 095 SUPERSEDED that part by giving
  // getGroundHeight the same full-radius footprint as the resolver, so ground detection now holds
  // a player standing on a block edge on its own. Task 115 then had to REMOVE the airborne snap
  // outright — it was the operator's teleport-up (an airborne player pressed against a wall was
  // yanked onto its roof, and the resolver cannot tell "on the edge" from "beside the face").
  //
  // So the stutter fix's real guarantee — you can stand/land on a block edge without vibrating —
  // now lives in the getGroundHeight<->resolver SEAM, which only the FULL TICK exercises. Driving
  // the bare resolver asserted an airborne-embedded-in-block state the tick never produces (ground
  // detection lands the player at step 5, before the resolver at step 7). This drives the tick:
  // a player falls onto a block EDGE (center 0.4 outside the face, only the capsule margin over the
  // block) and must settle on the top, grounded, without oscillating.
  const b = { min: { x: 0, y: -1, z: -1 }, max: { x: 2, y: -0.2, z: 1 } };   // top at -0.2
  const arena = { colliders: [b], solids: [{ __box: b }] };
  const p = makePlayer({
    position: new V3(-0.4, 0.5 + EYE_HEIGHT, 0),   // x=-0.4: 0.4 left of the face, inside radius
    feetY: 0.5, verticalVelocity: 0, grounded: false,
  });
  const settled = [];
  for (let i = 0; i < 40; i++) { updateFullPhysics(p, { moveX: 0, moveZ: 0 }, arena, 1 / 60); settled.push(p.feetY); }
  near(p.feetY, -0.2, 1e-3, 'must come to rest on the block edge top');
  assert(p.grounded === true, 'must land grounded');
  near(p.verticalVelocity, 0, 1e-6, 'a settled landing has zero vertical velocity');
  // No oscillation: once landed, feetY holds flat (the stutter that cf5e956 existed to kill).
  const tail = settled.slice(-8);
  const spread = Math.max(...tail) - Math.min(...tail);
  assert(spread < 1e-6, `edge stutter: feetY oscillated by ${spread} after landing`);
});

test('REGRESSION: a ceiling still pushes a rising player down', () => {
  // Overhead slab: player rising into its underside must be pushed down, not through.
  const slab = { min: { x: -2, y: 1.0, z: -2 }, max: { x: 2, y: 2.0, z: 2 } };
  const p = makePlayer({
    position: { x: 0, y: 0, z: 0 },
    feetY: -0.9,             // head at 1.1, just inside the slab
    verticalVelocity: 6,
    grounded: false,
  });
  resolveCollisions3D(p, [slab]);
  assert(p.verticalVelocity <= 0, 'ceiling must kill upward velocity');
  assert(p.feetY + EYE_HEIGHT <= 1.0 + 1e-3, 'head must be pushed below the slab');
});

// ===================================================================================
// The SAME bug was copy-pasted into the OBB path (Drone Pilot command-centre walls).
// One shared decision function now serves both, so this pins that they agree.
// ===================================================================================
test('OBB walls obey the same rising gate (the copy-pasted bug is gone)', () => {
  // Axis-aligned OBB (yaw = 0) so we can reason about it like the AABB case.
  const obb = {
    isOBB: true, centerX: 1, centerZ: 0, halfW: 1, halfD: 1,
    cos: 1, sin: 0,
    min: { x: 0, y: -1, z: -1 }, max: { x: 2, y: -0.2, z: 1 },
  };
  const p = makePlayer({
    position: { x: -0.425, y: 0, z: 0 },
    feetY: -0.489,
    verticalVelocity: 7.5,   // RISING
    grounded: false,
  });
  const feetBefore = p.feetY;
  resolveCollisions3D(p, [obb]);
  assert(p.feetY === feetBefore, 'OBB path must not snap a rising player onto the wall top');
  assert(p.grounded === false, 'OBB path must not ground a rising player');
});

// ===================================================================================
// P0: the Slicer's dash (50 u/s) wrote position directly, so at the dt clamp it stepped
// 2.5 units in one frame — clean through a wall whose radius-expanded band is ~1.5 units.
// ===================================================================================
console.log('\nphysics: displacement (dash / knockback / pull)');

test('dash does NOT tunnel through a wall at the dt clamp (2.5-unit step)', () => {
  // Wall 0.5 thick, spanning z, sitting at x in [2.0, 2.5].
  const wall = { min: { x: 2.0, y: -1, z: -5 }, max: { x: 2.5, y: 2.5, z: 5 } };
  const arena = { colliders: [wall], group: { userData: {} } };
  const p = makePlayer({ position: { x: 0, y: 0, z: 0 }, feetY: -1, grounded: true });

  movePlayerWithCollisions(p, 2.5, 0, arena);   // dash 50 u/s * 0.05s dt clamp

  assert(p.position.x < 2.0, `dash tunnelled through the wall (ended at x=${p.position.x}, wall starts at 2.0)`);
});

test('dash is stopped by a wall at EVERY framerate (sweep dt 1/144 -> 0.05)', () => {
  const wall = { min: { x: 2.0, y: -1, z: -5 }, max: { x: 2.5, y: 2.5, z: 5 } };
  const arena = { colliders: [wall], group: { userData: {} } };
  for (const dt of [1 / 144, 1 / 60, 1 / 30, 0.05]) {
    const p = makePlayer({ position: { x: 0, y: 0, z: 0 }, feetY: -1, grounded: true });
    // Dash the full duration in one step at this dt, repeatedly, to push hard at the wall.
    for (let i = 0; i < 10; i++) movePlayerWithCollisions(p, 50 * dt, 0, arena);
    assert(p.position.x < 2.0, `tunnelled at dt=${dt.toFixed(4)} (x=${p.position.x})`);
  }
});

test('dash still moves freely when nothing is in the way', () => {
  const arena = { colliders: [], group: { userData: {} } };
  const p = makePlayer({ position: { x: 0, y: 0, z: 0 }, feetY: -1, grounded: true });
  movePlayerWithCollisions(p, 2.5, 0, arena);
  near(p.position.x, 2.5, 1e-6, 'unobstructed dash must cover the full distance');
});

// ===================================================================================
// THE Y-CONTRACT (task 068). moveWithCollisions used to end with
//     state.position.y = state.feetY + EYE_HEIGHT;
// — a PLAYER view convention (origin rides at the eye) welded into a GENERIC mover. Every
// ability author who reached for the nearest-looking helper got that rule applied to whatever
// they passed in. worker-2 found it while wiring the Brawler's grapple: getAllHitCandidates
// hands back DeployableEntity (the Drone Pilot's Command Center, the drone) alongside players,
// so a naive grapple pull would have LEVITATED A BUILDING TO HEAD HEIGHT and swatted the drone
// out of the air — a brand-new bug, shipped inside the fix for the tunnelling one.
//
// The guarantee is now structural, not documentary: moveWithCollisions contains no code path
// that writes position.y, so it cannot levitate anything. These tests hold that line.
// ===================================================================================
console.log('\nphysics: the y-contract (generic mover vs player mover)');

// A hovering drone: NOT a player. Its origin is wherever it flies; there is no eye, and
// nothing in the engine knows how its position.y relates to its feet.
function makeDeployable(over) {
  return Object.assign({
    position: { x: 0, y: 5, z: 0 },   // 5m up, mid-flight
    feetY: -1,
    verticalVelocity: 0,
    grounded: true,
    radius: 0.5,
  }, over);
}

test('moveWithCollisions does NOT touch position.y (a deployable is not a player)', () => {
  const arena = { colliders: [], group: { userData: {} } };
  const d = makeDeployable({ position: { x: 0, y: 5, z: 0 } });

  moveWithCollisions(d, 2.0, 0, arena);

  near(d.position.x, 2.0, 1e-6, 'the generic mover must still MOVE it');
  near(d.position.y, 5, 1e-9,
    'moveWithCollisions wrote position.y — the eye-height rule is back in the generic mover');
});

test('LEVITATION: grapple-pulling a Command Center does not lift it to head height', () => {
  // The exact scenario worker-2 hit. A CC sits on the deck; something drags it 3m sideways.
  const arena = { colliders: [], group: { userData: {} } };
  const cc = makeDeployable({ position: { x: 0, y: -1, z: 0 }, feetY: -1 });

  moveWithCollisions(cc, 3.0, 0, arena);

  assert(cc.position.y < -1 + 1e-6,
    `the Command Center rose to y=${cc.position.y} — it is floating at eye height`);
});

test('movePlayerWithCollisions DOES restore the player eye invariant', () => {
  const arena = { colliders: [], group: { userData: {} } };
  const p = makePlayer({ position: { x: 0, y: 0, z: 0 }, feetY: -1 });

  movePlayerWithCollisions(p, 2.0, 0, arena);

  near(p.position.y, p.feetY + EYE_HEIGHT, 1e-9,
    'the player mover must put the origin back at eye height above the feet');
});

test('the player mover still collides — it is the generic one plus a y-rule, not a shortcut', () => {
  const wall = { min: { x: 2.0, y: -1, z: -5 }, max: { x: 2.5, y: 2.5, z: 5 } };
  const arena = { colliders: [wall], group: { userData: {} } };
  const p = makePlayer({ position: { x: 0, y: 0, z: 0 }, feetY: -1 });

  movePlayerWithCollisions(p, 2.5, 0, arena);

  assert(p.position.x < 2.0, 'the player mover skipped collision resolution');
  near(p.position.y, p.feetY + EYE_HEIGHT, 1e-9, 'and it still owes the eye invariant');
});

// ===================================================================================
// P0: sprint-jump off a tall block clears the perimeter wall. Containment is the backstop.
// ===================================================================================
console.log('\nphysics: arena containment');

test('a player outside the arena is pulled back inside', () => {
  const arena = { colliders: [], group: { userData: { arenaHalfW: 30, arenaHalfL: 45 } } };
  const p = makePlayer({ position: { x: 34, y: 0, z: -51 }, feetY: -1 });
  clampToArenaBounds(p, arena);
  assert(Math.abs(p.position.x) <= 30, `x not contained: ${p.position.x}`);
  assert(Math.abs(p.position.z) <= 45, `z not contained: ${p.position.z}`);
});

test('containment does NOT bind during normal play (it is not an invisible wall)', () => {
  // A player well inside the arena must be untouched — the clamp sits outside the walls.
  const arena = { colliders: [], group: { userData: { arenaHalfW: 30, arenaHalfL: 45 } } };
  const p = makePlayer({ position: { x: 12.34, y: 0, z: -7.65 }, feetY: -1 });
  clampToArenaBounds(p, arena);
  near(p.position.x, 12.34, 1e-9, 'clamp must not move a player who is inside');
  near(p.position.z, -7.65, 1e-9, 'clamp must not move a player who is inside');
});

test('an arena that declares no bounds is left alone (no guessed arena size)', () => {
  const arena = { colliders: [], group: { userData: {} } };
  const p = makePlayer({ position: { x: 999, y: 0, z: 999 }, feetY: -1 });
  clampToArenaBounds(p, arena);
  near(p.position.x, 999, 1e-9, 'must not invent bounds for an arena that declares none');
});

// --- Report --------------------------------------------------------------------------
console.log(`\n${ran - failures}/${ran} passed`);
if (failures) console.log(`${failures} FAILED`);

// Emitted after the work, never before it: a declaration printed at startup is a promise, not
// a measurement. Emitted even on failure, because a shorter list is exactly the signal.
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + _covered.join(',') + ']');

process.exit(failures === 0 ? 0 : 1);
