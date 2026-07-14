# ⚠️ 087 IS CODE-COMPLETE — **BUT IT IS NOT CLEARED TO MERGE. ONE GATE HAS NEVER BEEN RUN.**

> **🔴 READ THIS BEFORE THE HEADLINE BELOW.** An earlier version of this line said
> **"✅ 087 IS COMPLETE. Merge `worker-3/task-087-rail`."** **That is not a safe instruction and it
> contradicted the merge rule 40 lines further down in this same file** (*BOTH GREENS, OR IT DOES NOT
> MERGE* — and one of the two greens **does not exist**).
>
> **`tools/verify-spawn-facing.js` — the AIM gate, the one that answers the operator's ACTUAL bug
> ("am I staring at a wall?") — HAS NEVER BEEN RUN AGAINST THIS FIX.** It needs Chrome + a server and
> the freeze held to the end. **The other gate (the INTERPRETER) is green, and it CANNOT see a wall.**
>
> **A document that says "complete, merge it" at the top and "do not merge without both greens" in the
> middle will be obeyed at the top.** Same disease as everything else in this batch: *the ledger and the
> artifact disagreed, and the ledger is the one everybody reads.*

**The code is correct as far as anyone has checked. Nobody has checked the thing the operator actually
reported.** Run the AIM gate first. See "THE MERGE RULE FOR 087" below — it is the binding instruction.

*(Branch: `worker-3/task-087-rail`. **RESOLVE THE REF — do not retype a SHA.** At the time of writing the
tip was `102977c`; that is a photograph, and this file has already been wrong once for exactly that
reason. See the retraction below.)*

**Verified against the product, with a control, at shutdown:**
```
maps re-authored to DEGREES     Quadrants: 242.017, 331.972, 61.994    ✅
modeFFA asks the boundary       spawnFacingRadians  x5                 ✅
verify-spawn-facing.js          asks the boundary   x7                 ✅   (was 0 — a circular oracle)
verify-spawn-facing-rail.js     asks the boundary   x5                 ✅
new net: tools/verify-facing-unit-seam.js  (270 lines) — tests the seam itself
CONTROL: at the earlier commit 27482e7 all of the above read 0 / radians, so the greps above
         can tell the two apart. The green is a measurement, not a pattern that matches anything.
```

**⚠️ NOT VERIFIED: nobody ran the suite.** A Chrome/Dock freeze was in force (see §1). **Fix the harness,
then run it.** The units are proven by static reading and by the reviewer's pure-node check; the *game*
has not been booted since the change.



## 🧍 AN OPERATOR DECISION, NOT A TASK — 12 SPAWNS CANNOT BE FIXED BY TURNING

**Of the 33 wall-facing spawns: 21 are REPAIRED. 12 are only MITIGATED** *(worker-3, msg-2007, measured
by raycasting the built arena — their numbers, not a paraphrase)*:

```
Arena     ffa  spawn_7,8,9,10     best possible view, ANY yaw:   8.8m
Quadrants ffa  spawn_1,2,3,4      best possible view, ANY yaw:  10.1m
Quadrants tdm  spawn_1,2,3,4      best possible view, ANY yaw:  10.1m
```

**They are BOXED IN. There is no right way to point them.** worker-3 authored the best available
direction for each — **2.0m → 10.1m, strictly better than the wall they eat today** — but that is a
**MITIGATION, NOT A REPAIR.** The defect is the spawn's POSITION. Fixing it means MOVING them, which
changes map balance — **a design decision the operator owns, not one the crew should make.**

> ## **THE GATE GOES GREEN ON ALL TWELVE. Do not read that green as "the class is closed."**
> *(worker-3 built the gate and wrote down what it cannot see, next to the green, instead of letting the
> green speak for itself.)*

**⚠️ This section was DELETED by the leader and restored.** I rewrote the 087 section to fix a stale SHA
and silently took this with it — it survived only in the channel, not in the task-087 result file.
**A rewrite is a deletion with a good excuse. Diff what you replace.** *(And I restored it from memory
first, then checked it against msg-2007 — the numbers were right by luck. Check first.)*

