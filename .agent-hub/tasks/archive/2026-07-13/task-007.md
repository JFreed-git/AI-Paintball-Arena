# Task 007: Dash Ability Effect Implementation

## Assigned To
Worker-2

## Context
See plan.md § "AbilityManager API Contract" for the effect registry pattern. This task adds the first concrete ability effect — Slicer's dash. The AbilityManager (Task 002) provides `AbilityManager.registerEffect()` for registering effect callbacks.

## Description
Implement the dash ability effect: a brief burst of velocity in the player's look direction. Register it with AbilityManager's static effect registry so any hero with a 'dash' ability gets this behavior.

## Relevant Files
- abilities.js (append after the `// === ABILITY EFFECT IMPLEMENTATIONS BELOW ===` comment left by Task 002)

## Requirements

### Effect Registration
- After the AbilityManager class definition (at the comment marker from Task 002), add:
  ```javascript
  AbilityManager.registerEffect('dash', {
    onActivate: function(player, params) { ... },
    onTick: function(player, params, dt) { ... },
    onEnd: function(player, params) { ... }
  });
  ```

### Dash Mechanic — onActivate
- Get the player's look direction:
  - For the local player (camera-based): use `window.camera` to get the forward direction vector
  - For AI/remote players: use `player.mesh.rotation` or `player.facing` direction
  - Get direction with: `new THREE.Vector3(0, 0, -1).applyQuaternion(quaternion)` where quaternion comes from camera or mesh
- Set the player's velocity to `direction * params.speed` (params.speed is 30 by default, from hero data)
  - This means: `player.vx = dir.x * params.speed`, `player.vz = dir.z * params.speed`
  - For vertical component: include a small upward boost `player.vy = dir.y * params.speed * 0.5` (half strength vertical to prevent flying)
  - If looking mostly horizontal (dir.y close to 0), don't modify vy at all
- Store the dash direction on the player temporarily: `player._dashDir = dir` (for onTick)

### Dash Mechanic — onTick
- During the dash duration (200ms), maintain the dash velocity:
  - Keep overriding `player.vx` and `player.vz` to `player._dashDir * params.speed`
  - This prevents friction/physics from slowing the dash mid-burst
- The player should still be affected by gravity (don't override vy unless originally set)

### Dash Mechanic — onEnd
- Clean up: `delete player._dashDir`
- Don't reset velocity — let physics take over naturally (the player coasts to a stop)

### Edge Cases
- If `player` has no velocity properties (`vx`, `vy`, `vz`), check what property names the physics system uses (look at physics.js for the player velocity field names)
- The player object might use different velocity property names for local vs remote players — check both code paths
- If `window.camera` is not available (server/headless), fall back to mesh rotation

### Audio (optional, if simple)
- If `window.playSound` exists, play a whoosh-like sound on activation: `window.playSound('dash')` — but don't worry if the sound doesn't exist yet, just make the call

## Dependencies
Task 002 (needs AbilityManager.registerEffect to exist)
