# Task 091 Result — Make the map editor survivable (D2, D1, B1, B4)

## Status
DONE — implemented, committed, verified. Worker: worker-6.
Branch `worker-6/task-091` @ `0ffc8f2`, based on the post-089 integration tip `b820b25`
(verified `e4358ff`/089 is an ancestor before starting — the dependency the task named).
One file changed: `mapEditor.js`. Nothing merged; reviewer stages.

## What changed (exactly the task's four; nothing else)

**D2 — copy/paste/duplicate now work on spawns.** Added a `selectedSpawnEntry` branch to
`copySelected`, `pasteClipboard`, and `duplicateSelected`, mirroring the existing object logic
but using the spawn id/group generators (`generateSpawnMirrorPairId`/`generateSpawnQuadGroupId`,
`_nextSpawnId`) instead of the object ones. A new `clipboardKind` ('object' | 'spawn') routes
paste to the right target. `JSON`-clone carries 089's `facing` field automatically, and
`rebuildSpawnMeshes()` re-renders the facing arrow on the clones. Copy/duplicate pull in a
selected spawn's linked mirror partner / quad group; paste re-IDs the smp_/sqg_ groups so clones
are independent. **087 can now tune one spawn and clone it instead of placing 20 by hand.**

**D1 — Ctrl/Cmd+S saves; Exit is guarded.** Added `Ctrl/Cmd+S → onSave()` in `onKeyDown`
(placed before the fly-WASD handler so modified 's' doesn't also arm a fly key). Added a `_dirty`
flag set in `pushUndo()` and cleared on save-success / load / new / delete / editor-open; the Exit
button now goes through `requestExitEditor()` which confirms when `_dirty`. `stopEditor()` itself
stays prompt-free for programmatic teardown (e.g. a match start), so only the user-facing Exit
click prompts. New already confirmed; Exit now matches.

**B1 — selecting no longer pollutes undo.** Removed the four `pushUndo()` calls from the
select-click branch of `onMouseDown` (target/bot/spawn/object). Undo is now snapshotted on the
**first** move of a drag or a spawn-turn (gated by `_dragUndoPushed`, reset on `mouseup`), so a
plain select pushes nothing and the 50-deep stack stops filling with no-op selection snapshots.
Ctrl+Z now walks back real edits.

**B4 — implicit globals fixed.** Declared `_nextSpawnMirrorPairId` and `_nextSpawnQuadGroupId`
with `var` in the module scope (they were assigned with no `var` in `recalcNextSpawnMirrorIds()`,
creating implicit `window` globals that broke the IIFE isolation the codebase relies on).

## Out of scope — left filed, NOT touched (per task)
B2 (geometry/material disposal leak), B3 (mirror partners get `team:0` — flagged to worker-3 for
087), B5 (delete-map no undo), D3 (key legend), D4 (per-keystroke undo granularity), D5
(supportedModes vs pruned spawns), D6. No scope creep.

## Verification
- **`node -c mapEditor.js`** → clean.
- **`node validate.js --tier1`** → exit 0 (2 pre-existing Arena.json TDM spawn-distance warnings,
  unrelated to this change).
- **Red→green differential for B1 and D2 (the two the task required red-first proof for)** — a
  welded control ran the SAME discriminating predicate against the old blob and the fix:
  - Method (stash-free, non-destructive): committed the fix FIRST (`0ffc8f2`), then
    `git show b820b25:mapEditor.js` into a scratch file and diffed predicates. Used `git show`,
    NOT `git checkout <ref> -- <path>` — nothing uncommitted was ever at risk (the trap the task
    warned about, that has bitten two people, was structurally avoided).
  - OLD `b820b25`: `{d2_spawnsSupported:false, b1_fixed:false}` → **RED** (Ctrl+C/V/D on a spawn
    is a no-op; a plain select pushes undo).
  - NEW `0ffc8f2`: `{d2_spawnsSupported:true, b1_fixed:true}` → **GREEN**.
  - Control fires RED on OLD (the predicate discriminates — it is not vacuously green) and GREEN
    on NEW. Exit 0.

## What I did NOT cover
1. **Live Electron click-through.** `mapEditor.js` loads only in `dev.html` (Electron dev
   workbench), NOT `index.html`, so the `npm test` Puppeteer smoke test (which boots the browser
   build) does not exercise it — running it would neither test this change nor be worth a browser
   boot while 078/087 are on the box. Verification is static (tier-1 + node -c + differential +
   reasoning), matching the 056 precedent for Electron-only files. A human should click through in
   `npm run dev`: copy/duplicate/paste a spawn (incl. a mirror pair and a quad group), Ctrl+S,
   and Exit-with-unsaved to confirm the prompt.
2. **Interaction of the spawn clone with 089's live facing render** beyond "rebuildSpawnMeshes
   redraws the arrow from `sp.facing`" (read, not run) — a play-test should confirm a duplicated
   spawn shows the same arrow direction as its source.
3. **Paste-into-a-different-spawn-mode** (copy in FFA, switch to TDM, paste) is intentionally
   "paste into current mode" — reasoned correct, not exercised live.
4. The out-of-scope findings (B2/B3/B5/D3/D4/D5/D6) remain as filed in `task-090-result.md`.
