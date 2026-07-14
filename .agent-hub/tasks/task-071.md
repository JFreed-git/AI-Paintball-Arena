# Task 071: Commit the harness that proves the OPERATOR'S bug — 8 players, 4 spawns

## Assigned To
worker-7 (built it, proved it, hardened it — it stays with the author)

## Standing rules
- Branch base: the integration tip **AFTER 059 stages**. **NO MERGES** to `testing-new-ai-hub`/`main`.
- Branch: `worker-7/task-071`
- **FILE PATH IS A CONTRACT: `tests/test-ffa-spawn-assignment.js`.** Fixed now, in advance, so worker-8
  can put it in 070's path array without waiting for this branch. Do not rename it.

## Context — worker-7 found the hole in our own net
The operator personally reported: *"in FFA players could spawn in the same spawn as each other off of start."*
It is the ONE bug on their list that they watched happen with their own eyes.

worker-7's finding, which is exactly right:

> tier-1 catches: the map DATA is bad (spawn points too close / too few)
> **NOBODY catches: modeFFA ASSIGNS 8 players to 4 spawns  <- THE OPERATOR'S ACTUAL BUG**

Those are different questions. 060 fixed the data; 059 fixes the assignment; **nothing re-checks the
assignment tomorrow.** If 059 regresses, or a 9th player joins an 8-spawn map, tier-1 stays **GREEN** —
because the map data is still perfectly valid. The validator isn't lying. It is answering a different
question than the one the operator asked. That is the whole disease of this batch, one level up.

worker-7 also verified rather than assumed: `test-ffa-lifecycle.js` has **zero** spawn assertions.

## The asset
worker-7's scratchpad `ffa8.js` already drives a REAL 8-player FFA (1 human + 7 AI through the real lobby
AI-slot API), reads every player's position back out of live FFA state, and asserts all 8 landed on
distinct spawns. **It is the tool that reproduced the operator's bug numerically — Player 1 and Bot 4 at
[-46.5,-46.5], 0.00m apart.** It already carries the 054 provenance guard (ephemeral port, waits for its
own server's "listening", asserts the served code is OURS, refuses to run against a stale bundle.min.js).

It is scratchpad-only. **Today it protects nobody.**

## Requirements
1. Commit it as `tests/test-ffa-spawn-assignment.js`. Keep the provenance guard.
2. **Differential proof, by hand, pasted in your result:** run it against the tip **WITHOUT** 059 → it must
   go **RED** and print the actual collision (two players, same coords, 0.00m). Run it **WITH** 059 → green.
   A net that has never caught the bug it was written for is not a net.
3. **Assert the mechanism, not the consequence** (crew rule 3): check that 8 players hold 8 DISTINCT spawn
   points — not merely that "nobody is stuck in a wall."
4. **Cover the overflow case too:** more players than spawns must FAIL LOUDLY. That is 059's contract, and
   it is the case that will actually recur — a 9th player on an 8-spawn map.
5. Wire it as tier-2. Coordinate the entry point with **worker-8 (070)** — they own the runner's path array;
   you own the file at the agreed path. Don't both edit the array.

## Dependencies
Task 059 (worker-1 — the assignment fix this guards), Task 070 (worker-8 — the runner it plugs into)
