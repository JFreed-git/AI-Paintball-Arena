# Task 004 Result: Double Jump Passive in Physics

## Status
Complete

## Worker
Worker-4

## Changes Made

### physics.js
- **Line 330:** Added `_airJumpsUsed` reset when player is grounded at the start of jump logic — ensures air jump counter resets every frame the player is on the ground
- **Lines 334–340:** Added air-jump (double jump) check as an `else if` after the ground-jump block:
  - Conditions: airborne AND jump requested AND `_airJumpsUsed < 1` AND `state.abilityManager?.hasPassive('doubleJump')` returns true
  - Sets `verticalVelocity` to the hero's jump velocity (REPLACES, does not stack)
  - Increments `_airJumpsUsed`
- **Line 356:** Added `_airJumpsUsed = 0` reset on landing (when `feetY <= groundH`)

### Design Decisions
- Used `(state._airJumpsUsed || 0)` for safe access — no initialization needed since `undefined || 0` equals `0`
- Air jump **replaces** `vy` rather than adding to it, preventing height stacking (per requirements)
- Optional chaining `state.abilityManager?.hasPassive('doubleJump')` ensures no crash if abilityManager is not yet wired
- Existing ground-jump behavior is completely unchanged — new code is in an `else if` branch

## Testing
- Verified no syntax errors by reviewing the full modified section
- Confirmed the air-jump check only fires when airborne (the `else if` after ground-jump ensures mutual exclusivity)
- Confirmed `_airJumpsUsed` is reset in two places: (1) every frame while grounded, (2) at the moment of landing — covers all paths where grounded becomes true
- Without a hero that has the `doubleJump` passive wired, the feature is inert — `hasPassive()` returns false, so no behavioral change for existing heroes

## Notes
- The `abilityManager` property on the player/state object will be wired in a later task (as noted in task description)
- Commit: `836344c` on branch `testing-new-ai-hub`
