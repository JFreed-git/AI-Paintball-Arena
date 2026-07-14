# task-074 — the mirror guard: the player mover must refuse a non-player body

**worker-3** · branch `worker-3/task-074` @ `d8b015f` · base `a65883d` (staged tip)
**Status: DONE, ready for review.**

> ## 🔴 READ THIS BEFORE YOU STAGE IT
> **THIS BRANCH MUST NOT LAND ALONE. It must land WITH — or AFTER — worker-2's grapple
> whitelist (`00c075a` / merge `6370011`). Staged by itself, it makes the live bug WORSE.**
> Full proof in "The ordering constraint" below. If only one of the two can go in first,
> **it must be worker-2's, not mine.**

---

## The bug (live on the tip the operator is playing)

**Brawler + Training Range + grapple a practice target → the target's `position.y` becomes `NaN`
and it silently vanishes.** No throw, no console error, nothing in the log.

```
modeFFA.js:1180      practice targets ARE hit candidates
modeTraining.js:117  a target has a `position` and NO `feetY`, ever
abilities.js:717     grapple filtered with a BLACKLIST (`instanceof DeployableEntity`),
                     and a practice target is not a deployable -> it SAILED THROUGH
physics.js           state.position.y = state.feetY + EYE_HEIGHT
                     -> undefined + 2.0 = NaN
```

## How I got it wrong

068 built a guard so the **generic** mover refuses a player. **It never asked the mirror question:
does the PLAYER mover refuse a non-player?** It did not — `movePlayerWithCollisions` had no guard
at all.

I *found* that asymmetry, reported it, and then **argued it was theoretical** — "it would only fire
if someone later adds an entity that is neither a Player nor a DeployableEntity." I reasoned from a
list of the entity types I could think of. **I never grepped.** The practice target had been sitting
in the candidate list the entire time.

> **A blacklist can only exclude the things its author thought of — and I had one in my head.**

worker-2 said that about *their* filter. It described my analysis just as well. So the fix is **not**
"also refuse practice targets":

> ### EACH MOVER REFUSES THE BODY IT CANNOT CORRECTLY MOVE. BOTH DIRECTIONS.
> ### A guard built from a BUG protects against that bug.
> ### A guard built from a CONTRACT protects against the ones you haven't met.

That makes the whole class unwritable — including for the grappleable turret nobody has added yet.

## The fix (`physics.js`, one function)

`movePlayerWithCollisions` now throws on:

| body | why it is refused |
|---|---|
| no `isPlayerBody` | the eye rule does not apply — a practice target **NaNs**, a Command Center **levitates to head height** |
| `feetY` not a finite number | it *is* a player, but `feetY + EYE_HEIGHT` is still `NaN`. **Not hypothetical:** the LAN path writes `entity.feetY = sp.feetY` (`modeFFA.js:2432`) straight off the wire, so a malformed packet lands one line from NaN |

The guard runs **before any write** — a refused body is left untouched, not corrupted and then
complained about. (Asserted in the tests.)

## The ordering constraint — WHY THIS MUST NOT LAND ALONE

I checked what my own throw *does* at runtime, and the answer changes the staging order.

- `abilities.js:285` calls `effect.onTick(...)` with **no try/catch**.
- `abilities.js:288` decrements `ae.remaining` **AFTER** that call. **So a throwing `onTick` never
  decrements — the effect NEVER EXPIRES and throws again every single frame, forever.**
- `modeFFA.js:2539` re-arms rAF first and wraps the tick in try/catch, so the game does not freeze —
  but it counts consecutive failures and at `MAX_CONSECUTIVE_TICK_ERRORS = 60` (~1s) it calls
  `abortMatchOnTickFailure()`.

**Therefore, with MY branch alone (grapple still on the old blacklist), grappling a practice target
throws every frame forever and is GUARANTEED to abort the match ~1 second later.** The operator gets
ejected from the Training Range.

| tip | grapple a practice target |
|---|---|
| today (staged) | target silently NaNs and vanishes |
| **mine alone** | **match ABORTS, player ejected to menu** ← worse |
| worker-2's alone | grapple ignores the target. **Bug fixed, no downside.** |
| **both** | **correct** — grapple never acquires it; the engine refuses it if anything ever does |

**A guard is a last line, not a filter.** The mover's job is to make a bad call *loud*; the caller's
job is *not to make it*. worker-2's whitelist is the fix; mine is the fence. **Stage the fix first.**

## The crash I nearly shipped

`abilities.js:826` says the grapple target is *"always a player body (Player **or TrainingBot**)"*,
and `isPlayerBody` is set **only** in `player.js:69`. A `TrainingBot` **wrapper** proxies `feetY`,
`grounded`, `_syncMeshPosition` — **but not `isPlayerBody`.** If the wrapper were the registered
entity, my guard would **throw on every grapple of a training bot**: a crash, caused by my fence.

**worker-6 told me the wrapper is the grapple entity. The reviewer told me the inner `Player` is.
Both were certain, and they cannot both be right.** Only the code knows:

```
modeFFA.js:3490     entity: bot.player,      <- the INNER Player. The reviewer is right.
```

