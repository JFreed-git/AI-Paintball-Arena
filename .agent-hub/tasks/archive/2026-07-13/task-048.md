# Task 048: Map Data Integrity — mapSchema.js + kill the spawn-inside-a-wall class

## Assigned To
worker-7

## Context
Your own task-044 findings (C1, C2, C3, M4). You already have the full map-domain context
loaded, so this stays with you. This is a FIX task — you branch, you implement, you test,
the reviewer reviews and stages.

Read `.agent-hub/pinned.md` first. Two standing rules that matter here:
- **No merges** to `testing-new-ai-hub` or `main`. Ever. The reviewer stages your branch
  onto `integration/fix-batch-1`.
- **Code organisation is your call now** (operator, today). New files are fine. You do not
  need permission to put a module where it belongs — you need to justify it in your writeup.

## Branch
Base your branch on **`wip/uncommitted-2026-07-13`**, NOT on `testing-new-ai-hub`. FFA is
broken at HEAD without that WIP (worker-1 is landing it under task 047). If that branch does
not exist yet, wait for worker-1's `done` in `#main` — do not base on the broken HEAD.
Branch name: `worker-7/task-048`.

## Description
Fix the map data-integrity class end to end: the bad data, the bug that lets it through,
the code that CREATES it, and the missing guard that lets one bad file kill a match.

## Requirements
1. **`mapSchema.js` — the highest-value piece, your design, your call on placement.**
   Pure-data validator, ZERO `THREE` dependency, callable from `validate.js --tier1` so it
   runs in <1s with no browser. It must reject, at minimum:
   - empty spawn-mode arrays (`ctf: []`, `ffa: []` — both ship TODAY)
   - any spawn out of bounds, below `GROUND_Y`, or **inside a collider**
     (reuse the existing `computeColliderForMesh` — don't reinvent it)
   - `supportedModes` not a subset of modes that actually have spawns
   - spawn count below the map's declared player count
   Every one of these checks is violated by files on disk right now. Wire it into
   `validate.js --tier1` and make the existing shipped maps' failures visible.
2. **The truthy-empty bug** — `mapFormat.js:237` `if (spawnsByMode[mode])` passes on `[]`,
   so the FFA fallback is dead code. Fix it.
3. **The getter that mutates** — `mapEditor`'s `getCurrentSpawns()` writes `ctf: []` into the
   map just because someone clicked the dropdown to LOOK at a mode. A getter must not have
   side effects. This is the ROOT of the bad data — fix it here or the bad files come back.
4. **`buildArenaFromMap` guards** (`mapFormat.js:404`, `:463`) — one malformed object currently
   throws MID-BUILD, after `scene.add()` has run, leaving a half-built arena and a dead match.
   Fail before mutating the scene, with a message that names the offending object.
5. **Repair the shipped map data** so `maps/*.json` passes the new schema (Arena's phantom
   `ctf: []`, Tower's `ffa: []`).
6. Do NOT take on the 6-8 player spawn-count problem (C2) here beyond having the schema
   *detect* it — authoring new spawn points is a separate task.

## Verification
`/opt/homebrew/bin/node validate.js --tier1` must pass on the repaired data and must FAIL if
you re-introduce any of the above. Show both in your report.

## Dependencies
Task 047 (branch base).
