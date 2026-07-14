# Task 052: Physics — kill the teleport, and stop players escaping the map

## Assigned To
worker-3

## Standing rules (read .agent-hub/pinned.md)
- **Branch base: `wip/uncommitted-2026-07-13`** — NOT `testing-new-ai-hub`. FFA is broken at HEAD without it.
- **NO MERGES** to `testing-new-ai-hub` or `main`. The reviewer stages passing branches onto `integration/fix-batch-1`.
- Code organisation is YOUR call now (operator). Put code where it belongs; justify it in your writeup.
- Use `ce-work` to implement. Test what you change. Report `done` in `#main` naming your branch.

Branch: `worker-3/task-052`

## Context
Your own task-040. This fixes **the operator's #1 reported bug**. Do the surgical fixes here;
the resolver REWRITE is task 053 and stays separate — the operator gets a working game first.

## Requirements
1. **THE TELEPORT (operator's #1 issue).** The surface-snap bias in `resolveCollisions3D`
   fires while airborne AND rising — it checks neither grounded nor velocity, and its
   `continue` skips the correct lateral wall push-out entirely. Gate it on "not rising".
   Your own analysis says ~6 lines and is provably safe: grounded players have vv===0 so
   walking step-up survives; falling players have vv<0 so cf5e956's stutter fix survives;
   only the rising case is excluded.
2. **The SAME BUG is copy-pasted into the OBB collider path** (physics.js:271, in the WIP).
   Fix BOTH, or Drone Pilot CC walls reintroduce it. Better: make it one code path, so the
   defect cannot clone itself a third time as the code grows.
3. **P0 escape — sprint-jump off a 2m block CLEARS the 3.5m perimeter wall.** Any hero, no
   ability. Players can leave the map.
4. **P0 — Slicer's dash TUNNELS through walls** at low framerate / MAX_DT, because dash writes
   position AFTER physics runs. Fix the ordering, don't paper over it with a bigger radius.
5. Verify: walk into a crate and jump — smooth step, no pop. Sprint-jump at the perimeter —
   contained. Dash into a wall at 30fps — no tunnelling.
