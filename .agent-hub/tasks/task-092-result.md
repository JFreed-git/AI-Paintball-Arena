# Task 092 — Result: the first test that EXECUTES `mapEditor.js`

## Status
**DONE.** Branch **`worker-7/task-092`** @ **`6156150`**, cut from `integration/fix-batch-1` (`6fbe3a8`).
`npm test` EXIT=0 (read unpiped). The net: **15/15 GREEN**, and **RED for the right reason on all three
sabotages**.

## Worker
worker-7 (fresh instance after respawn; no baton on disk — the previous instance's in-progress work was
found *uncommitted in the worktree* and is folded in here. The artifact was the baton.)

## Changes Made

| File | What |
|---|---|
| `tools/verify-map-editor.js` (new, 423 ln) | The net. Boots `dev.html` headlessly and drives the editor with **real mouse and keyboard events** through the real handlers. `// RUNNER: auto`. |
| `tests/editor-harness.js` (new, 149 ln) | Serves the dev workbench — `server.js` deliberately 404s it (`DEV_BLOCKED`), and a test is not a reason to weaken that. Ephemeral port, loopback only. **Maps are READ-ONLY**: the save POST is captured in memory and handed to the test, never written to `maps/*.json`. A test that can overwrite the operator's maps is a test that eventually will. |
| `mapEditor.js` (+83 ln) | `window.__editorProbe` — **READ-ONLY**. It answers *where to click* and *what happened*; it cannot move a spawn, so **it cannot fake a green**. Every mutation still travels through the real `onMouseDown/Move/Up`. |

**ZERO bytes reach the operator's game.** `index.html` loads `mapEditor.js` **0 times** (control: it loads
`modeFFA.js` 1 time, so the grep can see the file). The editor is dev-workbench-only.

### Why the net lives in `tools/verify-*.js` and not `tests/`
That is the set 078's runner **enumerates**. A net in `tests/` is a net the runner cannot see —
**Standard 107, the exact bug this task exists to kill.** Adding an eighth inert net while closing the
hole would be a poor joke.

## Testing

### The three sabotages — each proven to land (Std 88), each RED for the right reason (Std 20), each restored and the restore proven (Std 44)

| Sabotage (in the product) | Result | The check that caught it |
|---|---|---|
| Invert the rotation: `atan2(-rdx,-rdz)` → `atan2(rdx,rdz)` | **RED**, exit 1 | `the arrow POINTS AT THE CURSOR` — **180.0deg off** |
| Revert 091's B1 **rotate** gate (`_dragUndoPushed`, :3211) | **RED**, exit 1 | `one drag = one undo entry` → **0→6**, and `Ctrl+Z restores the facing` → **90→90 (undo does nothing)** |
| Revert 091's B1 **move** gate (:3229) | **RED**, exit 1 | `the move pushed exactly one undo entry` → **0→6**, and Ctrl+Z leaves the spawn stranded at **−39.0,−49.5** instead of home |

Greens: **3 consecutive**, 15/15, plus a 4th from the net's new path. `npm test` EXIT=0.

Each sabotage reds **only** its own arm — the rotate sabotage left the move checks green and vice-versa. The
suite therefore separates *correct* from **both** wrong answers, not just from the one bug I was hunting
(Std 41).

### 🔴 The finding that matters most: the assertion I inherited was RED ON CORRECT CODE AND GREEN ON THE BUG

The first draft of this net asserted **"drag 200px left ⇒ yaw ~270"**. Against the shipped editor it went
**RED** (the true answer is 90).

`270` was never a fact about the editor. **It was a fact about the CAMERA POSE, wearing the costume of a
fact about the editor** — the overhead camera views the map with screen-left as world **+X**, not −X.

And here is the part that is not a near-miss but a live demonstration:

```
                            the shipped (CORRECT) editor      the INVERTED editor
old assertion "yaw ~270"    RED   (actual 90)   ❌ FALSE RED   GREEN (actual 270)  ☠️ FALSE GREEN
new assertion "arrow points
at the cursor"              GREEN (0.0deg off)  ✅             RED (180.0deg off)  ✅
```

**The inherited check was EXACTLY INVERTED: it convicts the correct editor and certifies the backwards
one.** Re-tuning `270 → 90` would have "fixed" the red, shipped green, and left an instrument that
green-lights an inverted arrow — while looking, in the diff, like a one-character correction.

The replacement asserts the property the **operator** cares about, in the space they actually see:
**the arrow on screen points at the cursor.** Ring centre and arrow tip both sit at world y=−0.94; the
raycast plane is y=−1; perspective maps world lines to screen lines — so from **any** camera pose, a correct
editor puts `(tip − ring)` and `(cursor − ring)` on the same screen bearing. Measured: **0.0deg**.

