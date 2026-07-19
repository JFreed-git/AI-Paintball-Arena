/**
 * physics.js — Movement engine, collision, and physics constants
 *
 * PURPOSE: Handles all physics simulation: horizontal XZ movement, vertical gravity
 * and jumping, ground detection via raycasting, AABB collision resolution, and
 * line-of-sight testing. All game modes call updateFullPhysics() each frame.
 *
 * EXPORTS (window):
 *   GROUND_Y, GRAVITY, JUMP_VELOCITY, EYE_HEIGHT, MAX_STEP_HEIGHT — physics constants
 *   PLAYER_RADIUS — the player's collision radius. THE authoritative copy; never duplicate it.
 *   getGroundHeight(pos, solids, feetY, grounded) — raycast ground detection
 *   resolveCollisions3D(state, colliders) — unified 3D AABB collision (walls+ceiling+block-tops)
 *   resolveCollisions2D(position, radius, aabbs, feetY) — legacy XZ-only push-out (used by mapEditor)
 *   updateFullPhysics(state, input, arena, dt) — full physics update cycle
 *   isPointClear(x, z, feetY, arena) — can a player stand here? Ask the engine, don't re-derive it.
 *   moveWithCollisions(state, dx, dz, arena) — collision-resolved displacement (dash/knockback/pull)
 *   clampToArenaBounds(state, arena) — hard containment inside the arena
 *   hasBlockingBetween(origin, target, solids) — LOS test
 *
 * DEPENDENCIES: Three.js (THREE), game.js (camera global)
 *
 * DESIGN NOTES:
 *   - Physics constants live HERE (not in config.js) because they're consumed
 *     exclusively by the physics engine.
 *   - JUMP_VELOCITY is the default. Heroes can override via player._jumpVelocity
 *     (set by applyHeroToPlayer in heroes.js). updateFullPhysics reads
 *     state._jumpVelocity if present, falling back to JUMP_VELOCITY.
 *   - Collision uses Y-aware AABB push-out: colliders are skipped when the player
 *     stands on top of them (feetY + 0.1 >= box.max.y). This enables ramp traversal.
 *   - Ground detection uses downward raycasting against arena.solids (meshes).
 *     When grounded, only surfaces within MAX_STEP_HEIGHT are accepted (prevents
 *     teleporting to distant surfaces). When airborne, any surface below feet is valid.
 *
 * TODO (future):
 *   - Crouching: reduce EYE_HEIGHT, slow speed, smaller hitbox
 *   - Sliding: momentum-based crouch-sprint with friction
 *   - Wall running / wall jumping
 *   - Ability-driven movement (dash applies velocity impulse)
 */

// Inputs are kept in input.js (WASD, Shift, Space). This file focuses on physics only.

// NODE INTEROP. This file is a plain <script> in the browser and is also require()d by Node
// tests and by validate.js tier 1. It touches THREE and the DOM only INSIDE functions, so it
// loads cleanly with neither present — which means a validator can ask THE REAL ENGINE whether
// a point is solid instead of re-implementing a copy of it that drifts. (A hand-rolled AABB
// copy already shipped that ignored cylinder colliders entirely — no amount of tuning its
// constant would have caught a spawn inside a Tower.json cylinder. The engine knows; the copy
// cannot.) In the browser this is a no-op; the real window is untouched.
if (typeof window === 'undefined') { globalThis.window = {}; }

// --- Vertical physics constants ---
var GROUND_Y = -1;
var GRAVITY = -20;
var JUMP_VELOCITY = 8.5;
var EYE_HEIGHT = 2.0;
var MAX_STEP_HEIGHT = 0.3;

// The player's collision radius — the ONE authoritative copy. The engine expands every
// collider by this when resolving movement, so anything that wants to know whether a player
// fits somewhere (spawn allocators, map validators) must use THIS number, not its own.
// It was previously duplicated in five places at two different values, which is how a spawn
// validator could certify a point that the engine considered embedded in a wall.
// Do not copy it. Call isPointClear() and let the engine answer.
var PLAYER_RADIUS = 0.5;

// Compute camera-relative movement direction on the XZ plane:
// moveZ: forward/back (-1..1), moveX: right/left (-1..1)
function computeMoveDirXZ(moveZ, moveX) {
  const forward = new THREE.Vector3();
  if (typeof camera !== 'undefined' && camera) {
    camera.getWorldDirection(forward);
  } else {
    forward.set(0, 0, -1);
  }
  // Flatten to XZ
  forward.y = 0;
  if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1);
  forward.normalize();

  // right = forward x up
  let right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0));
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
  right.normalize();

  const dir = new THREE.Vector3();
  dir.addScaledVector(forward, moveZ);
  dir.addScaledVector(right, moveX);

  // Normalize (avoid NaN for zero vector)
  const len = dir.length();
  if (len > 1e-6) {
    dir.divideScalar(len);
  } else {
    dir.set(0, 0, 0);
  }
  return dir;
}

// Raycast downward to find the highest walkable surface at a given XZ position.
// Returns the Y of the ground surface (top of geometry), or GROUND_Y if nothing found.
// Uses multiple rays at foot corners to avoid missing block edges.
// pos: THREE.Vector3 (XZ used), solids: array of THREE.Mesh, feetY: current feet Y,
// grounded: boolean (when airborne, accept any surface below feetY; when grounded, limit to step height)
// radius: optional player radius for multi-ray spread (defaults to PLAYER_RADIUS)
function getGroundHeight(pos, solids, feetY, grounded, radius) {
  if (!solids || solids.length === 0) return GROUND_Y;

  var currentFeetY = (typeof feetY === 'number') ? feetY : GROUND_Y;
  var r = (typeof radius === 'number') ? radius : PLAYER_RADIUS;
  var rc = new THREE.Raycaster();
  var downDir = new THREE.Vector3(0, -1, 0);
  var originY = currentFeetY + EYE_HEIGHT + 5;
  var farDist = originY - GROUND_Y + 10;

  // Probe the ground under the player's whole FOOTPRINT — center, the 4 axis extremes, and the
  // 4 diagonal corners — all at the FULL collision radius `r`, not a shrunken 0.7*r.
  //
  // This footprint must match resolveCollisions3D's, and that is the whole point. The resolver
  // treats a block as solid (and snaps the player onto its top) out to the full radius-expanded
  // AABB — a square of half-extent `r`. Ground detection previously probed only to 0.7*r, so in
  // the band between 0.7*r and r past a block edge the two disagreed EVERY FRAME: getGroundHeight
  // reported "no ground, fall", the resolver's surface-snap put the feet back on the block top,
  // and the player vibrated up/down on the edge (task 095). Probing the same footprint the
  // resolver supports makes the two agree by construction — on straight edges and, via the corner
  // rays, on block corners too. It removes a coupling (two different radii for one capsule); it is
  // not a re-tuned magic number — every offset is PLAYER_RADIUS, the one authoritative radius.
  var offsets = [
    [0, 0],
    [r, 0], [-r, 0],
    [0, r], [0, -r],
    [r, r], [r, -r], [-r, r], [-r, -r]
  ];

  var bestY = GROUND_Y;
  for (var o = 0; o < offsets.length; o++) {
    rc.set(
      new THREE.Vector3(pos.x + offsets[o][0], originY, pos.z + offsets[o][1]),
      downDir
    );
    rc.far = farDist;

    var hits = rc.intersectObjects(solids, true);
    for (var i = 0; i < hits.length; i++) {
      var hitY = hits[i].point.y;
      if (grounded) {
        // When grounded, only accept surfaces within step tolerance above current feet
        if (hitY > bestY && hitY <= currentFeetY + MAX_STEP_HEIGHT + 0.1) {
          bestY = hitY;
        }
      } else {
        // When airborne/falling, accept any surface at or below current feet position
        if (hitY > bestY && hitY <= currentFeetY) {
          bestY = hitY;
        }
      }
    }
  }
  return bestY;
}

