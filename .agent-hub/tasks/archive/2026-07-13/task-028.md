# Task 028: Fix MEDIUM — setKeyBinding removes ALL bindings for an action

## Assigned To
Worker-4

## Description
In input.js (~line 350-353), `setKeyBinding()` removes ALL existing bindings for an action before adding the new one. This means:
- Calling `setKeyBinding('KeyZ', 'sprint', {type:'toggle'})` removes BOTH `ShiftLeft` and `ShiftRight` sprint bindings
- Sprint can only be bound to one key at a time after a rebind
- For axes (moveX, moveZ), this is especially problematic since they need both + and - keys

## Fix
Change `setKeyBinding` to only remove the specific keyCode being rebound, not all bindings for that action:

1. Delete the old binding for the specific `keyCode` being rebound (if it had one)
2. Do NOT remove other bindings that happen to share the same action
3. Add the new binding for the keyCode

Also: validate that axis actions always receive a `value` property in `opts`. If `opts.value` is undefined for an axis binding, either warn in console or default to `1`.

## File
- input.js — `setKeyBinding()` function, ~line 350-360

## Severity
MEDIUM

## Dependencies
None
