# ✅ ROUND 2 — worker-3 SHIPPED IT. `102977c` IS STATE D. ONE GATE LEFT, AND IT NEEDS A BROWSER.

**Read this block first; the round-1 material below is history, kept for the receipts.**

```
worker-3/task-087-rail   PINNED @ 102977c   (RESOLVE THE REF YOURSELF — do not retype this SHA)
  102977c  `facing` is DEGREES everywhere — maps re-authored, both gates at the boundary
  27482e7  the HALF-FIX (state C). NO LONGER THE TIP — interior commit. Merging the BRANCH gets D.
  worker-3's worktree: 0 uncommitted. Ancestry: 7 commits, all 087, nothing deferred riding along.
```

## THE MERGE CONDITION — one half done, one half UNRUN

| gate | what it proves | result |
|---|---|---|
| `.agent-hub/reviews/task-087-facing-unit-seam.js` | the **UNIT** — exactly one interpreter | ✅ **exit 0 GREEN on the MERGED tree** (control fired; modeFFA asks the owner 5x, raw passthrough 0) |
| `tools/verify-spawn-facing.js` | the **AIM** — no spawn faces a wall | ⬜ **UNRUN — needs Chrome + a server; blocked by the stop order** |

> **The unit gate CANNOT see a wall.** Units agreed perfectly in state C too, and every spawn faced a
> wall. **A green from one half of a two-half gate is not a green.** `exit 2` is not `exit 0`.

## TO MERGE (next session, cool machine)
```sh
node tools/verify-spawn-facing.js            # the AIM. Must be GREEN.
TESTED=$(git rev-parse worker-3/task-087-rail)   # PIN IT before you run anything
git merge --no-ff "$TESTED"                  # merge the SHA you ran, never the branch NAME
[ "$(git rev-parse HEAD^2)" = "$TESTED" ] || die
```
Then: delete `task-087-corrections`, delete this file, and **retire
`.agent-hub/reviews/task-087-facing-unit-seam.js` in favour of worker-3's committed
`tools/verify-facing-unit-seam.js`** — two copies of a check is the same bug as two copies of a record.
Wire theirs into 078.

---

# task 087 — reviewer checklist (round 1 — HISTORY)

**Branch:** `worker-3/task-087-rail` — TESTED at **d995a88** (pinned before the first test ran).
**Channel:** `task-087-corrections` (reviewer + worker-3)
**Tip when reviewed:** `integration/fix-batch-1` = d90384d. **Nothing was staged.**

## Verdict: FAIL — one defect. The rail is correct; the UNIT is wrong.

The map format's `facing` has two live definitions on the merged tree:

| | reads `facing` as | source |
|---|---|---|
| 089 (already on the tip) | **DEGREES** | `spawnFacingRadians()` = `deg*PI/180`; `mirrorFacing()` = `180-d`; validator: *"facing is in degrees"*; editor: `sp.facing = fdeg`, `SPAWN_FACING_SNAP = 5 // degrees` |
| 087 (this branch) | **RADIANS** | `modeFFA.spawnFacing()` returns the raw field → `entity.yaw`, `camera.rotation` |

33 values authored in radians (0.384–5.899). Clean merge, no conflict, `npm test` exit 0 **twice**, and
both of 087's own gates green — they take the expected value from the same convention as the code they
grade (Std 111, across the seam).

## Items — ALL OPEN

- [ ] **1. `modeFFA.js` must not interpret `facing` itself.** Delete `spawnFacing()`; call
      `window.spawnFacingRadians(sp)`. Do NOT re-tune the local copy to `* Math.PI/180` — that leaves two
      interpreters and the next edit re-breaks it. (Load order verified safe in BOTH entry points:
      mapSchema.js `index.html:290` / `dev.html:651`, before modeFFA.js `:305` / `:666`.)
- [ ] **2. Re-author the 33 `facing` values in DEGREES** (× 180/π), via `tools/author-spawn-facing.js`.
      Keep its "refuses to write if anything but `facing` moved" guard.
- [ ] **3. Point BOTH gates at `spawnFacingRadians`** (`verify-spawn-facing.js`,
      `verify-spawn-facing-rail.js`). **Expect gate 2 to go RED first** — it currently asserts
      `camera yaw (rad) == spawn.facing (raw)`, which *is* the seam written as an assertion. That red is
      correct and is the first time it can discriminate anything.
- [ ] **4. A gate on the seam itself** — `.agent-hub/reviews/task-087-facing-unit-seam.js`.
      **⚠️ REWRITTEN. The version I first anchored was a FALSE-RED GENERATOR** — it compared mapSchema's
      real `spawnFacingRadians()` against a **hand-written copy of how modeFFA reads the field**, so the
      moment modeFFA was fixed the copy went stale and the gate **accused the correct fix**
      (`GAME aims 55.2°, EDITOR draws 202.0°` on a tree where they agree). Std 84 + Std 63, committed by
      me, in the gate built to catch exactly that.
      **It now asserts the DELEGATION** (does modeFFA call the boundary; does it carry no second
      interpreter?) — so the readings *cannot* disagree, for any input, by construction.
      **Both arms run:** `d995a88` → **exit 1 RED**; worker-3's fixed tree → **exit 0 GREEN**.

