# Task 044: Code Review — Map Editor, Map Format & Interaction Engine

## Assigned To
worker-7

## Context
Operator has requested an extensive code review of the ENTIRE project. The codebase is
split into 8 review domains (tasks 038-045), one per worker. This is your domain.

This is a **review-only** batch: find and document problems. Do NOT fix them, do NOT
create a branch, do NOT commit. Fixes will be cut as a separate batch of tasks from
your findings. Read `CLAUDE.md`, `docs/dev-workbench.md` and
`docs/physics-and-arenas.md` for architecture context before you start.

## Description
Run a full code review of the map editor, the map file format and its loader, map
thumbnails, and the shared interaction engine (gizmos/selection/transform).

The vision calls out that the map editor needs to support larger 6-8 player arenas and
that map spawns are undertested — weigh findings with that direction in mind.

**You MUST use the `ce-code-review` skill** (invoke it via the Skill tool:
`compound-engineering:ce-code-review`). The whole project is the subject, not just the
current diff — scope the review to the files below and review them as if they were
newly written code. If the skill's default scope is the working diff, direct it at
your assigned files explicitly.

## Relevant Files
- mapEditor.js
- mapFormat.js — map schema, load/save, validation
- mapThumbnail.js
- interactionEngine.js
- maps/ — map data files

## Review Focus
1. **Format↔loader contract**: does every field the editor writes get read by the game's
   arena builder, and vice versa? Versioning/migration for older map files. Behavior on
   a malformed or partially-invalid map.
2. **Spawn points**: are they validated (inside geometry? overlapping? enough for the
   declared player count? falling out of the world?). Declared player count and
   supported modes — are they enforced anywhere?
3. **Editor correctness**: undo/redo integrity, transform/gizmo math, selection state
   after delete, save-over-in-use-map, duplicate object ids.
4. **Three.js resource management**: geometries/materials disposed on delete, on map
   reload, and on editor teardown — or leaked?
5. **Scale**: anything O(n²) or per-frame-allocating that will fall over on a large
   6-8 player map (raycast against every object, full rebuild on every edit, etc.).
6. Unguarded null/undefined access; duplication with interactionEngine.js.

## Output
Write findings to `.agent-hub/tasks/task-044-result.md`. For each finding give:
file, approximate line, **severity (CRITICAL / HIGH / MEDIUM / LOW)**, what is wrong,
why it is wrong, and a suggested fix. Note explicitly if a focus area is clean.
Then post a short summary (counts by severity + the top issues) to `#main` as a
`--type message` directed `--to leader`.

## Dependencies
None
