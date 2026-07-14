# Task 027: Fix MEDIUM+LOW — Grapple hook: target-dies cleanup + wall collision

## Assigned To
Worker-3

## Description
Two related issues in the grapple hook effect in abilities.js:

### Issue 1 (LOW): Grapple chain line freezes when target dies mid-pull (~line 392)
When the target dies during a grapple pull, `player._grappleTarget` is set to null but the visual chain line stays frozen at its last position until the duration expires (up to 1500ms).

**Fix:** Move the chain line cleanup into the target-death check:
```javascript
if (!target.alive) {
  if (player._grappleLine && window.scene) {
    window.scene.remove(player._grappleLine);
    player._grappleLine.geometry.dispose();
    player._grappleLine.material.dispose();
    delete player._grappleLine;
  }
  player._grappleTarget = null;
  return;
}
```

### Issue 2 (MEDIUM): Grapple pull moves target through walls (~line 413)
Target position is moved directly toward the Brawler with no collision checking. Target can be pulled through solid geometry.

**Fix:** Before applying the pull movement, do a simple raycast or bounding check between the target's current position and the proposed new position. If there's a collision with arena geometry, stop the pull at the collision point (or abort the pull). At minimum, use the existing physics collision system to validate the new position. A simpler approach: after moving the target, call the collision resolution that already exists in physics.js to push the target out of any walls they intersect.

## File
- abilities.js — grapple hook effect onTick, ~lines 392-415

## Severity
MEDIUM (combined)

## Dependencies
None
