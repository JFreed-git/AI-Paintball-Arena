# Task 059: FFA spawn assignment — stop two players spawning on the same point

## Assigned To
worker-1 (after task 049 — same file, sequential)

## Standing rules (read .agent-hub/pinned.md)
- **Branch base: `wip/uncommitted-2026-07-13`**. **NO MERGES** to `testing-new-ai-hub`/`main`.
- Use `ce-work`. Test what you change. Report `done` in `#main` naming your branch.

Branch: `worker-1/task-059`

## Context
**The operator reports this from live play: "in FFA players could spawn in the same spawn as
each other off of start."** It WAS identified in review — worker-7's task-044 C2 — but the
runtime half was deliberately scoped out of task 048, so it is currently unassigned. This task
closes that gap. The operator has seen this happen, so it is confirmed, not theoretical.

## Root cause (from task-044)
`modeFFA.js:323` assigns spawns **round-robin**: `spawnsFFA[index % len]`, with **no occupancy
check**. The moment player count exceeds spawn count, the modulo wraps and two players are handed
the SAME point. Shipped maps have at most FOUR spawns for any mode — so 8 players spawn two-deep,
and even below that, any wrap collides. Nothing anywhere checks that a spawn is unoccupied.

## Requirements
1. **Never hand the same spawn to two players in the same round.** Assign without replacement
   (shuffle + deal), not `index % len`.
2. **Handle spawns < players explicitly instead of silently wrapping.** Options, your call, but
   the failure must be LOUD not silent: refuse to start with a clear message, or fall back to a
   validated safe-distance offset. Silently stacking players is the bug — do not replace it with
   a different silent behaviour.
3. **Respawn too, not just round start.** Check the respawn path has the same flaw and fix it if so.
4. Verify: start an 8-player FFA on a 4-spawn map. No two players share a point; nobody is
   inside geometry; nobody is inside another player.

## Seam
worker-7 owns the DATA side (task 048 makes `mapSchema.js` detect too-few-spawns; task 060 authors
more spawn points). You own the ASSIGNMENT side in modeFFA.js. Together they close the class.
