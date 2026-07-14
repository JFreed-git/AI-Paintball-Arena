# Task 001: Ability Input Capture

## Assigned To
Worker-1

## Context
See plan.md § "Input API Extension" for the API contract and how this fits into the ability framework.

## Description
Add ability keybind capture to the input system. Players need to press Q, E, F, C to activate abilities. These must be captured and exposed via `getInputState()` just like existing inputs (fire, sprint, reload, etc.).

## Relevant Files
- input.js

## Requirements
- Add `ability1`, `ability2`, `ability3`, `ability4` boolean fields to `INPUT_STATE` (default `false`)
- Map keyboard keys: Q → ability1, E → ability2, F → ability3, C → ability4
- Add `keydown` handlers that set these fields to `true` when the key is pressed
- Add `keyup` handlers that set these fields back to `false` when released
- Include all four ability fields in the object returned by `getInputState()`
- These should use the same pattern as existing inputs (e.g., `sprint`, `jump`, `meleePressed`)
- Do NOT modify any existing keybinds — ability keys are additive
- Note: C key is currently used for spectator cam in devConsole.js. That's fine — devConsole is a dev tool that won't conflict in normal gameplay. Do NOT change devConsole.

## Dependencies
None
