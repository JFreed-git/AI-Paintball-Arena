/**
 * physics-teleport-step.test.js — the operator's #1 documented bug (task 115):
 *
 *   "Jumping up onto something while walking into it causes a 'teleport up'."
 *
 * Run: node tests/physics-teleport-step.test.js
 *
 * MECHANISM (asserted here, not a screenshot): the collision resolver's block-top "step
 * assist" (`applyVerticalPush('up')` -> `feetY = box.max.y`) is the ONLY thing in the engine
 * that moves a player's feet UPWARD onto a surface. Ground detection deliberately refuses to
 * (getGroundHeight, airborne branch: `hitY <= feetY`). So when an AIRBORNE player is pressed
 * against the side of a block whose top is within MAX_STEP_HEIGHT of their feet, that up-snap
 * yanks them onto the roof — the teleport.
 *
 * Task 052 gated the snap on `!rising` (verticalVelocity <= 0). That only covers the ASCENT.
 * Past the jump apex the player is FALLING (v < 0), `!rising` is true, and the snap fires
 * again — the teleport just moved to the top of the arc. The correct gate is STRUCTURAL:
 * the step assist belongs to a GROUNDED player only. An airborne player is stopped laterally
 * by the wall and lands via ground detection.
 *
 * RED-FIRST: CASE A asserts the resolver does NOT lift an airborne player. It goes RED against
 * the pre-115 resolver (feetY snaps to the block top) and GREEN after the grounded-gate.
 * CASES B/C are PRESERVE tests: the legitimate grounded step-up must still snap. CASE D is the
 * operator's literal end-to-end scenario driven through updateFullPhysics with real ground
 * detection.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// --- minimal THREE with a WORKING downward raycaster over axis-aligned box tops ------------
function makeVec(x = 0, y = 0, z = 0) { return new Vec(x, y, z); }
class Vec {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  clone() { return new Vec(this.x, this.y, this.z); }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
  normalize() { const l = Math.sqrt(this.lengthSq()); if (l > 1e-9) { this.x /= l; this.y /= l; this.z /= l; } return this; }
}
// A "solid" for ground detection is a plain object carrying its AABB in __box.
class Raycaster {
  set(origin, dir) { this.origin = origin; this.dir = dir; }
  intersectObjects(objs) {
    // Only downward rays are used by getGroundHeight; return the box top if (x,z) is inside.
    const out = [];
    for (const o of objs) {
      const b = o.__box;
      if (!b) continue;
      if (this.origin.x >= b.min.x && this.origin.x <= b.max.x &&
          this.origin.z >= b.min.z && this.origin.z <= b.max.z) {
        out.push({ point: { y: b.max.y } });
      }
    }
    return out;
  }
}

const sandbox = {
  window: {},
  document: { getElementById: () => null, createElement: () => ({ style: {} }), body: { appendChild() {} } },
  performance: { now: () => 0 },
  THREE: { Vector3: Vec, Raycaster },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'physics.js'), 'utf8'), sandbox);
const W = sandbox.window;
const { resolveCollisions3D, updateFullPhysics, getGroundHeight,
        GROUND_Y, EYE_HEIGHT, MAX_STEP_HEIGHT, JUMP_VELOCITY, GRAVITY } = W;

let failures = 0, ran = 0;
const failed = [];
// task 118: this net is wired into validate.js TIER1_NET_SUITES, so — like every sibling physics net —
// it must EMIT one COVERAGE line FROM THE RUN (never typed) or the coverage aggregator flags it as an
// unaudited hole. Collect the names that actually ran green, mirror physics-edge-standing.test.js's slug.
const _covered = [];
function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
function test(name, fn) {
  ran++;
  try { fn(); console.log(`  ok   ${name}`); _covered.push(slug(name)); }
  catch (e) { failures++; failed.push(name); console.log(`  FAIL ${name}\n       ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function near(a, b, tol, msg) { if (Math.abs(a - b) > tol) throw new Error(`${msg} (expected ~${b}, got ${a})`); }

// A wall/block whose collider top is `top`, occupying x in [2,3], z in [-5,5], from GROUND_Y up.
// Used for the teleport cases: the player is beside it or bounces off its face.
function block(top) { return { min: { x: 2.0, y: GROUND_Y, z: -5 }, max: { x: 3.0, y: top, z: 5 } }; }
// A wide plateau (x in [2,50]) so a player who mounts it STAYS on top instead of walking off
// the far edge. Used for the PRESERVE cases (legit step-up / jump-on).
function plateau(top) { return { min: { x: 2.0, y: GROUND_Y, z: -5 }, max: { x: 50.0, y: top, z: 5 } }; }
const RADIUS = 0.5;
// x just inside the radius-expanded band beside the block's near face (center OUTSIDE the
// footprint [2,3]; only the capsule margin overlaps). A player here is walking INTO the wall,
// not standing over its top — lifting them onto the roof is unambiguously wrong.
const X_BESIDE = 2.0 - 0.4; // 1.6: inside expanded band [1.5,3.5], outside footprint

function makeState(over) {
  return Object.assign({
    position: makeVec(X_BESIDE, 0, 0),
    feetY: GROUND_Y, verticalVelocity: 0, grounded: true, radius: RADIUS,
  }, over);
}

console.log('physics-teleport-step.test.js — task 115: no vertical teleport when jumping into a step\n');

// ── CASE A — THE BUG. Airborne + FALLING, pressed against a tall wall, feet within step height
//    of the top. The resolver must NOT lift the player. (RED before the grounded-gate.)
test('A1 falling airborne player pressed against wall side is NOT snapped up onto the top', () => {
  const top = GROUND_Y + 1.9;               // taller than the jump apex; player never cleared it
  const s = makeState({ feetY: top - 0.15,  // 0.15 below the top => penUp within MAX_STEP_HEIGHT
                        verticalVelocity: -0.167, grounded: false });
  const feetBefore = s.feetY;
  resolveCollisions3D(s, [block(top)]);
  assert(s.feetY < top - 1e-6,
    `TELEPORT: airborne feet snapped up onto the block top (feetY ${s.feetY} == top ${top})`);
  near(s.feetY, feetBefore, 1e-6, 'airborne feetY should be untouched by the resolver');
  assert(s.position.x <= 2.0 - RADIUS + 1e-3,
    `player should be pushed laterally out of the wall (x=${s.position.x})`);
  assert(s.grounded === false, 'a wall contact must not ground an airborne player');
});

// The exact apex frame (verticalVelocity == 0, still airborne) — the `!rising` gate treats 0 as
// not-rising, so 052 lets the snap fire here too. Grounded-gate closes it.
test('A2 apex-frame airborne player (v==0) pressed against wall side is NOT snapped up', () => {
  const top = GROUND_Y + 1.9;
  const s = makeState({ feetY: top - 0.15, verticalVelocity: 0, grounded: false });
  resolveCollisions3D(s, [block(top)]);
  assert(s.feetY < top - 1e-6,
    `TELEPORT at apex: feet snapped up (feetY ${s.feetY} == top ${top})`);
});

// ── CASE B/C — PRESERVE. The legitimate step assist must still work.
// NOTE: the resolver's 'up' snap is UNREACHABLE for a grounded player — line 333 skips any
// block whose top is within MAX_STEP_HEIGHT of the feet, which is exactly the band 'up' needs.
// The real grounded step-up is done by ground detection in updateFullPhysics. So this preserve
// test drives the FULL TICK, not the bare resolver, and must stay GREEN before AND after the fix.
test('B grounded player walking into a MAX_STEP_HEIGHT ledge ends up standing on top of it', () => {
  const dt = 1 / 60;
  const top = GROUND_Y + MAX_STEP_HEIGHT;   // a step-height ledge the player should walk up
  const b = plateau(top);
  const arena = { colliders: [b], solids: [{ __box: b }] };
  const p = makeState({ position: makeVec(0, GROUND_Y + EYE_HEIGHT, 0), walkSpeed: 6,
                        feetY: GROUND_Y, grounded: true });
  for (let f = 0; f < 60; f++) {
    updateFullPhysics(p, { worldMoveDir: makeVec(1, 0, 0), jump: false, jumpHeld: false }, arena, dt);
  }
  near(p.feetY, top, 1e-3, 'grounded step-up must leave the player standing on the ledge top');
  assert(p.position.x >= 2.0, `player should have walked onto the ledge footprint (x=${p.position.x.toFixed(3)})`);
});

test('C grounded player is NOT lifted onto a ledge taller than MAX_STEP_HEIGHT', () => {
  const top = GROUND_Y + 1.0;               // 1.0 >> 0.3: a wall, not a step
  const s = makeState({ feetY: GROUND_Y, verticalVelocity: 0, grounded: true });
  resolveCollisions3D(s, [block(top)]);
  near(s.feetY, GROUND_Y, 1e-6, 'a tall wall must not lift a grounded player');
  assert(s.position.x <= 2.0 - RADIUS + 1e-3, 'grounded player pushed laterally out of the wall');
});

// ── CASE D — the operator's literal scenario, end-to-end through updateFullPhysics with REAL
//    ground detection. Walk +X into a wall taller than the jump while holding jump; assert the
//    feet never exceed the ballistic apex (no teleport onto the roof) and the wall stops them.
test('D end-to-end: walking into a too-tall wall while jumping never teleports onto the roof', () => {
  const dt = 1 / 60;
  const top = GROUND_Y + 1.9;
  const b = block(top);
  const arena = { colliders: [b], solids: [{ __box: b }] };  // block IS a ground surface too
  const apexRise = (JUMP_VELOCITY * JUMP_VELOCITY) / (2 * -GRAVITY); // ~1.806
  const apexFeet = GROUND_Y + apexRise;
  const p = makeState({ position: makeVec(0, GROUND_Y + EYE_HEIGHT, 0), walkSpeed: 6 });
  let maxFeet = -Infinity, jumpFrame = 3, teleported = false, prevFeet = p.feetY;
  for (let f = 0; f < 90; f++) {
    const jump = (f === jumpFrame);
    updateFullPhysics(p, { worldMoveDir: makeVec(1, 0, 0), jump, jumpHeld: jump }, arena, dt);
    // A teleport is a single-frame upward jump in feetY far beyond what velocity allows.
    if (p.feetY - prevFeet > Math.max(0, p.verticalVelocity) * dt + 0.05) teleported = true;
    prevFeet = p.feetY;
    maxFeet = Math.max(maxFeet, p.feetY);
  }
  assert(!teleported, 'feetY made a discontinuous upward jump — the resolver lifted the player');
  assert(maxFeet <= apexFeet + 0.05,
    `player rose to ${maxFeet.toFixed(3)} — ABOVE the ballistic apex ${apexFeet.toFixed(3)}: mounted a wall it cannot jump`);
  assert(p.position.x <= 2.0 - RADIUS + 1e-2,
    `player passed the wall face (x=${p.position.x.toFixed(3)}) instead of being stopped`);
  // And it must end grounded back on the floor, not perched on the wall.
  near(p.feetY, GROUND_Y, 1e-3, 'player should settle back on the ground floor');
});

// ── CASE F — PRESERVE. Mounting something you CAN jump onto must still work. Jump next to a
//    crate whose top is BELOW the apex, holding into it; the player should clear the side and
//    land ON TOP via ground detection (not be blocked from mounting it by the fix).
test('F jumping onto a mountable crate (top below apex) still lands on top of it', () => {
  const dt = 1 / 60;
  const top = GROUND_Y + 1.0;               // 1.0 above ground; apex ~1.806 clears it
  const b = plateau(top);
  const arena = { colliders: [b], solids: [{ __box: b }] };
  const p = makeState({ position: makeVec(0, GROUND_Y + EYE_HEIGHT, 0), walkSpeed: 6,
                        feetY: GROUND_Y, grounded: true });
  for (let f = 0; f < 120; f++) {
    const jump = (f === 3);
    updateFullPhysics(p, { worldMoveDir: makeVec(1, 0, 0), jump, jumpHeld: jump }, arena, dt);
  }
  near(p.feetY, top, 1e-3, 'player should end standing on the crate top');
  assert(p.position.x >= 2.0, `player should be over the crate footprint (x=${p.position.x.toFixed(3)})`);
  assert(p.grounded === true, 'player should be grounded on the crate');
});

// ── Sanity: ground detection alone never lifts an airborne player (the property the fix leans
//    on). If this ever fails, the whole approach is wrong.
test('E getGroundHeight (airborne) never reports a surface above the feet', () => {
  const top = GROUND_Y + 1.9;
  const b = block(top);
  const g = getGroundHeight({ x: X_BESIDE, y: 0, z: 0 }, [{ __box: b }], top - 0.15, false, RADIUS);
  assert(g <= top - 0.15 + 1e-9, `airborne ground probe lifted the feet (returned ${g})`);
});

console.log(`\n${ran - failures}/${ran} passed`);
if (failures) console.log('FAILED: ' + failed.join(', '));
// Emitted UNCONDITIONALLY before exit (even on a red) so a failing run still declares what it exercised.
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + _covered.join(',') + ']');
process.exit(failures === 0 ? 0 : 1);