// Resolve collisions against an array of AABBs (THREE.Box3) in XZ plane with sliding.
// position: THREE.Vector3 (modified in-place)
// radius: number (capsule radius approximation)
// aabbs: array of THREE.Box3
// feetY: current feet Y position for dynamic band check (default GROUND_Y)
function resolveCollisions2D(position, radius, aabbs, feetY) {
  if (feetY === undefined) feetY = GROUND_Y;
  var bandMin = feetY + 0.2;
  var bandMax = feetY + EYE_HEIGHT + 0.2;

  for (let i = 0; i < aabbs.length; i++) {
    const box = aabbs[i];

    // --- Cylinder collider: radial push-out ---
    if (box.isCylinder) {
      if (feetY + 0.1 >= box.max.y) continue;
      if (box.max.y < feetY + 0.2 || box.min.y > feetY + EYE_HEIGHT + 0.2) continue;
      var cdx = position.x - box.centerX;
      var cdz = position.z - box.centerZ;
      var cdist = Math.sqrt(cdx * cdx + cdz * cdz);
      var cMinDist = box.radius + radius;
      if (cdist < cMinDist) {
        if (cdist < 1e-6) { position.x += cMinDist; }
        else {
          var cPush = cMinDist - cdist;
          position.x += (cdx / cdist) * cPush;
          position.z += (cdz / cdist) * cPush;
        }
      }
      continue;
    }

    // Skip colliders the player is standing on top of (feet at or above the collider top)
    if (feetY + 0.1 >= box.max.y) continue;
    // Skip colliders entirely above our head
    if (box.min.y > bandMax) continue;
    // Skip colliders that don't vertically overlap our body band
    if (box.max.y < bandMin || box.min.y > bandMax) continue;

    const minX = box.min.x - radius;
    const maxX = box.max.x + radius;
    const minZ = box.min.z - radius;
    const maxZ = box.max.z + radius;

    const px = position.x;
    const pz = position.z;

    if (px >= minX && px <= maxX && pz >= minZ && pz <= maxZ) {
      // Penetrations along each axis to edges
      const penLeft = Math.abs(px - minX);
      const penRight = Math.abs(maxX - px);
      const penBottom = Math.abs(pz - minZ);
      const penTop = Math.abs(maxZ - pz);

      // Pick smallest penetration to push out
      const minPen = Math.min(penLeft, penRight, penBottom, penTop);
      if (minPen === penLeft) {
        position.x = minX - 1e-6;
      } else if (minPen === penRight) {
        position.x = maxX + 1e-6;
      } else if (minPen === penBottom) {
        position.z = minZ - 1e-6;
      } else {
        position.z = maxZ + 1e-6;
      }
    }
  }
}

// Choose which of a box's 6 faces to push the player out along.
// Returns 'up' | 'down' | 'xPos' | 'xNeg' | 'zPos' | 'zNeg'.
//
// Shared by the AABB and OBB paths below. It used to exist as two copies, and when the
// OBB path was added the copy silently inherited the teleport bug — hence one function.
//
// Surface-snap bias: when the feet are within MAX_STEP_HEIGHT of a block's top, prefer
// snapping UP onto it over pushing sideways. This stops two adjacent blocks from fighting
// each other and jittering the player at their shared edge.
//
// The bias is gated on being GROUNDED — it is a step assist, and stepping up is something only
// a player already on the floor does. This is the STRUCTURAL fix for the operator's #1 bug
// (task 115): "jumping up onto something while walking into it causes a teleport up."
//
// Why grounded, not "not rising" (the task-052 gate this replaces): the up-snap is the ONLY
// mechanism in the engine that moves feet UPWARD onto a surface. Ground detection deliberately
// will not (getGroundHeight, airborne branch: it accepts only surfaces at-or-below the feet,
// hitY <= feetY). So an airborne player pressed against a wall taller than their jump is meant
// to slide down its face and land — and the up-snap is what yanks them onto its roof instead.
// Task 052 excluded only the RISING half (verticalVelocity > 0); past the jump apex the player
// is FALLING (v < 0), `!rising` is true, and the snap fired again — the teleport just moved to
// the top of the arc (task 115 reproduced it there). Gating on `grounded` removes BOTH halves
// by construction: no velocity sign to get right, no magic constant.
//
// This costs nothing legitimate. The grounded step assist itself runs through ground detection,
// not here: resolveCollisions3D skips any block whose top is within MAX_STEP_HEIGHT of a
// grounded player's feet (the `feetY + ySkipTol >= box.max.y` guard, ySkipTol = MAX_STEP_HEIGHT
// when grounded), which is exactly the band this 'up' branch needs — so for a grounded player
// the branch was already unreachable. The only case it ever actually fired was the airborne
// one, i.e. the teleport. Landing on a block you CAN jump onto is likewise ground detection's
// job (feet reach the top from above), unaffected here.
function pickPushAxis(state, penXPos, penXNeg, penZPos, penZNeg, penDown, penUp) {
  var canStepUp = !!state.grounded;

  if (canStepUp && penUp <= MAX_STEP_HEIGHT && penUp < penDown) return 'up';

  // While airborne, the block top is not an eligible face: pushing the player up is exactly
  // the teleport being prevented. Ceilings and walls stay eligible.
  var minPen = Math.min(penXPos, penXNeg, penZPos, penZNeg, penDown);
  if (canStepUp) minPen = Math.min(minPen, penUp);

  // Precedence on ties matches the original resolver: down, up, then the lateral faces.
  if (minPen === penDown && !state.grounded) return 'down';
  if (canStepUp && minPen === penUp) return 'up';

  // A GROUNDED player is never pushed down — they are standing on the floor, and there is
  // nowhere down to go. If the shallowest face is the ceiling, the real situation is that the
  // player does not FIT under this block, so the correct response is to block them
  // horizontally, exactly as a wall would. (Pushing them down instead was a no-op anyway:
  // updateFullPhysics re-snaps a grounded player to the ground height immediately afterwards,
  // silently cancelling the ceiling push and letting them walk on through with their head
  // inside the geometry.)
  var minLateral = Math.min(penXPos, penXNeg, penZPos, penZNeg);
  if (minLateral === penXPos) return 'xPos';
  if (minLateral === penXNeg) return 'xNeg';
  if (minLateral === penZPos) return 'zPos';
  return 'zNeg';
}

