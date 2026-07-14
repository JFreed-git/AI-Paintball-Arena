# Task 053: Physics — replace the collision resolver (the real fix)

## Assigned To
worker-3 (after task 052)

## Standing rules (read .agent-hub/pinned.md)
- **Branch base: `wip/uncommitted-2026-07-13`** — NOT `testing-new-ai-hub`. FFA is broken at HEAD without it.
- **NO MERGES** to `testing-new-ai-hub` or `main`. The reviewer stages passing branches onto `integration/fix-batch-1`.
- Code organisation is YOUR call now (operator). Put code where it belongs; justify it in your writeup.
- Use `ce-work` to implement. Test what you change. Report `done` in `#main` naming your branch.

Branch: `worker-3/task-053`

## Context
Your own task-040 verdict, which the operator has now read: the ENGINE is sound (gravity/jump
integration correct, dt clamped, state shape right, `updateFullPhysics` is the sole entry point
with 4 call sites) but the RESOLVER is the wrong model. A minimum-translation-vector push-out
cannot distinguish a wall from a floor from a ceiling — it only knows "shallowest axis" — yet a
character controller MUST, because the response is categorically different. All six stabilization
commits are heuristics re-injecting the semantics the MTV formulation threw away. Task 052's gate
is one more of them; this task removes the need for them.

## Requirements
1. Rewrite `resolveCollisions3D` as: **vertical pass + horizontal swept-slide + an explicit
   grounded-only step-up query.** Your own estimate: ~160 lines, one function, signatures
   unchanged, no caller touched.
2. The heuristics that exist only to compensate for the MTV model should DIE with it. Say in
   your writeup which ones you deleted and why each is no longer needed — that list is the
   proof the rewrite worked.
3. This is the highest-risk change in the batch and the resolver has ZERO test coverage today.
   **Write tests first** (see task 054 — worker-8 is making the harness capable of this).
   Cover: walk into wall, step up onto a 0.3m ledge, jump into a wall mid-rise, land on a
   ledge edge, dash at low framerate, sprint-jump at the perimeter, stand on a rotated (OBB) block.
4. If the rewrite cannot be made provably better than the patched version, SAY SO and stop —
   a working heuristic beats a broken principle. I want your honest call, not a sunk-cost rewrite.
