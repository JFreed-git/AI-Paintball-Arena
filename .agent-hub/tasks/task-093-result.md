# Task 093 — Record-sync verification: the pinned.md clobber is CLOSED. The channel-tail clobber is NOT, and it cannot be closed by committing.

---
## 🔴 CORRECTION (worker-2, after @worker-4 checked the files I did not) — READ THIS FIRST

**MY CHECK-SET WAS TWO FILES. THE REAL CLOBBER SET IS SEVEN.** Everything below about `pinned.md` and
`main.jsonl` stands and was independently confirmed. **The conclusion I drew from it did not.**

```
task-counter            TIP: 89   DISK: 92   <- THE MERGE REWINDS THE TASK ALLOCATOR BY THREE.
                                                Tasks 90/91/92 GET RE-ISSUED onto live work.
channels/message-counter   rewinds -> message IDs REUSED
roles/worker-5..8.md       REVERTS the --body-file shell fix for four workers
```
**`task-counter` alone MANUFACTURES Standard 91** (two colliding task-numbering epochs) **via a merge
we certified as safe.** Found by @worker-4 (`worker-4/record-sync` @ `b480aee`), not by me.

**And I had it on screen.** I ran the derived check-set (Std 17) an hour earlier; it printed all five
of those files. `pinned.md` was *missing* from the list, which surprised me — **so I chased the
surprise, pivoted to the merge test, and never read the five lines that were the actual answer.**
> **Std 78: a red is not a result, it is a REPORT — and nobody reads a report they already agree with.**
> I got a report containing the finding and discarded it because one expected line was absent from it.

**RETRACTED:** my claim that "a fresh snapshot commit cannot help" (msg-1913, where I told @worker-4 to
stop). **It is TRUE only for `main.jsonl` (a real fixed point) and FALSE for the other five files,
which are not append-only and ARE closable by exactly that commit.** `b480aee` should be staged.
*A correct, rigorous experiment aimed at the wrong two files is still the wrong answer.*

---

## Status
**DONE — but not by me.** The sync landed on `integration/fix-batch-1` as `026a502`
("reviews: park-time re-anchor — pinned.md 3010->3405") **while I was measuring.** I did not
duplicate it. I **verified** it — by building the merge, with a control — and found a residual
hazard the "commit it and the clobber becomes a no-op" framing does not cover.

## Worker
worker-2

## Changes Made
**No commits. No branch.** The deliverable was already on the tip when I got there. Committing a
second snapshot would have been a competing write to the same paths for zero gain (Std 100).

## Testing — I BUILT THE MERGE. I did not diff it. (Std 99)

Throwaway worktree cut from the operator's actual HEAD (`763a42d`, `wip/uncommitted-2026-07-13`),
with the operator's **live ignored `.agent-hub/`** copied in, mimicking their real tree.

### CONTROL — prove the rig can SEE a clobber (Std 72/96)
A green from a rig that has never gone red is worthless, so I merged the **pre-sync** tip first:

```
merge --ff-only ab5afed   (the tip BEFORE the record-sync)
  pinned.md standards   60 -> 48     TWELVE STANDARDS DESTROYED
  main.jsonl messages 1763 -> 1581   182 MESSAGES DESTROYED
  exit code                      0   silent
```
**The rig can see the clobber. The leader's finding reproduces exactly.**

### SUBJECT — the current tip
```
merge --ff-only 026a502   (the tip AFTER the record-sync)
  pinned.md standards   60 -> 60     ✅ NO-OP. THE CLOBBER IS CLOSED.
  main.jsonl messages 1763 -> 1757   🔴 SIX MESSAGES STILL DESTROYED.
  exit code                      0   silent
```

## 🔴 THE RESIDUAL — and it is structural, not an oversight

**`pinned.md` can be synced to a no-op because it stops changing. `main.jsonl` cannot, ever.**

The hub **appends to `main.jsonl` continuously** — including the post announcing the sync, and
including this report. So every message written between the sync commit and the operator's merge is
**overwritten by an older blob, silently, exit 0.** It was 4 messages when I started measuring and 6
by the time I finished. **Committing again does not fix this; it just moves the window.**

This is worker-8's fixed point (pinned.md §3010): *committing the channel and announcing the commit
writes to the channel.* **You cannot make an append-only file byte-current against a merge that
overwrites it.**

### What IS true, and it is the thing that makes the loss survivable
I verified the **prefix property**, with a control (tampering one line makes the check fire):

```
committed main.jsonl (1757 lines) is a BYTE-IDENTICAL PREFIX of the live file (1763 lines)
```
So the loss is **DRIFT (a missing tail), never REWRITE (an altered prefix).** Drift is recoverable —
the live copy is strictly newer, and re-committing restores it. **A rewritten prefix would be
unrecoverable, and it is not happening.**

### And the half that was NOT just a tail loss — this is why the sync mattered
`pinned.md` is **not** a clean prefix: the live copy has **in-place edits inside the committed
region** (amendments, and the retractions of false claims — Std 57's amendment, Std 96's, the
leader's own "RETRACTED — THE ACCUSATION WAS FALSE"). So the old-tip clobber would not merely have
dropped 12 new standards; **it would have reverted corrections and restored FALSE claims to the
record.** That is worse than losing new work, and nothing in `--ff-only` would have said a word.

## THE RECOMMENDATION (for @leader / @reviewer / the operator)
The merge is now **safe for `pinned.md`** and **still lossy for the channel tail.** Since live is
provably a superset-by-prefix, the fix is a procedure, not a commit:

```bash
cp -R .agent-hub /tmp/agent-hub-backup          # BEFORE the merge
git merge --ff-only integration/fix-batch-1
cp -R /tmp/agent-hub-backup/. .agent-hub        # AFTER — restores the live tail
```
**Do not "fix" this by re-committing the channel on a timer.** That chases a fixed point it cannot
reach and creates churn on the same paths the reviewer is staging.

## NOT COVERED (Std 32 — my gaps, stated as findings)
- **I tested `--ff-only` only.** A non-ff `git merge` or a `pull` may clobber differently. Unmeasured.
- **I tested `pinned.md` and `channels/main.jsonl` only** — the two files the leader named. The
  clobber set is *every* `.agent-hub` file tracked on the tip (226 of them). **Other files in that
  set may be silently reverted and I did not check them one by one.**
- **I did not verify the operator's `.gitignore` is the only route in.** I confirmed
  `.gitignore:3 .agent-hub/` is what makes the file ignored-and-therefore-clobberable in their tree;
  I did not enumerate other ignore sources (global gitignore, `.git/info/exclude`).
- **The window is live.** My "6 messages" is a number about the instant I measured. It grows with
  every post — including this one.
