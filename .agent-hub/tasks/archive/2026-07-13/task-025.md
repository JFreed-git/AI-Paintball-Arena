# Task 025: Fix CRITICAL — AbilityManager reset/clearAbilities must call onEnd

## Assigned To
Worker-1

## Description
`reset()` and `clearAbilities()` in abilities.js wipe `_activeEffects` without invoking `onEnd` callbacks. This causes:
- **Grapple line visual leaked** into the scene on death/round end/hero switch
- Player properties (`_dashDir`, `_dashSpeed`, `_grappleTarget`, `_grappleLine`, `_unlimitedAmmoActive`, `_savedAmmo`) persist
- `_unlimitedAmmoActive` flag stays true

## Fix
Add a `_cleanupActiveEffects()` helper method that iterates `_activeEffects`, calls `onEnd` for each active effect, then clears the map. Call it from both `reset()` and `clearAbilities()`.

```javascript
AbilityManager.prototype._cleanupActiveEffects = function () {
  for (var eid in this._activeEffects) {
    var effect = _effectRegistry[eid];
    if (effect && effect.onEnd) {
      effect.onEnd(this._player, this._activeEffects[eid].params);
    }
  }
  this._activeEffects = {};
};
```

Then in `reset()` and `clearAbilities()`, replace `this._activeEffects = {};` with `this._cleanupActiveEffects();`.

## File
- abilities.js — lines ~79-84 (clearAbilities) and ~224-227 (reset)

## Severity
CRITICAL

## Dependencies
None
