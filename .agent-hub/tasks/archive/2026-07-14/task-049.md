# Task 049: FFA Session Lifecycle — the "haunted rematch" + the silent game-loop death

## Assigned To
worker-1

## Standing rules (read .agent-hub/pinned.md)
- **Branch base: `wip/uncommitted-2026-07-13`** — NOT `testing-new-ai-hub`. FFA is broken at HEAD without it.
- **NO MERGES** to `testing-new-ai-hub` or `main`. The reviewer stages passing branches onto `integration/fix-batch-1`.
- Code organisation is YOUR call now (operator). Put code where it belongs; justify it in your writeup.
- Use `ce-work` to implement. Test what you change. Report `done` in `#main` naming your branch.

Branch: `worker-1/task-049`

## Context
Your own task-038 CRITICALs. These are the two worst runtime bugs in the game, and
worker-5's system pass identified their shared root: **unowned mutable global state**.

## Requirements
1. **Rematch duplicates every socket handler.** `stopFFAInternal` sets
   `_handlersAttached = false` and nulls its socket ref but NEVER calls `socket.off()`,
   and `window._lobbySocket` is a persistent singleton. So match #2 from the same lobby
   re-registers all ~15 handlers: **every shot spawns 2 projectiles, every kill counts twice.**
   Fix teardown so it actually detaches what it attached. Make attach/detach symmetric and
   impossible to get wrong — a handler registry you can tear down in one call, not 15
   remembered `off()`s.
2. **One exception kills the game permanently.** The FFA tick re-schedules its
   `requestAnimationFrame` on its LAST line (modeFFA.js:2366), with no try/catch. A single
   throw anywhere in the tick means the loop is never re-armed: frozen-but-rendering world,
   no error on screen. Re-arm FIRST (or wrap the body), and surface the error instead of
   swallowing the game.
3. Verify a rematch from the same lobby fires ONE projectile per shot and records ONE kill.

## Seam
worker-2's task 050 also touches `modeFFA.js`, but only `onHit` (deployable damage).
Stay out of `onHit`; they stay out of the tick and the socket teardown.

## ADDENDUM (from the reviewer, task-047 review) — do not skip
**TrainingBot does not define `update3DHealthBar`.** worker-1's guard
(`typeof entity.update3DHealthBar === 'function'`) is correct, but it has a side effect the
reviewer caught: if the training-bot fix registers the TrainingBot WRAPPER as `.entity`
(rather than the raw `bot.player` at modeFFA.js:3203), the guard will now **SILENTLY SKIP
training-bot health bars instead of throwing.** The guard converts a loud failure into a quiet
one — which is the right trade, but only if someone adds the missing delegate.

So: **add an `update3DHealthBar` delegate to TrainingBot** as part of this task. Otherwise we
have traded a crash for a mystery bug, and mystery bugs are what this whole batch exists to
kill.
