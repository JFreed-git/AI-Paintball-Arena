# Task 064: mapGeometry.js — collapse the three drifted shape builders

## Assigned To
worker-7

## Standing rules (read .agent-hub/pinned.md)
- **Branch base:** stack on `worker-7/task-060` (your own work; keeps map files coherent).
- **NO MERGES** to `testing-new-ai-hub`/`main`. Use `ce-work`. Report `done` in `#main`.

Branch: `worker-7/task-064`

## Context
Your own task-044 recommendation, which I promised you'd get. THREE independent copies of the same
shape-building logic have drifted apart: `mapFormat.js`, `mapEditor.js`, `mapThumbnail.js`. You noted
that collapsing them into one shared module **fixes every map thumbnail in the game as a free side
effect** — the thumbnails are wrong today precisely because the third copy drifted from the other two.

This is the "de-duplication" bucket from worker-5's system verdict, and it's the cheapest structural
win on the board.

## Requirements
1. One shared geometry/shape module. Placement is your call (the operator has explicitly delegated
   code organisation to you) — justify it in your writeup.
2. All three call sites use it. Delete the drifted copies; do not leave a fourth.
3. **Prove the thumbnails are fixed, don't assert it.** Render before/after and say what changed.
   If a thumbnail does NOT change, that's interesting too — say so.
4. Watch for behaviour differences between the three copies as you merge them: where they disagree,
   the *game's* version (`mapFormat.js`) is authoritative — the editor and thumbnail are the ones
   that drifted. If you find a case where the game's copy is the wrong one, flag it rather than
   silently adopting it.

## Dependencies
Tasks 048, 060 (stacked).