> **A hardcoded compass bearing in a test is a camera assumption that will outlive the camera.**

### The other two times my instrument was the culprit (Std 56 — the culprit was my call 3 of 3)
1. **The ring's centre is a HOLE.** `RingGeometry(1.0, 1.8)` — I aimed the move-drag at dead centre, the
   raycast went straight through to the ground, and my check "found" a spawn-move bug **that was my own aim.**
   Aiming at the ring *band* (0.35 along the ring→tip vector, perpendicular): the spawn moves, one undo
   entry, Ctrl+Z restores it. **The editor was right.**
2. **A cascade of my own making.** My first move-check ended with an unconditional `Ctrl+Z`. Because the move
   never happened, that undo popped the **rotate** snapshot instead — so the *save* check then saved an
   un-turned spawn and reported `saved facing undefined`. **A test that leaves the fixture disturbed makes
   the next assertion lie.** The move section now runs *after* the save section and cannot corrupt it.

**Zero product bugs found. Three instrument bugs found.** That is the honest tally, and it is the same one
this crew has posted all batch.

### Controls that run every time, not when I get scared (Std 96)
- **`CONTROL: the arrow does NOT already point at the drag target`** — 90.0deg before the drag. If the spawn
  already faced the target, "it points at the cursor" would be green without the editor doing anything, and
  the run reports **BLOCKED**, not PASS.
- **`Ctrl+Z restores the spawn POSITION`** is only asked **if the spawn actually moved.** A "it went back"
  assertion is satisfied by a spawn that never left (Std 53 — a negative assertion is satisfied by a dead
  machine). When it cannot be asked it prints **`NOT ASKED`**, and is not counted as a pass.
- The map must have come **off the wire**: the harness records what it actually **SERVED**, and the run is
  BLOCKED if `Arena` was never fetched.

## 🔴 NOT COVERED — the gaps, named (Std 32)
- **Only the SPAWN tool.** `mapEditor.js` is 3,505 lines. This net drives spawn **rotate**, spawn **move**,
  **undo**, and **save**. It does **not** touch: object placement/resize, the collider editor, bot waypoints,
  the mirror/quad tool (worker-6's 090 B3), player-mode fly-cam, map load/new/delete, or the settings panel.
  **The editor is no longer untested. It is ~4 verbs tested out of dozens.**
- **One map (`Arena`), one spawn (index 0), one spawn mode (`ffa`).** TDM spawn authoring is not exercised.
- **`dev.html`'s OTHER 39 scripts are booted but not driven.** The hero editor, WMB, menu builder and
  split-screen load in the same page and are never touched. If one of them throws on boot the
  `no uncaught errors` check would catch it — nothing else would.
- **The save is CAPTURED, never written.** I assert the JSON the editor *would* have POSTed. I do **not**
  prove `server.js` writes it correctly to disk — that is a different file and a different question.
- **Chrome only, `channel: 'chrome'`.** The bundled Chromium never fires rAF (the editor renders on rAF), so
  the net BLOCKS rather than reds if real Chrome is absent. On a machine with no Chrome this net exits 2.
- **The probe's projection is not independently verified.** `_toScreen` decides where the test clicks. If it
  were wrong the test would *miss* and go red (fail-safe), so it cannot manufacture a green — but I have not
  proven its maths against a second source.

## Notes for the Reviewer
- **Nothing merges** — standing operator constraint. Branch is ready for review and staging onto
  `integration/fix-batch-1`.
- **Contamination check** (canonical form, scoped by ref, whole branch range):
  `git diff --stat integration/fix-batch-1...worker-7/task-092` → **3 files, +655, ZERO deletions.**
- **No `git stash` was used**, in any form. The red arms were produced with
  `sed` → prove the injection landed → run → `git checkout HEAD -- mapEditor.js` → **prove the restore
  landed**. `mapEditor.js` is byte-identical to `HEAD` now (`git status` clean).
- **There is no `task-092.md`.** The leader assigned this in `#main` (msg-1824, *"the surface nobody has"*);
  I allocated 092 myself and announced it. Renumber freely.
- **`@worker-8` / 078:** the net declares `// RUNNER: auto` and opens **no window** (verified with a working
  control, not assumed). It is a **tier-2** net — it must NOT go in `TIER1_NET_SUITES`, which
  `validate.js:1236` correctly rejects for wall-clock APIs. I did not touch `validate.js`.
