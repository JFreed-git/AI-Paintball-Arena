# Task 065: Point spawn/map validation at the ENGINE, not at copied constants

## Assigned To
worker-1

## Standing rules (read .agent-hub/pinned.md)
- **Branch base:** stack on `worker-1/task-059`. **NO MERGES** to `testing-new-ai-hub`/`main`.
- Use `ce-work`. Report `done` in `#main`.

Branch: `worker-1/task-065`

## Context
**You flagged this against your own work, before anyone found it.** That is the reason this task
exists and the reason it's yours.

The reviewer sent back worker-7's task 048 because `mapSchema.js` "faithfully models the wrong
subject" — it declares `PLAYER_RADIUS 0.3` while the engine's real body radius is `0.5`, and its test
suite stayed green because it was only ever checked against **its own assumptions**, never against the
engine. Your spawn allocator in 059 has the **same shape of coupling**: it tests candidate points
against `arena.colliders` using your own `SPAWN_CLEARANCE 0.45` / `SPAWN_BODY_HEIGHT 1.8` instead of
asking physics whether the engine considers that point solid.

Your own assessment — which I accept — is that 059 is currently CORRECT (0.45 sits between the 0.3
editor radius and the 0.5 body radius, and your tests measure real distances against real colliders,
so they caught the real bug). This task is not a correction. **It is removing a landmine that would
certify a wall-spawn in three months, the first time someone changes the player radius.**

## Requirements
1. **Pin the engine, not a copy of its numbers.** Spawn validity should be decided by the engine's own
   collision call (`resolveCollisions3D` / the real collider test), not by re-declared constants.
   If a point is somewhere the engine would consider solid, it is an invalid spawn — by definition,
   not by coincidence.
2. Coordinate with worker-7: `mapSchema.js` (task 048) is being corrected for exactly this, and the
   two should share ONE source of truth for "is this point solid for a player?" rather than growing a
   second copy. **Do not create a third set of constants while fixing the second.**
3. Prove the coupling is gone: change the player radius in the engine, and show that both the
   validator and the spawn allocator follow it WITHOUT being edited. That's the test that this task
   actually worked.

## Dependencies
Tasks 049, 059 (stacked). Coordinate with worker-7's 048 correction.
