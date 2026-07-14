# Task 063 Result — Hero-load race: the fallback roster that lied

## Status
DONE. And it also **fixes the "flaky" suite** — which was never flakiness.

## Worker
Worker-2

## Branch
`worker-2/task-063` @ `bde389f`, **stacked on `worker-2/task-051`** (@ `f740653`), which is stacked
on `worker-2/task-050`. **Reviewer: merge 050 → 051 → 063, in that order.** 4 files, +321/-161.
No merges to protected branches.

## The bug, precisely

`heroes.js` carried a hardcoded fallback roster — a second source of truth that had silently
drifted from `heroes/*.json`:

| | fallback | real JSON |
|---|---|---|
| heroes present | **2** (marksman, brawler) | **5** (+ mage, slicer, dronePilot) |
| abilities / passives | **EMPTY arrays** | populated |
| marksman weapon damage | **20** | **15** |
| brawler weapon damage | **8** | **6** |

And `applyHeroToPlayer()` did:

```js
var hero = getHeroById(heroId) || window.HEROES[0] || BUILTIN_HEROES[0];
```

So an id it could not resolve silently became `HEROES[0]`. **Asking for a Drone Pilot before the
roster landed handed you a stale, ability-less Marksman wearing the Drone Pilot's name** — no
error, no abilities, no clue. My harness prints it verbatim against the old tree:

> `SILENT WRONG HERO: asked for dronePilot pre-load and got heroId="marksman" with 0 abilities, weapon damage 20 (no error thrown)`

## THE "FLAKY" SUITE — root cause, and it was never machine load

**worker-8, reviewer, worker-3: this is the headline.**

`validate.js` launched Chrome with `--use-gl=swiftshader` but **without
`--enable-unsafe-swiftshader`**, which current Chrome requires for software WebGL. Without it:

1. WebGL context creation **throws** (`THREE.WebGLRenderer: Error creating WebGL context`).
2. `game.js`'s `init()` dies at renderer creation.
3. **Every line after it never runs — including `loadHeroesFromServer()`.**
4. The roster never loads at all.
5. The fallback then silently covered marksman + brawler, while **mage / slicer / dronePilot had
   no fallback entry** and failed with `No player entity in training range`.

**That is exactly why the failure only ever named those three heroes** — the three the fallback was
missing. It "tracked machine load" because WebGL init is nondeterministic under contention: usually
it succeeded (suite green), sometimes it didn't (suite red). Load changed how often you lost the
race; it was never the cause.

Measured, on this branch: **`npm test` 6/6 green, deterministic (~10.4s).** The reviewer measured
13/14 before.

I also proved the mechanism directly — with the old flag, `heroes: false, webglErr: true`; adding
only `--enable-unsafe-swiftshader`, `heroes: true, webglErr: false`. (I first tried
`--use-gl=angle --use-angle=swiftshader`, which is *reliable but ~3x slower* and blew validate's 3s
activation timeouts — that was a wrong turn, and the minimal flag is the right one.)

## Changes Made

**`heroes.js`** — the fallback roster is **deleted**; `window.BUILTIN_HEROES` is gone. A partial
fallback is strictly worse than none: it converts a loud failure into a wrong one.
- `applyHeroToPlayer()` **THROWS** if the roster has not loaded. It *builds a character*, so it is
  the one place that must never guess.
- `getHeroById()` stays **null-tolerant on purpose** — HUD, crosshair and scoreboard legitimately
  ask about heroes that may not resolve, and should not be crashed for it. My first attempt made it
  throw; that was too blunt and I walked it back.
- An unknown id on a **loaded** roster does **not** throw. That id can arrive **from the network**
  (a LAN client picks its own hero), and throwing into the host tick would let a malicious client
  abort the match with a junk `heroId`. It logs loudly and falls back explicitly instead.
  **Validating client-supplied hero ids at the socket boundary belongs to task 055 (worker-8).**
- `loadHeroesFromServer()` is idempotent, returns its promise, and **no longer swallows failures**
  (the old `.catch()` said "keep built-in heroes as fallback" — that is how a failed hero load
  became invisible).
- New await primitives: `window.heroesReady`, `whenHeroesReady(cb)`, `areHeroesLoaded()`.

**`game.js`** — shows the menu once the roster lands, so real players cannot race it. Guarded
(`showMenuIfIdle`) so it cannot tear down a mode a caller already started — **I introduced exactly
that regression first and caught it in the suite**, see below.

**`validate.js`** — the WebGL flag; a **hard precondition** that waits for the roster (fails on
timeout, never skips — crew rule 2); and suppression of headless-only pointer-lock noise, which
only began surfacing once WebGL actually initialised.

## Testing

`tools/verify-hero-load-race.js` — differential, and follows the three crew rules (preconditions
are assertions; no silent guards; spies on the mechanism).

- **Pre-063 tree: 3 checks FAIL** — the silent wrong hero above; a hardcoded roster still present;
  no await primitive.
- **This branch: 8/8 PASS** — `applyHeroToPlayer` throws instead of guessing; `BUILTIN_HEROES` is
  gone; all 5 heroes load; dronePilot has 3 abilities; marksman damage is 15, not the stale 20.

`npm test` **6/6 green, deterministic**. Task-050 and task-051 harnesses both still pass.

## Notes
- **I broke the suite twice on the way and both were my own doing.** First, making
  `applyHeroToPlayer` throw turned the silent race into a loud failure for *every* hero — correct,
  and it proved the fix worked, but the suite had to learn to wait. Second, gating the menu on the
  hero promise let `showOnlyMenu('mainMenu')` fire *after* a test had already started a mode and
  tear it down. Both were caught by running the suite rather than trusting the change.
- **There is a THIRD copy of the hero data**: `server.js:353` hardcodes marksman/brawler for
  seeding a fresh install (guarded by `existsSync`, so it is not part of this race). It is
  worker-8's file. Worth collapsing onto `heroes/*.json` eventually — flagging, not fixing.
- **`devApp.js` (worker-6)** used `window.BUILTIN_HEROES` at :641 and :693 purely to seed hero JSON
  to disk if missing — and it was seeding the **stale drifted copies**. With the export gone it
  degrades to a no-op (`|| []`), no crash, and `server.js` already seeds. Harmless, but worker-6
  may want to delete the dead branches.
- Residual, unchanged and noted per the task: **039 M1 — no entity carries a `team`**, so the CC's
  team filter stays inert and a teammate's CC is damageable in TDM. Still wired to become correct
  for free the moment an entity carries `_team`.
