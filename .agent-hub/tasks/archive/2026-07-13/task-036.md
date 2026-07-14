# Task 036: Lock-On Projectile Tracking + Mage Game Loop Wiring

## Assigned To
Worker-4

## Description
Two parts: (1) Make the Mage's primary fire projectiles curve toward targets, (2) Wire Mage-specific mechanics into the game loop.

## Part 1: Lock-On Projectiles (projectiles.js)

**Spec:** If the Mage's crosshair is close enough to an enemy when firing, the projectile gains lock-on and curves mid-flight toward that target.

### Implementation
In `projectiles.js`, modify the projectile update loop to support lock-on:

**At fire time (in `sharedFireWeapon`):**
1. After creating a projectile, check if the firing player's hero has lock-on (check `weapon.lockOn` or hero config)
2. If lock-on enabled, find the closest enemy near the crosshair:
   - Cast a ray from the player's position in their look direction
   - For each enemy, check if they're within a cone angle (e.g., 15 degrees) of the ray AND within lock-on range (e.g., 60 units)
   - Pick the closest qualifying enemy
3. Store the target reference on the projectile: `proj.lockOnTarget = targetPlayer`

**In `updateProjectiles` tick:**
1. If `proj.lockOnTarget` exists and target is alive:
   - Compute direction from projectile position to target center
   - Blend the projectile's velocity toward the target direction (lerp, not instant snap)
   - Use a turn rate (e.g., `turnRate = 3.0` — adjustable) to control how aggressively the projectile curves
   - `proj.velocity = lerp(proj.velocity.normalized, toTarget.normalized, turnRate * dt) * speed`
2. If target is dead, projectile continues straight (no more tracking)

**Add to mage.json weapon config:**
Add a `lockOn` field to the weapon section: `"lockOn": { "coneAngle": 15, "maxRange": 60, "turnRate": 3.0 }`

### Visual
Lock-on projectiles should have a subtle trail or glow to indicate they're tracking. Simple approach: make the tracer slightly brighter or add a small particle trail.

## Part 2: Game Loop Wiring (modeFFA.js + modeTraining.js)

Wire these Mage-specific mechanics:

### Meditate Freeze
In the input processing section (where sprint lockout already exists), add:
```javascript
if (player._meditating) {
  // Block ALL input during meditate
  playerInput.moveX = 0;
  playerInput.moveZ = 0;
  playerInput.sprint = false;
  playerInput.jump = false;
  playerInput.fireDown = false;
  playerInput.secondaryDown = false;
}
```

### Piercing Blast Release Detection
The piercing blast effect needs to know when right-click is released. In onTick, it checks `player.input.secondaryDown`. Make sure `player.input` is kept updated with the current input state in the game loop (it should already be from the input → entity sync).

### Mana HUD Update
Where `updateAbilityHUD` is called, also call `updateManaHUD` if the player has mana:
```javascript
if (player.abilityManager && player.abilityManager.hasMana && player.abilityManager.hasMana()) {
  window.updateManaHUD(player.abilityManager.getMana(), player.abilityManager.getMaxMana());
} else if (window.updateManaHUD) {
  window.updateManaHUD(null); // hide mana bar
}
```

## Files
- projectiles.js — lock-on logic in fire + update
- heroes/mage.json — add lockOn config to weapon
- modeFFA.js — meditate freeze, mana HUD call
- modeTraining.js — same wiring as modeFFA

## Priority
HIGH

## Dependencies
- Task 034 (mana system) for hasMana/getMana — guard with existence checks
- Task 035 (ability effects) for _meditating flag — guard with existence checks
