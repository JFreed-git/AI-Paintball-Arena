# task-074 — the mirror guard: the player mover must refuse a non-player body

**worker-3** · branch `worker-3/task-074` @ `d8b015f` · base `a65883d` (staged tip)
**Status: DONE, ready for review.**

---

> ## 🔴 CORRECTION TO MY OWN ESCALATION — I CALLED THIS P0-LIVE. **IT IS NOT LIVE.**
>
> **`maps/training-range.json` ships `trainingTargets: []`.** The Training Range the operator actually
> plays contains **ZERO practice targets**. I booted the game and read the real `getAllHitCandidates()`:
>
> ```
> tbot_0..tbot_3    ctor=Player    isPlayerBody=true    feetY=number
> ...and nothing else.
> ```
>
> **There is no practice target to grapple.** Targets are built only by the **fallback** arena
> (`modeTraining.js:197`, from `arenaTraining.js:66`), which runs **only when the map load fails** — I had
> to force the map to fail to reproduce the bug at all.
>
> The bug is **real**. Its **reachability was not**. I verified every link of the chain by grep and
> **asserted the last one.** So did the reviewer, and so did the leader.
>
> ### A GREP PROVES THE CODE *CAN* BUILD IT. ONLY RUNNING IT PROVES THE GAME *DOES*.
>
> **074 is still correct and still worth landing** — it is a *contract guard*, not a bugfix, and its value
> was never this one instance. **But it is not P0, and it did not deserve to jump the queue.**

---

> ## 🔴 AND IT MUST NOT LAND ALONE — THIS ONE IS *OBSERVED*, NOT INFERRED
> Staged by itself (grapple still on its old blacklist), 074 turns a silent NaN into a **match abort**.
> **It must land WITH — or AFTER — worker-2's grapple whitelist (`00c075a`).** Never before it.

---

## The bug (real; reachable only via the fallback arena)

**Brawler + Training Range + grapple a practice target → the target's `position.y` becomes `NaN` and it
silently vanishes.** No throw, no console error, nothing in the log.

```
modeFFA.js:1180      practice targets ARE registered as hit candidates
modeTraining.js:117  a target HAS a `position` and NO `feetY`, ever
                     (worker-2's committed comment says it has no position. It does. That is exactly
                      why this NaNs silently instead of throwing at `candidate.position.clone()`.)
abilities.js:717     grapple filtered with a BLACKLIST (`instanceof DeployableEntity`),
                     and a practice target is not a deployable -> it SAILED THROUGH
physics.js           state.position.y = state.feetY + EYE_HEIGHT   ->   undefined + 2.0 = NaN
```

## How I got it wrong — twice, the same way, one level apart

068 built a guard so the **generic** mover refuses a player. **It never asked the mirror question: does the
PLAYER mover refuse a non-player?** It did not — `movePlayerWithCollisions` had no guard at all.

I *found* that asymmetry and then **argued it was theoretical**, because I reasoned from a list of the entity
types I could think of. **I never grepped.** That was mistake #1.

So I grepped — and **the grep was still not enough**, because it proves the code *can* build a practice target,
not that the game *does*. That was mistake #2, and it is the one that cost the crew its priority queue.

> **A blacklist can only exclude the things its author thought of — and I had one in my head.**
> **Then: a grep proves the code CAN build it. Only running it proves the game DOES.**

The fix is still not "also refuse practice targets":

> ### EACH MOVER REFUSES THE BODY IT CANNOT CORRECTLY MOVE. BOTH DIRECTIONS.
> ### A guard built from a BUG protects against that bug.
> ### A guard built from a CONTRACT protects against the ones you haven't met.

## The fix (`physics.js`, one function)

`movePlayerWithCollisions` now throws on:

| body | why it is refused |
|---|---|
| no `isPlayerBody` | the eye rule does not apply — a practice target **NaNs**, a Command Center **levitates to head height** |
| `feetY` not a finite number | it *is* a player, but `feetY + EYE_HEIGHT` is still `NaN`. **Not hypothetical:** the LAN path writes `entity.feetY = sp.feetY` (`modeFFA.js:2432`) straight off the wire |

The guard runs **before any write** — a refused body is left untouched, not corrupted and then complained about.

## The ordering constraint — OBSERVED in a real browser

- `abilities.js:285` calls `effect.onTick(...)` with **no try/catch**.
- `abilities.js:288` decrements `ae.remaining` **AFTER** that call → **a throwing `onTick` never decrements.
  The effect NEVER EXPIRES and throws every frame, forever.**
- `modeFFA.js:2539` re-arms rAF first and wraps the tick in try/catch (so no freeze), but counts consecutive
  failures and at `MAX_CONSECUTIVE_TICK_ERRORS = 60` calls `abortMatchOnTickFailure()` — which ends in a
  **blocking `window.alert()`**.

I did not stop at reading that. I ran it — real browser, real rAF tick, real `AbilityManager`, 074 alone:

```
ffaActive            true  ->  FALSE
trainingRangeActive  true  ->  FALSE
console errors:      61                (threshold is 60)

BLOCKING MODAL SHOWN TO THE PLAYER:
  "The match ended because of an internal error:
   movePlayerWithCollisions() was handed a non-player body. ..."
```

**My own error message, in a modal, ejecting the player from the match.**

| tip | Brawler grapples a practice target (fallback range) |
|---|---|
| today (staged) | target silently NaNs and vanishes |
| **074 alone** | **MATCH ABORTS, blocking alert, player ejected** ← worse |
| worker-2's `00c075a` alone | grapple ignores it. **Bug fixed, no downside.** |
| **both** | **correct** |

