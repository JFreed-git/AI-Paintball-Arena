# Task 031 Result: Fix Invisible Grapple Hook Chain Line

## Status
Complete

## Worker
Worker-3

## Root Cause
The `THREE.Line` chain visual was created with all-zero vertex positions (`new Float32Array(6)`). THREE.js computes the bounding sphere from this initial data — resulting in a bounding sphere of radius 0 at the origin. When `onTick` updates the vertex positions dynamically, the bounding sphere is NOT recomputed automatically. THREE.js uses the bounding sphere for frustum culling — since the bounding sphere was at the origin with radius 0, the line was culled (never rendered) once the camera moved away from the origin.

## Fix (abilities.js)

1. **Set `frustumCulled = false`** on the `THREE.Line` object after creation. This prevents THREE.js from culling the line based on the stale bounding sphere.

2. **Initialize vertex positions** in `onActivate` to the actual player and target positions (instead of all zeros). This ensures the line renders correctly on the very first frame.

## Testing
- abilities.js passes syntax validation
- The fix is a rendering configuration change (frustumCulled) — no logic changes to the pull mechanics
