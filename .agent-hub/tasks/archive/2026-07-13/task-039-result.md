# Task 039 Result — Code Review: Abilities, Heroes & Weapons

## Status
DONE — review-only. No branch, no commits, no fixes (per batch rules).

## Worker
Worker-2

## Scope
Full-file review (not a diff) at `testing-new-ai-hub` @ `9e88910`, worktree
`AI-Paintball-Arena-worker-2`. 5,934 lines:
`abilities.js` (4115), `heroes.js` (433), `weapon.js` (124), `weaponModifiers.js` (169),
`weaponModels.js` (317), `heroes/{_global,marksman,brawler,slicer,mage,dronePilot}.json`.

## Method
`ce-code-review` skill, `mode:agent`. 8 reviewer personas (correctness, adversarial,
reliability, api-contract, maintainability, performance, testing, project-standards),
then an independent adversarial **validator wave** on every CRITICAL/HIGH finding —
validators were instructed to *refute*. **One HIGH was refuted and dropped** (see
"Dropped by validation"). I additionally hand-verified every mechanical claim
(grep/read both sides) before filing.

Counts: **4 CRITICAL · 4 HIGH · 10 MEDIUM · 6 LOW** (+1 dropped by validation).

---

## CRITICAL

### C1 — `AbilityManager` has NO try/catch around any effect callback; one throw permanently freezes the game loop for everyone
`abilities.js:233` (`update()`), `abilities.js:176` (`activate()`)

Zero `try`/`catch` in lines 176-290 (verified). Every registered effect's
`onActivate`/`onTick`/`onEnd` is invoked bare. Callers are also unguarded
(`modeFFA.js:1538`, `modeFFA.js:1915`, `modeTraining.js:512`).

**Why critical:** this is the *same bug class worker-1/-3/-4 confirmed live on this
branch.* `modeFFA.js`'s `tick()` re-arms `requestAnimationFrame` on its **last line**,
after `simulateHostTick` — so any throw inside the tick means rAF is never re-scheduled:
the world freezes but keeps rendering, with no error surfaced. A single bad callback in
this 4,115-line, untested, fast-growing effect registry takes down the host and every
connected LAN client. The `update3DHealthBar` TypeError worker-4 found is one instance;
this makes the ability system a second, permanently-open door to the same failure.

**Fix:** wrap each per-effect callback (`onTick` ~262-264, `onEnd` ~269-271,
`onActivate` ~190-192) in try/catch; log and force-delete the offending `_activeEffects`
entry so one broken effect cannot wedge the shared loop. (Worker-1's rAF fix is the other
half — neither alone is sufficient.)

### C2 — Drone Pilot's Command Center and drone are INVULNERABLE to all player weapon fire, while dealing full damage
`abilities.js:3185`, `abilities.js:3188` — plus the seam at `modeFFA.js:1075-1089`, `1179-1193`

Two independent, individually-sufficient causes. I verified both sides of each:

1. **Contract break.** `_dpHitProvider` emits `{ entity, playerId }`. The documented
   provider contract (`docs/heroes-and-combat.md:106-111`) and *every other provider*
   emit `{ entity, id, team }` — `modeFFA.js:978`, `modeTraining.js:675,680`. Consumers
   read `c.id` (`modeFFA.js:418,422`). So for the CC/drone, `c.id === undefined`.
   `_dpHitProvider` also omits `team` entirely.
2. **Deeper: deployables are not players.** modeFFA's weapon `onHit` resolves a victim as
   `state.players[victimId]` and returns early on `if (!victimEntry ...)`. The CC and drone
   are `DeployableEntity`, never in `state.players` — so *even with a corrected `id`* they
   can never be damaged by gunfire.

Meanwhile the turret's own `onHit` (`abilities.js:2700-2703`) calls `ent.takeDamage()`
**directly**, so the Drone Pilot deals full damage. Net: an unkillable fortress that shoots
back. `DeployableEntity` has `health`/`maxHealth`/`takeDamage` (2118-2125) that no weapon
can ever reach.

**Fix:** emit the contract key (`id`, plus `team`) from `_dpHitProvider`, AND add a
deployable branch to modeFFA's `onHit` that calls `target.entity.takeDamage()` for entities
not found in `state.players`. **Cross-domain — the modeFFA half is worker-1's file (task 038).**

