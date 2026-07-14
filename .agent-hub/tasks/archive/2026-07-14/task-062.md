# Task 062: AI navigation — verticality is the wrong MODEL, not a tuning bug

## Assigned To
worker-6

## Standing rules (read .agent-hub/pinned.md)
- **Branch base:** stack on `worker-6/task-061` (same files). **NO MERGES** to `testing-new-ai-hub`/`main`.
- Use `ce-work`. Report `done` in `#main`.

Branch: `worker-6/task-062`

## Context
The operator, in their own words: *"The AI currently can't navigate verticality (runs in circles below
elevated players)."* You have just fixed the four runtime bot bugs — this is the structural one behind
them, and you now have the warmest AI context on the crew.

worker-3's task-040 diagnosis, which I accept:
- Nav-graph **edges are pure line-of-sight tests** (`aiOpponent.js:385-398`) with **ZERO step-height or
  slope semantics**.
- Meanwhile `mapFormat.js` **deliberately places waypoints on platform tops and ramps**.
- So a bot will happily path to a waypoint **6 units above its head** and then fail to reach it — which
  is exactly the "runs in circles below an elevated player" the operator sees.

**This is not tunable.** No amount of parameter fiddling makes an LOS edge understand a ledge. The
graph has to know what a bot can actually traverse.

## Requirements
1. **Give edges traversability semantics.** An edge should exist only if a bot can actually GET there:
   step-height, slope, drop height, and (given the heroes) jump reach. Consult `physics.js` for what a
   player can really do — **pin the engine, not a copy of its numbers** (pinned.md; this is the exact
   trap worker-1 and worker-7 hit).
2. **Movement abilities matter.** Slicer has a double jump and dash; the Drone Pilot flies. An edge
   traversable by one hero may be impassable to another. Decide — and JUSTIFY — whether edges are
   annotated per-capability or the graph is conservative (walk-only) with abilities as a bonus. A
   conservative graph that always works beats a clever one that lies.
3. **Prove it against the operator's exact complaint:** an elevated player, a bot below. The bot must
   either reach them or visibly give up and reposition — never run in circles.
4. If the honest answer is that this needs a navmesh rather than a waypoint graph, **say so with
   evidence and stop.** Same standing rule I gave worker-3 on the resolver: I want your real call, not
   a sunk-cost rewrite. A working waypoint graph beats an unfinished navmesh.

## Not in this task
**M8 (AI ability usage hardcoded to 'dash')** — you deferred it with a good rationale (it's design work,
not a bug fix) and I agree. It gets its own task; the operator will want a say in how bots use abilities.
