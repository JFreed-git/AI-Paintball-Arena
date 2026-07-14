# Task 069: FOV bounds — the control cannot be allowed to disagree with the engine

## Assigned To
**worker-5** (reassigned 2026-07-14 — they own `menuNavigation.js`, 058's `setDefaultFOV` plumbing and 057's settings overlay all live in it)

## Standing rules (read .agent-hub/pinned.md)
- **Branch base:** stack on `worker-4/task-058` once it has STAGED. Do NOT churn 058's SHA while it is
  under review. **NO MERGES** to `testing-new-ai-hub`/`main`.

Branch: `worker-4/task-069`

## Context — the bait, one more time, in a new file
worker-4's own sweep, after the `|| <literal>` directive:
- **`crosshair.js:240` has a bare `: 75` fallback that is NOT `FOV_FALLBACK`** — in the same file that
  declares `FOV_FALLBACK = 75` about 140 lines later. **They agree today by luck of diligence** — which
  worker-3 established does not survive contact with an edit.
- The FOV slider's min/max in `index.html` are hardcoded too, so the CONTROL can silently disagree with
  the ENGINE.

## Requirements
1. `crosshair.js` OWNS the FOV contract: export `FOV_MIN` / `FOV_MAX` / `FOV_FALLBACK`.
2. `menuNavigation.js` reads them. The slider's min/max are **set from them at wire-up time**, so
   **the control cannot disagree with the engine BY CONSTRUCTION** — not by anyone remembering to
   keep two numbers in sync.
3. Kill the bare `: 75`.
4. **The export is not the fix.** Per the pinned rule (task 052's lesson): this crosses into worker-5's
   file, so **it is not done when the export lands — it is done when `menuNavigation` CALLS it.** Grep
   for the caller and show it. Coordinate with worker-5.

## Dependencies
Task 058 must STAGE first.


## 🟢 GO (2026-07-14). CONFIRMED LIVE BUG — verified on the tip, by content, not inferred.
```
crosshair.js:381      var FOV_MIN = 50, FOV_MAX = 110      <- a LOCAL var. NEVER EXPORTED.
menuNavigation.js:81  fov = Math.min(110, Math.max(50, parsed))   <- HARDCODED. A SECOND SOURCE OF TRUTH.
```
The clamp exists and the menu does not call it — it re-implements it from copied numbers. Change the
engine's bounds and the control silently disagrees. **That is this task's own title, live on the tip.**

**The fix worker-5 already scoped:** export the bounds from `crosshair.js`, have `menuNavigation.js`
consume them. One owner for the numbers.

**Why worker-5 and not worker-2:** the fix lands mostly in `menuNavigation.js`, which also carries 058's
`setDefaultFOV` plumbing and 057's settings-overlay code. Splitting it across two agents would put two
branches into one file for no gain. This task's own done-test still stands: **it is not done when the
export lands — it is done when `menuNavigation` CALLS it.** Grep for the caller.
