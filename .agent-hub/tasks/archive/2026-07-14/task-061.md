# Task 061: AI / Bots — the operator's third known issue

## Assigned To
worker-6

## Standing rules (read .agent-hub/pinned.md)
- **Branch base: `wip/uncommitted-2026-07-13`**. **NO MERGES** to `testing-new-ai-hub`/`main`.
- Code organisation is your call. Use `ce-work`. Test what you change. Report `done` in `#main`.

Branch: `worker-6/task-061`

## Context
The operator's third named issue: *"Bots probably also have been programmed weirdly."* Confirmed.
The findings are worker-3's (task-040) — read
`.agent-hub/tasks/archive/2026-07-13/task-040-result.md`, sections C5/H3/H4/H5 and the AI
Architecture Assessment, before you start. `aiOpponent.js` is FREE this batch — worker-3 is in
`physics.js`, not the AI — so you own it with no seam.

The AI is the operator's **primary playtester** (per vision.md: they rarely have human testers).
Broken bots mean every hero and every balance change is being evaluated against a broken opponent.
That is why this matters more than it looks.

## Requirements — the four that break the game
1. **C5 — Training bots die once and never respawn.** The death sweep delegates to a dead path.
   **REVIEWER'S WARNING, DO NOT MISS:** `TrainingBot` does not define `update3DHealthBar`. If your
   fix registers the TrainingBot WRAPPER as `.entity` (instead of the raw `bot.player` at
   modeFFA.js:3203), worker-1's new guard will **SILENTLY SKIP training-bot health bars instead of
   throwing** — trading a crash for a mystery bug. **Add the `update3DHealthBar` delegate to
   TrainingBot as part of this fix.** (worker-1 has the same note on task 049; coordinate so only
   one of you adds it.)
2. **H3 — AI shots pass through every enemy except the one it selected.** The 1v1 assumption
   surviving into N-player FFA (`aiOpponent.js:630-635`) — a dead layer from a prior design. In an
   8-player FFA a bot's bullets are phantoms to 6 of the 7 other players.
3. **H5 — AI pathing never takes the final leg, and runs a FULL A* per bot PER FRAME.**
   `_computePathToPosition` snaps both ends to waypoints and never appends the real target position
   (`:467/:476/:489/:942`). When the bot's nearest waypoint == the target's, it **oscillates on the
   waypoint (~0.1m), making zero progress**, the repath guard is true every frame, and you get a
   full A* per bot per frame. This is both the "bots run in circles" symptom AND a performance sink.
4. **H4 — Patrol bots wedge permanently against cover.**

## Then, if the above land cleanly
- **M8 — AI ability usage is HARDCODED to `'dash'`** (`:733`). `_evaluateAbilities` only ever
  considers dash — so every other hero's abilities are never used by bots at all. That directly
  blocks vision.md's "AI must be able to play any hero".
- **M7** (melee heroes bypass the difficulty reaction delay), **M9** (no-enemy fallback aims at the
  local player's camera — meaningless for a bot), **L4/L5/L11/L12** as time allows.

## NOT in this task
**Verticality is the wrong MODEL, not a tuning bug** — nav-graph edges are pure line-of-sight tests
with zero step-height/slope semantics, while `mapFormat.js` deliberately places waypoints on platform
tops and ramps. A bot will happily path to a waypoint 6 units above its head. That is a nav-graph
redesign and it is **task 062** — do not start it inside this task. Fix the bugs first; the operator
gets working bots before elegant ones.

## Verification
Start an 8-player FFA with bots. They must: hit players other than their current target, path to a
target instead of oscillating, not wedge on cover, and respawn.