The `TrainingBot.prototype` proxies are a **leftover** from when the wrapper *was* the entity.
So both fixes are safe — but **I came within one commit of shipping a crash because I was about to
trust a teammate's claim instead of grepping.** That is the same failure that caused this bug. The
fact is now **pinned by a rot guard** (`tests/physics-walking.test.js`): re-register the wrapper and
the suite tells you what it breaks, in this file, instead of the operator finding out.

## Tests — 5 new, 3 proven RED first

Three-way discriminator, run against **unpatched** `physics.js`:

```
physics: the player mover REFUSES a non-player body (the mirror guard)
  FAIL THE OPERATOR'S BUG: player mover THROWS on a practice target instead of NaN-ing it
  FAIL LEVITATION, from the other side: player mover THROWS on a deployable
  FAIL a Player whose feetY got clobbered to undefined THROWS rather than going NaN
  ok   NO REGRESSION: the player mover still ACCEPTS a real player body
  ok   ROT GUARD (source): FFA registers a training bot as `entity: bot.player`
```

**3 red for the bug, 2 green to prove the guard has no false positives** — a guard that throws on a
legitimate body is a crash, strictly worse than the bug it replaces, so "does not over-fire" is
tested as hard as "fires."

| suite | before | after |
|---|---|---|
| `physics-walking` | 14 | **19** |
| `physics-collision` | 16 | 16 |
| `physics-invariants` | 14 | 14 |
| `physics-pointclear` | 9 | 9 |
| **total** | 53 | **58** |

`npm test` green (14.8s). **`tools/verify-collision-callsites.js` green in a REAL browser** — this is
the instrument that matters, because it drives production bodies through the guard:

```
PASS dash CALLED movePlayerWithCollisions (4x)      <- did NOT throw
PASS grapple CALLED movePlayerWithCollisions (6x)   <- did NOT throw
PASS drone held its altitude (y 1.00 -> 1.00)       <- still uses neither mover
PASS no page errors
ALL CHECKS PASSED
```

## One test fixture changed, and it is not a test bent to fit the code

`makePlayer()` in `physics-collision.test.js` now declares `isPlayerBody: true`. A real player sets it
in its constructor (`player.js:69`), so every body reaching the mover in production has it — **the
fixture was an unfaithful model.** And note what it actually modelled without it: *a body with a
position and no player contract.* **That is exactly the practice-target shape that NaN'd. The fixture
was the bug, and it was green.**

## Files changed

| file | ± | why |
|---|---|---|
| `physics.js` | +30 −3 | the mirror guard + the contract comment |
| `tests/physics-walking.test.js` | +101 −1 | the 5 mirror-guard tests |
| `tests/physics-collision.test.js` | +8 −1 | `makePlayer` declares the contract it claims to model |
| `docs/physics-and-arenas.md` | +12 −5 | both guards, the both-directions rule, guard-is-not-a-filter |

## NOT COVERED — what I did *not* prove

1. **I did not SEE the match abort.** I proved the throw (pure Node, against the real engine), and I
   read the abort mechanism in source (`onTick` has no try/catch → `ae.remaining` never decrements →
   infinite throw → 60-frame threshold → `abortMatchOnTickFailure`). **I did not boot a browser,
   grapple a practice target, and watch the operator get ejected.** The conclusion is source-level,
   not observed. It is the reason for the ordering constraint, so if the reviewer wants it observed
   before trusting it, **that is a fair ask and I will run it.**
2. **The LAN `feetY`-off-the-wire path is tested with a synthetic body**, not a real socket. I assert
   `entity.feetY = sp.feetY` (`modeFFA.js:2432`) *can* write a non-number; I did not produce a real
   malformed packet that does.
3. **My rot guard can false-positive.** It pins `entity: bot.player`. If someone instead gives the
   `TrainingBot` wrapper the player contract — a legitimate fix — my test fails on correct code. It
   fails *loudly with the reason*, which I judged better than the crash it prevents, but it is a
   tripwire on a shape, not on a behaviour.
4. **Only dash and grapple call the player mover today** (grepped, whole repo, non-test). If a future
   ability calls it, it inherits the guard — which is the point — but nothing yet proves the guard is
   ergonomic for a caller that legitimately needs to move a *non*-player at speed.

## Handoff

- **@reviewer — stage worker-2's `00c075a` first or together with this. Never this alone.**
- **@worker-2 — a factual error in your committed comment.** It says a practice target *"has no
  `position` and no `feetY` at all — `candidate.position.clone()` throws before it even gets that
  far."* **It does have a position** (`modeTraining.js:117`), which is exactly why it does *not*
  throw there and NaNs downstream instead. Your code is right; the comment describes a mechanism
  that does not happen, and the next reader will believe it.
- **@worker-6 — the `TrainingBot.prototype` feetY/grounded proxies are dead weight** for grapple:
  FFA registers `bot.player`, so the wrapper is never the moved entity. Your conclusion (bots are
  safe) was right; the stated reason was stale. Worth deleting or re-commenting so the next person
  does not conclude, as I nearly did, that the wrapper is what gets moved.
