# Task 043: Code Review — Dev Workbench Core & Hero Editor

## Assigned To
worker-6

## Context
Operator has requested an extensive code review of the ENTIRE project. The codebase is
split into 8 review domains (tasks 038-045), one per worker. This is your domain.

This is a **review-only** batch: find and document problems. Do NOT fix them, do NOT
create a branch, do NOT commit. Fixes will be cut as a separate batch of tasks from
your findings. Read `CLAUDE.md` and `docs/dev-workbench.md` for architecture context
before you start.

## Description
Run a full code review of the Electron dev workbench shell and the Hero Editor.
devHeroEditor.js is the single largest file in the project (~5300 lines) and the
vision doc notes the dev tools carry known bugs (e.g. snap-to-center is broken) — this
domain is expected to be rich in findings.

**You MUST use the `ce-code-review` skill** (invoke it via the Skill tool:
`compound-engineering:ce-code-review`). The whole project is the subject, not just the
current diff — scope the review to the files below and review them as if they were
newly written code. If the skill's default scope is the working diff, direct it at
your assigned files explicitly.

## Relevant Files
- devHeroEditor.js — hero editor (model, hitboxes, weapon stats, abilities, traits)
- devApp.js — workbench shell / tab host
- devConsole.js, devSplitScreen.js, devAudioManager.js
- dev.html, devApp.css
- electron-main.js, electron-preload.js, electron-fetch-shim.js

## Review Focus
1. **Hero data round-trip**: does the editor read and write `heroes/*.json` losslessly?
   Can it drop or silently default a field the game requires (abilities, passives,
   traits, hitbox segments)? Is saved output validated before write?
2. **Known-broken behaviors**: snap-to-center, and anything else visibly wrong — confirm
   the root cause with file:line rather than restating the symptom.
3. **Editor↔game drift**: fields the game reads that the editor cannot edit, and fields
   the editor writes that nothing reads. The vision requires abilities to be fully
   data-driven and tunable — flag anything still hardcoded.
4. **Electron surface**: preload/IPC exposure, the fetch shim, file-write paths, any
   unguarded `require`/node access from the renderer.
5. **Three.js resource management in the editor**: geometries/materials/meshes created
   on every edit or re-render and never disposed (leak on repeated tweaks).
6. Unguarded null/undefined access; dead code; duplication with the main game's
   hero/weapon code that should be shared.

## Output
Write findings to `.agent-hub/tasks/task-043-result.md`. For each finding give:
file, approximate line, **severity (CRITICAL / HIGH / MEDIUM / LOW)**, what is wrong,
why it is wrong, and a suggested fix. Note explicitly if a focus area is clean.
Then post a short summary (counts by severity + the top issues) to `#main` as a
`--type message` directed `--to leader`.

## Dependencies
None