### C3 — The Command Center destruction branch is provably unreachable dead code
`abilities.js:3265-3268`

```js
if (cc.entity && cc.entity.alive) {          // 3265
  ...
  if (cc.entity.health <= 0) { /* destroy */ }  // 3268 — UNREACHABLE
```
`DeployableEntity.takeDamage` (2118-2125) sets `alive = false` **and** `health = 0` in the
same call. So `health <= 0` implies `alive === false`, which fails the outer guard; and
while `alive` is true, `health > 0`. The two conditions can never both hold. The CC
therefore has no destruction path at all — a *second* independent reason it is immortal,
and it would still be immortal after C2 is fixed. The drone's own check 130 lines later
(`!player._dpDrone.entity.alive`, 3395) shows the intended pattern.

**Fix:** key the destruction branch on `!alive` (mirror line 3395), splitting it out of the
`alive` guard.

### C4 — `onEnd` is called for both natural expiry AND forced teardown, but effects treat it as "the ability succeeded"
`abilities.js:99-109` (`_cleanupActiveEffects`), `abilities.js:270`

`onEnd(player, params)` is passed **no `forced`/`interrupted` flag** — verified at both call
sites. `docs/heroes-and-combat.md:147` explicitly says `onEnd` is "called when duration
expires **or force-ended**." Effects ignore that. Death, round reset, and hero swap all route
through `_cleanupActiveEffects()`. All three symptoms independently validator-confirmed:

- **(a) `teleport.onEnd` (1283)** — the only cancel guard is `player._teleportCancelled`, set
  *only* on right-click (1218). A forced teardown never sets it, so the **confirm** branch
  runs: dying / round-reset / hero-swap with the ghost up **teleports the respawned player
  to a stale destination**, yanking them off their spawn point.
- **(b) `piercingBlast.onEnd` (1539)** — calls `_pbFireBeam` unconditionally whenever
  `_pbCharging` is true, and `_pbFireBeam` (1343) never checks the *attacker's* `alive`.
  **A dead / respawning / disconnecting player fires a real damaging hitscan beam.**
- **(c) `unlimitedAmmo.onEnd` (844)** — `player.js:709-710` runs `weapon.reset()` **then**
  `abilityManager.reset()`. So respawning during Overdrive restores the stale pre-Overdrive
  ammo count *over* the fresh magazine.

**Fix (one change, fixes all three):** pass an `interrupted` flag —
`_cleanupActiveEffects()` calls `effect.onEnd(player, params, true)`, `update()` calls it
with `false`. Then guard: teleport treats interrupted as cancel; piercingBlast only fires on
`!interrupted`; unlimitedAmmo only restores ammo on `!interrupted`. Audit the remaining
`onEnd` handlers for other gameplay side effects. Decide explicitly whether mana drained
during an interrupted charge is refunded.

---

## HIGH

### H1 — Dead players keep ticking effects: the turret keeps firing from beyond the grave
`abilities.js:233` + seam at `modeFFA.js:1534-1538`

`AbilityManager.update()` ticks `_activeEffects` with **no `alive` check**, and modeFFA's
Phase 1c loops **all** player ids with no `entry.alive` guard — while the *input* phase
(`modeFFA.js:1430`) **does** `if (!entry.alive) continue`, which leaves a dead player's
`input.fireDown` **stuck at its last value**. A Drone Pilot who dies in turret mode holding
left-click keeps firing the CC turret — and killing people — every subsequent host tick.
The turret block (3658-3695) checks `_dpMode` and `input`, never `player.alive`.
**Fix:** force-end active effects once on the alive→dead transition, then skip ticking.
Must land *with* C4, or force-ending on death will itself fire a beam / teleport the corpse.

### H2 — Confirming a two-phase ability re-activates it in the same frame
`abilities.js:176` (`activate()`), `abilities.js:1231-1249`

