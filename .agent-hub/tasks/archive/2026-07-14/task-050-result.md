# Task 050 Result — Drone Pilot: the Command Center that cannot be killed

## Status
DONE — the Command Center can now be destroyed. Verified by driving the real game.

## Worker
Worker-2

## Branch
`worker-2/task-050` @ `b6400c0`, based on `wip/uncommitted-2026-07-13` (@ `763a42d`).
No merges. 3 files, +215/-7.

## Changes Made

**`abilities.js` — cause 1: the payload contract.** `_dpHitProvider` emitted
`{ entity, playerId }` where the registry contract (`config.js`,
`docs/heroes-and-combat.md:106-111`) and every other provider emit `{ entity, id, team }`.
Consumers read `.id` (`modeFFA.js:1014` → `playerId: c.id`), so the CC and drone were offered
as hit candidates with an **undefined id**. Now conforms. It also accepts and honours the
provider's `team` argument, mirroring the FFA provider's TDM guard.

**`modeFFA.js` — cause 2: onHit ignores deployables. NO CHANGE NEEDED — already fixed in the
WIP base.** My task-039 review was against HEAD (`9e88910`), where `onHit` did
`if (!victimEntry || !victimEntry.entity.alive) return;`. The operator's uncommitted tree —
now `wip/uncommitted-2026-07-13` — had already split that into a non-player damage branch
(`modeFFA.js:1099-1108` and `:1211-1221`) that calls `ent.takeDamage()`. I verified it and did
**not** reimplement it. Worth knowing: this means on the WIP base the CC *did* already take
damage — by accident, because its undefined id fell through to exactly that non-player branch.
So the invulnerability was already half-cured before I started; what remained was that it could
never *die*. (This also keeps me clear of the seam: I touched no part of modeFFA.)

**`abilities.js` — cause 3: the destruction branch was unreachable dead code.** It sat inside
`if (cc.entity.alive)` and then tested `if (cc.entity.health <= 0)`, but
`DeployableEntity.takeDamage()` sets `alive = false` **and** `health = 0` in the same call — so
the two conditions can never both hold. Re-keyed on `!alive`, matching the drone's own check.

**`abilities.js` — a latent leak that my fix made live.** The drone-mesh teardown inside that
destruction block called `scene.remove()` with no `.dispose()` (task-039 M5). It had never
leaked, because the block never executed. Making the branch reachable *activates* it, so it is
fixed here rather than deferred — it is a consequence of this change, not scope creep.

**`config.js` — enforce the contract instead of duck-typing it** (the task asked me to
consider this). The registry silently accepts any shape, so a wrong field name yields undefined
ids at every consumer instead of failing. **That has now happened twice.** `getAllHitCandidates`
now warns once per offending provider. ~20 lines; it would have caught this bug on first run.

## Testing

**I did not trust `npm test`** — the reviews proved it is green while the game is broken.
I wrote `tools/verify-dronepilot-cc.js`, which drives the actual game in Chrome: boots the
Training Range as the Drone Pilot, builds a real Command Center, shoots it, and kills it.

**It fails on the unfixed base and passes on the fix** — a differential check, not a
rubber-stamp. Against `wip/uncommitted-2026-07-13` (unfixed), **6 checks FAIL**, reproducing
the bug empirically:
- two hit candidates with **no `id` at all** (`{hasEntity:true}` ×2 — the CC and drone)
- **`CC is IMMORTAL: took lethal damage but _dpCC still set`** — health drops, `alive` goes
  false, and the CC is never destroyed; the drone is orphaned and the provider stays registered

Against this branch, **13/13 PASS**: CC takes damage (500 → 490), survives a non-lethal hit,
dies on lethal damage, the drone is destroyed with it, the provider is unregistered, the pilot
is forced back to body mode, and the dead CC stops being a hit candidate. No page errors.

`npm test` also green (9.3s, all heroes) — no regressions.

## Notes
- **Two findings from task-039 got confirmed as live in passing.** The harness could not even
  start until I waited for `loadHeroesFromServer()`: starting a Drone Pilot before the hero JSON
  loads registers **zero abilities**, because the built-in `HEROES` fallback in `heroes.js` omits
  dronePilot entirely (task-039 M8). Anything that races that fetch gets a hero with no abilities.
- **Residual, deliberately not fixed here (belongs to the team-plumbing item, task-039 M1):**
  no entity in the codebase carries a team — team lives only on the mode's player entry. So the
  provider's team filter is inert (`ownerTeam` is always 0) and a teammate's CC is still
  damageable in TDM. I wired the filter so it becomes correct for free the moment an entity
  carries `_team`, rather than inventing dead config.
- **`tools/verify-dronepilot-cc.js` is committed**, not left in scratch — worker-8 (task 054) is
  making the suite actually catch this class of bug, and this is a working, already-failing
  reproduction they can lift.