// Apply the vertical outcomes of pickPushAxis. Horizontal push-out differs between AABB
// (world axes) and OBB (local axes, rotated back), so each caller handles its own.
function applyVerticalPush(state, axis, box) {
  if (axis === 'up') {
    state.feetY = box.max.y;
    state.verticalVelocity = 0;
    state.grounded = true;
  } else { // 'down' — ceiling (only reachable while airborne; see pickPushAxis)
    // Clamp to the world floor. Without this, a low overhang pushes the head clear by putting
    // the FEET underneath the ground plane, and the player visibly sinks through the world
    // before the next frame's ground snap drags them back.
    state.feetY = Math.max(GROUND_Y, box.min.y - EYE_HEIGHT - 1e-3);
    if (state.verticalVelocity > 0) state.verticalVelocity = 0;
  }
}

// --- Shared per-collider geometry primitives -----------------------------------------
// The player resolver (a walker) and the volumetric resolver (a flyer) obey DIFFERENT
// resolution policies — a walker steps up ramps and stands on tops; a flyer collides
// symmetrically in 3D — but the per-collider GEOMETRY MATH is the SAME for both, and the
// sign-error-prone parts (the OBB world<->local rotation, the cylinder radial test) must
// live in ONE place. Both resolvers below consume these; only the push POLICY differs.
// This is what "the same basic rules from the same source" means: one collider math, not
// two hand-copied engines (which is exactly how the drone ended up missing cylinders).

// World XZ -> the collider's local (un-yawed) XZ frame.
function _obbToLocalXZ(x, z, col) {
  var dx = x - col.centerX;
  var dz = z - col.centerZ;
  return { x: col.cos * dx + col.sin * dz, z: -col.sin * dx + col.cos * dz };
}
// Apply a local-frame XZ push back out into world XZ on a {x,z} position.
function _applyOBBWorldPush(pos, localPushX, localPushZ, col) {
  pos.x += col.cos * localPushX - col.sin * localPushZ;
  pos.z += col.sin * localPushX + col.cos * localPushZ;
}
// Radial (XZ) overlap of a point-with-radius against a cylinder collider.
// Returns the offset, distance, combined radius and penetration depth; callers decide the push.
function _cylinderRadialXZ(x, z, col, bodyRadius) {
  var dx = x - col.centerX;
  var dz = z - col.centerZ;
  var dist = Math.sqrt(dx * dx + dz * dz);
  var minDist = col.radius + bodyRadius;
  return { dx: dx, dz: dz, dist: dist, minDist: minDist, penetration: minDist - dist };
}

// Unified 3D AABB collision resolver: handles walls, ceilings, and block-tops using
// minimum-penetration-axis resolution. Replaces the separate ceiling and XZ resolvers.
// Blocks are solid volumes — if the player is inside one, push out along whichever
// axis has the smallest penetration. Multi-pass handles being wedged between blocks.
function resolveCollisions3D(state, colliders) {
  if (!colliders || colliders.length === 0) return;
  var radius = state.radius || PLAYER_RADIUS;
  // When grounded, use a generous Y-skip tolerance (MAX_STEP_HEIGHT) so ramp
  // staircase steps are reliably skipped even on steeper slopes.  When airborne,
  // keep the tight 0.1 tolerance to prevent clipping through obstacles mid-jump.
  var ySkipTol = state.grounded ? MAX_STEP_HEIGHT : 0.1;

  for (var pass = 0; pass < 3; pass++) {
    var resolved = false;

    for (var i = 0; i < colliders.length; i++) {
      var box = colliders[i];
      var feetY = state.feetY;
      var headY = feetY + EYE_HEIGHT;

      // --- Cylinder collider: radial push-out ---
      if (box.isCylinder) {
        if (feetY + ySkipTol >= box.max.y) continue;
        if (headY <= box.min.y || feetY >= box.max.y) continue;
        var cyl = _cylinderRadialXZ(state.position.x, state.position.z, box, radius);
        if (cyl.dist < cyl.minDist) {
          if (cyl.dist < 1e-6) { state.position.x += cyl.minDist; }
          else {
            state.position.x += (cyl.dx / cyl.dist) * cyl.penetration;
            state.position.z += (cyl.dz / cyl.dist) * cyl.penetration;
          }
          resolved = true;
        }
        continue;
      }

      // Skip blocks player is standing on top of (let ground detection handle this)
      if (feetY + ySkipTol >= box.max.y) continue;

      // --- OBB collider: transform to local space, resolve, transform back ---
      if (box.isOBB) {
        // Vertical overlap check (same as AABB, using broad-phase min/max)
        if (headY <= box.min.y || feetY >= box.max.y) continue;

        // Transform player position into OBB local space (rotate by -yaw around center)
        var obbLocal = _obbToLocalXZ(state.position.x, state.position.z, box);
        var localX = obbLocal.x;
        var localZ = obbLocal.z;

        // Expand by player radius in local XZ
        var lMinX = -box.halfW - radius;
        var lMaxX = box.halfW + radius;
        var lMinZ = -box.halfD - radius;
        var lMaxZ = box.halfD + radius;

        // Check local-space overlap
        if (localX <= lMinX || localX >= lMaxX) continue;
        if (localZ <= lMinZ || localZ >= lMaxZ) continue;

        // Penetration in local axes
        var penLPosX = lMaxX - localX;
        var penLNegX = localX - lMinX;
        var penLPosZ = lMaxZ - localZ;
        var penLNegZ = localZ - lMinZ;
        var penDown = headY - box.min.y;
        var penUp = box.max.y - feetY;

        // Same decision function as the AABB path — see pickPushAxis for the rising gate.
        var obbAxis = pickPushAxis(state, penLPosX, penLNegX, penLPosZ, penLNegZ, penDown, penUp);

        if (obbAxis === 'up' || obbAxis === 'down') {
          applyVerticalPush(state, obbAxis, box);
        } else {
          // Push-out in local space, then rotate back to world space
          var pushLocalX = 0, pushLocalZ = 0;
          if (obbAxis === 'xPos') { pushLocalX = penLPosX + 1e-6; }
          else if (obbAxis === 'xNeg') { pushLocalX = -(penLNegX + 1e-6); }
          else if (obbAxis === 'zPos') { pushLocalZ = penLPosZ + 1e-6; }
          else { pushLocalZ = -(penLNegZ + 1e-6); }
          // Rotate push vector back to world space
          _applyOBBWorldPush(state.position, pushLocalX, pushLocalZ, box);
        }
        resolved = true;
        continue;
      }

      // --- Standard AABB collider ---

      // Expand block by player radius in XZ for capsule approximation
      var bMinX = box.min.x - radius;
      var bMaxX = box.max.x + radius;
      var bMinZ = box.min.z - radius;
      var bMaxZ = box.max.z + radius;

      // Check full 3D overlap: player XZ point inside expanded box AND vertical overlap
      if (state.position.x <= bMinX || state.position.x >= bMaxX) continue;
      if (state.position.z <= bMinZ || state.position.z >= bMaxZ) continue;
      if (headY <= box.min.y || feetY >= box.max.y) continue;

      // Compute penetration depth along each of 6 directions
      var penPosX = bMaxX - state.position.x;  // push +X (right)
      var penNegX = state.position.x - bMinX;  // push -X (left)
      var penPosZ = bMaxZ - state.position.z;  // push +Z
      var penNegZ = state.position.z - bMinZ;  // push -Z
      var penDown = headY - box.min.y;          // push down (ceiling hit)
      var penUp = box.max.y - feetY;            // push up (land on top)

      // Same decision function as the OBB path — see pickPushAxis for the rising gate.
      var axis = pickPushAxis(state, penPosX, penNegX, penPosZ, penNegZ, penDown, penUp);

      if (axis === 'up' || axis === 'down') {
        applyVerticalPush(state, axis, box);
      } else if (axis === 'xPos') {
        state.position.x = bMaxX + 1e-6;
      } else if (axis === 'xNeg') {
        state.position.x = bMinX - 1e-6;
      } else if (axis === 'zPos') {
        state.position.z = bMaxZ + 1e-6;
      } else {
        state.position.z = bMinZ - 1e-6;
      }
      resolved = true;
    }

    if (!resolved) break; // No more overlaps
  }
}