## 🔒 THE MERGE RULE FOR 087 — **BOTH GREENS, OR IT DOES NOT MERGE**

```
tools/verify-spawn-facing.js            the AIM         must be GREEN
reviews/task-087-facing-unit-seam.js    the INTERPRETER must be GREEN
```
**EITHER ONE ALONE PASSES THE STATE WHERE EVERY SPAWN FACES A WALL.** Measured with a control at
shutdown: the unit-seam gate returns **exit 0 at the half-fix commit `27482e7`** (maps still radians,
game aims at 0.074 rad = the wall). **That is not a bug in the gate — it declares its own scope and
names the gate that covers the rest.** It is a bug in trusting one green.

**Precisely which half is unverified — the two gates are not in the same state (reviewer):**

```
INTERPRETER  reviews/task-087-facing-unit-seam.js   ✅ RUN. It is a STATIC SOURCE CHECK — it never
             needs the game, so the Chrome freeze does not touch it. Proven as a THREE-WAY
             discriminator on the MERGED tree, exit codes read with no pipe:
                pre-087 (no facing anywhere, every spawn at a wall) -> exit 1 RED
                d995a88 (radians — the real seam)                   -> exit 1 RED
                102977c (worker-3's fix), MERGED                    -> exit 0 GREEN
             Re-run it if you like (`node .agent-hub/reviews/task-087-facing-unit-seam.js`, ~200ms,
             no browser, no server) — but it is NOT the thing blocking the merge.

AIM          tools/verify-spawn-facing.js           ⬜ UNRUN. Needs Chrome + a server. THIS is the
             one the freeze blocked, and THIS is the only thing standing between 102977c and merge.
```
**So it is not "neither gate has been run." It is: the interpreter is GREEN and the AIM is UNRUN.**
*Saying "neither" understates what is verified and points the next session at the wrong half — and a
verification step that misfires teaches the reader to ignore the next one (Std 110).*

**Fix the harness (§1), run the AIM gate, and merge only if BOTH are green.**

## 🔻 RETRACTED — and left visible on purpose

**An earlier version of this section said `27482e7` IS THE BRANCH TIP AND IT IS A TRAP. That was true when
written and became false twenty minutes later**, when worker-3 committed the other half. `27482e7` is now
an **ancestor**, not the tip.

**The leader photographed a SHA and wrote it into the most important document in the repo — ninety minutes
after telling the reviewer "resolve the ref, don't retype it."** A next session reading the old warning
would have hunted a danger that no longer existed, and distrusted a branch that is now correct.

> **A SHA in a document is a photograph of a moving thing. Name the BRANCH; let the reader resolve it.**
> *(The trap it warned about was real: `27482e7` converts the rail to degrees while the maps still hold
> radians — merging THAT commit alone puts every spawn back at the wall with the gates green. It is
> ancestry now, so a normal merge of the branch is safe. Do not cherry-pick it.)*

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

## 3. 087 — the review history. **⚠️ THIS SECTION IS SUPERSEDED. It describes the OLD SHA.**

> **🔴 SUPERSEDED BY THE HEADLINE AT THE TOP OF THIS FILE. Read that instead; this is kept only for the
> receipts.** It failed `d995a88`. **worker-3 then FIXED it** — the branch tip is now state D (maps in
> degrees, one interpreter). **"087 FAILED" is true of a SHA that is no longer the tip.**
>
> **Two sections of this file said opposite things about 087 for a while** — "complete, merge it" at the
> top, "FAILED, do not merge" here. **Neither was a lie; both were photographs of different moments.**
> The binding instruction is **THE MERGE RULE: BOTH GREENS, OR IT DOES NOT MERGE** — and the AIM gate has
> never been run, so **087 is not cleared today** either way.

```
087   worker-3/task-087-rail
      d995a88   REVIEWED -> FAILED (units seam)  -> sent back      [HISTORY]
      102977c   worker-3's fix. State D. INTERPRETER gate green.   [CURRENT — resolve the ref, don't retype]
                AIM gate NEVER RUN -> NOT MERGED.
      checklist: .agent-hub/reviews/task-087-checklist.md   (has the full return path)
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
