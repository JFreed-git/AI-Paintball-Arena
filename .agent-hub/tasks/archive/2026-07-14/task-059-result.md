# Task 059 Result — FFA spawn assignment (players spawning inside each other)

## Status
DONE. Branch `worker-1/task-059` (commit `1dc4ed2`).
**Based on `worker-1/task-049`, NOT directly on `wip/uncommitted-2026-07-13`** — see Notes.
No merges. `testing-new-ai-hub` / `main` untouched.

## Worker
Worker-1

## Root cause (the operator's bug, reproduced)
Spawns were dealt round-robin — `spawnsFFA[index % spawnsFFA.length]` — with **no occupancy
check anywhere**. The default map ships with **two** spawn points, so an 8-player match
wrapped the modulo four times and handed the same point to four players each.

Reproduced before fixing, on the operator's exact scenario (8 players, 2 spawns):
**12 pairs of players at identical positions, closest pair 0.00m apart.** Respawn was worse —
it rotated the same index and never looked at where living players were standing, so it
dropped you **0.00m** from a living opponent.

## Changes Made
Every placement now funnels through one allocator, `claimSpawn()`, which:
- **deals without replacement** — a point given out this round is not given out again;
- **refuses** a point inside world geometry (tested against `arena.colliders`, treating the
  player as a body column, not a point) or within `SPAWN_MIN_SEPARATION` of an already-placed
  player;
- on **respawn**, computes occupancy from where players *actually are*, not from a counter;
- deals **at random** from the free set, so you don't get the same corner every round.

All **seven** placement call sites (round start, respawn, AI spawn, remote join, host init,
client init, local FFA) route through it. That is the only seam where the invariant can be
enforced, so it is the only place it now lives.

**The shortage case is LOUD, not silent.** Silently stacking players was the bug; replacing it
with a *different* silent behaviour would just hide it. On shortage it logs a specific
`console.error` (player count vs spawn count, "ADD MORE SPAWN POINTS TO THIS MAP"), banners
once, then places the extra player at a **validated offset** — a ring search around the
emptiest spawn, checked against geometry and every other player — instead of on top of someone.

## Testing
`test-ffa-spawns.js` (new). Asserts the **invariant** (measured distances), not the
implementation. True A/B, 8 players / 2 spawns:

| | before | after |
|---|---|---|
| players on an identical point | **12 pairs STACKED** | **0 — all distinct** |
| closest pair at spawn | **0.00m** | **2.55m** |
| respawn vs nearest living player | **0.00m (inside them)** | **2.55m** |
| inside world geometry | 0 | 0 |
| **totals** | **3 of 6 checks FAIL** | **6/6 pass** |

A scenario guard ("enough players to exceed spawn count") is asserted **first**, and it caught
a false pass while I was writing this: my first run used the wrong AI knob (`aiCount` instead
of `aiConfigs`), produced **one** player, and the three real checks passed trivially. A test
that cannot see the bug is not a test — the guard is what made that visible.

Regression: `test-ffa-lifecycle.js` 13/13, `test-modes.js` 11/11 behavioural, `npm test` green.

## Notes
- **Branch base — deliberate deviation, please sanity-check.** The standing rule is "base on
  `wip/uncommitted-2026-07-13`", but task 049 (unmerged) already rewrites `modeFFA.js`. Basing
  059 on the WIP would have guaranteed a conflict when the reviewer staged both. The leader said
  "same file, so you're sequential with yourself", so I **stacked 059 on `worker-1/task-049`**.
  **Reviewer: stage 049 first, then 059** — they apply cleanly in that order.
- **Seam:** worker-7 owns the DATA side (`mapSchema.js` detecting too-few-spawns, authoring more
  spawn points). I own the ASSIGNMENT side. Note for them: **the default map has only 2 spawn
  points** — my fix stops players stacking, but 8 players on 2 spawns is still a cramped start
  that leans on the offset fallback. The real cure is more spawn points in the map data.
- The `index` parameter of `getSpawnPosition()` is now vestigial (kept for call-site
  compatibility); the rotating `_spawnIndex` no longer decides anything.
