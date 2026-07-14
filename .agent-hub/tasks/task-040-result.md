# Task 040 Result — Code Review: Player, Physics, Projectiles, AI & Arenas

## Status
DONE — review-only. No branch, no commits, no fixes. Working tree untouched.

## Worker
Worker-3

## Method
`ce-code-review` (operator requirement), `mode:agent`, 11 reviewer agents:
3× correctness (split by sub-domain — one agent over 4.5k lines would skim), adversarial,
performance, maintainability, testing, project-standards, learnings-researcher, plus two
dedicated agents for the operator's named targets (physics root-cause, AI architecture).

Skipped `agent-native` (no agent-facing surface in a game simulation loop) and
`security` / `api-contract` / `data-migration` (no auth, endpoints, or schema in this
domain — server is worker-8's).

**Scope:** `player.js` (905), `physics.js` (555), `projectiles.js` (1078), `vfxRegistry.js` (103),
`aiOpponent.js` (1172), `trainingBot.js` (192), `arenaBuilder.js` (123), `arenaCompetitive.js` (203),
`arenaTraining.js` (134). Reviewed as newly-written code, not as a diff.

**Tree state:** reviewed the WORKING TREE (`physics.js`, `player.js`, `projectiles.js` have
uncommitted edits). Where a finding differs between HEAD and the working tree, it says so.
Artifacts: `/tmp/compound-engineering/ce-code-review/task040-9e88910/`.

**Counts:** 5 CRITICAL / 6 HIGH / 11 MEDIUM / 12 LOW.
Every CRITICAL and HIGH below was re-verified by me directly in the source, not taken on
the reviewer's word. Findings flagged independently by 2+ reviewers are marked as such.

---

## CRITICAL

### C1 — `player.js` is missing a method its caller requires at HEAD; FFA dies on frame 1
**`player.js` (method absent at HEAD) / `modeFFA.js:1645,1867` (callers)**

`git show HEAD:player.js` has **zero** occurrences of `update3DHealthBar`. HEAD's `modeFFA.js`
**calls** `entry.entity.update3DHealthBar(...)` at 1645 and 1867, guarded only by `.alive` —
no `typeof` check. So the committed hub branch throws
`TypeError: entry.entity.update3DHealthBar is not a function` on the first frame any AI or
remote player is alive in FFA.

Chained with worker-1's finding (the FFA tick re-arms `requestAnimationFrame` on its *last*
line, no `try/catch`), that one throw means the loop is never re-scheduled: **the FFA game
loop dies permanently**, while `game.js` keeps rendering — a frozen-but-rendering world with
no error surfaced.

Sequence (`git log -S`): `32ea506` deleted the method from `player.js`; HEAD `9e88910`
(Drone Pilot LAN) re-added the *calls* to `modeFFA.js` without restoring the method.

**Fix:** the uncommitted `player.js:713` `Player.prototype.update3DHealthBar` **is** the missing
half. Do NOT unwind that WIP — unwinding it leaves FFA crashing. Commit it.

> **Correction of record:** I initially reported this backwards — as a WIP *regression* that
> stranded the 2D HUD bar as dead code. That was wrong. worker-4 caught it. The 2D path is the
> **Training Range's** bar and is alive (`modeTraining.js` calls it at HEAD); the 3D bar is FFA's.
> My error came from grepping the *working tree*, where `modeTraining.js` is gutted by uncommitted
> WIP. **Lesson for a dirty-tree review: "dead code" and "half-finished WIP" are indistinguishable
> unless you grep HEAD as well as the working tree.**

### C2 — Projectiles hit targets through walls (cover is not solid)
**`projectiles.js:809`, used at `:828`, `:839`**

```js
var wallDist = frameDistance + 1;      // :809  "no wall" sentinel
_tmpRaycaster.far = frameDistance;     // :814  wall ray spans only frameDistance
...
var closestTargetDist = wallDist;      // :828  sentinel reused as the TARGET bound
testHitSegments(proj.position, moveDir2, segments, closestTargetDist);  // :839
```

The sentinel (`frameDistance + 1`) is a despawn marker, but it is reused as the target-search
bound. Walls are only tested out to `frameDistance`; **targets are tested out to
`frameDistance + 1`**. A wall in the band `(frameDistance, frameDistance+1]` is invisible to
the wall ray, while a target *behind* it is hit.

At 60fps with a fast projectile `frameDistance ≈ 1.0`, so the phantom band is the same order
as the step itself. Hits also register up to 1.0 unit early in open air.

