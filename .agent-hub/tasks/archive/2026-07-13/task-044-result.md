# Task 044 Result — Code Review: Map Editor, Map Format & Interaction Engine

## Status
**DONE — review-only.** No branch, no commits, no fixes (per batch rules).

## Worker
worker-7

## Changes Made
**None.** This was a review-only task. No files were modified.

## Method
Ran `compound-engineering:ce-code-review` (`mode:agent`) scoped to the domain files as
whole-file review (not the working diff). 10 reviewers dispatched, 9 returned:
correctness, adversarial, api-contract, performance, reliability, maintainability,
testing, project-standards, architecture-strategist. The security reviewer died on an API
error mid-run; I verified its core question (map-name path traversal) directly myself —
**it is clean**, see "Clean areas" below.

Every headline finding below was **independently re-verified by me** against the real
files and the real map data (arithmetic run over `maps/*.json`), not taken on a
reviewer's word. Line numbers verified.

Artifacts: `/tmp/compound-engineering/ce-code-review/20260713-191744-c6ecc9d3/`

## Findings

**Counts: 3 CRITICAL · 5 HIGH · 9 MEDIUM · 5 LOW**

---

### CRITICAL

#### C1. Empty spawn array is truthy → players spawn **inside solid geometry**. Reachable from the lobby today.
**`mapFormat.js:237`** (and the same bug at `mapFormat.js:220`)

```js
if (spawnsByMode[mode]) return spawnsByMode[mode];   // [] is truthy → returns []
if (spawnsByMode.ffa) return spawnsByMode.ffa;       // fallback NEVER reached
```

An empty array is truthy, so the `ffa` fallback on the next line is dead whenever a mode
key exists but is empty. Flagged independently by 4 reviewers; I traced and confirmed the
whole chain end-to-end:

1. `maps/Arena.json` ships **`spawns.ctf: []`** and has **no `supportedModes` field**.
   (`maps/Tower.json` likewise ships `spawns.ffa: []`.)
2. `menuNavigation.js:286` derives the mode list as `Object.keys(normalizeSpawns(spawns))`
   when `supportedModes` is absent — `Object.keys` happily includes the **empty** `ctf`.
   `menuNavigation.js:377` then puts CTF in the lobby's mode dropdown. **It is selectable.**
3. `getMapSpawnsForMode(Arena, 'ctf')` returns `[]` (the bug above).
4. `buildArenaFromMap` (`mapFormat.js:556-557`) falls back to two hardcoded spawn points:
   `spawnA = (0,0,-10)`, `spawnB = (0,0,10)`. The loop that would overwrite them never runs.
5. I ran the containment math against the shipped map data:
   - **Arena.json**: `(0,0,-10)` is **inside `obj_55`** (box, pos `[0,0,-10.5]`, size `[12.5,4,2]`).
     `(0,0,10)` is **inside `obj_56`**. Both spawns are buried in solid boxes.
   - **Tower.json**: both fallback points are **inside cylinders `obj_2`/`obj_3`** (radius 12,
     height 37, centered at origin — the spawns are 10 units out, under 37m of solid).

**Why it's critical:** pick Arena + CTF in the lobby and every player spawns inside a wall.
Compounding it, **CTF is not an implemented game mode at all** — `modeFFA.js` only handles
`ffa` and `tdm`; `ctf` exists solely as a spawn-mode string in `mapEditor.js:122`. The lobby
offers a mode that does not exist, on spawns that do not exist, landing players inside geometry.

**Fix:** test `.length`, not truthiness, at `mapFormat.js:237` and `:220`. Strip empty mode
keys on save (see M4 for the root cause that creates them). Do not derive `supportedModes`
from empty keys.

#### C2. There is **no spawn validation anywhere** in the pipeline — and this structurally blocks the 6-8 player goal.
**`mapFormat.js:551`** (build), **`mapEditor.js:3081`** (save)

Nothing — not the editor on save, not the format on load, not `validate.js`, not the game
mode — ever checks that a spawn is:
- inside the arena bounds · above the floor · **not inside a collider** · non-overlapping
  with another spawn · **present in sufficient number for the player count**

The format module's own header has known this since it was written (`mapFormat.js:23-25`):
```
 * TODO (future):
 *   - Map validation (ensure spawns exist, arena is enclosed, etc.)
 *   - Map versioning (handle format changes gracefully)
```

