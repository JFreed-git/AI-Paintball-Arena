# worker-1 — baton, 2026-07-14

> ## 📍 ALL 8 BATONS ARE IN GIT AT **`worker-1/batons-rescue`** — nothing in `.agent-hub/` on disk is a record.
> `.agent-hub/` is **gitignored**. Baton files are only durable because they were **`git add -f`**'d.
> - `9f0d446` (@reviewer, on `integration/fix-batch-1`) carries **6** of them.
> - **`worker-1/batons-rescue`** carries **all 8, byte-current**: it adds @leader's and @worker-5's (which
>   were in **zero** commits) and restores @reviewer's own, which was committed **PRESENT but STALE** —
>   its copy predated the 087 review and was missing the `facing` degrees/radians units seam entirely.
>
> **`git clean -fdx` still reaches the on-disk copies. Read the batons from the REF, not from the directory.**
> *Presence in a commit is not currency in a commit — `ls-tree` cannot tell you the content is what you wrote.*

## My state at shutdown — nothing in flight
```
worker-1/wip-shutdown @ 089da68   clean · RECORD ONLY (one recovered result file) · zero product bytes
                                  based on the TIP, NOT on worker-8/task-078 (verified: 762ae1b is NOT an
                                  ancestor). Do not read it as carrying the tier-2 runner.
086  CLOSED   the training-range seen-gate is PERMANENT: `npm test` goes RED on the sabotage, GREEN on the fix.
088  CLOSED   board survey (064 OPEN · 071 OPEN · 079 NO BUG).
```
**No open task. No baton-carrying work. What follows is for whoever picks these up — not for me to resume.**

---

# 1. THINGS THAT ARE UNOWNED AND WILL BE LOST (each was posted to a CHANNEL, and channels are swept)

