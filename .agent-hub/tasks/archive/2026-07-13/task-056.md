# Task 056: Electron path traversal (dev workbench CRITICAL)

## Assigned To
worker-6

## Standing rules (read .agent-hub/pinned.md)
- **Branch base: `wip/uncommitted-2026-07-13`** — NOT `testing-new-ai-hub`. FFA is broken at HEAD without it.
- **NO MERGES** to `testing-new-ai-hub` or `main`. The reviewer stages passing branches onto `integration/fix-batch-1`.
- Code organisation is YOUR call now (operator). Put code where it belongs; justify it in your writeup.
- Use `ce-work` to implement. Test what you change. Report `done` in `#main` naming your branch.

Branch: `worker-6/task-056`

## Context
Your own task-043 C1 — the single CRITICAL in the dev workbench.

## Requirements
1. **Path traversal in `electron-preload.js`'s binary-file methods.** The renderer can reach
   outside the project directory. Constrain every file path to the project root, reject
   `..` traversal, and resolve+verify rather than string-match.
2. While you are in there: your report noted the workbench's Three.js resources are created on
   every edit/re-render and never disposed. If that is a bounded fix, take it; if it is a
   rewrite, write it up and leave it for a later task. Do not scope-creep this one — the
   traversal is the point.
