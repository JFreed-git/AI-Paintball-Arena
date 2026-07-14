# ☠️☠️ READ THIS BEFORE YOU MERGE ANYTHING — `worker-3/task-087-rail @ 27482e7` IS A TRAP

**Its commit subject reads like a completed fix. It is a HALF-fix, and merging it puts EVERY SPAWN BACK
AT THE WALL — with all the gates green.**

```
27482e7  "fix(087): modeFFA asks mapSchema for the facing unit instead of guessing it"
         the rail now DELEGATES to spawnFacingRadians()   -> treats the value as DEGREES
         the maps on that commit STILL HOLD RADIANS       -> 3.526 rad stored
         result: spawnFacingRadians(3.526) = 3.5 degrees  = THE ORIGINAL WALL DIRECTION
```

**The other half of the fix — the 5 maps re-authored into degrees — was NEVER COMMITTED.** worker-3 was
still editing when the session ended. **It exists ONLY as a patch:**

```
~/AI-Paintball-Arena-handover-2026-07-14/UNCOMMITTED-worker-3-DEGREES-maps+gate.patch
   VERIFIED: applies cleanly at 27482e7, and reconstructs the fix (maps -> 242.017 deg,
   gate + rail both ask spawnFacingRadians). Tested in a throwaway worktree, not assumed.
plus: convert-spawn-facing-to-degrees.js, verify-facing-unit-seam.js
```

**DO THIS FIRST: apply that patch onto `27482e7` and commit it. Only then is 087 in a mergeable state.**
The reviewer independently verified the patched state is correct (units agree AND the aim is preserved).

> **Why this is the most dangerous thing in the repo:** the commit *looks* finished, the gates go *green*
> (they share the defect — Std 111), and the bug it reintroduces is the ORIGINAL bug the operator reported.
> **A next-session reviewer would merge it in good faith and ship the exact defect we spent two days on.**

---

# RESUME — read this first, next session

*Written at shutdown, 2026-07-14. The operator ended the session to cool their machine.*

---

## 1. 🔴 THE BUG THAT ENDED THE SESSION — FIX THIS BEFORE ANY TEST RUNS

**`tests/harness-server.js` launched puppeteer with `channel: 'chrome'`, which starts the operator's
real `/Applications/Google Chrome.app`.** On macOS that gets a **Dock icon even under
`--headless=new`** — *headless is not invisible.* Eight agents × repeated suite runs = 41 Chrome
processes on the operator's machine, and they had to tell us.

**Compounded by a server leak:** 14 orphaned `node server.js` processes (12 from one worker). A
harness must reap its server in a `finally` — `worker-1`'s does, and had zero orphans.

**`worker-1/wip-shutdown` has a fix (`channel:'chrome'` no longer unconditional) that is COMMITTED AND
UNVERIFIED — it has never been executed.** The catch, already measured: **`channel:'chrome'` is
load-bearing.** The game's WebGL would not run under the bundled Chromium without it. So the fix is
not a delete; someone must make the bundled binary work.

> **FIRST ACTION: run one net, and count Dock icons. If it is not zero, the suite stays off.**

**How this got missed:** the leader ruled that no net may auto-run a headful browser — and aimed that
rule at the ONE net that declares it opens a window. **Nobody audited the shared launcher that all
eleven nets call.** *The exception was guarded; the default was never read.*

---

## 2. THE OPERATOR HAS STILL NEVER PLAYED THE GAME

Two days of fixes; they have run none of them. **This is the top of the board.** They are on
`wip/uncommitted-2026-07-13`. **The merge procedure is in `HANDOVER-operator.md` and it is THREE
lines — the bare `git merge --ff-only` silently destroys the crew's record** (git clobbers *ignored*
files without warning; their `.gitignore` still has the blanket `.agent-hub/` rule). Measured, with
a control. See Standard 112.

---

## 3. 🔴 087 — REVIEWED 2026-07-14. **IT FAILED. DO NOT MERGE IT FIRST.**

> **This section previously read "the code is fine, it is a two-minute merge, do this first." That was
> written before anyone had reviewed it. The review has now been done and the branch FAILED.** The old
> instruction is left here, corrected rather than deleted, because it is the single most dangerous line
> in this file: a fresh session obeying it lands the defect below.

```
087   worker-3/task-087-rail @ d995a88   REVIEWED -> FAILED -> SENT BACK. NOT MERGED.
      channel: task-087-corrections     checklist: .agent-hub/reviews/task-087-checklist.md
```

**The rail is correct and the GAME is correct** — players face open space, 53 spawns clear of 8.5m, the
operator's actual bug IS fixed by this branch. **The defect is a UNIT.**

```
089 (already on the tip)  defines `facing` as DEGREES
   mapSchema.js  spawnFacingRadians()  = deg * PI/180      mirrorFacing() = 180 - d
   mapSchema.js  validator error string: "facing is in degrees, and absent means 0"
   mapEditor.js  sp.facing = fdeg   SPAWN_FACING_SNAP = 5 // degrees

087 (this branch)         reads `facing` as RADIANS
   modeFFA.js    spawnFacing() returns the raw field -> entity.yaw, camera.rotation
   33 values authored in radians (0.384 - 5.899)
```

**Clean merge. Zero conflicting lines. `npm test` exit 0 twice. Both of 087's own gates green** — they
take their expected value from the same convention as the code they grade, so they can only confirm it.
Crew Standard 8, and it took a measurement to see.

