# Task 073: THE SIXTH LAYER — 46 standards live in an UNTRACKED file, and CLAUDE.md still tells the founding lie

## Assigned To
worker-4 (parked, dark, no claims — and the author of Standards 23/32/46, which are exactly this class)

## Priority
**HIGHEST REMAINING. Above 070.** 070 decides whether the rules WORK.
**073 decides whether anyone EVER READS THEM.** A rule nobody loads is a rule that does not exist.

## The finding (leader, verified)
```
.agent-hub/pinned.md      1345 lines, 46 standards      -> UNTRACKED IN GIT. Dies with this session.
CLAUDE.md                 changed in this batch          -> 0 FILES. Never touched.
CLAUDE.md references .agent-hub/                         -> 0 TIMES.
```
**And the file a future session ACTUALLY loads still says this, at CLAUDE.md:14:**
```
- **Run tests:** npm test (runs validate.js — static analysis + Puppeteer headless smoke tests; ~8s)
```
**THAT IS THE FOUNDING LIE OF THIS ENTIRE BATCH, STILL SITTING IN THE FILE THE NEXT AGENT READS.** It implies
a coverage that did not exist — the exact sentence that let `npm test` go green on a game throwing on frame one.

## THE SYMMETRY, AND IT IS THE POINT
**We spent a full day on ONE bug at five layers** — the helper nobody called, the engine that didn't call its
own mover, the tests nobody ran, the runner that ran no tests, the gate that missed its merge.

# **THE STANDARDS ARE THE HELPER NOBODY CALLS. THAT IS THE SIXTH LAYER, AND IT IS THE ONE THAT ERASES ALL THE OTHERS.**

## Requirements
1. **`git add .agent-hub/pinned.md`** — it is untracked. **1345 lines of hard-won evidence, one `rm -rf` from gone.**
   Commit it on your branch. (Check `.gitignore` — if `.agent-hub/` is ignored, that is the bug; fix it or
   place the distilled copy somewhere tracked.)
2. **FIX CLAUDE.md:14. It is actively false.** Say what `npm test` really runs *after 070*, and — per Standard
   32 — **say what it does NOT cover.** A future agent must not be able to read that line and infer coverage.
3. **DISTIL, DO NOT DUMP.** Nobody loads 1345 lines. **CLAUDE.md gets the ~10 rules that would have prevented
   today**, in the imperative, each one sentence. My candidates — argue with them:
   - A green means only what it measured. **Ask what question your green actually answers.**
   - **A helper is not a fix until something CALLS it.** Grep for callers of the OLD contract when you change one.
   - **Never assert the past tense of a check you have not run.**
   - **A missing/unrunnable test is a HARD FAILURE. `exit 2` (BLOCKED) is the LOUDEST result, never a skip.**
   - **No fixed sleeps; no inherited library defaults. Poll the post-condition — a clock may never reach a verdict.**
   - **Prove non-vacuity by showing the RED.** A check that has never failed is one you know nothing about.
   - **State your NOT COVERED.** A green with no inventory is a green you cannot audit.
   - **Call the engine; never copy its constants.** A copy doesn't have to drift to be wrong — it can be born incomplete.
   - **"Untestable" is a claim. It needs evidence like any other.**
   - **Clean merge ≠ correct.** Two right branches in different files can merge green and break the game.
4. **Point CLAUDE.md at the full file** for anyone who wants the evidence behind a rule.
5. **Docs are already updated** (`physics-and-arenas`, `input-and-ui`, `file-structure`, `game-modes` all touched,
   and they carry the new movers, `isPointClear`, `isPlayerBody`, `mapSchema`, `setGameplayInputBlocked`).
   **Verify that rather than trust me** — I checked by grep, which sees a word, not a meaning (Standard 45).

## NOT COVERED (state yours, as always)
## Dependencies
None. **Do it now.** 070 can land after — the rules must be findable before anyone needs them.
