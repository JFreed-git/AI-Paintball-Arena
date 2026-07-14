# task-072 — the engine does not call its own safe mover

**worker-3** · branch `worker-3/task-072` @ `7168d08` · base `worker-2/task-067-followup` (`ad8e1e3`)
**Verified against integration tip `e1352b1`: merges CLEAN, 50/50 green.**
**Carries worker-2's `ad8e1e3` — staging this brings both in one merge.**

---

## The bug (live, shipped, no ability required)

`updateFullPhysics` applied horizontal movement as a **one-shot** `state.position.x += dir.x * speed * dt` — twelve lines above the substepped mover that exists precisely to prevent that. Four ability call sites were audited and fixed today. **The one that runs for every player, every frame, was not.**

| hero | sprint | step/tick | vs band 0.75 | result |
|---|---|---|---|---|
| dronePilot | 14 | 0.700 | under | blocked |
| brawler | 15 | 0.750 | **equal** | blocked — on the boundary |
| marksman | 15 | 0.750 | **equal** | blocked — on the boundary |
| mage | 15 | 0.750 | **equal** | blocked — on the boundary |
| **slicer** | **15.5** | **0.775** | **over** | **SPRINTED THROUGH THE WALL** |

Real Training Range lane divider (`arenaTraining.js:60`, 0.5m thick). `sprintSpeed` (15, `heroes/_global.json`) × `MAX_DT` (0.05, `modeFFA.js`) vs wall thickness (per arena): **three numbers in three files that nothing knew were coupled, agreeing by 0.025 units.**

A **hitch** bug, not a framerate bug. `MAX_DT` is a clamp, not a promise of smoothness — any frame ≥48ms (GC pause, texture load, alt-tab) yields the fatal step.

## The fix

```
_moveWithCollisionsCore()   PRIVATE, unexported. The substepped sweep. NO guard — it is the
                            geometry, and geometry has no opinion about what body it moved.
moveWithCollisions()        PUBLIC edge, deployables. THROWS on a player body.
movePlayerWithCollisions()  PUBLIC edge, players. Core + the eye invariant.
updateFullPhysics()         calls the CORE directly — it owns position.y at step 9, AFTER
                            ground detection settles feetY.
```

The guard could **not** go on the core: `movePlayerWithCollisions` delegates to it *with a player*, so guarding the shared primitive would make the one function using it correctly throw on every dash. The guard belongs on the **public boundary**, never on the geometry. (Leader ordered it on the core; worker-2's sweep surfaced `physics.js:668`; leader retracted.)

**Requirement 2 honoured: not one constant was re-tuned.** The core is tunnel-proof at any speed and any dt, which *retires* the coupling rather than rebalancing it.

## Evidence — differential, new standard, n=3, messages read

```
bug present (pre-072 physics+player, same test):  exit=1   4/11   x3 consecutive, IDENTICAL
                                                  "the Slicer ended at x=-39.50"
bug absent  (072 applied):                        exit=0  11/11   x3 consecutive
```

**Pure Node.** No server, no port, no browser, no clock. **Cannot false-red on a loaded box** — ran 5× at load 50, bit-identical. The failure message is a physics coordinate, not an infrastructure error.

All four suites on the merged result: walking **11/11**, collision **16/16**, invariants **14/14**, point-clear **9/9** = **50/50**.

---

# ⚠️ NOT COVERED

*The silent category. Everything below is a place where my green means nothing, because nobody asked.*

### 1. **RAMPS, WEDGES AND BLOCK-TOPS ARE COMPLETELY UNTESTED — AND I CHANGED THE WALKING PATH FOR EVERY PLAYER, EVERY FRAME.**

This is the most important line in this file. My walking suite contains **zero** ramp/wedge/staircase/block-top assertions, and it *cannot* contain them: the THREE stub's `Raycaster.intersectObjects()` returns `[]`, so `getGroundHeight()` always falls through to `GROUND_Y`. **Every one of my 50 assertions runs on a flat, infinite floor against vertical walls.**

But `resolveCollisions3D` now runs **once per substep instead of once per frame**, and ramps are approximated by *staircase colliders* whose traversal depends on the grounded `ySkipTol`. Walking up a ramp now resolves 1–4× as often per frame as it did this morning. **I do not know what that does.** It could be identical. It could stutter. Nothing I have written would tell you.

**Reviewer: this is the risk in this branch, and it is not in my tests. If anything gets a manual play-test, make it "sprint up a ramp."**

### 2. **PERFORMANCE — NEVER MEASURED, AND MEASURABLY MORE WORK.**

```
walk    4.5 u/s -> 1 substep/frame
sprint 15.5 u/s -> 4 substeps/frame     <- 4x the collision resolution, per sprinting player
dash     50 u/s -> 10 substeps/frame
```

Each substep runs `resolveCollisions3D`, which is itself multi-pass (up to 3) over **all** arena colliders. A sprinting player now costs up to ~12 collider scans/frame where it cost ~3. With 8 players and bots on a 200+ collider arena, that is a real increase. **I have not measured it and cannot measure it on this box** (three agent crews, load 40–50). It may be nothing. Nobody has checked.

### 3. **NO BROWSER EVIDENCE AT ALL.**

`npm test` tier 1 green; **tier 2 never booted the game on 3/3 attempts** (`Server did not start within 5s`, load 32). So the guard has never executed in a real browser, and the fixed walking path has never moved a real player in a real arena. Guard safety is proven **statically** (repo-wide: zero non-comment calls to the generic mover; core unexported; `isPlayerBody` = one writer, one reader). That is a strong argument, not a run.

### 4. **THE REAL `Player` CLASS IS NEVER CONSTRUCTED IN ANY TEST.**

It cannot be, in Node, without a THREE stub fat enough to build meshes — which would couple my *physics* suite to Player's *rendering* internals. The guard is exercised against a plain object carrying `isPlayerBody: true`, and a **source check** separately asserts `player.js` still declares it. Together they imply the guard fires on real players. **They do not prove it.**

### 5. **VERTICAL MOTION IS NOT IN THIS SUITE.**

Jumping, gravity, double-jump, ceilings: covered by `physics-invariants.test.js` (14 assertions), not by anything 072 added. 072 only touched horizontal displacement, but the substep loop calls the full resolver, so vertical behaviour *could* be affected during a sprint-jump. Not tested here.

### 6. **NO MULTIPLAYER / HOST-AUTHORITATIVE COVERAGE.**

Remote-player physics and LAN sync go through the same `updateFullPhysics`. Untested by anything I wrote.

### 7. **`moveWithCollisions` HAS ZERO PRODUCTION CALLERS.**

Deliberate — its value *is* the throw, and it is the correct API for a future deployable needing horizontal collision (the drone flies, so it rightly uses its own 3D push-out). But this batch has spent all day killing callerless exports, and I am not letting mine past unmentioned.
