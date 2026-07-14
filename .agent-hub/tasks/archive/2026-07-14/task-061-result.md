# Task 061 Result — Fix: AI / Bots (operator's third known issue)

## Status
DONE — committed on branch `worker-6/task-061` (fix cd6d374, **committed harness 0b437de = tip**), ready for review.
Base: `wip/uncommitted-2026-07-13` @ 763a42d. No merge to `testing-new-ai-hub`/`main` —
reviewer stages onto `integration/fix-batch-1`.

## Worker
worker-6

## Branch
`worker-6/task-061` — one commit, 2 files (`aiOpponent.js`, `trainingBot.js`), +116/-36.

## The four required bugs — all fixed

### C5 — Training bots die once and never respawn (`trainingBot.js`)
Damage lands on the underlying `Player` directly through the hit-candidate system, but the
respawn timer was armed only by `TrainingBot.takeDamage` — which **nothing calls**. So a
killed bot's Player went dead/hidden while the wrapper still thought it alive: an unhittable
ghost, permanently.
- **Fix:** `update()` now detects `!this.player.alive` and arms the self-respawn there
  (`trainingBot.js:92-95`); the dead `takeDamage` is removed (`:184-187`).
- **Seam handled (reviewer's C5 warning):** I kept training bots registered as
  `entity: bot.player` (the raw `Player`, which has `update3DHealthBar`), so worker-1's
  `typeof` guard at `modeFFA.js:1709/1939` still resolves and bot health bars keep working.
  **No wrapper registration, so no `update3DHealthBar` delegate on `TrainingBot` was needed**
  — the seam is avoided, not patched. Coordinated in #main; worker-1 raised no objection.

### H3 — AI shots passed through every enemy except the aimed one (`aiOpponent.js`)
`_tryShoot`/`_tryMelee` built collision targets from the single `ctx` pick — a 1v1 assumption
surviving into N-player FFA, so a bot's paintball was a phantom to every player but its
current target.
- **Fix:** new `_buildHitTargets(ctx)` (`:532-570`) collides against **every living
  `_multiTargets` entry** (each carrying its `entity`, with per-entity hit segments); new
  `_resolveHitEntity(target, ctx)` (`:574-577`) makes `onHit` attribute damage to whoever
  was **actually struck**, not the aimed target. Wired into both melee paths and the shoot
  path (`:593`, `:624`, `:672`). Also skips a target that died between list-build and the shot
  (`t.entity.alive === false`). Falls back to the single `ctx` target for the 1v1 duel /
  training-range path. The existing `onPlayerHit(damage, hitEntity)` in modeFFA already
  resolves victim + attributes the kill from the hit entity, so no modeFFA change was needed.

### H5 — Pathing never took the final leg; full A* every frame (`aiOpponent.js:467-484`)
`_computePathToPosition` snapped both ends to waypoints and never appended the real target,
so when start and goal shared a waypoint the path was a single node and the bot oscillated
in place (~0.1 m), re-running a full A* every frame.
- **Fix:** append `target.clone()` as the final path node so the last leg is always walked;
  and when the graph is empty/disconnected, head straight to the target instead of nowhere.

### H4 — Patrol bots wedge permanently on cover (`trainingBot.js`)
Pure-axis move into cover on the patrol line + pure-axis push-out cancel to zero net
displacement, forever, with no stuck detection.
- **Fix:** stuck detection (no progress over 0.5 s) arms a ~1 s **mostly-perpendicular strafe**
  (`:138-162`) that rounds the obstacle, alternating sides each time so a bad guess
  self-corrects. Reset on respawn. This is a general fix — it frees the bot from *any* cover,
  not just the one collider that happens to sit on a shipped patrol line.

## Deferred (documented, not done)
- **M8 — AI ability usage hardcoded to `'dash'`.** Making bots use any hero's kit is genuine
  design work: abilities have varied semantics, and firing e.g. Drone Pilot's
  `deployCommandCenter` on a naive heuristic would regress. This fits the task's "working bots
  before elegant bots / if the above land cleanly" framing — **recommend a dedicated task.**
- **M7/M9/L-tier** (reaction-delay bypass for melee, camera-fallback aim, per-frame jump
  probability): real but lower-impact; left for the follow-on with M8.
- **Verticality (nav-graph LOS-only)** is explicitly task 062 — not touched.

## Testing
- `node -c aiOpponent.js` / `trainingBot.js` → OK.
- `node validate.js --tier1` → pass. `npm test` (Tier 2 headless smoke, all 5 heroes fire +
  abilities, clean teardown) → pass. (One marksman run showed a known flaky
  "No player entity in training range" async-startup race; two clean re-runs confirmed it's
  not from this change.)
- **Committed harness `test-ai-bots.js`** (commit **0b437de**, at repo root — portable:
  `REPO=__dirname`, `require('puppeteer')`, ephemeral free port + child-scoped `listening`
  wait so it can never talk to a port-3000 squatter; self-asserting, `process.exit(1)` on any
  failure; run with `node test-ai-bots.js` from a checkout that has `node_modules`). Drives the
  **real** `TrainingBot`/`AIOpponent`/`Player` classes in a browser. **13/13 pass on the fix.**
- **Must-fail-first differential** (ran the same file against the pre-fix base 763a42d in a temp
  worktree): **11/13 FAIL on pre-fix → 13/13 on the fix.** Every targeted bug reproduces —
  C5 respawn-armed + health-restored FAIL, all 5 H3 checks error (`_buildHitTargets is not a
  function`), H4 wedge-escape FAIL, H5 final-leg FAIL. The 2 that pass on base
  (`dead-after-damage`, `respawned-alive`) are not the bug — the C5 defect was that respawn was
  never *armed* and health was never *restored*, both of which FAIL on base.
- Original checks (all pass on the fix):
  - **C5**: kill Player → bot arms respawn → respawns alive, health restored.
  - **H3**: `_buildHitTargets` returns all 3 targets (was 1), each carries its entity; a dead
    target is excluded; `_resolveHitEntity` returns the struck entity; 1v1 fallback → 1 target.
  - **H5**: same-waypoint case yields a 2-node path ending exactly at the target (no
    oscillation); empty graph heads straight to the target.
  - **H4**: wedged bot engages the strafe and rounds the wall (clears the z-edge, advancing
    in x) instead of grinding in place.
- The two console lines in the harness output are benign headless WebGL-context warnings
  (no GPU under swiftshader) — the standard smoke test emits the same; my checks don't render.

## Notes for the reviewer
- Only `aiOpponent.js` + `trainingBot.js` changed. `modeFFA.js` intentionally untouched — the
  existing `onPlayerHit`/attribution path already supports multi-target, so H3 is pure
  aiOpponent.
- The harness is now committed as `test-ai-bots.js` (portable, standalone — NOT wired into
  validate.js, to avoid colliding with worker-8's task-054). If 054 wants it in tier2's explicit
  path array, it's a one-line add on their side; the file already follows the free-port +
  content-scoped-server discipline that 054 is codifying.
- FFA AI (H3/H5) and training-range patrol bots (C5/H4) are separate subsystems; both covered.

## NOT COVERED — PLAY-TEST WATCH LIST
My harness exercises the bot LOGIC in isolation (constructs `TrainingBot`/`AIOpponent` and ticks
them directly); it does **not** run the full `modeFFA` host tick. So the runtime is where to look.
Things to DO in play-test, and what a surviving bug would look like:
1. **Play a full 8-player FFA with several bots.** WATCH FOR: a bot's shot damaging the *wrong*
   player, no damage registering, or a kill credited to the wrong shooter. (H3 is proven at the
   `_buildHitTargets` unit contract — NOT end-to-end through `onPlayerHit` → scoring → death.)
2. **Kill a training bot and watch WHERE it reappears.** WATCH FOR: respawning inside geometry or
   stacked on another entity. (I verified it respawns alive with full health — not its position.)
3. **Play TDM with bots on both teams.** WATCH FOR: bots shooting their own teammates. (Team-aware
   target filtering was not tested — only FFA/training.)
4. **Walk a patrol bot into real cover (a crate, a pillar).** WATCH FOR: it grinding in place
   instead of rounding the obstacle. (H4 strafe-escape was proven against a *synthetic* box wall,
   not real arena geometry or bots wedging on each other.)
5. **Fight bots over a sustained round.** WATCH FOR: a bot re-acquiring a stutter/oscillation at a
   waypoint. (H5 tested path CONSTRUCTION, not many-frame runtime behavior.)
Also unexercised: per-bodypart damage multipliers and projectile (non-hitscan) weapons through the
multi-target path.