**Fix:** `var wallDist = Infinity;` at :809 and `var closestTargetDist = Math.min(frameDistance, wallDist);`
at :828.

### C3 — Out-of-bounds escape: sprint-jump over the perimeter wall (any hero, no ability)
**`physics.js:239` (collider skip) + `arenaBuilder.js` (wall height) + `physics.js:102` (ground fallback)**

Mount a 2m edge-lane cover block (top y=1.0) via the `MAX_STEP_HEIGHT` snap, then sprint-jump
at the perimeter wall: apex `feetY` = 2.736, and `resolveCollisions3D` **skips any collider once
`feetY + 0.1 >= box.max.y`** (=2.5). The player sails over the 3.5m wall and lands outside.

There is no recovery: `getGroundHeight` returns `GROUND_Y` unconditionally (`physics.js:102`),
so the escapee stands on an **infinite invisible floor** at y=-1 forever. No kill plane, no
bounds clamp. The fallback masks exactly the class of bug that would otherwise self-correct.

**Fix:** raise wall height (or move the edge blocks), AND add an arena-bounds clamp/kill volume
in `updateFullPhysics` using the `halfW`/`halfL` already stashed in `group.userData`.

### C4 — Collision tunneling: Slicer dash crosses walls
**`physics.js:312` (discrete overlap test) + `abilities.js:534` (dash writes position directly)**

`resolveCollisions3D` is a **discrete point-in-AABB test with no sweep or substepping**. The dash
writes `player.position` directly in Phase 1c — *after* physics — at speed 50.

Numbers: dash 50 + sprint 15 at `MAX_DT` 0.05 = **3.25 units of displacement in one frame**;
perimeter walls are 0.5 thick (radius-expanded span 1.5). The overlap check at `physics.js:312`
never sees the wall. At 60fps the 0.83m step is safe; at 30fps (1.67m) it tunnels; at the
`MAX_DT` clamp (2.5m) it tunnels **every cover block in the map**. Min-penetration push-out can
also eject the player through the *far* face.

**Fix:** substep high-speed displacement (≤0.25m increments, resolving after each), and route
dash/grapple position writes through a collision-aware helper instead of raw `position +=`.

### C5 — Training bots die once and never respawn; the death sweep delegates to a dead path
**`trainingBot.js:141-163` (orphaned subsystem) + `modeFFA.js:3203`, `:1625` (the cause)**

`modeFFA.js:3203` registers training bots as `entity: bot.player` — the **raw `Player`**, not the
`TrainingBot` wrapper. So `Player.takeDamage` fires, and **`TrainingBot.takeDamage` has zero callers
repo-wide** (verified by grep). That method is the *only* thing that arms the respawn timer, so
`TrainingBot.alive` never flips and `respawn()` never runs.

The smoking gun is `modeFFA.js:1625`:
```js
if (dEntry.isTrainingBot) continue; // training bots handle own death/respawn
```
The death sweep **deliberately skips training bots**, delegating to a self-respawn path that is dead.
A killed training bot becomes an **invisible, unhittable ghost, permanently** — and shooting bots is
the Training Range's entire purpose.

The whole `TrainingBot` death/respawn/proxy layer (`:37-39`, `:66-93`, `:141-181`) is orphaned residue
from an abandoned design in which `TrainingBot` *was* the hit-candidate entity.

**Cross-corroboration:** worker-1 found this independently from the `modeFFA` side (their C4). Two
independent derivations, opposite ends of the same bug.

**Fix:** delete `TrainingBot.alive`/`takeDamage`, read `this.player.alive`, and drive respawn from the
Phase 1d death sweep (remove the `isTrainingBot` skip at `modeFFA.js:1625`).

---

## HIGH

### H1 — THE TELEPORT-UP (the operator's reported bug). Root cause: `physics.js:327`
```js
// Surface-snap bias: ... prefer snapping up onto it rather than pushing in X/Z
if (penUp <= MAX_STEP_HEIGHT && penUp < penDown) {
  state.feetY = box.max.y;        // snap UP onto the block
  state.verticalVelocity = 0;     // kills the jump arc
  state.grounded = true;
  resolved = true;
  continue;                       // <-- skips the lateral push-out at :347-354
}
```
**No `grounded` guard, no `verticalVelocity` guard** — the branch is reachable while airborne
**and rising**. Because it `continue`s, the correct wall push-out (`:347-354`) is never reached;
`minPen` (`:336`) is never even computed.

