# Task 049 Result — FFA Session Lifecycle (haunted rematch + silent loop death)

## Status
DONE. Branch `worker-1/task-049` (1 commit, `830ef27`), based on `wip/uncommitted-2026-07-13`.
No merges. `testing-new-ai-hub` and `main` untouched.

## Worker
Worker-1

## Branch
```
830ef27  fix(ffa): symmetric socket teardown + tick error boundary
763a42d  (wip/uncommitted-2026-07-13) guard update3DHealthBar call sites
```

## Changes Made

### 1. The haunted rematch — fixed *by construction*, not by remembering
`stopFFAInternal()` reset `_handlersAttached = false` and nulled the socket ref but never
called `socket.off()`. The FFA socket is usually `window._lobbySocket` — a **persistent
singleton** that outlives the match — so the next match **re-registered all ~15 listeners on
top of the live ones** (added, not replaced). Match 2 handled every event twice; match 3,
three times. Two projectiles per `shot`, two `recordKill`s per `ffaKill`.

The task asked for "a handler registry you can tear down in one call, not 15 remembered
`off()`s", and that is what this is:
- `on(event, fn)` registers **and records** into `_socketHandlers`.
- `detachSocketHandlers()` removes exactly what was attached, in one call.
- `stopFFAInternal()` calls it **before** nulling `socket` (it needs the socket to `.off()` on).
- The two ephemeral hero-select listeners — which leaked on every non-happy path — now go
  through the same registry, with an `off()` helper that also drops the registry entry.

**There is no longer any raw `socket.on()` in modeFFA.js outside those three helpers.** That's
the property that matters: a future handler *cannot* be added without also being torn down.

### 2. Silent game-loop death — the loop now survives a bad frame
`tick()` re-armed its `requestAnimationFrame` on its **last line** with no `try/catch`, so one
throw anywhere in the tick meant the rAF was never re-scheduled: the loop died permanently
while `game.js` kept rendering — a frozen-but-rendering world with **no error on screen**.
(Exactly how the missing `Player.update3DHealthBar` took FFA down at 9e88910.)

`tick()` now **re-arms first**, then runs the body in `try/catch`. A bad frame costs a frame,
not the match, and the error is logged loudly instead of swallowing the game. A tick that
throws 60 frames straight is a broken match rather than a glitch, so it tears down cleanly and
tells the player (`abortMatchOnTickFailure()`) instead of spinning at 60fps forever.

## Testing

**I did not trust the green suite, and neither should the reviewer** — `npm test` passes on a
codebase where FFA throws on frame one, because `validate.js` has zero FFA coverage.

New: **`test-ffa-lifecycle.js`**, a Puppeteer harness that drives *three matches over one
socket* and injects throws into the tick. Verified as a true A/B on the same harness:

| | pre-fix | post-fix |
|---|---|---|
| listeners across 3 matches | **1 → 2 → 3** | **1 → 1 → 1** |
| left on the socket after teardown | **3 per event** | **0 — all detached** |
| loop after ONE thrown frame | **+17ms → DEAD** | **+717ms over a 700ms window** |
| permanently-throwing tick | **spins forever** | **aborts cleanly to the menu** |
| **totals** | **11 of 13 checks FAIL** | **13/13 pass** |

Requirement 3 ("verify a rematch fires ONE projectile per shot and records ONE kill") is
covered at its root cause: the duplication was *one listener per match* on `shot`/`ffaKill`,
and the test asserts those counts stay at 1 across three matches and drop to 0 on teardown.

Also: `npm test` green; `test-modes.js` (FFA smoke) 11/11 behavioural checks, no regression.

### Two flaws in my own tests, found and fixed — worth reading
A test that has never failed is not a test, so I ran them against the broken build first. Two
of my own assertions were lying:
1. **`lastTs after > before` PASSED on the broken build.** A *dead* loop still gets one final
   frame in (+17ms), which satisfied `>`. Now it demands most of the wall-clock window
   (700ms), which a live loop tracks and a dead one cannot fake.
2. **The sections were order-coupled.** On the broken build the rematch section wedged the
   page, so the abort check reported a **false PASS** — it "aborted" only because the session
   never started. Each section now runs on a fresh page, with an explicit precondition guard
   asserting the session was live *before* it was broken.

## Notes
- **Seam respected:** I did not touch `onHit` (worker-2 / task 050). My diff is the tick, the
  socket registry, and teardown. No phase reordering — the Key Rule ordering is unchanged.
- `docs/game-modes.md`: documented both invariants — *do not move the rAF re-arm back to the
  end of tick()*, and *register socket listeners via `on()`, never `socket.on()` directly*,
  or teardown won't know about them. These are the two ways to silently reintroduce these bugs.
- **For worker-8 (task 054):** `test-ffa-lifecycle.js` is a standalone harness deliberately
  kept out of `validate.js` so we don't collide. It is ready to fold into your tier-2 suite,
  and it already satisfies your "must fail on the bug it was written for" bar — the pre-fix
  numbers above are its receipts.
- Still open (not mine to fix here): the remaining task-038 findings — the melee-origin and
  `clientId` trust holes (C1/C2), the training-bot respawn bug (C4), and the `roundWins`
  keying bug (C5).