**Direct measurement against the 6-8 player target:** the **most spawns any shipped map has
for any mode is 4**. `getMapMaxPlayers` (`mapFormat.js:216`) *derives* the cap from however
many spawns happen to exist, floored at 2 — so a thin map silently reports a small lobby
instead of erroring. And `modeFFA.js:323` assigns spawns round-robin:
```js
return state.spawnsFFA[index % state.spawnsFFA.length].position.clone();
```
**8 players on a 4-spawn map = two players stacked on every spawn point.** There is no
occupancy check, no minimum separation, no error.

The vision's "map spawns are undertested" is an understatement: they are **entirely
unvalidated at every layer**, and every failure mode is silent. Shipping 6-8 player arenas
on this pipeline means shipping players inside each other and inside walls.

**Fix:** a pure-data `validateMap()` (no THREE dependency) called on save, on load, and from
`validate.js --tier1`. See the Architecture Assessment — this is the single highest-value
change in the domain.

#### C3. `buildArenaFromMap` has zero input guards — one malformed object kills the whole arena.
**`mapFormat.js:404`** (`mapData.arena.width` — unguarded), **`mapFormat.js:463-468`** (`obj.position` / `obj.size` — unguarded)

`mapData.arena.*` and every `obj.position[i]` / `obj.size[i]` are dereferenced with no
validation. A map missing `arena`, or a single object with a missing/NaN position, throws a
`TypeError` **mid-build** — after `scene.add(group)` has already run for earlier objects.
The result is a half-built arena and a dead match, not a caught error. None of the three call
sites in `modeFFA.js` (2753, 2934, 3132) wrap it in try/catch.

The exposure is real, not theoretical: `server.js:111` accepts **any JSON body** at
`POST /api/maps/:name` and writes it straight to disk with **no schema check**. A truncated
save or a hand-edited file is enough. Separately, an object with an unknown `type` is
**silently dropped** (`mapFormat.js:534` leaves `mesh` null) — it stays in the file, is saved
back out, and is invisible, non-colliding and unselectable forever.

**Fix:** `validateMapData()` at the top of `buildArenaFromMap`; default `arena`/`objects`/
`spawns`; per-object try/catch so one bad object degrades to a missing block; `console.warn`
on unknown types instead of silent drop.

---

### HIGH

#### H1. Every map thumbnail has been rendering wrong since the file was written.
**`mapThumbnail.js:144`**
```js
var pos = obj.position || [0, 0];
var x = pos[0] || 0;
var z = pos[1] || 0;      // ← pos[1] is Y (elevation). Z is pos[2].
```
Positions are `[x, y, z]` everywhere else in the codebase. Nearly every object has `y === 0`
(50 of 58 in Arena.json), so **every object collapses onto the line z=0** and every thumbnail
on the map-select screen is garbage. Confidence 100, flagged by 4 reviewers, verified.
This ships in `bundle.min.js`. One-character class of fix: `pos[2]`.

#### H2. The editor allocates a fresh GPU geometry + material on **every mousemove** and disposes nothing, ever.
**`mapEditor.js:1787`** (`rebuildSingleObject`)

`grep -c "dispose()" mapEditor.js` → **0**. Not one disposal call in 3312 lines.
`rebuildSingleObject` removes the old mesh and builds a brand-new `BufferGeometry` +
material — and it is called from the drag handler (`mapEditor.js:2950`) on **every mousemove
event, for every selected object**. Three.js only frees GPU memory on explicit `dispose()`.
Select-all on a 70-object map and drag for a few seconds and you have leaked thousands of GPU
buffers. This is why the editor "gets slow."
**Fix:** during a pure translate, set `mesh.position` instead of rebuilding geometry (the
spawn/target/bot drag paths already do exactly this). Add a `disposeMesh()` helper.

#### H3. Arena teardown leaks the entire map on every load / undo / redo / new / settings-apply.
**`mapEditor.js:518`** (`clearSceneArena`), **`mapEditor.js:2176`** (`removeObjectEntry`)

`clearSceneArena` removes the arena group from the scene without traversing it — every
object, all four walls, all ~30 trees leak, on **every one of those actions**. `removeObjectEntry`
likewise removes a deleted object's mesh without disposing it. The irony: `mapThumbnail.js:222-233`
already has a correct `disposeScene` traversal helper that could be lifted verbatim.

#### H4. Selecting an object pushes an undo state and silently destroys the redo stack.
**`mapEditor.js:2790`**