Frame trace (W into a 0.8m crate + Space; radius 0.5, walkSpeed 4.5, 60fps): frames 0–2 the
player is correctly blocked, sliding up the wall face. Frame 3: `feetY = -0.489`,
`penUp = 0.289 <= 0.3` → bias fires → `feetY` snaps −0.489 → −0.200 (**+0.289m in one 16.7ms
frame ≈ 17 m/s apparent, 2× jump speed**), `verticalVelocity` 7.50 → 0 (**jump destroyed
mid-arc**), `grounded = true` — and `position.x` is left **0.425m outside the crate face**,
never pushed out. The step-8 ground recheck then immediately un-grounds them (rays reach only
`radius*0.7` = 0.35m), producing a 2-frame wobble before they settle on top.

**The leader's min-penetration-axis hypothesis is REFUTED for this bug.** At the moment of the
pop, lateral penetration is 0.075 vs `penUp` 0.289 — min-pen *would* have chosen the wall
correctly. **The bias overrides the correct answer.** The irony: that bias was added in `cf5e956`
to fix edge-of-block oscillation — a heuristic bolted on to fix an artifact of the MTV model is
what produces the teleport the operator reported.

**Fix (~6 lines, provably safe):**
```js
var rising = state.verticalVelocity > 0;
if (!rising && penUp <= MAX_STEP_HEIGHT && penUp < penDown) { ... }        // :327
var minPen = Math.min(penPosX, penNegX, penPosZ, penNegZ, penDown, rising ? Infinity : penUp);  // :336
```
Grounded players always have `vv === 0`, so walking step-up is preserved. Falling players have
`vv < 0`, so `cf5e956`'s edge-stutter fix is preserved. Only the rising case is excluded.

### H2 — The teleport bug is already cloned into the uncommitted OBB path
**`physics.js:271`, `:279`** — the new OBB branch (Drone Pilot CC walls, colliders from
`abilities.js:2375`) **copy-pastes the identical unguarded bias**. The defect is reproducing
itself as the code grows. Apply the same `rising` gate, or extract the shared penetration logic
into one function both shape paths call so the next collider type cannot reintroduce it.

### H3 — AI shots pass through every enemy except the one it selected
**`aiOpponent.js:630-635`**

`_tryShoot` builds `aiTargets` / `aiTargetEntities` from `ctx.playerEntity` **alone** (the single
`_pickBestTarget` result), and `sharedFireWeapon`/`spawnProjectile` only test collision against
those arrays. **A bot's paintball flies straight through every other living enemy in FFA.** The
host's own shots use the full `getAllHitCandidates` list (`modeFFA.js:1009`) — so humans hit
everyone and bots hit only their current pick. Same collapse in `_tryMelee` (`:543`, `:577`);
lock-on gets a 1-element list.

This is the **1v1 assumption surviving into N-player FFA** — a dead layer from a prior design.

**Fix:** build the target arrays from all alive entries of `_multiTargets`; keep `_pickBestTarget`
only for aim direction.

### H4 — Training-range patrol bots wedge permanently against cover
**`arenaTraining.js:78,82` + `trainingBot.js:117`**

`botPatrolPaths[0]` runs (−30,15)→(30,15) at z=15; `addCover(-15,15,3.0,2.5,2.0)` sits **directly
on that line**. `moveDir` is pure +X (`dz == 0`), and min-penetration push-out is therefore pure
−X — it **exactly cancels the move**. Net displacement zero, forever. `penUp` 2.5 > `MAX_STEP_HEIGHT`
so no step-up, and TrainingBot always passes `jump: false`. There is no stuck detection and no
repath. Identical for path 3. **2 of 3 patrol bots are wedged against a wall for the entire session.**

### H5 — AI pathing never takes the final leg; full A* re-runs every frame, per bot
**`aiOpponent.js:467`, `:476`, `:489`, `:942`**

`_computePathToPosition` snaps both ends to waypoints and **never appends the real target
position**. When the bot's nearest waypoint == the target's nearest waypoint (always true on
arrival), `_astar` returns a 1-node path; `_followPath` advances `_pathIndex` past the end, the
refresh guard fails, and the bot **oscillates on the waypoint (~0.1m) making zero progress**.
PATROL's repath guard is then true every frame → **a full A* per bot per frame**. Stuck detection
fires, STUCK_RECOVER random-walks, PATROL returns to the same waypoint, repeat.

`_astar` also returns `[]` on a disconnected graph and PATROL has no fallback (SEEK_COVER has one).

### H6 — Per-frame allocation in the physics hot path
**`physics.js:90` (`getGroundHeight`, `hasBlockingBetween`), `physics.js:48` (`computeMoveDirXZ`)**

