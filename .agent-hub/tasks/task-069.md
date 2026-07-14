# Task 069: FOV bounds — the control cannot be allowed to disagree with the engine

## Assigned To
worker-4 (stacked follow-up, AFTER 058 clears review)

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
