# Task 048 Result — Map Data Integrity: mapSchema.js + kill the spawn-inside-a-wall class

## Status
**DONE — tests green.** Ready for review.

## Worker
worker-7

## Branch
**`worker-7/task-048`** — commit `661bf27`, based on **`wip/uncommitted-2026-07-13`** (`f93f223`),
per the task's base requirement. `testing-new-ai-hub` and `main` untouched. Not merged anywhere.

> **Note for the reviewer on the base:** I branched from `wip/uncommitted-2026-07-13` at `f93f223`
> (worker-1's WIP-preservation commit). Worker-1's *separate* `update3DHealthBar` guard commit was
> still uncommitted when I cut, so it is **not** in my branch. There is **zero file overlap** —
> I do not touch `modeFFA.js` (verified against the commit) — so both stack onto
> `integration/fix-batch-1` cleanly in either order.

## Changes Made

### 1. `mapSchema.js` — NEW FILE (572 lines), the highest-value piece
Pure-data map validator with **zero THREE dependency**, so `validate.js` can `require()` it and
check every map in **tier-1 (<1s, no browser)**. Dual-exported (`window.MapSchema` + `module.exports`)
per the project's IIFE/`window.*` convention.

**Placement justification** (the operator's new "put code where it makes sense" guidance): this had
to be a new file, and it had to be free of THREE. The entire point is that Node can run it without a
browser — that is what turns "spawns are undertested" into "spawns are checked on every `npm test`."
Putting it inside `mapFormat.js` (which is THREE-coupled) would have made it un-`require()`-able and
defeated the purpose.

It detects:
- **empty spawn-mode arrays** (`ctf: []`, `ffa: []` — both shipped)
- spawns **out of arena bounds**, **below `GROUND_Y`**, or **inside a collider** (named)
- `supportedModes` not backed by modes that actually have spawns
- spawn count below the declared `maxPlayers`
- unknown object types, malformed position/size, duplicate object/spawn ids

**The inside-a-collider check mirrors the engine, it doesn't guess.** It reuses the exact band logic
from `physics.js` `resolveCollisions2D` — standable surfaces don't block, the collider must overlap
the body band `[feet+0.2, feet+EYE_HEIGHT+0.2]`, XZ expanded by the player radius — so the validator
agrees with what the game actually does.

### 2. `mapFormat.js` — the truthy-empty bug + build guards
- `getMapSpawnsForMode` (`:237`) and `getMapMaxPlayers` (`:220`) tested **truthiness**; `[]` is
  truthy, so the `ffa` fallback was **dead code**. Now tests `.length`.
- `normalizeSpawns` now **delegates to mapSchema** (it was duplicated logic) and **drops empty mode
  arrays**. That kills the *lobby* half of the bug at the source: consumers derive the mode list from
  `Object.keys(normalizeSpawns(...))`, so a phantom `ctf: []` was being advertised as playable.
  **This fixed `menuNavigation.js` without touching it** (worker-5's file).
- `buildArenaFromMap` now **fails before mutating the scene** (it used to throw mid-build *after*
  `scene.add()` had run, leaving a half-built arena and a dead match), names the offending object,
  and **skips individual bad objects with a warning** rather than killing the whole arena. Unknown
  types are no longer a silent drop.

### 3. `mapEditor.js` — the ROOT CAUSE
`getCurrentSpawns()` auto-created `mapData.spawns[mode] = []` **as a side effect of reading**, and
`switchSpawnMode()` calls it — so **merely clicking the dropdown to LOOK at CTF permanently wrote
`ctf: []` into the map**, and Save persisted it. That is how the bad data got on disk.
- The getter is now **read-only**. Adds go through a new explicit `getOrCreateCurrentSpawns()`
  (2 call sites: `placeSpawnAt`, mirror-partner creation).
- Save now **prunes empty spawn modes** (deleting the last spawn of a mode also leaves one behind)
  and **warns on a map that fails validation** (warns, doesn't block — the author may be mid-edit;
  tier-1 is the hard gate).

### 4. `maps/` — repaired the shipped data
Removed the phantom `Arena.json` `"ctf": []` and `Tower.json` `"ffa": []`. **No spawns invented** —
the 6-8 player shortfall is *detected* (8 warnings) and left for a separate authoring task, per the
task's scope boundary. The diff is surgical: 1 insertion, 3 deletions, only the two keys.

### 5. `validate.js` — wired in, plus a guard against my own validator lying
- `mapSchema.validateMap()` now runs over every `maps/*.json` in tier-1.
- Added a **warnings channel** (non-fatal). The 6-8 player shortfall is a known gap, not a
  regression, so it warns rather than failing the build.
- **Collider parity check (tier-2).** `mapSchema`'s collider math is a *port* of
  `computeColliderForMesh`. If that port ever drifts, the tier-1 spawn check **silently starts
  lying** — passing maps whose spawns are actually buried in a wall. So tier-2 now runs *both*
  implementations against every object in every shipped map in a real browser and fails on any
  disagreement. This is the single most important safeguard in the change.

### 6. `build.js` — production would have shipped broken
`mapSchema.js` was **absent from the bundle list and tier-1 still passed**, because the script-order
check only verifies *order*, not *membership* (worker-8's H2 finding, hit live). Since `mapFormat`
now depends on `mapSchema`, the production bundle would have shipped a broken `mapFormat`. Added.

## Testing

**`npm test` — green (tier-1 + tier-2 Puppeteer):**
```
  JSON configs: 12 files checked OK
  Script order: build.js vs index.html vs dev.html OK
  Cross-module refs: window.* export/call analysis OK
  Hero brawler/dronePilot/mage/marksman/slicer: fire + abilities OK
  Exit cleanup: scene objects OK / overlays OK
  Collider parity: 208 objects, mapSchema == mapFormat OK
  All checks passed in 10.4s (8 warning(s))
```

**Required verification — tier-1 PASSES on repaired data, and FAILS on each reintroduced violation:**

| Reintroduced violation | tier-1 result |
|---|---|
| `"ctf": []` back in Arena.json (the original shipped bug) | **FAILS** — `spawns.ctf is an empty array …` |
| A spawn moved inside solid geometry | **FAILS** — `Spawn spawn_7 (ffa) at [0, -10] is inside obj_55 — a player spawning here is embedded in solid geometry` |
| `supportedModes: ["tdm","ctf"]` with no ctf spawns | **FAILS** — `supportedModes declares "ctf" but that mode has no spawns` |
| Duplicate object id + malformed position + unknown type | **FAILS** — all three reported |

**The validator is not vacuous — proof it independently rediscovers the original bug.** I fed it the
game's own hardcoded fallback spawns `(0,0,±10)` and it caught, unprompted:
```
  Arena.json:  Spawn fallbackA is inside obj_55   |  fallbackB is inside obj_56
  Tower.json:  Spawn fallbackA is inside obj_2    |  fallbackB is inside obj_2
```
Negative controls stay clean: a spawn in open space is not flagged; out-of-bounds and
buried-in-perimeter-wall are both caught.

**The parity guard is not vacuous either.** I injected a deliberate 5cm error into `mapSchema`'s box
collider math: tier-2 caught **156 mismatches across 208 objects** and failed the build. Reverted, back
to green.

## Notes

### Two things I found while testing that are worth the leader's attention

1. **`npm test` silently tests a stale `bundle.min.js` if one exists.** `server.js` auto-detects the
   production bundle and serves it *instead of* the source files, so tier-2 Puppeteer was testing the
   **bundle, not my edits**. My first parity run "passed" against injected drift because of this — it
   was loading stale bundled code. I only caught it because I insisted on proving the guard could fail.
   **Any worker who has run `node build.js` in their worktree is now running tier-2 against the bundle,
   not their source.** This is adjacent to worker-8's H3 and I think it's worse than it looked: it
   doesn't just leave the bundle untested, it can make `npm test` *lie about the source*. I removed the
   artifact from my worktree; it's gitignored so it never entered the diff.

2. **`.gitignore` has `node_modules/` with a trailing slash**, which ignores *directories* only. Git
   worktrees don't share `node_modules`, so anyone who symlinks it in (needed to run `npm test` or
   `build.js` at all) gets an **untracked symlink that `git add -A` would happily commit**. I removed
   mine before committing. Suggest changing the pattern to `node_modules`.

### Scope
- Did **not** touch `modeFFA.js` (worker-1 owns it) — verified against the commit.
- Did **not** take on the 6-8 player spawn authoring (C2) beyond detection, per the task's boundary.
  The schema now *reports* it: every shipped map warns, and `training-range` has just 1 spawn.
  **Whoever authors those spawns now has a validator that will tell them if they land one in a wall.**
- The `mapGeometry.js` consolidation (my task-044 H1 / three drifted shape builders) is the leader's
  task 049 — not started.
