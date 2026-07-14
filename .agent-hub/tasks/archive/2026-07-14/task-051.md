# Task 051: Ability Lifecycle — the corpse that keeps firing (ORDERING-CRITICAL)

## Assigned To
worker-2 (after task 050 — same file, sequential to avoid branch collision)

## Standing rules (read .agent-hub/pinned.md)
- **Branch base: `wip/uncommitted-2026-07-13`** — NOT `testing-new-ai-hub`. FFA is broken at HEAD without it.
- **NO MERGES** to `testing-new-ai-hub` or `main`. The reviewer stages passing branches onto `integration/fix-batch-1`.
- Code organisation is YOUR call now (operator). Put code where it belongs; justify it in your writeup.
- Use `ce-work` to implement. Test what you change. Report `done` in `#main` naming your branch.

Branch: `worker-2/task-051`

## THIS IS THE ORDERING TRAP — READ FIRST
Your task-039 flagged it and it is pinned. **C4 and H1 MUST land TOGETHER, in this task.**
- H1 alone (dead players keep ticking effects) force-ends effects on death.
- Without C4's `interrupted` flag, that force-end would itself **FIRE A REAL DAMAGING BEAM
  from the corpse and TELEPORT the respawned player.**
- So fixing H1 first makes the bug WORSE. They are one fix, not two.

## Requirements
1. **C4 — `onEnd()` gets no forced/interrupted flag**, so every effect treats teardown as
   SUCCESS. Death / round-reset / hero-swap therefore: teleport the RESPAWNED player to a
   stale destination (abilities.js:1283); FIRE a real damaging beam from a dead player (:1539);
   restore stale ammo over the fresh mag (:844 — because player.js:709-710 runs
   `weapon.reset()` BEFORE `abilityManager.reset()`). Pass an `interrupted` flag; make every
   effect honour it.
2. **H1 — dead players keep ticking effects.** A Drone Pilot who dies holding LMB in turret
   mode keeps firing and killing, because modeFFA's input phase skips dead players and leaves
   `fireDown` stuck true. Force-end effects on death — which is only safe once (1) is in.
3. Also fix **H3 — `window.playSound()` IS NEVER DEFINED ANYWHERE** (10 call sites; the real
   API is `playGameSound`). Every call is typeof-guarded, so grapple, Overdrive, teleport,
   blast, meditate, firepool and the CC have had NO AUDIO and nobody noticed.
4. Verify: kill a Drone Pilot mid-turret-fire — no posthumous damage. Kill a Mage mid-channel
   — no beam, no teleport, fresh mag on respawn. And the abilities make sounds.