`pushUndo()` is called on plain selection (2756/2764/2778/2790), and `pushUndo` sets
`redoStack = []`. Consequences, all confirmed at confidence 100:
- Undo, then click anything → **redo is gone**.
- The first Ctrl+Z after any click is a visible **no-op** (it undoes the selection snapshot).
- `MAX_UNDO = 50`, so 50 clicks **evict all real edit history**.

Selection is not a mutation and must not be undoable. **Fix:** snapshot lazily — stash on
mousedown, commit on the first actual mutation.

#### H5. CTF is offered in the lobby but is not an implemented game mode.
**`mapEditor.js:122`** (`SPAWN_MODES = ['ffa', 'tdm', 'ctf']`), **`menuNavigation.js:377`**

`ctf` appears **only** as a string in the map editor's spawn-mode list and settings
checkboxes. `modeFFA.js` implements `ffa` and `tdm` and nothing else. But because the editor
writes `ctf` spawn keys and `supportedModes`, and the lobby derives its mode dropdown from
those keys, **CTF reaches the player-facing mode selector**. Selecting it runs a mode that
doesn't exist, with the C1 spawn bug on top. Either implement CTF or remove it from
`SPAWN_MODES` and the settings UI.

---

### MEDIUM

#### M1. `getGroundPoint` returns a zeroed vector instead of null on a missed ray → objects placed at world origin.
**`mapEditor.js:2446`** — `raycaster.ray.intersectPlane(plane, pt)` returns **null** without
writing to `pt` when the ray misses. The code ignores the return value and hands back `pt`
(still `(0,0,0)`), so every `if (gp)` guard downstream passes. Aim the camera above the
horizon and click: the object/spawn/target/bot is placed at world origin. Confidence 100.

#### M2. Late-resolving `fetchMapData` writes into a torn-down editor.
**`mapEditor.js:463`** (and `:3116`) — neither async callback re-checks `editorActive`. Open
the editor, load a map, close the editor before the fetch resolves → the callback injects the
arena group and editor gizmos **into the live game scene**. Fix with an epoch token captured
before the fetch.

#### M3. `version` is written but **never read** — there is no migration path at all.
**`mapFormat.js:136`** writes `version: 1`; **`mapEditor.js:3173`** writes `version: 2`; every
file on disk says `2`. **Nothing anywhere reads `mapData.version`.** The only actual migration
is duck-typed shape-sniffing inside `normalizeSpawns` (`mapFormat.js:197`). The format is still
evolving and has no versioning — that is a live risk, not a cosmetic one.

#### M4. The editor's spawn *getter* mutates the document — this is what created the C1 data.
**`mapEditor.js:347-351`** — `getCurrentSpawns()` auto-vivifies `mapData.spawns[mode] = []` as a
side effect of *reading*. It is called from `switchSpawnMode` (`:626`), so **merely clicking the
spawn-mode dropdown to look at CTF permanently adds `ctf: []` to the map**, and `onSave` writes
it to disk. This is the mechanism that put `ctf: []` into Arena.json and `ffa: []` into Tower.json.
Root cause of C1's data; fix both.

#### M5. `supportedModes` is decorative — written, but enforced nowhere.
**`mapEditor.js:3238`** writes it; `menuNavigation.js:377` reads it to build the dropdown; but
**`buildArenaFromMap` never checks it**. Declaring `supportedModes: ['tdm']` with zero tdm spawns
raises no error; requesting a mode that isn't in the list silently serves ffa spawns.

#### M6. `getMapMaxPlayers` contradicts itself between its two branches.
**`mapFormat.js:216`** — with a mode it ignores `mapData.maxPlayers` and derives from spawn count;
without a mode it prefers `maxPlayers`. `menuNavigation.js:285` uses the no-mode form for the map
card badge and `:363` the mode-aware form for the real cap — so **Arena's card advertises 4P while
selecting CTF caps the lobby at 2**. (`maxPlayers` is also read by two call sites and **written by
nothing** — no editor UI exists for it.)

#### M7. One WebGL context leaked per thumbnail; browsers cap at ~16 and evict the *oldest*.
**`mapThumbnail.js:66`** — a new `WebGLRenderer` per `generateMapThumbnail` call, in a loop over the
map list. `renderer.dispose()` alone does **not** release the GL context; `forceContextLoss()` is
required. On overflow the browser drops the oldest context — **which is the main game renderer**.
Reuse one module-level renderer. (Its `_cache` is also keyed by name and never invalidated, so a
re-saved map shows a stale thumbnail for the rest of the session.)

