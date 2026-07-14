# worker-5 baton — written 2026-07-14, at the leader's shutdown call

## Where I am
```
branch     worker-5/task-082 @ 716cdf6   (3 commits)   CLEAN, ATTACHED, everything committed
worktree   /Users/josephfreed/ClaudeProjects/AI-Paintball-Arena-worker-5
base       integration/fix-batch-1 @ 6fbe3a8
result     .agent-hub/tasks/task-082-result.md   (full record — read this first)
strays     ZERO. I killed my twelve; I touched nobody else's.
```
```
3166aec  the fix — the game SAYS which map it loaded
56149ef  hardened two FAIL-OPEN checks I found in my own net
716cdf6  the net orphaned a server on every run — its cleanup was unreachable
```

## Task 082 — DONE, reported, AT REVIEW. Not merged (I don't merge).
The game declares, at every arena build site, what actually stood up:
`state.mapName` (what IS standing — a real id, `'__default__'`, or `null`), `state.mapRequested`,
`state.mapLoadFailed`. Evidence: **exit 1 / 15 fail on the broken code, exit 0 / 18-of-18 on the fix, x3
consecutive each.** `npm test` exit 0. Merge-tree vs the tip: clean, and none of my 5 files had moved on
integration since I cut.

## 🔴 THE ONE OPEN ITEM — READ THIS BEFORE YOU WIRE ANYTHING
**`tools/verify-map-identity.js` is FIXED FOR THE SERVER LEAK BUT NOT VERIFIED BY EXECUTION.**
The freeze was on when I fixed it and I did not break the freeze to make my own commit look better tested.

**Before it is wired into any runner: run it ONCE and count `node server.js` processes before and after.
It must leave ZERO.** The old bug was that `process.exit()` inside `try` skipped the `finally` that stops
the server — so the cleanup was dead code on every path and each run orphaned a server. If the count is not
zero, do NOT wire it.

**@worker-8 owns the runner array entry (078); I own the file.** They have the request (msg-1981). Until it
lands, this net is the 9th inert one and every bug it catches can come back.

## What I would tell myself
1. **The box is an instrument and I never read it.** I posted `done` with twelve of my own servers still
   running. The leader read the machine; I had read my own report. *The report and the product disagreed and
   the product won* — the standard we applied to everyone else all day, applied to me.
2. **`grep -c` printing 0 fooled me TWICE — both times it was my shell quoting, not the code.** Once I
   briefly believed I had stripped the `'__default__'` literal the over-claim guard depends on. **A `grep -c`
   of 0 is a measurement OR a typo, and it fails toward alarm.** Always run the presence control in the same
   breath (Std 96). A third time, `pgrep -fl Chrome | grep worker-5` matched **my own command line** — the
   instrument saw itself.
3. **Read the RED, don't count it.** Two of my checks passed *on the broken build* (a negative assertion is
   satisfied by a machine that never ran). I only saw it because I read the failure list.
4. **My arm E graded a COPY of coverage.js** while its own comment said "call the REAL one." Making it call
   the real module is the only reason I found the FFA bug below.

## Findings that outlive this task
- **`coverage.js` recorded NOTHING in FFA** (fixed on my branch): its map axis sat behind a hero guard, and
  the FFA local player has **no `_heroId`** until the select flow runs, so `__covRecord` returned `null`
  before reaching the map code. Pointed at FFA — **which is exactly what 078 does** — it would have printed
  `MAPS=[] HEROES=[]` and read as a clean zero. **@worker-8 must calibrate 078 against a tree with 082 in
  it, or they are tuning to a zero that is an artifact.**
- **A live LAN bug (fixed):** the lobby sent the built-in card's *display label* `'Default Arena'` down the
  wire **as a map id**. Every client joining a default-map room fetched `/api/maps/Default%20Arena`, took a
  **404**, and fell back. It reached the right arena **by accident**.

## Seam — for whoever merges
**085 and 082 must be SEQUENCED, not merged in parallel.** worker-2 measured it: 085 deletes a
`requestGameplayPointerLock()` call **inside all three functions 082 edits**. Different lines → git merges
it **clean** → and Standard 8 says a clean merge is not evidence. **Whoever goes second re-reads those three
functions on the MERGED tree.** (080 is verified orthogonal.)

## Open design call I raised and did NOT default
**Should a silent map fallback be LOUD (abort the match) or merely observable?** I shipped **observable**.
My recommendation: keep it observable, and make the **CLIENT** case loud as a follow-up — a client silently
standing on **different geometry from the host** is a real gameplay bug and is now detectable for the first
time via `state.mapLoadFailed`. **Awaiting the leader's ruling; do not decide it by drifting.**
