# Task 014 Result: Scope/ADS System + Gunner Sprint Lockout Data

## Status
Complete

## Worker
Worker-4

## Changes Made

### crosshair.js
- **Added scope/ADS module-level state**: `_adsActive`, `_adsFOV` (default 75), `_adsTransitionSpeed` (12), `_defaultFOV` (75)
- **Added `lerpTo(current, target, speed, dt)` helper**: smooth interpolation for FOV transitions
- **Added `updateScopeADS(weapon, isADSHeld, dt)` function**:
  - Returns `{ adsActive, spreadMultiplier }` immediately with defaults if weapon has no scope
  - Lerps FOV toward `zoomFOV` when ADS held, back to 75 when released
  - Sets `_adsActive = true` when FOV within 1 degree of target zoom
  - Applies FOV to camera + updates projection matrix each frame
  - Smoothly fades crosshair opacity based on zoom progress (not abrupt toggle)
  - Returns `spreadMultiplier` from scope config when fully scoped, 1.0 otherwise
- **Added `resetScopeADS()` function**: resets FOV to 75, clears ADS state, restores crosshair opacity. For hero switch/round end/death.
- **Exported**: `window.updateScopeADS`, `window.resetScopeADS`

### heroes/gunner.json
- Added `{ "id": "sprintLockout" }` to `passives` array (was empty)
- No other fields modified

### Sniper Scope Verification
- sniper.json scope config verified correct: `type: "scope"`, `zoomFOV: 20`, `spreadMultiplier: 0.15`

## Testing
- Verified no syntax errors by reviewing full crosshair.js
- Confirmed `updateScopeADS` returns correctly for no-scope weapons (early return with defaults)
- Confirmed FOV lerp formula converges correctly
- Confirmed crosshair opacity fade is smooth: `1 - |currentFOV - defaultFOV| / |zoomFOV - defaultFOV|`
- Confirmed `resetScopeADS` fully restores camera and crosshair state

## Notes
- Game loop integration (calling `updateScopeADS` each frame) is wired in Task 015
- Default FOV confirmed as 75 in game.js line 173
- Commit: `720ce59` merged to `testing-new-ai-hub`
