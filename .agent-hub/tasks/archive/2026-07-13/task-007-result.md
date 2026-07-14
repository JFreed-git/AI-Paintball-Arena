# Task 007 Result: Dash Ability Effect Implementation

## Status
Complete

## Worker
Worker-2

## Changes Made
- **abilities.js**: Added dash effect registration after the `// === ABILITY EFFECT IMPLEMENTATIONS BELOW ===` marker

### Dash Effect Details
| Callback | Behavior |
|----------|----------|
| `onActivate` | Gets look direction from `window.camera` (local) or `player.mesh` (AI/remote), falls back to -Z. Stores `_dashDir` and `_dashSpeed` on player. Applies vertical boost (`verticalVelocity = dir.y * speed * 0.5`) only if looking up/down (`|dir.y| > 0.15`). Calls `playSound('dash')` if available. |
| `onTick` | Moves `player.position.x/z` by `_dashDir * speed * dt` each frame. Converts dt from ms to seconds. Does not touch vertical — gravity still applies. |
| `onEnd` | Deletes `_dashDir` and `_dashSpeed`. Does not reset velocity — physics takes over naturally. |

### Key Design Decisions
- Uses **direct position manipulation** instead of velocity because the physics engine (`updateFullPhysics`) has no persistent horizontal velocity — it applies `dir * speed * dt` each frame
- Camera quaternion is preferred for local player (`player.cameraAttached === true`), mesh quaternion for AI/remote
- Vertical boost is half-strength and only triggers when the look direction has a significant vertical component (> 0.15 threshold) to prevent unintended flying during horizontal dashes
- `_dashSpeed` is stored on the player so onTick doesn't need to re-read params

## Testing
Ran 6 tests via Node.js with THREE.js shim:
1. Dash activation — activate returns true, sets `_dashDir` and `_dashSpeed`
2. Dash onTick — position changes during dash duration
3. Dash onEnd — `_dashDir` and `_dashSpeed` cleaned up after duration expires
4. Camera-attached player — uses `window.camera.quaternion` for direction
5. Horizontal dash — no vertical boost when `dir.y` is near 0
6. playSound — `playSound('dash')` called on activation

All tests passed.

## Notes
- Sound `'dash'` is referenced but may not exist in audio system yet — the call is guarded by `if (window.playSound)`
- Duration of 200ms comes from hero JSON config (set in Task 005), not hardcoded here
- Speed of 30 comes from `params.speed` in hero JSON config
