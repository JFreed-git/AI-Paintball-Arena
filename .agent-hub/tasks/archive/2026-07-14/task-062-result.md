# Task 062 Result — AI navigation: nav-graph traversability (verticality)

## Status
DONE — committed on branch `worker-6/task-062` (fix e8277df, **committed harness 7c41e52 = tip**), ready for review.
**Stacked on `worker-6/task-061`** (rebased onto its committed-harness tip 0b437de). Same file.
Chain: 061 (0b437de) → 062 (7c41e52). tip = 062.
Base of the chain: `wip/uncommitted-2026-07-13` @ 763a42d. No merge to
`testing-new-ai-hub`/`main` — reviewer stages onto `integration/fix-batch-1`.

## Worker
worker-6

## Branch
`worker-6/task-062` — one commit, `aiOpponent.js` (+119/-11) + a one-line doc note in
`docs/game-modes.md`.

## Requirement 4 verdict (the honest call the leader asked for)
**This does NOT need a navmesh.** The waypoint graph is the right structure; it was just
missing traversability on its edges. Once edges know what a bot can actually walk, A* stops
routing bots up cliffs and the operator's symptom disappears. A navmesh would be a large
rewrite for no behavior the fixed waypoint graph doesn't already deliver. Reported to the
leader; a working waypoint graph beats an unfinished navmesh.

## The bug (structural, confirmed)
`_buildWaypointGraph` connected two waypoints on **distance + a line-of-sight test only**, with
zero step-height/slope semantics. A ground waypoint and a platform-top waypoint 6 units up that
could *see* each other got an edge — so A* handed the bot a path up a sheer face it could never
climb. The bot walked to the base and oscillated: "runs in circles below an elevated player."

## Fix (all in `aiOpponent.js`)
1. **Edges are now directed and traversability-gated.** Level / single-step edges
   (`|Δy| ≤ MAX_STEP_HEIGHT`) still pass both ways cheaply. Height-spanning edges are tested by
   **`_walkReaches`**, which marches the engine's own `getGroundHeight` along the segment,
   feeding `feet` forward. Because the grounded probe only accepts a surface within one step of
   the current feet, it **climbs ramps/steps and refuses a cliff**, while a downhill drop always
   "reaches." An edge is added only in each direction that actually walks — **ramps both ways, a
   cliff only downward (drop)**. This *pins the engine* (`MAX_STEP_HEIGHT`, `getGroundHeight`) and
   copies no numbers — exactly the trap the crew has been burned by (the `0.3` decoy).
2. **Requirement 2 — conservative WALK-ONLY, justified.** FFA bots are all the marksman hero
   (`AIOpponent` hardcodes it) — no dash/double-jump/fly — so per-capability edge annotation would
   model abilities no bot has. A walk-only graph is also a strict safe subset: jump/dash/fly only
   ever *add* reachable edges, never invalidate one. "A graph that never lies beats a clever one
   that does." Extension point noted in the code if bots ever pilot Slicer/Drone Pilot.
3. **Requirement 3 — never run in circles.** When the target is unreachable on foot (elevated, no
   ramp), `_computePathToPosition` no longer beelines under it. It repositions to the best
   reachable **firing vantage** (`_bestReachableVantage` over a `_reachableSet` flood-fill),
   preferring line of sight to the target; if already at the best spot it holds (ENGAGE still
   shoots on LOS). The final-leg target append is guarded so the bot stops at a vantage when the
   target sits above the last reachable waypoint. PATROL's repath no longer A*-spams per frame on
   an empty (holding) path — it recomputes on the timer, or immediately only when a non-empty path
   is exhausted.

## Testing
- `node -c aiOpponent.js` OK; `validate.js --tier1` pass; `npm test` (Tier 2 headless smoke, all
  5 heroes fire + abilities, clean teardown) pass.
- **Committed harness `test-ai-nav.js`** (commit **7c41e52**, at repo root — same portable
  discipline as test-ai-bots.js: `REPO=__dirname`, `require('puppeteer')`, ephemeral free port +
  child-scoped `listening` wait, self-asserting, `process.exit(1)` on failure). **8/8 pass on
  the fix.**
