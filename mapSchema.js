/**
 * mapSchema.js — Pure-data map validation. ZERO Three.js dependency.
 *
 * WHY THIS FILE EXISTS
 * The map format is the contract between the editor (writer) and the game
 * (reader), and nothing validated it. Bad maps shipped: Arena.json carried an
 * empty `spawns.ctf` and Tower.json an empty `spawns.ffa`, which made the game
 * fall back to hardcoded spawn points that sit INSIDE solid geometry. Players
 * spawned in a wall. See .agent-hub/tasks/archive/2026-07-13/task-044-result.md.
 *
 * The fix has to be checkable without a browser, so this module is deliberately
 * pure arithmetic: no THREE, no DOM, no window. That lets validate.js require()
 * it and check every map in maps/ during --tier1 (<1s, no Puppeteer).
 *
 * It is the single source of truth for two things:
 *   1. normalizeSpawns()  — mapFormat.js delegates to it (was duplicated logic)
 *   2. collidersForObject() — a pure port of mapFormat.js computeColliderForMesh
 *
 * ── THE COUPLING THAT MATTERS ──────────────────────────────────────────────
 * collidersForObject() must stay in agreement with mapFormat.js's
 * computeColliderForMesh() + buildArenaFromMap()'s mesh placement. If they
 * drift, this validator LIES — it would pass a map whose spawns are actually
 * inside geometry, which is the exact bug it exists to prevent.
 * validate.js tier-2 cross-checks the two implementations against each other in
 * a real browser (checkColliderParity) precisely so drift cannot go unnoticed.
 * If you change collider math in mapFormat.js, change it here too.
 *
 * Isolation: IIFE, dual-exported to `window.MapSchema` (browser) and
 * `module.exports` (Node), per the project's module convention.
 */
