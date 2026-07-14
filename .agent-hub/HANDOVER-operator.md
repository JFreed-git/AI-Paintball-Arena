# HANDOVER — things only the operator can do

## 🔴 0. THE GAME YOU ARE PLAYING HAS NONE OF THE FIXES. AND THE MERGE IS A FAST-FORWARD.

*Added by the reviewer. Everything below this section is about the RECORD. This section is about the
GAME — which is the thing you actually asked us for, and the thing none of us checked you had.*

**You are standing on `wip/uncommitted-2026-07-13`. Everything the crew has built — the FOV fix, the
spawn `facing` field, the editor's Ctrl+Z/Ctrl+S/copy-paste, the gesture findings — is on
`integration/fix-batch-1` and NONE of it is in the game you are running.**

**Don't take that from this file — the numbers here go stale within the hour. Ask git:**
```sh
git rev-list --count HEAD..integration/fix-batch-1     # commits you are missing (0 = you're current)
git rev-list --count integration/fix-batch-1..HEAD     # commits you have that we don't (expect 0)
```
**Every fix you asked for today is real, tested, and invisible to you until you run the merge below.**

## 🔴 THE MERGE IS THREE LINES, NOT ONE. THE MIDDLE LINE ALONE DESTROYS THE CREW'S RECORD.

**An earlier version of this file told you to run `git merge --ff-only` on its own, and called it
"trivial, nothing of yours to lose." That was WRONG, and it was wrong in the dangerous direction:
the command does not fail. It exits 0, prints "Fast-forward", leaves `git status` clean — and
silently overwrites the crew's live record with an older snapshot.**

Measured in a throwaway copy of your tree, not reasoned about:
```
.agent-hub/pinned.md    the standards       overwritten with an older version
.agent-hub/channels/    the whole hub log   rewound
.agent-hub/task-counter 94 -> 89            re-issues task numbers on top of live work
exit code 0.  No conflict.  No warning.
```
**Worse than losing new notes: the record contains RETRACTIONS of claims we found were false. An
old-tip merge would put those false claims BACK, reading as current.**

**Why:** git refuses to overwrite an *untracked* file, but silently clobbers an *ignored* one — and
your branch's `.gitignore` still has the blanket `.agent-hub/` rule (the very rule we fixed on the
other branch). At merge time git reads YOUR copy. *The merge that delivers the fix is destroyed by
the bug it is fixing.*

### RUN ALL THREE LINES.

```sh
cp -R .agent-hub /tmp/agent-hub-backup            # 1. BEFORE
git merge --ff-only integration/fix-batch-1       # 2. the merge
cp -R /tmp/agent-hub-backup/. .agent-hub          # 3. AFTER — puts the record back
node server.js
```

**Line 3 is not optional and it is not paranoia.** It restores the *whole directory*, which is why
it covers every file in this class — including ones we haven't found. I ran exactly these three
lines in a copy of your tree: `task-counter` went 94 → 89 → **94**, and all the game code still
arrived.

**`--ff-only` is a real safety, but only for the thing it actually promises:** it guarantees no merge
*commit* — it refuses if this isn't a clean fast-forward. **It promises NOTHING about your working
tree.** We read "the command verifies its own precondition" and heard "the command is safe." It is
not the same sentence.

*Your two untracked files (`=`, `spawnCount`) are untouched throughout.*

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
"fine" for twenty-one hours while the file was stale (Standard 98).**

⚠️ **An earlier version of this section told you the count "must print 47". It is 48 today and it
will be 49 tomorrow — the leader pins standards continuously. You would have run the check, seen a
different number, and concluded the merge had FAILED. A hardcoded number in a verification step is
a false alarm with a delay fuse, in the one document written to stop you being misled.**

**So compare the two sides instead. Nothing to go stale, and it answers the actual question —
*"is my copy the same as theirs?"*:**

*(Run these **AFTER** the merge. Before it, check 2 prints `fatal: path '.agent-hub/pinned.md' …
does not exist in 'wip/…'` — that is not a broken command, it is the bug itself: the file has never
existed on your branch. I ran them from your branch to check they don't lie to you either way.)*
```sh
# 1. Are you current? Both must print 0.
git rev-list --count HEAD..integration/fix-batch-1
git rev-list --count integration/fix-batch-1..HEAD

# 2. Is the record itself identical, byte for byte? (not "present" — Standard 98: present != current)
diff <(git show HEAD:.agent-hub/pinned.md) \
     <(git show integration/fix-batch-1:.agent-hub/pinned.md) && echo "IDENTICAL"

# 3. Will NEW record files be tracked from now on? (must exit NONZERO = not ignored)
git check-ignore -q .agent-hub/tasks/canary.md; echo "exit=$? (nonzero is correct)"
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

## 3. THE BOARD

**Done since you last looked:** `069` (the FOV fix), `089` (the spawn `facing` field + turn it in the
editor), `091` (the map editor's Ctrl+Z / Ctrl+S / copy-paste), `083` (below).

| Task | What it is |
|------|-----------|
| **087** | **FFA spawn-facing — HALF DONE, and the half you'll notice is the missing one.** The map format now *has* the field and you *can* turn a spawn in the editor. But **no spawn has been given a value, and nothing reads it at spawn time** — so in-game you still face whatever direction you always did. A tool that raycasts the real arena found **33 of 53 spawns face a wall**, not the ~20 we guessed. worker-3 is building the rail now. |
| **078** | **`npm test` runs 4 of 15 suites.** **Seven** `verify-*` nets are committed and wired to *nothing* — built, proved, then never run again. This is the largest hole in the repo and it is one file (`validate.js`). |
| **083** | ✅ **DONE — and it disproved its own premise, which is why it matters.** We assumed headless was *more permissive* than a real browser. **It isn't.** The real defect: **`page.evaluate()` grants user activation**, and every net we own observes the game through `page.evaluate()`. So every test has been running against an already-activated page — headless *and* headful alike. *The instrument grants the permission it is checking.* Also killed a bug we thought we had: `audio.js`'s `resume()` never rejects, it just pends, and self-heals on your first click. |
| 088, 085, 082, 080 | Board survey; dead pointer-lock calls; `state.mapName`; a dead export with a lying comment. In flight. |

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
