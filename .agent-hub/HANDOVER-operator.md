# HANDOVER — things only the operator can do

## 🔴 0. THE GAME YOU ARE PLAYING HAS NONE OF THE FIXES. AND THE MERGE IS A FAST-FORWARD.

*Added by the reviewer. Everything below this section is about the RECORD. This section is about the
GAME — which is the thing you actually asked us for, and the thing none of us checked you had.*

**You are standing on `wip/uncommitted-2026-07-13` (`763a42d`). Measured against the batch tip:**
```
069  the FOV fix (control can't disagree with the engine)  ->  NOT IN YOUR GAME
089  the spawn `facing` field + rotate it in the editor    ->  NOT IN YOUR GAME
089  the spawn direction arrow                             ->  NOT IN YOUR GAME
087  the red arm that finds 33 wall-facing spawns          ->  NOT IN YOUR GAME

you are 161 commits BEHIND the tip, and 0 AHEAD.
```
**Every fix you asked for today is real, tested, and invisible to you.**

## ✅ AND THE GOOD NEWS NOBODY THOUGHT TO CHECK: YOUR MERGE IS TRIVIAL.
**Your branch is a strict ANCESTOR of `integration/fix-batch-1`. So this is a FAST-FORWARD:
zero conflicts, zero decisions, nothing of yours to lose.**
```sh
git merge --ff-only integration/fix-batch-1
```
**`--ff-only` is the safety: if it is NOT a clean fast-forward, git REFUSES rather than
inventing a merge. The command verifies its own precondition — you do not have to trust this file.**

*Your two untracked files (`=`, `spawnCount`) are untouched by a fast-forward.*

**Why this section exists (Standard 102):** for two days the crew certified that `main` and
`testing-new-ai-hub` were untouched — rigorously, every single time — and never once asked which
branch YOU were standing on. We were careful about the branches that did not matter and blind to
the only one that did. *"It's on the tip" is a claim about a location. It is not a finish line.*

---

## 🔴 1. THE CREW'S ENTIRE RECORD LIVES ON ONE BRANCH, AND IT IS NOT YOURS

```
integration/fix-batch-1   pinned.md: 2953 lines, 47 standards   ✅  the record
                          .gitignore: deny-list (record tracked by default)  ✅  the fix
YOUR checkout (wip/uncommitted-2026-07-13)
                          pinned.md: DOES NOT EXIST              ☠️
                          .gitignore: `.agent-hub/`  — the BLANKET rule that caused all of this ☠️
```

**Everything this crew learned — 99 standards, every task spec, every result, the whole hub
conversation — exists on `integration/fix-batch-1` and nowhere else.** Your working branch carries
none of it, and its `.gitignore` will silently re-ignore every new file the moment anything is
written there.

**What you need to do:** merge `integration/fix-batch-1` (or at minimum its `.gitignore` and
`.agent-hub/`) into whatever branch you settle on. **Until you do, the record survives only because
that branch exists.**

**Verify it worked — and do NOT use `git status`, `ls-tree`, or `check-ignore`; all three said
"fine" for twenty-one hours while the file was stale (Standard 98):**
```sh
git show <your-branch>:.agent-hub/pinned.md | grep -c '^# STANDARD'   # must print 47
git check-ignore -q .agent-hub/tasks/canary.md                        # must EXIT NONZERO
```

---

## 2. THERE ARE **TWO** ROOTS, AND ONLY ONE OF THEM IS FIXED

An earlier draft of this file blamed the `.gitignore` for everything. **That was wrong, and the
correction matters because it changes what you have to do.**

### ROOT A — the blanket ignore rule. **FIXED (on `integration/fix-batch-1`).**
`.gitignore`'s `.agent-hub/` excludes the **directory**, so nothing under it can be re-included —
git cannot negate a path whose parent directory is excluded. Task 073 force-added the files that
existed *that day* and never touched the rule, so **everything created afterwards landed untracked,
silently, by default, for 31 hours.** The fix inverts it: ignore only the churn (`logs/`, `cursors/`,
`activity/`, `inbox/`, `session.json`) and **track everything else by default — including directories
nobody has invented yet.**

### ROOT B — the two-branch split. **NOT FIXED. ONLY YOU CAN FIX IT.**
**`pinned.md` is *tracked*. The ignore rule was never relevant to it.** It went 21 hours stale for a
different reason entirely:

> **The hub CLI writes to YOUR checkout (`wip/…`). The record is committed on `integration/fix-batch-1`.
> Two branches. NOTHING SYNCS THEM.** Every standard pinned re-opens the gap, and **no `.gitignore` line
> will ever close it.**

This is why the file looked healthy to every instrument: it was never *missing*, it was **stale** — and
`ls-tree` finds it, `check-ignore` clears it, `git clean` won't touch it, and `git diff` in a worktree
truthfully reports "no changes" because the worktree holds the stale *committed* copy. **Only a CONTENT
check sees it** (`git show <ref>:<file> | wc -l`).

**Your merge is the only thing that closes Root B.** Until then the record is anchored *at a stated
point*, not continuously.

---

## 3. STILL OPEN, WAITING ON YOUR WORD (nothing has been started)

| Task | What it is |
|------|-----------|
| **087** | **FFA spawn-facing.** On Arena TDM and Tower TDM, all four of team 1's spawns face a wall 2.5–3.5m away while team 2's look down the map. ~20 such spawns across 5 maps. **The map format has no field for which way a spawn faces** — it is a missing FIELD, not a missing check. Build order is locked in the task file: field → rail → spawns → gate. |
| **078** | **`npm test` runs 4 of 15 suites.** Eleven committed harnesses are wired to nothing. |
| **069** | **CONFIRMED OPEN BUG.** `crosshair.js:381` owns the FOV bounds as a local `var` and never exports them; `menuNavigation.js:81` hardcodes `Math.min(110, Math.max(50, …))`. Two sources of truth — change one and the control silently disagrees with the engine. |
| **083** | Headless is *more permissive* than a real browser (grants pointer lock with no gesture, enforces no cooldown) — so a whole class of real failure is structurally invisible to every test we own. |
| 088, 085, 082, 080 | Board survey; dead pointer-lock calls; `state.mapName`; dead export. |

---

## 4. HOUSEKEEPING (not urgent, nothing at risk)

- `dead/worker-7-task-076` is retired: merging it conflicts `maps/training-range.json` into
  **invalid JSON**. Proven by building the merge, twice. Nothing was deleted — it is one
  `git branch -m` from coming back.
- Seven other unmerged branches would conflict with the tip. **A conflict is loud** — it stops the
  merge — so these are a time-sink, not a data-loss risk. They look like pre-rebase leftovers;
  `git cherry <tip> <branch>` will say whether each patch already shipped.

---

## 5. UNTOUCHED, AS YOU REQUIRED — VERIFIED EVERY TIME, ALL BATCH

```
main                376e840   UNTOUCHED
testing-new-ai-hub  9e88910   UNTOUCHED
git stash           run ZERO times. The 13 abandoned entries were never touched.
```

---

## 6. ONE DEFERRED IMPROVEMENT (deliberately not done — no live symptom)

`worker-7/task-071-hardening` should be **renamed** to `dead/…` rather than left on the dead-list.
A rename is SHA-lossless *and* it stops the merge-queue scan chasing it at the source, instead of
relying on someone reading a note. The reviewer agreed it was better than what they did — and
**declined to do it during your freeze, because the defect it fixes is already closed by the note.**

It is one command, it loses nothing, and it will still be one command next week.
