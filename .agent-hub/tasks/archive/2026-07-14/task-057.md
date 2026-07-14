# Task 057: Delete the abandoned menu-builder layer + make the settings overlay actually pause

## Assigned To
worker-5

## Standing rules (read .agent-hub/pinned.md)
- **Branch base: `wip/uncommitted-2026-07-13`** — NOT `testing-new-ai-hub`. FFA is broken at HEAD without it.
- **NO MERGES** to `testing-new-ai-hub` or `main`. The reviewer stages passing branches onto `integration/fix-batch-1`.
- Code organisation is YOUR call now (operator). Put code where it belongs; justify it in your writeup.
- Use `ce-work` to implement. Test what you change. Report `done` in `#main` naming your branch.

Branch: `worker-5/task-057`

## Context
Your own task-042 + task-046. You called it: the JSON menu-renderer + drag/drop builder is a
half-finished refactor that never worked end-to-end — 3 of 8 screens, dead `action` field, no
`menus/` dir, authored menus cannot even display in-game. **DELETE it (~1900 lines).** This is
one of only three things in the entire codebase you judged rotten, and it is the cheapest of them.

## Requirements
1. Delete `menuBuilder.js` + the MENU_DEFAULTS/JSON-renderer layer. Remove it from the dev
   workbench, the load order, and the docs. Deleting 1900 lines of never-working code is a
   feature, not a loss — but PROVE nothing live depended on it before you cut.
2. **H3 — the settings overlay PAUSES NOTHING.** `isSettingsOpen()` is consulted in exactly ONE
   place repo-wide (input.js:163, a pointer-lock heuristic) — never in the keydown path, never in
   either tick. **You can be shot and killed while reading the Keybinds tab, and WASD still drives
   your player.** Note the seam: worker-4's task 053 is building the single "is gameplay input
   live?" predicate — USE IT rather than inventing a ninth loose boolean. Coordinate with them.
3. **H2 — one malformed custom menu bricks the entire menu system** (no validation, retry loop,
   `bindUI` never runs). Fail soft.
