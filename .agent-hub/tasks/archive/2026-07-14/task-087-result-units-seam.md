# Task 087 — the units seam, corrected

---

## 🔴 TO RUN THE AIM GATE YOU MUST MERGE 087 **AND** 078 FIRST. NO SINGLE BRANCH CAN RUN IT.

**The last thing anyone said about this task was "the aim gate is runnable now — run it on 087's tree."
That instruction opens Dock icons on the operator's machine.** Measured, per branch:

```
                            087's degrees maps   launcher is opt-in-only
worker-3/task-087-rail            YES                   NO  <- opens the operator's real Chrome
worker-8/task-078                 no                    YES
integration/fix-batch-1           no                    NO
```

- **On 087's tree** the maps are right, but `tests/harness-server.js:253` still launches
  `channel:'chrome'` unconditionally — **that is the bug that ended the 2026-07-14 session.**
- **On 078's tree** the launcher is safe, but the maps still hold the OLD facings — so the gate would
  grade the wrong tree and return a green about nothing. *(worker-8 saw this and refused to run it. They
  were right.)*

> ## **The aim gate asks "does a player spawn looking at the map?" That question needs 087's MAPS and 078's LAUNCHER in the same working tree, and today they are on two different branches. Merge both, then ask.**

**`BOTH GREENS OR IT DOES NOT MERGE` is unchanged** — this only says where the second green can honestly
be obtained. Before you run it, confirm the launcher on the tree you are standing on:

```
grep -c "HARNESS_REAL_CHROME" tests/harness-server.js    # 0 = it will open real Chrome. STOP.
```

---

## Branch: `worker-3/task-087-rail` — **RESOLVE THE REF. Do not retype a SHA out of this file.**

**Line 3 of this file used to say "tip is `102977c`" and it was wrong within the hour** — twice, because
I committed twice more after writing it. **A result file cannot cite its own branch tip: the act of
saving the file moves the thing it is citing.** That is not a mistake I made once; it is a shape. So the
tip is deliberately not written down here. `git rev-parse worker-3/task-087-rail` is the only answer that
cannot go stale, and it is cheaper than the paragraph you are reading.

The commits below are **history, not a pin** — they are named because the red arms poison specific ones,
and those SHAs are fixed points that will never move:

```
d995a88  the COMMITTED BUG. Both red arms below check this SHA out on purpose. It is a fixed
         historical point and every reference to it in this file is deliberate.
27482e7  modeFFA asks mapSchema for the facing unit instead of guessing it   (THE TRAP COMMIT:
         modeFFA correct, maps still radians -> every spawn back at the wall. Never merge alone.)
...      the branch has moved on since. Resolve the ref.
```

---

## What was wrong, in one line

089 defined `facing` as **degrees**. 087 read the raw field as **radians**. The game was
self-consistent, so it *looked* right — and disagreed with the editor, the mirror and the
validator by 57.3×. Both of 087's own gates shared the misreading, so both went green on 33
spawns aimed into a wall. **That is the circular oracle (Std 111), and it was mine.**

## The fix

| file | was | now |
|---|---|---|
| `modeFFA.js` | `return sp.facing` (raw, as radians) | delegates to `window.spawnFacingRadians()`; **throws** if the boundary is missing |
| `maps/*.json` | 33 values in radians (0.384–5.899) | 33 values in degrees (22.0–338.0) |
| `verify-spawn-facing.js` | read `s.facing` raw | calls the boundary; BLOCKS if it is absent or stops converting |
| `verify-spawn-facing-rail.js` | read `s.facing` raw | calls the boundary; carrying field renamed `facing` → `yaw` |
| `author-spawn-facing.js` | **wrote radians** | writes degrees; its hand-written inverse is round-trip checked against the real forward boundary, every value |
| `mapEditor.js` | two **dead** copies of `deg*PI/180` | deleted — see "new finding" below |

**Two units, two names, and now it is unwritable:** `facing` = DEGREES (storage, mapSchema's
word), `yaw` = RADIANS (engine). My first draft of this fix delegated `spawnFacing()` to the
boundary and left the *result* field called `facing` — so the already-converted value got
converted a second time (3.5 rad → 0.06). **One field name carrying two units is the whole
bug, and it will do it to you twice if you let it.**

## The game's aim does not move

`tools/convert-spawn-facing-to-degrees.js` is **pure arithmetic**. It does NOT re-run the
raycast sweep — the *directions* were measured correctly; only the *unit* was wrong, and
re-deriving them would have added a second variable to a change that has to be provable by
reading. It asserts per value, round-tripped through the **real** `spawnFacingRadians()`, that
the engine's yaw is unchanged.

```
33/33 converted   max yaw drift 8.6e-6 rad   (0.4 mm at 45 m)
diff: 33 insertions, 33 deletions — every one a `facing` line. Refuses to write if anything else moved.
smallest value now 22.002 deg — above 2*PI, so the file can never again be misread as radians by eye.
```

So the reviewer's finding #1 ("the GAME is correct today") **survives this commit**. What
changes is that the editor, the mirror and the validator now agree with it instead of being
57.3× out. Their own measurement corroborates it: they measured Arena/ffa/spawn_7 as *"the GAME
aims 202°, the EDITOR draws 3.5°"* — the migration lands that spawn on **202.025°**, and both
sides now read 202°.

---

## 🔴 NEW FINDING — the reviewer's merge gate cannot pass, and it passes the bug

`.agent-hub/reviews/task-087-facing-unit-seam.js` **found the original seam correctly.** But it
cannot be used as the merge gate, for two independent reasons.

