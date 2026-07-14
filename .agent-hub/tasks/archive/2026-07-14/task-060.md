# Task 060: Author enough spawn points for 6-8 player arenas

## Assigned To
worker-7 (after task 048)

## Standing rules (read .agent-hub/pinned.md)
- **Branch base: `wip/uncommitted-2026-07-13`**. **NO MERGES** to `testing-new-ai-hub`/`main`.
- Use `ce-work`. Report `done` in `#main` naming your branch.

Branch: `worker-7/task-060`

## Context
Your own task-044 C2, now confirmed by the operator from live play ("in FFA players could spawn in
the same spawn as each other off of start"). Task 048 makes the schema DETECT the problem; task 059
(worker-1) fixes the ASSIGNMENT logic. This task fixes the DATA: there simply aren't enough spawns.
Measured in your review: **the most spawns any shipped map has for any mode is FOUR.**

The operator's roadmap wants 6-8 player FFA. Today the data cannot support it.

## Requirements
1. Author enough spawn points per map to support its declared player count — and make the declared
   count honest (a map that can't hold 8 shouldn't claim to).
2. Every new spawn must PASS the `mapSchema.js` validator you wrote in task 048: in-bounds, above
   `GROUND_Y`, not inside any collider, and not stacked on another spawn.
3. Spread them — spawns that are technically valid but all in one corner make for a bad match, and
   the operator plays this game. Use your judgement on sightlines and distance; you have the arena
   geometry loaded.
4. Verify with `validate.js --tier1` (your own checks) AND by starting an 8-player FFA.