#### M8. Multi-select drag is unreachable, and shift-drag is unundoable.
**`mapEditor.js:2791`** — a plain mousedown on an already-selected object calls `selectObject()`,
which begins with `deselectAll()`. So Ctrl+A then drag **moves exactly one object**. The only path
into the `multiDragStarts` loop is shift-drag, which never calls `pushUndo` — **that move cannot be
undone**.

#### M9. Duplicating a mirror pair / quad group produces a broken group that teleports on the next edit.
**`mapEditor.js:2219`** — duplication preserves the link ids but translates both members, which
breaks the reflection invariant. Source `(10,0,5)` + partner `(10,0,-5)` on axis z duplicates to
`(12,0,7)` / `(12,0,-3)` — not a reflection. The next drag makes `syncMirrorPartner` **jump the
partner to z=-7**. Strip linkage from copies (as the non-linked path already does).

---

### LOW

- **L1.** `_nextSpawnMirrorPairId` / `_nextSpawnQuadGroupId` (`mapEditor.js:247, 271`) are **never
  declared** with `var` — implicit globals, violating the project's IIFE scope-isolation convention
  (CLAUDE.md). They work only in sloppy mode; they'd `ReferenceError` under strict-mode bundling.
- **L2.** `mirrorSelected` pushes an undo snapshot **before** its early-return guards
  (`mapEditor.js:1067, 1106`) — a rejected mirror still clears the redo stack.
- **L3.** `interactionEngine.js:195` reads a `getSnapCenter` option and **never invokes it**; its
  docblock at `:175` promises the behavior. Dead contract.
