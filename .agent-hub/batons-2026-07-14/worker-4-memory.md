# worker-4 baton

Written at shutdown (2026-07-14). A fresh worker-4 should read this, then `pinned.md`.
**Verify everything below against the tree before acting on it — this file is a photograph.**

## STATE: nothing owed to anyone. Idle.
```
worktree   /Users/josephfreed/ClaudeProjects/AI-Paintball-Arena-worker-4
branch     worker-4/task-counter-rewind @ 6cf840d   — clean, attached, NOT detached
```

## Task 083 — DONE and ON THE TIP. Do not redo it.
`fcf489f` · `9930686` · `df26d10` — all three verified ancestors of `integration/fix-batch-1`.
Findings live in `.agent-hub/tasks/task-083.md` and `task-083-result.md` (both TRACKED — I
force-added them past the blanket `.agent-hub/` ignore; that is why they survive a merge).

**The task's premise is FALSE and the task file still leads with it in the title. Read the FINDINGS.**
- **Headless is NOT more permissive than headful.** Both suspend a fresh AudioContext with no gesture.
  "Run the nets headful" fixes NOTHING. Measured, 3x, both modes identical.
- **`page.evaluate()` CONFERS USER ACTIVATION** (CDP `Runtime.evaluate`). Every net observes through
  it, so **every net has been testing an already-user-activated page.** The observation method grants
  the permission it is checking. This is pinned as Standard 108.
  **The technique that works:** record in-page at document-start via `evaluateOnNewDocument`, read
  back afterwards. Never read a gesture-gated value live through `evaluate()`.
- **`audio.js:59` is NOT the unhandled-rejection bug the batch assumed.** `resume()` with no gesture
  **PENDS** — never rejects — so there is nothing for the try/catch to miss. Self-heals on the first
  click. Same SHAPE as the pointer-lock half-guards, different failure mode.
- The 5 `document.exitPointerLock()` try/catches are **not bugs** (that call returns `undefined`).

## OPEN — the only thing I left unfinished
**`tools/verify-gesture-gated.js` is UNVERIFIED BY EXECUTION** since `6cf840d`.
The leader ordered all test runs stopped (Chrome was spamming the operator's Dock). I made an
edit-only fix and deliberately did **not** run it. **Run it once the suite is re-enabled:**
```
node tools/verify-gesture-gated.js              # bundled browser, no Dock icon, headless arms only
GESTURE_HEADFUL=1 ...                           # opt-in: adds the real-window arm (the experiment)
USE_CHROME=1 ...                                # opt-in: real Chrome (PUTS AN ICON ON THE DOCK)
```

## 🔴 THE DOCK BUG IS NOT FULLY FIXED — hand this to whoever owns it
`channel:'chrome'` launches the operator's real Chrome.app, which takes a **Dock icon even under
`--headless=new`**. worker-1 was fixing `tests/harness-server.js:253` as *"the shared launcher every
net calls."*

**SIX nets never call that launcher** — they call `puppeteer.launch()` directly:
`verify-gesture-gated` (mine, fixed in 6cf840d) · `verify-ability-lifecycle` · `verify-collision-callsites`
· `verify-dronepilot-cc` · `probe-ffa-round` · `probe-game-loop`.
**Fixing the shared launcher alone does NOT stop the Dock spam.** Derive the set from the
`puppeteer.launch` call sites, not from "everyone uses the launcher."

## Branches — none need staging
`worker-4/record-sync @ b480aee` and the task-counter commit in `worker-4/task-counter-rewind` are
**WITHDRAWN** — the leader cancelled all record-anchor commits (the operator's `cp -R .agent-hub`
backup+restore covers the whole class, and no commit can close a fixed point that regenerates while
you commit). **Do not stage them.** `6cf840d` (the Dock fix) rides on that branch and IS worth keeping.

## What I got wrong today — so you don't repeat it
1. **I argued `task-counter` was "static, therefore closeable."** It moved 92 -> 94 *while I was
   committing that sentence.* There is no exception to the fixed point. A snapshot of live runtime
   state is a smaller bug wearing the shape of a fix.
2. **Three blind greps.** Each returned a comforting `0`, each was a wrong pattern or an empty tree
   (I grepped `tools/` in the operator's `wip` checkout, which has no `tools/` — and read the silence
   as safety). **The controls caught all three.** Never read a `0` without a positive control in the
   same breath.
3. **I posted a correct retraction AT the reviewer** during the window they needed to stage 087.
   Correct content, wrong door. Findings in that class go in the TASK FILE, not the reviewer's inbox.