Both construct a **new `THREE.Raycaster` (+ Vector3s) on every call**, several times per entity
per frame; `computeMoveDirXZ` allocates ~4 Vector3 per call for every WASD-driven entity. This is
the #1 GC-pressure pattern in a Three.js game. Hoist module-scope scratch objects and mutate via
`.set()`/`.copy()`.

Also `projectiles.js:360`: `spawnTracer` builds a SphereGeometry + Material + Mesh and **adds it
to the scene before checking whether the shot is hitscan**, then immediately removes and disposes
it unused — pure waste on every hitscan shot.

---

## MEDIUM

- **M1 — `Player.destroy()` never sets `alive = false`** (`player.js:868`; `alive` is only assigned at
  81/786/797). **Flagged independently by 3 reviewers.** Every `if (!entity.alive) continue` guard
  (projectiles `:833`, lock-on `:777-801`, grapple `abilities.js:731`) therefore still treats a
  disconnected player as a **live target frozen at its last position**: ghost damage, lock-on
  homing at a corpse, and a grapple that keeps pulling and `_syncMeshPosition()`-ing a mesh whose
  geometry has been disposed. Fix: set `alive = false` and clear `_hitSegments` in `destroy()`;
  add `projectilesForgetEntity(entity)` called from `removePlayer`.
- **M2 — Shooter killed mid-burst keeps dealing damage** (`projectiles.js:1022`). `sharedUpdateBursts`
  has no owner and no alive check; its only guard is `ammo <= 0`. A Marksman (3 shots, 80ms apart)
  killed after shot 1 lands **2 posthumous damaging shots** from the corpse. Corroborated by 2 reviewers.
- **M3 — `sharedClearBursts()` is global** (`projectiles.js:1055`): any player's respawn
  (`modeFFA.js:669`) silently truncates **every other player's** in-flight burst.
- **M4 — Hitboxes never re-synced after ability-driven position changes** (`player.js:588`).
  `abilityManager.update()` runs in modeFFA Phase 1c, **after** `_syncMeshPosition()`. Dash/teleport
  mutate `position` with no re-sync, so the host hit-tests a dashing player at a **stale position**
  while the snapshot ships the new one. (Nuance: the mode honors the documented tick-ordering rule
  for the *physics* path; the *ability* path violates it.)
- **M5 — Ceiling collision is a no-op for grounded players** (`physics.js:338`). The `penDown` branch
  never clears `grounded`, so step-8's ground re-snap overwrites `feetY` four lines later. A player
  walking up a ramp under an arch lintel is pushed down and popped straight back into it.
- **M6 — Three writers, one frame** (`physics.js:485-506`, `:510`, `:515-522`). `feetY`/`grounded` are
  written by the ground raycast, the resolver, and a second ground recheck — **last-writer-wins, no
  convergence, no single source of truth for vertical position.**
- **M7 — Melee heroes bypass the difficulty reaction delay entirely** (`aiOpponent.js:602`). `_tryShoot`
  short-circuits to `_tryMelee` **above** the reaction gate at `:611`, and `_tryMelee` has no gate of
  its own. An Easy Slicer bot reacts as fast as a Hard one. Reaction time is one of only two difficulty
  knobs.
- **M8 — AI ability usage is hardcoded to `'dash'`** (`aiOpponent.js:733`). `_evaluateAbilities` only ever
  references the string `'dash'`, and modeFFA assigns bots arbitrary heroes — so **Mage / Slicer /
  Drone Pilot bots use zero abilities**. Worse: `AbilityManager.isReady()` returns `true` for an
  *unknown* ability id (no cooldown entry → `!cd` → true), so the AI calls `activate('dash')` **every
  frame** for every non-dash hero, saved only by `activate()`'s `if (!def) return false`.
- **M9 — No-enemy fallback aims at the local player's camera** (`aiOpponent.js:868`). The multi-target
  block is gated on `_multiTargets.length > 0`, but the FFA provider legitimately returns an empty list
  every respawn window. `activeCtx` then falls back to `ctx`, whose `playerPos` is `camera.position` — so
  bots **chase, aim at, dash toward and fire at a dead/spectating player**. Damage doesn't land only
  because `playerEntity` is null.
- **M10 — Arena geometry/material leak across matches** (`arenaCompetitive.js:195`). Builders allocate
  ~150 GPU resources per build; teardown is only `group.parent.remove(group)`. **Trap:**
  `ARENA_TREE_MATERIALS` (`arenaBuilder.js:33`) is a module singleton shared across builds, so a naive
  traverse-dispose teardown would poison every subsequent arena. Needs an explicit `arena.dispose()`.
