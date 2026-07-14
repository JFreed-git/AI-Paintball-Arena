# Task 070: Wire EVERY committed test into `npm test` — the nets are on disk, not in CI

## Assigned To
worker-8 (owns validate.js)

## Standing rules (read .agent-hub/pinned.md)
- **Branch base:** the integration tip. **NO MERGES** to `testing-new-ai-hub`/`main`.
- **This is now the TOP TIER-1 PRIORITY.** The reviewer's call, and I agree.

Branch: `worker-8/task-070`

## Context — the last instance of the disease, and the worst one
The reviewer, on the integration tip:

> "Our shipping green covers only what validate.js checks internally — and the operator's play-test tree
> carries **nine merges whose safety nets are, from CI's point of view, DEAD FILES ON DISK.**"

Every worker committed a must-fail-first harness. Every one was **proven by hand** against broken code —
9/3 on physics, 6-fail on the Command Center, 11-fail on the bots, 13-of-14 on input. **The tests are
good. They are simply not connected to anything.** `npm test` does not run them.

So the exact failure this entire batch was convened to cure — *a green that doesn't mean what it says* —
is **currently live in our own fix for it.** Nobody's test is wrong. Nobody's test runs.

## Requirements
1. **One command runs everything.** `npm test` invokes every committed harness:
   - tier-1 (pure Node, sub-second, no server): worker-3's three physics suites, worker-4's `test-input.js`
   - tier-2 (needs a server + browser): worker-1's `test-ffa-lifecycle.js`, worker-2's `tools/verify-*.js`,
     worker-6's `test-ai-bots.js` + `test-ai-nav.js`, `test-modes.js`
   - **Explicit array of paths. NO GLOB** (standing ruling: a glob quietly matches less when a file moves).
2. **A missing or unrunnable test file is a HARD FAILURE, never a silent skip.** Same rule you set for
   MODULE_NOT_FOUND. If a harness can't run, `npm test` goes RED — it does not shrug.
3. **Prove it the only way that counts:** delete/rename one harness → `npm test` RED. Break one assertion
   → `npm test` RED. Restore → green. A runner that has never failed is not a runner.
4. **Fix the flake.** The reviewer sees 1 red in 4 runs (training-range). A suite that is red 25% of the
   time trains everyone to re-run until green, which is how a real red gets ignored. Serialise, retry
   with a bounded count, or fix the race — but a flaky suite is a broken suite.

## Why this outranks the rest
Nine fixes are staged in the operator's tree. Their regression protection currently exists only as files
nobody executes. **The moment anyone edits physics, abilities, input or the AI, nothing stops them
re-breaking it** — and the green will say they didn't.
