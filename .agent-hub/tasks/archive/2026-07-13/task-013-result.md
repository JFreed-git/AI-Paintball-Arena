# Task 013 Result: Brawler Grappling Hook Ability

## Status
Complete

## Worker
Worker-3

## Changes Made

### abilities.js
- Added `grappleHook` effect registration after existing dash effect
- `onActivate`: Gets aim direction from camera/mesh quaternion, raycasts to find closest enemy within maxRange (30) and cone angle (0.3 rad). Creates THREE.Line visual chain between player and target. Stores target on player temp properties.
- `onTick`: Pulls target toward Brawler at pullSpeed (20). Stops early if within 3 units or target dies. Updates chain line endpoints each frame.
- `onEnd`: Removes chain line from scene, disposes geometry/material, cleans up temp properties.
- Helper `_getGrappleCandidates()` collects alive players from FFA state and training bots.

### heroes/brawler.json
- Added grappleHook ability to abilities array: id "grappleHook", name "Grapple", key "secondaryDown", cooldownMs 8000, duration 1500, params {maxRange: 30, pullSpeed: 20}

## Testing
- Validated brawler.json is valid JSON with correct ability data
- Validated abilities.js syntax parses correctly
- Effect follows same pattern as existing dash effect (onActivate/onTick/onEnd)

## Notes
- `secondaryDown` input capture is handled by Task 011 (not yet complete)
- Game loop dispatch (right-click routing) is handled by Task 015
- All THREE.js operations guarded with existence checks
- Hook miss still consumes cooldown as specified