// Full 3D physics update: horizontal movement + gravity + jumping + ground detection.
// state: { position: THREE.Vector3, feetY: number, verticalVelocity: number, grounded: boolean,
//          walkSpeed: number, sprintSpeed?: number, radius: number }
// input: { moveX?, moveZ?, sprint?, jump?, worldMoveDir?: THREE.Vector3 }
//   - If worldMoveDir is set (AI), use it directly instead of camera-relative WASD
// arena: { colliders: Array<THREE.Box3>, solids: Array<THREE.Mesh> }
// dt: seconds
function updateFullPhysics(state, input, arena, dt) {
  // 1. Compute horizontal direction
  var dir;
  if (input.worldMoveDir && input.worldMoveDir.lengthSq && input.worldMoveDir.lengthSq() > 1e-6) {
    dir = input.worldMoveDir.clone();
    dir.y = 0;
    if (dir.lengthSq() > 1e-6) dir.normalize(); else dir.set(0, 0, 0);
  } else {
    dir = computeMoveDirXZ(input.moveZ || 0, input.moveX || 0);
  }

  // 2. Sprint stamina: drain while sprinting, regen when not (with optional delay)
  var wantsSprint = !!(input.sprint && state.sprintSpeed);
  var canSprint = wantsSprint;
  if (state.sprintStamina > 0 && typeof state._currentStamina === 'number') {
    var drainRate = state.staminaDrain || 10;
    var regenRate = state.staminaRegen || 15;
    var regenDelay = state.staminaRegenDelay || 0;
    if (wantsSprint && dir.lengthSq() > 0) {
      if (state._currentStamina <= 0) {
        canSprint = false;
      } else {
        state._currentStamina = Math.max(0, state._currentStamina - drainRate * dt);
        if (state._currentStamina <= 0) canSprint = false;
      }
      // Mana-sprint fallback: if stamina is empty but player has manaSprint passive, use mana
      var _manaSprintActive = false;
      if (!canSprint && state.abilityManager) {
        var msp = state.abilityManager.getPassive && state.abilityManager.getPassive('manaSprint');
        if (msp) {
          var manaDrain = ((msp.params && msp.params.manaDrainRate) || 20) * dt;
          if (state.abilityManager.consumeMana(manaDrain)) {
            canSprint = true;
            _manaSprintActive = true;
          }
        }
      }
      // Blue edge tint for local player while mana-sprinting
      if (state.cameraAttached) {
        var _msOverlay = document.getElementById('manaSprintOverlay');
        if (_manaSprintActive) {
          if (!_msOverlay) {
            _msOverlay = document.createElement('div');
            _msOverlay.id = 'manaSprintOverlay';
            _msOverlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:50;transition:opacity 0.2s;';
            document.body.appendChild(_msOverlay);
          }
          _msOverlay.style.background = 'radial-gradient(ellipse at center, transparent 55%, rgba(40,100,255,0.35) 100%)';
          _msOverlay.style.opacity = '1';
          _msOverlay.style.display = '';
        } else if (_msOverlay) {
          _msOverlay.style.display = 'none';
        }
      }
      // Reset regen delay timer whenever actively draining
      state._staminaRegenTimer = regenDelay;
    } else {
      // Hide mana-sprint overlay when not sprinting
      if (state.cameraAttached) {
        var _msOff = document.getElementById('manaSprintOverlay');
        if (_msOff) _msOff.style.display = 'none';
      }
      // Count down regen delay, then regenerate
      if (state._staminaRegenTimer > 0) {
        state._staminaRegenTimer = Math.max(0, state._staminaRegenTimer - dt);
      } else {
        state._currentStamina = Math.min(state.sprintStamina, state._currentStamina + regenRate * dt);
      }
    }
  }

  // Health regen: restore HP after delay since last damage
  var hpRegenRate = state.healthRegen || 0;
  if (hpRegenRate > 0 && state.alive && state.health < state.maxHealth) {
    var secSinceDamage = (performance.now() - (state.lastDamagedAt || -Infinity)) / 1000;
    if (secSinceDamage >= (state.healthRegenDelay || 5)) {
      state.health = Math.min(state.maxHealth, state.health + hpRegenRate * dt);
    }
  }

  // Apply horizontal movement — THROUGH THE SUBSTEPPED CORE, never `position += v * dt`.
  //
  // This line used to be the one-shot write, and it was the tunnelling bug that four audited
  // ability call sites were not: a sprinting Slicer (15.5 u/s) at the MAX_DT clamp steps 0.775
  // units, against a Training Range lane divider whose radius-expanded band is 0.75 — and went
  // through it. The whole roster sat within 0.025 of that cliff, because sprintSpeed (15, in
  // heroes/_global.json), MAX_DT (0.05, in modeFFA.js) and wall thickness (per arena) are three
  // numbers in three files that nothing knew were coupled.
  //
  // The core is tunnel-proof at any speed and any dt, so that coupling is now retired rather
  // than rebalanced. Do not "fix" a future clip here by lowering a constant.
  //
  // It calls the CORE, not movePlayerWithCollisions: updateFullPhysics owns position.y itself
  // at step 9, AFTER ground detection has settled feetY. Restoring the eye origin here would
  // compute it from last frame's feetY and then overwrite it — a line that claims an invariant
  // at a point where its input is not yet known.
  var speed = canSprint ? state.sprintSpeed : state.walkSpeed;
  if (dir.lengthSq() > 0) {
    _moveWithCollisionsCore(state, dir.x * speed * dt, dir.z * speed * dt, arena, true);
  }

  // 3. Detect ground height at new XZ (multi-ray for edge robustness)
  var solids = (arena && arena.solids) ? arena.solids : [];
  var pRadius = state.radius || PLAYER_RADIUS;
  var groundH = getGroundHeight(state.position, solids, state.feetY, state.grounded, pRadius);

  // 4. Jump (use per-hero _jumpVelocity if available, else global JUMP_VELOCITY)
  // jumpHeld tracks the physical key state (true while Space is down, false on release).
  // This is reliable unlike the one-shot jump flag which depends on keydown repeat timing.
  var jumpHeld = !!input.jumpHeld;
  var jumpFresh = jumpHeld && !state._prevJumpHeld; // true only on the frame Space is first pressed
  if (state.grounded) state._airJumpsUsed = 0; // Reset air jumps when on ground
  if (input.jump && state.grounded) {
    state.verticalVelocity = (state._jumpVelocity != null) ? state._jumpVelocity : JUMP_VELOCITY;
    state.grounded = false;
  } else if (jumpFresh && !state.grounded &&
             (state._airJumpsUsed || 0) < 1 &&
             state.abilityManager?.hasPassive('doubleJump')) {
    // Air jump (double jump passive): only on fresh press, not hold
    state.verticalVelocity = (state._jumpVelocity != null) ? state._jumpVelocity : JUMP_VELOCITY;
    state._airJumpsUsed = (state._airJumpsUsed || 0) + 1;
  }
  state._prevJumpHeld = jumpHeld;

  // Drop threshold: use hysteresis — require a larger gap before becoming airborne
  // to prevent oscillation at block edges where ground detection may flicker
  var dropThreshold = MAX_STEP_HEIGHT + 0.15;

  // 5. Apply gravity when not grounded
  if (!state.grounded) {
    state.verticalVelocity += GRAVITY * dt;
    state.feetY += state.verticalVelocity * dt;

    // Land when feet reach ground
    if (state.feetY <= groundH) {
      state.feetY = groundH;
      state.verticalVelocity = 0;
      state.grounded = true;
      state._airJumpsUsed = 0;
    }
  } else {
    // 6. Grounded: snap to ground, detect drops
    if (groundH < state.feetY - dropThreshold) {
      // Ground dropped away — start falling
      state.grounded = false;
      state.verticalVelocity = 0;
    } else {
      // Smooth snap to ground (handles ramps)
      state.feetY = groundH;
    }
  }

  // 7. Resolve ALL collisions (walls + ceiling + block-tops) in one pass
  if (arena && Array.isArray(arena.colliders)) {
    resolveCollisions3D(state, arena.colliders);
  }

  // 8. Recheck ground after collision push-out (may have been pushed to different XZ)
  var groundH2 = getGroundHeight(state.position, solids, state.feetY, state.grounded, pRadius);
  if (state.grounded) {
    if (groundH2 < state.feetY - dropThreshold) {
      state.grounded = false;
      state.verticalVelocity = 0;
    } else {
      state.feetY = groundH2;
    }
  }

  // 8b. Hard arena containment — the backstop that makes leaving the map impossible even
  // when the player has cleared the perimeter wall (see clampToArenaBounds).
  clampToArenaBounds(state, arena);

  // 9. Set eye-height position
  state.position.y = state.feetY + EYE_HEIGHT;
}

