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
 * The fix has to be checkable without a browser, so this module carries no THREE
 * and no DOM. That lets validate.js require() it and check every map in maps/
 * during --tier1 (<1s, no Puppeteer).
 *
 * ── IT DOES NOT DECIDE WHAT IS SOLID. IT ASKS. ─────────────────────────────
 * "Is a player at (x,z) inside a wall?" is answered by physics.js isPointClear()
 * — the engine that actually moves players. This module owns no player radius, no
 * eye height, no floor constant, and no collision predicate. It used to own all
 * four, and they were wrong, and it certified broken maps while showing green.
 * See the comment on engine() below for the full autopsy.
 *
 * ── THE ONE COPY THAT REMAINS, AND HOW IT IS PINNED ────────────────────────
 * collidersForObject() derives an object's colliders from pure map data. The real
 * builder (mapFormat.js computeColliderForMesh) derives them from a THREE mesh, so
 * it cannot run in Node — this is the one thing that could not be delegated away,
 * and it is therefore the one place this file can still drift from the game.
 *
 * It is not left on trust: validate.js tier-2 (checkColliderParity) builds every
 * arena in a REAL browser through the REAL builder and compares the result to this
 * function, collider for collider. That test is the only thing standing between
 * this file and the class of bug it exists to prevent. Do not weaken it.
 *
 * Isolation: IIFE, dual-exported to `window.MapSchema` (browser) and
 * `module.exports` (Node), per the project's module convention.
 */
