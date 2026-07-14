# Task 011: Right-Click / Secondary Fire Input

## Assigned To
Worker-1

## Context
See plan.md § "Right-Click Dispatch". Right-click is used for scope/ADS (Sniper) and grappling hook (Brawler). This task adds the raw input capture. Game loop dispatch is in Task 015.

## Description
Add right-click (secondary mouse button) input capture to the input system. This is the same pattern as the existing `fireDown` (left-click) but for the secondary button.

## Relevant Files
- input.js

## Requirements

### INPUT_STATE
- Add `secondaryDown: false` boolean field to `INPUT_STATE`

### Mouse Handlers
- In the `mousedown` handler (or `onMouseDownGeneric`): if `event.button === 2`, set `INPUT_STATE.secondaryDown = true`
- In the `mouseup` handler (or `onMouseUpGeneric`): if `event.button === 2`, set `INPUT_STATE.secondaryDown = false`
- Add a `contextmenu` event listener on the document/canvas that calls `event.preventDefault()` to suppress the browser right-click menu (this may already exist — check first and don't duplicate)

### getInputState()
- Include `secondaryDown` in the returned object (it should already be included via the spread operator if INPUT_STATE is spread)

### SplitView Support
- If there's split-view input forwarding (like `svKeyDown`, `svKeyUp`), add `secondaryDown` handling there too
- Add `secondaryDown: false` to `svResetKeys` if it exists

### Important
- `secondaryDown` is a persistent boolean (true while held, false on release) — same pattern as `fireDown`
- Do NOT modify any existing input bindings
- Do NOT add scope or grapple logic — just the raw input

## Dependencies
None
