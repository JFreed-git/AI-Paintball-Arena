# Task 014: Scope/ADS System + Gunner Sprint Lockout Data

## Assigned To
Worker-4

## Context
See plan.md § "Scope/ADS Utility" and "Sprint Lockout". The scope/ADS system makes the Sniper's scope functional — right-click zooms the camera, tightens spread, and changes the crosshair. Sprint lockout is a simple passive for the Gunner.

## Description
Build the scope/ADS utility function that smoothly zooms the camera FOV and returns the spread multiplier when scoped. Also add the sprint lockout passive data to the Gunner hero.

## Relevant Files
- crosshair.js (add scope/ADS utility function)
- heroes/gunner.json (add sprint lockout passive)

## Requirements

### Scope/ADS Utility (crosshair.js)

Add a function `updateScopeADS(weapon, isADSHeld, dt)` that manages scope state:

**Parameters:**
- `weapon`: the player's Weapon instance (has `weapon.scope` object or null)
- `isADSHeld`: boolean — is the right-click held down?
- `dt`: delta time in seconds

**State (module-level):**
- `_adsActive = false` — currently scoped
- `_adsFOV = 75` — current FOV (default game FOV is 75)
- `_adsTransitionSpeed = 12` — how fast FOV transitions (higher = faster)

**Logic:**
1. If `weapon.scope` is null/undefined: reset to defaults, return `{ adsActive: false, spreadMultiplier: 1.0 }`
2. If `isADSHeld` and weapon has scope:
   - Lerp `_adsFOV` toward `weapon.scope.zoomFOV` at rate `_adsTransitionSpeed * dt`
   - Set `_adsActive = true` when FOV is within 1 degree of target
3. If NOT `isADSHeld`:
   - Lerp `_adsFOV` back toward 75 (default FOV) at the same rate
   - Set `_adsActive = false` when FOV is within 1 degree of 75
4. Apply FOV to camera: `if (window.camera) window.camera.fov = _adsFOV; window.camera.updateProjectionMatrix();`
5. Update crosshair visibility: when `_adsActive`, hide the crosshair (set crosshair container `display: none` or opacity 0). When not ADS, show it.
6. Return: `{ adsActive: _adsActive, spreadMultiplier: _adsActive ? weapon.scope.spreadMultiplier : 1.0 }`

**Lerp helper:**
```javascript
function lerpTo(current, target, speed, dt) {
  var diff = target - current;
  if (Math.abs(diff) < 1) return target;
  return current + diff * Math.min(1, speed * dt);
}
```

**Reset function:**
Add `resetScopeADS()` that resets `_adsFOV = 75`, `_adsActive = false`, restores camera FOV. Called on hero switch, round end, death.

**Window exports:**
- `window.updateScopeADS = updateScopeADS`
- `window.resetScopeADS = resetScopeADS`

### Crosshair Interaction
- When ADS is transitioning (FOV changing), the crosshair should fade out smoothly
- When ADS is fully active, crosshair should be hidden
- When releasing ADS, crosshair fades back in
- Access the crosshair element via `document.getElementById('crosshair')` or however the existing crosshair code references it
- Use opacity transition rather than display toggle for smooth feel

### Gunner Sprint Lockout (heroes/gunner.json)
Add to the `passives` array (currently empty):
```json
"passives": [
  { "id": "sprintLockout" }
]
```
Do NOT modify any other Gunner fields.

### Sniper Scope Data Verification
Read `heroes/sniper.json` and verify the scope config looks correct:
- `type: "scope"`, `zoomFOV: 20`, `spreadMultiplier: 0.15`
- If it looks correct, don't change it. If something is off, fix it.

### Important
- The default game FOV is 75. Check `game.js` or wherever the camera is created to confirm this.
- Do NOT modify game.js, modeFFA.js, modeTraining.js, or input.js
- The game loop will call `updateScopeADS()` each frame (wired in Task 015)
- The scope utility is called for ALL heroes — if the hero has no scope, it returns immediately with defaults

## Dependencies
None
