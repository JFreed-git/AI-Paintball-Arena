# Task 015: Game Loop Integration — All 4 Hero Behaviors

## Assigned To
(Batch 2 — assigned after Tasks 011-014 complete)

## Context
See plan.md § "Right-Click Dispatch". This task wires the 4 hero behaviors (scope, burst, grapple, sprint lockout) into the game loops. All the pieces are built — this task connects them.

## Description
Integrate right-click dispatch, scope/ADS, burst fire, and sprint lockout into modeFFA.js and modeTraining.js game loops.

## Relevant Files
- modeFFA.js (FFA host tick + client tick)
- modeTraining.js (training mode tick)

## Requirements

### 1. Right-Click Dispatch Logic
In both game modes, AFTER the existing ability activation loop (which handles Q/E/F/C and also `secondaryDown` for heroes that have an ability keyed to it), add scope/ADS handling:

```javascript
// After ability activation loop...
// Scope/ADS: if hero has weapon.scope and no ability consumed secondaryDown
var scopeResult = { adsActive: false, spreadMultiplier: 1.0 };
var hasSecondaryAbility = false;
if (player.abilityManager) {
  var hudState = player.abilityManager.getHUDState();
  for (var i = 0; i < hudState.length; i++) {
    if (hudState[i].key === 'secondaryDown') { hasSecondaryAbility = true; break; }
  }
}
if (!hasSecondaryAbility && window.updateScopeADS && player.weapon) {
  scopeResult = window.updateScopeADS(player.weapon, !!input.secondaryDown, dt);
} else if (window.updateScopeADS) {
  // Reset scope if hero has secondary ability (not scope)
  window.updateScopeADS(player.weapon, false, dt);
}
```

### 2. Scope Spread Multiplier
When calling `sharedFireWeapon()`, if `scopeResult.adsActive`, pass the spread override:
```javascript
var effectiveSpread = player.weapon.spreadRad;
if (input.sprint) effectiveSpread = player.weapon.sprintSpreadRad;
if (scopeResult.adsActive) effectiveSpread *= scopeResult.spreadMultiplier;
```
Pass this as `spreadOverride` in the opts to `sharedFireWeapon()`, or modify how spread is determined.

Check how `sharedFireWeapon()` currently handles spread — it may already accept a `spreadOverride` in opts. If so, use it. If not, pass `sprinting` as false when ADS is active (since ADS and sprinting are mutually exclusive in practice).

### 3. Sprint Lockout
Before the firing check (where `input.fireDown` is checked), add:
```javascript
if (input.sprint && player.abilityManager && player.abilityManager.hasPassive('sprintLockout')) {
  // Can't fire while sprinting — skip shooting entirely
  // (still allow other actions like ability usage)
}
```
This should prevent BOTH regular fire and melee while sprinting for heroes with this passive.

### 4. Burst Fire Integration
In the firing path, where `sharedFireWeapon()` is currently called for the local player:
```javascript
if (player.weapon.burst) {
  // Use burst fire instead of single shot
  if (window.sharedStartBurst) {
    window.sharedStartBurst(player.weapon, origin, dirFn, opts);
  }
} else {
  // Existing single-shot sharedFireWeapon() call
  sharedFireWeapon(player.weapon, origin, dir, opts);
}
```

For burst, `origin` and `dirFn` should be **functions** that return the current values (since the player may aim between burst shots). Wrap them:
```javascript
var originFn = function() { return getFireOrigin(); };  // however origin is currently computed
var dirFn = function() { return getFireDirection(); };   // however direction is currently computed
```

Add `sharedUpdateBursts(performance.now())` call each frame in the tick, right after `updateProjectiles()`.

Add `sharedClearBursts()` call on round reset, hero switch, and death (wherever projectiles/state is reset).

### 5. AI Burst Fire
For AI opponents that fire (in the AI shooting section of the host tick):
- If the AI's weapon has `burst` config, use `sharedStartBurst` instead of `sharedFireWeapon`
- AI origin/direction can be static (AI doesn't move aim during burst) — just wrap in functions

### 6. Scope Reset on Events
Call `window.resetScopeADS()` (if it exists) when:
- Player dies
- Hero is switched
- Round ends
- Player enters a menu

### 7. Training Mode
Apply the same changes to modeTraining.js:
- Right-click dispatch (scope vs ability)
- Sprint lockout check
- Burst fire integration
- Burst update each frame

### Important
- Test all 4 features don't interfere with each other:
  - Sniper: right-click = scope, normal fire, no sprint lockout
  - Marksman: right-click = scope (they have scope data too), burst fire on trigger
  - Brawler: right-click = grapple (ability), normal fire, no burst
  - Gunner: no scope, no burst, no grapple, but can't fire while sprinting
  - Slicer: no scope, no burst, no grapple, no sprint lockout, has dash on Q
- Do NOT modify projectiles.js, abilities.js, input.js, crosshair.js, or any hero JSON

## Dependencies
Task 011 (input), Task 012 (burst), Task 013 (grapple), Task 014 (scope + sprint lockout data)