(function () {
  'use strict';

  // ── THE ENGINE, OR NOTHING ────────────────────────────────────────────────
  // This module owns NO physics constants and NO copy of "is this point solid".
  // It asks physics.js, which is the only authority.
  //
  // It used to own both, and that is what made it a liability. An earlier version
  // declared PLAYER_RADIUS = 0.3 (copied from a never-firing fallback in
  // physics.js, which modelled the map editor's fly-camera, not the player) against
  // the engine's real 0.5. The result was a 0.2m ring around every collider where a
  // spawn PASSED validation while the engine considered the player embedded and
  // teleported them on the first tick. A validator that certifies the bug it exists
  // to catch is worse than no validator.
  //
  // Re-tuning that number to 0.5 would only have reset the clock. The fix is that
  // there is nothing left to re-tune: worker-3's task 066 made physics.js loadable
  // from plain Node (no THREE, no DOM) and exported isPointClear(). So the validator
  // now gets the ENGINE'S answer, in tier-1, in under a second.
  //
  // If physics.js is not reachable this THROWS. It does not fall back and it does
  // not skip — a silent guard here would restore the exact class of lie this file
  // exists to kill. Resolved lazily (not at load) so script order cannot capture an
  // undefined and quietly poison every later call.
  var _eng = null;
  function engine() {
    if (_eng) return _eng;
    var e = null;
    if (typeof window !== 'undefined' && typeof window.isPointClear === 'function') {
      e = window;                       // browser (and the concatenated bundle)
    } else if (typeof require === 'function') {
      try { e = require('./physics.js'); } catch (err) { e = null; }   // Node
    }
    if (!e || typeof e.isPointClear !== 'function' || typeof e.GROUND_Y !== 'number') {
      throw new Error(
        'mapSchema: physics.js is not loaded, so there is no authority on what is solid. ' +
        'Browser: load physics.js BEFORE mapSchema.js. Node: require it. ' +
        'This module will not guess — guessing is what shipped players inside walls.');
    }
    _eng = e;
    return _eng;
  }

  var KNOWN_TYPES = ['box', 'cylinder', 'halfCylinder', 'sphere', 'ramp', 'wedge', 'lshape', 'arch'];
  // Modes the map FORMAT can express — the editor authors all three.
  var KNOWN_MODES = ['ffa', 'tdm', 'ctf'];

  // Modes the GAME can actually PLAY. Traced, not assumed: `grep -c ctf modeFFA.js` -> 0.
  // state.mode is only ever 'ffa' or 'tdm'. There is no flag entity, no capture logic and
  // no ctf scoring anywhere in the repo. 'ctf' is an AUTHORING CATEGORY and a MENU LABEL
  // with no game behind it.
  var PLAYABLE_MODES = ['ffa', 'tdm'];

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

    var GROUND_Y = engine().GROUND_Y;   // the engine's floor, not a copy of it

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
      var N = Math.max(5, Math.ceil(sy / engine().MAX_STEP_HEIGHT));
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
    var GROUND_Y = engine().GROUND_Y;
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
   * Can a player spawn here without being embedded in solid geometry?
   *
   * This is a one-line pass-through to the engine ON PURPOSE. There was a
   * hand-written predicate here — a careful, commented, line-referenced port of
   * resolveCollisions3D — and it was wrong, twice, in ways no amount of care would
   * have caught: it modelled the wrong function, then the wrong radius. Even a
   * CORRECT copy is a liability, because "correct because someone was careful" is
   * exactly the property that does not survive the next edit, by someone who is not.
   *
   * isPointClear() builds a grounded probe player and runs the REAL resolver, so
   * this inherits AABB, OBB and cylinder handling — including whole categories a
   * copy can silently omit (worker-1's hand-rolled check missed CYLINDERS entirely,
   * and Tower.json is built out of radius-12 cylinders).
   */
  function spawnIsEmbedded(x, z, feetY, colliders) {
    return !engine().isPointClear(x, z, feetY, { colliders: colliders });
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

        // Inside solid geometry (or buried in a perimeter wall). ONE call, and the
        // engine answers it — see spawnIsEmbedded.
        var feetY = engine().GROUND_Y + sy;
        if (spawnIsEmbedded(sx, sz, feetY, colliders)) {
          // Only now, having a real failure, do we ask WHICH object — re-probing the
          // engine one collider at a time. Naming the culprit is worth the extra
          // calls on a path that runs only when a map is already broken.
          var culprit = '(unknown geometry)';
          for (var ci = 0; ci < colliders.length; ci++) {
            if (spawnIsEmbedded(sx, sz, feetY, [colliders[ci]])) { culprit = colliderOwner[ci]; break; }
          }
          err('spawn.inside_geometry', 'Spawn ' + sLabel + ' (' + mode + ') at [' + sx + ', ' + sz +
            '] is inside ' + culprit + ' — a player spawning here is embedded in solid geometry',
            { mode: mode, spawnId: sLabel, objectId: culprit });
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

      // ── A TEAM WITH NO SPAWNS OF ITS OWN LANDS ON THE ENEMY'S BACK LINE ──────
      //
      // Traced from the artifact, not guessed. modeFFA.spawnCandidates(team):
      //
      //     // A team with no spawns of its own falls back to the full set rather than to (0,0,0).
      //     return teamSpawns.length ? teamSpawns : state.spawnsFFA.slice();
      //
      // That fallback is CORRECT — it is what stopped the old (0,0,0) wall-spawn. But it
      // means a team-mode map that authors spawns for team 1 and NONE for team 2 does not
      // fail: team 2 is quietly handed the FULL SET, which is team 1's back line. Every
      // enemy player materialises inside the other team's start, at round one.
      //
      // When each team HAS spawns, the filter is correct BY CONSTRUCTION — a player can
      // never be given an enemy spawn, because enemy spawns are not in their candidate
      // list. So this is the ONLY way the team filter can put someone on the wrong side,
      // and nothing checked it. It is a property of the DATA, so tier-1 can gate it: no
      // browser, no match, sub-second.
      // ── AUTHORING A MODE THE GAME CANNOT PLAY PUTS IT IN THE OPERATOR'S MENU ──
      //
      // The menu does not read a mode list. It DERIVES one from the spawn keys:
      //
      //   menuNavigation.js:286
      //     supportedModes: mapData.supportedModes ? mapData.supportedModes
      //                   : Object.keys(normalizeSpawns(mapData.spawns))
      //
      // So authoring ctf spawns in the editor -> 'ctf' appears in supportedModes ->
      // the menu offers "Capture the Flag" -> the player picks it -> modeFFA receives
      // mode='ctf', WHICH IT HAS NEVER HEARD OF (zero hits; state.mode is only ffa|tdm).
      // There is no flag, nothing to capture, and no capture logic anywhere in the repo.
      //
      // The editor offers ctf as a spawn category (mapEditor SPAWN_MODES), so this is a
      // trap the map author walks into by using the tool as designed. Catch it at author
      // time — it is pure data, so tier-1 sees it with no browser.
      if (PLAYABLE_MODES.indexOf(mode) === -1) {
        err('spawns.mode.unplayable', 'Mode ' + mode + ' has spawns, but the GAME CANNOT PLAY IT — ' +
          'modeFFA only knows ffa and tdm (no flag entity, no capture logic). The menu derives its ' +
          'mode list from these spawn keys, so authoring them puts an unplayable "' + mode +
          '" option in front of the player', { mode: mode });
      }

      // Team-mode spawn coverage. Scoped to the modes the game actually RUNS: the
      // fallback below is a modeFFA behaviour, and modeFFA never sees ctf.
      if (mode === 'tdm') {
        var teamsSeen = Object.create(null);
        var anyTeamed = false;
        for (var ti = 0; ti < list.length; ti++) {
          var tv = list[ti] && list[ti].team;
          if (tv) { anyTeamed = true; teamsSeen[tv] = (teamsSeen[tv] || 0) + 1; }
        }
        // All-team-0 is legal: every spawn is open to anyone, so no team can be stranded.
        if (anyTeamed) {
          [1, 2].forEach(function (t) {
            if (!teamsSeen[t]) {
              err('spawns.team.unbacked', 'Mode ' + mode + ' authors spawns for team(s) ' +
                Object.keys(teamsSeen).join(', ') + ' but NONE for team ' + t +
                ' — modeFFA falls back to the full spawn set, so team ' + t +
                ' would spawn on the enemy\'s spawn line', { mode: mode });
            }
          });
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

  // NOTE what is NOT here: GROUND_Y, EYE_HEIGHT, MAX_STEP_HEIGHT, PLAYER_RADIUS.
  // They were exported once. Re-exporting a physics constant from a validator is how
  // a second source of truth gets born — a caller reads MapSchema.PLAYER_RADIUS,
  // believes it, and now the drift has a customer. Ask physics.js: it owns them.
  //
  // MIN/GOOD_SPAWN_SEPARATION stay because they are genuinely OURS: they are a
  // design rule about how far apart two spawn POINTS should be, not a claim about
  // the engine's geometry.
  var MapSchema = {
    validateMap: validateMap,
    normalizeSpawns: normalizeSpawns,
    collidersForObject: collidersForObject,
    perimeterColliders: perimeterColliders,
    spawnIsEmbedded: spawnIsEmbedded,
    KNOWN_TYPES: KNOWN_TYPES,
    KNOWN_MODES: KNOWN_MODES,
    MIN_SPAWN_SEPARATION: MIN_SPAWN_SEPARATION,
    GOOD_SPAWN_SEPARATION: GOOD_SPAWN_SEPARATION
  };

  // Dual export: browser (window.*, per project convention) and Node (validate.js).
  if (typeof window !== 'undefined') window.MapSchema = MapSchema;
  if (typeof module !== 'undefined' && module.exports) module.exports = MapSchema;
})();
