# Physics and Arenas Reference

Consult this doc when working on: movement, gravity, jumping, collision, ground detection, arena construction, map format, ramp/wedge/arch colliders, or the tick ordering of game modes.

## Physics Engine

Movement is full 3D — horizontal XZ walking plus vertical gravity, jumping, and ramp traversal. `updateFullPhysics` handles the complete cycle: sprint stamina (drain/regen/delay) → horizontal movement → ground detection via `getGroundHeight` (downward raycast against `arena.solids`) → jump/gravity → ground snapping → unified 3D collision resolution → ground recheck. Sprint stamina is consumed at `state.staminaDrain`/sec while sprinting; when depleted the player is forced to walk speed. Stamina regenerates at `state.staminaRegen`/sec after `state.staminaRegenDelay` seconds of not sprinting. Heroes with the `manaSprint` passive can continue sprinting when stamina is empty by consuming mana at `params.manaDrainRate`/sec; a blue screen edge tint overlay appears for the local player while mana-sprinting.

- Gravity constant (`GRAVITY`) is defined in `physics.js`, NOT in config.js.
- Per-hero jump velocity is supported via `state._jumpVelocity` (defaults to `JUMP_VELOCITY` from physics.js).
- **Unified 3D collision** (`resolveCollisions3D`): single resolver handles walls, ceilings, and block-tops. Treats each collider as a solid volume — if the player overlaps it, pushes out along the axis of minimum penetration (6 directions: ±X, ±Z, up, down). Ceiling hits push the player down and zero upward velocity. Wall hits push sideways. Block-top hits push up and ground the player. Multi-pass (up to 3) handles being wedged between blocks.
- Colliders are skipped when the player stands on top of them. When grounded the tolerance is generous (using `MAX_STEP_HEIGHT`) so ramp staircase steps are reliably skipped even on steeper slopes; when airborne the tolerance tightens to prevent clipping.
- Ramp and wedge colliders use a staircase approximation (progressively shorter AABBs, no back wall). Step count is dynamic based on `MAX_STEP_HEIGHT`. Removing the back wall lets players transition smoothly onto adjacent blocks at the ramp's high end; the tallest step still blocks entry from the steep face.
- L-shape colliders decompose into 2 AABBs (horizontal leg + vertical leg) to avoid blocking the empty inner corner.
- Arch colliders decompose into 3 AABBs (2 full-height pillars + top lintel above the opening). Arch opening height is controlled by `thickness` (lintel height in absolute units); defaults to `ah * 0.35` for backward compatibility.
- Cylinder colliders use radial push-out (not AABB). The collider object has `isCylinder: true`, `centerX`, `centerZ`, `radius`, `min.y`, `max.y`. `resolveCollisions3D` (player), `resolveVolumeCollisions3D` (flyers/drone) and `resolveCollisions2D` (editor fly-camera) all handle this before the AABB branch — the radial geometry itself lives in one shared helper (`_cylinderRadialXZ`). Waypoint generation checks cylinder containment via distance-from-center instead of `containsPoint`.
- Sphere shapes use default AABB collision (mesh raycaster handles projectile accuracy).
- `arena.solids` (Mesh array) = ground-height raycasting, bullet raycasting, AI line-of-sight.
- `arena.colliders` (Box3 or cylinder collider array) = movement collision.

### Displacement — never write `position` directly, and that includes the engine

**Nothing** may do `state.position.x += ...` — not abilities, and not `updateFullPhysics` itself. Writing position directly bypasses the collision pass, and once the step exceeds a wall's radius-expanded band, the discrete overlap test in `resolveCollisions3D` never sees the collider and the body lands on the far side.

This is not only a high-speed ability problem. The engine's own walking path open-coded the unsafe write for a long time, and a **sprinting Slicer went through the Training Range's 0.5m lane divider** — no ability involved. Sprint speed (`heroes/_global.json`), the dt clamp (`modeFFA.js`) and each arena's wall thickness are three numbers in three files that nothing knows are coupled; the whole roster sat within 0.025 units of tunnelling. All displacement is therefore substepped, which is correct at **any speed and any dt** and retires that coupling rather than rebalancing it. **If a body ever clips a wall, do not fix it by lowering a constant.**

`physics.js` exposes substepped movers over a private core. Which one depends on how the body relates to the ground:

