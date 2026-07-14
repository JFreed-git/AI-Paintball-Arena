/**
 * physics-walking.test.js — the main movement path must not tunnel. (task 072)
 *
 * Run: node tests/physics-walking.test.js   (invoked by validate.js tier 1)
 *
 * WHY THIS FILE EXISTS: physics.js shipped a substepped, tunnel-proof mover
 * (moveWithCollisions) and then did not call it from its own main loop. updateFullPhysics
 * open-coded the unsafe version — `position.x += dir.x * speed * dt`, ONE SHOT — twelve
 * lines above the safe one. Four ability call sites were audited and fixed. The one that
 * runs for every player, every frame, was not.
 *
 * The result was a live, shipped wall-clip: the Slicer (sprint 15.5) sprints straight
 * through the Training Range's 0.5m lane divider. Not a 60fps bug — a HITCH bug. MAX_DT is
 * a clamp, not a promise of smoothness, so any GC pause or texture load >= ~48ms produces
 * the fatal step.
 *
 * The whole roster sat on the cliff edge (band = PLAYER_RADIUS + half-thickness = 0.75):
 *
 *     hero        sprint  step/tick   result
 *     dronePilot  14      0.700       blocked
 *     brawler     15      0.750       blocked  <- exactly on the boundary
 *     marksman    15      0.750       blocked  <- exactly on the boundary
 *     mage        15      0.750       blocked  <- exactly on the boundary
 *     slicer      15.5    0.775       THROUGH THE WALL
 *
 * Three numbers in three files — heroes/_global.json (sprintSpeed 15), modeFFA.js (MAX_DT
 * 0.05) and each arena's wall thickness — agreeing by 0.025 units, with nothing anywhere
 * that knew they were coupled.
 *
 * THESE TESTS DELIBERATELY DO NOT PIN THOSE NUMBERS. Pinning them re-arms the trap for the
 * next thin wall or the next hero rebalance. They pin the INVARIANT: a player cannot end a
 * tick on the far side of a collider, at ANY speed and ANY dt. If a future edit can make
 * these pass by lowering a constant, the fix was a tuning and not a fix.
 *
 * THEY DRIVE updateFullPhysics(), NOT THE HELPER. That is the entire point. A test that
 * called movePlayerWithCollisions directly would pass on the BROKEN code, because the
 * helper was always correct — it was never CALLED. Testing the helper instead of the path
 * is how this bug hid behind a green suite in the first place.
 *
 * Every test in the first section FAILED against the pre-072 walking path.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

// A Vector3 real enough for updateFullPhysics: it clones, normalizes and measures.
class V3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  clone() { return new V3(this.x, this.y, this.z); }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
  length() { return Math.sqrt(this.lengthSq()); }
  normalize() { const l = this.length() || 1; this.x /= l; this.y /= l; this.z /= l; return this; }
  addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
}

// The ground surface under (x, z). Swapped per-test; flat by default.
let GROUND_SURFACE = () => -1;   // GROUND_Y

const sandbox = {
  window: {},
  document: { getElementById: () => null, createElement: () => ({ style: {} }), body: { appendChild() {} } },
  performance: { now: () => 0 },
  // getGroundHeight reads exactly one field off a hit — hits[i].point.y — so an analytic
  // surface function is not a "stub" in the weak sense: it is an EXACT model of what a real
  // downward raycast against the ground mesh would report. That makes RAMPS testable in pure
  // Node, which I wrongly claimed they were not.
  //
  // GROUND_SURFACE is swapped per-test. Default: a flat floor at GROUND_Y.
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

const { updateFullPhysics, moveWithCollisions, movePlayerWithCollisions,
        PLAYER_RADIUS, EYE_HEIGHT, GROUND_Y, MAX_STEP_HEIGHT } = sandbox.window;

// --- harness ----------------------------------------------------------------------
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
  try { fn(); console.log(`  ok   ${name}`); _covered.push(slug(name)); }
  catch (e) { failures++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

// --- the real world ---------------------------------------------------------------
// modeFFA.js:26. Training has no tick loop of its own — it delegates to modeFFA's — so
// this is the worst-case frame in BOTH modes.
const MAX_DT = 0.05;

// arenaTraining.js:60-61 — the shooting-lane dividers, 0.5m thick and the thinnest
// collider the game currently ships.
function laneDivider(centerX, thickness = 0.5) {
  return {
    min: { x: centerX - thickness / 2, y: GROUND_Y, z: -48 },
    max: { x: centerX + thickness / 2, y: GROUND_Y + 1.5, z: -10 },
  };
}

// heroes.js:304 — player.sprintSpeed = baseline + heroDelta, with heroes/_global.json
// setting the baseline to 15. These are the speeds the game actually runs at.
const ROSTER = [
  { hero: 'dronePilot', sprint: 14 },
  { hero: 'brawler', sprint: 15 },
  { hero: 'marksman', sprint: 15 },
  { hero: 'mage', sprint: 15 },
  { hero: 'slicer', sprint: 15.5 },
];

// Drive the engine's real entry point, exactly as a game mode's tick does.
function sprintAtWall(sprintSpeed, dt, wall, startX) {
  const p = {
    position: new V3(startX, GROUND_Y + EYE_HEIGHT, -29),
    feetY: GROUND_Y,
    verticalVelocity: 0,
    grounded: true,
    radius: PLAYER_RADIUS,
    walkSpeed: 4.5,
    sprintSpeed: sprintSpeed,
  };
  const input = { worldMoveDir: new V3(-1, 0, 0), sprint: true, moveX: 0, moveZ: 0 };
  const arena = { colliders: [wall], solids: [], group: { userData: { arenaHalfW: 40, arenaHalfL: 50 } } };
  for (let i = 0; i < Math.ceil(2 / dt); i++) updateFullPhysics(p, input, arena, dt);
  return p;
}

console.log('\nphysics: the walking path must not tunnel (task 072)');

test('THE BUG: the Slicer cannot sprint through the Training Range lane divider', () => {
  const wall = laneDivider(-13);
  const p = sprintAtWall(15.5, MAX_DT, wall, -10);
  assert(p.position.x > wall.max.x,
    `the Slicer ended at x=${p.position.x.toFixed(2)}, past the near face at ${wall.max.x} — it went THROUGH the wall`);
});

test('THE WHOLE ROSTER is blocked — not just the one hero that was over the line', () => {
  // The other four sat at exactly 0.750 against a 0.750 band. A +0.1 sprint rebalance walks
  // every one of them through. Pin the invariant, not today's 0.025 of margin.
  const wall = laneDivider(-13);
  for (const { hero, sprint } of ROSTER) {
    const p = sprintAtWall(sprint, MAX_DT, wall, -10);
    assert(p.position.x > wall.max.x,
      `${hero} (sprint ${sprint}) tunnelled: ended at x=${p.position.x.toFixed(2)}, wall face at ${wall.max.x}`);
  }
});

test('NO SPEED tunnels — swept far past anything the game would ship', () => {
  const wall = laneDivider(0);
  for (const speed of [15.5, 20, 30, 50, 100, 250]) {
    const p = sprintAtWall(speed, MAX_DT, wall, 3);
    assert(p.position.x > wall.max.x,
      `sprint ${speed} tunnelled the divider (ended x=${p.position.x.toFixed(2)})`);
  }
});

test('NO FRAME LENGTH tunnels — including hitches far beyond the clamp', () => {
  // MAX_DT is applied by the CALLER. The engine must not depend on the caller applying it.
  const wall = laneDivider(0);
  for (const dt of [1 / 144, 1 / 60, 1 / 30, MAX_DT, 0.1, 0.25, 1.0]) {
    const p = sprintAtWall(15.5, dt, wall, 3);
    assert(p.position.x > wall.max.x,
      `dt=${dt} tunnelled the divider (ended x=${p.position.x.toFixed(2)})`);
  }
});

test('a wall thinner than anything shipped is still solid', () => {
  // The trap was armed for "the next map with a thin wall". Disarm it structurally.
  const thin = laneDivider(0, 0.1);
  const p = sprintAtWall(15.5, MAX_DT, thin, 3);
  assert(p.position.x > thin.max.x,
    `a 0.1m wall did not stop a sprinting Slicer (ended x=${p.position.x.toFixed(2)})`);
});

test('REGRESSION: an unobstructed sprint still covers the full distance', () => {
  // A mover that is safe because it does not move is not a mover.
  const p = {
    position: new V3(0, GROUND_Y + EYE_HEIGHT, 0), feetY: GROUND_Y, verticalVelocity: 0,
    grounded: true, radius: PLAYER_RADIUS, walkSpeed: 4.5, sprintSpeed: 15.5,
  };
  const input = { worldMoveDir: new V3(-1, 0, 0), sprint: true, moveX: 0, moveZ: 0 };
  const arena = { colliders: [], solids: [], group: { userData: {} } };
  updateFullPhysics(p, input, arena, MAX_DT);
  assert(Math.abs(p.position.x - (-15.5 * MAX_DT)) < 1e-6,
    `an unobstructed sprint tick moved to ${p.position.x}, expected ${-15.5 * MAX_DT}`);
});

test('REGRESSION: the eye invariant still holds after a walking tick', () => {
  const p = {
    position: new V3(0, GROUND_Y + EYE_HEIGHT, 0), feetY: GROUND_Y, verticalVelocity: 0,
    grounded: true, radius: PLAYER_RADIUS, walkSpeed: 4.5, sprintSpeed: 15.5,
  };
  const input = { worldMoveDir: new V3(-1, 0, 0), sprint: true, moveX: 0, moveZ: 0 };
  const arena = { colliders: [], solids: [], group: { userData: {} } };
  updateFullPhysics(p, input, arena, MAX_DT);
  assert(Math.abs(p.position.y - (p.feetY + EYE_HEIGHT)) < 1e-9,
    `origin at y=${p.position.y}, expected feetY + EYE_HEIGHT = ${p.feetY + EYE_HEIGHT}`);
});

// --- THE GUARD: the generic mover REFUSES a player body -----------------------------
// The two public movers differ only by a name a human has to get right, and the failure mode
// of getting it wrong is SILENT: physics re-derives position.y on the next frame, so the bug
// self-heals and every state-sampling test stays green. That is exactly how the 067/068
// semantic merge shipped a broken tip through a clean `git merge` AND a green `npm test`.
// Make it unwritable, not merely documented.
//
// The guard keys on a DECLARED field (player.js sets `this.isPlayerBody = true`), not on an
// inferred shape and not on `instanceof window.Player` — in Node the latter is undefined, so
// the guard would evaluate false and SILENTLY NOT FIRE in the only environment that tests it.
//
// A declared field can ROT, though: delete the line in player.js and the guard quietly stops
// guarding, green forever, protecting nothing. So the claim is split in two, and NEITHER half
// needs the renderer booted:
//     1. SOURCE  — player.js still declares the marker.        (if not: RED)
//     2. BEHAVIOUR — the guard throws on anything so marked.   (if not: RED)
// Together: the guard fires on real players.
console.log('\nphysics: the generic mover REFUSES a player body');

test('ROT GUARD (source): player.js still declares this.isPlayerBody = true', () => {
  // Do not test that the answer is right; test that the mechanism is still WIRED. If someone
  // refactors player.js and drops the declaration, the engine's guard becomes a no-op and
  // nothing else in the suite would notice.
  const src = fs.readFileSync(path.join(__dirname, '..', 'player.js'), 'utf8');
  assert(/this\.isPlayerBody\s*=\s*true/.test(src),
    'player.js no longer declares this.isPlayerBody = true — moveWithCollisions() guard is now a no-op');
});

test('BEHAVIOUR: moveWithCollisions THROWS on a player body', () => {
  const arena = { colliders: [], solids: [], group: { userData: {} } };
  const player = {
    isPlayerBody: true,
    position: new V3(0, GROUND_Y + EYE_HEIGHT, 0), feetY: GROUND_Y,
    verticalVelocity: 0, grounded: true, radius: PLAYER_RADIUS,
  };
  let threw = false;
  try { moveWithCollisions(player, 1, 0, arena); } catch (e) { threw = true; }
  assert(threw, 'the generic mover silently accepted a player body — the 067/068 seam bug is writable again');
});

test('BEHAVIOUR: moveWithCollisions still moves a NON-player (deployables are its purpose)', () => {
  const arena = { colliders: [], solids: [], group: { userData: {} } };
  const drone = {
    position: new V3(0, 5, 0), feetY: GROUND_Y,
    verticalVelocity: 0, grounded: true, radius: PLAYER_RADIUS,
  };
  moveWithCollisions(drone, 2, 0, arena);
  assert(Math.abs(drone.position.x - 2) < 1e-6, 'the generic mover must still move a deployable');
  assert(Math.abs(drone.position.y - 5) < 1e-9, 'and must still never touch its y');
});

test('the PRIVATE core is not exported — nobody outside physics.js gets an unguarded mover', () => {
  assert(typeof sandbox.window._moveWithCollisionsCore === 'undefined',
    'the unguarded core is exported; an ability author can now bypass the guard entirely');
});


// --- RAMPS: the substep loop must not freeze feetY ---------------------------------
// THE BUG THIS CAUGHT, IN MY OWN FIX, BEFORE IT SHIPPED:
//
// A substep is supposed to be a smaller TICK, and a tick is (move -> reground -> resolve).
// My first version substepped only (move -> resolve), leaving feetY frozen at the frame's
// starting value for the whole sweep. resolveCollisions3D decides whether to SKIP a collider by
// asking "is its top within MAX_STEP_HEIGHT of my feet?" — that skip is precisely what lets you
// walk up a ramp's staircase colliders. Measured against the feet you had at the BOTTOM of the
// ramp, the next step falls outside the tolerance and BLOCKS you.
//
//     pre-072   walk up a 10m ramp -> reaches the top
//     072 v1    walk up a 10m ramp -> STUCK AT x=0.50. Ramps impassable. npm test: 50/50 green.
//
// The old one-shot code never hit this because it resolved ONCE, at step 5, AFTER ground
// detection had already raised feetY. Substepping moved a resolve to BEFORE ground detection and
// inherited a staleness that had never existed. HALF A TICK IS NOT A TICK.
console.log('\nphysics: ramps (the substep loop must reground as it sweeps)');

const RAMP_X0 = 0, RAMP_X1 = 10, RAMP_RISE = 3;   // 3m over 10m, ~17 degrees
function rampSurface(x) {
  if (x <= RAMP_X0) return GROUND_Y;
  if (x >= RAMP_X1) return GROUND_Y + RAMP_RISE;
  return GROUND_Y + RAMP_RISE * (x - RAMP_X0) / (RAMP_X1 - RAMP_X0);
}
// Staircase colliders, the way mapFormat approximates a ramp: progressively shorter AABBs,
// one MAX_STEP_HEIGHT apart. These are the colliders the resolver must learn to step over.
function rampColliders() {
  const out = [];
  const n = Math.ceil(RAMP_RISE / MAX_STEP_HEIGHT);
  for (let i = 0; i < n; i++) {
    out.push({
      min: { x: RAMP_X0 + (i / n) * (RAMP_X1 - RAMP_X0), y: GROUND_Y, z: -5 },
      max: { x: RAMP_X1 + 2, y: GROUND_Y + (i + 1) * MAX_STEP_HEIGHT, z: 5 },
    });
  }
  return out;
}
function ascend(speed, dt) {
  GROUND_SURFACE = (x) => rampSurface(x);
  const arena = { colliders: rampColliders(), solids: [{}], group: { userData: {} } };
  const p = {
    position: new V3(-3, GROUND_Y + EYE_HEIGHT, 0), feetY: GROUND_Y, verticalVelocity: 0,
    grounded: true, radius: PLAYER_RADIUS, walkSpeed: 4.5, sprintSpeed: speed,
  };
  const input = { worldMoveDir: new V3(1, 0, 0), sprint: true, moveX: 0, moveZ: 0 };
  for (let i = 0; i < Math.ceil(6 / dt); i++) updateFullPhysics(p, input, arena, dt);
  GROUND_SURFACE = () => GROUND_Y;
  return p;
}

test('a player can WALK up a ramp (substepping must not freeze feetY)', () => {
  const p = ascend(4.5, MAX_DT);
  assert(p.feetY >= GROUND_Y + RAMP_RISE - 0.05,
    `walked up the ramp and got stuck: feetY=${p.feetY.toFixed(2)}, x=${p.position.x.toFixed(2)} (top is ${(GROUND_Y + RAMP_RISE).toFixed(2)})`);
});

test('a player can SPRINT up a ramp — the 4-substep case that broke it', () => {
  const p = ascend(15.5, MAX_DT);
  assert(p.feetY >= GROUND_Y + RAMP_RISE - 0.05,
    `sprinted up the ramp and got stuck: feetY=${p.feetY.toFixed(2)}, x=${p.position.x.toFixed(2)}`);
});

test('a DEPLOYABLE is never regrounded — a flying drone must not be snapped to the floor', () => {
  // The reground flag is per-caller and explicit: players walk ON the ground, deployables merely
  // occupy space. If the generic mover regrounded, a drone would be dragged down a ramp's slope.
  GROUND_SURFACE = (x) => rampSurface(x);
  const arena = { colliders: [], solids: [{}], group: { userData: {} } };
  const drone = {
    position: new V3(0, 5, 0), feetY: GROUND_Y + 6, verticalVelocity: 0,
    grounded: false, radius: PLAYER_RADIUS,
  };
  moveWithCollisions(drone, 5, 0, arena);
  GROUND_SURFACE = () => GROUND_Y;
  assert(Math.abs(drone.position.y - 5) < 1e-9, 'the generic mover moved a deployable\'s y');
  assert(Math.abs(drone.feetY - (GROUND_Y + 6)) < 1e-9,
    `the generic mover regrounded a deployable: feetY=${drone.feetY}`);
});

// --- THE MIRROR GUARD: the player mover REFUSES a non-player body -------------------
// The section above proves the generic mover refuses a player. It says NOTHING about the
// other direction, and for a while nothing did — I built a fence on the door nobody was
// walking through and left the one they were using wide open. THAT ASYMMETRY WAS NOT A
// STYLE ISSUE. IT WAS A LIVE BUG, reachable in the shipped game:
//
//   getAllHitCandidates() offers PRACTICE TARGETS (modeFFA.js:1180) alongside players.
//   A practice target has a `position` (modeTraining.js:117) and NO `feetY` — ever.
//   Grapple filtered its targets with a BLACKLIST (`instanceof DeployableEntity`), and a
//   practice target is not a DeployableEntity, so it sailed through into the player mover:
//
//       state.position.y = state.feetY + EYE_HEIGHT;   //  undefined + 1.6  ->  NaN
//
//   Brawler + Training Range + grapple a target = the target's position goes NaN and it
//   silently vanishes. No throw, no console error, nothing in the log.
//
// A BLACKLIST CAN ONLY EXCLUDE THE THINGS ITS AUTHOR THOUGHT OF. I reasoned that nothing
// existed which was neither a Player nor a DeployableEntity, and concluded my missing guard
// was theoretical. I never grepped. The practice target had been sitting in the candidate
// list the whole time. The lesson is not "add a guard" — it is:
//
//   A GUARD BUILT FROM A BUG PROTECTS AGAINST THAT BUG.
//   A GUARD BUILT FROM A CONTRACT PROTECTS AGAINST THE ONES YOU HAVEN'T MET.
//
// So the rule is not "refuse practice targets". It is: EACH MOVER REFUSES THE BODY IT CANNOT
// CORRECTLY MOVE. Both directions. That makes the whole class unwritable, including for the
// grappleable turret nobody has added yet.
console.log('\nphysics: the player mover REFUSES a non-player body (the mirror guard)');

// A practice target, built to the exact shape modeTraining.js's createTarget() produces:
// a bare object with a position and an `alive` getter. No feetY. No isPlayerBody. Not a class.
function practiceTarget() {
  const t = { active: true, position: new V3(5, GROUND_Y + 1.0, 0), radius: 0.5 };
  Object.defineProperty(t, 'alive', { get: () => t.active });
  return t;
}

test('THE OPERATOR\'S BUG: player mover THROWS on a practice target instead of NaN-ing it', () => {
  const arena = { colliders: [], solids: [], group: { userData: {} } };
  const target = practiceTarget();
  let threw = false;
  try { movePlayerWithCollisions(target, 1.0, 0, arena); } catch (e) { threw = true; }
  assert(threw,
    'the player mover silently accepted a practice target — grappling one in the Training Range ' +
    'still writes position.y = undefined + EYE_HEIGHT = NaN and the target vanishes');
  assert(Number.isFinite(target.position.y),
    `the target was left at position.y = ${target.position.y} — the guard must refuse it BEFORE ` +
    'any write, not corrupt it and then complain');
});

test('LEVITATION, from the other side: player mover THROWS on a deployable', () => {
  // A Command Center HAS feetY, so the NaN check alone would wave it through — and then snap a
  // building to head height. It fails the contract on the OTHER field, and must still be refused.
  const arena = { colliders: [], solids: [], group: { userData: {} } };
  const cc = { position: new V3(0, -1, 0), feetY: -1, verticalVelocity: 0, grounded: true, radius: 0.5 };
  let threw = false;
  try { movePlayerWithCollisions(cc, 3.0, 0, arena); } catch (e) { threw = true; }
  assert(threw, 'the player mover accepted a deployable — it will levitate it to eye height');
  assert(Math.abs(cc.position.y - (-1)) < 1e-9, `the deployable was moved to y=${cc.position.y} before the throw`);
});

test('a Player whose feetY got clobbered to undefined THROWS rather than going NaN', () => {
  // Not hypothetical: the LAN sync path writes `entity.feetY = sp.feetY` (modeFFA.js:2432) straight
  // off the wire. A packet without feetY puts a REAL player body — isPlayerBody and all — one line
  // away from NaN. The contract is not "is it a Player", it is "can this body be correctly moved".
  const arena = { colliders: [], solids: [], group: { userData: {} } };
  const p = {
    isPlayerBody: true, position: new V3(0, GROUND_Y + EYE_HEIGHT, 0), feetY: undefined,
    verticalVelocity: 0, grounded: true, radius: PLAYER_RADIUS,
  };
  let threw = false;
  try { movePlayerWithCollisions(p, 1.0, 0, arena); } catch (e) { threw = true; }
  assert(threw, 'a player body with a non-numeric feetY was accepted — it becomes NaN one line later');
});

test('NO REGRESSION: the player mover still ACCEPTS a real player body', () => {
  // The failure mode of a guard is not only "fails to fire". It is "fires on something legitimate".
  // A guard that throws on a real player is a CRASH — strictly worse than the bug it replaces.
  const arena = { colliders: [], solids: [], group: { userData: {} } };
  const p = {
    isPlayerBody: true, position: new V3(0, GROUND_Y + EYE_HEIGHT, 0), feetY: GROUND_Y,
    verticalVelocity: 0, grounded: true, radius: PLAYER_RADIUS,
  };
  movePlayerWithCollisions(p, 2.0, 0, arena);
  assert(Math.abs(p.position.x - 2.0) < 1e-6, 'the guard refused a legitimate player body — dash and grapple are now a crash');
  assert(Math.abs(p.position.y - (GROUND_Y + EYE_HEIGHT)) < 1e-9, 'the player eye invariant was not restored');
});

test('ROT GUARD (source): FFA registers a training bot as `entity: bot.player`, not the wrapper', () => {
  // THE CRASH I NEARLY SHIPPED. Grapple's target is whatever the hit provider registered. Today
  // that is `bot.player` — the INNER Player, which carries isPlayerBody, so the guard waves it
  // through. But trainingBot.js still proxies feetY/grounded/_syncMeshPosition onto the WRAPPER
  // "when bot is used as a grapple target entity" — a leftover from when the wrapper WAS the
  // entity. The wrapper has no isPlayerBody. If anyone re-registers the wrapper, every grapple of
  // a training bot becomes a THROW: a crash, caused by this fence, in the Training Range.
  //
  // I was told by one teammate that the wrapper is the entity and by another that the inner Player
  // is. Both were certain. Only modeFFA.js:3490 actually knows. So the fact is PINNED here, and
  // whoever changes it gets told what it breaks, in this file, instead of finding out from a crash.
  const src = fs.readFileSync(path.join(__dirname, '..', 'modeFFA.js'), 'utf8');
  assert(/entity:\s*bot\.player\b/.test(src),
    'modeFFA no longer registers `entity: bot.player`. If a training bot is now registered as the ' +
    'TrainingBot WRAPPER, it has no isPlayerBody and movePlayerWithCollisions() will THROW on every ' +
    'grapple of a bot. Either give the wrapper the player contract, or keep registering bot.player.');
});

console.log(`\n${ran - failures}/${ran} passed`);
if (failures) console.log(`${failures} FAILED`);

// Emitted after the work, never before it: a declaration printed at startup is a promise, not
// a measurement. Emitted even on failure, because a shorter list is exactly the signal.
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + _covered.join(',') + ']');

process.exit(failures === 0 ? 0 : 1);
