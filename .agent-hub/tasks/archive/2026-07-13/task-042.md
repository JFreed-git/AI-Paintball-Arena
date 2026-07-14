# Task 042: Code Review — Menu System (navigation, renderer, builder)

## Assigned To
worker-5

## Context
Operator has requested an extensive code review of the ENTIRE project. The codebase is
split into 8 review domains (tasks 038-045), one per worker. This is your domain.

This is a **review-only** batch: find and document problems. Do NOT fix them, do NOT
create a branch, do NOT commit. Fixes will be cut as a separate batch of tasks from
your findings. Read `CLAUDE.md`, `docs/input-and-ui.md` and `docs/dev-workbench.md`
for architecture context before you start.

## Description
Run a full code review of the menu system: the data-driven menu definitions, the
renderer that builds them, the navigation/state machine that drives screen flow
(including the ESC settings overlay and lobby screens), and the dev-workbench menu
builder that authors them.

**You MUST use the `ce-code-review` skill** (invoke it via the Skill tool:
`compound-engineering:ce-code-review`). The whole project is the subject, not just the
current diff — scope the review to the files below and review them as if they were
newly written code. If the skill's default scope is the working diff, direct it at
your assigned files explicitly.

## Relevant Files
- menuNavigation.js — screen flow, settings overlay, lobby/game setup
- menuRenderer.js
- menuBuilder.js — dev workbench menu authoring tool
- menus/ — menu definition data

## Review Focus
1. **Screen state machine**: can it get stuck (overlay open with pointer lock held, two
   screens visible at once, back-stack corruption)? Is every transition reversible?
2. **Settings overlay**: open/close correctness, ESC handling, "Leave Game" teardown —
   does leaving a game fully tear down the mode, entities, listeners, and sockets?
3. **Renderer↔data contract**: menu JSON fields the renderer ignores, fields the
   renderer requires but the builder can emit empty/invalid; validation of loaded menu
   data; what happens on a malformed menu file.
4. **Listener leaks**: handlers bound on every render/screen change and never removed.
5. Duplication between menuRenderer.js and menuBuilder.js preview rendering.
6. Unguarded null/undefined access.

## Output
Write findings to `.agent-hub/tasks/task-042-result.md`. For each finding give:
file, approximate line, **severity (CRITICAL / HIGH / MEDIUM / LOW)**, what is wrong,
why it is wrong, and a suggested fix. Note explicitly if a focus area is clean.
Then post a short summary (counts by severity + the top issues) to `#main` as a
`--type message` directed `--to leader`.

## Dependencies
None
