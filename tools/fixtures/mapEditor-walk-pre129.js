// mapEditor-walk-pre129.js — the PRE-129 walk-preview behaviour, as the negative control.
//
// This is the committed RED arm for tools/verify-editor-walk-collider.js. The map editor's
// "walk the map" preview used to hand-roll movement and push the walker out of geometry with
// the LEGACY r=0.3 2D resolver (resolveCollisions2D), while the real player is
// window.PLAYER_RADIUS (0.5) resolved in 3D. So an author walking the map to validate spawns
// could stand 0.2 closer to every wall than a real player can — and bad spawns shipped.
//
// The lines below are the exact base logic that lived INLINE in editorRenderLoop() at
// integration/fix-batch-1 @ f8013c8 (the `if (playerMode) { ... }` block), relocated verbatim
// into a stepPlayerWalk(dt) with the SAME signature the fix uses. The net splices this body
// over the fixed stepPlayerWalk to build the RED arm, then asserts it lets the walker reach
// 0.3 from a wall face where the fixed engine-driven path stops at PLAYER_RADIUS (0.5).
//
// Faithful relocation, not a re-implementation: same resolveCollisions2D(playerPos, 0.3, …)
// call, same camera-at-y=2 pin, same playerPos state. The only change is inline-block ->
// function body, which is precisely the transformation the fix performs — so the RED arm
// isolates the collider change and nothing else.
function stepPlayerWalk(dt) {
  var speed = playerKeys.shift ? 8 : 5;
  var dir = new THREE.Vector3();
  editorCamera.getWorldDirection(dir);
  dir.y = 0; dir.normalize();
  var right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
  if (playerKeys.w) playerPos.addScaledVector(dir, speed * dt);
  if (playerKeys.s) playerPos.addScaledVector(dir, -speed * dt);
  if (playerKeys.a) playerPos.addScaledVector(right, -speed * dt);
  if (playerKeys.d) playerPos.addScaledVector(right, speed * dt);
  if (arena) resolveCollisions2D(playerPos, 0.3, arena.colliders);
  editorCamera.position.set(playerPos.x, 2, playerPos.z);
}