// --- Arena containment -------------------------------------------------------------
// Half-extents of the playable area, as declared by whichever builder made the arena.
// Returns null when the arena declares no bounds — the clamp is then skipped rather than
// guessing an arena size.
function getArenaBounds(arena) {
  var ud = arena && arena.group && arena.group.userData;
  if (!ud) return null;
  if (typeof ud.arenaHalfW !== 'number' || typeof ud.arenaHalfL !== 'number') return null;
  return { halfW: ud.arenaHalfW, halfL: ud.arenaHalfL };
}

// Hard containment: a player must never finish a frame outside the arena.
//
// The perimeter walls are the intended barrier, but a barrier is only as good as the
// collision that enforces it: a sprint-jump off a tall block clears the wall entirely
// (resolveCollisions3D skips any collider once the feet are above its top), and once
// outside, getGroundHeight()'s GROUND_Y fallback hands the escapee an infinite invisible
// floor to stand on — so nothing ever brings them back.
//
// This is the backstop that makes leaving the map impossible regardless of HOW the player
// got out. It sits OUTSIDE the walls (halfW - radius is beyond their inner face), so it
// never binds during normal play and cannot be felt as an invisible wall — it only catches
// someone who is already past the geometry.
function clampToArenaBounds(state, arena) {
  var b = getArenaBounds(arena);
  if (!b) return;
  var r = state.radius || PLAYER_RADIUS;
  var maxX = Math.max(0, b.halfW - r);
  var maxZ = Math.max(0, b.halfL - r);
  if (state.position.x > maxX) state.position.x = maxX;
  else if (state.position.x < -maxX) state.position.x = -maxX;
  if (state.position.z > maxZ) state.position.z = maxZ;
  else if (state.position.z < -maxZ) state.position.z = -maxZ;
}

// Displace an entity horizontally WITH collision resolution, substepped so that no single
// step can cross a collider.
//
// Any code that writes state.position directly bypasses the collision pass entirely. The
// Slicer's dash moves at 50 u/s: at the 0.05s dt clamp that is a 2.5-unit step, far enough
// to cross a wall's ~1.5-unit radius-expanded band in one frame, so the discrete overlap
// test in resolveCollisions3D never sees an overlap and the player lands on the far side.
// Substepping keeps every step short enough that the overlap test cannot miss the collider.
//
// Use this for ANY ability-driven displacement (dash, knockback, grapple pull) instead of
// `state.position.x += ...`.
//
// WRITES: position.x, position.z, feetY. It does NOT write position.y.
//
// That omission is the point, not an oversight. How position.y relates to feetY is an ENTITY
// convention, not a fact about geometry: a player's origin sits EYE_HEIGHT above their feet,
// a Command Center's does not. Deriving an eye height in here would mean the engine guessing
// what kind of thing it was handed — and it would guess "player" for a deployable, silently,
// which is how you levitate a building to head height. If you are moving a player, call
// movePlayerWithCollisions() below; if you are moving something else, you own its y.
//
// THIS IS THE PUBLIC EDGE, AND IT REFUSES PLAYERS. A player handed to the generic mover is
// the 067/068 seam bug: it "works" — physics re-derives position.y on the next frame — so the
// eye origin is merely stale WITHIN the frame, git merges clean, npm test goes green, and the
// author's own harness passes because it samples state a tick later. It cannot be caught by
// looking at outcomes. So it is made unwritable instead.
function moveWithCollisions(state, dx, dz, arena) {
  if (state && state.isPlayerBody === true) {
    throw new Error(
      'moveWithCollisions() was handed a player body. Use movePlayerWithCollisions(): the ' +
      'generic mover deliberately does not restore the eye origin, so a player moved through ' +
      'it has a stale position.y for the rest of the frame.'
    );
  }
  _moveWithCollisionsCore(state, dx, dz, arena, false);
}

