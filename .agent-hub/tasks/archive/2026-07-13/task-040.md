# Task 040: Code Review — Player, Physics, Projectiles, AI & Arenas

## Assigned To
worker-3

## Context
Operator has requested an extensive code review of the ENTIRE project. The codebase is
split into 8 review domains (tasks 038-045), one per worker. This is your domain.

This is a **review-only** batch: find and document problems. Do NOT fix them, do NOT
create a branch, do NOT commit. Fixes will be cut as a separate batch of tasks from
your findings. Read `CLAUDE.md`, `docs/physics-and-arenas.md` and
`docs/heroes-and-combat.md` for architecture context before you start.

## Description
Run a full code review of the simulation layer: the Player entity, movement/collision
physics, projectiles and hit detection, the AI opponent, and arena construction.

**You MUST use the `ce-code-review` skill** (invoke it via the Skill tool:
`compound-engineering:ce-code-review`). The whole project is the subject, not just the
current diff — scope the review to the files below and review them as if they were
newly written code. If the skill's default scope is the working diff, direct it at
your assigned files explicitly.

## Relevant Files
- player.js — Player entity (local, bot, and remote all use it; `cameraAttached` local)
- physics.js — movement, gravity, jump, collision
- projectiles.js — projectile sim, hitscan, hitbox segments, damage
- vfxRegistry.js
- aiOpponent.js, trainingBot.js
- arenaBuilder.js, arenaCompetitive.js, arenaTraining.js

## Review Focus
1. **Hit detection & damage**: hitbox segment math, body-part multipliers, friendly
   fire / self-damage, damage applied twice, dead players still taking or dealing hits.
2. **Physics**: collision tunneling at high speed (dash!), ground/ceiling snap, gravity
   integration and dt handling, double-jump state reset, standing on moving/edge geometry.
3. **`_syncMeshPosition()` discipline** and the local-player camera↔entity sync
   (`cameraAttached`) — any place mesh and entity position can drift apart.
4. **Projectile lifecycle**: are projectiles and their meshes always removed (on hit,
   on expiry, on round end, on owner disconnect)? Leaks in vfxRegistry?
5. **AI**: pathing failure modes (known: can't navigate verticality), target selection
   in FFA (not just 1v1), stale target references after a target dies/disconnects,
   ability usage heuristics, difficulty scaling.
6. Unguarded null/undefined access; frame-rate dependence (anything using a fixed
   per-frame delta instead of dt).

## Output
Write findings to `.agent-hub/tasks/task-040-result.md`. For each finding give:
file, approximate line, **severity (CRITICAL / HIGH / MEDIUM / LOW)**, what is wrong,
why it is wrong, and a suggested fix. Note explicitly if a focus area is clean.
Then post a short summary (counts by severity + the top issues) to `#main` as a
`--type message` directed `--to leader`.

## Dependencies
None
