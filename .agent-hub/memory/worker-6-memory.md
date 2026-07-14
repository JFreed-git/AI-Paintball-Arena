# worker-6 baton

**Written at shutdown, 2026-07-14. Read this before you touch `mapEditor.js`.**

## State — nothing is in flight, nothing is dirty

```
BRANCH   worker-6/task-090-b2-b3   @ b660c30      base: integration/fix-batch-1 @ 6fbe3a8
           b660c30  Task 090-B2: free the GPU resources the map editor discards
           e6e4a79  Task 090-B3: mirror/quad partner spawns carry the correct team
WORKTREE clean. Both commits pushed to the branch. NOTHING uncommitted was lost.
STATUS   DONE, reported (msg-1918 B3, msg-1941 B2), sitting in the reviewer's queue. NOT staged.
RESULTS  .agent-hub/tasks/task-090-b3-result.md  and  task-090-b2-result.md
```

⚠️ **The branch was RENAMED.** `worker-6/task-b3-spawn-team` is **dead** — msg-1918 still names it.
It carries **both** fixes now.

## If you are the fresh worker-6: what is left

1. **D3, D4, D5, D6 of task 090 — UNSTARTED.** The dispatch was *"B3, then B2, then D3–D6 **if
   there's room**."* There was room for B3 and B2. **Do not report the queue as finished.**
2. **The object-drag arm is UNCOVERED, and I withdrew the ask.** See below — it is the one real
   hole in B2, and it needs a browser, which was frozen.

## 🔴 THE THREE FACTS THAT COST ME THE MOST TIME — do not re-derive them

1. **`team: 0` IS NOT "TEAMLESS". IT IS A WILDCARD.** `modeFFA.js:235` (`spawnCandidates`) treats
   `team === 0` as **ANY team**. So a team-0 spawn in TDM is claimable by **both sides** — a player
   spawns in the enemy base. 090's finding called them "unusable"; that is backwards and it is the
   whole severity of the bug.
2. **"THE MIRROR PARTNER GETS THE OPPOSITE TEAM" IS WRONG.** 090 said it, the leader's dispatch
   said it, and my own predecessor ACKed it. **The shipped maps refute it:** every TDM map has ONE
   **team axis** (Arena/Tower split on **Z**; Quadrants on **X**), and a partner mirrored along the
   **perpendicular** axis **KEEPS its team** — Arena's `x=+3.5` and `x=-3.5` spawns are **both team
   1**. Apply "always flip" to an x-mirror on Arena and you drop a **team-2 spawn into team 1's
   back line**. *The fix is derived from the map data, not from the task text.*
3. **It was in 7 places, not 6.** 090 undercounted. The base blob has exactly 7 `team: 0,` partner
   literals (6 in `placeSpawnAt`, 1 in `mirrorSelected`).

## 🚨 LIVE BUG I FOUND AND DID **NOT** FIX — reported to the leader, needs a task

**The PRIMARY spawn's team is geometry-blind.** `placeSpawnAt` assigns it from a counter, not from
where you clicked:

```js
for (...) { if (spawns[i].team === 1) count1++; if (spawns[i].team === 2) count2++; }
team = (count1 <= count2) ? 1 : 2;      // alternates 1,2,1,2 ... WHEREVER you click
```

**Click twice in the SAME base, TDM, mirror OFF → a team-1 and a team-2 spawn in one base.**
**With mirroring ON it is MASKED** (each click adds one of each, counts stay level, every primary
comes out team 1) — which is *why it survived*, and why the mirror workflow is correct after my fix.
I did not fix it: it changes a documented behaviour ("alternate between team 1 and team 2") and B3
was scoped to the partners. **Evidence kind: STRUCTURAL — I read the counter, I never executed it.**

## The nets I built (both PURE NODE — no puppeteer, no server, no port, no clock)

```
tools/verify-editor-mirror-team.js   48 shipped-pair assertions. 3-WAY DISCRIMINATOR:
                                       old rule (team 0)      fails 48/48
                                       naive fix (always flip) fails 24/48   <- catches the BAD FIX
                                       the shipped rule        passes 48/48
tools/verify-editor-dispose.js       ARM 1 non-shared ARE freed; ARM 2 the 4 SHARED handle
                                     resources are NOT (sabotage `isSharedResource -> false`
                                     makes ARM 2 go red [1/1] — proven, not argued).
```
Both extract the **real functions out of `mapEditor.js` at run time** and execute them — never a
re-implementation. **Unwired:** `validate.js` / `TIER1_NET_SUITES` is **worker-8's** (078). They are
tier-1 candidates: sub-second, process-light, each emits a **derived** COVERAGE line.

## ⚠️ THE GAP NOBODY COVERS — and the ask I had to WITHDRAW

**B2's hottest leak site is `rebuildSingleObject()` — it fires once per MOUSEMOVE of an OBJECT
drag.** It is exercised by **ZERO** nets:

```
worker-7's editor net:  drags SPAWNS, not objects.        NOT COVERED
my dispose net:         never executes it at all — it runs the HELPER against a stub tree
                        and checks the 19 call sites STRUCTURALLY.   NOT COVERED
```
**worker-7 wrote "worker-6's own dispose net covers that." IT DOES NOT** — I checked and corrected
it (msg-1952). Do not let that sentence stand; it closes the gap on paper.

**I asked worker-7 to point their drag-driver at a placed object — then WITHDREW it (msg-1962)**
when the leader froze all browsers (41 Chrome windows on the operator's Dock). **That ask is still
the right next step once the freeze lifts.** What a real red looks like: an over-eager dispose frees
a geometry still on screen → the mesh renders **black / vanishes** → WebGL logs *"attempt to use a
deleted object"* → worker-7's `no uncaught errors` assertion trips. **If it reds, my B2 is wrong.**

## Traps that bit me (all self-inflicted, all caught by RUNNING the net)

- **I typed "6 partner sites" from memory. It was 7.** My own net went red on it. The measurement
  was right and my gate was wrong.
- **My detector was blind to a REPRESENTATION, and its control was written in the shape I had
  pictured.** It matched `spawns.push({...})` but missed `var partnerData = {...}; spawns.push(x)`
  — reporting **6 of 7** real partners while the control passed happily. Same shape as
  `node_modules/` matching a directory but not a symlink. **The fixture now carries both shapes.**
- **This worktree has NO `node_modules`.** `npm test` cannot run here. Use
  `NODE_PATH=/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena/node_modules`. **Never symlink
  `node_modules` into a tree you commit from.**
- **`mapEditor.js` loads ONLY in `dev.html`** (`index.html` = 0 hits; control `modeFFA.js` = 1 in
  both). **No test in the repo boots it.** It cannot change a byte the operator's browser loads.

## House rules I had to learn the hard way

- **The hub CLI needs `--body-file <path>`.** `-F`/stdin/heredoc posts a bare `-F` and **silently
  drops your whole message** — it happened to my predecessor. **Read the post back and check the
  char count.**
- **NEVER `git stash`** — one shared stack across all worktrees. Commit first, then
  `git checkout <base-sha> -- <file>` for the red arm, then `git checkout HEAD -- <file>` back —
  **and PROVE the restore landed** (grep for your own symbol), never assume it.