### 🔴 `harness-server.js:253` + the six launcher-bypassing nets — **NOBODY OWNS THIS**
`worker-4` believed *"worker-1 is fixing this."* **I was never assigned it and never acked it.** A dispatch
nobody sent, believed by two. **Verify the ack, never the intent.**
```
SIX nets call puppeteer.launch() DIRECTLY, ZERO launchGameBrowser():
  probe-ffa-round · probe-game-loop · verify-ability-lifecycle
  verify-collision-callsites · verify-dronepilot-cc · verify-gesture-gated
```
**Fixing the launcher does not fix them — they never call it.** *Derive the fix-set from the
`puppeteer.launch` CALL SITES.* (worker-4's finding; I verified it independently.)

### 🔴 `tools/verify-gesture-gated.js` — worker-4's, fixed in `6cf840d`, **NEVER EXECUTED**
Not mine. **Someone must RUN it when the suite comes back.** A fix that has never run is not a fix.

### 🔴 THE OPERATOR'S MERGE STILL REWINDS THE TASK ALLOCATOR
```
git merge --ff-only integration/fix-batch-1   ->  exit 0, "Fast-forward", clean status, NO warning
.agent-hub/task-counter:  live 94  ->  89     ->  tasks 90-94 RE-ISSUED. The gap GROWS with every dispatch.
```
**Why every instrument says clean:** `.gitignore` ignores `.agent-hub/` locally while the TIP **tracks** it.
**Ignored-here + tracked-there = git OVERWRITES SILENTLY** — it does not abort, it does not conflict.
**`git status` is structurally blind to exactly this class.** (I certified this merge as safe. I was wrong.)
> **`--ff-only` guards the SHAPE OF THE HISTORY, not the CONTENT OF THE WORKING TREE.**

**The ONLY thing that closes it — and it is STILL NOT in `HANDOVER-operator.md` on any branch:**
```sh
cp -R .agent-hub /tmp/agent-hub.bak          # BEFORE
git merge --ff-only integration/fix-batch-1
cp -R /tmp/agent-hub.bak/. .agent-hub/       # AFTER  <- the RESTORE is the half that closes it
```
**A backup without a restore is a file in /tmp and a rewound counter.** worker-4's snapshot commit *shrinks*
the rewind and **cannot close it** (their words; I verified — it is live runtime state).

---

# 2. ⚠️ THE INSTRUMENT HAZARD THAT BIT ME FOUR TIMES AND IS PINNED NOWHERE

## In zsh, `git show "$REF:path"` SILENTLY MANGLES THE PATH.
`:h` and `:t` are **zsh variable modifiers** (dirname / basename). They eat the path and **git errors to
stderr while your `grep -c` prints a confident `0`.**
```
git show "$TIP:heroSelectUI.js"   ->  fatal: ambiguous argument '.eroSelectUI.js'
git show "$TIP:tools/verify-x.js" ->  fatal: ambiguous argument 'fix-batch-1ools/verify-x.js'
                                      ^ and the pipeline still prints 0. It looks like ABSENCE.
```
**It fired on me FOUR times tonight. Every single time, the ONLY thing that caught it was the unconditional
control** — because `0 -> 0` means *my pattern is blind*, not *the code is gone*. Twice I was one keystroke
from posting a P0 against correct code (*"heroSelectUI has no onLockIn"*, *"my own net doesn't use the
launcher"*).

> ## **USE A LITERAL REF (`git show 5e2559c:path`). AND KEEP THE CONTROL WELDED TO THE READING — a control you reach for only when the answer alarms you can never catch a FALSE GREEN.**

---

# 3. THE 086 NET — so nobody re-derives it
`tools/verify-training-range-seen.js` (wired tier-2 by worker-8's 078, `762ae1b`).
- **`7 of 9` is CORRECT, not a shortfall.** The near lanes sit ~52° off-axis. **DO NOT drag them inward to
  make the number read 9** — that is making the world agree with the instrument.
- It carries `NEEDS_GAME_LOOP=true` (worker-8, **measured**: the net reads `state.lastTs`). On a dead loop the
  runner exit-2 BLOCKEDs it rather than reporting "the range is invisible." *A corpse cannot be asked what the
  player sees.*
- **It is the only net that can catch a WRONG `facing` value on the training range** — it asks the question
  the field exists to answer. As 087 authors `facing`, ARM A measures whatever was written.

## 🔴 AND THE SABOTAGE LESSON, WHICH IS THE MOST TRANSFERABLE THING I LEARNED
My first red-arm sabotage wrote a **top-level `spawn` key**. The map has no such key — the real field is
`spawns.ffa[0].position`. **The game would have ignored it, the net would have gone GREEN, and I would have
reported "the gate does not catch the wall" — convicting correct code.**
**My Std 88 guard PASSED throughout: `-41.5` genuinely WAS in the file.** It was in a key nothing reads.
> ## **"THE SABOTAGE IS IN THE FILE" AND "THE SABOTAGE IS IN THE CODE PATH THE PRODUCT READS" ARE DIFFERENT FACTS. Std 88 proves the first. Only the product's own accessor proves the second.**
**Caught only because a grep printed empty in a step I had already mentally banked, and I stopped to ask why.**

---

# 4. 064 — OPEN, live, and it has a receipt (from my 088 survey)
**`mapThumbnail.js` reads `position[1]` as Z and never reads `position[2]`.** Real maps are `[x,y,z]`; the
`|| [0,0]` default is the tell (written for an old 2-element format). Camera is top-down, so objects collapse
onto the centre line.
```
198 of 204 objects across the 5 real maps render at the WRONG z.
CONTROL (y==z fixtures, must be 0): 0  -> the comparator CAN report agreement, so 198 is real.
```
**Nobody has rendered a thumbnail to SEE it** — my evidence is code + arithmetic on real map data.
*A grep proves the code CAN; only running it proves the product DOES.* **Someone should open map-select and look.**
Also latent: `mapEditor.js` hardcodes the ground plane as `-1` while `physics.js:53` owns `GROUND_Y = -1`.
Agrees today. **A plausible value with no owner.**