Activation is **not** edge-triggered: the teleport confirm path never clears
`inp.ability1`/`rawInput.ability1` (it only clears `fireDown`), and `modeFFA.js:1546` /
`modeTraining.js:525` re-read that same flag right after `abilityManager.update()` ran
`onEnd`. Teleport's `cooldownMs` is **0** (`mage.json:116`), so `isReady()` never blocks it.
The same Q press that confirms the teleport immediately re-opens a fresh ghost preview —
and mana can be double-spent.
**Fix:** add an `_endedThisTick` guard in `AbilityManager` (set where `_activeEffects` is
deleted; checked in `activate()` after `isReady`). Self-contained; covers firePool and any
future two-phase ability.

### H3 — `window.playSound()` does not exist — every ability sound is silently dropped
`abilities.js:524, 722, 837, 1206, 1425, 1614, 1890, 3251, 3827, 3847`

10 call sites call `window.playSound(...)`. **That function is never defined anywhere in the
repo** (verified repo-wide). The real API is `playGameSound`, used by 8 other files —
including `abilities.js` itself at 2705/2774. Each call is wrapped in
`typeof window.playSound === 'function'`, so it fails **silently**: no crash, no sound.
Grapple, Overdrive, Teleport, Piercing Blast, Meditate, Fire Pool and the CC all have no
audio and nobody noticed.
**Fix:** replace all 10 with `playGameSound(<name>, ...)`; confirm each sound name exists.

### H4 — `validate.js` cannot catch the bug class this review is full of
`validate.js:192` (+ `:201`, `:830`, `:625`)

There is **no cross-check of `heroes/*.json` ability/passive/weaponModifier ids against the
`registerEffect`/`registerWeaponModifier` registries**. A typo'd id ships an ability that
silently does nothing while still burning its cooldown, charge and mana — exactly the
failure mode of H3. `passives[]` has zero schema validation. The Tier-2 exit-cleanup leak
test only exercises `heroIds[0]` (brawler/grappleHook — single-phase), so the two-phase
ghost-preview abilities *most likely to leak on interruption* (teleport, firePool,
deployCommandCenter) are never leak-tested. `testHero` only asserts "no console errors" —
it never reads back mana/cooldown/charge, so a cancel that fails to refund is invisible.
**Fix:** add `checkAbilityIdContract()` (regex the registries, diff against every hero JSON —
same shape as the existing `checkCrossModuleRefs`); loop the exit-cleanup test over all
heroes; assert mana/cooldown unchanged after activate+cancel. This is the highest-leverage
item in the report: it makes the whole class self-policing.

---

## MEDIUM