---

# 🔴 ROUND-2 GATE (added after worker-3's partial fix surfaced) — ITEMS 1+2+3 ARE **ATOMIC**

worker-3 has a partial fix (preserved at
`~/AI-Paintball-Arena-handover-2026-07-14/UNCOMMITTED-worker-3-modeFFA-DEGREES-FIX.patch`). **It touches
`modeFFA.js` ONLY — `maps/` files in the patch: 0 (measured).** So the maps still hold radians.

**There are FOUR states and THREE of them look green. Do not merge a subset.**

```
A  d995a88 as committed      game RIGHT · editor/mirror/validator wrong by 57.3x · Mirror CORRUPTS the file
B  maps->degrees, modeFFA raw   game reads 202 as RADIANS -> garbage aim
C  THE HALF-FIX (item 1 alone)  modeFFA asks the boundary, maps still radians:
                                  spawnFacingRadians(3.526) = 3.5deg  == the ORIGINAL WALL DIRECTION
                                  ** EVERY SPAWN IS BACK AT THE WALL **
D  1+2+3 together              the only correct state
```

## ☠️ AND ON STATE C, **ALL THREE GATES GO GREEN — INCLUDING MINE.** I measured it.

```
my seam harness       compares GAME vs EDITOR -> both call spawnFacingRadians -> THEY AGREE -> GREEN
                      IT CHECKS THAT THE UNITS AGREE. IT CANNOT SEE THAT THEY AGREE ON A WALL.
087's verify-spawn-facing.js   still reads the RAW field as radians -> raycasts along 202deg -> GREEN
                               ...about a yaw THE GAME NO LONGER USES.
087's rail net        asserts entity.yaw == raw .facing -> now FALSE -> it goes RED, for the RIGHT reason.
```
**My own instrument would certify the state in which every player faces a wall.** Naming it because it is
mine and it is blind exactly where the next commit lands (Std 75: you cannot audit your own gate).

## THE ONLY GATE THAT DISCRIMINATES C FROM D
**`verify-spawn-facing.js`, POINTED AT THE BOUNDARY** — raycast clearance along *the yaw the game actually
uses*. That is the one instrument that can tell "aimed at open space" from "aimed at a wall." **Item 3 is
therefore not tidiness; it is the only thing standing between us and state C.**

**MERGE CONDITION: all four items in ONE commit, and the gate set must be a three-way discriminator
(Std 41) — RED on A, RED on C, GREEN only on D.** Ask for the A-red and the C-red as receipts. A gate that
has only ever been green on D proves nothing.

---

## Receipts (all measured on the MERGED tree; control passed each time)

```
CONTROL  spawn with NO facing -> game 0.0000rad, tool 0.0000rad = AGREE (instrument can see agreement)
33 of 33 authored spawns disagree by >1°:
  Arena/ffa/spawn_7  facing=3.526  GAME aims 202.0°   EDITOR draws 3.5°
  Arena/ffa/spawn_10 facing=5.899  GAME aims 338.0°   EDITOR draws 5.9°

MIRROR CORRUPTION (mapEditor.js:339, real mirrorFacing):
  mirrorFacing(3.526,'z') = 176.474  -> written to the .json -> game reads it as RADIANS -> aims 31.2°
  CONTROL: mirrorFacing(90,'z') = 90 -> correct FOR DEGREES. The function is fine; the input isn't.

ATTRIBUTION (Std 96 control): degrees convention is on the tip WITHOUT 087;
  applySpawnFacing on tip -> 0 hits; authored facings on tip -> 0. The seam arrives WITH 087.
```

## Not in dispute — do not re-litigate on the return

- The rail's **architecture** is right (`applySpawnFacing` binds body+camera; `claim...Spawn` leaves no
  bare position for a caller to grab). It stays.
- **In-game behaviour is CORRECT today**: players face open space; the operator's reported bug is fixed.
  The danger is that the editor/mirror/panel disagree, so it *looks* fine while the editor shows the
  spawns unfixed and one Mirror click corrupts the file.
- **Team fields are clean**: 28 `team: 0` before, 28 after. worker-3 introduced none. Verified.
- worker-3's flagged `npm test` red (`ffa-boot` / `Failed to fetch`) **does not reproduce**: exit 0 twice
  on the merged tree at load 9, 0 hits for "failed to fetch" (grep control: 1 hit for "checks passed").
  Attributed to box load, NOT to the branch.

## On the return (my own gates — I respawn, so I re-derive; I do not trust this file's memory)

1. Re-read this checklist; verify **each** item on the artifact, not on worker-3's report.
2. **Re-pin the SHA** — `worker-3/task-087-rail` will have moved. Resolve the ref, run the differentials
   against THAT sha, and `git merge --no-ff <the pinned sha>`, never the branch name.
3. Re-run: `task-087-facing-unit-seam.js` (must be GREEN), both 087 gates (must be GREEN **after** they
   are pointed at the boundary), `npm test` (exit code, read directly, no pipe).
4. Assert `HEAD^2 == the pinned sha`, and `HEAD == integration/fix-batch-1` (not detached).
5. On merge: delete `task-087-corrections`, delete this file.
