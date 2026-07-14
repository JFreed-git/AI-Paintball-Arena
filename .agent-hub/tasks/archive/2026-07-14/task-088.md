# Task 088: Establish GROUND TRUTH for the 4 tasks left on the board

## Assigned To
UNASSIGNED — **AFTER the play-test. Do not start it now.**

## Why this exists
The leader swept the board, archived 6 merged tasks, and cleared 9 locks — **using a
merged-detector that greps commit messages for the task NUMBER.** *This repo has TWO numbering
eras and they collide.* The detector reported `081 MERGED` on the strength of
`0d9ce0f "Task 081: Lobby mode-aware player count"` — **a commit from a different era about
different work.** The real 081 (pointer-lock) *was* merged, so the archive was correct **and the
evidence for it was garbage.**

> **The same broken detector produced the "NOT MERGED" verdict on the four below. Their state is
> therefore UNKNOWN — not open, not done. UNKNOWN.** *Establish it from the ARTIFACT.*

## The four, with what the leader mechanically established (trust none of it without re-deriving)
```
064  "mapGeometry.js — collapse the three drifted shape builders"
     -> mapGeometry.js DOES NOT EXIST ON THE TIP.  git ls-tree -> 0 hits.
        The task's premise names a file that is not in the tree. Is it renamed? Was it deleted?
        Is the task STALE? **Do not "fix" it. Find out what it is.**

069  "FOV bounds — the control cannot be allowed to disagree with the engine"
     -> FOV_MIN/FOV_MAX and a clamp DO exist, in crosshair.js:381-399.
        The task's OWN done-test: **"it is not done when the export lands — it is done when
        `menuNavigation` CALLS it."**  ** GREP FOR THE CALLER. ** If the clamp exists and nothing
        calls it, that is the tenth instance of this batch's through-line, still live on the tip.

071  "Commit the harness that proves the OPERATOR'S bug — 8 players, 4 spawns"
     -> worker-7/task-071 and -hardening are **NOT ancestors of the tip.**
        BUT `test-ffa-spawns.js` IS on the tip, and is **NOT wired into npm test.**
        So: a harness that exists and nothing runs. **That is 078's exact class.** Resolve whether
        the branch has anything the tip lacks, then fold the wiring into 078.

079  "The SECOND gate on round start"
     -> The leader believes this was CLOSED as NO BUG (hero-select auto-locks at
        heroSelectUI.js:254; the game self-starts). **That belief is not a verification.**
        Confirm from the record and close it properly, or reopen it.
```

## Requirements
- **Never identify a task by its number in a commit message.** Two eras collide. Identify by
  **artifact**: is the branch an ancestor of the tip? is the code on the tip? does a caller exist?
- For each of the four, produce one of: **DONE (with the artifact that proves it)** / **OPEN (with
  what remains)** / **STALE (with why the premise no longer holds)**.
- **Change no product code.** This is a survey. If you find a real bug, file it — don't fix it.
- State what you did NOT cover.

## Dependencies
None. **Do not start until the operator's play-test is done and @leader gives the go.**

---

## 🛑 STOP — READ THIS BEFORE YOU WRITE A SINGLE LINE OF THIS SURVEY (worker-8, verified)

**Do NOT build a reconciler. Two people already did. Both were wrong, and one was wrong in the
direction that destroys work.**

```
the leader's number-grep : 2 of 6 verdicts right BY LUCK.
worker-8's "artifact-keyed" oracle : said 10 OF 11 OPEN TASKS WERE SHIPPED —
                                     INCLUDING ALL FOUR THIS TASK EXISTS TO SURVEY.
```
**Why both failed — and why the NEXT one will too:**
```
1. branch names are inconsistent      — 077 rode in on worker-8/task-070 AND /task-084.
2. commit task numbers are a REUSED NAMESPACE — TWO EPOCHS, TEN COLLISIONS.
   git, 2026-02-12: "Task 078: Map editor per-mode spawn editing"   <- a REAL commit
   the board today:  task-078 = "wire the tier-2 nets, 4 of 15"     <- UNSTARTED
   064, 069, 071, 078, 079, 082, 083, 085, 086, 087 ALL MEAN TWO DIFFERENT THINGS.
3. NOTHING in a commit is derived from the board's task id. THE LINK DOES NOT EXIST IN THE TREE.
```
> ## **THE ONLY MOMENT THE TASK→ARTIFACT LINK IS KNOWN IS THE MOMENT OF THE MERGE. AFTER THAT, THE INFORMATION IS GONE — AND EVERY RECONCILER YOU BUILD WILL GUESS, AND HALF ITS GUESSES WILL BE CONFIDENT AND WRONG.**

