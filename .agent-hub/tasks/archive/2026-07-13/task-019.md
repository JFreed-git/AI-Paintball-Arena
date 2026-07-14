# Task 019: Marksman Unlimited Ammo Ability

## Assigned To
Worker-4

## Context
See vision.md § "Current Hero Plans" — Marksman has an active ability: "Unlimited ammo (timed duration)." This uses the existing AbilityManager effect system (built in Tasks 002/007). The ability bypasses ammo consumption for a set duration when activated.

## Description
Implement the Marksman's unlimited ammo active ability. When activated (Q key), the Marksman's weapon stops consuming ammo for a set duration. Ammo display shows a special indicator during the effect.

## Relevant Files
- abilities.js (append effect registration after existing effects)
- heroes/marksman.json (add ability to abilities array)

## Requirements

### Effect Registration (abilities.js)
Add after existing effect registrations (dash, grappleHook):

```javascript
AbilityManager.registerEffect('unlimitedAmmo', {
  onActivate: function(player, params) {
    // Mark the weapon to skip ammo consumption
    if (player.weapon) {
      player._unlimitedAmmoActive = true;
      player._savedAmmo = player.weapon.ammo; // remember current ammo
    }
    if (window.playSound) window.playSound('powerup');
  },
  onTick: function(player, params, dt) {
    // Keep ammo full during the effect
    if (player.weapon && player._unlimitedAmmoActive) {
      // Prevent ammo from depleting — reset to saved value each tick
      // (sharedFireWeapon decrements ammo, we undo it)
      player.weapon.ammo = player.weapon.magSize;
    }
  },
  onEnd: function(player, params) {
    // Restore original ammo count
    if (player.weapon && player._savedAmmo !== undefined) {
      player.weapon.ammo = player._savedAmmo;
    }
    delete player._unlimitedAmmoActive;
    delete player._savedAmmo;
  }
});
```

### Key Design Decisions
- During unlimited ammo, the weapon's ammo is kept at magSize every tick. This means `sharedFireWeapon()` will always find ammo available.
- When the effect ends, ammo is restored to whatever the player had BEFORE activation (not max — you don't get free ammo, you just get to fire without consuming)
- The weapon does NOT need to reload during unlimited ammo (ammo never hits 0)
- If the player manually reloads during unlimited ammo, that's fine — it won't matter since ammo stays full

### Ammo Display Indicator
- During unlimited ammo, update the ammo display to show "∞" instead of the number
- Check if `player._unlimitedAmmoActive` is true when rendering ammo
- This needs a small addition wherever ammo is displayed. Since this task only modifies abilities.js and marksman.json, add a flag that the HUD can check:
  - The `_unlimitedAmmoActive` property on the player is readable by hud.js
  - If hud.js checks this flag when rendering ammo, it can show "∞" — but do NOT modify hud.js in this task. Just ensure the flag exists.

### Marksman Hero Data (heroes/marksman.json)
Add to the `abilities` array (alongside existing burst config in weapon):
```json
{
  "id": "unlimitedAmmo",
  "name": "Overdrive",
  "key": "ability1",
  "cooldownMs": 20000,
  "duration": 5000,
  "params": {}
}
```
- **20 second cooldown** — this is a powerful ability, needs a long cooldown
- **5 second duration** — enough time to fire several bursts without worrying about ammo
- **Key: ability1 (Q)** — standard first ability slot

### Edge Cases
- If the player dies during unlimited ammo, onEnd should clean up (AbilityManager handles this via reset)
- If the player switches heroes during unlimited ammo, clearAbilities should clean up
- Burst fire during unlimited ammo: each burst shot checks ammo — since ammo stays full, all burst shots fire normally
- The ability should still show on the HUD with cooldown (handled by existing ability HUD system)

### No File Conflicts
- ONLY modify abilities.js (append) and heroes/marksman.json
- Do NOT modify hud.js, modeFFA.js, modeTraining.js, input.js, or projectiles.js

## Dependencies
None (uses existing AbilityManager.registerEffect from Task 002)
