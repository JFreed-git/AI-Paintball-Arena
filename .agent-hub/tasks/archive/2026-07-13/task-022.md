# Task 022: Code Audit — Input, Physics, HUD, Crosshair

## Assigned To
Worker-2

## Description
Full audit of input system changes, physics double jump, HUD updates, and crosshair/scope code added this session.

## Files to Audit
- input.js — Data-driven keymap refactor, right-click input, ability inputs, ESC behavior change
- physics.js — Double jump passive hook
- hud.js — Ability HUD (updateAbilityHUD), cooldown animation
- crosshair.js — Scope/ADS utility (updateScopeADS, resetScopeADS)

## Audit Checklist

### input.js
1. **Keymap format**: Is the default keymap complete? Does it cover all expected keys?
2. **Key handler refactor**: Does applyKeyDown/applyKeyUp correctly handle axes, toggles, and one-shots?
3. **Axis key release**: When W is held and then S is pressed + released, does moveZ correctly return to 1 (not 0)?
4. **getInputState backward compat**: Does the returned object have exactly the same fields as before the refactor?
5. **ESC dispatch**: Does it call toggleSettingsOverlay when available and fall back correctly?
6. **Right-click**: Is secondaryDown set/cleared correctly? Is contextmenu prevented?
7. **Keymap API**: Do setKeyBinding, resetKeymap, loadKeymapForHero, saveKeymapForHero all work correctly?

### physics.js
1. **Double jump**: Is the air jump check in the right place (after ground jump, as else-if)?
2. **_airJumpsUsed tracking**: Is it reset correctly on ground contact?
3. **Jump velocity**: Does air jump REPLACE vy (not stack)?
4. **Guard clause**: Does it safely check abilityManager?.hasPassive('doubleJump')?

### hud.js
1. **updateAbilityHUD**: Does DOM reconciliation work correctly (create/remove slots as needed)?
2. **Cooldown animation**: Does the fill-from-bottom clip-path work correctly (gray recedes upward)?
3. **Key label mapping**: Are ability1-4 correctly mapped to Q/E/F/C?
4. **Null/empty handling**: Does it handle null, empty array, and missing container gracefully?

### crosshair.js
1. **FOV transition**: Does lerpTo converge correctly? Is the transition speed reasonable?
2. **Scope spread multiplier**: Is the return value correct (1.0 when not ADS, spreadMultiplier when ADS)?
3. **Crosshair hiding**: Does crosshair fade smoothly during ADS transition?
4. **resetScopeADS**: Does it fully restore camera FOV and crosshair opacity?
5. **No-scope weapons**: Does updateScopeADS return defaults immediately for weapons without scope?

## Output Format
Write findings to result file. For each issue: file, line (approx), severity (critical/medium/low), suggested fix.

## Dependencies
None
