# Task 038: Code Review — Core Game Loop & Game Modes

## Assigned To
worker-1

## Context
Operator has requested an extensive code review of the ENTIRE project. The codebase is
split into 8 review domains (tasks 038-045), one per worker. This is your domain.

This is a **review-only** batch: find and document problems. Do NOT fix them, do NOT
create a branch, do NOT commit. Fixes will be cut as a separate batch of tasks from
your findings. Read `CLAUDE.md` and the relevant `docs/*.md` for architecture context
before you start.

## Description
Run a full code review of the core game loop and game-mode modules. Look for
correctness bugs, tick-ordering violations, state-management errors, memory/entity
leaks, missing edge cases, dead code, and duplication.

**You MUST use the `ce-code-review` skill** (invoke it via the Skill tool:
`compound-engineering:ce-code-review`). The whole project is the subject, not just the
current diff — scope the review to the files below and review them as if they were
newly written code. If the skill's default scope is the working diff, direct it at
your assigned files explicitly.

## Relevant Files
- game.js — bootstrap, shared scene/camera/renderer globals, main loop
- modeFFA.js — FFA host/client, tick, round flow, respawn, networking hooks
- modeTraining.js — training range mode
- roundFlow.js
- ffaScoreboard.js
- test-modes.js

## Review Focus
1. **Tick ordering** (see CLAUDE.md "Key Rules"): every mode tick must update ALL
   entity physics and call `_syncMeshPosition()` BEFORE `handlePlayerShooting()` /
   `sharedFireWeapon()` and `updateProjectiles(dt)`; hitbox visuals updated after.
   Verify both modes obey this.
2. Entity lifecycle — are players/bots/projectiles/meshes removed from the scene and
   from all tracking arrays on death, round end, and mode exit? Any leaks?
3. Host-authoritative state: what happens on client/host desync, late join, or a
   player disconnecting mid-round?
4. Round flow: start/end conditions, scoreboard correctness, respawn timing.
5. Unguarded null/undefined access; assumptions about globals set by other modules.
6. Dead code and duplication between modeFFA.js and modeTraining.js.

## Output
Write findings to `.agent-hub/tasks/task-038-result.md`. For each finding give:
file, approximate line, **severity (CRITICAL / HIGH / MEDIUM / LOW)**, what is wrong,
why it is wrong, and a suggested fix. Note explicitly if a focus area is clean.
Then post a short summary (counts by severity + the top issues) to `#main` as a
`--type message` directed `--to leader`.

## Dependencies
None
