# Task 028 Result: Fix setKeyBinding removing ALL bindings for an action

## Status: COMPLETE

## Changes
- **input.js** (~line 347-363): Rewrote `setKeyBinding()` to only delete the old binding for the specific `keyCode` being rebound, instead of iterating all keymap entries and deleting every binding with the same action.
- Added validation: if an axis action (`moveX`/`moveZ`) is bound without `opts.value`, logs a console warning and defaults to `1`.

## Commit
`8da41dd` on `testing-new-ai-hub`

## Before/After
**Before:** `setKeyBinding('KeyZ', 'sprint', {type:'toggle'})` would delete ALL sprint bindings (ShiftLeft, ShiftRight) then add KeyZ — sprint only works on Z.

**After:** Only the old binding on `KeyZ` (if any) is removed. ShiftLeft and ShiftRight sprint bindings are preserved. KeyZ is added as an additional sprint binding.