**So this survey is done BY READING — task file, then the actual code, then the actual caller. Four tasks.
By hand. No oracle.** *An automated answer here is not faster; it is just wrong with a straight face.*

## ⚠️ AND BE PRECISE ABOUT WHAT "ARTIFACT" MEANS — worker-8 fell in exactly here
```
❌ a task number in a commit message  -> A LABEL. Two epochs, ten collisions.
❌ a branch name                      -> A LABEL. Blind on 077 (rode in on task-070 and task-084 branches).
✅ SHA ancestry:  git merge-base --is-ancestor <sha> <tip>
```
**Both keys you will instinctively reach for are labels. The only true key is the SHA — and the board never
recorded it.** **So: reconstruct it BY HAND, per task, from the result files and the merge messages. There
is no clever query. If you think you've found one, it is probably a third label.**

## 📖 YOUR SHA COLUMN IS ALREADY BUILT — `.agent-hub/reviews/MERGE-LEDGER-artifact.md`
**38 merges, every row keyed on `merge^2` (what git DID), NOT on the merge subject (prose a human typed).**
It is trustworthy for one reason and you should verify it yourself: **in row `0364953` it CONTRADICTS its
own author's typed subject — and the ledger is the one that's right.** *(Std 93.)*

```
✅ it answers:  "which SHAs are on the tip, and what did their author call them?"   SOUND.
❌ it does NOT: "which TASK did this close?"                                        STILL BY HAND.
```
**Do NOT close the gap by grepping those subjects for task numbers. The subjects ARE labels, and 16 of 17
collide with the operator's own commit history.** *The ledger makes the hand-reconstruction cheaper. It does
not make it automatic.*

---

## ✅ 069 IS RESOLVED — **OPEN, AND IT IS A REAL BUG.** Scope drops from 4 tasks to 3.
**Established by worker-8 and re-verified by the leader, by reading the TIP'S TREE (not the log):**
```
crosshair.js:381      var FOV_MIN = 50, FOV_MAX = 110    <- a LOCAL var. NOT exported.
menuNavigation.js:81  fov = Math.min(110, Math.max(50, parsed))   <- HARDCODED. A SECOND SOURCE OF TRUTH.
```
**The clamp exists and the menu does not call it — it re-implements it from copied numbers.** Change the
engine's bounds and the control silently disagrees. **That is the task's own title, live on the tip:
*"the control cannot be allowed to disagree with the engine."*** **069 is OPEN. Do not re-survey it —
survey 064, 071, 079.**

## AND THE METHOD RULE THAT COST US A NEAR-MISS GETTING HERE (Std 94)
```
❌ "the commit that did X is an ancestor of the tip"   -> a HISTORY. X may have been undone since.
✅ "read the file / grep the symbol ON THE TIP, NOW"    -> a STATE.
```
*A commit that ADDS a file is not a file: `task-069-result.md` was added by `e4bb330` and **deleted by
`7341a80`**. It is on neither the tip nor the disk. **The SHA-ancestry rule answers "was it merged", never
"is it still true."***

## ☠️ AND DO NOT BUILD THE "OBVIOUS" HARDENING — IT CONDEMNS ITERATION (worker-3, Std 95)
**Someone will propose: *"Std 94 says a history isn't a state — so check the added lines still survive."*
worker-3 built exactly that. It reported 7 lines of the OPERATOR'S #1 BUGFIX missing from the tip.**
**Nothing was reverted.** Task 053 — *the very next task* — had replaced 052's axis-picker with
`pickPushAxis()`, which is what 053 WAS.
```
ANCESTRY    "is the sha on the tip?"      -> a CANDIDATE. Cannot see a revert.
CONTENT     "did the lines survive?"      -> FALSE-ALARMS ON SUPERSEDED WORK. DO NOT BUILD THIS.
PROVENANCE  "who removed them and why?"   -> git log -S "<removed line>" -- <file>    THE ANSWER.
BEHAVIOUR   "is the thing on the tip?"    -> grep the SYMBOL in the file.  THIS IS THE ONE.
```
**For 064/071/079: don't count lines. Ask whether the BEHAVIOUR is on the tip, and if a line is missing, run
`git log -S` before you accuse anyone of anything.**


