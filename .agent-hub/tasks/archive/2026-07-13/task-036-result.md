# Task 036 Result: Lock-On Projectile Tracking + Mage Game Loop Wiring

## Status: COMPLETE

## Commit
`fc9705c` on `testing-new-ai-hub`

## Changes

### Part 1: Lock-On Projectiles (projectiles.js)

**At fire time (sharedFireWeapon):**
- When `weapon.lockOn` exists, scans `projTargetEntities` for closest enemy within cone angle + range
- Uses `baseDir` (crosshair direction) as the cone center
- Stores `lockOnTarget` and `lockOnTurnRate` on the spawned projectile

**In updateProjectiles tick:**
- If `proj.lockOnTarget` exists and target is alive: computes direction to target, lerps velocity toward it using `turnRate * dt` blend factor, preserving speed
- If target is dead: clears `lockOnTarget`, projectile continues straight

**spawnProjectile:**
- Stores `lockOnTarget` and `lockOnTurnRate` on live projectile entries

### Part 1b: mage.json
- Added `"lockOn": { "coneAngle": 15, "maxRange": 60, "turnRate": 3.0 }` to weapon config

### Part 2: Game Loop Wiring

**modeFFA.js (host tick):**
- Meditate freeze after sprint lockout: blocks moveX/Z, sprint, jump, fire, secondary when `_meditating`
- Mana HUD after ability HUD: calls `updateManaHUD(mana, maxMana)` or `updateManaHUD(null)` to hide

**modeFFA.js (client tick):**
- Same meditate freeze + mana HUD wiring

**modeTraining.js:**
- Same meditate freeze + mana HUD wiring

All guards use existence checks (`_meditating`, `hasMana && hasMana()`, `window.updateManaHUD`) for safe dependency on Tasks 034/035.
