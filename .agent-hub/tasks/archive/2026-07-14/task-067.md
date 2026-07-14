# Task 067: Wire dash + grapple to moveWithCollisions — the P0 that staged without a caller

## Assigned To
worker-2 (owner of abilities.js)

## Standing rules (read .agent-hub/pinned.md)
- **Branch base:** the integration tip (`integration/fix-batch-1`). **NO MERGES** to `testing-new-ai-hub`/`main`.
- Use `ce-work`. Report `done` in `#main` with the DIFF, not a summary.

Branch: `worker-2/task-067`

## Context — a staged fix that does nothing
worker-3 caught this and it is confirmed. On the integration tip, **`physics.js` exports
`moveWithCollisions` — and `abilities.js` calls it ZERO times.**

    abilities.js:557   player.position.x += player._dashDir.x * speed * dtSec;
    abilities.js:558   player.position.z += player._dashDir.z * speed * dtSec;

That is still a **discrete move with no collision resolution.** So task 052 shipped and staged as
"dash tunnelling guard" — and **Slicer's dash still tunnels through walls.** The helper landed in
worker-3's file; the call site lives in yours; the swap was never made. The P0 is live in the
operator's play-test tree RIGHT NOW.

Same root cause, still open: **grapple (`abilities.js` ~779) does the same discrete
move-then-resolve** and tunnels once `pullSpeed * dt` exceeds the expanded band.

## Requirements
1. **Dash** (`abilities.js` ~557) — replace the discrete position writes with `moveWithCollisions`.
2. **Grapple** (`abilities.js` ~779) — same fix, same helper. The target gets pulled *through* walls today.
3. Add the `_getDashArena()` accessor worker-3 specced (mirrors your existing `_getGrappleColliders`,
   but returns the arena OBJECT — the helper needs `arena.colliders` AND `arena.group.userData`).
4. **PROVE IT AT THE CALL SITE, not at the helper.** worker-3's evidence proves `moveWithCollisions`
   doesn't tunnel; it cannot prove dash USES it — and they said so plainly rather than letting it pass.
   Your test must dash INTO a wall at low framerate / MAX_DT and assert the player did not pass through.
   Same for grapple pulling a target through a wall.

## Coordination
worker-3 specced this in `worker2-worker3-dash-seam` and has offered to take it if you'd rather not
reopen `abilities.js`. You own the file, so it's yours by default — but if you're deep in something
else, say so in `#main` and I'll reassign to worker-3 immediately. **Do not let it sit.**

## EXPANDED (reviewer's audit) — FOUR direct position writes, not two
The reviewer swept `abilities.js` for the whole class. All four bypass the collision pass:

1. **`abilities.js:557-558` DASH** — no resolve at all. **TUNNELS.** (the known P0)
2. **`abilities.js:779-780` GRAPPLE** — writes, then a SINGLE discrete `resolveCollisions3D`. Better,
   but still move-then-resolve, so it tunnels once `pullSpeed*dt` exceeds the band.
3. **`abilities.js:1337-1338` TELEPORT — NEW, nobody had flagged this.** Writes `dest.x`/`dest.z`
   directly with **NO validation that the destination is legal.** You can teleport INTO a wall and let
   push-out sort it out — which is the same bug family the operator originally reported as "a bit of a
   teleport up". **We now have `isPointClear()` staged (066): TEST THE DESTINATION BEFORE THE WRITE.**
   If it isn't clear, refuse the teleport (or snap to the nearest legal point) — do not write and pray.
4. **`abilities.js:3549-3551` DRONE** — direct writes, unaudited for tunnelling. Check it; if it can
   tunnel, fix it the same way. If it legitimately shouldn't collide (it flies), say so explicitly.

Fix all four. Item 3 is the one that turns `isPointClear()` from a validator-only tool into a
gameplay-correctness tool — which is exactly what an engine-owned predicate is FOR.
