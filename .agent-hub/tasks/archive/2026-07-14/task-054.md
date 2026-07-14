# Task 054: Make the tests capable of catching this class of bug

## Assigned To
worker-8

## Standing rules (read .agent-hub/pinned.md)
- **Branch base: `wip/uncommitted-2026-07-13`** — NOT `testing-new-ai-hub`. FFA is broken at HEAD without it.
- **NO MERGES** to `testing-new-ai-hub` or `main`. The reviewer stages passing branches onto `integration/fix-batch-1`.
- Code organisation is YOUR call now (operator). Put code where it belongs; justify it in your writeup.
- Use `ce-work` to implement. Test what you change. Report `done` in `#main` naming your branch.

Branch: `worker-8/task-054`

## Context
worker-4's task-041 C2, and it is the most important finding of the whole review:
**`npm test` passes GREEN on a codebase where FFA throws on the first frame a bot is alive.**
The safety net that should have blocked that commit said "All checks passed." Every green in
this repo is currently worth less than it looks. Fix that first — it is what makes every other
fix in this batch trustworthy.

## Requirements
1. **validate.js is blind to prototype methods.** Its cross-module check builds call sites from
   a regex over `window.NAME(` — so it can NEVER see `entity.update3DHealthBar()`. That exact
   bug is live in the repo right now. Make the static pass able to catch a called-but-undefined
   method on the Player prototype.
2. **Tier 2 never boots FFA.** validate.js contains ZERO references to `startFFAHost` /
   `joinFFAGame`; it only boots the Training Range. So modeFFA.js (124KB, the PRIMARY mode) and
   the entire Socket.IO layer are executed by no test at all. Boot an FFA match with a bot in the
   smoke test and assert it survives N frames without throwing.
3. **Hero-JSON ↔ effect-registry id cross-check** (worker-2's H4): every ability/passive/modifier
   id in `heroes/*.json` must resolve to a registered handler, and vice versa. Static, no browser.
   This catches the `window.playSound` class of bug — 7 abilities silently had no audio for
   months — mechanically, and it catches the next one for free.
4. Prove it: each new check must FAIL on the bug it was written for (git stash the fix, watch it
   go red) and PASS after. Show both in your report. A test that has never failed is not a test.
