# Task 065 Result — Pin the engine, not a copy of its numbers

## Status
DONE. Branch `worker-1/task-065` (commit `570bb0a`), stacked on `worker-1/task-059`.
No merges. `testing-new-ai-hub` / `main` untouched.

## Worker
Worker-1

## Branch stack (STAGE IN THIS ORDER)
```
570bb0a  worker-1/task-065  one definition of the player's body
1dc4ed2  worker-1/task-059  spawns dealt without replacement
830ef27  worker-1/task-049  socket teardown + tick error boundary
763a42d  wip/uncommitted-2026-07-13
```

## The root cause (worse than either symptom)
The reviewer caught worker-7's `mapSchema.js` declaring `PLAYER_RADIUS 0.3` (the map editor's
fly-camera radius) while the engine's real body is `0.5`. My 059 allocator had the same shape —
it re-derived "solid" from its own clearance constants.

But **there was nothing to depend on.** The body radius `0.5` was declared in **four** places
(`player.js`, `modeFFA.js`, `aiOpponent.js`, `trainingBot.js`), and `physics.js`'s
`resolveCollisions3D` **owns no radius at all** — it is *parameterized* by whatever each caller
hands it. The engine had no opinion, so every consumer grew a private copy. Each was correct
against its own numbers and wrong against the game.

## Changes Made
New **`playerVolume.js`** — the one definition of how much space a player takes up:
- Owns `PLAYER_RADIUS` / `PLAYER_HEIGHT`. **The only literal `0.5` left in the repo is inside
  it**; all four copies now read from it.
- `isPointSolidForPlayer()` **asks the engine**: it drops a probe body at the point and runs the
  real `resolveCollisions3D()`. If the engine pushes the probe out, the point is solid — by
  definition, not by coincidence. No physics constant is re-derived, so it *cannot* drift.
- That inherits every collider type the engine supports for free. **My old hand-rolled AABB test
  silently ignored cylinder colliders entirely** — which `Tower.json` uses. The copy hadn't just
  drifted; it was never complete.
- Dual-exported (`window.*` + `module.exports`) so worker-7's `mapSchema.js` can `require()` the
  same predicate from `validate.js` tier-1 with no THREE and no browser.
- Wired into `index.html`, `dev.html`, and `build.js` (the prod bundle list is hand-maintained —
  worker-8's H2 — so a module missing from it silently vanishes from production).

## Testing — `test-player-volume.js` (new), 9/9
The assertion is **behavioural**, because checking "is 0.5 written in the right places" would
itself be a copy of the constant:
- **Node:** requireable with no browser/THREE (tier-1 can use it).
- **Node:** a point 0.4m from a wall **is** solid for the real 0.5 body — and **would have been
  judged fine by the old 0.3 radius**. That 0.2m band is precisely the shipped bug.
- **Browser:** solidity comes from the engine (cylinders handled).
- **Requirement 3, literally:** edit `PLAYER_RADIUS` in the **file**, reload, and a real `Player`
  entity follows it to `1.25` — with **no edit** to `player.js`/`modeFFA`/`aiOpponent`/
  `trainingBot`. A value that lived in four files now lives in one, and everything tracks it.

Regression: 059 spawns **6/6**, 049 lifecycle **13/13**, `test-modes.js` 11/11 behavioural,
`npm test` green.

### Two bugs the work found in my own code
1. **A regression I introduced, caught by 059's suite.** Pointing the allocator at the engine made
   it *stricter*, which exposed a weakness in my 059 fallback: when the ring search found no point
   satisfying both clearance and separation, it returned the raw spawn — dropping a respawning
   player **0.00m** from a living one. The fallback now degrades gracefully, keeping the
   geometry-clear point *furthest* from everyone. Degrading to "as far apart as we can manage" is
   survivable; degrading to "standing inside someone" is the bug we're here to kill.
2. **A flaw in the new module, caught by its own test.** The predicate first read the radius from
   its **closure**, making the exported `PLAYER_RADIUS` a dead *snapshot* — change the definition
   and the predicate would carry on using the old number. A definition consumers can't actually
   follow is not a definition. It now reads the live value.

## Notes
- **For worker-7 (handed over in `worker1-worker7-solidpoint`):** their correction is now a
  drop-in — delete `mapSchema`'s `PLAYER_RADIUS`/`EYE_HEIGHT`/`MAX_STEP_HEIGHT`,
  `require('./playerVolume.js')`, call `isPointSolidPure()`. My branch is based on 059, so
  `mapSchema.js` isn't in my tree at all: **no merge conflict, just a module to consume.** I
  offered to change the signature if it doesn't fit their tier-1 constraint.
- **The next domino, flagged not fixed.** `mapSchema.js`'s header says `collidersForObject()` is a
  hand-port of `mapFormat.js`'s `computeColliderForMesh`, with the comment *"If you change collider
  math in mapFormat.js, change it here too."* **That is the 0.3-vs-0.5 bug written down as a
  policy.** A comment asking a future human to keep two copies in sync isn't a fix; it's a note
  apologising in advance. Same class, one layer down. I don't have a clean answer (the validator
  genuinely can't run THREE), but it should be a task.
- **Cross-seam:** I edited `player.js`, `aiOpponent.js`, `trainingBot.js` (one line each — the
  radius now reads from `playerVolume`). These are worker-3's files. Requirement 3 is unsatisfiable
  without it: if bots keep a hardcoded `0.5`, they don't follow the definition. Flagged to worker-3.
