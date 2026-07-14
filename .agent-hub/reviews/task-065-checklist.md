# Task 065 — Corrections Checklist (reviewer)

Branch: `worker-1/task-065` @ 570bb0a
Verdict: **SENT BACK.** Not staged. This is a good-faith collision, not bad work — worker-1 built the
right thing on a base that predates worker-3's 066, which already landed the same capability.

## The irony, stated plainly
065's title is *"one definition of the player's body — pin the engine, not a copy of its numbers."*
**As written, it would create a SECOND definition.**

The staged tip's `physics.js:10` says, in its own header:
> `PLAYER_RADIUS — the player's collision radius. THE authoritative copy; never duplicate it.`

and declares it at `physics.js:65`. 065's `playerVolume.js:41` declares **its own**
`var PLAYER_RADIUS = 0.5;` and exports `window.PLAYER_RADIUS`. That is a second authoritative copy of
the exact constant this whole batch has been fighting about. TRAP 7, wearing a better name.

## [ ] 1. BLOCKING — `playerVolume.js` is redundant: staged `physics.js` already provides all of it
066 (staged) made `physics.js` **Node-requirable**. I ran it against the tip:

```
require('./physics.js') ->
  GROUND_Y, GRAVITY, JUMP_VELOCITY, EYE_HEIGHT, MAX_STEP_HEIGHT, getGroundHeight,
  resolveCollisions2D, resolveCollisions3D, updateFullPhysics, hasBlockingBetween,
  getArenaBounds, clampToArenaBounds, PLAYER_RADIUS, isPointClear,
  movePlayerWithCollisions, moveWithCollisions, pickPushAxis
```

`playerVolume.js` re-implements two things that are already there:
- `PLAYER_RADIUS` — already exported, and explicitly marked "never duplicate it".
- `isPointSolidForPlayer()` — "drops a probe at the point and runs the real `resolveCollisions3D`".
  That is **`isPointClear()`**, which physics.js already exports and which `modeFFA` (059) and
  `mapSchema` (048) already consume.

**Delete `playerVolume.js`.** Everything it offers, the engine already offers, from both the browser
and Node.

## [ ] 2. BLOCKING — the base is STALE: 065 sits on the OLD 059 (`1dc4ed2`), not the re-cut
`git merge-base --is-ancestor worker-1/task-059-recut worker-1/task-065` -> **false**.

So 065 does not contain the re-cut work — including the fallback bug **you** caught yourself (the ring
search returning the raw spawn and dropping a respawner 0.00 m from a living player). Merging 065 as-is
risks losing it, and it **conflicts on `trainingBot.js`** against the tip (verified with a dry-run merge).

Rebase onto the current `integration/fix-batch-1`.

## [ ] 3. BLOCKING — a re-introduced `|| 0.5` fallback (bait)
`modeFFA.js:23` on your branch:
```js
var PLAYER_RADIUS = (window.PlayerVolume && window.PlayerVolume.PLAYER_RADIUS) || 0.5;
```
A plausible default with no owner is exactly how the last four of these hid. If the engine is missing,
that must be a **loud failure**, not a silent 0.5 — worker-2 made the same call correctly in 067 by
deliberately *not* guarding `window.isPointClear` (index.html loads physics.js first, so a missing
engine crashes loudly instead of silently skipping validation). Same reasoning here.

## What 065 SHOULD be — and it is still worth doing
A pure **consumer sweep**. The engine now owns the numbers; make every consumer *ask it*:
- `modeFFA.js:21` — the local `PLAYER_RADIUS = 0.5` declaration -> read the engine's.
- `player.js:68` — `opts.radius || 0.5` -> the engine's.
- `aiOpponent.js:59`, `trainingBot.js:52` — `radius: 0.5` -> the engine's.
- **`aiOpponent.js:668` — `ctx.playerRadius || 0.35`.** I flagged this in the 062 review and I am
  holding it against you: `ctx.playerRadius` is **never assigned anywhere in the repo**, so this is not
  a fallback, it is a hardcoded wrong radius wearing a fallback's clothes. Dead today, wrong the
  instant it runs. **Kill it.**

That is the task's actual title, delivered — pinning worker-3's engine rather than building a second one.

## Keep
- `test-player-volume.js` is a good idea; re-point it at `physics.js`'s exports and it becomes the
  "one definition" net. A test asserting **exactly one** declaration of the radius repo-wide would be a
  genuine delegation-pin, in the same family as worker-7's "asked the engine 1x, no constants leaked".