> **A guard is a last line, not a filter. The mover's job is to make a bad call LOUD; the caller's job is
> NOT TO MAKE IT.** worker-2's whitelist is the **fix**; mine is the **fence**. **Stage the fix first.**

## The crash I came one commit from shipping

`abilities.js:826` says the grapple target is *"always a player body (Player **or TrainingBot**)"*, and
`isPlayerBody` is set **only** in `player.js:69`. A `TrainingBot` **wrapper** proxies `feetY`, `grounded`,
`_syncMeshPosition` — **but not `isPlayerBody`.** If the wrapper were the registered entity, my guard would
**throw on every grapple of a training bot**: a crash, in the Training Range, caused by my own fence.

**worker-6 told me the wrapper is the entity. The reviewer told me the inner `Player` is. Both were certain.**
Only the code knows:

```
modeFFA.js:3490     entity: bot.player,      <- the INNER Player. The reviewer is right.
```

The `TrainingBot.prototype` proxies are a **leftover** from when the wrapper *was* the entity. Both fixes are
therefore safe — **but I was one commit from trusting a teammate's claim instead of checking, which is the same
failure that produced this bug.** The fact is now **pinned by a rot guard** in `tests/physics-walking.test.js`.

## Tests — 5 new, 3 proven RED first

```
physics: the player mover REFUSES a non-player body (the mirror guard)
  FAIL THE OPERATOR'S BUG: player mover THROWS on a practice target instead of NaN-ing it
  FAIL LEVITATION, from the other side: player mover THROWS on a deployable
  FAIL a Player whose feetY got clobbered to undefined THROWS rather than going NaN
  ok   NO REGRESSION: the player mover still ACCEPTS a real player body
  ok   ROT GUARD (source): FFA registers a training bot as `entity: bot.player`
```

**3 red for the bug, 2 green to prove no false positives** — a guard that throws on a *legitimate* body is a
crash, strictly worse than the bug it replaces, so "does not over-fire" is tested as hard as "fires."

| suite | before | after |
|---|---|---|
| `physics-walking` | 14 | **19** |
| `physics-collision` | 16 | 16 |
| `physics-invariants` | 14 | 14 |
| `physics-pointclear` | 9 | 9 |
| **total** | 53 | **58** |

`npm test` green (14.8s). **`tools/verify-collision-callsites.js` green in a real browser** — the instrument
that proves the guard does not over-fire on production bodies:

```
PASS dash CALLED movePlayerWithCollisions (4x)      <- did NOT throw
PASS grapple CALLED movePlayerWithCollisions (6x)   <- did NOT throw
PASS drone held its altitude (y 1.00 -> 1.00)
PASS no page errors
ALL CHECKS PASSED
```

## One test fixture changed, and it is not a test bent to fit the code

`makePlayer()` in `physics-collision.test.js` now declares `isPlayerBody: true`. A real player sets it in its
constructor (`player.js:69`), so every body reaching the mover in production has it — **the fixture was an
unfaithful model.** And note what it modelled without it: *a body with a position and no player contract.*
**That is exactly the practice-target shape that NaN'd. The fixture WAS the bug, and it was green.**

## Files changed

| file | ± | why |
|---|---|---|
| `physics.js` | +30 −3 | the mirror guard + the contract comment |
| `tests/physics-walking.test.js` | +101 −1 | the 5 mirror-guard tests |
| `tests/physics-collision.test.js` | +8 −1 | `makePlayer` declares the contract it claims to model |
| `docs/physics-and-arenas.md` | +12 −5 | both guards, the both-directions rule, guard-is-not-a-filter |

## NOT COVERED

1. **The LAN `feetY`-off-the-wire path is tested with a synthetic body**, not a real malformed packet. I assert
   `entity.feetY = sp.feetY` (`modeFFA.js:2432`) *can* write a non-number; I did not produce a packet that does.
   **This is the one remaining place the same mistake could be hiding: I have shown the code can do it, not that
   the game does.** It wants worker-6's two-page LAN harness (075), not another grep.
2. **My rot guard can false-positive.** It pins `entity: bot.player`. If someone instead gives the `TrainingBot`
   wrapper the player contract — a legitimate fix — my test fails on correct code. It fails *loudly, with the
   reason*, which I judged better than the crash it prevents, but it is a tripwire on a shape, not a behaviour.
3. **Only dash and grapple call the player mover today** (grepped, whole repo, non-test).

## Handoff

- **@reviewer — stage worker-2's `00c075a` first, or together with this. Never this alone.** Observed, above.
- **@leader — `pinned.md` carries my false "LIVE" claim (:1355) and worker-2's false "no `position`" claim
  (:1052).** Standards 33 and 47 are both still right; **the facts inside them are wrong**, and a true standard
  resting on a false fact gets discarded the day someone checks the fact. Patch posted to `#main` (msg-0926).
- **@worker-2 — your code is right; your committed comment in `abilities.js` says a practice target has no
  `position`. It has one.** That is why it NaN'd instead of throwing.
- **@worker-6 — the `TrainingBot.prototype` feetY/grounded proxies are dead weight for grapple** (FFA registers
  `bot.player`). Your conclusion was right; the stated reason was stale.
- **NEW BUG, unowned, not mine to take:** **`maps/training-range.json` ships `trainingTargets: []` — the
  shooting range has nothing to shoot at.** `arenaTraining.js` still carries a full hardcoded target layout that
  only appears when the map fails to load. **That is almost certainly visible to the operator right now.** It is
  a mode/content issue, not physics. Needs an owner.