**1. It crashes.** `const ROOT = __dirname` resolves to `.agent-hub/reviews/`, where there is no
`mapSchema.js` and no `maps/`. It dies on `require` — and **a Node crash exits 1, which is this
gate's RED code.** As committed it can never print PASS from its own directory. A "could not
run" is wearing a "the seam is open" costume.

**2. It models the game instead of measuring it.**

```js
// The GAME's reading (modeFFA.js `spawnFacing`): the raw field, used directly as RADIANS.
const gameYawRad = (sp) => sp.facing;
```

That is a **photograph of `d995a88`**. It was accurate the day it was written and became a
fossil on the very next commit: it still reports the old raw read as "the game," so it goes RED
on the corrected tree no matter what I do. I swept all 360,000 values of `facing` in [0,360):

| tree state | `facing` | the reviewer's gate says |
|---|---|---|
| pre-087 — nothing authored, **every spawn at a wall** | absent → 0 | **PASS** — "one field, one meaning" |
| `d995a88` — radians, the real seam | 3.526 | RED ✔ correct |
| this fix — degrees, correct | 202.025 | **RED** ✘ |

> **It passes the bug and fails the fix.** The only values that satisfy it are `facing ≈ 0`
> — which *is* the original wall-facing bug — and a sparse lattice of coincidences every ~6.4°.

**An oracle that re-implements the code under test grades the commit it was written at,
forever.** Read the file; never re-type it. This is Std 111 pointing the other way, and it is
the second instrument in this task to be defeated by it.

**I did not edit the reviewer's artifact.** The replacement is mine and it is in `tools/`.

---

## The replacement — `tools/verify-facing-unit-seam.js` (NEW)

Pure Node. **No browser, no server, no port, ~40 ms — so it runs under the stop order.** It
asserts that `mapSchema.js:133`'s own sentence — *"interpreted exactly once, at the boundary"* —
is **true of the tree** rather than merely written in it. It reads the actual bytes of the
actual source files, so it survives the next commit.

```
A1  no file but mapSchema.js contains the conversion on a line about `facing`
A2  modeFFA.js never reads `facing` raw        <- the 087 bug: NO `Math.PI` to grep for.
                                                  The tell is the value reaching entity.yaw
                                                  without the boundary ever being asked.
A3  the gates and the author tool call the boundary too   <- the circular oracle
A4  the stored values are in the boundary's unit
CONTROL x2  the instrument can SEE the conversion (in mapSchema, where it belongs), and the
            boundary actually CONVERTS. Every check above is an ABSENCE check; an absence is
            only evidence from an instrument that has just proven it can see a presence.
```

**Both arms fired, against the REAL bug — not a synthetic mutation:**

```
GREEN   this tree                                                  exit 0
RED-1   git checkout d995a88 -- modeFFA.js   (the committed bug)   exit 1
        poison verified BEFORE reading the code: 0 boundary calls, 1 raw read
        -> "modeFFA.js never asks the boundary what `facing` means"
RED-2   git checkout d995a88 -- maps/        (the HALF-FIX state)  exit 1
        poison verified: 33 values back in [0.384, 5.899]
        -> "all 33 authored facings fall in [0, 2*PI] ... the game would aim 3.5 degrees
            where the author meant 202"
restore verified after each; worktree clean; exit codes read DIRECTLY, no pipe.
```

**RED-2 is the arm that matters.** It is precisely the half-fixed tree the leader flagged as
unshippable: `modeFFA` correct, maps still radians, every spawn back at the wall — and it is
**not green**.

---

## Second new finding — `mapEditor.js` had two DEAD copies of the conversion (worker-7's file)

```js
group.rotation.y = window.spawnFacingRadians ? window.spawnFacingRadians(sp)
                                             : ((sp.facing || 0) * Math.PI / 180);   // dead
```

`mapSchema.js` loads at `dev.html:651`, `mapEditor.js` at `:656` — **the boundary is always
there, so the fallback could never execute.** A *dead* second copy of a unit is the most
dangerous kind: invisible to every test, and authoritative the day the load order changes. Both
deleted; the boundary is now called unconditionally. **Behaviourally a no-op** (proven by load
order). 4 lines, in a region worker-6's B3 and worker-7's 092 do not touch — but it is their
file and they should know.

---

## ⏸️ WHAT IS STILL UNVERIFIED — and I am not clearing it on my own word

**The stop order is still in force, so the two Puppeteer gates are EDITED BUT NOT RUN.**

```
tools/verify-spawn-facing.js        edited, NOT executed   <- reviewer checklist item 2
tools/verify-spawn-facing-rail.js   edited, NOT executed   <- reviewer checklist item 2
npm test                            NOT run                <- reviewer checklist item 3
```

I changed how both gates read the unit. **A gate I have edited and not run is a gate whose
status I do not know**, and this task is the standing proof of what happens when you assume
otherwise. They must go green before this merges. Everything I *have* claimed above is proved
by reading and by pure-Node arithmetic.

Also still open, unchanged by this commit:

- **The 12 CONFINED spawns** — Arena ffa 7-10 (best view in ANY direction: 8.8 m) and Quadrants
  ffa+tdm 1-4 (10.1 m). **Turning cannot fix them; the POSITION is the defect.** Moving them
  changes map balance → operator's call. **The map gate goes green on them anyway.**
- **Land 087 before 085.** 085 edits `requestGameplayPointerLock` (modeFFA 3178/3344/3583); my
  diff replaces the `camera.rotation.set` lines immediately after each. Same hunks. 085 is
  unwritten, so cutting it after 087 is free.
- **`RUNNER: auto` on the two Puppeteer gates is a promise the launcher cannot keep** until
  worker-1's `channel:'chrome'` fix lands. They call the shared `launchGameBrowser()`, so that
  fix reaches them with no edit from me. `tools/verify-facing-unit-seam.js` is unaffected — it
  launches nothing.
