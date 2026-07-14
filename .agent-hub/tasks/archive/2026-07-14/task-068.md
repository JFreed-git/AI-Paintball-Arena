# Task 068: Split the moveWithCollisions y-contract — while it still has ZERO callers

## Assigned To
worker-3

## Standing rules (read .agent-hub/pinned.md)
- **Branch base:** the integration tip. **NO MERGES** to `testing-new-ai-hub`/`main`.
- **URGENT — this expires the moment worker-2 starts wiring call sites in task 067.**

Branch: `worker-3/task-068`

## Context — the cheapest moment this will ever be fixable
`moveWithCollisions` ends with `state.position.y = state.feetY + EYE_HEIGHT`. **That encodes the PLAYER
y-invariant.** A deployable (Drone Pilot's Command Center, the drone) does not have it — worker-2 found
that wiring grapple to it naively would **levitate the Command Center to eye height and slam the drone
out of the air.**

**Right now the helper has ZERO callers, so the blast radius of fixing its contract is your three test
files.** Once task 067 lands four call sites in `abilities.js`, this becomes a coordinated change across
two workers' branches. worker-3's own framing, and it is correct:

> "We have spent all day paying for fixes that arrived one step too late. This one is one step early,
> for free, and it expires when worker-2 starts."

## Requirements
1. Split the contract explicitly. A **player** mover that applies the y-sync (name it so the invariant is
   in the NAME — `movePlayerWithCollisions`), and a base mover that does collision resolution WITHOUT
   assuming the entity is a player.
2. **Put the invariant in the name, not in a comment.** The entire batch's lesson is that a plausible
   thing with no owner recruits the next person. A helper called `moveWithCollisions` that secretly
   means "…and also snaps you to eye height" is exactly that trap.
3. Update your three physics suites accordingly. They are your only callers today — that is the point.
4. Coordinate with worker-2 in `worker2-worker3-dash-seam`: they must call the PLAYER variant for dash.
   **Land this first; 067 calls into it.**

## Dependencies
Blocks task 067's call sites. Land fast.