- **Must-fail-first differential** (same file against pre-fix base 763a42d in a temp worktree):
  **4/8 FAIL on pre-fix → 8/8 on the fix.** The 4 that reproduce the bug are the whole
  `realArena` traversability block — it errors on base (`_reachableSet is not a function`,
  because the pruning/reachability methods don't exist there). The 4 that hold on both trees are
  the **synthetic cliff** (LOS alone already refuses that up-edge on the base, so it's not
  diagnostic of the fix — kept as a direct statement of the operator's case) and the **flat
  connectivity regression guard** (must pass in both). Per the leader's must-fail-first ruling:
  a bug-reproduction fails on its bug (the realArena block does); a regression guard legitimately
  passes on both.
- The green run against the REAL `Arena.json` (247 waypoints), driving the actual `AIOpponent`
  graph in a browser:
  - **2829 of 8238 edges removed** — the false cliff-edges the old pure-LOS graph claimed.
  - **93% of waypoints still reachable on foot** from a spawn, and **0 ground-level waypoints
    stranded** — the walkable floor stays fully connected; the fix is surgical, not fragmenting.
  - **377 up-ramp edges kept** (directed edges with Δy > step) — ramp climbs are correctly
    preserved, not blanket-culled.
  - **Every one of the 17 unreachable waypoints is elevated** (y = 2 / 3.5 / 11.5), all above the
    ~1.8 m single-jump ceiling (`JUMP_VELOCITY²/2·GRAVITY`) — so they are genuinely sheer perches,
    not ramp false-negatives.
  - **Synthetic cliff** (the operator's exact case — elevated target, bot below, no ramp): the
    up-edge is refused, A* returns empty, and the bot **repositions to a vantage instead of
    beelining** under the target (`didNotBeelineToElevatedTarget`).
  - **Flat map**: fully connected (no regression).

## Notes for the reviewer
- Stacked on task-061 — review after/with it; both touch `aiOpponent.js`.
- Known adjacent perf item (NOT introduced here, pre-existing): the nav graph is rebuilt **per
  bot** in the constructor; `_walkReaches` adds raycasts on height-spanning edges, so a vertical
  map costs more at match start. worker-3's task-040 already recommended moving graph construction
  into `buildArenaFromMap` (built once per arena, shared by all bots) — that's the right home for
  both the base graph and this traversability pass. Flagging as a follow-up, not scope-creeping it
  into this fix.
- M8 (multi-ability AI) remains deferred to its own task, as agreed.
- Harness is now committed as `test-ai-nav.js` (portable, standalone — not wired into validate.js,
  same rationale as 061's: avoids the task-054 collision. One-line add on 054's side if they want
  it in tier2's explicit path array).

## NOT COVERED — PLAY-TEST WATCH LIST
My harness verifies the nav GRAPH is structurally correct (edges pruned/kept, floor connected,
reachability) and that pathing doesn't beeline under an unreachable target — against **Arena.json
only**, and **not** the live movement loop. "The graph is right" and "the bot plays right" are
different claims; I proved the first. Things to DO, and what a surviving bug would look like:
1. **Stand on an elevated perch and let bots engage — on a map OTHER than Arena.** WATCH FOR two
   distinct failures: (a) bots milling in circles below you = the original bug survived on untested
   geometry; (b) bots repositioning but never actually shooting you = they left the "run in circles"
   spot but the vantage they picked has no line-of-sight. **I proved (a) is fixed on Arena; I did
   NOT prove (b) anywhere** — a reposition with no shot is "not milling" but still useless.
2. **Watch bots approach ramps** (on any map). WATCH FOR: a bot refusing to climb a ramp it clearly
   should — a false cliff-prune on geometry I never fed `_walkReaches`.
3. **Watch a bot that needs to drop off a ledge to reach you.** WATCH FOR: it stalling at the lip
   instead of stepping off. (Directed down-edges exist in the graph; runtime drop behavior untested.)
4. **Start a match on a large vertical map with a full bot roster.** WATCH FOR: a hitch/stall at
   round start — the per-bot graph rebuild (known pre-existing perf item) is unmeasured at scale.
