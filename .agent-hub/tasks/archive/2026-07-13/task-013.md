# Task 013: Brawler Grappling Hook Ability

## Assigned To
Worker-3

## Context
See plan.md § "Grapple Hook". Uses the AbilityManager effect system built in Tasks 002/007. Triggered by right-click (`secondaryDown`). The existing ability activation loop in the game loop checks `input[ability.key]` — so setting `key: 'secondaryDown'` makes it activate on right-click automatically.

## Description
Implement the grappling hook ability: fire a hook forward, if it hits an enemy within range, pull that enemy toward the Brawler over a short duration. Register the effect and add the ability to Brawler's hero data.

## Relevant Files
- abilities.js (append effect registration after existing effects)
- heroes/brawler.json (add ability data)

## Requirements

### Effect Registration (abilities.js)

Add after the existing dash effect registration:

```javascript
AbilityManager.registerEffect('grappleHook', {
  onActivate: function(player, params) { ... },
  onTick: function(player, params, dt) { ... },
  onEnd: function(player, params) { ... }
});
```

### onActivate — Find Target
- Get the player's look direction (same pattern as dash: camera quaternion for local, mesh for AI)
- Raycast forward from player position in look direction
- Check against all alive players in the game:
  - Access players via `window._ffaState && window._ffaState.players` (modeFFA's state) or `window._trainingState` (training mode)
  - For each potential target, calculate distance and angle from the ray
  - A target is "hit" if: within `params.maxRange` (default 30) AND within a small cone angle (±0.3 radians of the aim direction) AND has line of sight
- Simple hit detection: for each candidate, compute the angle between the aim direction and the direction-to-target vector. Pick the closest target within the cone.
- If a target is found:
  - Store on player: `player._grappleTarget = targetPlayer` (the enemy Player instance)
  - Store: `player._grapplePullSpeed = params.pullSpeed || 20`
  - Create a visual chain line: `player._grappleLine = new THREE.Line(geometry, material)` with a green/dark line connecting the two players. Add it to the scene.
  - Play sound if available: `if (window.playSound) window.playSound('grapple')`
- If NO target found:
  - Still consume the cooldown (the hook "missed")
  - No pull effect — set `player._grappleTarget = null`

### onTick — Pull Target
- If `player._grappleTarget` is null, do nothing (hook missed)
- Calculate direction from target toward the Brawler: `brawlerPos - targetPos`, normalize
- Move the target's position toward the Brawler: `target.position.x += dir.x * pullSpeed * (dt/1000)` etc.
- Update the target's mesh position to match: `target._syncMeshPosition()` if that method exists, or `target.mesh.position.copy(target.position)`
- Update the visual chain line endpoints each frame:
  - Start: player position
  - End: target position
- If the target gets within 3 units of the Brawler, stop pulling early (don't slam them into the same spot)
- If the target dies during pull, clean up early

### onEnd — Cleanup
- Remove the visual chain line from the scene: `scene.remove(player._grappleLine)`
- Dispose geometry/material
- Delete temporary properties: `_grappleTarget`, `_grapplePullSpeed`, `_grappleLine`

### Visual Chain
- Use `THREE.BufferGeometry` with 2 vertices (start + end positions)
- Use `THREE.LineBasicMaterial({ color: 0x44ff44, linewidth: 2 })`
- Update vertex positions each frame in onTick
- Add to `window.scene` (the global Three.js scene)

### Brawler Hero Data (heroes/brawler.json)
Add to the `abilities` array:
```json
{
  "id": "grappleHook",
  "name": "Grapple",
  "key": "secondaryDown",
  "cooldownMs": 8000,
  "duration": 1500,
  "params": {
    "maxRange": 30,
    "pullSpeed": 20
  }
}
```

### Edge Cases
- If the Brawler dies during grapple, onEnd should still clean up
- The target's physics should be partially overridden during pull (they can still look around but can't walk away)
- In training mode, targets might be training bots — check if they have a `.position` property
- Guard all THREE.js operations with checks (`if (window.scene && player._grappleLine)`)

### No File Conflicts
- ONLY modify abilities.js (append) and heroes/brawler.json
- Do NOT modify modeFFA.js, modeTraining.js, input.js, or projectiles.js

## Dependencies
None (uses AbilityManager.registerEffect which already exists from Task 002)