- **M11 — Three files are not IIFE-wrapped**, contradicting CLAUDE.md's module rule:
  `physics.js`, `aiOpponent.js`, `arenaCompetitive.js` declare their entire body at top-level script
  scope. `arenaCompetitive.js`'s own header self-labels this as `EXPORTS (bare global)`, while its
  sibling `arenaTraining.js` does it correctly — the intended pattern was known and simply not applied.

---

## LOW

- **L1 — `arenaCompetitive.js` (203 lines) is dead code.** `buildPaintballArenaSymmetric` is only
  reachable as the else-branch of `typeof buildArenaFromMap === 'function' ? … : …` (`modeFFA.js:2755,
  2936, 3134`), and `mapFormat.js:396` defines `window.buildArenaFromMap` **unconditionally**. The
  branch never fires. The file documents itself as the live competitive arena, so anyone tuning its
  25-waypoint AI graph would be editing code that never runs. **Maintainer trap — delete it or make it
  a real fallback.**
- **L2 — `fireHitscan()` and `rayHitsAABB()`** (`projectiles.js:441`, `:225`) are fully implemented,
  documented, exported — and have **zero callers repo-wide**. `spawnTracer`'s traveling-bullet branch
  (`:410-436`) is likewise unreachable.
- **L3 — `TrainingBot.grounded` is a getter-only accessor** and there is **no `"use strict"` anywhere**
  (plain `<script>` tags → sloppy mode). So `state.grounded = true` inside `resolveCollisions3D`
  (`physics.js:331/344`) is a **silent no-op** on training bots, and `state.verticalVelocity = 0` quietly
  creates a shadow property instead of writing through to the Player. Confidence 100.
- **L4 — `AIOpponent.takeDamage()` is never called** (`aiOpponent.js:242`) — modeFFA damages the raw
  `Player`, never the wrapper. The damage-dodge reaction is dead code; `_damageDodgeTimer` is
  decremented but never read.
- **L5 — SPAWN_RUSH jump probability is per-frame, not per-second** (`aiOpponent.js:922`):
  `Math.random() < 0.02` with no `dt` → ~2.9 jumps/sec at 144fps vs ~0.6/sec at 30fps. `_shouldJump`
  (`:724`) already does it correctly.
- **L6 — Lock-on steering is framerate-dependent** (`projectiles.js:794`): `Math.min(1, turnRate*dt)`
  with Mage `turnRate` 20 saturates to exactly 1.0 at the `MAX_DT` clamp → the projectile becomes a
  **perfect homing missile** at low fps. Use `1 - Math.exp(-turnRate*dt)`.
- **L7 — Free double-jump refresh by grazing a block edge mid-air** (`physics.js:467`): `_airJumpsUsed`
  is zeroed on any frame where `grounded` is true, and the resolver sets `grounded = true` without a
  real landing.
- **L8 — `weapon.splashRadius` is a silent no-op** — stored (`weapon.js:63`), editable in the hero
  editor, shipped in every hero JSON, and **never read by `projectiles.js`**.
- **L9 — `cfg.offsetY` has no `|| 0` default** (`player.js:348`) while `offsetX`/`offsetZ` do. A segment
  without `offsetY` yields NaN centers and **poisons `_bodyCenter` for the whole player** (it's an
  average), breaking lock-on. `validate.js` doesn't require the field, so the hero editor can author it.
- **L10 — Capsule `height >= 2*radius` is documented but not enforced** (`player.js:303`); hit volume,
  broad-phase sphere, and visual mesh disagree. Latent (no shipped hero uses capsules).
- **L11 — Cover-spot containment test samples at the wrong height** (`aiOpponent.js:311`) — uses the
  *other* block's `center.y`, so spots can be generated **inside** a short block; the AI then paths into
  a solid during SEEK_COVER.
- **L12 — FLANK target clamped to hardcoded arena bounds ±28/±43** (`aiOpponent.js:1115`) instead of the
  actual map bounds, which are already available in `group.userData.arenaHalfW/L`.

---

## Focus areas that are CLEAN (explicitly checked)

- **Tick-ordering rule (CLAUDE.md Key Rules) — HONORED for the physics path.** `modeFFA.js`'s
  `simulateHostTick()` does entity physics + `_syncMeshPosition()` (Phase 1/1b/1b2) before melee/shooting
  (Phase 2), `updateProjectiles()` (Phase 3), and the `devShowHitboxes` hook (Phase 4). The one gap is
  ability-driven position writes (M4).
