# Task 006: Player + Game Loop + HUD Wiring

## Assigned To
Worker-1

## Context
See plan.md for the full architecture. This is the integration task — it wires together the AbilityManager (Task 002), input system (Task 001), HUD (Task 003), and hero data (Task 005) into the Player class and game loop ticks.

## Description
Wire AbilityManager into the Player class, connect ability input to activation in the game loop, and call the HUD update function each frame. After this task, abilities are fully functional in gameplay.

## Relevant Files
- player.js (wire AbilityManager to Player)
- modeFFA.js (FFA game loop — host tick and client tick)
- modeTraining.js (Training mode game loop)

## Requirements

### Player.js Changes
- In the Player constructor, create an AbilityManager instance: `this.abilityManager = new AbilityManager(this)`
- AbilityManager is on `window.AbilityManager` (from abilities.js)

### heroes.js Integration (via applyHeroToPlayer)
- `applyHeroToPlayer(player, heroId)` already applies weapon, stats, hitbox, etc.
- After the existing hero application logic, add:
  1. Call `player.abilityManager.clearAbilities()` to remove previous hero's abilities
  2. Loop through `hero.passives` (if it exists and is non-empty) and call `player.abilityManager.registerPassive(passive)` for each
  3. Loop through `hero.abilities` (if it exists and is non-empty) and call `player.abilityManager.registerAbility(ability)` for each
- Guard with `if (player.abilityManager)` in case Player was created without one

**IMPORTANT**: applyHeroToPlayer is in heroes.js, NOT player.js. You need to edit heroes.js for this part.

### modeFFA.js Changes — Host Tick
- In the host tick function (where player physics and shooting are updated each frame):
  1. After physics update, call `player.abilityManager.update(dt)` for the local player
  2. For each AI opponent, call `ai.player.abilityManager.update(dt)` if it exists
  3. Check input state for ability keys: if `input.ability1` is true, find the ability with `key === 'ability1'` and call `player.abilityManager.activate(abilityId)`
  4. Same for ability2, ability3, ability4
- After all updates, call `window.updateAbilityHUD(player.abilityManager.getHUDState())` to refresh the HUD

### modeFFA.js Changes — Client Tick
- Clients also need HUD updates for their local player
- In the client render/tick loop, call `window.updateAbilityHUD(localPlayer.abilityManager.getHUDState())`

### modeTraining.js Changes
- Same pattern as FFA host tick:
  1. Call `player.abilityManager.update(dt)` in the training tick
  2. Check input for ability keys and activate
  3. Call `window.updateAbilityHUD(player.abilityManager.getHUDState())`
- The "player" in training mode is the camera-based local player (check how training mode references the player)

### Input → Activation Logic
- For activating abilities from input, use this pattern:
  ```javascript
  var abilities = player.abilityManager.getHUDState();
  for (var i = 0; i < abilities.length; i++) {
    var ab = abilities[i];
    if (input[ab.key]) {
      player.abilityManager.activate(ab.id);
    }
  }
  ```
- This is cleaner than hardcoding ability1-4 checks

### Guards
- Always check `player.abilityManager` exists before calling methods
- Always check `window.updateAbilityHUD` exists before calling (in case HUD script hasn't loaded)

## Dependencies
Task 001 (input), Task 002 (AbilityManager), Task 003 (HUD), Task 005 (hero data)
