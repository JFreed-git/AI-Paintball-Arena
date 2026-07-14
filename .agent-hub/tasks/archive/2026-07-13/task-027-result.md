# Task 027 Result: Fix Grapple Hook Target-Dies Cleanup + Wall Pull-Through

## Status
Complete

## Worker
Worker-3

## Changes Made

### abilities.js

**Issue 1 fix — Chain line cleanup on target death (onTick, ~line 406):**
- When `!target.alive`, now removes the chain line from the scene, disposes geometry/material, and deletes the reference before setting `_grappleTarget = null`
- Previously the chain line stayed frozen at its last position until the effect duration expired

**Issue 2 fix — Wall collision after pull (onTick, ~line 440):**
- Added `_getGrappleColliders()` helper that retrieves arena colliders from either FFA or Training Range state
- After moving the target position, calls `window.resolveCollisions3D(target, colliders)` to push the target out of any walls they intersect
- Uses the existing physics collision system, same as regular player movement

## Testing
- abilities.js passes syntax validation
- `_getGrappleColliders()` safely returns null if no game state is available (resolveCollisions3D call is guarded)
- `resolveCollisions3D` expects `state.position`, `state.radius`, `state.feetY`, `state.grounded` — all present on Player entities used as grapple targets