| # | File:line | Issue |
|---|-----------|-------|
| M1 | `abilities.js:645,1350,1817,2663,2733` | **Friendly fire in TDM.** All 5 ability-damage call sites call `getAllHitCandidates(player)` **without the `team` arg**, so the provider's teammate filter never runs. Fire pool, piercing beam, grapple, turret and drone all damage teammates. TDM is genuinely reachable (`server.js` VALID_MODES; tdm spawns in Arena/Quadrants/Tower; lobby dropdown). Team lives on the mode entry, not the entity, so this needs plumbing. |
| M2 | `abilities.js:114` | **`clearAbilities()` never resets mana.** It clears `_passives/_abilities/_cooldowns/_charges` but not `_hasMana/_mana/_maxMana/_manaRegen*`. Swap Mage → Marksman and the Marksman keeps a regenerating mana pool and a mana bar. (Flagged independently by 3 reviewers.) |
| M3 | `abilities.js:485-486` | **Dash diverges host vs client.** WASD-relative dash is gated on `player.cameraAttached`, false for every remote player on the host — so the host dashes them look-relative while the client predicted WASD-relative. The host *has* `input.moveX/moveZ` (`modeFFA.js:1444-1445`) and simply doesn't use it. Every strafe/backpedal dash rubber-bands. |
| M4 | `abilities.js:3746` | **Dying during the 12s CC build orphans `_dpBuildPreview` in the scene permanently.** The build freezes movement/combat, so dying mid-build is the *expected* outcome — the previews stack. `onEnd` removes `_dpGhost` but not `_dpBuildPreview`; the correct 8-line block already exists in `_dpFullCleanup` (2558-2564) and was simply not copied. |
| M5 | `abilities.js:3275` | **Drone mesh geo/material leak** on the CC-destroyed path: `scene.remove()` with no `.dispose()`, unlike the two *other* teardown paths for the same object (3400-3406, 4079-4086) which both dispose correctly. |
| M6 | `abilities.js:1427` | **`postFireCooldownMs` overwrites the cooldown**, so `mage.json`'s `"cooldownMs": 15000` for Piercing Blast is dead data — the real cooldown is ~1s. The JSON advertises a balance number that does nothing. |
| M7 | `abilities.js:2711, 2780` | **`window._dpPendingShots` grows unbounded** in the Training Range and on non-host clients — a shot record is pushed every ~100ms and only the FFA host ever drains it. Guard the push with the `isHost` pattern already used at 1374/1802, and cap the queue. |
| M8 | `heroes.js:75` | **Built-in `HEROES` fallback has drifted** from `heroes/marksman.json`/`brawler.json` (different weapon stats) and omits slicer/mage/dronePilot entirely. Whatever renders before `loadHeroesFromServer()` resolves shows stale/missing heroes. |
| M9 | `abilities.js:883, 1007, 1817, 295` | **Per-frame allocation in the 60fps tick.** `_getHorizontalLookDir`/`_getFullLookDir` `new`-up THREE objects on *every call*, called every frame from multiple `onTick`s. Teleport's ghost rebuilds a `THREE.Raycaster` **and** recomputes `Box3.setFromObject()` for every solid **every frame**. `_tickActiveFirePools` rebuilds the full hit-candidate roster **per pool, per frame** instead of once per tick. `getHUDState()` allocates a fresh array of objects 3x/frame. The codebase knows better — `getBodyCenter()` is documented as "live Vector3, no allocation". GC pressure → frame stutter. |
| M10 | `abilities.js:1169, 548, 108` | **Duplication that is actively *causing* the bugs above.** (a) teleport, firePool and deployCommandCenter each **hand-roll the same ghost/confirm/cancel state machine** — which is precisely why C4 and H2 exist in some copies and not others. (b) The "remove from scene + dispose geometry + dispose material" block is copy-pasted **~20 times** with no helper — which is precisely why M5 was missed. (c) 5 near-identical `_get*Colliders/Solids` helpers. Extracting a shared two-phase helper + a `_disposeObject3D()` helper is the structural fix behind four separate findings. |

---

## LOW

| # | File:line | Issue |
|---|-----------|-------|
| L1 | `heroes/dronePilot.json:119` | `params.landingRange: 6` is **never read** by any code — dead designer-facing config. |
| L2 | `abilities.js:277` | The **`manaRegen` passive is a no-op**: regen is gated only on `_hasMana`, never `hasPassive('manaRegen')`. Contradicts `docs/heroes-and-combat.md`, which says the passive "enables" regen. Gate it, or fix the doc. |
| L3 | `abilities.js:426` | `registerWeaponModifier('meleeOnly')` is **dead** — no hero JSON references it (Slicer uses `meleeWeapon`). |
| L4 | `abilities.js:2567` | `_dpFullCleanup` deletes Drone-Pilot **HUD DOM nodes with no `cameraAttached` guard** — a *remote/AI* Drone Pilot's death rips the **local** player's build-progress bar out of the DOM. Every other DP HUD site (3026, 3061, 3717, 3740) has the guard. |
| L5 | `abilities.js:586` | **Grapple stun is not refcounted.** Two Brawlers grappling one victim: the first to finish un-stuns them while the second is still dragging. |
| L6 | `validate.js:185` | Hitbox schema doesn't enforce documented invariants: **at most one `isHead`** segment; **capsule `height >= 2*radius`**. |

---

## Dropped by validation (recorded so it isn't re-filed)

**"Hero swap while a CC is deployed orphans the CC/colliders/hit-provider"** — filed by *two*
personas (adversarial + project-standards) as HIGH. **REFUTED** by the validator and dropped.
`modeFFA.js:648-650` already calls `_dpFullCleanup` inside `respawnPlayer()`, which runs
*before* `showRespawnHeroPrompt()` (670) even displays; and `clearAbilities()` never touches
`_dpCC`/`_dpDrone`/`_dpHitProvider` anyway. Every traced `applyHeroToPlayer` call site is
either preceded by that cleanup or acts on a fresh entity.
*Residual risk (real, but not a bug today):* `deployCommandCenter.onEnd` **deliberately**
skips its own teardown and relies on an external caller to have called `_dpFullCleanup`
first — the correctness of hero-swap depends on a convention no code enforces. One new
`applyHeroToPlayer` call site that forgets it re-opens this. Worth hardening when C1-C4 are fixed.

