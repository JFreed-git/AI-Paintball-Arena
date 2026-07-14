# Task 089: Add a `facing` value to the map format, and let the operator turn it in the map editor

## Assigned To
worker-7 (owns `mapSchema.js`; you did the spawn authoring and know the layouts)

## The operator's words
> "Just add a value for where the spawn is facing and let me turn it in the map editor."

That is the whole spec. A spawn gets a direction, and it is editable in the editor UI —
not a config file, not a JSON hand-edit. **They want to point it with the mouse.**

## This lands FIRST. Task 087 (the rail + authoring the 20 spawns) is blocked on it.

## Requirements
1. **The field.** Add spawn facing to the map format (`mapFormat.js` / `mapSchema.js`).
   - **Absent must mean 0**, which is exactly today's behaviour. That keeps every existing map
     valid and un-migrated, and it is what makes the audit in 087 correct on *both* sides of the
     change. Do not make it required.
2. **The editor.** `mapEditor.js` — the operator must be able to select a spawn and **turn** it,
   and see which way it points. A visible indicator (an arrow//cone on the spawn marker) is the
   point of the task, not a nicety: they are going to eyeball 20+ spawns and rotate each one.
3. **Persistence.** It round-trips: set it in the editor, save, reload, still there.
4. State what you did NOT cover.

## Do not
- Do not patch `mapSchema.js`'s existing checks to "catch" wall-facing spawns. The validator is
  correct; it simply had no field to check. **You are adding the field it was missing.**
- Do not author the 20 spawns here. That is 087, and it needs the rail (below) to exist first.

## Dependencies
None. **Blocks 087.**