// Displace a PLAYER (or bot — same body) horizontally with collision resolution, then restore
// the player's own invariant: the origin rides EYE_HEIGHT above the feet.
//
// The name carries the contract. `moveWithCollisions` that also snapped you to eye height was
// a helper whose behaviour you could only learn by reading it — and every ability author who
// reached for the nearest-looking mover got the player rule applied to whatever they passed in.
// This is the ONE place that rule lives. Dash, grapple pull and knockback on a player go here.
//
// It calls the CORE, not the guarded edge — it is the implementation on the inside of that
// boundary, not a caller crossing it. Routing it through the guard would make the one function
// using the core correctly throw on every dash.
//
// THIS IS THE PUBLIC EDGE, AND IT REFUSES NON-PLAYERS — the mirror of the guard above, and it
// exists because for a while it did NOT. getAllHitCandidates() offers PRACTICE TARGETS
// (modeFFA.js:1180) next to players. A practice target has a position and no feetY, ever. Grapple
// filtered with a BLACKLIST (`instanceof DeployableEntity`), and a target is not a deployable, so
// it sailed through to the line below: `undefined + EYE_HEIGHT` is NaN. Grapple one in the
// Training Range and it silently vanished — no throw, no error, nothing in the log.
//
// A blacklist can only exclude what its author thought of. The fix is not "also exclude practice
// targets" — it is that EACH MOVER REFUSES THE BODY IT CANNOT CORRECTLY MOVE, in BOTH directions,
// which makes the class unwritable rather than this one instance unreachable.
//
// Both halves of the contract are checked, because a body can fail either one:
//   - not a player body  -> the eye rule does not apply to it (a target NaNs, a Command Center
//                           levitates to head height).
//   - no numeric feetY   -> it IS a player, but one line from NaN anyway. Not hypothetical: the
//                           LAN path writes `entity.feetY = sp.feetY` (modeFFA.js:2432) straight
//                           off the wire, so a malformed packet lands here.
// The guard runs BEFORE any write: a refused body is left untouched, not corrupted and then
// complained about.
function movePlayerWithCollisions(state, dx, dz, arena) {
  if (!state || state.isPlayerBody !== true) {
    throw new Error(
      'movePlayerWithCollisions() was handed a non-player body. Use moveWithCollisions(): the ' +
      'player mover snaps the origin to EYE_HEIGHT above the feet, which levitates anything that ' +
      'is not a player — and NaNs anything with no feetY at all (a Training Range practice target).'
    );
  }
  if (typeof state.feetY !== 'number' || !isFinite(state.feetY)) {
    throw new Error(
      'movePlayerWithCollisions() was handed a player body whose feetY is ' + state.feetY + '. ' +
      'position.y = feetY + EYE_HEIGHT would be NaN. Whoever produced this body (spawn, respawn, ' +
      'or a LAN state packet) did not give it a floor.'
    );
  }
  _moveWithCollisionsCore(state, dx, dz, arena, true);
  state.position.y = state.feetY + EYE_HEIGHT;
}

// The substepped sweep itself — the geometry, with no opinion about what kind of body it moved.
// PRIVATE and deliberately NOT exported: it is the one layer with no type-guard, and the only
// callers that may reach it are the two public movers above and updateFullPhysics, all of which
// live in this file. Nothing outside physics.js can get an unguarded mover.
//
// Substepping is what makes displacement tunnel-proof AT ANY SPEED AND ANY dt. A single-shot
// `position += v * dt` crosses a wall's radius-expanded band whenever the step exceeds it, and
// the discrete overlap test in resolveCollisions3D then never sees the collider. That is not a
// tuning problem — it is the model being wrong — so it is fixed here rather than by capping a
// speed or shrinking a timestep somewhere else.
// `regroundPerStep` — TRUE for bodies that WALK ON the ground (players, bots), FALSE for bodies
// that merely occupy space (deployables, a flying drone, which own their own y).
//
// It is not an optimisation flag, and getting it wrong is not a performance bug — it is the
// ramp bug. A substep is meant to be a smaller TICK, and a tick is (move -> reground -> resolve).
// The first version of this function substepped only (move -> resolve), which left `feetY` frozen
// at the frame's starting value for the whole sweep. resolveCollisions3D decides whether to SKIP a
// collider by asking "is its top within MAX_STEP_HEIGHT of my feet?" — that skip is what lets you
// walk up a ramp's staircase colliders. With a stale `feetY`, the next step up the ramp is measured
// against the feet you had at the BOTTOM, falls outside the tolerance, and blocks you. The player
// walked 0.5m up a 10m ramp and stopped dead.
//
// The old one-shot code never hit this because it resolved ONCE, at step 5, AFTER ground detection
// had already raised `feetY`. Substepping moved a resolve to BEFORE ground detection and inherited
// a staleness that had never existed. Half a tick is not a tick.
function _moveWithCollisionsCore(state, dx, dz, arena, regroundPerStep) {
  var dist = Math.sqrt(dx * dx + dz * dz);
  if (!(dist > 1e-9)) return;

  var radius = state.radius || PLAYER_RADIUS;
  // Half the player radius: small enough that the player always overlaps a collider on some
  // substep before reaching its far side. Capped so a pathological delta can't spin forever.
  var maxStep = Math.max(0.05, radius * 0.5);
  var steps = Math.min(32, Math.ceil(dist / maxStep));
  var sx = dx / steps;
  var sz = dz / steps;
  var colliders = (arena && Array.isArray(arena.colliders)) ? arena.colliders : null;
  var solids = (regroundPerStep && arena && arena.solids) ? arena.solids : null;

  for (var i = 0; i < steps; i++) {
    state.position.x += sx;
    state.position.z += sz;

    // Reground BEFORE resolving, so the resolver's step-skip tolerance is measured against the
    // ground under THIS substep rather than the one we started the frame on. Only ever RAISES
    // feetY, and getGroundHeight already caps a grounded body's rise at MAX_STEP_HEIGHT — so this
    // can step you up a ramp, and cannot teleport you up a wall. Falling stays where it belongs,
    // in updateFullPhysics' gravity step; this does not duplicate it.
    if (solids && state.grounded) {
      var gh = getGroundHeight(state.position, solids, state.feetY, true, radius);
      if (gh > state.feetY) state.feetY = gh;
    }

    if (colliders) resolveCollisions3D(state, colliders);
  }

  clampToArenaBounds(state, arena);
}