- **Physics constants placement** — `GROUND_Y`/`GRAVITY`/`JUMP_VELOCITY`/`EYE_HEIGHT`/`MAX_STEP_HEIGHT`
  correctly live only in `physics.js`, no drift to config.js. Matches the doc.
- **Script load order** — `index.html` matches `docs/file-structure.md` exactly; no forward-reference
  landmines in scope.
- **Gravity/jump integration** — correct and framerate-independent; `dt` is clamped (`MAX_DT` in
  `modeFFA.js:26`).
- **Ray-intersection primitives** (`rayHitsSphereDetailed`/`Cylinder`/`Capsule`/`OBB`) — math checked;
  the nearest hit segment *is* correctly selected (not first-in-array), so headshots are not
  mis-assigned. The OBB yaw convention is correct, though only because it happens to mirror
  `player.js:345` and nothing pins that relationship.

---

## Testing

Review-only; no code changed, so no tests were run against a change. `npm test` (`validate.js`)
was read, not modified.

The gap that matters: **`resolveCollisions3D` and the ray-intersection primitives have ZERO
automated coverage** — the two places where a silent math regression mis-assigns headshots or lets
players clip walls. Six consecutive collision fixes shipped with no regression protection. Both are
**pure functions over plain objects** (the only DOM touch in `physics.js`, the mana-sprint overlay at
`:408`, is guarded by `cameraAttached`), so they are trivially testable in Node **today**, inside
`validate.js --tier1`, with no new framework and no browser.

Highest-value assertions, in order:
1. Jump-into-wall: assert `feetY` never increases by more than `|verticalVelocity| * dt` in one frame.
   **This single invariant catches H1 and every future vertical-pop regression.**
2. Large-displacement table test: for each collider, step by D ∈ {0.1, 0.5, 0.83, 2.5} and assert the
   player ends on the **entry side** (catches C4).
3. Bounds invariant: sprint-jump from the (26,3) block top, assert `|x| <= halfW`, `|z| <= halfL`
   every frame (catches C3).
4. Cover integrity: fire at a target flush behind a solid, assert **zero** damage (catches C2).
5. Entity lifetime: spawn a projectile, `destroy()` the target, tick, assert `onHit` is NOT called (M1).
6. Puppeteer tier: assert a fired shot actually **reduces target health** — today it only proves no
   exception was thrown.
7. Arena invariants in tier 1: no spawn inside a collider, no patrol segment intersecting a collider,
   no waypoint inside a collider. Cheap, and would have made H4 unlandable.

---

## Notes / cross-seam flags

- **`abilities.js` (worker-2):** dash writes `player.position` directly (`:534`), outside the physics
  pipeline — this is the enabling half of C4. Any future displacement ability (knockback, launch pad)
  reinherits it. Also `AbilityManager.isReady(unknownId)` returns **true** (`:142-149`) — a footgun
  worth fixing at the source (M8).
- **`abilities.js` (worker-2):** `_dpFireBullet`/`_dpFireMissile` call `getAllHitCandidates(player)` with
  **no team argument** — in TDM the Drone Pilot turret/drone will damage teammates.
- **`modeFFA.js` (worker-1):** Phase 1c calls `abilityManager.update()` with **no alive check**, so a dead
  Slicer's dash keeps translating position and a dead Brawler keeps dragging a live victim. This is what
  lets the C4 dash exploit survive death. Also `modeFFA.js:2528`: client visual projectiles hardcode
  `maxRange` 200 and skip target collision, so clients see enemy shots pass *through* players.
- **`hud.js` (worker-4):** superseded — see the C1 correction. The 2D bar is alive and belongs to Training.

---

## Architecture Assessment

**Verdict: IN-BETWEEN — and the split is clean enough to act on.**
**The collision RESOLVER is the wrong model and should be replaced. The physics ENGINE around it is
sound. Do NOT rewrite the game.**

### The specific design flaw
`resolveCollisions3D` is a discrete, position-based, **minimum-translation-vector (MTV) push-out** over
6 AABB faces. An MTV resolver **cannot distinguish a wall from a floor from a ceiling** — it only knows
"shallowest axis." A character controller *must* distinguish them, because the response is categorically
different:

| Contact | Correct response |
|---|---|
| Wall | slide along it, **preserve** vertical velocity |
| Floor | ground the player, **zero** vertical velocity |
| Ceiling | **zero** vertical velocity, block upward motion |