(function () {
  'use strict';

  // Mirrors physics.js / the real entities. Kept as literals because this module
  // must load in Node, where physics.js (a browser IIFE) cannot.
  //
  // These are NOT free parameters — they are a copy of the engine's, and if they
  // drift this validator silently starts certifying broken maps. validate.js
  // tier-2 asserts each one against the LIVE engine value (checkConstantParity).
  var GROUND_Y = -1;         // physics.js:40
  var EYE_HEIGHT = 2.0;      // physics.js:43
  var MAX_STEP_HEIGHT = 0.3; // physics.js:44

  // The player's collision radius. The authority is the ENTITY, not physics.js:
  // player.js:68 (`this.radius = opts.radius || 0.5`), aiOpponent.js:59,
  // trainingBot.js:52, modeFFA.js:21 — every real entity is 0.5.
  //
  // The `|| 0.3` fallback in physics.js:204 NEVER FIRES (state is always a Player,
  // and every Player sets a radius). An earlier version of this file copied that
  // 0.3, which made the validator model the map editor's debug fly-camera
  // (resolveCollisions2D, the only 0.3 caller in the repo) instead of the player —
  // leaving a 0.2m ring around every collider where a spawn PASSED tier-1 while the
  // engine considered the player embedded and teleported them on the first tick.
  // A validator that certifies the bug it exists to catch is worse than none.
  var PLAYER_RADIUS = 0.5;

  var KNOWN_TYPES = ['box', 'cylinder', 'halfCylinder', 'sphere', 'ramp', 'wedge', 'lshape', 'arch'];
  var KNOWN_MODES = ['ffa', 'tdm', 'ctf'];

  // Two spawns closer than this are effectively the same point — players
  // materialise inside one another. This is the "players spawned in the same
  // spawn" failure the operator hit in live play.
  var MIN_SPAWN_SEPARATION = 2.0;
  // Below this, spawns are legal but make for a poor match (everyone lands in one
  // corner). A warning, not an error — it is a design call, not a defect.
  var GOOD_SPAWN_SEPARATION = 8.0;

  var _letterToTeam = { A: 1, B: 2, C: 3, D: 4 };

  function _convertTeamToNumber(team) {
    if (typeof team === 'number') return team;
    if (typeof team === 'string' && _letterToTeam[team]) return _letterToTeam[team];
    return 0;
  }

  function isFiniteNum(n) {
    return typeof n === 'number' && isFinite(n);
  }

  function isVec3(a) {
    return Array.isArray(a) && a.length >= 3 && isFiniteNum(a[0]) && isFiniteNum(a[1]) && isFiniteNum(a[2]);
  }

  // Normalise ONE spawn. Copies the entry and overrides only `team` — it must
  // PRESERVE every other key.
  //
  // Spawns are not just {id, position, team}: the editor also writes mirrorPairId,
  // mirrorAxis, quadGroupId and quadRole (mapEditor.js:1103-1109). An earlier
  // version of this function rebuilt the object from those three fields and
  // silently dropped the rest — and because the editor normalises on LOAD and
  // writes on SAVE, simply opening Tower.json and saving it permanently destroyed
  // its mirror links. Undo/redo re-normalises too, so one Ctrl+Z did it in a clean
  // session. Copy first, override second.
  function _normSpawn(sp) {
    var out = {};
    for (var k in sp) {
      if (Object.prototype.hasOwnProperty.call(sp, k)) out[k] = sp[k];
    }
    out.team = _convertTeamToNumber(sp.team);
    return out;
  }

  // ── normalizeSpawns — canonical per-mode spawn shape ──
  // Single source of truth. mapFormat.js delegates its window.normalizeSpawns
  // here so the browser and the validator can never disagree about what a
  // map's spawns actually are.
  function normalizeSpawns(spawns) {
    if (!spawns) return { ffa: [] };

    // Current format: bare array -> treat as ffa
    if (Array.isArray(spawns)) {
      var converted = [];
      for (var i = 0; i < spawns.length; i++) {
        var sp = spawns[i];
        converted.push(_normSpawn(sp));
      }
      return { ffa: converted };
    }

    var keys = Object.keys(spawns);
    if (keys.length === 0) return { ffa: [] };

    // Ancient format: { A: [x,y,z], B: [...] }
    if (/^[A-Z]$/.test(keys[0])) {
      var arr = [];
      var id = 1;
      for (var k = 0; k < keys.length; k++) {
        arr.push({
          id: 'spawn_' + id++,
          position: (spawns[keys[k]] || []).slice(),
          team: _letterToTeam[keys[k]] || 0
        });
      }
      return { ffa: arr };
    }

    // Per-mode format. Two corrections vs. the old inline version:
    //
    //  1. Convert letter teams here too. The old code returned this branch
    //     untouched, so a legacy 'A'/'B' team survived into the game and failed
    //     every numeric team comparison.
    //
    //  2. DROP empty mode arrays. A mode with zero spawns is not a supported
    //     mode, and callers derive the lobby's mode list from
    //     Object.keys(normalizeSpawns(...)) — so a phantom `ctf: []` was being
    //     advertised as playable, then resolved to hardcoded spawns inside a
    //     wall. Dropping it here fixes every consumer at once rather than
    //     asking each one to remember to check .length.
    var out = {};
    for (var m = 0; m < keys.length; m++) {
      var mode = keys[m];
      var list = spawns[mode];
      if (!Array.isArray(list) || list.length === 0) continue;
      var normed = [];
      for (var s = 0; s < list.length; s++) {
        var e = list[s];
        if (!e) continue;
        normed.push(_normSpawn(e));   // copies mirrorPairId / quadGroupId / etc.
      }
      if (normed.length) out[mode] = normed;
    }
    return out;
  }

  // ── Pure collider derivation ──
  // Port of mapFormat.js computeColliderForMesh() + buildArenaFromMap()'s mesh
  // placement, with THREE replaced by arithmetic.
  //
  // Three.js composes local->world as T * R * S, and Box3.setFromObject() takes
  // the AABB of the *rotated* geometry. So for each sub-box we: apply the mirror
  // scale to its local centre, rotate the centre about Y, translate by the mesh
  // origin, and expand the half-extents by the standard rotated-AABB formula:
  //     hx' = hx*|cos| + hz*|sin|
  //     hz' = hx*|sin| + hz*|cos|
  // That reproduces setFromObject exactly for box sub-colliders.

  function _aabb(cx, cy, cz, hx, hy, hz) {
    return {
      min: { x: cx - hx, y: cy - hy, z: cz - hz },
      max: { x: cx + hx, y: cy + hy, z: cz + hz }
    };
  }

  // Place a local sub-box (centre + half-extents, in mesh space) into world space.
  function _placeSubBox(local, mesh) {
    var cx = local.cx, cy = local.cy, cz = local.cz;

    // Mirror flip (mesh.scale.x/z = -1) is applied before rotation.
    if (mesh.flipX) cx = -cx;
    if (mesh.flipZ) cz = -cz;

    var cos = Math.cos(mesh.rotY), sin = Math.sin(mesh.rotY);
    var wx = cx * cos + cz * sin;
    var wz = -cx * sin + cz * cos;

    var ac = Math.abs(cos), as = Math.abs(sin);
    var hx = local.hx * ac + local.hz * as;
    var hz = local.hx * as + local.hz * ac;

    return _aabb(mesh.x + wx, mesh.y + cy, mesh.z + wz, hx, local.hy, hz);
  }

  /**
   * Colliders for one map object, in world space.
   * Returns an array of AABBs ({min,max}) and/or radial cylinders
   * ({isCylinder, centerX, centerZ, radius, min:{y}, max:{y}}).
   * Returns [] for an object too malformed to place (validateMap reports it).
   */
  function collidersForObject(obj) {
    if (!obj || !isVec3(obj.position)) return [];

    var type = obj.type === 'halfCylinder' ? 'cylinder' : obj.type;  // legacy alias
    var px = obj.position[0], pz = obj.position[2];
    var yOff = obj.position[1] || 0;
    var rotY = ((obj.rotation || 0) * Math.PI) / 180;
    var flipX = !!(obj.mirrorFlip && obj.mirrorAxis === 'x');
    var flipZ = !!(obj.mirrorFlip && obj.mirrorAxis === 'z');

    var size = obj.size;
    var hasSize = isVec3(size);

    if (type === 'cylinder') {
      var r = obj.radius || 1.5, h = obj.height || 3.0;
      var meshY = GROUND_Y + h / 2 + yOff;
      return [{
        isCylinder: true,
        centerX: px,
        centerZ: pz,
        radius: r,
        min: { y: meshY - h / 2 },
        max: { y: meshY + h / 2 }
      }];
    }

    if (type === 'sphere') {
      var sr = obj.radius || 1.5;
      var sMeshY = GROUND_Y + sr + yOff;
      return [_aabb(px, sMeshY, pz, sr, sr, sr)];
    }

    if (!hasSize) return [];

    var sx = size[0], sy = size[1], sz = size[2];

    if (type === 'box') {
      var bMeshY = GROUND_Y + sy / 2 + yOff;
      var mesh = { x: px, y: bMeshY, z: pz, rotY: rotY, flipX: flipX, flipZ: flipZ };
      return [_placeSubBox({ cx: 0, cy: 0, cz: 0, hx: sx / 2, hy: sy / 2, hz: sz / 2 }, mesh)];
    }

    // ramp / wedge / lshape / arch all sit with the mesh origin ON the ground.
    var gMesh = { x: px, y: GROUND_Y + yOff, z: pz, rotY: rotY, flipX: flipX, flipZ: flipZ };

    if (type === 'ramp' || type === 'wedge') {
      // Staircase approximation — must match computeColliderForMesh exactly.
      var out = [];
      var N = Math.max(5, Math.ceil(sy / MAX_STEP_HEIGHT));
      for (var i = 0; i < N; i++) {
        var stepHeight = (sy * (N - i - 1)) / N;
        if (stepHeight < 0.05) continue;
        var stepDepth = sz / N;
        // helper: BoxGeometry(stepDepth, stepHeight, sx) at
        //         (-sz/2 + sz*i/N + stepDepth/2, stepHeight/2, 0)
        out.push(_placeSubBox({
          cx: -sz / 2 + (sz * i) / N + stepDepth / 2,
          cy: stepHeight / 2,
          cz: 0,
          hx: stepDepth / 2,
          hy: stepHeight / 2,
          hz: sx / 2
        }, gMesh));
      }
      return out;
    }

    if (type === 'lshape') {
      var lt = obj.thickness || 1.0;
      var legs = [];
      // Bottom horizontal leg: Box(sx, sy, lt) at (0, sy/2, sz/2 - lt/2)
      legs.push(_placeSubBox({
        cx: 0, cy: sy / 2, cz: sz / 2 - lt / 2,
        hx: sx / 2, hy: sy / 2, hz: lt / 2
      }, gMesh));
      // Left vertical leg: Box(lt, sy, sz - lt) at (-sx/2 + lt/2, sy/2, -lt/2)
      legs.push(_placeSubBox({
        cx: -sx / 2 + lt / 2, cy: sy / 2, cz: -lt / 2,
        hx: lt / 2, hy: sy / 2, hz: (sz - lt) / 2
      }, gMesh));
      return legs;
    }

    if (type === 'arch') {
      var openW = sx * 0.6;
      var openH = (obj.thickness != null) ? Math.max(0.5, sy - obj.thickness) : sy * 0.65;
      var pillarW = (sx - openW) / 2;
      var parts = [];
      // Left + right pillars, full height
      parts.push(_placeSubBox({
        cx: -sx / 2 + pillarW / 2, cy: sy / 2, cz: 0,
        hx: pillarW / 2, hy: sy / 2, hz: sz / 2
      }, gMesh));
      parts.push(_placeSubBox({
        cx: sx / 2 - pillarW / 2, cy: sy / 2, cz: 0,
        hx: pillarW / 2, hy: sy / 2, hz: sz / 2
      }, gMesh));
      // Top lintel above the opening
      var lintelH = sy - openH;
      if (lintelH > 0.05) {
        parts.push(_placeSubBox({
          cx: 0, cy: openH + lintelH / 2, cz: 0,
          hx: openW / 2, hy: lintelH / 2, hz: sz / 2
        }, gMesh));
      }
      return parts;
    }

    return [];
  }

  /** Perimeter wall colliders — mirrors buildArenaFromMap (0.5 thick, 9999 tall). */
  function perimeterColliders(arena) {
    var halfW = (arena.width || 60) / 2;
    var halfL = (arena.length || 90) / 2;
    var TOP = GROUND_Y + 9999;
    function wall(x, z, sx, sz) {
      return {
        min: { x: x - sx / 2, y: GROUND_Y, z: z - sz / 2 },
        max: { x: x + sx / 2, y: TOP, z: z + sz / 2 }
      };
    }
    return [
      wall(0, -halfL, halfW * 2, 0.5),
      wall(0, halfL, halfW * 2, 0.5),
      wall(-halfW, 0, 0.5, halfL * 2),
      wall(halfW, 0, 0.5, halfL * 2)
    ];
  }

  /**
   * True when a player spawning at (x, z, feetY) is embedded in `collider` —
   * i.e. resolveCollisions3D would push them out on the very first tick.
   *
   * This mirrors physics.js resolveCollisions3D (the function that actually moves
   * players) predicate-for-predicate. It deliberately does NOT mirror
   * resolveCollisions2D, which is the map editor's debug fly-camera and is the
   * wrong subject — porting that one is what produced the 0.3-radius bug above.
   *
   * A freshly-spawned Player has grounded === true (player.js:65), so the engine's
   * ySkipTol is MAX_STEP_HEIGHT, not the airborne 0.1. That matters: with 0.1, a
   * legitimate spawn beside a low ramp step is a false positive — and Arena.json
   * has 20 ramps.
   *
   * validate.js tier-2 asserts this predicate against a REAL resolveCollisions3D
   * pass for every spawn in every map (checkPredicateParity), so it is checked
   * against the engine rather than against its own assumptions.
   */
  function spawnInsideCollider(x, z, feetY, collider) {
    var headY = feetY + EYE_HEIGHT;
    var ySkipTol = MAX_STEP_HEIGHT;   // a spawning player is grounded

    // Standing on top of it — the engine skips these and lets ground detection
    // handle them, so they are not "inside geometry".
    if (feetY + ySkipTol >= collider.max.y) return false;

    // Vertical overlap (physics.js:314 / :221 — strict, on headY/feetY).
    if (headY <= collider.min.y || feetY >= collider.max.y) return false;

    if (collider.isCylinder) {
      var dx = x - collider.centerX;
      var dz = z - collider.centerZ;
      return Math.sqrt(dx * dx + dz * dz) < collider.radius + PLAYER_RADIUS;
    }

    // AABB expanded by the player radius (physics.js:306-313). Strict inequalities
    // exactly as the engine writes them: `if (x <= bMinX || x >= bMaxX) continue`.
    return (
      x > collider.min.x - PLAYER_RADIUS && x < collider.max.x + PLAYER_RADIUS &&
      z > collider.min.z - PLAYER_RADIUS && z < collider.max.z + PLAYER_RADIUS
    );
  }

  /**
   * validateMap(mapData, opts) -> { errors: [...], warnings: [...] }
   * Each entry: { code, message, mode?, spawnId?, objectId? }
   *
   * opts.targetPlayers — optional; warn when a mode cannot seat this many
   *   players (the project is aiming at 6-8 player arenas). Detection only:
   *   authoring the extra spawn points is a separate task.
   */
  function validateMap(mapData, opts) {
    opts = opts || {};
    var errors = [];
    var warnings = [];

    function err(code, message, extra) {
      var e = { code: code, message: message };
      if (extra) for (var k in extra) e[k] = extra[k];
      errors.push(e);
    }
    function warn(code, message, extra) {
      var w = { code: code, message: message };
      if (extra) for (var k in extra) w[k] = extra[k];
      warnings.push(w);
    }

    if (!mapData || typeof mapData !== 'object') {
      err('map.malformed', 'Map data is not an object');
      return { errors: errors, warnings: warnings };
    }

    if (typeof mapData.name !== 'string' || !mapData.name) {
      err('map.name', 'Missing required field: name');
    }

    // ── Arena ──
    var arena = mapData.arena;
    if (!arena || typeof arena !== 'object') {
      err('arena.missing', 'Missing arena block');
      return { errors: errors, warnings: warnings };  // nothing else is meaningful
    }
    if (!isFiniteNum(arena.width) || arena.width <= 0) {
      err('arena.width', 'arena.width must be a positive number');
    }
    if (!isFiniteNum(arena.length) || arena.length <= 0) {
      err('arena.length', 'arena.length must be a positive number');
    }
    if (errors.length) return { errors: errors, warnings: warnings };

    var halfW = arena.width / 2;
    var halfL = arena.length / 2;

    // ── Objects ──
    var objects = mapData.objects;
    if (!Array.isArray(objects)) {
      err('objects.missing', 'Missing objects array');
      objects = [];
    }

    var seenIds = Object.create(null);   // NOT {} — an id of "constructor"/"toString" is truthy via Object.prototype
    var colliders = perimeterColliders(arena);
    var colliderOwner = [];   // parallel array: which object each collider came from
    for (var w0 = 0; w0 < colliders.length; w0++) colliderOwner.push('<perimeter wall>');

    for (var i = 0; i < objects.length; i++) {
      var obj = objects[i];
      var label = (obj && obj.id) ? obj.id : ('objects[' + i + ']');

      if (!obj || typeof obj !== 'object') {
        err('object.malformed', label + ' is not an object', { objectId: label });
        continue;
      }
      if (obj.id == null) {
        err('object.id.missing', label + ' has no id', { objectId: label });
      } else if (seenIds[obj.id]) {
        err('object.id.duplicate', 'Duplicate object id: ' + obj.id, { objectId: obj.id });
      } else {
        seenIds[obj.id] = true;
      }

      if (KNOWN_TYPES.indexOf(obj.type) === -1) {
        // buildArenaFromMap silently drops these — the object is invisible,
        // non-colliding and unselectable, yet still saved back out.
        err('object.type.unknown', label + ' has unknown type "' + obj.type +
          '" (known: ' + KNOWN_TYPES.join(', ') + ')', { objectId: label });
        continue;
      }

      if (!isVec3(obj.position)) {
        err('object.position', label + ' position must be 3 finite numbers', { objectId: label });
        continue;
      }

      var needsSize = ['box', 'ramp', 'wedge', 'lshape', 'arch'].indexOf(obj.type) !== -1;
      if (needsSize) {
        if (!isVec3(obj.size)) {
          err('object.size', label + ' (' + obj.type + ') size must be 3 finite numbers', { objectId: label });
          continue;
        }
        if (obj.size[0] <= 0 || obj.size[1] <= 0 || obj.size[2] <= 0) {
          err('object.size.nonpositive', label + ' size must be positive on every axis', { objectId: label });
          continue;
        }
      }
      var isRound = obj.type === 'cylinder' || obj.type === 'halfCylinder' || obj.type === 'sphere';
      if (isRound && obj.radius != null && (!isFiniteNum(obj.radius) || obj.radius <= 0)) {
        err('object.radius', label + ' radius must be a positive number', { objectId: label });
        continue;
      }

      var objColliders = collidersForObject(obj);
      for (var c = 0; c < objColliders.length; c++) {
        colliders.push(objColliders[c]);
        colliderOwner.push(label);
      }
    }

    // ── Spawns ──
    var rawSpawns = mapData.spawns;
    if (!rawSpawns || typeof rawSpawns !== 'object' || Object.keys(rawSpawns).length === 0) {
      err('spawns.missing', 'Missing spawns, or spawns has no modes');
      return { errors: errors, warnings: warnings };
    }

    // Empty mode arrays are the headline bug: [] is truthy, so getMapSpawnsForMode
    // returned it and the game fell back to hardcoded spawns inside geometry.
    if (!Array.isArray(rawSpawns)) {
      var rawKeys = Object.keys(rawSpawns);
      for (var rk = 0; rk < rawKeys.length; rk++) {
        var rmode = rawKeys[rk];
        var rlist = rawSpawns[rmode];
        if (!Array.isArray(rlist)) {
          err('spawns.mode.malformed', 'spawns.' + rmode + ' must be an array', { mode: rmode });
        } else if (rlist.length === 0) {
          err('spawns.mode.empty', 'spawns.' + rmode + ' is an empty array — remove the mode key ' +
            'or add spawn points. An empty array makes the game fall back to hardcoded spawns ' +
            'that can sit inside geometry.', { mode: rmode });
        }
        if (KNOWN_MODES.indexOf(rmode) === -1) {
          warn('spawns.mode.unknown', 'spawns.' + rmode + ' is not a known mode (' +
            KNOWN_MODES.join(', ') + ')', { mode: rmode });
        }
      }
    }

    var byMode = normalizeSpawns(rawSpawns);
    var modes = Object.keys(byMode);
    var modesWithSpawns = modes.filter(function (m) {
      return Array.isArray(byMode[m]) && byMode[m].length > 0;
    });

    // supportedModes must be a subset of modes that actually have spawns.
    if (mapData.supportedModes != null) {
      if (!Array.isArray(mapData.supportedModes)) {
        err('supportedModes.malformed', 'supportedModes must be an array');
      } else {
        for (var sm = 0; sm < mapData.supportedModes.length; sm++) {
          var declared = mapData.supportedModes[sm];
          if (modesWithSpawns.indexOf(declared) === -1) {
            err('supportedModes.unbacked', 'supportedModes declares "' + declared +
              '" but that mode has no spawns', { mode: declared });
          }
        }
      }
    }

    // Declared player count must be seatable.
    var declaredMax = isFiniteNum(mapData.maxPlayers) ? mapData.maxPlayers : null;

    for (var mi = 0; mi < modes.length; mi++) {
      var mode = modes[mi];
      var list = byMode[mode];
      if (!Array.isArray(list) || list.length === 0) continue;   // already reported

      var seenSpawnIds = Object.create(null);   // NOT {} — see seenIds above
      for (var si = 0; si < list.length; si++) {
        var sp = list[si];
        var sLabel = (sp && sp.id) ? sp.id : (mode + '[' + si + ']');

        if (!sp || !isVec3(sp.position)) {
          err('spawn.position', 'Spawn ' + sLabel + ' (' + mode +
            ') position must be 3 finite numbers', { mode: mode, spawnId: sLabel });
          continue;
        }
        if (sp.id != null) {
          if (seenSpawnIds[sp.id]) {
            err('spawn.id.duplicate', 'Duplicate spawn id "' + sp.id + '" in mode ' + mode,
              { mode: mode, spawnId: sp.id });
          }
          seenSpawnIds[sp.id] = true;
        }

        var sx = sp.position[0], sy = sp.position[1] || 0, sz = sp.position[2];

        // Below the floor.
        if (sy < 0) {
          err('spawn.below_ground', 'Spawn ' + sLabel + ' (' + mode + ') has a negative Y offset (' +
            sy + ') — it is below the floor at GROUND_Y', { mode: mode, spawnId: sLabel });
        }

        // Outside the arena footprint entirely.
        if (Math.abs(sx) > halfW || Math.abs(sz) > halfL) {
          err('spawn.out_of_bounds', 'Spawn ' + sLabel + ' (' + mode + ') at [' + sx + ', ' + sz +
            '] is outside the arena bounds (+/-' + halfW + ' x +/-' + halfL + ')',
            { mode: mode, spawnId: sLabel });
          continue;   // the perimeter-wall check below would be redundant noise
        }

        // Inside solid geometry (or buried in a perimeter wall).
        var feetY = GROUND_Y + sy;
        for (var ci = 0; ci < colliders.length; ci++) {
          if (spawnInsideCollider(sx, sz, feetY, colliders[ci])) {
            err('spawn.inside_geometry', 'Spawn ' + sLabel + ' (' + mode + ') at [' + sx + ', ' + sz +
              '] is inside ' + colliderOwner[ci] + ' — a player spawning here is embedded in solid geometry',
              { mode: mode, spawnId: sLabel, objectId: colliderOwner[ci] });
            break;   // one report per spawn is enough
          }
        }
      }

      // Spawn-vs-spawn proximity. Two players assigned to spawns this close
      // materialise inside each other.
      for (var ai = 0; ai < list.length; ai++) {
        for (var bi = ai + 1; bi < list.length; bi++) {
          var a = list[ai], b = list[bi];
          if (!a || !b || !isVec3(a.position) || !isVec3(b.position)) continue;
          var ddx = a.position[0] - b.position[0];
          var ddz = a.position[2] - b.position[2];
          var sdist = Math.sqrt(ddx * ddx + ddz * ddz);
          var aL = a.id || (mode + '[' + ai + ']');
          var bL = b.id || (mode + '[' + bi + ']');
          if (sdist < MIN_SPAWN_SEPARATION) {
            err('spawn.stacked', 'Spawns ' + aL + ' and ' + bL + ' (' + mode + ') are ' +
              sdist.toFixed(2) + ' apart — players would spawn inside one another',
              { mode: mode, spawnId: aL });
          } else if (sdist < GOOD_SPAWN_SEPARATION) {
            warn('spawn.crowded', 'Spawns ' + aL + ' and ' + bL + ' (' + mode + ') are only ' +
              sdist.toFixed(1) + ' apart', { mode: mode, spawnId: aL });
          }
        }
      }

      // Seating capacity.
      if (declaredMax != null && list.length < declaredMax) {
        err('spawns.below_declared_max', 'Mode ' + mode + ' has ' + list.length + ' spawn(s) but the map ' +
          'declares maxPlayers=' + declaredMax + ' — players would share spawn points',
          { mode: mode });
      }
      // Only nag about the project's target player count when the map has NOT
      // honestly declared a smaller cap. A 20x20 duel map that says maxPlayers:4
      // and provides 4 spawns is correct, not deficient — warning at correct data
      // only trains people to ignore warnings.
      var declaresHonestly = (declaredMax != null && list.length >= declaredMax);
      if (opts.targetPlayers && !declaresHonestly && list.length < opts.targetPlayers) {
        warn('spawns.below_target', 'Mode ' + mode + ' has only ' + list.length + ' spawn(s) and no ' +
          'declared maxPlayers; ' + opts.targetPlayers + ' players would be assigned round-robin and ' +
          'share spawns. Either add spawns or declare an honest maxPlayers.',
          { mode: mode });
      }
    }

    return { errors: errors, warnings: warnings };
  }

  var MapSchema = {
    validateMap: validateMap,
    normalizeSpawns: normalizeSpawns,
    collidersForObject: collidersForObject,
    perimeterColliders: perimeterColliders,
    spawnInsideCollider: spawnInsideCollider,
    KNOWN_TYPES: KNOWN_TYPES,
    KNOWN_MODES: KNOWN_MODES,
    MIN_SPAWN_SEPARATION: MIN_SPAWN_SEPARATION,
    GOOD_SPAWN_SEPARATION: GOOD_SPAWN_SEPARATION,
    GROUND_Y: GROUND_Y,
    EYE_HEIGHT: EYE_HEIGHT,
    MAX_STEP_HEIGHT: MAX_STEP_HEIGHT,
    PLAYER_RADIUS: PLAYER_RADIUS
  };

  // Dual export: browser (window.*, per project convention) and Node (validate.js).
  if (typeof window !== 'undefined') window.MapSchema = MapSchema;
  if (typeof module !== 'undefined' && module.exports) module.exports = MapSchema;
})();
