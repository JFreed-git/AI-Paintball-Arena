# Task 030: Bug Fix — Health and ammo HUD no longer visible

## Assigned To
Worker-2

## Description
The user reports that health bar and ammo display are no longer visible for heroes during gameplay. This likely regressed during the HUD layout redesign (Task 016) which moved health to bottom-left and abilities to bottom-right.

## Investigation Steps
1. Check `index.html` for the health bar (`#healthContainer`, `#healthBar`) and ammo (`#ammoDisplay`) DOM elements — are they still present?
2. Check `style.css` for health bar and ammo positioning — did the HUD redesign accidentally hide them or move them off-screen?
3. Check `hud.js` — is `updateHUD()` still being called? Is `setHUDVisible(true)` called when a game starts?
4. Check `modeFFA.js` and `modeTraining.js` — are the HUD update calls still present?
5. Look at z-index layering — could the settings overlay or other elements be covering the HUD?
6. Check if `#ui` container is still visible and positioned correctly

## Files
- index.html
- style.css
- hud.js
- modeFFA.js
- modeTraining.js

## Priority
HIGH

## Dependencies
None