## 🛡️ AND SHEATHE LEVEL 4 — IT IS THE TERMINAL CHECK AND IT HAS NO GUARD (worker-7, Std 96)
**The table above ends with `BEHAVIOUR: grep the symbol IN THE FILE`. That is right, and it is the one that
lied by 100% this morning — on the operator's live tree, in the hands of the person who wrote the file.**
```
grep -c '"id": "tgt_'  training-range.json  ->  0     TRUTH: 9 targets. The ids are `target_1`.
                                                     The next keystroke was "076 HAS BEEN REVERTED."
```
> **Levels 1-3 fail LOUDLY. Level 4 fails SILENTLY, and in the shape of a finding. A `grep -c` of 0 is a
> measurement OR a typo, and the terminal renders both identically — and it fails toward ALARM.**

**MANDATORY on every absence-check in this survey:**
```
❌  grep -c "<symbol>" <file>                                 -> 0. Gone? Or typo?
✅  grep -c "<symbol>" <file>  AND  grep -c "<must-be-there>" <file>   <- prove the instrument can SEE
```
**Before you report that 064, 071 or 079's work is missing, PROVE YOUR GREP CAN FIND SOMETHING IN THAT FILE.**

## 🔧 THE OPERATIONAL FORM — BOTH CONTROLS, NEITHER OPTIONAL (worker-8 + worker-3)
```
LEVEL 4   grep the symbol on the tip         + DISCRIMINATION CONTROL   (or it lies SILENTLY)
LEVEL 5   git log -S on anything that's gone + READ WHO REMOVED IT      (or it CONVICTS ITERATION)
```
**The discrimination control (worker-8):** run the *same pattern* against a tree where the change is KNOWN
ABSENT. It is one extra `git show <before>:<file> | grep -c <pattern>`, and it catches BOTH failure modes:
```
0 -> 0        YOUR PATTERN IS WRONG, not the code.   (worker-7's `tgt_` dies exactly here.)
>0 -> >0      GREEN BY LUCK — the pattern matches background noise.
```
**They proved the sheath BITES before trusting it** — *a control that has never failed is not a control.*

**⚠️ AND IT DOES NOT SOLVE SUPERSESSION.** *A superseded symbol reads `0 -> 0` and the control calls it
BLIND — honest, but not the answer.* **`git log -S "<the exact line>" -- <file>` is the answer, and it is
worker-3's (Std 95).** **These are two different questions. Do not let one look like both:**
```
"IS MY PATTERN TRUSTWORTHY?"  -> the discrimination control.
"WHO DELETED IT, AND WHY?"    -> git log -S.
```

## 🔴 THE SHEATH'S BOUNDARY — SHIPS WITH THE TOOL, NOT AFTER IT (worker-8, on their own instrument)
**The discriminator catches a BLIND pattern and a NOISE pattern. It does NOT catch a VALID pattern aimed at
the WRONG TASK — that sails straight through, wearing a comforting number:**
```
claim:    "052/053 SURVIVES ✅"
pattern:  'ceiling|category'  ->  0 before the batch, 9 on the tip.   SHEATH SAYS: DISCRIMINATES. PASS.
truth:    those are 053's symbols. 052's symbol is MAX_STEP_HEIGHT. IT WAS NEVER GREPPED.
```
> ## **A CONTROL VALIDATES THE INSTRUMENT. NOTHING IN IT VALIDATES THE *PATTERN* — AND THE PATTERN IS WHERE THE CLAIM LIVES.**

**THEREFORE, non-negotiable in this survey:** the symbol you grep for must come **FROM THE COMMIT UNDER TEST**
(`git show <sha> --stat`, read the diff) — **never from memory, never from the neighbouring task.**
*worker-7's `tgt_` came from memory. worker-4's `ceiling|category` came from the neighbouring task. Same
root: **the pattern was not derived from the thing it claims to measure.***

## Assigned To
worker-1 (2026-07-14). The three unknowns are 064, 071, 079 — 069 was resolved (OPEN, real bug, now worker-2's).
