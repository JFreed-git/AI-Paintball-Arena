# Task 051 Result — Ability Lifecycle: the corpse that keeps firing

## Status
DONE. The corpse no longer fires, and the abilities make sounds for the first time.

## Worker
Worker-2

## Branch
`worker-2/task-051` @ `f740653`. **STACKED on `worker-2/task-050`** (@ `b6400c0`), not on the
WIP base — 050 and 051 touch the same regions of `abilities.js`, so stacking keeps them
conflict-free. **Reviewer: merge `worker-2/task-050` FIRST, then `worker-2/task-051`.**
10 files, +398/-25. No merges to protected branches.

## The ordering trap was real, and the code confirmed exactly why

`Player.takeDamage()` sets `alive = false` and does **no** ability cleanup. Cleanup only happens
in `resetForRound()` — which runs at **RESPAWN** (`player.js:809-810`, `weapon.reset()` then
`abilityManager.reset()`). So on the unfixed tree `onEnd` fires *after* the player is alive again
at their spawn point. That is precisely why an interrupted teleport moves the *respawned* player.

H1's fix force-ends effects on death. Landing it **without** C4 would have made the force-end
itself fire the beam and teleport the corpse. They are one fix.

## Changes Made

**C4 — `onEnd(player, params, interrupted)`.** Every path into `_cleanupActiveEffects()` (death,
round reset, hero swap) is a teardown and passes `interrupted: true`; natural expiry in
`update()` passes `false`. All 8 `onEnd` handlers audited; the ones with gameplay side effects
now honour it:
- **teleport** — a forced end is now a CANCEL (it used to CONFIRM).
- **piercingBlast** — no longer fires the beam on a forced end.
- **unlimitedAmmo** — no longer restores stale ammo over the fresh magazine.
- **firePool / deployCommandCenter** — an interrupted preview never became a pool or a CC, so it
  refunds the cooldown like an explicit cancel.
- **dash / grapple / meditate** — pure cleanup, no side effects; verified, unchanged.

**C4 bonus — `deployCommandCenter.onEnd` now disposes `_dpBuildPreview`** (task-039 M4). The build
freezes the player for its entire duration, so dying mid-build is the *expected* outcome — and
that mesh was orphaned in the scene every single time.

**H1 — `AbilityManager.update()` returns early for a dead player**, force-ending active effects
exactly once on the alive→dead transition. Safe only because C4 is in.

**H3 — this was two bugs stacked, not one.** `window.playSound()` never existed anywhere; all 10
call sites now call the real API (`playGameSound`). **But that alone still produced silence:**
none of the 7 ability sound events existed in the registry, and they were not in `audio.js`'s
`_synthesisOnlyEvents`, so `playGameSound('dash')` fell through to the file-based hero-sample path,
found no mapping, and was silent. So I registered the 7 events and authored the 7 procedural
sounds. **Requirement 4 ("the abilities make sounds") is not satisfiable by the rename alone** —
that is why this touches `audio.js` and `sounds/`.

## Testing

`tools/verify-ability-lifecycle.js` drives the real game. **Differential, and it caught two of my
own bad checks before I trusted them:**

| | unfixed base | this branch |
|---|---|---|
| **7 checks FAIL** | | |
| respawned player teleported off spawn | **moved 7.25 units** | stays at spawn (0.00) |
| corpse fires the piercing beam | **1 beam shot after death** | 0 |
| stale ammo over fresh mag | **got 3, expected 30** | fresh 30/30 |
| dead player keeps ticking | **20 onTick calls on a corpse** | 0 |
| effects active on a corpse | **1** | 0 |
| `onEnd` interrupted flag | **null** | `true` |
| ability sounds in registry | **all 7 missing** | all 7 present |

**Result: 7 FAIL on the base → 17/17 PASS here.** Regression: task-050's CC harness still fully
green on this tree. `npm test` green (9.5s) — which, as this batch established, proves little on
its own; the differential harness is the real evidence.

**Two false passes I caught and fixed in my own harness** (worth stating, because either would
have let a bug through):
1. I first checked the corpse-beam by seeing whether a bot **lost health**. It passed on the
   *unfixed* base — the beam fired and simply **missed**, because the live game loop rewrites the
   camera every frame. Now I spy on the beam being **fired**, not on it hitting.
2. That spy then had to watch **both** sound APIs — the unfixed tree calls
   `window.playSound('beam')` and the fixed tree calls `playGameSound('beam')`. Spying on one
   would have counted zero on the other tree and false-passed again.
3. My first H1 check used the CC turret's shots and **passed on the base** (the range respawns too
   fast to observe them). Replaced with a probe effect that counts its own `onTick` calls — a
   direct, mode-agnostic assertion of the mechanism.

## Notes
- **I nearly shipped the exact bug class I reviewed.** My first draft of the 7 sound files used
  `startFrequency` / `frequencies` — `audio.js` actually reads `startFreq` / `notes`. Unread params
  are silently ignored, so 4 of the sounds would have been silent with no error. I checked every
  param against the synth functions; all 7 now use only params the code reads.
- **Seam note:** this touches `audio.js` and `sounds/` (worker-8's review domain, task 045).
  Worker-8's fix tasks are 054/055 (`validate.js`, `server.js`), so no collision expected — but
  worker-8 should know: I added 7 keys to `_synthesisOnlyEvents` and 7 files to `sounds/`.
  Flagging per the operator's "justify it, don't ask permission" guidance.
- **Both harnesses are committed under `tools/`** — worker-8 (task 054) can lift them straight
  into the suite; they are already-failing reproductions of a bug class the current suite cannot
  see.