// --- "Can a player stand here?" — the single authoritative answer -------------------
//
// True iff a player standing at (x, z) with their feet at feetY overlaps no collider.
//
// HOW, and why it matters: this does not re-derive the geometry test. It builds a probe
// player, runs the REAL resolver against it, and reports whether the resolver had to move
// them. So it inherits AABB, OBB and cylinder handling for free, and it cannot drift from
// the engine's idea of "solid" — because it IS the engine's idea of solid.
//
// Spawn allocators and map validators must call this rather than comparing distances against
// their own copy of the player radius. Two separate tasks shipped their own copies (0.2 and
// 0.45) against the engine's real 0.5, which meant a validator could certify a spawn point
// that the engine treats as embedded in a wall — and then show green while doing it.
//
// The probe is grounded and stationary, which is exactly what a freshly-spawned player is.
function isPointClear(x, z, feetY, arena) {
  if (!arena || !Array.isArray(arena.colliders) || arena.colliders.length === 0) return true;

  var fy = (typeof feetY === 'number') ? feetY : GROUND_Y;
  var probe = {
    position: { x: x, y: fy + EYE_HEIGHT, z: z },
    feetY: fy,
    verticalVelocity: 0,
    grounded: true,
    radius: PLAYER_RADIUS,
  };

  resolveCollisions3D(probe, arena.colliders);

  // If the resolver did not have to move them, they fit.
  return Math.abs(probe.position.x - x) < 1e-6 &&
         Math.abs(probe.position.z - z) < 1e-6 &&
         Math.abs(probe.feetY - fy) < 1e-6;
}

// Line-of-sight test (ray vs colliders), returns true if any solid blocks LOS.
// origin, target: THREE.Vector3
// solids: array of THREE.Object3D (meshes) that can block
function hasBlockingBetween(origin, target, solids) {
  if (!solids || solids.length === 0) return false;
  const raycaster = new THREE.Raycaster();
  const dir = new THREE.Vector3().subVectors(target, origin);
  const dist = dir.length();
  if (dist < 1e-6) return false;
  dir.normalize();
  raycaster.set(origin, dir);
  raycaster.far = dist;

  const hits = raycaster.intersectObjects(solids, true);
  return hits && hits.length > 0;
}

// --- Volumetric collision: the ONE resolver for bodies that own their own y -----------
//
// The player has resolveCollisions3D (a WALKER: ground detection, step-up ramps, ceiling).
// A flyer is a different question — it has no feet on the ground and collides with the tops
// AND undersides of geometry — so it gets its own resolver. But the per-SHAPE push-out geometry
// (box / OBB / CYLINDER) now lives HERE, in the one collision file, for EVERY movable body.
//
// This exists because it DIDN'T: the Drone Pilot's drone hand-rolled its own push-out in
// abilities.js, and that copy handled boxes and OBBs but silently OMITTED cylinders — so the
// drone flew straight through Tower.json's radius-12 pillars. A copy doesn't have to drift to be
// wrong; it can omit a whole collider category the engine already handles (crew Std 6). The fix
// is not "add a cylinder branch to the copy" — it is to delete the copy and move the drone onto
// the shared path, so the next flyer cannot be born missing a shape.
//
// A volumetric body is an upright box of half-extents (radius, halfHeight, radius) centred on
// `body.position`. Push-out is pure minimum-penetration in 3D — symmetric in Y, unlike the
// walker. If `body.velocity` is present the component along each push is zeroed, so the body
// STOPS on contact instead of grinding the rest of the frame's motion into the wall. An optional
// `body.floorY` clamps the body above a hover plane (a floor is just a horizontal plane it can't
// cross) — kept here so a flyer doesn't own a second private copy of the clamp either.
//
//   body: { position:{x,y,z}, radius, halfHeight, velocity?:{x,y,z}, floorY?:number }
function resolveVolumeCollisions3D(body, colliders) {
  var pos = body.position;
  var vel = body.velocity || null;
  var radius = body.radius || PLAYER_RADIUS;
  var halfH = (typeof body.halfHeight === 'number') ? body.halfHeight : 0.2;

  if (typeof body.floorY === 'number' && pos.y < body.floorY) {
    pos.y = body.floorY;
    if (vel && vel.y < 0) vel.y = 0;
  }

  if (!colliders || colliders.length === 0) return;

  for (var pass = 0; pass < 3; pass++) {
    var resolved = false;
    for (var i = 0; i < colliders.length; i++) {
      var col = colliders[i];
      if (!col) continue;

      var bodyBottom = pos.y - halfH;
      var bodyTop = pos.y + halfH;

      // --- Cylinder: radial (XZ) when inside the pillar's height, cap push only over an end ---
      if (col.isCylinder) {
        if (bodyTop <= col.min.y || bodyBottom >= col.max.y) continue;
        var cyl = _cylinderRadialXZ(pos.x, pos.z, col, radius);   // shared radial geometry
        if (cyl.dist >= cyl.minDist) continue;
        // Which way out? Push RADIALLY whenever the body's centre is within the pillar's [min.y,max.y]
        // — a flyer beside a pillar leaves out the side. Only push over a CAP (up/down) once the centre
        // has cleared the top/bottom (landing on / passing under an end). Pure min-penetration would
        // shove a mid-height body DOWN through the floor whenever a tall pillar's base is the nearest
        // face — a nonsense exit a swept flyer never asks for but a deep embed would.
        if (pos.y >= col.max.y) {
          pos.y += (col.max.y - bodyBottom); if (vel && vel.y < 0) vel.y = 0;   // rest on the top cap
        } else if (pos.y <= col.min.y) {
          pos.y -= (bodyTop - col.min.y); if (vel && vel.y > 0) vel.y = 0;      // clear the bottom cap
        } else if (cyl.dist < 1e-6) {
          pos.x += cyl.penetration; if (vel) vel.x = 0;                          // dead-centre degenerate
        } else {
          var nx = cyl.dx / cyl.dist, nz = cyl.dz / cyl.dist;
          pos.x += nx * cyl.penetration;
          pos.z += nz * cyl.penetration;
          if (vel) { var vr = vel.x * nx + vel.z * nz; vel.x -= vr * nx; vel.z -= vr * nz; }
        }
        resolved = true;
        continue;
      }

      // --- OBB: min-penetration in the collider's local frame ---
      if (col.isOBB) {
        var oloc = _obbToLocalXZ(pos.x, pos.z, col);   // shared world->local rotation
        var olx = oloc.x, olz = oloc.z;
        var ody = pos.y - col.centerY;
        var olapX = (col.halfW + radius) - Math.abs(olx);
        var olapY = (col.halfH + halfH) - Math.abs(ody);
        var olapZ = (col.halfD + radius) - Math.abs(olz);
        if (olapX <= 0 || olapY <= 0 || olapZ <= 0) continue;
        if (olapX <= olapY && olapX <= olapZ) {
          var pushX = (olx > 0 ? olapX : -olapX);
          _applyOBBWorldPush(pos, pushX, 0, col);      // shared local->world push
          if (vel) { var dvx = vel.x * col.cos + vel.z * col.sin; vel.x -= dvx * col.cos; vel.z -= dvx * col.sin; }
        } else if (olapY <= olapX && olapY <= olapZ) {
          pos.y += (ody > 0 ? olapY : -olapY);
          if (vel) vel.y = 0;
        } else {
          var pushZ = (olz > 0 ? olapZ : -olapZ);
          _applyOBBWorldPush(pos, 0, pushZ, col);       // shared local->world push
          if (vel) { var dvz = vel.x * (-col.sin) + vel.z * col.cos; vel.x -= dvz * (-col.sin); vel.z -= dvz * col.cos; }
        }
        resolved = true;
        continue;
      }

      // --- AABB (Box3 .min/.max, or legacy center+half-extents) ---
      var cx, cy, cz, chw, chh, chd;
      if (col.min && col.max && typeof col.min.x === 'number') {
        cx = (col.min.x + col.max.x) / 2; cy = (col.min.y + col.max.y) / 2; cz = (col.min.z + col.max.z) / 2;
        chw = (col.max.x - col.min.x) / 2; chh = (col.max.y - col.min.y) / 2; chd = (col.max.z - col.min.z) / 2;
      } else if (typeof col.halfW === 'number') {
        cx = col.x || 0; cy = col.y || 0; cz = col.z || 0;
        chw = col.halfW; chh = col.halfH; chd = col.halfD;
      } else continue;
      var ddx = pos.x - cx, ddy = pos.y - cy, ddz = pos.z - cz;
      var overlapX = (chw + radius) - Math.abs(ddx);
      var overlapY = (chh + halfH) - Math.abs(ddy);
      var overlapZ = (chd + radius) - Math.abs(ddz);
      if (overlapX <= 0 || overlapY <= 0 || overlapZ <= 0) continue;
      if (overlapX <= overlapY && overlapX <= overlapZ) {
        pos.x += (ddx > 0 ? overlapX : -overlapX); if (vel) vel.x = 0;
      } else if (overlapY <= overlapX && overlapY <= overlapZ) {
        pos.y += (ddy > 0 ? overlapY : -overlapY); if (vel) vel.y = 0;
      } else {
        pos.z += (ddz > 0 ? overlapZ : -overlapZ); if (vel) vel.z = 0;
      }
      resolved = true;
    }
    if (!resolved) break;
  }
}