Encoding that semantic distinction as *"whichever number is smallest"* is a **category error**. Every one
of the six stabilization commits (`9b7ed11` → `8c3cde7` → `bf56048` → `331ec14` → `a881821` → `e37c561`
→ `7de1d67`, plus `cf5e956`) is a heuristic bolted on to **re-inject the semantics the MTV formulation
threw away**.

And that is the operator's bug, precisely: the surface-snap bias — itself one of those heuristics, added
in `cf5e956` to kill an oscillation the MTV model created — **is what produces the teleport** (H1). The
engine fixes model artifacts with more model artifacts. The uncommitted OBB branch proves the pattern is
still running: it **copy-pastes the identical defective bias into a second code path** (H2).

Second flaw: **three writers, one frame.** `feetY`/`grounded` are written by the ground raycast (step 5-6),
the resolver (step 7), and a second ground recheck (step 8) — which silently overrides the resolver four
lines later. No single source of truth for vertical position, no convergence requirement (M6).

### The operator was right, but not where they'd have pointed
Their instinct ("designed poorly from the ground up") is **directionally correct about the resolver** and
**over-broad about the engine**. Worth stating plainly: the leader's own guess — that horizontal
penetration is being resolved along the vertical axis — is **refuted by the numbers** (H1: lateral pen
0.075 vs `penUp` 0.289; min-pen would have chosen the wall correctly). The bias *overrides* the correct
answer. The model is wrong for a *subtler* reason than "it pushes the wrong way."

### Evidence AGAINST a rewrite of the engine
- Gravity and jump integration are **correct** and framerate-independent; `dt` is clamped.
- The state shape is right; `updateFullPhysics` is the **sole entry point with only 4 call sites**, so the
  resolver can be swapped **without touching a single caller**.
- Ground detection (5-ray + hysteresis) is a deliberate, well-reasoned design that solved a real bug.
- The arena `solids`/`colliders` split is sound.

This is **one function that is the wrong algorithm**, not a rotten subsystem.

### Recommended path (cheapest-first)
1. **Ship the ~6-line `rising` gate now** (H1). Fixes the reported teleport. Provably preserves both the
   walking step-up and `cf5e956`'s stutter fix.
2. **Then rewrite `resolveCollisions3D`** as: **vertical pass → horizontal swept-slide pass → explicit,
   grounded-only step-up query.** ~160 lines in one function. `getGroundHeight` / `hasBlockingBetween` /
   `resolveCollisions2D` and all 4 callers keep their signatures.
   **Cost:** ramp traversal, OBB CC walls, and AI step navigation need re-tuning; dash and grapple must
   stop writing `position` directly. **Do this behind the tier-1 physics tests above** — six collision
   fixes have shipped with no regression net, and that is the actual reason this keeps recurring.
3. Bounds clamp / kill volume (C3) and displacement substepping (C4) — both are *missing safety rails*,
   not model flaws.

### The AI/bots (`aiOpponent.js`, `trainingBot.js`) — verdict: IN-BETWEEN, replace 3 subsystems in place

**The operator is half right, and the half they're wrong about matters.** `aiOpponent.js` is **not
spaghetti**. It is a *competently factored* bot: the 7-state FSM has no dead states and no cross-state
data corruption, and the helpers (`_astar`, `_applyAimError`, `_computeStrafeDir`, `_tryShoot`,
`_applyMovement`, `_checkStuck`) are clean and single-purpose. Nobody "programmed it weirdly."

**The real problem: it is a 1v1 marksman duel bot, and the game moved on without it.** Its *domain model*
is one generation behind the game in three dimensions:

| It models… | The game actually has… | Evidence |
|---|---|---|
| **one enemy** | N-player FFA | `ctx.playerPos`/`playerEntity` 1v1 contract (`:880`); single-target cover scoring (`:327`); mid-map rush point (`:141`) from the deleted 2-spawn arena |
| **one hero** | 5 heroes | `applyHeroToPlayer(...,'marksman')` hardcoded (`:67`); one hardcoded ability id `'dash'` (`:738`) |
| **one flat floor** | ramps + platforms | nav-graph edges are **pure line-of-sight tests** (`:385-398`) with **zero step-height/slope semantics**, while `mapFormat.js` deliberately places waypoints *on platform tops and ramps* |

Every FFA / multi-hero / vertical capability was **shimmed around that core** rather than folded into it:
`setTargets()` plus an `Object.assign` ctx override (`:866-877`) whose **un-shimmed fallback still fires at
`camera.position`** (M9); an `applyHeroPlaystyle()` that only special-cases melee; a hero re-application
from *outside* the constructor (`modeFFA.js:371`), so every bot has its hero applied **twice**.

