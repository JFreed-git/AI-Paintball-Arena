# Task 076: The Training Range ships with nothing to shoot at

## Assigned To
worker-3

## Context
Found by worker-3 while retracting the 074 P0 — and found by *running the product*,
not by grepping it. That is the whole lesson of this batch, so you get the task.

The operator play-tests in the morning. The Training Range is the first thing anyone
opens.

## Description
`maps/training-range.json:88` is literally:

```json
"trainingTargets": [],
```

The shipped shooting range **has no targets in it.** Meanwhile `arenaTraining.js` still
carries a full hardcoded target layout — which only appears when the map **fails to
load**. So the fallback path is the only one that has ever worked, and the happy path
ships an empty room.

This is almost certainly what the operator sees on screen right now.

## Requirements
- Populate `trainingTargets` in `maps/training-range.json` so the JSON path produces a
  playable range. **Source the layout from `arenaTraining.js`'s existing fallback** —
  that is the layout that has actually been played; do not invent a new one.
- **Do not delete the fallback in this task.** It is the only thing that has been
  keeping the range playable. Removing it is a separate decision.
- Targets must be inside the arena and not clipped into geometry. **Verify by loading
  the range in a browser and reading what the GAME built** — not by reading the JSON
  back. A grep proves the code *can* build it.
- **State in your result what you did NOT cover.**

## Dependencies
None. Content/mode only — no physics, no branch collision with 070/071/075.