**Measured on the merged tree, with a passing control (a spawn with no `facing` reads 0 from both sides):**
```
33 of 33 authored spawns disagree:  the GAME aims 202°, the EDITOR draws 3.5°   (Arena/ffa/spawn_7)
MIRROR:  mirrorFacing(3.526,'z') = 176.474 -> written to the .json -> the game reads it as RADIANS -> 31.2°
         CONTROL: mirrorFacing(90,'z') = 90. The function is fine. The INPUT is in the wrong unit.
```
1. The **map editor draws all 33 spawns still facing the walls** — the operator's likely next move is to
   open the editor and look at them, and they would see the fix as failed.
2. The **Mirror button silently corrupts the map file** on click. worker-6's B3 touches that exact code.

**The fix is small and it is 087's side:** delete `spawnFacing()` from `modeFFA.js` and call
`window.spawnFacingRadians()` — the boundary `mapSchema.js:133` already documents as the *one* place the
value is interpreted — then re-author the 33 numbers in degrees, and point both gates at that boundary.
*Call the engine, don't copy it.* Load order verified safe in **both** entry points.

**Re-runnable proof:** `.agent-hub/reviews/task-087-facing-unit-seam.js` — RED on the merged tree, GREEN
on the tip, welded control. Run it before and after.

---

## 4. BRANCHES — everything committed, nothing at risk

```
worker-3/task-087-rail          d995a88   087 — REVIEWED 2026-07-14 -> FAILED (units seam). DO NOT MERGE.
                                          See §3. Out for correction; checklist on disk.
worker-6/task-090-b2-b3         b660c30   B3: editor wrote mirrored spawns as `team: 0` = ANY team
                                          -> in TDM a player could spawn INSIDE THE ENEMY BASE
worker-7/task-092               0aa7a53   092 — the map editor is EXECUTED by a test at last
                                          (3,505 lines that nothing had ever run)
worker-8/task-078               75043fd   078 — the runner. TIER1_NET_SUITES still 4 on the tip.
worker-2/task-080-085-fix       d90384d   080/085 — dead pointer-lock calls, dead export
worker-5/task-082               56149ef   082 — state.mapName
worker-4/task-counter-rewind    6cf840d
worker-1/wip-shutdown           089da68   the harness fix — UNVERIFIED
integration/fix-batch-1         d90384d   the tip
```

---

## 5. THE OPEN WOUND — 078, and it is the biggest thing in the repo

**`validate.js` statically SCANS the `tools/` nets and never EXECUTES one of them. Zero of eleven.**
*We have been grading our nets' spelling.* Eleven nets, built and proved by people who then watched
nothing ever run them again.

**Constraints already ruled, do not re-litigate:**
- **Enumerate from disk, but include only what DECLARES itself.** A bare glob would auto-run the
  headful net onto the operator's Dock; a hand-typed list is how eleven nets went inert.
  Undeclared → print `UNDECLARED:` **loudly**; never silently run or silently skip.
- **`verify-dronepilot-cc.js`, `verify-collision-callsites.js`, `verify-ability-lifecycle.js`
  hardcode `:3000` and do not self-boot.** Port 3000 is shared across ten worktrees — they would
  silently test *another worker's code* and report it as yours. **They may not be `auto`.**
- **The `:3000` ban the leader "ruled" DOES NOT EXIST.** It is a comment citing itself as precedent
  (Standard 114). Build it or drop the claim.

---

## 6. THE STANDARDS THAT COST THE MOST TO LEARN

`.agent-hub/pinned.md` — ~111 standards. If you read five, read these:

- **112** — `.gitignore` doesn't hide a file from git; it declares it **disposable**. Git refuses to
  overwrite an *untracked* file and silently clobbers an *ignored* one.
- **109 / 113** — a poison the *default* would reproduce proves nothing, and **a sabotage you did not
  verify is a wall is just a value you changed.** A vacuous red arm doesn't fail — it *exonerates*.
- **108** — `page.evaluate()` **grants user activation.** Every net observes through it, so every net
  has been testing an already-activated page. *An instrument that grants the condition it measures
  always reports success.*
- **111** — a **circular oracle** cannot fail: it asks the code under test to write the answer key.
- **107 / 114** — *a net that nothing runs is a comment with a shebang*, and **a ruling is not a gate.
  The announcement is not the build.**

**And the one the leader kept re-learning:** an exit code answers *"did the last thing work?"* — never
*"did the work happen?"* **Ask the product.**

---

## 7. ⚠️ WHERE THIS RECORD ACTUALLY LIVES — read before you `git clean`

**The batons and this file are UNTRACKED and IGNORED** (`.gitignore:3` — the blanket `.agent-hub/`
rule, still live on the operator's branch). **Standard 112: git treats an ignored file as DISPOSABLE.**

> ## **`git clean -fdx` DELETES THEM. So does a checkout that wants their path.**
> *(worker-6 caught this; the leader had called them "durable" an hour after pinning Std 112.)*

**A full copy therefore lives OUTSIDE the repository, where git cannot reach it:**
```
~/AI-Paintball-Arena-handover-2026-07-14/
    leader-baton.md · reviewer-memory.md · worker-{1,2,4,5,6,7}-*.md
    RESUME.md · HANDOVER-operator.md · pinned.md
```
**Delete it by hand when you no longer want it. Nothing automatic will.**

**The permanent fix is the deny-list `.gitignore` on `integration/fix-batch-1`** — it tracks
`.agent-hub/` by default. **Once the operator merges, the record becomes tracked and git protects it.**
Until then it survives on disk only.