The consequences are concrete and verified:
- **4 of 5 heroes have their entire kit invisible to the AI** (only `slicer.json` defines `dash` — I confirmed
  this by grep).
- **3 of the 4 dash-policy branches (`:744-770`) are unreachable dead code**, because only Slicer has dash and
  Slicer is force-styled melee.
- The nav graph is **rebuilt per bot in the constructor** (`:153`, verified) — ~34,700 `hasBlockingBetween`
  raycasts per bot on Arena.json, **~175k synchronous raycasts at match start with 5 bots**.
- **Verticality is not a tuning problem, it is the wrong model.** Edges are LOS-only with no traversability
  predicate, and `_followPath` zeroes `.y` and uses an XZ-only arrival radius — so a bot "arrives" at a
  waypoint **6 units above its head**. No amount of tuning fixes that. (Note: the "AI can't navigate
  verticality" line in the task brief is **not** documented anywhere in the repo — I verified it against the
  code instead of citing it, and it is true, for this reason.)
- **The entire Easy/Medium/Hard difficulty model is bypassed on every target switch.** `_hadLOS` is a single
  bool, not keyed to target identity, so switching from visible target A to visible target B never re-arms the
  reaction delay — the bot snaps to and fires at the new target instantly on **all** difficulties.

**Recommendation: replace three subsystems in place. Do NOT rewrite the file; do NOT merely tune it.**
Blast radius is tiny — `AIOpponent`'s entire external surface is 8 members, used in ~30 lines outside the file.
1. **Targeting** (~1 day) — delete the 1v1 `ctx` contract; pass only `{onDamage}`. Add per-target LOS tracking
   and target hysteresis. Kill the `camera.position` fallback.
2. **Navigation** (~0.5 day) — move waypoints/graph/cover-spots **out of the bot into `buildArenaFromMap`**
   (built once per arena, not once per bot); add an edge traversability predicate (`|Δy| <= MAX_STEP_HEIGHT`
   unless same-ramp); make `_followPath` y-aware.
3. **Abilities** (~0.5 day) — replace the hardcoded `'dash'` with a policy scan over
   `abilityManager.getHUDState()`, ideally driven by an optional `botPolicy` block in the hero JSON.

**Keep:** Player composition, physics application, aim-error, strafe/jitter, stuck detection, the difficulty
tables, and `_tryShoot`/`_tryMelee` (already correctly routed through `sharedFireWeapon`/`sharedMeleeAttack`,
and mana-aware).

**The two bots are NOT the same thing** (a moving target vs a combatant) — a shared `BotEntity` base is the
**wrong** abstraction. The correct end-state is to **delete the wrapper**: `modeFFA` already registers
`bot.player` as the entity for both, which is exactly what killed `TrainingBot.takeDamage` (C5) and
`AIOpponent.takeDamage` (L4). Make both **pure controllers over a `Player`**.

**Caveat on this verdict (worth the operator's attention):** "in-between" assumes a 7-state FSM can express the
behavior they want. If the target is squad coordination, objective play, or ability combos, an FSM cannot get
there and a behavior-tree / utility-AI rewrite is the right call — in which case the patch plan above is wasted
money. **Confirm the desired behavior ceiling before spending.**

### Dead layers left over from prior refactors (evidence for "refactors on refactors")
| Layer | Where | Which abandoned design it belongs to |
|---|---|---|
| `arenaCompetitive.js` — entire file, 203 lines | unreachable (L1) | pre-`mapFormat` hardcoded arena |
| 1v1 target assumption | `aiOpponent.js:630` (H3) | pre-FFA single-opponent AI |
| `fireHitscan()`, `rayHitsAABB()`, tracer traveling branch | `projectiles.js` (L2) | pre-`sharedFireWeapon` firing path |
| `AIOpponent.takeDamage()` + `_damageDodgeTimer` | `aiOpponent.js:242` (L4) | AI-wrapper-owns-damage design |
| `weapon.splashRadius` | never read (L8) | planned AoE that never shipped |
| Missing `update3DHealthBar` vs live callers | C1 | the 3D→2D health bar migration, **abandoned half-done** |

That table is the operator's "buggy code stacked on buggy code," made concrete. Six dead layers in
4.5k lines is real sediment — but note that **every one of them is inert or locally-scoped**, not
load-bearing. That is why the verdict is *patch the engine, replace one function* rather than *rebuild*.