| Call this | When | What it writes |
|---|---|---|
| `movePlayerWithCollisions(state, dx, dz, arena)` | you are moving a **player or bot** (walks the ground: step-up, gravity via the tick) | `position.x`, `position.z`, `feetY`, **and** `position.y` |
| `moveWithCollisions(state, dx, dz, arena)` | you are horizontally displacing a **grounded non-player** (a knocked/pulled deployable) | `position.x`, `position.z`, `feetY` — **never** `position.y` |
| `moveVolumeWithCollisions(body, dt, arena)` | you are flying a **volumetric body that owns its own y** (the Drone Pilot's drone; any flyer) — integrates `body.velocity` | `position.{x,y,z}`, zeroes `velocity` on contact |

The walker/non-player split exists because *how `position.y` relates to `feetY` is an entity convention, not a fact about geometry*. A player's origin rides `EYE_HEIGHT` above their feet; a Command Center's does not. The horizontal mover therefore contains no code path that writes `position.y` at all — so it is structurally incapable of snapping a building to head height. A **flyer** is a third case: it owns its `y` outright and collides symmetrically in 3D (tops and undersides), so it uses `moveVolumeWithCollisions` → `resolveVolumeCollisions3D`, the volumetric resolver. That resolver and the player's `resolveCollisions3D` share ONE set of per-collider geometry primitives (`_obbToLocalXZ` / `_applyOBBWorldPush` / `_cylinderRadialXZ`) — only the resolution *policy* (a walker steps up ramps; a flyer does not) differs. This is why the drone can no longer be born missing a collider shape: before, it hand-rolled its own box+OBB push-out in `abilities.js` and silently omitted cylinders, so it flew through `Tower.json`'s pillars. The collision math has one home.

**Each mover refuses the body it cannot correctly move — both directions.**

| hand this | to this | and you get |
|---|---|---|
| a player | `moveWithCollisions` | **throws** — the generic mover won't restore the eye origin, so the player's `position.y` would be stale for the rest of the frame |
| a non-player | `movePlayerWithCollisions` | **throws** — the player mover snaps the origin to `feetY + EYE_HEIGHT`, which levitates a Command Center and **NaNs** anything with no `feetY` at all |
| a player with a non-numeric `feetY` | `movePlayerWithCollisions` | **throws** — it is a player, but `feetY + EYE_HEIGHT` is still `NaN`. The LAN path writes `entity.feetY = sp.feetY` straight off the wire, so a malformed packet lands here |
| a player | `moveVolumeWithCollisions` | **throws** — a player walks (ground detection, step-up) and must not be flown with no ground rules |

Player bodies declare themselves with `this.isPlayerBody = true` (set once, in the `Player` constructor — every player body in the game is a `Player`, including bots: a `TrainingBot` registers its **inner** `Player` as the entity, not the wrapper). Guards key on that declared field rather than `instanceof window.Player`, which is `undefined` in Node and would silently never fire in the only environment that tests it.

**The second guard exists because for a while only the first one did, and the asymmetry was a live bug.** `getAllHitCandidates()` hands out everything *hittable*, which is a much larger set than everything *movable* — it includes the Training Range's practice targets, which have a `position` and no `feetY`, ever. Grapple filtered its targets with a **blacklist** (`instanceof DeployableEntity`), a practice target is not a deployable, so it sailed through into the player mover and `undefined + EYE_HEIGHT` wrote `NaN`. Grapple one and it silently vanished — no throw, no console error. **A blacklist can only exclude the things its author thought of.** The fix was not to also exclude practice targets; it was to make the whole class unwritable from both ends, so the grappleable turret nobody has added yet is already covered.

> **A guard built from a bug protects against that bug. A guard built from a contract protects against the ones you haven't met.**

Both public movers delegate to a private, unexported substepped core. The core carries no guard — it is the geometry, and `movePlayerWithCollisions` legitimately calls it *with* a player, so guarding the core would make the one function using it correctly throw on every dash. The guard belongs on the public boundary, not on the shared primitive.

**A guard is a last line, not a filter.** An ability must still choose its targets positively — grapple whitelists `instanceof window.Player` — because a throw inside an ability's `onTick` is *caught* by the mode tick (`modeFFA.js`) but never lets the effect expire (`ae.remaining -= dt` runs after `onTick`), so it throws every frame and trips the consecutive-error abort. **The mover's job is to make a bad call loud; the caller's job is not to make it.** See `tests/physics-collision.test.js` ("the y-contract") and `tests/physics-walking.test.js` (tunnelling, and the guard in both directions) for the executable versions of these rules.

### Physics Constants (`physics.js`)

GROUND_Y, GRAVITY, JUMP_VELOCITY, EYE_HEIGHT, MAX_STEP_HEIGHT, PLAYER_RADIUS.

`PLAYER_RADIUS` is the single authoritative player radius. Spawn allocators and map validators must **not** copy the number — call `isPointClear(x, z, feetY, arena)` and let the engine answer. It builds a probe player and runs the real resolver, so it cannot drift from the engine's own idea of "solid."

## Combat (physics-related)

Combat uses visible traveling projectiles by default, with hitscan as a fallback when `projectileSpeed` is 0/null. Player hitboxes are **segmented shapes** (head/torso/legs) supporting box, sphere, cylinder, and capsule shape types, with per-segment damage multipliers (configured in each hero's JSON). `sharedFireWeapon()` in `projectiles.js` is the single entry point for all weapon firing across all modes. `testHitSegments()` dispatches ray intersection by shape type. `updateProjectiles(dt)` must be called each frame by the active game mode to advance live projectiles.

## Tick Ordering Requirement

Each game mode's tick function must update ALL entity physics and call `_syncMeshPosition()` BEFORE `handlePlayerShooting()`/`sharedFireWeapon()` and `updateProjectiles(dt)`. This ensures hitboxes are at their current-frame positions when tested by rays and projectiles. If entities update after projectile testing, hitboxes lag one frame behind the visual mesh. After all updates, call `if (window.devShowHitboxes && window.updateHitboxVisuals) window.updateHitboxVisuals();` to keep debug wireframes in sync.

## Arena Files

| File | Purpose |
|------|---------|
| `arenaBuilder.js` | Shared helpers: `arenaAddSolidBox()`, `arenaAddFloor()`, `arenaAddPerimeterWalls()`, `arenaAddTrees()`. Shared tree materials in `ARENA_TREE_MATERIALS`. Uses `GROUND_Y` from physics.js. |
| `arenaCompetitive.js` | Competitive arena. `buildPaintballArenaSymmetric()` returns `{group, colliders, solids, waypoints, spawns: {A, B}}`. Z-symmetric cover, AI waypoint graph, gold spawn rings, scenery trees. |
| `arenaTraining.js` | Training range. `buildTrainingRangeArena()` returns `{group, colliders, solids, spawns, targetPositions, botPatrolPaths}`. Shooting lanes at varying distances, open field with cover, and bot patrol routes. |
| `mapFormat.js` | Map data serialization and arena construction from JSON. Exports: `buildArenaFromMap(mapData)`, `getDefaultMapData()`, `normalizeSpawns(spawns)`, `saveMapToServer(name, mapData)`, `deleteMapFromServer(name)`, `fetchMapList()`, `fetchMapData(name)`, `recalcNextMirrorPairId(mapData)`, `computeColliderForMesh(mesh)`. Supports 7 shape types (box, cylinder, sphere, ramp, wedge, lshape, arch) with shape-accurate colliders. Legacy `halfCylinder` objects are auto-converted to `cylinder` on load. Array-based spawn format with team assignment; `normalizeSpawns` converts old `{A,B}` format. `buildArenaFromMap` returns both `spawns: {A, B}` (backward compat) and `spawnsList` (full array). Auto-waypoints: 7-unit grid + 3 explicit waypoints per ramp/wedge (base, on-slope, past-top) so AI can path up ramps. |
| `mapEditor.js` | Visual map editor (Electron-only). Fly camera, place/select/move/resize/rotate/delete 7 shape types. Z/X/Quad mirror modes, multi-select (Shift+click, Ctrl+A), copy/paste (Ctrl+C/V), flexible spawn placement, arena boundary visualization, undo/redo, save/load, player-mode preview. |
| `mapSchema.js` | **Map validation.** `validateMap(mapData)` -> `{errors, warnings}`; also owns `normalizeSpawns()` (mapFormat delegates to it) and `collidersForObject()`. No THREE, no DOM — so `validate.js` can `require()` it and gate every map in `maps/` during tier-1, in under a second with no browser. Must load **before** `mapFormat.js` and **after** `physics.js`. |

### Map validation — what stops a spawn shipping inside a wall

Maps used to ship broken: an empty `spawns.ffa` array sent the game to a hardcoded
fallback spawn that sat inside solid geometry, and four spawn points on an eight-player
map meant two players materialised on the same point. Nothing checked either. `mapSchema.js`
now does, and `validate.js --tier1` fails on any map in `maps/` that violates it — no
browser, so it runs on every change.

It detects empty spawn-mode arrays, spawns out of bounds / below the floor / **inside a
collider**, spawns closer than 2m to each other (players spawn inside one another), fewer
spawns than the map's declared `maxPlayers`, `supportedModes` naming a mode with no spawns,
unknown object types, malformed position/size, and duplicate object ids.

**The rule that matters, and the one to preserve:** mapSchema does **not** decide what is
solid. It calls `isPointClear()` (see the physics constants section above). It owns no
player radius, no eye height, no floor constant, and no collision predicate — it deliberately
has nowhere for those to live, because it once carried its own copy of the player radius
(`0.3`, read out of a since-deleted fallback in `physics.js`, against the engine's real
`0.5`). That left a 0.2m ring around every collider where validation said CLEAR and the
engine said EMBEDDED, and it shipped green. **A validator that certifies the bug it exists
to catch is worse than no validator.** `validate.js` enforces this structurally: it spies on
`isPointClear` and fails if `validateMap` never calls it, and it rejects the source outright
if `mapSchema.js` re-declares an engine constant — so a re-introduced copy fails the build
even when the number in it is correct.

The one thing mapSchema **does** re-derive is collider geometry (`collidersForObject`),
because the real builder (`computeColliderForMesh`) needs a THREE mesh and cannot run in
Node. That copy is pinned by a tier-2 parity test which builds every arena in a real browser
through the real builder and compares them collider-for-collider. If you change collider
math in `mapFormat.js`, change it in `mapSchema.js` too — the parity test will tell you.
