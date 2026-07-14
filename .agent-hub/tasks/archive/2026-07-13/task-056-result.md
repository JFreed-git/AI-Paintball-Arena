# Task 056 Result — Fix: Electron path traversal (dev workbench CRITICAL)

## Status
DONE — committed on branch `worker-6/task-056` (commit 5f9d955), ready for review.
Base: `wip/uncommitted-2026-07-13` @ 763a42d (the guarded WIP + FFA fix). No merge to
`testing-new-ai-hub`/`main` — reviewer stages onto `integration/fix-batch-1`.

## Worker
worker-6 (implemented with ce-work)

## Branch
`worker-6/task-056` — one commit, 2 files, +40/-8.

## Changes Made

### PRIMARY — path traversal fix (`electron-preload.js`)
Root cause (my task-043 C1): the five binary-file devAPI methods passed a caller-supplied
`filename` straight into `path.join(dir, filename)` with **no validation**, unlike the JSON
methods which run every name through `sanitize()`. Because the fetch shim
`decodeURIComponent`s the URL segment (`electron-fetch-shim.js:29-30`) and forwards it verbatim,
a renderer-reachable `../server.js` (or `..%2f..%2fserver.js`) escaped `BASE` → arbitrary file
write/delete/read outside the project dir, including overwriting the spawned `server.js` (RCE).

- **Added `safeFilePath(dir, filename, allowedExt)` helper** (`electron-preload.js:102-121`):
  1. rejects non-string / empty,
  2. requires a bare basename (`filename === path.basename(filename)`) — kills path separators,
  3. rejects `.` and `..` explicitly,
  4. enforces a per-method **extension allowlist**,
  5. **resolve-verifies**: `path.dirname(path.resolve(dir, filename)) === path.resolve(dir)` — the
     file must live *directly* inside the intended dir (stricter than a prefix match, so no
     `/base` vs `/base-evil` prefix bug and no traversal).
  Returns `null` to reject; callers return `{ error: 'Invalid filename' }`, matching the
  `{error}` convention the fetch shim already wraps.
- **Two allowlist constants** (`electron-preload.js:123-124`): `SOUND_FILE_EXT = /\.(wav|mp3)$/i`,
  `WEAPON_MODEL_FILE_EXT = /\.(glb|gltf)$/i` — matching what the legit upload sites already
  produce (`devAudioManager.js:258`, `devHeroEditor.js:3416`).
- **Rewired all five methods** to resolve through the helper before any fs call:
  `writeSoundFile` (~209), `deleteSoundFile` (~217), `readWeaponModelFile` (~231),
  `writeWeaponModelFile` (~244), `deleteWeaponModelFile` (~252).
- The JSON path is untouched — `sanitize()` still guards `readJSON`/`writeJSON`/`deleteJSON`.
- Confirmed the fixed-path helpers need no change: `readHeroSounds`/`writeHeroSounds` use a
  hardcoded `hero_sounds.json`, and `listSoundFiles`/`listWeaponModelFiles` use fixed dirs —
  no caller-supplied filename reaches them.

### SECONDARY — task-043 H7, bounded, taken (`devHeroEditor.js`)
`updateBodyPartPreview()`'s clear loop disposed only the direct child's geometry/material, so the
camera marker (a wrapper mesh with a nested group holding body + lens meshes) leaked 2 geometries
+ 2 materials on every edit. Fixed by switching the clear loop to the **existing traverse-dispose
pattern** already used by `updateWeaponPreview()` (`old.traverse(c => dispose geometry/material)`),
`devHeroEditor.js:1352-1358`. One-line swap, reuses an established pattern — genuinely bounded, so
taken per the task. The unbounded findings (M2 always-on render loops, M3 per-tick Player rebuild)
were **left out of scope** as instructed — they need a separate task.

## Testing
- `node -c electron-preload.js` → OK; `node -c devHeroEditor.js` → OK.
- `node validate.js --tier1` → all checks pass (JSON configs, script order, cross-module refs).
- **Traversal logic exercised directly**: ran `safeFilePath` against 18 cases. All pass:
  - ACCEPT: `model.glb`, `My-Gun_2.gltf`, `shot.mp3`, `shot.wav`
  - REJECT: `../server.js`, `../../../../Users/x/.zshrc`, `../../server.js` (the decoded `..%2f`
    form), `/etc/passwd`, `..`, `.`, `''`, `model.glb.js`, `server.js`, `sub/model.glb`,
    `model.exe`, plus cross-allowlist rejects (`.mp3` for weapon models, `.glb` for sounds).
  Note: the fetch shim decodes `%2f`→`/` *before* calling the devAPI, so the real sink input for
  a `..%2f..%2fserver.js` request is `../../server.js` — which the helper rejects.
- No preload unit-test harness exists in the repo (Electron contextBridge); verification is the
  syntax check + tier1 + the explicit case trace above. Worth a follow-up: a devAPI
  path-traversal rejection test — flagged for worker-8's task-054 test-hardening if in scope.

## Notes
- Scope held to the traversal (the point) + the one bounded disposal fix. No scope creep.
- Reviewer: this is a self-contained 2-file diff on top of the FFA-guard base; nothing depends on
  it and it depends only on `path`/`fs` already imported. Safe to stage first or in any order.
