# Task 041: Code Review — Input, HUD, Crosshair & In-Game UI

## Assigned To
worker-4

## Context
Operator has requested an extensive code review of the ENTIRE project. The codebase is
split into 8 review domains (tasks 038-045), one per worker. This is your domain.

This is a **review-only** batch: find and document problems. Do NOT fix them, do NOT
create a branch, do NOT commit. Fixes will be cut as a separate batch of tasks from
your findings. Read `CLAUDE.md` and `docs/input-and-ui.md` for architecture context
before you start.

## Description
Run a full code review of the input pipeline, HUD, crosshair system, hero select UI,
and the in-game DOM/CSS.

**You MUST use the `ce-code-review` skill** (invoke it via the Skill tool:
`compound-engineering:ce-code-review`). The whole project is the subject, not just the
current diff — scope the review to the files below and review them as if they were
newly written code. If the skill's default scope is the working diff, direct it at
your assigned files explicitly.

## Relevant Files
- input.js — data-driven keymap, `getInputState()`, unified host input pipeline
- hud.js — health, ammo, ability slots + cooldown fill, mana bar, enemy health bar
- crosshair.js — per-hero crosshair config, ADS
- heroSelectUI.js
- index.html, style.css

## Review Focus
1. **Keymap system**: rebinding correctness (one action ↔ one key; no stale bindings
   left behind), per-hero overrides in localStorage, defaults/reset, conflicting binds,
   corrupt or absent localStorage data, key capture mode escaping cleanly.
2. **Input pipeline**: pointer-lock acquire/release, stuck keys when the window blurs
   or the settings overlay opens, ESC dispatch, input consumed while a menu is open,
   the remote/host input path.
3. **HUD correctness**: cooldown fill synced to the real cooldown timer, HUD state for
   heroes without mana/abilities, HUD reset on hero swap and on death, elements that
   are created but never removed.
4. **Event listeners**: any listener added per-frame, per-round, or per-hero-swap and
   never removed (leak).
5. CSS/DOM: selector collisions, elements referenced in JS that don't exist in
   index.html (and vice versa), layout assumptions that break at other resolutions.
6. Unguarded null/undefined access.

## Output
Write findings to `.agent-hub/tasks/task-041-result.md`. For each finding give:
file, approximate line, **severity (CRITICAL / HIGH / MEDIUM / LOW)**, what is wrong,
why it is wrong, and a suggested fix. Note explicitly if a focus area is clean.
Then post a short summary (counts by severity + the top issues) to `#main` as a
`--type message` directed `--to leader`.

## Dependencies
None