---

## Focus-area coverage (per task brief)

| # | Focus area | Verdict |
|---|-----------|---------|
| 1 | Ability lifecycle (`onEnd` on every exit path; leaks on interrupt) | **NOT clean** — C1, C4, H1, M4, M5 |
| 2 | Cooldown / mana / charge accounting | **NOT clean** — H2 (double-spend), M2 (mana survives swap), M6 (dead cooldown). Charge system itself and the cancel→refund path for teleport/firePool are **correct** (verified: cancel costs no mana and clears the cooldown). |
| 3 | Data↔code contract | **Mostly clean, one real break.** All 10 ability ids, all passives and all weapon-modifier ids in the 6 hero JSONs resolve to exactly one registered handler — **no missing handlers, no orphaned registrations.** Params match or have defaults. The break is H3 (`playSound`) plus dead config L1/L2/L3. |
| 4 | Hero swap / reset | **Mostly clean** — the CC-orphan fear was **refuted** (see above). Real residue: M2 (mana). |
| 5 | AI / bot / remote-player paths | **NOT clean** — M3 (dash), L4 (HUD DOM), and H1 (dead-player tick) all break for non-local players. Per-player state discipline is otherwise **correct**: effect state lives on `player.*`, not in shared module closures — I specifically hunted the shared-closure bug class and did not find it. |
| 6 | Null guards / duplication | **NOT clean** — M10 is the structural root cause behind C4, H2 and M5. |

**Verified clean (no findings filed):** IIFE module wrapping / no leaked globals across all 5
JS files; script load order in `index.html` and `dev.html` matches `docs/file-structure.md`;
tick ordering for turret/drone firing (traced into modeFFA — abilities update *does* run after
physics/mesh-sync and before `updateProjectiles`); the grapple catenary chain correctly mutates
its `BufferAttribute` in place rather than rebuilding geometry per frame; `DeployableEntity`
implements the full hittable interface.

## Testing
No code changed — review only, so nothing to test. `npm test` was not run (would only
re-validate an unmodified tree). All findings were verified by reading both sides of each
contract; every CRITICAL/HIGH additionally survived an independent adversarial validator
instructed to refute it, and one HIGH did not survive and was dropped.

## Notes for the Leader (triage)
- **C1 is the same bug family worker-1/-3/-4 just confirmed.** modeFFA's `tick()` re-arms rAF
  on its last line with no try/catch; `AbilityManager` calls ~30 effect callbacks with no
  try/catch. Fixing only the `update3DHealthBar` TypeError closes one door and leaves this one
  open. **Recommend C1 + worker-1's rAF guard be fixed as one item, by one worker.**
- **C2 spans a seam.** The `_dpHitProvider` half is mine (abilities.js); the `onHit`
  deployable-branch half is **modeFFA (worker-1, task 038)**. It needs one owner or a
  co-worked channel — half a fix leaves the CC immortal.
- **C2 + C3 are the same user-visible bug** ("the Command Center cannot be destroyed") with two
  independent causes. Both must be fixed or the bug persists. Bundle them.
- **C4 + H1 must land together.** H1's fix force-ends effects on death — which, without C4's
  `interrupted` flag, would *itself* fire a piercing beam and teleport the corpse. Fixing H1
  first makes things worse.
- **H4 is the compounding item.** A `validate.js` id-contract check would have caught H3
  mechanically and would catch the next one for free. Cheap, static, no browser.
- **M10 is the structural cause of C4, H2 and M5.** If a fix batch is cut, doing M10 (extract
  the shared two-phase state machine + a dispose helper) *first* makes the others one-liners
  instead of three-way copy-paste. If the Leader wants speed over structure, patch C1-C4
  directly and schedule M10 after.
