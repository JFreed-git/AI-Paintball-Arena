# Task 032: Bug Fix — Slicer dash goes by coordinates, not facing direction

## Assigned To
Worker-4

## Description
The user reports the Slicer's dash seems based on coordinates (fixed direction), not the direction the Slicer is actually moving/facing. This was supposed to be fixed in Task 026 (player.mesh → player._meshGroup), but the issue persists.

## Investigation Steps
1. Read the dash effect `onActivate` in `abilities.js` — check how direction is determined
2. For the LOCAL player (camera-attached): direction should come from camera yaw, NOT from a mesh quaternion. Check if the camera direction extraction is correct.
3. For AI players: direction should come from `player._meshGroup.quaternion`. Verify Task 026's fix is actually applied.
4. Check if the dash direction vector is being normalized correctly
5. Check if `onTick` is applying the direction correctly to position updates
6. The user said "based on coordinates" — this suggests the dash might be going along a world axis (like always +X or -Z) instead of the player's look direction. The fallback `dir = { x: 0, y: 0, z: -1 }` would cause this.
7. Check if `cameraAttached` flag is set correctly on the local player so the camera path is taken

## Files
- abilities.js — dash effect (onActivate, onTick)
- player.js — check `cameraAttached` property
- modeFFA.js / modeTraining.js — check how dash is triggered

## Priority
HIGH

## Dependencies
None
