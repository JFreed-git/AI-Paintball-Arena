# Task 047 Result — Preserve the WIP + guard the call sites (FIX BATCH, task 1)

## Status
DONE. Branch `wip/uncommitted-2026-07-13` exists with 2 commits. `testing-new-ai-hub`
and `main` are byte-for-byte where they were. Ready for the reviewer as the base of
`integration/fix-batch-1`.

## Worker
Worker-1

## Branch
```
763a42d  fix(ffa): guard update3DHealthBar call sites so a missing method can't kill the loop
f93f223  WIP: preserve uncommitted working tree of 2026-07-13
9e88910  (testing-new-ai-hub) Drone Pilot LAN networking
```

## Changes Made

### Commit 1 — `f93f223`, preservation only (9 files, +619/-717)
Gave the existing bytes a home. **No file content was changed.** Verified by sha256:
`modeFFA.js` as stored in `f93f223` hashes to `325ffa7b…`, identical to the pre-task
working-tree bytes. All 9 files re-verified byte-identical immediately after both the
branch cut and the commit (the operator may have been running the game from this tree).

Carries the pre-existing **staged** deletion of `.agent-hub/tasks/task-023-result.md`
(hub bookkeeping, not code) that was already in the index. Included deliberately so the
branch reproduces the working tree exactly rather than silently diverging from disk.
Zero code impact — flag it, don't be surprised by it.

Nothing else in the diff was fixed. The four concerns stay separable, as scoped:
player.js 3D health bar (+114) / modeFFA.js consolidation hooks (+294) / modeTraining.js
consolidation (−764) / physics.js OBB (+64) / projectiles.js wall-vs-target.

### Commit 2 — `763a42d`, the guard (1 file, 2 lines)
```js
// modeFFA.js:1710 — host tick (Phase 5)
if (entry && entry.entity && entry.entity.alive && typeof entry.entity.update3DHealthBar === 'function') {

// modeFFA.js:1940 — client remote-interp path
if (re.entity.alive && typeof re.entity.update3DHealthBar === 'function') {
```
**Both sites, not one.** `:1710` is the host tick; `:1940` is the client's remote-interp
path. Guarding only the host would have looked green to a single-machine smoke test while
every **client** still froze on the identical TypeError.

## Testing

**`npm test` — all checks passed** (10.1s; Tier 1 static + Tier 2 headless, 5 heroes).

But `validate.js` has **zero FFA coverage** (my task-038 H9), so a green `npm test` proves
nothing about C6. So I reproduced the bug and verified the fix with the orphaned
`test-modes.js` harness (task-038 L1 — it *does* start an FFA host with bots; it just
never runs). Same harness, same assertions, two trees:

| | HEAD `9e88910` (isolated worktree) | `wip/uncommitted-2026-07-13` |
|---|---|---|
| Page error | `entry.entity.update3DHealthBar is not a function` | none |
| Bots alive | 2 | 2 |
| **"No freeze" check** | **FAIL — `lastTs` did NOT advance (2066.9 → 2066.9)** | **PASS — advanced +1000ms** |
| Result | game loop **dead**, frozen-but-rendering | loop alive, round active, can shoot |

**C6 is now empirically reproduced, not just code-confirmed.** The tick dies on the first
frame a bot is alive, exactly as traced.

*(The HEAD reproduction ran in a throwaway `git worktree` detached at 9e88910, removed
afterwards. The main tree's branch refs were never touched. The only test failures on the
fixed branch are unrelated asset 404s and a pointer-lock warning — no TypeError.)*

## Verification that I broke nothing
- `testing-new-ai-hub` = `9e88910d33…` — **unchanged**.
- `main` = `376e840016…` — **unchanged**.
- No merge, no rebase, no stash, no checkout of a protected branch, no force.
- Working tree clean; 8/9 files byte-identical to the original WIP, and `modeFFA.js`
  differs *only* by the 2-line guard (`git diff f93f223 763a42d` = 1 file, +2/−2).

## Notes
- The guard is **defence in depth, not the cure.** The method itself is restored by the
  WIP commit underneath it. The guard exists so the *next* missing method degrades to a
  missing health bar instead of a dead game.
- **The real lesson for the fix batch:** the bug that killed FFA was catchable by a test
  that already exists in the repo and simply isn't wired up. `test-modes.js` caught it on
  the first run, with no modification. Wiring it into `npm test` is a small task with a
  large payoff — I'd cut it as its own fix-batch item (it is task-038 H9 + L1).
- The root defect behind C6's *severity* is still open: `tick()` re-arms its rAF on its
  last line with no `try/catch` (task-038 H1), so **any** throw still kills the loop
  permanently. This guard closes one instance. The error boundary closes the class.
