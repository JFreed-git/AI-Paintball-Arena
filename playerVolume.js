/**
 * playerVolume.js — THE definition of how much space a player takes up.
 *
 * PURPOSE: One source of truth for the player's body dimensions, and one answer to the
 * question "is this point solid for a player?".
 *
 * WHY THIS FILE EXISTS. The body radius 0.5 used to be declared in FOUR places
 * (player.js, modeFFA.js, aiOpponent.js, trainingBot.js) and physics.js's
 * resolveCollisions3D owns no radius at all — it is parameterised by whatever each caller
 * hands it. So there was nothing to depend on, and every consumer grew its own copy:
 *   - mapSchema.js declared PLAYER_RADIUS 0.3 (the map EDITOR's fly-camera radius) and so
 *     certified spawns as valid that the engine then resolved INSIDE a wall;
 *   - modeFFA's spawn allocator declared its own clearance constants for the same job.
 * Both were "correct" against their own numbers and wrong against the game. A validator
 * that owns a private copy of physics drifts silently the moment someone changes the
 * radius, and then it certifies a wall-spawn while showing green.
 *
 * THE RULE: PIN THE ENGINE, NOT A COPY OF ITS NUMBERS.
 *   - In the browser, where physics.js is loaded, ask the ENGINE whether a point is solid:
 *     `isPointSolidForPlayer()` drops a probe at the point and runs the real
 *     `resolveCollisions3D()`. If the engine pushes the probe out, the point is solid — by
 *     definition, not by coincidence. It inherits every collider type the engine supports
 *     (boxes, cylinders, OBBs) for free, and cannot drift from it.
 *   - In Node (validate.js tier-1: no browser, no THREE), the engine cannot run, so we fall
 *     back to pure arithmetic — but using THESE dimensions, so both paths agree.
 *
 * EXPORTS (browser): window.PlayerVolume, window.PLAYER_RADIUS
 * EXPORTS (node):    module.exports — for validate.js / mapSchema.js
 *
 * DEPENDENCIES: none required. Uses physics.js (resolveCollisions3D) and THREE when they
 * are present; degrades to pure arithmetic when they are not.
 *
 * If you change PLAYER_RADIUS here, every consumer follows without being edited. That is
 * the whole point — see test-player-volume.js, which proves it.
 */

(function () {
  'use strict';

  // ── THE definition. Nothing else may declare these. ──
  var PLAYER_RADIUS = 0.5;   // body radius used by the physics resolver
  var PLAYER_HEIGHT = 2.0;   // feet -> head, the body column
  var FOOT_CLEARANCE = 0.2;  // ignore geometry right at the feet (steps, ramps)

  /**
   * Pure fallback: is `point` inside any collider, for a body of the given dimensions?
   * Used where the engine cannot run (Node/tier-1). Handles the collider shapes physics.js
   * understands: axis-aligned boxes and cylinders.
   *
   * point:     { x, y, z }  — y is the FEET height
   * colliders: [{ min:{x,y,z}, max:{x,y,z} }]  or  [{ isCylinder, centerX, centerZ, radius, min, max }]
   * Both a THREE.Box3 and a plain JSON box satisfy this shape, so no THREE dependency.
   */
  function isPointSolidPure(point, colliders, radius, height) {
    if (!colliders || !colliders.length) return false;
    // Live definition, not a closure snapshot — see the note in isPointSolidForPlayer.
    radius = (typeof radius === 'number') ? radius : api.PLAYER_RADIUS;
    height = (typeof height === 'number') ? height : api.PLAYER_HEIGHT;

    var feetY = point.y;
    var headY = feetY + height;

    for (var i = 0; i < colliders.length; i++) {
      var box = colliders[i];
      if (!box || !box.min || !box.max) continue;

      // Vertical band: the body must actually overlap the collider in Y.
      if (headY <= box.min.y || (feetY + FOOT_CLEARANCE) >= box.max.y) continue;

      if (box.isCylinder) {
        var dx = point.x - box.centerX;
        var dz = point.z - box.centerZ;
        if (Math.sqrt(dx * dx + dz * dz) < (box.radius + radius)) return true;
      } else {
        if (point.x > box.min.x - radius && point.x < box.max.x + radius &&
            point.z > box.min.z - radius && point.z < box.max.z + radius) return true;
      }
    }
    return false;
  }

  /**
   * Is this point solid for a player?
   *
   * In the browser this ASKS THE ENGINE: it puts a probe body at the point and runs the
   * real resolveCollisions3D(). If the engine moved the probe, the engine considers that
   * point solid — so it is not a legal spawn. No physics constants are re-derived here,
   * which is precisely why this cannot drift from the game.
   *
   * Falls back to isPointSolidPure() when physics/THREE are unavailable (Node tier-1).
   */
  function isPointSolidForPlayer(point, colliders, opts) {
    opts = opts || {};
    // Read the radius off the exported api, NOT off the closure variable. If we captured the
    // closure value, the exported PLAYER_RADIUS would be a dead SNAPSHOT — change the
    // definition and this predicate would carry on using the old number, which is the exact
    // drift this module exists to abolish. The definition must be live to be a definition.
    var radius = (typeof opts.radius === 'number') ? opts.radius : api.PLAYER_RADIUS;
    if (!colliders || !colliders.length) return false;

    var hasEngine = (typeof resolveCollisions3D === 'function') ||
                    (typeof window !== 'undefined' && typeof window.resolveCollisions3D === 'function');
    var hasTHREE = (typeof THREE !== 'undefined' && THREE && THREE.Vector3);

    if (hasEngine && hasTHREE) {
      var resolve = (typeof resolveCollisions3D === 'function')
        ? resolveCollisions3D : window.resolveCollisions3D;

      // A probe shaped exactly like a player standing at `point`.
      var probe = {
        position: new THREE.Vector3(point.x, point.y, point.z),
        feetY: point.y,
        verticalVelocity: 0,
        grounded: true,
        radius: radius
      };
      var startX = probe.position.x, startZ = probe.position.z;

      resolve(probe, colliders);

      // If the engine pushed the body out, it was inside something solid.
      var dx = probe.position.x - startX;
      var dz = probe.position.z - startZ;
      return (dx * dx + dz * dz) > 1e-6;
    }

    return isPointSolidPure(point, colliders, radius, api.PLAYER_HEIGHT);
  }

  var api = {
    PLAYER_RADIUS: PLAYER_RADIUS,
    PLAYER_HEIGHT: PLAYER_HEIGHT,
    FOOT_CLEARANCE: FOOT_CLEARANCE,
    isPointSolidForPlayer: isPointSolidForPlayer,
    isPointSolidPure: isPointSolidPure
  };

  // Dual export: browser (window.*, per project convention) and Node (validate.js/mapSchema.js).
  if (typeof window !== 'undefined') {
    window.PlayerVolume = api;
    window.PLAYER_RADIUS = PLAYER_RADIUS;   // canonical; entities read this
    window.PLAYER_HEIGHT = PLAYER_HEIGHT;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
