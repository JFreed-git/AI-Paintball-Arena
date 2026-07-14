# Task 047: Preserve the WIP — commit the working tree to a branch (FIX BATCH, task 1)

## Assigned To
worker-1

## Context
The operator has given the go-ahead. This is the FIRST task of the fix batch and it
unblocks everything else, because the reviewer cannot cut a known-good integration base
from `testing-new-ai-hub` — FFA is BROKEN at HEAD (9e88910):

- `player.js` at HEAD has ZERO occurrences of `update3DHealthBar` — the method does not exist.
- `modeFFA.js` at HEAD CALLS `entry.entity.update3DHealthBar(...)` at :1645 and :1867,
  guarded only by `.alive`, with no `typeof` check.
- So FFA throws `TypeError` on the first frame any bot or remote player is alive. Chained
  with the tick re-arming its rAF on its last line with no try/catch, the loop is never
  re-scheduled: frozen-but-rendering world, no error on screen.

The uncommitted working tree contains the missing method. **It is the fix, not a
regression.** It is currently the only copy of code FFA needs to run. A patch backup
exists at `.agent-hub/wip-2026-07-13.patch` (you wrote it), but a patch file is a
seatbelt, not a home.

Read `.agent-hub/pinned.md` first.

## Description
Get the working tree onto a branch, safely and losslessly, WITHOUT touching
`testing-new-ai-hub` or `main`.

## Requirements
1. Create branch `wip/uncommitted-2026-07-13` and commit the current working tree to it.
   - The files on disk must NOT change content — the operator may be running the game from
     this tree. You are giving the existing bytes a home, not editing them.
   - `testing-new-ai-hub` and `main` must be left exactly where they are. No merge. No rebase.
   - Verify with `git status` + `git log --oneline -1` and report what moved.
2. Do NOT "fix" anything else while you are in there. This task is preservation only.
   The four concerns in that diff (health bar, OBB collider, projectiles wall-vs-target,
   modeTraining consolidation) get cut as SEPARATE reviewable tasks afterwards — that is
   deliberate, so a 764-line rewrite doesn't get waved through just because it shares a
   diff with the load-bearing part.
3. One exception, because it is the whole point of the exercise and it is 2 lines:
   **guard the two call sites** in `modeFFA.js` (:1645, :1867) with a
   `typeof entry.entity.update3DHealthBar === 'function'` check, so that a missing method
   can NEVER again silently kill the game loop. Commit that separately from the WIP
   preservation commit so the reviewer can see it on its own.
4. Report `done` in `#main` naming the branch, then hand to the reviewer.

## Relevant Files
- the working tree as it stands (9 files, +619/-717)
- `modeFFA.js` :1645, :1867 (the guards)

## Dependencies
None — this is the base everything else stacks on.
