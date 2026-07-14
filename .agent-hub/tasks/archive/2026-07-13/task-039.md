# Task 039: Code Review — Abilities, Heroes & Weapons

## Assigned To
worker-2

## Context
Operator has requested an extensive code review of the ENTIRE project. The codebase is
split into 8 review domains (tasks 038-045), one per worker. This is your domain.

This is a **review-only** batch: find and document problems. Do NOT fix them, do NOT
create a branch, do NOT commit. Fixes will be cut as a separate batch of tasks from
your findings. Read `CLAUDE.md` and `docs/heroes-and-combat.md` for architecture
context before you start.

## Description
Run a full code review of the ability system, hero data pipeline, and weapon system.
abilities.js is the largest gameplay module (~4100 lines) and has grown fast — expect
accumulated debt. Look for correctness bugs, lifecycle leaks, data/code contract
mismatches, missing edge cases, and duplication.

**You MUST use the `ce-code-review` skill** (invoke it via the Skill tool:
`compound-engineering:ce-code-review`). The whole project is the subject, not just the
current diff — scope the review to the files below and review them as if they were
newly written code. If the skill's default scope is the working diff, direct it at
your assigned files explicitly.

## Relevant Files
- abilities.js — AbilityManager + every registered passive/active effect (dash, double
  jump, grapple hook, unlimited ammo, back shield, sprint lockout, mage teleport /
  piercing blast / meditate, mana system)
- heroes.js — applyHeroToPlayer, hero registry
- heroes/*.json — marksman, brawler, slicer, mage, dronePilot, _global
- weapon.js, weaponModifiers.js, weaponModels.js

## Review Focus
1. **Ability lifecycle**: onActivate / onTick / onEnd symmetry. Is onEnd ALWAYS called
   (death, round end, hero swap, reset, clearAbilities, disconnect)? Any effect that
   leaks state, meshes, or timers if it is interrupted?
2. **Cooldown / mana accounting**: double-spend, negative values, refunds on cancel,
   regen-delay timer resets, cooldown vs duration confusion.
3. **Data↔code contract**: does every ability/passive id referenced in `heroes/*.json`
   exist in the effect registry, and vice versa? Any required field missing from a
   hero JSON? Any hardcoded value that the vision says must be data-driven?
4. **Hero swap / reset**: does applyHeroToPlayer fully clear the previous hero's
   abilities, passives, and weapon state?
5. **AI vs local player paths**: effects that assume a camera or a local player and
   would break for a bot (or a remote player).
6. Unguarded null/undefined access; duplication across effects that should share a helper.

## Output
Write findings to `.agent-hub/tasks/task-039-result.md`. For each finding give:
file, approximate line, **severity (CRITICAL / HIGH / MEDIUM / LOW)**, what is wrong,
why it is wrong, and a suggested fix. Note explicitly if a focus area is clean.
Then post a short summary (counts by severity + the top issues) to `#main` as a
`--type message` directed `--to leader`.

## Dependencies
None
