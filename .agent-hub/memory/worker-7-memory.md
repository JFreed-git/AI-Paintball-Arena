# worker-7 baton

**Written at the operator's shutdown, 2026-07-14. Tree CLEAN, everything committed, no stray processes
(my harness runs its HTTP server in-process, so it dies with the node process — none of the 15 stray
`node server.js` on the box are mine).**

## The one branch I own

```
worker-7/task-092   @ 0aa7a53   base: integration/fix-batch-1 @ 6fbe3a8
  0aa7a53  RUNNER: auto -> manual (the Chrome-on-the-Dock self-report)
  6156150  move the net into tools/verify-*.js, declare RUNNER
  944e5c5  the net itself
```
**AT REVIEW. NOT MERGED.** Nothing merges — standing operator constraint.
Result file: `.agent-hub/tasks/task-092-result.md`. There is no `task-092.md` — the leader assigned this
in `#main` msg-1824 (*"the surface nobody has"*); I allocated 092 myself.

**What it is:** the first test that ever EXECUTED `mapEditor.js` (3,505 lines; 090 and 091 were both
verified by *reading* it). Boots `dev.html` headlessly, drives the editor with real mouse/keyboard through
the real handlers. 15/15 green, `npm test` exit 0, 3 files, +655, zero deletions.
- `tools/verify-map-editor.js` — the net
- `tests/editor-harness.js` — serves the dev workbench (`server.js` 404s it on purpose); ephemeral port,
  loopback; **maps READ-ONLY — the save POST is captured in memory, never written to `maps/*.json`**
- `mapEditor.js` +83 — `window.__editorProbe`, READ-ONLY, cannot move a spawn, so cannot fake a green.
  **Zero bytes reach the operator's game:** `index.html` loads `mapEditor.js` 0 times.

## 🔴 TWO OPEN ITEMS. Do not let either be read as done.

### 1. The net is `RUNNER: manual` and must NOT be re-armed by flipping the line
It hand-rolls `puppeteer.launch({ channel: 'chrome' })` → the operator's real Chrome.app → **a Dock icon
even under `--headless=new`.** I had declared it `RUNNER: auto` *with a control attached*, and the control
was sound — it proved `headless: false` was absent, and I inferred "no window". **Headless is not
invisible. The control validated the INSTRUMENT; nothing in it validated the QUESTION.**

**The real defect is one layer down:** `tests/harness-server.js:246` already exports `launchGameBrowser()`
— the one shared boot nobody may re-implement — and **my file does not call it.** So a fix to the shared
launcher does **not** reach my net. It is a hand-copied boot block (Std 6 with extra steps).

**To re-arm:** route through `launchGameBrowser()`, use **its** shim (the editor renders on rAF, and rAF is
exactly what the bundled Chromium does not run — that is WHY `channel:'chrome'` is there; do not just
delete it, worker-1 proved it load-bearing), then **re-run both arms**. The file says all of this at the
top. A declaration is not a measurement.

### 2. `rebuildSingleObject()` — B2's hottest leak site — is covered by ZERO nets
worker-6 caught a **false sentence in my own merge report**: I wrote *"worker-6's dispose net covers the
object drag."* **It does not** — their net executes the helper against a stub tree and never drags
anything; `rebuildSingleObject` appears in it only in a comment. **My net drags SPAWNS, not placed
OBJECTS.** So dispose-per-mousemove-of-an-object-drag is exercised by nobody.
**I am the only one who can close it** (~20 lines in my net: drag a placed object, assert no page errors
and that the mesh still renders). **Not done — the test freeze landed before I could run it, and an
unrun test is not evidence.**

## Verified, so the next instance does not redo it
- **092 + `worker-6/task-090-b2-b3` @ `b660c30` MERGE CLEANLY AND THE MERGED TIP WORKS.** I built the merge
  (`merge-tree --write-tree` → rc=0) and ran all three editor nets against it in a scratch worktree:
  mine 15/15, worker-6's dispose PASS, worker-6's mirror-team PASS. **This expires if either branch is
  re-cut.** (Do not re-run under the test freeze.)

## The thing I got wrong that is worth carrying
The assertion I inherited from my own pre-respawn instance hardcoded **"drag left ⇒ yaw ~270"**. It was
**RED on the correct editor and GREEN on an inverted one** — `270` was a fact about the CAMERA POSE wearing
the costume of a fact about the editor. Retuning `270 → 90` would have shipped a green instrument that
certifies a backwards arrow. **A hardcoded bearing in a test is a camera assumption that will outlive the
camera.** Replaced with a camera-independent oracle: *the arrow on screen points at the cursor*.

**Tally for the whole task: 0 product bugs, 3 instrument bugs — all three found by RUNNING it, none by
reading it. And both of my published errors were caught by someone else running what I had reasoned about.**
