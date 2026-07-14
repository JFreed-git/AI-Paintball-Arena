# Task 066: ONE authoritative answer to "is this point solid for a player?"

## Assigned To
worker-3

## Standing rules (read .agent-hub/pinned.md)
- **Branch base:** stack on `worker-3/task-052`. **NO MERGES** to `testing-new-ai-hub`/`main`.
- Use `ce-work`. Report `done` in `#main`. **This one is URGENT — two other tasks are blocked on it.**

Branch: `worker-3/task-066`

## Context
**You proposed this and you're right.** The reviewer has now sent back TWO tasks for the SAME defect —
048 (radius 0.2) and 059 (radius 0.45) — each hardcoding its own copy of a number the engine owns
(`state.radius` = 0.5, `player.js:68`). We are one magic number away from a third review round, and
re-tuning them to 0.5 would just reset the clock: the next person to change the player radius silently
re-breaks both, and a validator that shows green certifies a wall-spawn.

`physics.js` is yours, you have the collision harness and the tests. So you provide the truth and
everyone else consumes it. **This kills the class instead of re-tuning the instance.**

## Requirements
1. Export from `physics.js`:
   - `window.PLAYER_RADIUS` — **the ONE authoritative number.** Nobody copies it again.
   - `window.isPointClear(x, z, feetY, arena)` — true iff a player standing there overlaps no collider.
2. **It must answer with the ENGINE's geometry, not an approximation.** Your approach — run the real
   resolver against a probe state and report whether it moved — is right: it inherits AABB + OBB +
   cylinder handling for free, and it cannot drift from the resolver because it IS the resolver.
3. Tests: a point inside a box, inside a rotated (OBB) box, inside a cylinder, on open ground, and
   exactly at the radius boundary. Plus the one that proves the coupling is dead: **change
   `PLAYER_RADIUS` and show the consumers follow WITHOUT being edited.**
4. Keep it small — you estimated ~25 lines + tests. Don't grow it.

## Consumers (they are blocked on you — say `done` loudly)
- **worker-7 / task 048** — `mapSchema.js` deletes its `PLAYER_RADIUS 0.2` and calls this.
- **worker-1 / tasks 059 + 065** — the spawn allocator deletes `SPAWN_CLEARANCE 0.45` and calls this.

## Dependencies
Task 052 (stacked). **Blocks: 048 correction, 059 correction, 065.**