// Substepped mover for a VOLUMETRIC, NON-PLAYER body (the drone; any future flyer / deployable
// that owns its own y). Integrates body.velocity over dt, sweeping in sub-steps no longer than
// half the body radius and resolving after each — so a fast flyer cannot tunnel through a wall
// between frames (the 3D form of the dash tunnel). Re-reads body.velocity every sub-step because
// the resolver zeroes the component it pushes against: the body stops ON contact, it does not
// grind the rest of the frame's motion into the wall.
//
// REFUSES A PLAYER, mirroring moveWithCollisions / movePlayerWithCollisions. A player walks — it
// needs ground detection and step-up (updateFullPhysics / movePlayerWithCollisions) — and flying
// one with this mover would ignore every ground rule. The drone reimplemented collision precisely
// because a shared flyer path did not exist; now that it does, handing it a player is made
// unwritable rather than merely discouraged (crew Std 8).
function moveVolumeWithCollisions(body, dt, arena) {
  if (body && body.isPlayerBody === true) {
    throw new Error(
      'moveVolumeWithCollisions() was handed a player body. A player walks (ground detection, ' +
      'step-up) and must use movePlayerWithCollisions / updateFullPhysics, not the volumetric flyer mover.'
    );
  }
  var vel = body && body.velocity;
  if (!vel) return;
  var colliders = (arena && Array.isArray(arena.colliders)) ? arena.colliders : [];
  var radius = body.radius || PLAYER_RADIUS;
  var speed = Math.sqrt(vel.x * vel.x + vel.y * vel.y + vel.z * vel.z);
  var maxStep = Math.max(0.05, radius * 0.5);
  var steps = Math.min(32, Math.max(1, Math.ceil((speed * dt) / maxStep)));
  var subDt = dt / steps;
  for (var i = 0; i < steps; i++) {
    body.position.x += vel.x * subDt;
    body.position.y += vel.y * subDt;
    body.position.z += vel.z * subDt;
    resolveVolumeCollisions3D(body, colliders);
  }
}

// Expose functions and constants globally
window.GROUND_Y = GROUND_Y;
window.GRAVITY = GRAVITY;
window.JUMP_VELOCITY = JUMP_VELOCITY;
window.EYE_HEIGHT = EYE_HEIGHT;
window.MAX_STEP_HEIGHT = MAX_STEP_HEIGHT;
window.getGroundHeight = getGroundHeight;
window.resolveCollisions2D = resolveCollisions2D;
window.resolveCollisions3D = resolveCollisions3D;
window.updateFullPhysics = updateFullPhysics;
window.hasBlockingBetween = hasBlockingBetween;
window.getArenaBounds = getArenaBounds;
window.clampToArenaBounds = clampToArenaBounds;
// The ONE authoritative player radius. Spawn allocators / map validators: do NOT copy this
// number — call isPointClear() and let the engine answer, so you can never drift from it.
window.PLAYER_RADIUS = PLAYER_RADIUS;
window.isPointClear = isPointClear;

// Node: `const physics = require('./physics.js')` gives the same surface as `window` does in the
// browser — one engine, one set of numbers, for the game AND its validators. Browser: no-op.
if (typeof module !== 'undefined' && module.exports) module.exports = window;
// Ability-driven displacement MUST go through one of these rather than writing position
// directly, or it bypasses collision and tunnels through walls at high speed / low framerate.
//
// Moving a PLAYER or a bot (dash, grapple pull, knockback)? -> movePlayerWithCollisions.
// Moving anything else (a deployable, a projectile body)?   -> moveWithCollisions, and set
//   its y yourself. moveWithCollisions will not guess an eye height on your behalf.
window.movePlayerWithCollisions = movePlayerWithCollisions;
window.moveWithCollisions = moveWithCollisions;
// Volumetric flyer/deployable collision — the ONE path for a body that owns its own y
// (the Drone Pilot's drone; any future flyer). Honours box, OBB AND cylinder colliders,
// substepped so it cannot tunnel. Moving anything volumetric? -> moveVolumeWithCollisions.
window.resolveVolumeCollisions3D = resolveVolumeCollisions3D;
window.moveVolumeWithCollisions = moveVolumeWithCollisions;
// Exported for tests: the collision decision function, pure over a plain state object.
window.pickPushAxis = pickPushAxis;
