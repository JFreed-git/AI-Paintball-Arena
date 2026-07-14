# Task 063: Hero-load race — a Drone Pilot booted before the JSON lands has NO abilities

## Assigned To
worker-2 (after task 051)

## Standing rules (read .agent-hub/pinned.md)
- **Branch base:** stack on `worker-2/task-051` (same file regions). **NO MERGES** to `testing-new-ai-hub`/`main`.
- Use `ce-work`. Test what you change. Report `done` in `#main`.

Branch: `worker-2/task-063`

## Context
**You found this while verifying task 050** — your CC harness couldn't even start until you waited
for `loadHeroesFromServer()`. That is not a test artefact, it is a real race in the product:

Booting a Drone Pilot before the hero JSON arrives registers **ZERO abilities**, because
`heroes.js`'s built-in `HEROES` fallback **omits dronePilot entirely** (your own 039 M8). Anything
that races that fetch gets a hero with no abilities — silently. No error, no ability, no clue.

This is the same disease as the rest of the batch: a silent failure where a loud one belongs.

## Requirements
1. Fix the race, don't paper over it. Either the fallback is COMPLETE (every hero present) or there
   IS no fallback and callers must await the load. Pick one and make it impossible to get wrong —
   a partial fallback that silently drops a hero is the worst of both.
2. If a hero is requested that isn't loaded yet, **fail loudly** rather than handing back a hero
   with no abilities.
3. Verify: boot a Drone Pilot in a path that races the fetch and prove it either works or errors —
   never silently ability-less.

## Related residual (NOT this task, note it in your writeup)
039 M1 — **no entity in the codebase carries a `team`**; team lives only on the mode's player entry.
So the CC's team filter is inert and a teammate's CC is damageable in TDM. You wired 050 so it
becomes correct for free the moment an entity carries `_team` — good. Whoever does team plumbing
later picks it up; don't invent dead config now.
