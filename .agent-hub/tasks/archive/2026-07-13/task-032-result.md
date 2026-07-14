# Task 032 Result: Bug Fix — Slicer dash goes by coordinates, not facing direction

## Status
Completed (2 iterations)

## Workers
- Worker-1: Initial fix — converted quaternion-based to yaw-based direction (commit 3dfd2b8)
- Worker-2: Followup fix — corrected yaw sign convention for AI mesh path (commit f836ca1)

## Root Cause (final diagnosis)
Two different yaw conventions were conflated:

1. **Camera convention**: `rotation.y = 0` means facing -Z. Forward = `(-sin(yaw), -cos(yaw))`
2. **Mesh convention** (set by `faceToward()`): `rotation.y = atan2(dx, dz)`. Forward = `(sin(yaw), cos(yaw))`

Worker-1's fix correctly converted from quaternion to yaw, but used the camera formula `(-sin(yaw), -cos(yaw))` for BOTH camera and mesh paths. Since `faceToward()` IS called by AI every tick (aiOpponent.js:1117), the mesh rotation IS set — but the sign convention is opposite to camera. So AI dashed in the OPPOSITE direction of where they face.

## Final Fix
Split direction formula per source in both dash and grapple hook effects:
- **Camera** (local player): `{ x: -Math.sin(yaw), z: -Math.cos(yaw) }` (yaw=0 → -Z)
- **Mesh** (AI/remote): `{ x: Math.sin(yaw), z: Math.cos(yaw) }` (atan2 convention)

Also fixed the grapple hook effect which had the same quaternion-based bug for AI.

## Testing
- Unit tested all 5 cardinal directions for both conventions — all pass
- Confirmed old code produced opposite direction for AI (verified bug)
- Syntax check passed
- Fast-forward merged to testing-new-ai-hub
