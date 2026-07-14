# Task 025 Result: Fix CRITICAL — AbilityManager reset/clearAbilities must call onEnd

## Status
Completed

## Worker
Worker-1

## Changes Made

### abilities.js

**Added `_cleanupActiveEffects()` method** (new, ~line 79):
- Iterates all entries in `_activeEffects`
- For each, looks up the effect in `_effectRegistry` and calls `onEnd(player, params)` if it exists
- Then clears `_activeEffects = {}`

**Updated `clearAbilities()`** (~line 93):
- Replaced `this._activeEffects = {};` with `this._cleanupActiveEffects();`
- Still clears passives, abilities, and cooldowns after cleanup

**Updated `reset()`** (~line 236):
- Replaced `this._activeEffects = {};` with `this._cleanupActiveEffects();`
- Still clears cooldowns after cleanup

## What This Fixes
- Grapple line (`THREE.Line`) is now properly removed from the scene on death/round end/hero switch
- Dash properties (`_dashDir`, `_dashSpeed`) are cleaned up
- Grapple properties (`_grappleTarget`, `_grapplePullSpeed`, `_grappleLine`) are cleaned up
- Unlimited ammo properties (`_unlimitedAmmoActive`, `_savedAmmo`) are cleaned up and ammo is restored

## Testing
- **Syntax check**: `node -c abilities.js` — PASSED
- **Fast-forward merged** to testing-new-ai-hub (no conflicts)