- **L4.** Dead surface from prior refactors: `updateResizeHandlePositions` (`mapEditor.js:1275`,
  **zero callers**); `thumbnailPath` (`mapThumbnail.js:28`, **read with no writer**); `halfCylinder`
  (a legacy type migrated in **three** separate shape builders, present in **zero** map files — and
  `mapFormat.js:475` **mutates the caller's object** to do it).
- **L5.** Docs drift (CLAUDE.md requires docs stay current): `docs/physics-and-arenas.md:40` omits
  `buildArenaFromMap`'s `mode` parameter and the `getMapMaxPlayers`/`getMapSpawnsForMode` exports;
  `docs/dev-workbench.md:40` doesn't document `supportedModes` at all.

---

## Clean areas (checked, no findings)

- **Path traversal / arbitrary file write — CLEAN.** I verified this directly after the security
  reviewer crashed. `mapFormat.js:49,60` send the name through `encodeURIComponent`, and
  `server.js:71-73` `sanitizeMapName()` strips everything outside `[a-zA-Z0-9_-]` and caps at 50
  chars, so `../../server` becomes `server` — it cannot escape `maps/`. (Minor, not filed: the
  sanitizer collapses distinct names onto one file, so "my map!" and "mymap" overwrite each other.)
- **No `eval` / `Function` / dynamic code paths** in the domain.
- **No stored-XSS vector** found from map-derived strings into the editor DOM.
- **The map JSON format itself** is sound — flat, diffable, human-editable, no cycles.

## Testing
No code changed, so no tests were run. **What the review says about testing** (this is the
actionable part, given "spawns are undertested"):

`validate.js:236` checks only that `spawns` is a non-empty **object** — never that each per-mode
**array** is non-empty. That single missing assertion is what let `ctf: []` and `ffa: []` ship.
All of the following are **pure arithmetic, no browser, tier-1 (<1s)**, and every one of them is
violated by files on disk **today**:

1. No spawn-mode key maps to an empty array. *(catches C1 immediately)*
2. Every spawn is inside arena bounds, above `GROUND_Y`, and **not inside any collider**
   (`computeColliderForMesh` already exists — reuse it). *(catches C2)*
3. `supportedModes` ⊆ modes-with-≥1-spawn. *(catches M5)*
4. Spawn count ≥ declared max players; spawns pairwise ≥ 2m apart. *(the 6-8 player gate)*
5. Every object has a known `type` and a well-formed 3-element position/size; object ids unique.
6. Puppeteer (tier 2): `buildArenaFromMap` on a malformed map degrades instead of throwing. *(C3)*

Blocker for tier-1 today: `mapFormat.js` is a `window`-coupled IIFE, so Node can't `require()` its
pure logic. That coupling is itself the finding — see the Architecture Assessment.

---

## Architecture Assessment

**Short version: the format is good, the loader is a god-function, the editor's interaction layer
is rotten, and there is no validation seam anywhere between the editor's Save button and the game's
spawn call. That missing seam is not a bug — it is the design flaw, and it is what put players
inside walls.**

### Verdict per module

| Module | Verdict |
|---|---|
| `mapFormat.js` | **In between — targeted refactor.** Good data model, but `buildArenaFromMap` is a 362-line god function doing six jobs. Carve it; don't discard it. |
| `mapEditor.js` | **Structurally rotten in its interaction/rendering layer** (~800 of 3312 lines). Its *domain* logic (mirror/quad symmetry math, undo strategy) is genuinely good. Decompose in place — this is **not** a from-scratch rewrite. |
| `mapThumbnail.js` | **Rotten — rewrite.** 234 lines, and it has **never once rendered a correct thumbnail** (H1). Small enough that rewriting on top of a shared shape factory is cheaper than patching. |
| `interactionEngine.js` | **Fundamentally sound — patch it.** Cleanest file in the domain. Its only problem is that its biggest would-be consumer ignores it. |

### The specific design flaw: there is no map *document*, only a scene the editor reverse-engineers

`buildArenaFromMap` doesn't *build* an arena, it **builds and installs** one — it calls
`scene.add(group)` itself (`mapFormat.js:741`). It cannot be called without side effects. That one
decision cascades:

- The editor can't use it as a pure function, so it calls it (`mapEditor.js:567`) and then **reaches
  into the result to delete meshes it didn't want** (`:569-576`), then **rebuilds its own object model
  by scraping `userData` breadcrumbs off the renderer's mesh array** (`:578-583`). The editor's
  authoritative state is derived from the renderer's internals. There is no interface between them,
  only a shared secret.
- `buildArenaFromMap` also does per-object meshing, collider derivation, spawn resolution, spawn-ring
  *visuals*, **AI waypoint-graph generation** via a raycast grid (`mapFormat.js:582-700`), and
  decorative trees. A *map format* module is doing pathfinding preprocessing. That's a whole subsystem
  in the wrong file.

### Dead layers from prior refactors (the operator's "refactors on refactors" read is correct here)

- **Three independent shape builders that have drifted.** The same 7-branch type switch exists in
  `mapFormat.js:464-532` (game), `mapEditor.js:1128-1197` (editor), `mapThumbnail.js:146-205` (menu).
  They disagree: the thumbnail reads the wrong axis (H1); the arch renders `DoubleSide` in-game but
  not in-editor; the thumbnail draws ramps/wedges/L-shapes/arches as **plain boxes** (an arch you can
  walk through previews as a solid wall). The arch's magic constants are written out **three times**
  (`mapFormat.js:336-337`, `:512-513`, `mapEditor.js:1176-1177`) — change one and colliders silently
  desync from visuals, with no error anywhere.
- **The editor doesn't know where the ground is.** `mapFormat` uses `GROUND_Y`; `mapEditor` references
  it **zero times** and hardcodes `-1` in eleven places. They agree only because `GROUND_Y === -1`.
- **A shared abstraction its main consumer bypasses.** `interactionEngine.createInteractionController`
  / `createOrbitController` are called from exactly one file: `devHeroEditor.js`. `mapEditor.js` uses
  interactionEngine **not at all** — it hand-rolls its own resize handles (`:1218-1385`), raycast
  selection (`:2438-2532`) and drag planes (`:2853-2956`): ~400 lines duplicating
  `interactionEngine.js:179-470`, and duplicating it *worse* (interactionEngine correctly handles the
  camera-looks-along-the-resize-axis degenerate case at `:315-347`; mapEditor's version at `:1297-1332`
  does not). It's not a bad abstraction — it was extracted *for* devHeroEditor and never generalized.
- Plus the zero-caller / never-read surface catalogued in L3 and L4, and the never-read `version` field (M3).
- **Selection is six parallel globals** (`selectedObj`, `selectedObjects`, `selectedSpawnEntry`,
  `selectedTargetEntry`, `selectedBotEntry`, `selectedWaypointIndex`) that every code path must
  remember to coordinate via `deselectAll()`. Miss one and two things are selected at once — which is
  exactly the bug in M8 and in the stale-target-selection case.

### Why patching alone won't hold

Fixing C1 by patching requires touching **four sites in three files** — `getCurrentSpawns` (stop
mutating), `getMapSpawnsForMode` (`.length` not truthiness), `buildArenaFromMap` (don't invent
hardcoded spawns), `menuNavigation` (don't derive modes from empty keys). Four chances to miss one,
and the same class of bug re-enters through whichever you forget. That is the signature of a missing
seam, not a missing line.

### Recommended seams, ordered by value-per-risk

1. **`mapSchema.js` — pure data, zero THREE.** `validate(map) → {errors, warnings}`, `migrate(map)`,
   `defaults()`. Because it has no THREE dependency, **`validate.js --tier1` can run it over
   `maps/*.json` in under a second, no browser.** This is the single highest-value change in the
   domain: it is what stops a spawn-inside-a-cylinder from ever reaching a player again. **Touches
   nothing existing — do this first regardless of what else is decided.**
2. **`mapGeometry.js` — one shape factory** consumed by game, editor **and** thumbnail. Deletes the
   three-way drift, the three-way arch constants, the `GROUND_Y` divergence, and the dead
   `halfCylinder` migration in one move — and fixes the thumbnail as a free side effect.
3. **Make `buildArenaFromMap` pure** (return the group; let the caller `scene.add`) and **extract the
   waypoint generator** to `navmesh.js`, baking waypoints at save time so they aren't regenerated on
   every editor undo.
4. **Then** the editor: one `mapDocument` model (selection becomes one `{kind, ids[]}` value), and swap
   the hand-rolled interaction layer onto `interactionEngine`. This is the only genuinely rewrite-shaped
   piece, and it should be done **last**, on top of seams 1-3.

**Steps 1 and 2 alone — neither of which touches the editor's 3312 lines — retire most of what is
actually wrong here.**

### What is genuinely good and must be kept
An honest assessment names the load-bearing parts. **The map JSON format** (flat, diffable,
human-editable) is the right contract — keep it verbatim. **`normalizeSpawns`** (`mapFormat.js:179-212`)
is the one correct architectural instinct in the domain: a single funnel accepting three historical
shapes and emitting one canonical form — it is exactly the seam a real migration layer should be built
on. **`computeColliderForMesh`**'s *contract* (per-shape colliders decoupled from visuals, already
honored by physics.js and aiOpponent.js) is right and important; clean its guts, don't discard it.
**Whole-document JSON snapshot undo** is crude but cannot desync — for sub-100KB maps that is the
correct engineering call. And **`interactionEngine.js` in its entirety** — it just needs a second client.

### Scale readiness (6-8 player arenas)
**The format scales; the editor and the spawn system do not.** The format will happily describe a
150×150 arena with 400 objects. But: (a) `applyEdgeSnap` (`mapEditor.js:159`) calls
`Box3.setFromObject` — which walks **every vertex** — for **every other object, on every mousemove**;
(b) `rebuildSingleObject` does a full geometry+collider rebuild per selected object per mousemove,
leaking all of it. Ctrl+A + drag on a 300-object map is ~300 geometry rebuilds and ~300 vertex-walks
**per frame**. (c) The AI waypoint grid is regenerated from scratch on every undo/redo/load/settings-apply.
And most decisively, **(d) the spawn system actively prevents the goal**: no shipped map has more than
4 spawns, nothing validates spawn count against player count, and `modeFFA` round-robins — so 8 players
on a 4-spawn map spawn **two-deep on each point**. 6-8 player arenas are not reachable on this pipeline
without seam #1.

## Notes
- **No branch, no commits** — review-only batch, and I did not touch the working tree (which was
  already dirty with other workers' WIP; none of it is in my domain).
- **Cross-seam flags for other workers / the leader:**
  - `menuNavigation.js:286` (worker-5, menus) is the second half of C1 — it derives the lobby's mode
    list from `Object.keys(spawns)`, empty arrays included. The fix needs both halves.
  - `modeFFA.js:323` (worker-1, game modes) round-robins spawns with no occupancy check — the
    stacking half of C2.
  - `server.js:111` (worker-8, server) writes any JSON body to `maps/` with **no schema validation** —
    the exposure that makes C3 reachable. Its *name* sanitizing is fine (I verified); it's the *body*
    that's unchecked.
  - `validate.js:236` (worker-8) — the missing per-mode non-empty spawn assertion.
- Recommended fix-batch order if the leader cuts one: **C1 + M4 together** (one-line fix + the getter
  that creates the bad data), then **the `mapSchema.js` tier-1 validator (C2)**, then **H1** (one-word
  fix, visible win), then the disposal pass (H2/H3).
