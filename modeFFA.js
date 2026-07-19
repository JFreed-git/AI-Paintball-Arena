/**
 * modeFFA.js — Free-For-All game mode (host game loop)
 *
 * PURPOSE: Host-authoritative FFA mode for 2-8 players. The host runs physics
 *          for all players, manages kill scoring, and broadcasts snapshots at
 *          ~30Hz. Clients send input, run client-side prediction, and reconcile
 *          with authoritative snapshots via lerp.
 * EXPORTS (window): ffaActive, getFFAState, startFFAHost, joinFFAGame, stopFFAInternal
 * DEPENDENCIES: THREE (r128), Socket.IO, scene/camera/renderer globals (game.js),
 *               hud.js, roundFlow.js, crosshair.js, physics.js, projectiles.js,
 *               weapon.js, heroes.js, heroSelectUI.js, input.js,
 *               arenaCompetitive.js, player.js (Player),
 *               mapFormat.js (buildArenaFromMap, getDefaultMapData),
 *               menuNavigation.js (showOnlyMenu, setHUDVisible)
 */

(function () {
  window.ffaActive = false;
  window.getFFAState = function () { return state; };

  // Player radius lives in ONE place — physics.js (window.PLAYER_RADIUS). Do not re-declare
  // it here; a local `var PLAYER_RADIUS = 0.5` was the last duplicate of the engine's number
  // (task 066). Read window.PLAYER_RADIUS at the point of use instead.
  var WALK_SPEED = 4.5;
  var SPRINT_SPEED = 8.5;
  var SNAPSHOT_RATE = 33;       // ms between snapshots (~30Hz)
  var DEFAULT_HEALTH = 100;
  var MAX_DT = 0.05;            // max delta-time clamp (seconds)
  var RESPAWN_DELAY_MS = 3000;  // time before respawning after death
  var ROUND_BANNER_MS = GAME_CONFIG.ROUND_BANNER_MS;
  var COUNTDOWN_SECONDS = GAME_CONFIG.COUNTDOWN_SECONDS;
  var SHOT_DELAY_AFTER_COUNTDOWN = GAME_CONFIG.SHOT_DELAY_AFTER_COUNTDOWN;

  // ── Team constants ──
  // Team → color lives in teamColors.js (window.getTeamColor), the ONE owner shared with
  // the spawn rings, editor markers and lobby dots. getTeamColor() below delegates to it.
  var TEAM_NAMES = ['Team 1', 'Team 2', 'Team 3', 'Team 4'];

  var socket = null;
  var _handlersAttached = false;
  // Every socket listener this module registers, as [event, fn] pairs, so teardown
  // can detach exactly what attach added. See on() / detachSocketHandlers().
  var _socketHandlers = [];
  var _usingLobbySocket = false;
  // Consecutive frames the tick has thrown. One bad frame is survivable; a tick that
  // throws every frame is a broken match and gets torn down. See tick().
  var _tickErrorCount = 0;
  var MAX_CONSECUTIVE_TICK_ERRORS = 60; // ~1s of solid failure at 60fps
  var state = null;
  var _ffaHitProvider = null;

  // ── Client-side prediction state ──
  var _predictedPos = null;
  var _predictedFeetY = GROUND_Y;
  var _predictedVVel = 0;
  var _predictedGrounded = true;
  var _lastSnapshotTime = 0;
  var _prevLocalReloading = false;
  var LERP_RATE = 0.15;
  var SNAP_THRESHOLD_SQ = 25;
  var TRACER_LIFETIME = 70;
  var _remoteInterp = {};  // { [id]: { from, to } } for smooth remote interpolation
  var _remoteDP = {};      // { [id]: { cc: handle, droneMesh, droneInterp, buildPreview } }

  function mkHudRefs() {
    return {
      healthContainer: document.getElementById('healthContainer'),
      healthFill: document.getElementById('healthFill'),
      ammoDisplay: document.getElementById('ammoDisplay'),
      reloadIndicator: document.getElementById('reloadIndicator'),
      staminaBarContainer: document.getElementById('staminaBarContainer'),
      staminaFill: document.getElementById('staminaFill'),
      bannerEl: document.getElementById('roundBanner'),
      countdownEl: document.getElementById('roundCountdown'),
      meleeCooldown: document.getElementById('meleeCooldown'),
    };
  }

  function updateHUDForLocalPlayer() {
    if (!state || !state.localId) return;
    var entry = state.players[state.localId];
    if (!entry || !entry.entity) return;
    var p = entry.entity;
    sharedUpdateHealthBar(state.hud.healthFill, p.health, p.maxHealth || DEFAULT_HEALTH);
    sharedUpdateAmmoDisplay(state.hud.ammoDisplay, p.weapon.ammo, p.weapon.magSize);
    sharedUpdateMeleeCooldown(state.hud.meleeCooldown, p.weapon, performance.now());
  }

  function showFFAHUD(show) {
    if (!state || !state.hud) return;
    if (state.hud.healthContainer) state.hud.healthContainer.classList.toggle('hidden', !show);
    var kf = document.getElementById('ffaKillFeed');
    if (kf) kf.classList.toggle('hidden', !show);
  }

  // ── Kill Feed ──
  var KILL_FEED_MAX = 4;
  var KILL_FEED_FADE_MS = 4000;

  function ensureKillFeedDOM() {
    var el = document.getElementById('ffaKillFeed');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ffaKillFeed';
      el.className = 'hidden';
      var gc = document.getElementById('gameContainer');
      if (gc) gc.appendChild(el);
    }
    return el;
  }

  function showKillFeedEntry(killerName, victimName) {
    var feed = ensureKillFeedDOM();
    if (!feed) return;
    feed.classList.remove('hidden');

    var row = document.createElement('div');
    row.className = 'kill-feed-entry';
    row.innerHTML = '<span class="kf-killer">' + escapeHTML(killerName) + '</span>' +
      ' <span class="kf-arrow">\u2192</span> ' +
      '<span class="kf-victim">' + escapeHTML(victimName) + '</span>';
    feed.appendChild(row);

    // Limit visible entries
    while (feed.children.length > KILL_FEED_MAX) {
      feed.removeChild(feed.firstChild);
    }

    // Auto-fade after delay
    setTimeout(function () {
      row.classList.add('kf-fading');
      setTimeout(function () {
        if (row.parentNode) row.parentNode.removeChild(row);
      }, 500);
    }, KILL_FEED_FADE_MS);
  }

  function clearKillFeed() {
    var feed = document.getElementById('ffaKillFeed');
    if (feed) feed.innerHTML = '';
  }

  function escapeHTML(str) {
    var div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }
  window.escapeHTML = escapeHTML;

  // ── Team Assignment ──
  // Derives available teams from spawn data. Returns 0 if all spawns are teamless.
  function assignTeam() {
    if (!state) return 0;
    // Derive available teams from spawn data
    var teamSet = {};
    if (state.spawnsFFA) {
      for (var s = 0; s < state.spawnsFFA.length; s++) {
        var t = state.spawnsFFA[s].team;
        if (t > 0) teamSet[t] = true;
      }
    }
    var teamIds = Object.keys(teamSet);
    // If no team spawns (all team 0), don't assign teams
    if (teamIds.length === 0) return 0;

    // Count players per team, assign to team with fewest players
    var counts = {};
    for (var i = 0; i < teamIds.length; i++) counts[teamIds[i]] = 0;
    var ids = Object.keys(state.players);
    for (var j = 0; j < ids.length; j++) {
      var entry = state.players[ids[j]];
      if (entry && entry.team && counts[entry.team] !== undefined) {
        counts[entry.team]++;
      }
    }
    var minTeam = parseInt(teamIds[0], 10);
    var minCount = counts[teamIds[0]] || 0;
    for (var k = 1; k < teamIds.length; k++) {
      if ((counts[teamIds[k]] || 0) < minCount) {
        minCount = counts[teamIds[k]] || 0;
        minTeam = parseInt(teamIds[k], 10);
      }
    }
    return minTeam;
  }

  // ── Spawn assignment ──
  //
  // Spawns used to be handed out round-robin (`spawns[index % spawns.length]`) with NO
  // occupancy check, so the moment player count exceeded spawn count the modulo wrapped
  // and two players were handed the SAME point — they spawned inside each other. Shipped
  // maps have at most four spawns, so an 8-player match spawned two-deep on every point.
  // The respawn path was worse: it rotated through the same index and never even looked
  // at where the LIVING players were standing.
  //
  // Now every placement goes through claimSpawn(), which deals WITHOUT REPLACEMENT and
  // refuses to hand out a point that is occupied or blocked. There are more spawn points
  // than there are ways to ask for one, so this is the only seam that needs to be right.

  var SPAWN_MIN_SEPARATION = 2.5;  // metres between two players at spawn

  // Is this point clear of world geometry? Ask the ENGINE — do not re-derive it here.
  // window.isPointClear (physics.js) probes the same resolveCollisions3D the game runs on
  // the first tick, using the engine's own PLAYER_RADIUS and every collider shape it knows
  // (AABB, OBB, cylinder). A hand-rolled AABB test here would be a second source of truth
  // that drifts the moment the radius or a collider shape changes — which is the exact bug
  // task 066 exists to kill. pos.y is the player's feet height (the column rises from there).
  function isSpawnPointClear(pos) {
    if (!state || !state.arena || !state.arena.colliders) return true;
    return window.isPointClear(pos.x, pos.z, pos.y, state.arena);
  }

  function isTooCloseToAny(pos, occupied) {
    for (var i = 0; i < occupied.length; i++) {
      if (occupied[i] && pos.distanceTo(occupied[i]) < SPAWN_MIN_SEPARATION) return true;
    }
    return false;
  }

  // Distance to the nearest occupied point (Infinity if the map is empty). Used to rank
  // fallback candidates so the last resort maximises separation instead of returning nothing.
  function minDistToAny(pos, occupied) {
    var d = Infinity;
    for (var i = 0; i < occupied.length; i++) {
      if (occupied[i]) d = Math.min(d, pos.distanceTo(occupied[i]));
    }
    return d;
  }

  // ── THE SPAWN → YAW RAIL ────────────────────────────────────────────────────────────────
  // A spawn is a POSITION AND A DIRECTION. It always was — the map format simply had no
  // field for the direction (task 089 added it), so this file hardcoded yaw 0 at four
  // camera sites and REBUILT every spawn object with only {position, team}, dropping the
  // direction on the floor three separate times. That is why players spawn facing walls.
  //
  // The rule this rail enforces: NOTHING IN THIS FILE HANDS OUT A BARE POSITION. A spawn
  // result carries both halves, and `applySpawnFacing` applies both together. A caller
  // cannot place a body and silently forget which way it points, because there is no
  // position-only value for them to get hold of.

  // The ENGINE YAW (radians) for a spawn. ABSENT MEANS 0 — exactly the old hardcoded
  // behaviour, so every un-authored map behaves as it does today.
  //
  // ── `facing` IS STORED IN DEGREES. THIS FUNCTION DOES NOT KNOW THAT, AND MUST NOT. ──────
  // The first version of this rail read the raw field and used it AS RADIANS. The game was
  // self-consistent — I authored radians and read radians — and it disagreed with the editor,
  // the mirror and the validator BY A FACTOR OF 57.3. The editor drew all 33 "fixed" spawns
  // at 0.4°–5.9° (i.e. still at the wall), and one Mirror click wrote a corrupted file.
  //
  // `mapSchema.js` owns the unit and says so in its own comment: *"The value is interpreted
  // exactly once, at the boundary, in spawnFacingRadians()."* THIS FILE WAS A SECOND
  // INTERPRETATION POINT. So it no longer interprets: it ASKS.
  //
  // Do NOT "fix" this by writing `deg * Math.PI / 180` here. That is a second copy of the
  // conversion, which is task 069 (crosshair.js owns the FOV bounds; menuNavigation.js
  // re-implements them and nothing makes them agree) — the exact bug this repo is still
  // paying for. Two copies of a unit is how the seam comes back.
  //
  // A MISSING BOUNDARY IS A HARD FAILURE, NOT A FALLBACK. If mapSchema.js has not loaded,
  // a silent `|| 0` here would spawn every player at yaw 0 and the wall-facing bug would be
  // back, green and invisible. `|| 0.3` — a plausible value with no owner — is the single
  // most expensive line in this project's history. So: throw.
  function spawnFacing(sp) {
    if (typeof window.spawnFacingRadians !== 'function') {
      throw new Error(
        'modeFFA: window.spawnFacingRadians is missing — mapSchema.js owns the `facing` unit ' +
        '(degrees) and must load before modeFFA.js. Refusing to guess the unit: guessing it ' +
        'wrong is what made every spawn face a wall while the gate showed green.'
      );
    }
    return window.spawnFacingRadians(sp);   // degrees -> radians, ONCE, at the owner's boundary
  }

  // ── TWO UNITS, TWO NAMES. THIS IS THE FIX FOR THE SEAM, NOT A TIDY-UP. ──────────────────
  //   `facing`  = DEGREES.  What the map file stores and the editor writes. mapSchema owns it.
  //   `yaw`     = RADIANS.  What the engine turns a body by.
  //
  // A spawn RESULT carries `yaw`, already converted, because it has crossed the boundary.
  // A raw map spawn carries `facing`, because it has not.
  //
  // The names differ ON PURPOSE. My first fix delegated `spawnFacing()` to the boundary and
  // left the result field called `facing` — so `applySpawnFacing` converted the ALREADY
  // CONVERTED value a second time, and 3.5 radians became 0.06. One field name carrying two
  // units is what produced the original seam; giving the same name to both sides of the
  // boundary would have rebuilt it inside the fix for it.
  //
  // Now a double conversion is UNWRITABLE: `spawnFacingRadians()` reads `.facing`, and a
  // result has no such field to give it (Std 47 — build the guard from the contract).
  function spawnResult(position, yaw) {
    return { position: position, yaw: yaw || 0 };
  }

  /**
   * Point a body the way its spawn says to point.
   *
   * Takes a spawn RESULT (already in engine radians — see above). It does NOT convert:
   * the value crossed the boundary once, in claimSpawn, and converting again here is
   * precisely the bug this comment exists to prevent.
   *
   * For the LOCAL player the look direction IS the camera rotation (the mesh is hidden and
   * the camera is synced to the entity — see CLAUDE.md), so turning the camera is the whole
   * job. For a bot or a remote body it is the entity yaw. Both are set here, together, so
   * that "placed" and "aimed" cannot come apart.
   */
  function applySpawnFacing(entity, spawn, isLocal) {
    if (!entity || !spawn) return;
    var yaw = (typeof spawn.yaw === 'number' && isFinite(spawn.yaw)) ? spawn.yaw : 0;
    entity.yaw = yaw;
    entity._hitboxYaw = yaw;
    if (entity._meshGroup) entity._meshGroup.rotation.set(0, yaw, 0);
    if (isLocal && typeof camera !== 'undefined' && camera) {
      camera.rotation.set(0, yaw, 0, 'YXZ');
    }
  }

  // Spawn points eligible for a team (team 0 spawns are "any team").
  function spawnCandidates(team) {
    if (!state || !state.spawnsFFA || !state.spawnsFFA.length) return [];
    if (!team) return state.spawnsFFA.slice();
    var teamSpawns = [];
    for (var i = 0; i < state.spawnsFFA.length; i++) {
      if (state.spawnsFFA[i].team === team || state.spawnsFFA[i].team === 0) {
        teamSpawns.push(state.spawnsFFA[i]);
      }
    }
    // A team with no spawns of its own falls back to the full set rather than to (0,0,0).
    return teamSpawns.length ? teamSpawns : state.spawnsFFA.slice();
  }

  // Where is everyone standing right now? (Used by respawn, which must not drop a player
  // on top of a living one — the round-robin index never checked this at all.)
  function livePlayerPositions(exceptId) {
    var out = [];
    if (!state || !state.players) return out;
    var ids = Object.keys(state.players);
    for (var i = 0; i < ids.length; i++) {
      if (ids[i] === exceptId) continue;
      var e = state.players[ids[i]];
      if (e && e.alive && e.entity && e.entity.position) out.push(e.entity.position.clone());
    }
    return out;
  }

  // Last resort: there is no free spawn left, so find a CLEAR, non-overlapping point near
  // one. This is a fallback, not a silent one — the caller has already screamed. Stacking
  // players is the bug; replacing it with a different silent behaviour would just hide it.
  //
  // When the map is so oversubscribed that no point is BOTH clear and a full
  // SPAWN_MIN_SEPARATION from everyone, we do NOT give up and let the caller stack the
  // player at 0.00m. We return the geometry-clear point that is FURTHEST from everyone —
  // "as far apart as this map allows" — so an oversubscribed map degrades to reduced
  // spacing, never to bodies sharing a coordinate. Only if no ring point is even clear of
  // geometry do we return null. (This is the regression the stricter engine clearance check
  // exposed: a rejected candidate must fall back to the best clear point, not to overlap.)
  function findClearPointNear(base, occupied) {
    var RINGS = [1.6, 2.6, 3.6, 5.0];
    var bestClear = null, bestClearDist = -1;
    for (var r = 0; r < RINGS.length; r++) {
      for (var a = 0; a < 8; a++) {
        var ang = (Math.PI * 2 * a) / 8;
        var cand = new THREE.Vector3(
          base.x + Math.cos(ang) * RINGS[r],
          base.y,
          base.z + Math.sin(ang) * RINGS[r]
        );
        if (!isSpawnPointClear(cand)) continue;            // never place inside geometry
        if (!isTooCloseToAny(cand, occupied)) return cand; // ideal: clear AND far enough
        var d = minDistToAny(cand, occupied);              // else keep the furthest clear one
        if (d > bestClearDist) { bestClearDist = d; bestClear = cand; }
      }
    }
    return bestClear; // furthest clear point, or null only if nothing near base is clear
  }

  var _spawnShortageWarned = false;

  /**
   * Claim a spawn point. Deals WITHOUT REPLACEMENT: a point handed out this round is not
   * handed out again. Never returns a point that is inside geometry or on top of another
   * player, unless the map leaves no such point at all — and then it says so, loudly.
   *
   * opts.exceptId — the player being (re)spawned; their own current position is not an
   *                 obstacle. Pass it on the respawn path.
   * opts.respawn  — true to place relative to where players ACTUALLY are (respawn),
   *                 false to deal from the round's fresh set (round start / join).
   */
  function claimSpawn(team, opts) {
    opts = opts || {};
    if (!state) return spawnResult(new THREE.Vector3(0, 0, 0), 0);
    if (!state._spawnsClaimed) state._spawnsClaimed = [];

    var candidates = spawnCandidates(team);
    if (!candidates.length) {
      console.error('FFA: map has NO spawn points — falling back to origin.');
      return spawnResult(new THREE.Vector3(0, 0, 0), 0);
    }

    // Occupancy: points already dealt this round, plus (on respawn) the living players.
    var occupied = state._spawnsClaimed.slice();
    if (opts.respawn) occupied = occupied.concat(livePlayerPositions(opts.exceptId));

    // Prefer a spawn that is unused, clear, and far enough from everyone.
    var free = [];
    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i];
      if (!opts.respawn && state._spawnsUsed && state._spawnsUsed.indexOf(c) !== -1) continue;
      var p = c.position;
      if (!isSpawnPointClear(p)) continue;
      if (isTooCloseToAny(p, occupied)) continue;
      free.push(c);
    }

    if (free.length) {
      // Deal at random from the free set rather than in map order, so the same player
      // doesn't get the same corner every round.
      var pick = free[Math.floor(Math.random() * free.length)];
      if (!state._spawnsUsed) state._spawnsUsed = [];
      state._spawnsUsed.push(pick);
      var pos = pick.position.clone();
      state._spawnsClaimed.push(pos.clone());
      return spawnResult(pos, pick.yaw);   // already radians — converting again is the seam
    }

    // No distinct spawn is available. THIS IS THE LOUD PATH — the old code silently
    // stacked two players here.
    var playerCount = state.players ? Object.keys(state.players).length : 0;
    console.error(
      'FFA SPAWN SHORTAGE: ' + playerCount + ' players but only ' + candidates.length +
      ' usable spawn point(s)' + (team ? ' for team ' + team : '') +
      '. Players cannot each get their own spawn. Offsetting to avoid stacking — ' +
      'ADD MORE SPAWN POINTS TO THIS MAP.'
    );
    if (!_spawnShortageWarned) {
      _spawnShortageWarned = true;
      showRoundBanner('Not enough spawn points on this map', ROUND_BANNER_MS);
    }

    // Base the offset on the spawn furthest from everyone, then find a validated clear point.
    var best = candidates[0], bestDist = -1;
    for (var b = 0; b < candidates.length; b++) {
      var d = Infinity;
      for (var o = 0; o < occupied.length; o++) {
        d = Math.min(d, candidates[b].position.distanceTo(occupied[o]));
      }
      if (d === Infinity) d = 0;
      if (d > bestDist) { bestDist = d; best = candidates[b]; }
    }

    var offset = findClearPointNear(best.position, occupied);
    if (!offset) {
      console.error('FFA: no clear point anywhere near a spawn — placing on the spawn itself. ' +
        'Players WILL overlap. The map is unplayable at this player count.');
      offset = best.position.clone();
    }
    // The offset point stands NEAR `best`, so it inherits `best`'s direction — a player
    // shuffled 2m sideways should still be looking where that spawn looks, not at yaw 0.
    state._spawnsClaimed.push(offset.clone());
    return spawnResult(offset, best.yaw);   // already radians — do not re-convert
  }

  // Reset the per-round deal. Call at the start of every round.
  function resetSpawnClaims() {
    if (!state) return;
    state._spawnsClaimed = [];
    state._spawnsUsed = [];
  }

  // Every placement funnels through claimSpawn(). These are named `claim...Spawn`, NOT
  // `get...Position`, because they no longer return a position — they return a spawn
  // (position AND facing). A name that says "Position" is exactly how the direction got
  // dropped for the life of this project.
  function claimTeamSpawn(team) {
    return claimSpawn(team, {});
  }

  function getTeamColor(team) {
    // A MISSING OWNER IS A HARD FAILURE, NOT A FALLBACK (crew "no silent guards"):
    // teamColors.js owns team→color and must load before modeFFA.js. Refusing to guess
    // is what keeps this from silently re-forking into a private copy that drifts.
    if (typeof window.getTeamColor !== 'function') {
      throw new Error(
        'modeFFA: window.getTeamColor is missing — teamColors.js owns team→color and must ' +
        'load before modeFFA.js.'
      );
    }
    // Teamless (FFA, no team) keeps modeFFA\'s own random-color behavior; a real team
    // resolves through the ONE owner so players match spawn rings / editor / lobby.
    return window.getTeamColor(team) || randomPlayerColor();
  }

  function getTeamName(team) {
    return TEAM_NAMES[(team - 1) % TEAM_NAMES.length] || ('Team ' + team);
  }

  // The "no map file — build the built-in arena in code" sentinel is owned by config.js
  // (window.DEFAULT_MAP_ID). A MISSING OWNER IS A HARD FAILURE, NOT a fallback to the literal
  // (crew "no silent guards"): re-introducing the raw sentinel string here is exactly the
  // copy-per-place drift task 116 removed. config.js loads first, so the owner is always defined.
  function defaultMapId() {
    if (typeof window.DEFAULT_MAP_ID !== 'string') {
      throw new Error('modeFFA: window.DEFAULT_MAP_ID is missing — config.js owns the default-map sentinel and must load first.');
    }
    return window.DEFAULT_MAP_ID;
  }

  // Apply team-colored outlines to all non-local player meshes
  // Compute team total kills
  function getTeamKills(team) {
    if (!state || !state.match || !state.match.scores) return 0;
    var total = 0;
    var ids = Object.keys(state.players);
    for (var i = 0; i < ids.length; i++) {
      var entry = state.players[ids[i]];
      var sc = state.match.scores[ids[i]];
      if (entry && entry.team === team && sc) {
        total += sc.kills || 0;
      }
    }
    return total;
  }

  function showRoundBanner(text, ms) {
    if (!state) return;
    sharedShowRoundBanner(text, state.hud.bannerEl, state.bannerTimerRef, ms);
  }

  function startRoundCountdown(seconds) {
    if (!state) return;
    sharedStartRoundCountdown({
      seconds: seconds || COUNTDOWN_SECONDS,
      countdownEl: state.hud.countdownEl,
      timerRef: state.countdownTimerRef,
      onStart: function () {
        if (!state) return;
        state.inputEnabled = false;
        state.match.roundActive = false;
        // Delay first shot for all players
        var now = performance.now();
        var ids = Object.keys(state.players);
        for (var i = 0; i < ids.length; i++) {
          var e = state.players[ids[i]];
          if (e && e.entity && e.entity.weapon) {
            e.entity.weapon.lastShotTime = now + SHOT_DELAY_AFTER_COUNTDOWN;
          }
        }
      },
      onReady: function () {
        if (!state) return;
        state.inputEnabled = true;
        state.match.roundActive = true;
        // Kick AI bots into action now that round is active
        var ids = Object.keys(state.players);
        for (var j = 0; j < ids.length; j++) {
          var e = state.players[ids[j]];
          if (e && e.isAI && e.aiInstance) {
            e.aiInstance._enterState('SPAWN_RUSH');
          }
        }
      }
    });
  }

  function applyHeroWeapon(player, heroId) {
    if (!player) return;
    if (typeof window.applyHeroToPlayer === 'function') {
      window.applyHeroToPlayer(player, heroId);
    } else {
      var hero = (typeof window.getHeroById === 'function' && window.getHeroById(heroId)) || window.HEROES[0];
      player.weapon = new Weapon(hero.weapon);
    }
    player.weapon.reset();
    // Install shared weapon modifier damage hook if weapon has lifestealStacks
    if (player.weapon && player.weapon.lifestealStacks && state && window.installWeaponModDamageHook) {
      var pid = null;
      var pids = Object.keys(state.players);
      for (var i = 0; i < pids.length; i++) {
        if (state.players[pids[i]] && state.players[pids[i]].entity === player) { pid = pids[i]; break; }
      }
      if (pid) {
        window.installWeaponModDamageHook(player, pid, function (victimEntity) {
          var vids = Object.keys(state.players);
          for (var j = 0; j < vids.length; j++) {
            if (state.players[vids[j]] && state.players[vids[j]].entity === victimEntity) return vids[j];
          }
          return null;
        });
      }
    }
    if (typeof window.resetScopeADS === 'function') window.resetScopeADS();
    if (typeof window.sharedClearBursts === 'function') window.sharedClearBursts();
  }

  function createPlayerInstance(opts) {
    var heroId = (opts && opts.heroId) || 'marksman';
    var hero = (typeof window.getHeroById === 'function' && window.getHeroById(heroId)) || window.HEROES[0];
    var w = new Weapon(hero.weapon);
    var p = new Player({
      position: opts.position ? opts.position.clone() : new THREE.Vector3(),
      feetY: GROUND_Y,
      walkSpeed: WALK_SPEED,
      sprintSpeed: SPRINT_SPEED,
      radius: window.PLAYER_RADIUS,   // engine-owned; physics.js is the single source
      maxHealth: DEFAULT_HEALTH,
      color: opts.color || 0xff5555,
      cameraAttached: !!opts.cameraAttached,
      weapon: w
    });
    p.input = {
      moveX: 0, moveZ: 0, sprint: false, jump: false,
      fireDown: false, reloadPressed: false, meleeDown: false,
      secondaryDown: false, ability1: false, ability2: false, ability3: false,
      forward: new THREE.Vector3(0, 0, -1)
    };
    p.yaw = 0;
    p.pitch = 0;
    return p;
  }

  // Assign a spawn point. The `index` argument is vestigial — spawns are no longer handed
  // out by a rotating index (that was the bug: `spawns[index % len]` wrapped and stacked
  // players). Kept for call-site compatibility; claimSpawn() decides.
  function claimAnySpawn() {
    return claimSpawn(0, {});
  }

  // ── AI Bot Management ──
  var _aiSlots = []; // { heroId, difficulty, name } — lobby AI slot definitions

  function addAISlot(heroId, difficulty, team) {
    var name = '[AI] Bot ' + (_aiSlots.length + 1);
    _aiSlots.push({ heroId: heroId || 'marksman', difficulty: difficulty || 'Medium', name: name, team: team || 0 });
    return _aiSlots.length - 1;
  }

  function removeAISlot(index) {
    if (index >= 0 && index < _aiSlots.length) {
      _aiSlots.splice(index, 1);
      // Re-number remaining bot names
      for (var i = 0; i < _aiSlots.length; i++) {
        _aiSlots[i].name = '[AI] Bot ' + (i + 1);
      }
    }
  }

  function clearAISlots() {
    _aiSlots = [];
  }

  function spawnAIPlayers() {
    if (!state || !state.arena) return;
    for (var i = 0; i < _aiSlots.length; i++) {
      var slot = _aiSlots[i];
      var aiId = 'ai-' + i;
      var team = (slot.team && slot.team > 0) ? slot.team : assignTeam();
      var spawn = claimTeamSpawn(team);

      var ai = new AIOpponent({
        difficulty: slot.difficulty,
        arena: state.arena,
        spawn: { x: spawn.position.x, z: spawn.position.z },
        color: getTeamColor(team)
      });
      // A bot re-aims within a frame, so this rarely shows — but its body and hitbox face
      // the spawn's direction on frame one, and the host's first snapshot carries that yaw.
      applySpawnFacing(ai.player, spawn, false);

      // Resolve the bot's hero. Bots may not play every hero — the Drone Pilot's deploy/pilot kit
      // has no AI behaviour (task 103) — so BOTH a 'random' slot AND any explicit-but-unplayable id
      // (e.g. a stale lobby/server config) are drawn from / coerced to the AI-playable set. This is
      // the single chokepoint every bot passes through (lobby dropdown, random, server bots,
      // aiConfigs), so gating it here catches all of them regardless of how the id arrived.
      var aiPool = (typeof window.getAIPlayableHeroes === 'function' && window.getAIPlayableHeroes().length)
        ? window.getAIPlayableHeroes()
        : (window.HEROES || []);
      var resolvedHeroId = slot.heroId;
      var notPlayable = (typeof window.isAIPlayableHero === 'function') && !window.isAIPlayableHero(resolvedHeroId);
      if ((resolvedHeroId === 'random' || notPlayable) && aiPool.length > 0) {
        resolvedHeroId = aiPool[Math.floor(Math.random() * aiPool.length)].id;
      }

      // Apply selected hero and adjust AI playstyle for weapon type
      if (typeof window.applyHeroToPlayer === 'function') {
        window.applyHeroToPlayer(ai.player, resolvedHeroId);
      }
      ai.applyHeroPlaystyle();

      // Apply team outline after hero mesh is built
      if (team > 0 && typeof ai.player.setTeamOutline === 'function') {
        ai.player.setTeamOutline(getTeamColor(team));
      }

      state.players[aiId] = {
        entity: ai.player,
        heroId: resolvedHeroId,
        alive: true,
        isAI: true,
        aiInstance: ai,
        name: slot.name,
        respawnAt: 0,
        team: team
      };
      state.match.scores[aiId] = { kills: 0, deaths: 0 };
      state._meleeSwingState[aiId] = { swinging: false, swingEnd: 0 };
      // Install shared weapon modifier hook for AI if weapon has lifestealStacks
      if (ai.player.weapon && ai.player.weapon.lifestealStacks && window.installWeaponModDamageHook) {
        (function (aid) {
          window.installWeaponModDamageHook(ai.player, aid, function (victimEntity) {
            var vids = Object.keys(state.players);
            for (var j = 0; j < vids.length; j++) {
              if (state.players[vids[j]] && state.players[vids[j]].entity === victimEntity) return vids[j];
            }
            return null;
          });
        })(aiId);
      }
    }
  }

  function buildAITargetList(excludeId) {
    if (!state) return [];
    var excludeEntry = state.players[excludeId];
    var excludeEntity = excludeEntry ? excludeEntry.entity : null;
    var shooterTeam = excludeEntry ? excludeEntry.team : 0;
    var candidates = window.getAllHitCandidates(excludeEntity, shooterTeam);
    var targets = [];
    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i];
      // Override position for the local player (use camera position for AI targeting)
      var pos = (c.id === state.localId) ? camera.position.clone() : c.entity.position.clone();
      targets.push({
        position: pos,
        entity: c.entity,
        id: c.id,
        alive: c.entity.alive
      });
    }
    return targets;
  }

  function tickAIPlayers(dt) {
    if (!state) return;
    var ids = Object.keys(state.players);
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var entry = state.players[id];
      if (!entry || !entry.isAI || !entry.aiInstance || !entry.alive) continue;

      var ai = entry.aiInstance;
      // Set multi-targets (all other players)
      ai.setTargets(buildAITargetList(id));

      // Build context for the AI (fallback playerPos for single-target compat)
      var fallbackPos = camera.position.clone();
      var ctx = {
        playerPos: fallbackPos,
        playerSegments: [],
        playerEntity: null,
        onPlayerHit: function (shooterId) {
          return function (damage, hitEntity) {
            // Route through the central seam (task 108). Previously this early-returned on any
            // non-player entity, so a bot could never damage a deployable (Finding C); the seam
            // handles deployable victims uniformly, so bots now destroy an enemy CC/drone.
            var aiShooterEntry = state.players[shooterId];
            var r = window.applyCombatHit({
              shooterEntity: aiShooterEntry ? aiShooterEntry.entity : null,
              shooterId: shooterId,
              victimEntity: hitEntity,
              damage: damage,
              weaponType: (aiShooterEntry && aiShooterEntry.aiInstance && aiShooterEntry.aiInstance.weapon) ? (aiShooterEntry.aiInstance.weapon.modelType || 'gun') : 'gun'
            });
            if (!r.applied) return;
            // Cosmetics (unchanged): a bot shooter is never local, so only the local VICTIM reacts.
            if (r.isPlayer && r.victimId === state.localId) {
              if (typeof playGameSound === 'function') playGameSound('damage_taken');
              updateHUDForLocalPlayer();
            }
            if (r.killed && r.victimId === state.localId && typeof playGameSound === 'function') playGameSound('own_death');
          };
        }(id)
      };

      ai.update(dt, ctx);

      // Sync AI player state back to the entry
      entry.entity._syncMeshPosition();
    }
  }

  // Expose for lobby UI
  window.ffaAddAISlot = addAISlot;
  window.ffaRemoveAISlot = removeAISlot;
  window.ffaClearAISlots = clearAISlots;
  window.ffaGetAISlots = function () { return _aiSlots.slice(); };

  // Update the lobby player list DOM to show AI slots with controls
  window.ffaRenderAIInLobby = function (playerListEl, humanCount) {
    if (!playerListEl) return;
    var maxPlayers = 8;
    var maxEl = document.getElementById('lobbyMaxPlayers');
    if (maxEl) maxPlayers = parseInt(maxEl.value, 10) || 8;

    var totalSlots = maxPlayers;
    var filledHuman = humanCount || 0;

    // Clear existing rows
    playerListEl.innerHTML = '';

    // Human player rows are rendered by the lobby JS logic (Task 019)
    // Here we just handle AI slots and empty slots after humans

    // AI slot rows
    for (var i = 0; i < _aiSlots.length; i++) {
      (function (idx) {
        var slot = _aiSlots[idx];
        var row = document.createElement('div');
        row.className = 'player-row ai-slot';
        row.innerHTML =
          '<span class="player-name">' + escapeHTML(slot.name) + '</span>' +
          '<select class="ai-hero-select">' + buildHeroOptions(slot.heroId) + '</select>' +
          '<select class="ai-diff-select">' +
          '<option value="Easy"' + (slot.difficulty === 'Easy' ? ' selected' : '') + '>Easy</option>' +
          '<option value="Medium"' + (slot.difficulty === 'Medium' ? ' selected' : '') + '>Medium</option>' +
          '<option value="Hard"' + (slot.difficulty === 'Hard' ? ' selected' : '') + '>Hard</option>' +
          '</select>' +
          '<span class="player-ready is-ready">Ready</span>' +
          '<button class="ai-remove-btn">\u2715</button>';

        var heroSel = row.querySelector('.ai-hero-select');
        var diffSel = row.querySelector('.ai-diff-select');
        var removeBtn = row.querySelector('.ai-remove-btn');

        heroSel.addEventListener('change', function () { _aiSlots[idx].heroId = heroSel.value; });
        diffSel.addEventListener('change', function () { _aiSlots[idx].difficulty = diffSel.value; });
        removeBtn.addEventListener('click', function () {
          removeAISlot(idx);
          if (typeof window.ffaRefreshLobbyList === 'function') window.ffaRefreshLobbyList();
        });

        playerListEl.appendChild(row);
      })(i);
    }

    // Empty slots with "Add AI" button
    var remaining = totalSlots - filledHuman - _aiSlots.length;
    for (var j = 0; j < remaining; j++) {
      var emptyRow = document.createElement('div');
      emptyRow.className = 'player-row empty-slot';
      emptyRow.innerHTML = '<span class="player-name">Open Slot</span><button class="ai-add-btn host-only">Add AI</button>';
      var addBtn = emptyRow.querySelector('.ai-add-btn');
      addBtn.addEventListener('click', function () {
        addAISlot('marksman', 'Medium');
        if (typeof window.ffaRefreshLobbyList === 'function') window.ffaRefreshLobbyList();
      });
      playerListEl.appendChild(emptyRow);
    }
  };

  function buildHeroOptions(selectedId) {
    var heroes = (typeof window.HEROES !== 'undefined') ? window.HEROES : [];
    var html = '';
    for (var i = 0; i < heroes.length; i++) {
      var h = heroes[i];
      var sel = (h.id === selectedId) ? ' selected' : '';
      html += '<option value="' + h.id + '"' + sel + '>' + h.name + '</option>';
    }
    if (heroes.length === 0) {
      html = '<option value="marksman" selected>Marksman</option>';
    }
    return html;
  }

  function newState(settings) {
    return {
      players: {},        // { [socketId]: { entity: Player, heroId, alive, isAI, respawnAt, team } }
      arena: null,
      spawnsFFA: [],
      mode: (settings && settings.mode) || 'ffa',
      noRespawns: !!(settings && settings.noRespawns),
      match: {
        scores: {},       // { [socketId]: { kills: 0, deaths: 0 } }
        killLimit: (settings && settings.killLimit) || 10,
        roundsToWin: (settings && settings.rounds) || 3,
        currentRound: 1,
        roundWins: {},    // { team#: numberOfRoundsWon }
        roundActive: false
      },
      isHost: false,
      localId: null,
      hud: mkHudRefs(),
      lastTs: 0,
      loopHandle: 0,
      inputEnabled: false,
      bannerTimerRef: { id: 0 },
      countdownTimerRef: { id: 0 },
      heroSelectTimerRef: { id: 0 },
      _spawnIndex: 0,     // rotating spawn index
      _teamSpawnIndex: {}, // { [team]: rotatingIndex }
      _remoteInputs: {},  // { [socketId]: latestInputPayload }
      _remoteInputPending: {}, // { [socketId]: { jump, reload, melee } }
      _meleeSwingState: {}, // { [socketId]: { swinging, swingEnd } }
      trainingMode: false,
      allowHeroSwitch: false,
      trainingEntities: null  // static target objects array (training mode only)
    };
  }

  function resetAllPlayersForRound() {
    if (!state) return;
    clearKillFeed();
    if (window.clearWeaponModifierStacks) window.clearWeaponModifierStacks();
    if (window.cleanupWeaponModifierOverlays) window.cleanupWeaponModifierOverlays();
    var ids = Object.keys(state.players);
    state._spawnIndex = 0;
    state._teamSpawnIndex = {};
    // Fresh deal each round: every player gets a distinct point, dealt without replacement.
    resetSpawnClaims();
    var localSpawn = null;
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var entry = state.players[id];
      if (!entry || !entry.entity) continue;
      var spawn = claimSpawn(entry.team || 0, {});
      if (id === state.localId) localSpawn = spawn;
      // Clean up Drone Pilot state before round reset
      if (entry.entity._dpCC && typeof window._dpFullCleanup === 'function') {
        window._dpFullCleanup(entry.entity);
      }
      entry.entity.resetForRound(spawn.position);
      applySpawnFacing(entry.entity, spawn, false);
      entry.alive = true;
      entry.respawnAt = 0;
      state.match.scores[id] = { kills: 0, deaths: 0 };
      state._meleeSwingState[id] = { swinging: false, swingEnd: 0 };
    }

    // Reset scope/bursts for new round
    if (typeof window.resetScopeADS === 'function') window.resetScopeADS();
    if (typeof window.sharedClearBursts === 'function') window.sharedClearBursts();

    // Sync local player camera. The facing is applied AFTER syncCameraFromPlayer(), which
    // only moves the camera — it does not turn it.
    var local = state.players[state.localId];
    if (local && local.entity) {
      local.entity.syncCameraFromPlayer();
      applySpawnFacing(local.entity, localSpawn, true);
    }
  }

  function respawnPlayer(id) {
    if (!state || !state.players[id]) return;
    var entry = state.players[id];
    if (entry.isTrainingBot) return; // training bots handle own respawn
    // Clean up Drone Pilot state on respawn
    if (entry.entity && entry.entity._dpCC && typeof window._dpFullCleanup === 'function') {
      window._dpFullCleanup(entry.entity);
    }
    // Respawn must place relative to where players ACTUALLY are — the old rotating index
    // never looked, so you could respawn directly on top of a living opponent.
    var spawn = claimSpawn(entry.team || 0, { respawn: true, exceptId: id });
    entry.entity.resetForRound(spawn.position);
    applySpawnFacing(entry.entity, spawn, false);
    entry.alive = true;
    entry.respawnAt = 0;

    // Reset AI state on respawn
    if (entry.isAI && entry.aiInstance) {
      entry.aiInstance.alive = true;
      entry.aiInstance.health = entry.aiInstance.maxHealth;
      entry.aiInstance._enterState('SPAWN_RUSH');
    }

    if (id === state.localId) {
      if (typeof window.resetScopeADS === 'function') window.resetScopeADS();
      if (typeof window.sharedClearBursts === 'function') window.sharedClearBursts();
      entry.entity.syncCameraFromPlayer();
      applySpawnFacing(entry.entity, spawn, true);
      updateHUDForLocalPlayer();
      if (typeof playGameSound === 'function') playGameSound('respawn');
      showRespawnHeroPrompt();
    }

    entry.entity._syncMeshPosition();

    // Broadcast immediate snapshot so clients see the respawn
    if (state.isHost) maybeSendSnapshot(performance.now(), true);
  }

  // ── Respawn hero change prompt ──

  function showRespawnHeroPrompt() {
    if (!state) return;
    state._respawnHeroPromptActive = true;
    state._respawnHeroPromptShownAt = performance.now();
    var el = document.getElementById('respawnHeroPrompt');
    if (el) el.classList.remove('hidden');
    if (state._respawnHeroPromptTimer) clearTimeout(state._respawnHeroPromptTimer);
    state._respawnHeroPromptTimer = setTimeout(function () {
      hideRespawnHeroPrompt();
    }, 5000);

    // Expose timer cancel for heroSelectUI.js (state is IIFE-local)
    window._cancelRespawnHeroTimer = function () {
      if (state && state._respawnHeroPromptTimer) {
        clearTimeout(state._respawnHeroPromptTimer);
        state._respawnHeroPromptTimer = 0;
      }
      if (state) state._respawnHeroPromptActive = false;
    };

    // Set callback for heroSelectUI.js H key handler
    window._ffaRespawnHeroCallback = function (heroId) {
      hideRespawnHeroPrompt();
      if (!state) return;
      var localEntry = state.players[state.localId];
      if (localEntry) {
        applyHeroWeapon(localEntry.entity, heroId);
        localEntry.heroId = heroId;
        sharedSetMeleeOnlyHUD(!!localEntry.entity.weapon.isMelee, state.hud.ammoDisplay, state.hud.reloadIndicator, state.hud.meleeCooldown);
        updateHUDForLocalPlayer();
      }
      if (socket) socket.emit('heroSelect', { heroId: heroId, clientId: state.localId });
    };
  }

  function hideRespawnHeroPrompt() {
    if (!state) return;
    state._respawnHeroPromptActive = false;
    if (state._respawnHeroPromptTimer) {
      clearTimeout(state._respawnHeroPromptTimer);
      state._respawnHeroPromptTimer = 0;
    }
    var el = document.getElementById('respawnHeroPrompt');
    if (el) el.classList.add('hidden');
    window._ffaRespawnHeroCallback = null;
    window._cancelRespawnHeroTimer = null;
  }

  function getPlayerActualName(id) {
    if (!id) return 'Unknown';
    if (state && state.players[id] && state.players[id].name) return state.players[id].name;
    return 'Player ' + id.substring(0, 4);
  }

  function getPlayerDisplayName(id) {
    if (id === (state && state.localId)) return 'You';
    return getPlayerActualName(id);
  }

  function checkEliminationWin() {
    // NOT gated on roundActive (task 101): the last-player-standing check must fire whenever only one
    // player remains — even if roundActive was wrongly left false during active play. Otherwise a death
    // that never synced entry.alive keeps the alive-count high and the round can never end (the operator's
    // "everyone else was dead but the round never ended"). endRound() self-guards against re-entry.
    if (!state || !state.noRespawns) return;
    var ids = Object.keys(state.players);
    if (state.mode === 'tdm') {
      // Count alive players per team
      var teamsAlive = {};
      for (var i = 0; i < ids.length; i++) {
        var entry = state.players[ids[i]];
        if (!entry || !entry.alive || !entry.team) continue;
        teamsAlive[entry.team] = true;
      }
      var aliveTeams = Object.keys(teamsAlive);
      if (aliveTeams.length === 1) {
        // Find a player on the winning team to pass as winnerId
        var winTeam = parseInt(aliveTeams[0], 10);
        var winnerId = null;
        for (var j = 0; j < ids.length; j++) {
          if (state.players[ids[j]] && state.players[ids[j]].team === winTeam && state.players[ids[j]].alive) {
            winnerId = ids[j];
            break;
          }
        }
        endRound(winnerId, winTeam);
      } else if (aliveTeams.length === 0) {
        // Everyone dead simultaneously — draw, no winner
        endRound(null, null);
      }
    } else {
      // FFA: last player standing wins
      var aliveIds = [];
      for (var k = 0; k < ids.length; k++) {
        if (state.players[ids[k]] && state.players[ids[k]].alive) {
          aliveIds.push(ids[k]);
        }
      }
      if (aliveIds.length <= 1) {
        endRound(aliveIds[0] || null, null);
      }
    }
  }

  function recordKill(killerId, victimId, weapon) {
    if (!state || !state.match || !state.match.scores) return;
    if (!state.match.scores[killerId]) state.match.scores[killerId] = { kills: 0, deaths: 0 };
    if (!state.match.scores[victimId]) state.match.scores[victimId] = { kills: 0, deaths: 0 };
    state.match.scores[killerId].kills++;
    state.match.scores[victimId].deaths++;

    // Broadcast kill event to all clients (use actual names, not "You")
    var killPayload = {
      killerId: killerId,
      victimId: victimId,
      weapon: weapon || 'unknown',
      killerName: getPlayerActualName(killerId),
      victimName: getPlayerActualName(victimId)
    };
    if (socket && state.isHost) {
      socket.emit('ffaKill', killPayload);
    }

    // Show local kill feed (use display names so host sees "You")
    showKillFeedEntry(getPlayerDisplayName(killerId), getPlayerDisplayName(victimId));

    // Update scoreboard if available
    if (typeof window.updateFFAScoreboard === 'function') {
      window.updateFFAScoreboard();
    }

    // Check elimination win condition (no respawns mode — kill limit is ignored)
    if (state.noRespawns) {
      checkEliminationWin();
      return;
    }

    // Check win condition — when a player hits killLimit, their TEAM wins the round
    if (state.match.scores[killerId].kills >= state.match.killLimit) {
      var killerEntry = state.players[killerId];
      var winningTeam = killerEntry ? killerEntry.team : null;
      endRound(killerId, winningTeam);
    }
  }

  // ── applyKill — the ONE place per-kill bookkeeping happens (task 130 / F6) ─────────────────
  // EVERY death path routes through here — the combat-hit seam (gun/melee/AI, inside applyCombatHit)
  // AND the Phase-1d ability/deployable death-sweep — so none can silently forget a step. The bug this
  // unifies: the sweep marked the victim dead and recorded the kill but did NOT clear the victim's
  // weapon-modifier (lifesteal) stacks, while the gun/melee path DID — so an ability/deployable kill
  // left a stale lifesteal stack alive (F6). Putting the bookkeeping in one place makes that class of
  // "one path forgot a step" bug unwritable, not merely findable.
  //
  // Owns the load-bearing invariants ONLY: mark the wrapper dead, schedule respawn, record the kill
  // (when a killer is attributed — the sweep can fire on an unattributed death), and clear the victim's
  // modifier stacks (UNCONDITIONALLY — a death clears stacks whether or not we identified the killer).
  // Attribution-specific COSMETICS (kill sounds, HUD refresh) and applyCombatHit's result.killed stay
  // at the call site. Does NOT touch applyCombatHit's signature (task 130 seam contract with FB-1).
  function applyKill(victimId, victimEntry, killerId, weapon) {
    if (!victimEntry) return;
    victimEntry.alive = false;
    victimEntry.respawnAt = state.noRespawns ? 0 : performance.now() + RESPAWN_DELAY_MS;
    if (killerId != null) recordKill(killerId, victimId, weapon);
    if (window.clearWeaponModifierStacksForPlayer) window.clearWeaponModifierStacksForPlayer(victimId);
  }

  // ── Central combat-hit seam (task 108) — HALF 2 ───────────────────────────
  // ONE place that turns "shooter hit victim for `damage`" into the correct damage +
  // attribution + death registration, for EVERY damage source (weapon, melee, AI now; the
  // Drone Pilot deployables + Mage abilities in Phase 2). Callers keep their own COSMETICS
  // (hit markers, HUD, tracers, projectile-stop return value); this owns the load-bearing
  // invariants so a source can't forget one — the 102 / 107 / Finding-C bug class.
  //
  // The victim is resolved from the ENTITY, never a playerId field, which is what:
  //   • damages a non-player victim (deployable / training target) instead of dropping it —
  //     Finding C: bots can now destroy an enemy Command Center / drone; and
  //   • makes the stale `playerId:undefined` on drone targets unreadable — Finding D.
  // Team filtering is Half 1 (the provider), so anything the seam is handed is already hostile.
  //
  // Returns { applied, isPlayer, isDeployable, victimId, killed } for the caller's cosmetics.
  function applyCombatHit(hit) {
    var result = { applied: false, isPlayer: false, isDeployable: false, victimId: null, killed: false };
    if (!state || !hit || !hit.victimEntity) return result;
    // Fail LOUD on a mis-wired caller — a hit with no attacker cannot be attributed. This is the
    // seam refusing ambiguity instead of silently misattributing (Std 8), and it is what makes a
    // future source that wires the seam wrong go RED immediately instead of self-healing.
    if (!hit.shooterEntity) {
      throw new Error('applyCombatHit: shooterEntity is required — a damage source wired without its attacker cannot be attributed.');
    }
    var victimEntity = hit.victimEntity;
    var shooterEntity = hit.shooterEntity;
    var shooterId = hit.shooterId || null;
    var damage = hit.damage || 0;
    var weaponType = hit.weaponType || 'gun';

    // Resolve the victim by ENTITY identity (not a playerId field).
    var victimId = null, victimEntry = null;
    var pids = Object.keys(state.players);
    for (var pi = 0; pi < pids.length; pi++) {
      if (state.players[pids[pi]].entity === victimEntity) { victimId = pids[pi]; victimEntry = state.players[pids[pi]]; break; }
    }

    if (victimEntry) {
      result.isPlayer = true;
      result.victimId = victimId;
      if (window.devGodMode && victimId === state.localId) return result; // local player invulnerable
      if (!victimEntry.entity || !victimEntry.entity.alive) return result;

      victimEntity._lastDamagedByEntity = shooterEntity;
      victimEntity.takeDamage(damage);
      result.applied = true;

      // Weapon modifier effects (lifesteal stacks) — credited to the real shooter entry.
      var shooterEntry = shooterId ? state.players[shooterId] : null;
      if (window.applyWeaponModifierEffects && shooterEntry) {
        window.applyWeaponModifierEffects(shooterEntry.entity, shooterId, victimEntity, victimId, damage);
      }

      // Sync the wrapper entry.alive from the entity's death REGARDLESS of roundActive (task 101): the
      // invariant is that entry.alive never diverges from entry.entity.alive. An unsynced death freezes
      // the Drone Pilot's deployables (abilityManager.update early-returns on entity.alive===false, while
      // the body input phase keeps running because it gates on the wrapper entry.alive) and hides the
      // death from the round-end check.
      if (state.match && !victimEntity.alive) {
        applyKill(victimId, victimEntry, shooterId, weaponType);
        result.killed = true;
      }
      return result;
    }

    // Non-player victim (deployable / training target). THE Finding-C fix: apply the damage
    // instead of dropping it, and tag the attacker so owner/round attribution can see it.
    // Destroying a deployable is not a scored elimination (round-end counts player kills only).
    result.isDeployable = true;
    if (typeof victimEntity.takeDamage === 'function') {
      victimEntity._lastDamagedByEntity = shooterEntity;
      victimEntity.takeDamage(damage);
      result.applied = true;
    } else if (typeof victimEntity.onHit === 'function') {
      victimEntity.onHit();
      result.applied = true;
    }
    return result;
  }
  window.applyCombatHit = applyCombatHit;

  function endRound(winnerId, winningTeam) {
    if (!state) return;
    // Re-entry guard (task 101): now that the death-processing paths above are no longer gated on
    // roundActive, endRound can be reached again during the legit between-round window. _roundTransition
    // stays true from here through the banner + hero-select until the next round starts, so guarding on
    // it (NOT on roundActive) blocks a double round-end in that window while still letting a stuck-active
    // round — one where roundActive was wrongly left false — end the first time it is decided.
    if (window._roundTransition) return;
    state.match.roundActive = false;
    hideRespawnHeroPrompt();
    window._roundTransition = true;
    if (typeof clearAllProjectiles === 'function') clearAllProjectiles();
    if (typeof window.sharedClearBursts === 'function') window.sharedClearBursts();
    if (window.vfxCleanupAll) window.vfxCleanupAll();
    if (typeof window.resetScopeADS === 'function') window.resetScopeADS();
    if (typeof playGameSound === 'function') playGameSound('elimination');

    // Track round win by team
    var teamKey = winningTeam || 0;
    if (!state.match.roundWins[teamKey]) state.match.roundWins[teamKey] = 0;
    state.match.roundWins[teamKey]++;

    var roundNum = state.match.currentRound;
    var roundsWon = state.match.roundWins[teamKey];
    var isMatchOver = roundsWon >= state.match.roundsToWin;

    var bannerText;
    if (winningTeam) {
      var teamName = getTeamName(winningTeam);
      bannerText = isMatchOver
        ? teamName + ' wins the match!'
        : teamName + ' wins round ' + roundNum + '!';
    } else {
      var winnerName = getPlayerDisplayName(winnerId);
      bannerText = isMatchOver
        ? winnerName + ' wins the match!'
        : winnerName + ' wins round ' + roundNum + '!';
    }
    showRoundBanner(bannerText, ROUND_BANNER_MS);

    // Emit round result to all clients
    if (socket) {
      socket.emit('roundResult', {
        winnerId: winnerId,
        winningTeam: winningTeam,
        roundNum: roundNum,
        roundWins: state.match.roundWins,
        scores: state.match.scores,
        isMatchOver: isMatchOver
      });
    }

    if (isMatchOver) {
      window._roundTransition = false;
      // Match is over — show post-match results
      if (socket) {
        socket.emit('matchOver', {
          winnerId: winnerId,
          winningTeam: winningTeam,
          scores: state.match.scores
        });
      }
      setTimeout(function () {
        if (!state) return;
        if (typeof window.showPostMatchResults === 'function') {
          window.showPostMatchResults(winnerId, winningTeam);
        }
        window.stopFFAInternal();
      }, ROUND_BANNER_MS + 500);
    } else {
      // More rounds to play — hero select then reset and start next round
      setTimeout(function () {
        if (!state) return;
        state.match.currentRound++;

        // Show hero re-selection (15s timed) before starting next round
        if (typeof window.showPreRoundHeroSelect === 'function') {
          // Notify clients to also show hero select
          if (socket) socket.emit('betweenRoundHeroSelect', { round: state.match.currentRound });

          // Track confirmations for between-round hero select
          var _brHeroConfirmed = {};
          function brCheckAllConfirmed() {
            var ids = Object.keys(state.players);
            for (var ci = 0; ci < ids.length; ci++) {
              if (state.players[ids[ci]].isAI) continue;
              if (!_brHeroConfirmed[ids[ci]]) return;
            }
            if (typeof window.lockInPreRoundHeroSelect === 'function') {
              window.lockInPreRoundHeroSelect();
            }
          }

          // Listen for client hero selections during between-round phase
          var _brHeroHandler = function (payload) {
            if (!payload || !payload.clientId) return;
            _brHeroConfirmed[payload.clientId] = true;
            var entry = state.players[payload.clientId];
            if (entry) {
              entry.heroId = payload.heroId;
              applyHeroWeapon(entry.entity, payload.heroId);
            }
            brCheckAllConfirmed();
          };
          if (socket) on('heroSelect', _brHeroHandler);

          window.showPreRoundHeroSelect({
            seconds: 15,
            onSelected: function (heroId) {
              var localEntry = state && state.players[state.localId];
              if (localEntry) {
                applyHeroWeapon(localEntry.entity, heroId);
                localEntry.heroId = heroId;
                sharedSetMeleeOnlyHUD(!!localEntry.entity.weapon.isMelee, state.hud.ammoDisplay, state.hud.reloadIndicator, state.hud.meleeCooldown);
              }
              if (socket) socket.emit('heroSelect', { heroId: heroId, clientId: state.localId });
              _brHeroConfirmed[state.localId] = true;
              brCheckAllConfirmed();
            },
            onLockIn: function (heroId) {
              // Remove the heroSelect listener to prevent stale handler accumulation
              if (socket && _brHeroHandler) off('heroSelect', _brHeroHandler);
              window._roundTransition = false;
              var localEntry = state && state.players[state.localId];
              if (localEntry) {
                applyHeroWeapon(localEntry.entity, heroId);
                localEntry.heroId = heroId;
                sharedSetMeleeOnlyHUD(!!localEntry.entity.weapon.isMelee, state.hud.ammoDisplay, state.hud.reloadIndicator, state.hud.meleeCooldown);
              }
              if (typeof window.closePreRoundHeroSelect === 'function') window.closePreRoundHeroSelect();
              resetAllPlayersForRound();
              updateHUDForLocalPlayer();
              startRoundCountdown(COUNTDOWN_SECONDS);
              if (socket) socket.emit('startRound', { seconds: COUNTDOWN_SECONDS });
            }
          });
        } else {
          // Fallback: no hero select available, go straight to round
          window._roundTransition = false;
          resetAllPlayersForRound();
          updateHUDForLocalPlayer();
          startRoundCountdown(COUNTDOWN_SECONDS);
          if (socket) socket.emit('startRound', { seconds: COUNTDOWN_SECONDS });
        }
      }, ROUND_BANNER_MS + 1000);
    }
  }

  // ── Hit Candidate Provider ──
  function _registerFFAHitProvider() {
    if (_ffaHitProvider) window.unregisterHitCandidateProvider(_ffaHitProvider);
    _ffaHitProvider = function (excludeEntity, team) {
      if (!state) return [];
      var results = [];
      var excludeTeam = team || 0;
      var ids = Object.keys(state.players);
      for (var i = 0; i < ids.length; i++) {
        var entry = state.players[ids[i]];
        if (!entry || !entry.entity || !entry.entity.alive) continue;
        if (entry.entity === excludeEntity) continue;
        // Skip non-hostile (same-team in TDM) via the ONE shared predicate — task 108/F2.
        if (!window.areHostile(excludeTeam, entry.team || 0, state.mode)) continue;
        results.push({ entity: entry.entity, id: ids[i], team: entry.team || 0 });
      }
      // Training mode: include static targets
      if (state.trainingEntities) {
        for (var ti = 0; ti < state.trainingEntities.length; ti++) {
          var te = state.trainingEntities[ti];
          if (!te.alive || te === excludeEntity) continue;
          results.push({ entity: te, id: 'target_' + ti, team: 0 });
        }
      }
      return results;
    };
    window.registerHitCandidateProvider(_ffaHitProvider);
  }

  function _unregisterFFAHitProvider() {
    if (_ffaHitProvider) {
      window.unregisterHitCandidateProvider(_ffaHitProvider);
      _ffaHitProvider = null;
    }
  }

  // Build all other players' hit targets (excluding the shooter and teammates in TDM)
  function buildHitTargets(shooterId) {
    var shooterEntry = state.players[shooterId];
    var shooterEntity = shooterEntry ? shooterEntry.entity : null;
    var shooterTeam = shooterEntry ? shooterEntry.team : 0;
    var candidates = window.getAllHitCandidates(shooterEntity, shooterTeam);
    var targets = [];
    var entities = [];
    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i];
      // Victim resolution is by ENTITY (applyCombatHit / task 108), never by a playerId field —
      // the shared fire engine reads `target.entity`. The old `playerId: c.id` here was the last
      // vestige of Finding D (a stale playerId that could go undefined); deleted so no future reader
      // can resurrect it. If you need attribution, resolve it from the entity, as the seam does.
      targets.push({ segments: c.entity.getHitSegments(), entity: c.entity });
      entities.push(c.entity);
    }
    return { targets: targets, entities: entities };
  }

  function getPlayerDirection(id) {
    var entry = state.players[id];
    if (!entry) return new THREE.Vector3(0, 0, -1);
    if (id === state.localId) {
      var dir = new THREE.Vector3();
      camera.getWorldDirection(dir);
      return dir;
    }
    var inp = entry.entity.input;
    if (inp.forward && inp.forward.isVector3) return inp.forward.clone().normalize();
    if (inp.forward && Array.isArray(inp.forward) && inp.forward.length === 3) {
      return new THREE.Vector3(inp.forward[0], inp.forward[1], inp.forward[2]).normalize();
    }
    return new THREE.Vector3(0, 0, -1);
  }

  function getPlayerOrigin(id) {
    if (id === state.localId) return camera.position.clone();
    var entry = state.players[id];
    return entry ? entry.entity.position.clone() : new THREE.Vector3();
  }

  function handleReload(id, now) {
    var entry = state.players[id];
    if (!entry || !entry.entity) return;
    if (sharedHandleReload(entry.entity.weapon, now, entry.heroId)) {
      if (id === state.localId) sharedSetReloadingUI(false, state.hud.reloadIndicator);
    }
  }

  function handleMelee(id, now) {
    var entry = state.players[id];
    if (!entry || !entry.entity || !entry.entity.alive) return true;
    var ms = state._meleeSwingState[id];
    if (!ms) { ms = { swinging: false, swingEnd: 0 }; state._meleeSwingState[id] = ms; }
    var w = entry.entity.weapon;
    var inp = entry.entity.input;

    if (ms.swinging) {
      if (now >= ms.swingEnd) ms.swinging = false;
      return false;
    }

    if (!inp.meleeDown) return true;
    if (w.reloading) return true;
    if ((now - w.lastMeleeTime) < w.meleeCooldownMs) return true;

    // For remote (non-host, non-AI) players, use precise aim data sent with melee input
    var dir, origin;
    var pending = (id !== state.localId && !entry.isAI) ? state._remoteInputPending[id] : null;
    if (pending && pending.meleeOrigin) {
      origin = new THREE.Vector3(pending.meleeOrigin[0], pending.meleeOrigin[1], pending.meleeOrigin[2]);
    } else {
      origin = getPlayerOrigin(id);
    }
    if (pending && pending.meleeDir) {
      dir = new THREE.Vector3(pending.meleeDir[0], pending.meleeDir[1], pending.meleeDir[2]).normalize();
    } else {
      dir = getPlayerDirection(id);
    }
    // Clear melee aim data after use
    if (pending) { pending.meleeOrigin = null; pending.meleeDir = null; }
    var hitInfo = buildHitTargets(id);

    sharedMeleeAttack(w, origin, dir, {
      solids: state.arena.solids,
      targets: hitInfo.targets,
      onHit: function (target, point, dist, totalDamage, dmgMult) {
        // Route through the central seam (task 108). Victim resolved from the entity inside.
        var ent = target.entity || target;
        var r = window.applyCombatHit({
          shooterEntity: entry.entity,
          shooterId: id,
          victimEntity: ent,
          damage: totalDamage,
          weaponType: 'melee'
        });
        if (!r.applied) return;
        // Cosmetics preserved exactly: hit marker for a local shooter in every applied case…
        if (id === state.localId && typeof playGameSound === 'function') playGameSound('hit_marker', { headshot: (dmgMult || 1) > 1 });
        if (r.isPlayer) {
          if (r.victimId === state.localId && typeof playGameSound === 'function') playGameSound('damage_taken');
          if (r.victimId === state.localId) updateHUDForLocalPlayer();
          if (r.killed) {
            if (id === state.localId && typeof playGameSound === 'function') playGameSound('elimination');
            if (r.victimId === state.localId && typeof playGameSound === 'function') playGameSound('own_death');
          }
        } else {
          // Non-player victim (deployable / training target): shooter-side HUD refresh, as before.
          if (id === state.localId) updateHUDForLocalPlayer();
        }
      }
    });

    ms.swinging = true;
    ms.swingEnd = now + w.meleeSwingMs;
    if (id === state.localId) {
      if (typeof playGameSound === 'function') playGameSound('melee_swing', { heroId: entry.heroId || undefined });
      if (typeof window.triggerFPMeleeSwing === 'function') window.triggerFPMeleeSwing(w.meleeSwingMs);
    } else {
      if (typeof playGameSound === 'function') playGameSound('melee_swing', { heroId: entry.heroId || undefined, _worldPos: entry.entity.position });
    }
    if (entry.entity.triggerMeleeSwing) entry.entity.triggerMeleeSwing(w.meleeSwingMs);

    if (socket && state.isHost) {
      socket.emit('melee', { playerId: id, swingMs: w.meleeSwingMs });
    }

    if (id === state.localId) updateHUDForLocalPlayer();
    inp.meleeDown = false;
    return false;
  }

  function handleShooting(id, now) {
    var entry = state.players[id];
    if (!entry || !entry.entity || !entry.entity.alive) return;
    var w = entry.entity.weapon;
    var inp = entry.entity.input;

    if (inp.reloadPressed) {
      if (sharedStartReload(w, now, entry.heroId)) {
        if (id === state.localId) sharedSetReloadingUI(true, state.hud.reloadIndicator);
      }
      inp.reloadPressed = false;
      return;
    }
    if (w.reloading) return;
    if (!inp.fireDown) return;
    if ((now - w.lastShotTime) < w.cooldownMs) return;
    if (w.ammo <= 0) {
      if (id === state.localId && typeof playGameSound === 'function') playGameSound('dry_fire');
      if (sharedStartReload(w, now, entry.heroId)) {
        if (id === state.localId) sharedSetReloadingUI(true, state.hud.reloadIndicator);
      }
      return;
    }
    // Mana-per-shot check: block firing if not enough mana
    if (w.manaCostPerShot > 0 && entry.entity && entry.entity.abilityManager) {
      var _amFFA = entry.entity.abilityManager;
      if (_amFFA.hasMana && _amFFA.hasMana() && _amFFA.getMana() < w.manaCostPerShot) {
        if (id === state.localId && typeof playGameSound === 'function') playGameSound('dry_fire');
        return;
      }
    }

    var hitInfo = buildHitTargets(id);
    var tracerColor = (id === state.localId) ? 0x66ffcc : 0x66aaff;

    // Compute effective spread (scope reduces spread for local player)
    var effectiveSpread = w.spreadRad;
    if (inp.sprint) effectiveSpread = w.sprintSpreadRad;
    if (id === state.localId && state._scopeResult && state._scopeResult.adsActive) {
      effectiveSpread *= state._scopeResult.spreadMultiplier;
    }

    var fireOpts = {
      spreadOverride: effectiveSpread,
      heroId: entry.heroId || undefined,
      solids: state.arena.solids,
      targets: hitInfo.targets,
      projectileTargetEntities: hitInfo.entities,
      tracerColor: tracerColor,
      worldPos: (id !== state.localId) ? getPlayerOrigin(id) : null,
      onHit: function (target, point, dist, pelletIdx, damageMultiplier) {
        // Route through the central seam (task 108). Victim resolved from the entity inside.
        var ent = target.entity || target;
        var mult = w.ignoreHeadshots ? 1.0 : (damageMultiplier || 1.0);
        var r = window.applyCombatHit({
          shooterEntity: entry.entity,
          shooterId: id,
          victimEntity: ent,
          damage: w.damage * mult,
          weaponType: w.modelType || 'gun'
        });
        if (!r.applied) return;
        // Cosmetics preserved exactly: hit marker for a local shooter in every applied case…
        if (id === state.localId && typeof playGameSound === 'function') playGameSound('hit_marker', { headshot: mult > 1 });
        if (r.isPlayer) {
          if (r.victimId === state.localId && typeof playGameSound === 'function') playGameSound('damage_taken');
          if (r.victimId === state.localId) updateHUDForLocalPlayer();
          // Lifesteal healed the shooter inside the seam — refresh the local shooter's HUD, as before.
          if (window.applyWeaponModifierEffects && id === state.localId) updateHUDForLocalPlayer();
          if (r.killed) {
            if (id === state.localId && typeof playGameSound === 'function') playGameSound('elimination');
            if (r.victimId === state.localId && typeof playGameSound === 'function') playGameSound('own_death');
            return false; // tell the projectile engine to stop this pellet
          }
        } else {
          // Non-player victim (deployable / training target): shooter-side HUD refresh, as before.
          if (id === state.localId) updateHUDForLocalPlayer();
        }
      },
      onPelletFired: function (pelletResult) {
        if (state.isHost && socket) {
          try {
            var shotOrigin = getPlayerOrigin(id);
            shotOrigin.add(getPlayerDirection(id).multiplyScalar(0.2)).add(new THREE.Vector3(0, -0.05, 0));
            if (w.projectileSpeed && w.projectileSpeed > 0) {
              var shotData = {
                o: [shotOrigin.x, shotOrigin.y, shotOrigin.z],
                d: pelletResult.dir ? [pelletResult.dir.x, pelletResult.dir.y, pelletResult.dir.z] : [0, 0, -1],
                c: tracerColor,
                s: w.projectileSpeed,
                g: w.projectileGravity || 0,
                w: w.modelType
              };
              // Include lock-on target player ID for client-side visual tracking
              if (pelletResult.lockOnTarget) {
                var pids = Object.keys(state.players);
                for (var li = 0; li < pids.length; li++) {
                  if (state.players[pids[li]] && state.players[pids[li]].entity === pelletResult.lockOnTarget) {
                    shotData.lt = pids[li];
                    shotData.ltr = pelletResult.lockOnTurnRate || 0;
                    if (pelletResult.lockOnTargetHead) shotData.lth = true;
                    break;
                  }
                }
              }
              socket.emit('shot', shotData);
            } else if (pelletResult && pelletResult.point) {
              socket.emit('shot', {
                o: [shotOrigin.x, shotOrigin.y, shotOrigin.z],
                e: [pelletResult.point.x, pelletResult.point.y, pelletResult.point.z],
                c: tracerColor,
                w: w.modelType
              });
            }
          } catch (e) { console.warn('ffa: shot emit failed:', e); }
        }
      }
    };

    var result;
    if (w.burst && window.sharedStartBurst) {
      var _id = id;
      var originFn = function () {
        var o = getPlayerOrigin(_id);
        o.add(getPlayerDirection(_id).multiplyScalar(0.2)).add(new THREE.Vector3(0, -0.05, 0));
        return o;
      };
      var dirFn = function () { return getPlayerDirection(_id); };
      result = window.sharedStartBurst(w, originFn, dirFn, fireOpts);
    } else {
      var dir = getPlayerDirection(id);
      var origin = getPlayerOrigin(id);
      origin.add(dir.clone().multiplyScalar(0.2)).add(new THREE.Vector3(0, -0.05, 0));
      result = sharedFireWeapon(w, origin, dir, fireOpts);
    }

    // isMelee weapons: trigger swing animation after fire
    if (w.isMelee) {
      var ms = state._meleeSwingState[id];
      if (!ms) { ms = { swinging: false, swingEnd: 0 }; state._meleeSwingState[id] = ms; }
      ms.swinging = true;
      ms.swingEnd = now + (w.meleeSwingMs || 350);
      if (id === state.localId) {
        if (typeof playGameSound === 'function') playGameSound('melee_swing', { heroId: entry.heroId || undefined });
        if (typeof window.triggerFPMeleeSwing === 'function') window.triggerFPMeleeSwing(w.meleeSwingMs || 350);
      } else {
        if (typeof playGameSound === 'function') playGameSound('melee_swing', { heroId: entry.heroId || undefined, _worldPos: entry.entity.position });
      }
      if (entry.entity.triggerMeleeSwing) entry.entity.triggerMeleeSwing(w.meleeSwingMs || 350);
      if (socket && state.isHost) socket.emit('melee', { playerId: id, swingMs: w.meleeSwingMs || 350 });
    }

    // Consume mana per shot if applicable
    if (w.manaCostPerShot > 0 && entry.entity && entry.entity.abilityManager) {
      var _amShot = entry.entity.abilityManager;
      if (_amShot.consumeMana) _amShot.consumeMana(w.manaCostPerShot);
    }
    if (id === state.localId) updateHUDForLocalPlayer();
    if (result.magazineEmpty) {
      if (sharedStartReload(w, now, entry.heroId)) {
        if (id === state.localId) sharedSetReloadingUI(true, state.hud.reloadIndicator);
      }
    }
  }

  // ── Shared Input / Ability Functions ──
  // These are used by both simulateHostTick and simulateClientTick to ensure
  // identical behavior for the local player regardless of host vs client role.

  /**
   * Apply local input to the player entity, run physics, sync mesh/camera.
   * Returns the raw input object for use in ability activation.
   */
  function applyLocalInput(entry, dt) {
    var p = entry.entity;
    var rawInput = window.getInputState ? window.getInputState() : {};

    // Suppress fire/secondary until button release (set by ability confirm/cancel)
    if (p._suppressFireUntilRelease) {
      if (!rawInput.fireDown) delete p._suppressFireUntilRelease;
      else rawInput.fireDown = false;
    }
    if (p._suppressSecondaryUntilRelease) {
      if (!rawInput.secondaryDown) delete p._suppressSecondaryUntilRelease;
      else rawInput.secondaryDown = false;
    }

    var enabled = !!state.inputEnabled;
    p.input.moveX = enabled ? (rawInput.moveX || 0) : 0;
    p.input.moveZ = enabled ? (rawInput.moveZ || 0) : 0;
    p.input.sprint = enabled && !!rawInput.sprint;
    p.input.jump = enabled && !!rawInput.jump;
    p.input.jumpHeld = enabled && !!rawInput.jumpHeld;
    p.input.fireDown = enabled && !!rawInput.fireDown;
    p.input.meleeDown = enabled && !!rawInput.meleePressed;
    p.input.secondaryDown = enabled && !!rawInput.secondaryDown;
    p.input.ability1 = enabled && !!rawInput.ability1;
    p.input.ability2 = enabled && !!rawInput.ability2;
    p.input.ability3 = enabled && !!rawInput.ability3;
    if (enabled && rawInput.reloadPressed) p.input.reloadPressed = true;

    // Movement freezes (meditating, building, grapple-stunned)
    p.applyMovementFreezes(p.input);

    // Hide respawn hero prompt on first movement (500ms grace period)
    if (state._respawnHeroPromptActive
        && (performance.now() - state._respawnHeroPromptShownAt > 500)
        && (rawInput.moveX || rawInput.moveZ)) {
      hideRespawnHeroPrompt();
    }

    sharedSetCrosshairBySprint(!!rawInput.sprint, p.weapon.spreadRad, p.weapon.sprintSpreadRad);

    // Physics
    var prevGrounded = p.grounded;
    updateFullPhysics(
      p,
      { moveX: p.input.moveX, moveZ: p.input.moveZ, sprint: p.input.sprint, jump: p.input.jump, jumpHeld: !!rawInput.jumpHeld },
      { colliders: state.arena.colliders, solids: state.arena.solids },
      dt
    );
    p._hitboxYaw = camera.rotation.y;
    p._syncMeshPosition();
    p.syncCameraWithModeCheck();

    // Stamina HUD
    sharedUpdateStaminaUI(p._currentStamina, p.sprintStamina, !!rawInput.sprint, state.hud.staminaBarContainer, state.hud.staminaFill);

    // Movement sounds
    if (typeof playGameSound === 'function') {
      var _hid = entry.heroId || undefined;
      var now = performance.now();
      if (prevGrounded && !p.grounded) playGameSound('jump', { heroId: _hid });
      if (!prevGrounded && p.grounded) playGameSound('land', { heroId: _hid });
      var moving = (p.input.moveX !== 0 || p.input.moveZ !== 0);
      if (moving && p.grounded && typeof playFootstepIfDue === 'function') {
        playFootstepIfDue(!!p.input.sprint, entry.heroId, now);
      }
    }

    return rawInput;
  }

  /**
   * Activate abilities for a player using input state and per-player secondary tracking.
   * @param {Object} entry - player entry from state.players
   * @param {Object} rawInput - input object (from applyLocalInput or entity.input)
   * @param {Object} secondaryPrevRef - { prev: boolean } for tracking secondary rising edge
   */
  function activateAbilitiesForPlayer(entry, rawInput, secondaryPrevRef) {
    var p = entry.entity;
    if (!p || !p.abilityManager) return;

    var secDown = !!rawInput.secondaryDown;
    // Check if an ability consumed fire/secondary this frame
    var consumedSec = !!(p._consumedSecondary);
    if (p._consumedSecondary) delete p._consumedSecondary;
    if (p._consumedFire) {
      p.input.fireDown = false;
      delete p._consumedFire;
    }
    var secJustPressed = secDown && !secondaryPrevRef.prev && !consumedSec;
    secondaryPrevRef.prev = secDown;

    var abState = p.abilityManager.getHUDState();
    for (var i = 0; i < abState.length; i++) {
      var abilityKey = abState[i].key;
      var keyActive = abilityKey === 'secondaryDown' ? secJustPressed : rawInput[abilityKey];
      if (keyActive) {
        p.abilityManager.activate(abState[i].id);
      }
    }
  }

  // ── Training Entity Tick ──

  function tickTrainingBots(dt) {
    if (!state || !state.trainingMode) return;
    var ids = Object.keys(state.players);
    for (var i = 0; i < ids.length; i++) {
      var entry = state.players[ids[i]];
      if (!entry || !entry.isTrainingBot || !entry.trainingBot) continue;
      entry.trainingBot.update(dt, camera.position);
      entry.alive = entry.trainingBot.alive;
      // Reset kill-counted flag on respawn
      if (entry.trainingBot.alive) {
        entry.trainingBot._countedKill = false;
      }
    }
  }

  function tickTrainingTargets() {
    if (!state || !state.trainingEntities) return;
    for (var i = 0; i < state.trainingEntities.length; i++) {
      state.trainingEntities[i].update();
    }
  }

  // ── Host Tick ──

  function simulateHostTick(dt) {
    if (!state) return;
    var ids = Object.keys(state.players);
    var now = performance.now();
    var _cachedLocalInput = null; // cached for reuse in ability phase

    // Initialize per-player secondary tracking
    if (!state._secondaryPrev) state._secondaryPrev = {};

    // Phase 1: Apply inputs and update physics for all players
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var entry = state.players[id];
      if (!entry || !entry.entity) continue;

      // Handle respawning
      if (!entry.alive && entry.respawnAt > 0 && now >= entry.respawnAt) {
        respawnPlayer(id);
      }
      if (!entry.alive) continue;

      // AI players are updated via tickAIPlayers() — skip regular input/physics
      if (entry.isAI) continue;
      // Training bots are updated via tickTrainingBots() — skip regular input/physics
      if (entry.isTrainingBot) continue;

      // Apply local or remote input
      if (id === state.localId) {
        _cachedLocalInput = applyLocalInput(entry, dt);
      } else {
        // Remote player
        var ri = state._remoteInputs[id] || {};
        var pending = state._remoteInputPending[id] || {};
        var activeRound = !!(state.match && state.match.roundActive);

        entry.entity.input.moveX = activeRound ? (ri.moveX || 0) : 0;
        entry.entity.input.moveZ = activeRound ? (ri.moveZ || 0) : 0;
        entry.entity.input.sprint = activeRound && !!ri.sprint;
        entry.entity.input.jump = activeRound && !!(ri.jump || pending.jump);
        entry.entity.input.jumpHeld = activeRound && !!ri.jumpHeld;
        entry.entity.input.fireDown = activeRound && !!ri.fireDown;
        entry.entity.input.meleeDown = activeRound && !!(ri.meleeDown || pending.melee);
        entry.entity.input.reloadPressed = activeRound && !!(ri.reloadPressed || pending.reload);
        entry.entity.input.ability1 = activeRound && !!(ri.ability1 || pending.ability1);
        entry.entity.input.ability2 = activeRound && !!(ri.ability2 || pending.ability2);
        entry.entity.input.ability3 = activeRound && !!(ri.ability3 || pending.ability3);
        entry.entity.input.secondaryDown = activeRound && !!ri.secondaryDown;
        // Suppress fire/secondary until release for remote players
        if (entry.entity._suppressFireUntilRelease) {
          if (!ri.fireDown) delete entry.entity._suppressFireUntilRelease;
          else entry.entity.input.fireDown = false;
        }
        if (entry.entity._suppressSecondaryUntilRelease) {
          if (!ri.secondaryDown) delete entry.entity._suppressSecondaryUntilRelease;
          else entry.entity.input.secondaryDown = false;
        }

        // Movement freezes (meditating, building, grapple-stunned)
        entry.entity.applyMovementFreezes(entry.entity.input);

        if (ri.forward && Array.isArray(ri.forward) && ri.forward.length === 3) {
          entry.entity.input.forward = new THREE.Vector3(ri.forward[0], ri.forward[1], ri.forward[2]);
        }

        // Compute world-space move direction from their forward vector
        var fwd = (entry.entity.input.forward && entry.entity.input.forward.isVector3)
          ? entry.entity.input.forward.clone()
          : new THREE.Vector3(0, 0, -1);
        fwd.y = 0;
        if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
        fwd.normalize();
        var right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
        var moveDir = new THREE.Vector3();
        moveDir.addScaledVector(fwd, entry.entity.input.moveZ || 0);
        moveDir.addScaledVector(right, entry.entity.input.moveX || 0);
        if (moveDir.lengthSq() > 1e-6) moveDir.normalize(); else moveDir.set(0, 0, 0);

        var prevGroundedRemote = entry.entity.grounded;
        updateFullPhysics(
          entry.entity,
          { worldMoveDir: moveDir, sprint: entry.entity.input.sprint, jump: entry.entity.input.jump, jumpHeld: !!ri.jumpHeld },
          { colliders: state.arena.colliders, solids: state.arena.solids },
          dt
        );
        entry.entity.input.jump = false;

        // Sync hitbox yaw from their forward vector
        var riFwd = ri.forward;
        if (riFwd && Array.isArray(riFwd) && riFwd.length === 3) {
          entry.entity._hitboxYaw = Math.atan2(riFwd[0], riFwd[2]);
        }
        entry.entity._meshGroup.rotation.set(0, entry.entity._hitboxYaw, 0);
        entry.entity._syncMeshPosition();

        // Movement sounds for remote players (spatial)
        if (typeof playGameSound === 'function') {
          var remotePos = entry.entity.position;
          var _rhid = entry.heroId || undefined;
          if (prevGroundedRemote && !entry.entity.grounded) playGameSound('jump', { heroId: _rhid, _worldPos: remotePos });
          if (!prevGroundedRemote && entry.entity.grounded) playGameSound('land', { heroId: _rhid, _worldPos: remotePos });
          var remoteMoving = (entry.entity.input.moveX !== 0 || entry.entity.input.moveZ !== 0);
          if (remoteMoving && entry.entity.grounded && typeof playFootstepIfDue === 'function') {
            playFootstepIfDue(!!entry.entity.input.sprint, entry.heroId, now, remotePos);
          }
        }

        // Clear pending one-shot flags
        if (state._remoteInputPending[id]) {
          state._remoteInputPending[id].jump = false;
          state._remoteInputPending[id].reload = false;
          state._remoteInputPending[id].melee = false;
          state._remoteInputPending[id].ability1 = false;
          state._remoteInputPending[id].ability2 = false;
          state._remoteInputPending[id].ability3 = false;
        }
      }
    }

    // Phase 1b: AI players — update AI state machine, physics, and shooting
    if (state.match.roundActive) {
      tickAIPlayers(dt);
    }

    // Phase 1b2: Training bot patrol + physics (training mode only)
    tickTrainingBots(dt);
    // Phase 1b3: Training target respawn timers (training mode only)
    tickTrainingTargets();

    // Phase 1c: Ability updates and activation for all players
    var dtMs = dt * 1000;
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var entry = state.players[id];
      // Stamp the wrapper's team + owner id onto the entity so deployables (the Drone Pilot's CC and
      // drone) — which live OUTSIDE state.players — can inherit their owner's team and attribution id
      // (task 102). Without this, player._team / player._dpOwnerId are never set, so the deployables
      // are teamless (team 0) and unowned: they damage allies, allied AI targets them, and the owner
      // can shoot their own. Cheap two writes; kept current so a between-round team change is picked up.
      if (entry && entry.entity) {
        entry.entity._team = entry.team || 0;
        entry.entity._dpOwnerId = id;
      }
      if (!entry || !entry.entity || !entry.entity.abilityManager || entry.isTrainingBot) continue;
      entry.entity.abilityManager.update(dtMs);

      // Initialize per-player secondary prev tracking
      if (!state._secondaryPrev[id]) state._secondaryPrev[id] = { prev: false };

      if (id === state.localId) {
        // Local player ability activation (reuse cached input)
        if (state.inputEnabled) {
          activateAbilitiesForPlayer(entry, _cachedLocalInput || {}, state._secondaryPrev[id]);
        }
      } else if (!entry.isAI) {
        // Remote player ability activation (use entity.input already set from network)
        activateAbilitiesForPlayer(entry, entry.entity.input, state._secondaryPrev[id]);
      }
    }

    // Phase 1d: Death sweep — catch kills from ability/deployable damage (abilities call takeDamage
    // but don't handle death/respawn like handleShooting/handleMelee do). NOT gated on roundActive
    // (task 101): this is the universal backstop that keeps the wrapper entry.alive from diverging from
    // entry.entity.alive for ANY damage source, in any round state — the divergence that froze the DP
    // deployables and left the round unable to end.
    if (state.isHost) {
      for (var i = 0; i < ids.length; i++) {
        var did = ids[i];
        var dEntry = state.players[did];
        if (!dEntry || !dEntry.entity) continue;
        if (dEntry.isTrainingBot) continue; // training bots handle own death/respawn
        // Entity marked dead by takeDamage() but state entry still alive = missed death
        if (!dEntry.entity.alive && dEntry.alive) {
          // Attribute kill: find killer by matching _lastDamagedByEntity (resolved BEFORE applyKill so
          // it can record the kill). The sweep can also fire on an unattributed death (killerId null).
          var killerId = null;
          var killerEntity = dEntry.entity._lastDamagedByEntity;
          if (killerEntity) {
            for (var ki = 0; ki < ids.length; ki++) {
              var kEntry = state.players[ids[ki]];
              if (kEntry && kEntry.entity === killerEntity) { killerId = ids[ki]; break; }
            }
            delete dEntry.entity._lastDamagedByEntity;
          }
          // Unified bookkeeping (task 130): marks dead, schedules respawn, records the kill, AND clears
          // the victim's lifesteal stacks — the step this sweep used to skip (F6). Attribution-specific
          // sounds + HUD stay here as cosmetics.
          applyKill(did, dEntry, killerId, 'ability');
          if (killerId) {
            if (killerId === state.localId && typeof playGameSound === 'function') playGameSound('elimination');
            if (did === state.localId && typeof playGameSound === 'function') playGameSound('own_death');
          }
          if (did === state.localId) updateHUDForLocalPlayer();
        }
      }
    }

    // Scope/ADS for local player: if hero has weapon.scope and no ability consumed secondaryDown
    state._scopeResult = { adsActive: false, spreadMultiplier: 1.0 };
    var localEntry = state.players[state.localId];
    var _localSecondaryDown = _cachedLocalInput ? !!_cachedLocalInput.secondaryDown : false;
    if (localEntry && localEntry.entity && localEntry.alive) {
      var hasSecondaryAbility = false;
      if (localEntry.entity.abilityManager) {
        var scopeHud = localEntry.entity.abilityManager.getHUDState();
        for (var si = 0; si < scopeHud.length; si++) {
          if (scopeHud[si].key === 'secondaryDown') { hasSecondaryAbility = true; break; }
        }
      }
      if (!hasSecondaryAbility && window.updateScopeADS && localEntry.entity.weapon) {
        state._scopeResult = window.updateScopeADS(localEntry.entity.weapon, _localSecondaryDown, dt);
      } else if (window.updateScopeADS) {
        window.updateScopeADS(localEntry.entity.weapon, false, dt);
      }
    }

    // Phase 2: Combat (melee + shooting) for human players after all physics
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var entry = state.players[id];
      if (!entry || !entry.entity || !entry.alive || entry.isAI || entry.isTrainingBot) continue;
      // isMelee weapons: V-key triggers weapon fire (same as left-click)
      if (entry.entity.weapon && entry.entity.weapon.isMelee && entry.entity.input.meleeDown) {
        entry.entity.input.fireDown = true;
        entry.entity.input.meleeDown = false;
      }
      // Combat suppression (sprint lockout, ability preview, meditating, DP mode, building, grapple stun)
      entry.entity.applyCombatSuppression(entry.entity.input);
      var ms = state._meleeSwingState[id];
      var canShoot = handleMelee(id, now);
      // isMelee weapons: always try handleShooting (cooldown guard is sufficient)
      // non-isMelee: only when not in V-key melee swing
      var isMeleeWeapon = entry.entity.weapon && entry.entity.weapon.isMelee;
      if (isMeleeWeapon || (canShoot && (!ms || !ms.swinging))) handleShooting(id, now);
      handleReload(id, now);
    }

    // Phase 2b: Drain DP shot event queue (turret/drone fire → LAN clients)
    if (window._dpPendingShots && window._dpPendingShots.length && socket) {
      for (var dsi = 0; dsi < window._dpPendingShots.length; dsi++) {
        socket.emit('shot', window._dpPendingShots[dsi]);
      }
      window._dpPendingShots.length = 0;
    }

    // Phase 3: Update projectiles
    if (typeof updateProjectiles === 'function') updateProjectiles(dt);
    if (typeof window.sharedUpdateBursts === 'function') window.sharedUpdateBursts(performance.now());

    // Phase 4: Hitbox viz
    if (window.devShowHitboxes && window.updateHitboxVisuals) window.updateHitboxVisuals();

    // Phase 5: Update 3D health bars for remote players
    for (var i = 0; i < ids.length; i++) {
      if (ids[i] === state.localId) continue;
      var entry = state.players[ids[i]];
      if (entry && entry.entity && entry.entity.alive && typeof entry.entity.update3DHealthBar === 'function') {
        entry.entity.update3DHealthBar(camera.position, state.arena.solids, { checkLOS: true });
      }
    }

    // Phase 5b: Weapon modifier overlay updates (lifesteal stack indicators)
    if (window.updateWeaponModifierOverlays) {
      window.updateWeaponModifierOverlays(state.localId, function (vid) {
        var e = state.players[vid];
        if (e) return e.entity;
        // Training bot IDs like 'bot_0' resolved via trainingBot.player
        if (state.trainingMode && vid.indexOf('bot_') === 0) {
          var idx = parseInt(vid.substring(4), 10);
          var bEntry = state.players['tbot_' + idx];
          return (bEntry && bEntry.trainingBot && bEntry.trainingBot.alive) ? bEntry.trainingBot.player : null;
        }
        return null;
      }, camera.position, state.arena ? state.arena.solids : null);
    }

    // Phase 6: Send snapshot
    maybeSendSnapshot(now);

    // Phase 7: Update health/ability/mana HUD for local player
    updateHUDForLocalPlayer();
    var localAbm = state.players[state.localId];
    if (localAbm && localAbm.entity && localAbm.entity.abilityManager && typeof window.updateAbilityHUD === 'function') {
      window.updateAbilityHUD(localAbm.entity.abilityManager.getHUDState());
    }
    if (localAbm && localAbm.entity && localAbm.entity.abilityManager) {
      var _am = localAbm.entity.abilityManager;
      if (_am.hasMana && _am.hasMana() && typeof window.updateManaHUD === 'function') {
        window.updateManaHUD(_am.getMana(), _am.getMaxMana());
      } else if (typeof window.updateManaHUD === 'function') {
        window.updateManaHUD(null);
      }
    }

    // Phase 8: Update audio listener for spatial sound
    if (typeof window.updateAudioListener === 'function') {
      window.updateAudioListener(camera.position, camera.quaternion);
    }
  }

  var lastSnapshotMs = 0;
  function maybeSendSnapshot(nowMs, force) {
    if (!socket) return;
    if (!force && (nowMs - lastSnapshotMs) < SNAPSHOT_RATE) return;
    lastSnapshotMs = nowMs;

    var playersSnap = {};
    var ids = Object.keys(state.players);

    // Build set of entities currently being grappled so we can flag them
    var grappledEntities = {};
    for (var gi = 0; gi < ids.length; gi++) {
      var ge = state.players[ids[gi]];
      if (ge && ge.entity && ge.entity._grappleTarget) {
        // Find which player id this target entity belongs to
        for (var gj = 0; gj < ids.length; gj++) {
          var ge2 = state.players[ids[gj]];
          if (ge2 && ge2.entity === ge.entity._grappleTarget) {
            grappledEntities[ids[gj]] = true;
            break;
          }
        }
      }
    }

    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var entry = state.players[id];
      if (!entry || !entry.entity) continue;
      var snap = {
        pos: [entry.entity.position.x, entry.entity.position.y, entry.entity.position.z],
        feetY: entry.entity.feetY,
        grounded: entry.entity.grounded,
        vVel: entry.entity.verticalVelocity || 0,
        airJumps: entry.entity._airJumpsUsed || 0,
        health: entry.entity.health,
        alive: entry.alive,
        yaw: entry.entity._hitboxYaw,
        ammo: entry.entity.weapon.ammo,
        magSize: entry.entity.weapon.magSize,
        reloading: entry.entity.weapon.reloading,
        reloadEnd: entry.entity.weapon.reloadEnd,
        team: entry.team || 0,
        heroId: entry.heroId || 'marksman'
      };
      if (grappledEntities[id]) snap.grappled = true;
      // Drone Pilot state
      if (entry.entity._dpCC) {
        var dpcc = entry.entity._dpCC;
        snap.dp = {
          mode: entry.entity._dpMode || 'body',
          cc: {
            pos: [dpcc.position.x, dpcc.position.y, dpcc.position.z],
            yaw: dpcc.yaw,
            hp: dpcc.entity.health,
            mhp: dpcc.entity.maxHealth,
            door: dpcc.doorOpen,
            w: dpcc.ccWidth, d: dpcc.ccDepth, h: dpcc.ccHeight
          }
        };
        if (entry.entity._dpDrone) {
          var dpdr = entry.entity._dpDrone;
          snap.dp.drone = {
            pos: dpdr.entity ? [dpdr.entity.position.x, dpdr.entity.position.y, dpdr.entity.position.z] : null,
            yaw: dpdr.entity ? dpdr.entity._hitboxYaw : 0,
            hp: dpdr.entity ? dpdr.entity.health : 0,
            mhp: dpdr.entity ? dpdr.entity.maxHealth : 100,
            alive: dpdr.alive
          };
        }
        if (entry.entity._dpMode === 'turret' && dpcc.meshGroup && dpcc.meshGroup._turretPivot) {
          snap.dp.tRot = [dpcc.meshGroup._turretPivot.rotation.x, dpcc.meshGroup._turretPivot.rotation.y];
        }
      } else if (entry.entity._dpBuilding) {
        snap.dp = {
          building: true,
          buildPos: entry.entity._dpPlaceDest ? [entry.entity._dpPlaceDest.x, entry.entity._dpPlaceDest.y, entry.entity._dpPlaceDest.z] : null,
          buildYaw: entry.entity._dpPlaceYaw || 0,
          buildProgress: (entry.entity._dpBuildTimer || 0) / 12000
        };
      }
      playersSnap[id] = snap;
    }

    socket.emit('snapshot', {
      players: playersSnap,
      scores: state.match.scores,
      t: nowMs
    });
  }

  // ── Client Tick ──

  function simulateClientTick(dt) {
    if (!state || !state.localId) return;
    var entry = state.players[state.localId];
    if (!entry || !entry.entity) return;

    var now = performance.now();
    var p = entry.entity;

    // Client-side prediction: restore predicted state before physics
    if (entry.alive && _predictedPos) {
      p.position.copy(_predictedPos);
      p.feetY = _predictedFeetY;
      p.verticalVelocity = _predictedVVel;
      p.grounded = _predictedGrounded;
    }

    // Shared input reading, stun blocking, physics, stamina, sounds
    var rawInput = applyLocalInput(entry, dt);
    var enabled = !!state.inputEnabled;

    // Save prediction state after physics
    if (entry.alive) {
      _predictedPos = p.position.clone();
      _predictedFeetY = p.feetY;
      _predictedVVel = p.verticalVelocity;
      _predictedGrounded = p.grounded;
    }

    // isMelee weapons: V-key triggers weapon fire (same as left-click)
    if (p.weapon && p.weapon.isMelee && p.input.meleeDown) {
      p.input.fireDown = true;
      p.input.meleeDown = false;
    }

    // Handle local reload completion
    if (p.weapon.reloading && now >= p.weapon.reloadEnd) {
      if (sharedHandleReload(p.weapon, now, entry.heroId)) {
        sharedSetReloadingUI(false, state.hud.reloadIndicator);
      }
    }
    if (p.input.reloadPressed && !p.weapon.reloading) {
      if (sharedStartReload(p.weapon, now, entry.heroId)) {
        sharedSetReloadingUI(true, state.hud.reloadIndicator);
      }
      p.input.reloadPressed = false;
    }

    // Capture melee intent before prediction consumes it (needed for host input send)
    var meleeIntent = !!p.input.meleeDown;

    // Client-side melee prediction (animation + sound + HUD only, no damage)
    var clientMs = state._meleeSwingState[state.localId];
    if (!clientMs) { clientMs = { swinging: false, swingEnd: 0 }; state._meleeSwingState[state.localId] = clientMs; }
    if (clientMs.swinging && now >= clientMs.swingEnd) clientMs.swinging = false;
    // isMelee weapon fire prediction (swing animation on left-click, before host confirms)
    if (entry.alive && p.weapon && p.weapon.isMelee && p.input.fireDown && !clientMs.swinging) {
      var w = p.weapon;
      if (!w.reloading && (now - w.lastShotTime) >= w.cooldownMs) {
        clientMs.swinging = true;
        clientMs.swingEnd = now + (w.meleeSwingMs || 350);
        w.lastShotTime = now;
        if (typeof playGameSound === 'function') playGameSound('melee_swing', { heroId: entry.heroId || undefined });
        if (typeof window.triggerFPMeleeSwing === 'function') window.triggerFPMeleeSwing(w.meleeSwingMs || 350);
        if (p.triggerMeleeSwing) p.triggerMeleeSwing(w.meleeSwingMs || 350);
      }
    }
    // Standard V-key melee prediction (non-isMelee heroes)
    if (entry.alive && p.input.meleeDown && !clientMs.swinging) {
      var w = p.weapon;
      if (!w.reloading && (now - w.lastMeleeTime) >= w.meleeCooldownMs) {
        clientMs.swinging = true;
        clientMs.swingEnd = now + w.meleeSwingMs;
        w.lastMeleeTime = now;
        if (typeof playGameSound === 'function') playGameSound('melee_swing', { heroId: entry.heroId || undefined });
        if (typeof window.triggerFPMeleeSwing === 'function') window.triggerFPMeleeSwing(w.meleeSwingMs);
        if (p.triggerMeleeSwing) p.triggerMeleeSwing(w.meleeSwingMs);
      }
    }
    p.input.meleeDown = false;

    // Interpolate remote players
    var ids = Object.keys(state.players);
    for (var i = 0; i < ids.length; i++) {
      var rid = ids[i];
      if (rid === state.localId) continue;
      var re = state.players[rid];
      if (!re || !re.entity) continue;
      var interp = _remoteInterp[rid];
      if (interp && interp.to) {
        re.entity.position.lerp(interp.to, LERP_RATE);
        re.entity.feetY += (interp.toFeetY - re.entity.feetY) * LERP_RATE;
        re.entity._syncMeshPosition();
      }
      if (re.entity.alive && typeof re.entity.update3DHealthBar === 'function') {
        re.entity.update3DHealthBar(camera.position, state.arena.solids, { checkLOS: true });
      }
      // Interpolate remote drone mesh position
      var rd = _remoteDP[rid];
      if (rd && rd.droneMesh && rd.droneInterp && rd.droneInterp.to && rd.droneMesh.visible) {
        rd.droneMesh.position.lerp(rd.droneInterp.to, LERP_RATE);
      }
    }

    if (typeof updateProjectiles === 'function') updateProjectiles(dt);
    if (window.devShowHitboxes && window.updateHitboxVisuals) window.updateHitboxVisuals();

    // Update audio listener for spatial sound
    if (typeof window.updateAudioListener === 'function') {
      window.updateAudioListener(camera.position, camera.quaternion);
    }

    // Send input to host
    if (socket && entry.alive) {
      var dir = new THREE.Vector3();
      camera.getWorldDirection(dir);
      var inputPacket = {
        moveX: p.input.moveX,
        moveZ: p.input.moveZ,
        sprint: p.input.sprint,
        jump: enabled && !!rawInput.jump,
        jumpHeld: enabled && !!rawInput.jumpHeld,
        fireDown: p.input.fireDown,
        reloadPressed: enabled && !!rawInput.reloadPressed,
        meleeDown: meleeIntent,
        forward: [dir.x, dir.y, dir.z],
        ability1: enabled && !!rawInput.ability1,
        ability2: enabled && !!rawInput.ability2,
        ability3: enabled && !!rawInput.ability3,
        secondaryDown: enabled && !!rawInput.secondaryDown
      };
      // Include precise aim data with melee so host can use client's exact position/direction
      if (meleeIntent) {
        inputPacket.meleeOrigin = [camera.position.x, camera.position.y, camera.position.z];
        inputPacket.meleeDir = [dir.x, dir.y, dir.z];
      }
      socket.emit('input', inputPacket);
    }

    // Ability update + activation using shared function
    if (!state._secondaryPrev) state._secondaryPrev = {};
    if (!state._secondaryPrev[state.localId]) state._secondaryPrev[state.localId] = { prev: false };
    if (p.abilityManager) {
      p.abilityManager.update(dt * 1000);
      if (enabled) {
        activateAbilitiesForPlayer(entry, rawInput, state._secondaryPrev[state.localId]);
      }
      if (typeof window.updateAbilityHUD === 'function') {
        window.updateAbilityHUD(p.abilityManager.getHUDState());
      }
      if (p.abilityManager.hasMana && p.abilityManager.hasMana() && typeof window.updateManaHUD === 'function') {
        window.updateManaHUD(p.abilityManager.getMana(), p.abilityManager.getMaxMana());
      } else if (typeof window.updateManaHUD === 'function') {
        window.updateManaHUD(null);
      }
    }

    // Sync predicted position after abilities (teleport can move the player)
    if (entry.alive) {
      _predictedPos = p.position.clone();
      _predictedFeetY = p.feetY;
      _predictedVVel = p.verticalVelocity;
      _predictedGrounded = p.grounded;
    }

    // Scope/ADS for client player
    if (window.updateScopeADS && p.weapon) {
      var cHasSecondaryAbility = false;
      if (p.abilityManager) {
        var cHud = p.abilityManager.getHUDState();
        for (var ci = 0; ci < cHud.length; ci++) {
          if (cHud[ci].key === 'secondaryDown') { cHasSecondaryAbility = true; break; }
        }
      }
      if (!cHasSecondaryAbility) {
        window.updateScopeADS(p.weapon, enabled && !!rawInput.secondaryDown, dt);
      } else {
        window.updateScopeADS(p.weapon, false, dt);
      }
    }

    // Burst update for client-side visual projectiles
    if (typeof window.sharedUpdateBursts === 'function') window.sharedUpdateBursts(performance.now());

    updateHUDForLocalPlayer();
  }

  // ── Remote Drone Pilot state sync helpers ──

  function _cleanupRemoteDP(id) {
    var rd = _remoteDP[id];
    if (!rd) return;
    if (typeof window.dpCleanupRemote === 'function') {
      window.dpCleanupRemote(rd);
    }
    delete _remoteDP[id];
  }

  function _cleanupAllRemoteDP() {
    var ids = Object.keys(_remoteDP);
    for (var i = 0; i < ids.length; i++) {
      _cleanupRemoteDP(ids[i]);
    }
    _remoteDP = {};
  }

  function _applyRemoteDPState(id, re, sp) {
    if (!sp.dp) {
      // No DP state — clean up if we had one
      if (_remoteDP[id]) _cleanupRemoteDP(id);
      return;
    }

    var dp = sp.dp;
    var rd = _remoteDP[id];

    // ── Building phase ──
    if (dp.building) {
      if (!rd) { rd = {}; _remoteDP[id] = rd; }
      // Clean up CC/drone if they existed before (shouldn't happen, but safety)
      if (rd.meshGroup) { _cleanupRemoteDP(id); rd = {}; _remoteDP[id] = rd; }
      // Show build preview
      if (dp.buildPos && typeof window.dpBuildRemoteBuildPreview === 'function') {
        if (!rd.buildPreview) {
          rd.buildPreview = window.dpBuildRemoteBuildPreview(dp.buildPos, dp.buildYaw);
        } else {
          rd.buildPreview.position.set(dp.buildPos[0], dp.buildPos[1], dp.buildPos[2]);
        }
      }
      // Hide player body during building
      if (re.entity._meshGroup) re.entity._meshGroup.visible = false;
      return;
    }

    // ── CC exists ──
    if (dp.cc) {
      if (!rd) { rd = {}; _remoteDP[id] = rd; }

      // Remove build preview if transitioning from building
      if (rd.buildPreview && typeof scene !== 'undefined' && scene) {
        scene.remove(rd.buildPreview);
        rd.buildPreview.traverse(function (c) {
          if (c.geometry) c.geometry.dispose();
          if (c.material) c.material.dispose();
        });
        rd.buildPreview = null;
      }

      // Create CC mesh if not yet built
      if (!rd.meshGroup && typeof window.dpBuildRemoteCC === 'function') {
        var ccHandle = window.dpBuildRemoteCC(dp.cc.pos, dp.cc.yaw, dp.cc.w, dp.cc.d, dp.cc.h);
        rd.meshGroup = ccHandle.meshGroup;
        rd.colliders = ccHandle.colliders;
        rd.solids = ccHandle.solids;
        rd.doorCollider = ccHandle.doorCollider;
        rd.doorOpen = ccHandle.doorOpen;
        rd.position = ccHandle.position;
        rd.yaw = ccHandle.yaw;
        rd.ccWidth = ccHandle.ccWidth;
        rd.ccDepth = ccHandle.ccDepth;
        rd.ccHeight = ccHandle.ccHeight;
        // Add wall colliders to arena (door starts open)
        if (state.arena && state.arena.colliders) {
          var walls = ccHandle.colliders.walls || [];
          for (var wi = 0; wi < walls.length; wi++) {
            state.arena.colliders.push(walls[wi]);
          }
        }
        if (state.arena && state.arena.solids) {
          for (var si = 0; si < ccHandle.solids.length; si++) {
            state.arena.solids.push(ccHandle.solids[si]);
          }
        }
      }

      // Sync door state
      if (rd.doorOpen !== undefined && dp.cc.door !== rd.doorOpen) {
        rd.doorOpen = dp.cc.door;
        if (state.arena && state.arena.colliders && rd.doorCollider) {
          var dIdx = state.arena.colliders.indexOf(rd.doorCollider);
          if (dp.cc.door && dIdx !== -1) {
            // Door opening — remove door collider
            state.arena.colliders.splice(dIdx, 1);
          } else if (!dp.cc.door && dIdx === -1) {
            // Door closing — add door collider
            state.arena.colliders.push(rd.doorCollider);
          }
        }
      }

      // Sync turret barrel rotation
      if (dp.tRot && rd.meshGroup && rd.meshGroup._turretPivot) {
        rd.meshGroup._turretPivot.rotation.x = dp.tRot[0];
        rd.meshGroup._turretPivot.rotation.y = dp.tRot[1];
      }

      // CC destroyed (hp <= 0)
      if (dp.cc.hp <= 0) {
        _cleanupRemoteDP(id);
        if (re.entity._meshGroup) re.entity._meshGroup.visible = sp.alive;
        return;
      }
    }

    // ── Drone ──
    if (dp.drone) {
      if (!rd) { rd = {}; _remoteDP[id] = rd; }
      if (dp.drone.alive && dp.drone.pos) {
        // Create drone mesh if needed
        if (!rd.droneMesh && typeof window.dpBuildRemoteDrone === 'function') {
          rd.droneMesh = window.dpBuildRemoteDrone();
        }
        if (rd.droneMesh) {
          // Set up interpolation target for drone
          var droneTargetPos = new THREE.Vector3(dp.drone.pos[0], dp.drone.pos[1], dp.drone.pos[2]);
          if (!rd.droneInterp) {
            rd.droneInterp = { to: droneTargetPos };
            rd.droneMesh.position.copy(droneTargetPos);
          } else {
            rd.droneInterp.to = droneTargetPos;
          }
          rd.droneMesh.visible = true;
          // Sync drone yaw
          if (dp.drone.yaw !== undefined) {
            rd.droneMesh.rotation.y = dp.drone.yaw;
          }
        }
      } else {
        // Drone dead or no position — hide mesh
        if (rd.droneMesh) rd.droneMesh.visible = false;
      }
    } else if (rd && rd.droneMesh) {
      rd.droneMesh.visible = false;
    }

    // ── Player body visibility ──
    if (dp.mode === 'turret' || dp.mode === 'drone') {
      if (re.entity._meshGroup) re.entity._meshGroup.visible = false;
    } else if (dp.mode === 'body' && sp.alive) {
      if (re.entity._meshGroup) re.entity._meshGroup.visible = true;
    }
  }

  function applySnapshotOnClient(snap) {
    if (!state || !snap || !snap.players) return;
    var now = performance.now();
    if (snap.scores) state.match.scores = snap.scores;

    var snapPlayers = snap.players;
    var ids = Object.keys(snapPlayers);

    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var sp = snapPlayers[id];
      if (!sp) continue;

      if (id === state.localId) {
        var localEntry = state.players[id];
        if (!localEntry || !localEntry.entity) continue;

        // Sync team from host (client may have auto-assigned wrong team)
        if (sp.team !== undefined) localEntry.team = sp.team;

        localEntry.entity.health = sp.health;
        if (!sp.alive && localEntry.entity.alive) {
          localEntry.entity.alive = false;
          if (typeof playGameSound === 'function') playGameSound('damage_taken');
          if (typeof playGameSound === 'function') playGameSound('own_death');
        }
        localEntry.alive = sp.alive;
        localEntry.entity.alive = sp.alive;

        if (sp.reloading && !_prevLocalReloading) {
          sharedSetReloadingUI(true, state.hud.reloadIndicator);
        } else if (!sp.reloading && _prevLocalReloading) {
          sharedSetReloadingUI(false, state.hud.reloadIndicator);
        }
        _prevLocalReloading = sp.reloading;
        localEntry.entity.weapon.ammo = sp.ammo;
        localEntry.entity.weapon.magSize = sp.magSize;
        localEntry.entity.weapon.reloading = sp.reloading;
        localEntry.entity.weapon.reloadEnd = sp.reloadEnd;

        if (_predictedPos && sp.pos) {
          var serverPos = new THREE.Vector3(sp.pos[0], sp.pos[1], sp.pos[2]);
          var dx = _predictedPos.x - serverPos.x;
          var dz = _predictedPos.z - serverPos.z;
          var dy = _predictedFeetY - sp.feetY;
          var distSq = dx * dx + dy * dy + dz * dz;
          // When being grappled, snap hard to server position (host controls the pull)
          if (sp.grappled || distSq > SNAP_THRESHOLD_SQ) {
            _predictedPos.copy(serverPos);
            _predictedFeetY = sp.feetY;
            _predictedVVel = sp.vVel || 0;
            _predictedGrounded = sp.grounded;
            localEntry.entity.position.copy(serverPos);
            localEntry.entity.feetY = sp.feetY;
          } else if (distSq < 0.01) {
            // Negligible discrepancy (< 0.1 units) — skip position lerp to prevent micro-jitter
            _predictedGrounded = sp.grounded;
            _predictedVVel += ((sp.vVel || 0) - _predictedVVel) * 0.15;
            if (sp.grounded && _predictedVVel < 0) _predictedVVel = 0;
          } else {
            // Smooth reconcile XZ; when grounded let physics ground detection handle feetY
            _predictedPos.x += (serverPos.x - _predictedPos.x) * 0.1;
            _predictedPos.z += (serverPos.z - _predictedPos.z) * 0.1;
            if (!_predictedGrounded) {
              _predictedFeetY += (sp.feetY - _predictedFeetY) * 0.15;
            }
            _predictedPos.y = _predictedFeetY + EYE_HEIGHT;
            _predictedGrounded = sp.grounded;
            _predictedVVel += ((sp.vVel || 0) - _predictedVVel) * 0.15;
            if (sp.grounded && _predictedVVel < 0) _predictedVVel = 0;
          }
          // Sync air jump count so client prediction stays aligned
          if (sp.airJumps !== undefined) localEntry.entity._airJumpsUsed = sp.airJumps;
        } else if (sp.pos) {
          _predictedPos = new THREE.Vector3(sp.pos[0], sp.pos[1], sp.pos[2]);
          _predictedFeetY = sp.feetY;
          _predictedGrounded = sp.grounded;
        }
        _lastSnapshotTime = now;
        continue;
      }

      // Remote player
      var re = state.players[id];
      if (!re) {
        var pos = sp.pos ? new THREE.Vector3(sp.pos[0], sp.pos[1], sp.pos[2]) : new THREE.Vector3();
        var remoteTeam = sp.team || 0;
        var remoteHeroId = sp.heroId || 'marksman';
        var rp = createPlayerInstance({ position: pos, color: remoteTeam ? getTeamColor(remoteTeam) : randomPlayerColor(), cameraAttached: false });
        state.players[id] = { entity: rp, heroId: remoteHeroId, alive: sp.alive, isAI: false, respawnAt: 0, team: remoteTeam };
        state.match.scores[id] = state.match.scores[id] || { kills: 0, deaths: 0 };
        re = state.players[id];
        // Apply hero visuals, hitbox, and stats
        if (remoteHeroId !== 'marksman' && typeof window.applyHeroToPlayer === 'function') {
          window.applyHeroToPlayer(rp, remoteHeroId);
        }
        // Apply team outline
        if (remoteTeam > 0 && typeof rp.setTeamOutline === 'function') {
          rp.setTeamOutline(getTeamColor(remoteTeam));
        }
      }

      // Sync hero if it changed (e.g. between rounds)
      if (sp.heroId && sp.heroId !== re.heroId) {
        re.heroId = sp.heroId;
        if (typeof window.applyHeroToPlayer === 'function') {
          window.applyHeroToPlayer(re.entity, sp.heroId);
        }
        // Reapply team outline after hero mesh rebuild
        var reTeam = re.team || (sp.team || 0);
        if (reTeam > 0 && typeof re.entity.setTeamOutline === 'function') {
          re.entity.setTeamOutline(getTeamColor(reTeam));
        }
      }

      if (sp.pos) {
        var targetPos = new THREE.Vector3(sp.pos[0], sp.pos[1], sp.pos[2]);
        if (!_remoteInterp[id]) {
          _remoteInterp[id] = { to: targetPos, toFeetY: sp.feetY };
          re.entity.position.copy(targetPos);
          re.entity.feetY = sp.feetY;
        } else {
          _remoteInterp[id].to = targetPos;
          _remoteInterp[id].toFeetY = sp.feetY;
        }
      }

      // Track last damage time for flash/animation effects
      if (sp.health < re.entity.health) {
        re.entity.lastDamagedAt = performance.now();
      }
      re.entity.health = sp.health;
      if (sp.alive && !re.alive) {
        re.alive = true; re.entity.alive = true; re.entity._meshGroup.visible = true;
      } else if (!sp.alive && re.alive) {
        re.alive = false; re.entity.alive = false; re.entity._meshGroup.visible = false;
      }
      if (sp.yaw !== undefined) {
        re.entity._hitboxYaw = sp.yaw;
        re.entity._meshGroup.rotation.set(0, sp.yaw, 0);
      }
      re.entity._syncMeshPosition();

      // ── Apply Drone Pilot state for remote players ──
      _applyRemoteDPState(id, re, sp);
    }

    // Remove players no longer in snapshot
    var localIds = Object.keys(state.players);
    for (var j = 0; j < localIds.length; j++) {
      var lid = localIds[j];
      if (lid === state.localId) continue;
      if (!snapPlayers[lid]) { removePlayer(lid); delete _remoteInterp[lid]; }
    }

    if (typeof window.updateFFAScoreboard === 'function') window.updateFFAScoreboard();
  }

  // ── Main Loop ──

  function tick(ts) {
    if (!window.ffaActive || !state) return;

    // Re-arm the loop FIRST, before any work that could throw.
    //
    // This used to be the LAST line of tick(). That meant a single exception
    // anywhere in the tick skipped it, the rAF was never re-scheduled, and the
    // game loop died permanently — while game.js's render loop kept drawing. The
    // player got a frozen-but-rendering world with no error on screen. (That is
    // exactly how a missing Player.update3DHealthBar took FFA down: one TypeError
    // on the first frame a bot was alive.)
    //
    // Re-arming first makes a bad frame survivable: we lose that frame, not the match.
    state.loopHandle = requestAnimationFrame(tick);

    try {
      var dt = state.lastTs ? Math.min(MAX_DT, (ts - state.lastTs) / 1000) : 0;
      state.lastTs = ts;

      if (state.isHost) {
        simulateHostTick(dt);
      } else {
        simulateClientTick(dt);
      }

      // Update melee cooldown timer for local player
      var local = state.players[state.localId];
      if (local && local.entity && local.entity.weapon && state.hud.meleeCooldown) {
        sharedUpdateMeleeCooldown(state.hud.meleeCooldown, local.entity.weapon, performance.now());
      }

      _tickErrorCount = 0; // a clean frame ends the streak
    } catch (err) {
      _tickErrorCount++;
      console.error('FFA tick error (' + _tickErrorCount + '/' + MAX_CONSECUTIVE_TICK_ERRORS + '):', err);

      // A tick that throws EVERY frame is not a survivable glitch — it's a broken
      // match spinning at 60fps. Bail out loudly rather than spamming the console
      // forever behind a game that no longer works.
      if (_tickErrorCount >= MAX_CONSECUTIVE_TICK_ERRORS) {
        console.error('FFA: tick failed ' + MAX_CONSECUTIVE_TICK_ERRORS + ' frames in a row — ending the match.');
        abortMatchOnTickFailure(err);
      }
    }
  }

  /**
   * Last resort when the tick cannot run at all: tear the session down cleanly and
   * put the player back in the menu with an explanation. Anything is better than a
   * frozen world with no error — which is what this code used to do.
   */
  function abortMatchOnTickFailure(err) {
    _tickErrorCount = 0;
    try {
      if (typeof window.stopFFAInternal === 'function') window.stopFFAInternal();
    } catch (e) {
      console.error('FFA: teardown after tick failure also failed:', e);
    }
    try {
      if (typeof showOnlyMenu === 'function') showOnlyMenu('mainMenu');
      if (typeof setHUDVisible === 'function') setHUDVisible(false);
      try { document.exitPointerLock(); } catch (e) {}
    } catch (e) {}
    // Surfaced, not swallowed. window.alert is stubbed out in splitView mode.
    try {
      window.alert('The match ended because of an internal error:\n\n' +
        ((err && err.message) ? err.message : String(err)) +
        '\n\nSee the browser console for details.');
    } catch (e) {}
  }

  // ── Public API ──

  window.startFFAHost = function (roomId, settings, existingSocket) {
    if (!roomId || typeof roomId !== 'string') { alert('Please enter a Room ID'); return; }
    if (window.ffaActive) { try { stopFFAInternal(); } catch (e) {} }
    // Cross-mode cleanup: stop training range if active
    if (window.trainingRangeActive && typeof window.stopTrainingRangeInternal === 'function') {
      try { window.stopTrainingRangeInternal(false); } catch (e) {}
    }

    var mapName = settings && settings.mapName;
    var preloadedMapData = settings && settings.mapData;

    if (existingSocket) {
      // Reuse lobby socket — room already created on server
      socket = existingSocket;
      _usingLobbySocket = true;
      attachSocketHandlers();
      function doStartLobby(mapData) {
        // try/catch lives here so every path (preloaded, fetched, default) is protected: a boot that
        // throws must NOT leave the "Starting match…" cover stuck over a dead screen.
        try {
          startFFASession(settings || {}, mapData);
        } catch (err) {
          console.error('FFA session start failed:', err);
          if (typeof window.hideMatchLoadingOverlay === 'function') window.hideMatchLoadingOverlay();
        }
      }
      // Prefer pre-loaded mapData from game setup (avoids re-fetch + silent fallback)
      if (preloadedMapData) {
        doStartLobby(preloadedMapData);
      } else if (mapName && mapName !== defaultMapId() && typeof fetchMapData === 'function') {
        fetchMapData(mapName).then(doStartLobby).catch(function (err) { console.error('Map fetch failed, using default:', err); doStartLobby(null); });
      } else {
        doStartLobby(null);
      }
      return;
    }

    function doHost(mapData) {
      ensureSocket();
      socket.emit('createRoom', roomId, Object.assign({}, settings || {}, { maxPlayers: (settings && settings.maxPlayers) || 8 }), function (res) {
        if (!res || !res.ok) { alert(res && res.error ? res.error : 'Failed to create room'); return; }
        startFFASession(settings || {}, mapData);
      });
    }

    // Prefer pre-loaded mapData from game setup
    if (preloadedMapData) {
      try { doHost(preloadedMapData); } catch (err) { console.error('FFA host start failed:', err); }
    } else if (mapName && mapName !== defaultMapId() && typeof fetchMapData === 'function') {
      fetchMapData(mapName).then(doHost).catch(function (err) { console.error('Map fetch failed, using default:', err); doHost(null); });
    } else {
      doHost(null);
    }
  };

  /**
   * Register a socket handler AND record it, so detachSocketHandlers() can remove
   * every listener this module added without anyone having to remember the list.
   * Attach and detach stay symmetric by construction: if it wasn't registered
   * through on(), it isn't ours; if it was, it always gets torn down.
   */
  function on(event, fn) {
    if (!socket) return;
    socket.on(event, fn);
    _socketHandlers.push([event, fn]);
  }

  /**
   * Remove a single handler registered through on(), and forget it. Used by the
   * ephemeral hero-select listeners, which are removed on their happy path; the
   * registry is the backstop for every path that isn't happy.
   */
  function off(event, fn) {
    if (socket && fn) {
      try { socket.off(event, fn); } catch (e) { console.warn('ffa: socket.off failed for "' + event + '":', e); }
    }
    for (var i = _socketHandlers.length - 1; i >= 0; i--) {
      if (_socketHandlers[i][0] === event && _socketHandlers[i][1] === fn) _socketHandlers.splice(i, 1);
    }
  }

  /**
   * Remove every handler on() registered. Must run BEFORE `socket` is nulled —
   * the socket is often window._lobbySocket, a persistent singleton that outlives
   * the match, so a handler left on it is re-added (not replaced) by the next
   * match and every event then fires twice.
   */
  function detachSocketHandlers() {
    if (socket) {
      for (var i = 0; i < _socketHandlers.length; i++) {
        try {
          socket.off(_socketHandlers[i][0], _socketHandlers[i][1]);
        } catch (e) {
          console.warn('ffa: socket.off failed for "' + _socketHandlers[i][0] + '":', e);
        }
      }
    }
    _socketHandlers.length = 0;
    _handlersAttached = false;
  }

  function attachSocketHandlers() {
    if (_handlersAttached || !socket) return;
    _handlersAttached = true;

    on('roomClosed', function () {
      stopFFAInternal();
      showOnlyMenu('mainMenu');
      setHUDVisible(false);
    });

    on('hostTransfer', function (payload) {
      if (!state || !payload) return;
      // Remove the old host's player entity
      if (payload.oldHostId && state.players[payload.oldHostId]) {
        removePlayer(payload.oldHostId);
      }
      if (payload.newHostId === state.localId) {
        // This client is the new host
        state.isHost = true;
        showRoundBanner('You are now the host', 3000);
        if (window._lobbyState) {
          window._lobbyState.isHost = true;
        }
      } else {
        showRoundBanner('Host transferred', 2000);
      }
    });

    // Remote player input (host receives)
    on('input', function (payload) {
      if (!state || !state.isHost || !payload || !payload.clientId) return;
      var cid = payload.clientId;
      if (!state._remoteInputPending[cid]) state._remoteInputPending[cid] = { jump: false, reload: false, melee: false, ability1: false, ability2: false, ability3: false };
      if (payload.jump) state._remoteInputPending[cid].jump = true;
      if (payload.reloadPressed) state._remoteInputPending[cid].reload = true;
      if (payload.meleeDown) {
        state._remoteInputPending[cid].melee = true;
        // Store precise aim data from client for melee hit detection
        if (payload.meleeOrigin) state._remoteInputPending[cid].meleeOrigin = payload.meleeOrigin;
        if (payload.meleeDir) state._remoteInputPending[cid].meleeDir = payload.meleeDir;
      }
      if (payload.ability1) state._remoteInputPending[cid].ability1 = true;
      if (payload.ability2) state._remoteInputPending[cid].ability2 = true;
      if (payload.ability3) state._remoteInputPending[cid].ability3 = true;
      state._remoteInputs[cid] = payload;
    });

    // New player joined
    on('clientJoined', function (payload) {
      if (!state || !state.isHost) return;
      var clientId = payload && payload.clientId;
      if (!clientId) return;
      addRemotePlayer(clientId);
      showRoundBanner('Player joined', ROUND_BANNER_MS);
    });

    on('clientLeft', function (payload) {
      if (!state || !state.isHost) return;
      var clientId = payload && payload.clientId;
      if (!clientId) return;
      removePlayer(clientId);
      showRoundBanner('Player left', ROUND_BANNER_MS);
    });

    // Hero selection from remote player
    on('heroSelect', function (payload) {
      if (!state || !state.isHost) return;
      if (payload && payload.heroId && payload.clientId) {
        var entry = state.players[payload.clientId];
        if (entry) {
          entry.heroId = payload.heroId;
          applyHeroWeapon(entry.entity, payload.heroId);
        }
      }
    });

    // Kill event (clients receive from host)
    on('ffaKill', function (payload) {
      if (!state || !payload) return;
      var killerDisplay = (payload.killerId === state.localId) ? 'You' : (payload.killerName || 'Player');
      var victimDisplay = (payload.victimId === state.localId) ? 'You' : (payload.victimName || 'Player');
      showKillFeedEntry(killerDisplay, victimDisplay);
      if (typeof window.updateFFAScoreboard === 'function') {
        window.updateFFAScoreboard();
      }
      if (payload.killerId === state.localId && typeof playGameSound === 'function') playGameSound('elimination');
      if (payload.victimId === state.localId && typeof playGameSound === 'function') playGameSound('own_death');
    });

    // ── Client-side socket events ──

    on('snapshot', function (snap) {
      if (!state || state.isHost) return;
      applySnapshotOnClient(snap);
    });

    on('shot', function (data) {
      if (!state || !data) return;
      var o = new THREE.Vector3(data.o[0], data.o[1], data.o[2]);
      if (data.s && data.d) {
        // Projectile
        var d = new THREE.Vector3(data.d[0], data.d[1], data.d[2]);
        var vel = d.clone().multiplyScalar(data.s);
        if (typeof spawnVisualProjectile === 'function') {
          var vpOpts = {
            position: o,
            velocity: vel,
            gravity: data.g || 0,
            tracerColor: data.c || 0x66aaff,
            maxRange: 200,
            solids: (state && state.arena) ? state.arena.solids : []
          };
          // Resolve lock-on target entity for visual tracking
          if (data.lt && data.ltr && state.players[data.lt] && state.players[data.lt].entity) {
            vpOpts.lockOnTarget = state.players[data.lt].entity;
            vpOpts.lockOnTurnRate = data.ltr;
            if (data.lth) vpOpts.lockOnTargetHead = true;
          }
          spawnVisualProjectile(vpOpts);
        }
      } else if (data.e) {
        // Hitscan tracer
        var e = new THREE.Vector3(data.e[0], data.e[1], data.e[2]);
        if (typeof spawnTracer === 'function') spawnTracer(o, e, data.c || 0x66aaff, TRACER_LIFETIME);
      }
      if (typeof playGameSound === 'function') playGameSound('weapon_fire', { weaponModelType: data.w || 'rifle', _worldPos: o });
    });

    on('melee', function (data) {
      if (!state || !data) return;
      if (data.playerId === state.localId) return; // already predicted locally
      var entry = state.players[data.playerId];
      if (entry && entry.entity && entry.entity.triggerMeleeSwing) {
        entry.entity.triggerMeleeSwing(data.swingMs || 300);
      }
      if (typeof playGameSound === 'function') playGameSound('melee_swing', { heroId: (entry && entry.heroId) || undefined, _worldPos: (entry && entry.entity) ? entry.entity.position : null });
    });

    // Between-round hero re-selection (clients)
    on('betweenRoundHeroSelect', function (data) {
      if (!state || state.isHost) return;
      if (typeof window.showPreRoundHeroSelect !== 'function') return;
      window.showPreRoundHeroSelect({
        seconds: 15,
        onSelected: function (heroId) {
          var localEntry = state && state.players[state.localId];
          if (localEntry) {
            applyHeroWeapon(localEntry.entity, heroId);
            localEntry.heroId = heroId;
            sharedSetMeleeOnlyHUD(!!localEntry.entity.weapon.isMelee, state.hud.ammoDisplay, state.hud.reloadIndicator, state.hud.meleeCooldown);
          }
          if (socket) socket.emit('heroSelect', { heroId: heroId, clientId: state.localId });
        },
        onLockIn: function (heroId) {
          var localEntry = state && state.players[state.localId];
          if (localEntry) {
            applyHeroWeapon(localEntry.entity, heroId);
            localEntry.heroId = heroId;
            sharedSetMeleeOnlyHUD(!!localEntry.entity.weapon.isMelee, state.hud.ammoDisplay, state.hud.reloadIndicator, state.hud.meleeCooldown);
          }
          if (socket) socket.emit('heroSelect', { heroId: heroId, clientId: state.localId });
          // Don't close or start countdown — wait for host's startRound
        }
      });
    });

    on('startRound', function (data) {
      if (!state || state.isHost) return;
      window._roundTransition = false;
      // If hero select is still open, auto-confirm current hero before starting round
      if (window._heroSelectOpen && typeof window.closePreRoundHeroSelect === 'function') {
        var localEntry = state.players[state.localId];
        var curHero = (typeof window.getCurrentHeroId === 'function') ? window.getCurrentHeroId() : 'marksman';
        if (localEntry) {
          applyHeroWeapon(localEntry.entity, curHero);
          localEntry.heroId = curHero;
          sharedSetMeleeOnlyHUD(!!localEntry.entity.weapon.isMelee, state.hud.ammoDisplay, state.hud.reloadIndicator, state.hud.meleeCooldown);
        }
        if (socket) socket.emit('heroSelect', { heroId: curHero, clientId: state.localId });
        window.closePreRoundHeroSelect();
      }
      var secs = (data && data.seconds) || COUNTDOWN_SECONDS;
      resetAllPlayersForRound();
      updateHUDForLocalPlayer();
      startRoundCountdown(secs);
    });

    on('roundResult', function (data) {
      if (!state || state.isHost) return;
      state.match.roundActive = false;
      hideRespawnHeroPrompt();
      window._roundTransition = true;
      if (typeof clearAllProjectiles === 'function') clearAllProjectiles();
      if (typeof playGameSound === 'function') playGameSound('elimination');
      if (data && data.roundWins) state.match.roundWins = data.roundWins;
      if (data && data.scores) state.match.scores = data.scores;

      var bannerText;
      if (data && data.winningTeam) {
        var teamName = getTeamName(data.winningTeam);
        bannerText = data.isMatchOver
          ? teamName + ' wins the match!'
          : teamName + ' wins round ' + (data.roundNum || state.match.currentRound) + '!';
      } else {
        var winnerName = (data && data.winnerId)
          ? getPlayerDisplayName(data.winnerId)
          : 'Player';
        bannerText = data.isMatchOver
          ? winnerName + ' wins the match!'
          : winnerName + ' wins round ' + (data.roundNum || state.match.currentRound) + '!';
      }
      showRoundBanner(bannerText, ROUND_BANNER_MS);
      // If not match over, the host will send startRound for the next round
      if (!data.isMatchOver && data.roundNum) {
        state.match.currentRound = data.roundNum + 1;
      }
    });

    on('matchOver', function (data) {
      if (!state || state.isHost) return;
      window._roundTransition = false;
      state.match.roundActive = false;
      if (typeof clearAllProjectiles === 'function') clearAllProjectiles();
      if (typeof playGameSound === 'function') playGameSound('elimination');

      var bannerText;
      if (data && data.winningTeam) {
        bannerText = getTeamName(data.winningTeam) + ' wins!';
      } else {
        var winnerName = 'Player';
        if (data && data.winnerId) {
          winnerName = getPlayerDisplayName(data.winnerId);
        }
        bannerText = winnerName + ' wins!';
      }
      if (data && data.scores) state.match.scores = data.scores;
      showRoundBanner(bannerText, ROUND_BANNER_MS);
      setTimeout(function () {
        if (!state) return;
        // Populate post-match scoreboard BEFORE destroying state
        if (typeof window.showPostMatchResults === 'function') {
          window.showPostMatchResults(data && data.winnerId, data && data.winningTeam);
        }
        window.stopFFAInternal();
        // showPostMatchResults already calls showOnlyMenu + setHUDVisible
      }, ROUND_BANNER_MS + 500);
    });
  }

  function ensureSocket() {
    if (socket) return;
    if (typeof io !== 'function') {
      alert('Socket.IO client not found. Make sure the server is running.');
      return;
    }
    socket = io();
    attachSocketHandlers();
  }

  function addRemotePlayer(clientId) {
    if (!state || state.players[clientId]) return;
    var lobbyTeam = state._lobbyTeamAssignments && state._lobbyTeamAssignments[clientId];
    var team = (lobbyTeam && lobbyTeam > 0) ? lobbyTeam : assignTeam();
    var spawn = claimTeamSpawn(team);
    var p = createPlayerInstance({
      position: spawn.position,
      color: getTeamColor(team),
      cameraAttached: false
    });
    applySpawnFacing(p, spawn, false);
    state.players[clientId] = {
      entity: p,
      heroId: 'marksman',
      alive: true,
      isAI: false,
      respawnAt: 0,
      team: team
    };
    var lobbyPlayers = window._lobbyState && window._lobbyState.playerList;
    if (lobbyPlayers) {
      for (var i = 0; i < lobbyPlayers.length; i++) {
        if (lobbyPlayers[i].id === clientId) {
          state.players[clientId].name = lobbyPlayers[i].name;
          break;
        }
      }
    }
    state.match.scores[clientId] = { kills: 0, deaths: 0 };
    state._meleeSwingState[clientId] = { swinging: false, swingEnd: 0 };
    state._remoteInputs[clientId] = {};
    state._remoteInputPending[clientId] = { jump: false, reload: false, melee: false, ability1: false, ability2: false, ability3: false };
    // Apply team outline
    if (team > 0 && typeof p.setTeamOutline === 'function') {
      p.setTeamOutline(getTeamColor(team));
    }
  }

  function removePlayer(id) {
    if (!state || !state.players[id]) return;
    var entry = state.players[id];
    if (entry.entity) {
      try { entry.entity.destroy(); } catch (e) { console.warn('ffa: player.destroy failed:', e); }
    }
    // Clean up remote DP meshes/colliders
    _cleanupRemoteDP(id);
    delete state.players[id];
    delete state.match.scores[id];
    delete state._meleeSwingState[id];
    delete state._remoteInputs[id];
    delete state._remoteInputPending[id];
  }

  var _playerColors = [0x66ffcc, 0xff8844, 0x55aaff, 0xff55aa, 0xaaff55, 0xffff55, 0xaa55ff, 0xff5555];
  var _colorIdx = 0;
  function randomPlayerColor() {
    return _playerColors[(_colorIdx++) % _playerColors.length];
  }

  function startFFASession(settings, mapData) {
    // Defensive cleanup: remove any leftover arena groups from the scene
    if (typeof scene !== 'undefined' && scene) {
      for (var ci = scene.children.length - 1; ci >= 0; ci--) {
        var cname = scene.children[ci].name;
        if (cname === 'PaintballArena' || cname === 'TrainingRangeArena') {
          scene.remove(scene.children[ci]);
        }
      }
    }

    state = newState(settings);
    state.isHost = true;
    state.localId = socket.id;

    // Build arena with mode-specific spawns
    var gameMode = (settings && settings.mode) || 'ffa';
    state.arena = (mapData && typeof buildArenaFromMap === 'function')
      ? buildArenaFromMap(mapData, gameMode)
      : (typeof buildArenaFromMap === 'function' ? buildArenaFromMap(getDefaultMapData(), gameMode) : buildPaintballArenaSymmetric());

    // Populate spawnsFFA with team info from arena spawnsList
    state.spawnsFFA = [];
    if (state.arena.spawnsList && state.arena.spawnsList.length > 0) {
      for (var si = 0; si < state.arena.spawnsList.length; si++) {
        var sp = state.arena.spawnsList[si];
        state.spawnsFFA.push({
          position: new THREE.Vector3(sp.position[0], sp.position[1] || 0, sp.position[2]),
          team: sp.team || 0,
          yaw: spawnFacing(sp)   // degrees -> radians, ONCE
        });
      }
    }

    // Fallback: if no spawns from spawnsList, use A/B spawns
    if (state.spawnsFFA.length === 0 && state.arena.spawns) {
      state.spawnsFFA = [
        { position: state.arena.spawns.A.clone(), team: 1 },
        { position: state.arena.spawns.B.clone(), team: 2 }
      ];
    }

    // Store lobby team assignments for use during player creation
    state._lobbyTeamAssignments = (settings && settings.teamAssignments) || {};

    // Create host player with team assignment
    _colorIdx = 0;
    var lobbyHostTeam = state._lobbyTeamAssignments[state.localId];
    var hostTeam = (lobbyHostTeam && lobbyHostTeam > 0) ? lobbyHostTeam : assignTeam();
    var hostSpawn = claimTeamSpawn(hostTeam);
    var hostPlayer = createPlayerInstance({
      position: hostSpawn.position,
      color: getTeamColor(hostTeam),
      cameraAttached: true
    });
    state.players[state.localId] = {
      entity: hostPlayer,
      heroId: 'marksman',
      alive: true,
      isAI: false,
      respawnAt: 0,
      team: hostTeam,
      name: (typeof localStorage !== 'undefined' && localStorage.getItem('playerName')) || 'Player 1'
    };
    state.match.scores[state.localId] = { kills: 0, deaths: 0 };
    state._meleeSwingState[state.localId] = { swinging: false, swingEnd: 0 };
    // Team outline for the local (host) player. Hidden from the operator in first-person (the mesh
    // is camera-attached), but it is the team-identity source of truth and survives hero rebuilds.
    if (hostTeam > 0 && typeof hostPlayer.setTeamOutline === 'function') {
      hostPlayer.setTeamOutline(getTeamColor(hostTeam));
    }

    // Load AI configs from lobby settings into _aiSlots
    clearAISlots();
    if (settings && settings.aiConfigs && Array.isArray(settings.aiConfigs)) {
      for (var ai = 0; ai < settings.aiConfigs.length; ai++) {
        addAISlot(settings.aiConfigs[ai].hero || 'marksman', settings.aiConfigs[ai].difficulty || 'Medium', settings.aiConfigs[ai].team || 0);
      }
    }

    // Spawn AI bots from lobby slots
    try { spawnAIPlayers(); } catch (aiErr) { console.error('Failed to spawn AI players:', aiErr); }

    // Add remote human players already in the lobby (clientJoined fires during
    // lobby phase before FFA handlers are attached, so those events are missed)
    var lobbyPlayers = window._lobbyState && window._lobbyState.playerList;
    if (lobbyPlayers) {
      for (var lp = 0; lp < lobbyPlayers.length; lp++) {
        var lpId = lobbyPlayers[lp].id;
        if (lpId && lpId !== state.localId && !lobbyPlayers[lp].isBot && !state.players[lpId]) {
          addRemotePlayer(lpId);
        }
      }
    }

    // Setup HUD
    setHUDVisible(true);
    showOnlyMenu(null);
    showFFAHUD(true);
    setCrosshairDimmed(false);
    setCrosshairSpread(0);
    updateHUDForLocalPlayer();

    // Pointer lock is NOT acquired here: at this point window.ffaActive is still false (set below),
    // so requestGameplayPointerLock() would no-op — a dead call (task 085). The lock is acquired the
    // moment the pre-round hero-select overlay closes (heroSelectUI.js:379), which is the real route.

    // Sync camera to host spawn — position, then the direction the spawn points.
    hostPlayer.syncCameraFromPlayer();
    applySpawnFacing(hostPlayer, hostSpawn, true);

    window.ffaActive = true;
    // Game view is live (menu hidden, HUD up) — drop the "Starting match…" cover. The hero-select
    // overlay is shown synchronously just below, so it is already up by the next paint (no flash).
    if (typeof window.hideMatchLoadingOverlay === 'function') window.hideMatchLoadingOverlay();
    _registerFFAHitProvider();
    if (typeof window.startFFAScoreboardPolling === 'function') window.startFFAScoreboardPolling();
    state.lastTs = 0;
    lastSnapshotMs = 0;
    state.loopHandle = requestAnimationFrame(tick);

    // Show hero select overlay, then start countdown
    // Track which players have confirmed hero selection (host initial round)
    var _heroConfirmed = {};
    function checkAllHeroesConfirmed() {
      var ids = Object.keys(state.players);
      for (var ci = 0; ci < ids.length; ci++) {
        if (state.players[ids[ci]].isAI) continue;
        if (!_heroConfirmed[ids[ci]]) return;
      }
      // All humans have selected — lock in early
      if (typeof window.lockInPreRoundHeroSelect === 'function') {
        window.lockInPreRoundHeroSelect();
      }
    }

    if (typeof window.showPreRoundHeroSelect === 'function') {
      window.showPreRoundHeroSelect({
        seconds: 15,
        onSelected: function (heroId) {
          var localEntry = state && state.players[state.localId];
          if (localEntry) {
            applyHeroWeapon(localEntry.entity, heroId);
            localEntry.heroId = heroId;
            sharedSetMeleeOnlyHUD(!!localEntry.entity.weapon.isMelee, state.hud.ammoDisplay, state.hud.reloadIndicator, state.hud.meleeCooldown);
          }
          if (socket) socket.emit('heroSelect', { heroId: heroId, clientId: state.localId });
          _heroConfirmed[state.localId] = true;
          checkAllHeroesConfirmed();
        },
        onLockIn: function (heroId) {
          // Remove the heroSelect listener to prevent stale handler accumulation
          if (socket && _initHeroHandler) off('heroSelect', _initHeroHandler);
          var localEntry = state && state.players[state.localId];
          if (localEntry) {
            applyHeroWeapon(localEntry.entity, heroId);
            localEntry.heroId = heroId;
            sharedSetMeleeOnlyHUD(!!localEntry.entity.weapon.isMelee, state.hud.ammoDisplay, state.hud.reloadIndicator, state.hud.meleeCooldown);
          }
          if (typeof window.closePreRoundHeroSelect === 'function') window.closePreRoundHeroSelect();
          startRoundCountdown(COUNTDOWN_SECONDS);
          if (socket) socket.emit('startRound', { seconds: COUNTDOWN_SECONDS });
        }
      });

      // Listen for heroSelect from clients during initial hero select
      var _initHeroHandler = null;
      if (socket) {
        _initHeroHandler = function (payload) {
          if (!payload || !payload.clientId) return;
          _heroConfirmed[payload.clientId] = true;
          var entry = state.players[payload.clientId];
          if (entry) {
            entry.heroId = payload.heroId;
            applyHeroWeapon(entry.entity, payload.heroId);
          }
          checkAllHeroesConfirmed();
        };
        on('heroSelect', _initHeroHandler);
      }
    } else {
      // Fallback: no hero select available, start immediately
      startRoundCountdown(COUNTDOWN_SECONDS);
      if (socket) socket.emit('startRound', { seconds: COUNTDOWN_SECONDS });
    }
  }

  function initClientSession(clientSettings) {
    // Defensive cleanup: remove any leftover arena groups from the scene
    if (typeof scene !== 'undefined' && scene) {
      for (var ci = scene.children.length - 1; ci >= 0; ci--) {
        var cname = scene.children[ci].name;
        if (cname === 'PaintballArena' || cname === 'TrainingRangeArena') {
          scene.remove(scene.children[ci]);
        }
      }
    }

    state = newState(clientSettings || {});
    state.isHost = false;
    state.localId = socket.id;

    var mapName = clientSettings && clientSettings.mapName;

    function setupClient(mapData) {
      // Build arena with mode-specific spawns
      var gameMode = (clientSettings && clientSettings.mode) || 'ffa';
      state.arena = (mapData && typeof buildArenaFromMap === 'function')
        ? buildArenaFromMap(mapData, gameMode)
        : (typeof buildArenaFromMap === 'function' ? buildArenaFromMap(getDefaultMapData(), gameMode) : buildPaintballArenaSymmetric());

      // Populate spawnsFFA with team info from arena spawnsList
      state.spawnsFFA = [];
      if (state.arena.spawnsList && state.arena.spawnsList.length > 0) {
        for (var si = 0; si < state.arena.spawnsList.length; si++) {
          var sp = state.arena.spawnsList[si];
          state.spawnsFFA.push({
            position: new THREE.Vector3(sp.position[0], sp.position[1] || 0, sp.position[2]),
            team: sp.team || 0,
            yaw: spawnFacing(sp)   // degrees -> radians, ONCE
          });
        }
      }

      if (state.spawnsFFA.length === 0 && state.arena.spawns) {
        state.spawnsFFA = [
          { position: state.arena.spawns.A.clone(), team: 1 },
          { position: state.arena.spawns.B.clone(), team: 2 }
        ];
      }

      // Create local player with team assignment
      _colorIdx = 0;
      var localTeam = assignTeam();
      var localSpawn = claimTeamSpawn(localTeam);
      var localPlayer = createPlayerInstance({
        position: localSpawn.position,
        color: getTeamColor(localTeam),
        cameraAttached: true
      });
      state.players[state.localId] = {
        entity: localPlayer,
        heroId: 'marksman',
        alive: true,
        isAI: false,
        respawnAt: 0,
        team: localTeam,
        name: (typeof localStorage !== 'undefined' && localStorage.getItem('playerName')) || 'Player'
      };
      state.match.scores[state.localId] = { kills: 0, deaths: 0 };
      state._meleeSwingState[state.localId] = { swinging: false, swingEnd: 0 };
      // Team outline for the local (client) player — see the host note above.
      if (localTeam > 0 && typeof localPlayer.setTeamOutline === 'function') {
        localPlayer.setTeamOutline(getTeamColor(localTeam));
      }

      // Reset prediction state
      _predictedPos = localPlayer.position.clone();
      _predictedFeetY = localPlayer.feetY;
      _predictedVVel = 0;
      _predictedGrounded = true;
      _lastSnapshotTime = 0;
      _prevLocalReloading = false;
      _remoteInterp = {};
      _cleanupAllRemoteDP();

      // Setup HUD
      setHUDVisible(true);
      showOnlyMenu(null);
      showFFAHUD(true);
      setCrosshairDimmed(false);
      setCrosshairSpread(0);
      updateHUDForLocalPlayer();

      // Pointer lock is NOT acquired here: window.ffaActive is still false (set below), so
      // requestGameplayPointerLock() would no-op — a dead call (task 085). The lock is acquired when
      // the pre-round hero-select overlay closes (heroSelectUI.js:379), the real route.

      localPlayer.syncCameraFromPlayer();
      applySpawnFacing(localPlayer, localSpawn, true);

      window.ffaActive = true;
      // Game view is live — drop the "Starting match…" cover (client path). See host path above.
      if (typeof window.hideMatchLoadingOverlay === 'function') window.hideMatchLoadingOverlay();
      _registerFFAHitProvider();
      if (typeof window.startFFAScoreboardPolling === 'function') window.startFFAScoreboardPolling();
      state.lastTs = 0;
      state.loopHandle = requestAnimationFrame(tick);

      // Show hero select overlay — client waits for host's startRound
      if (typeof window.showPreRoundHeroSelect === 'function') {
        window.showPreRoundHeroSelect({
          seconds: 15,
          onSelected: function (heroId) {
            var localEntry = state && state.players[state.localId];
            if (localEntry) {
              applyHeroWeapon(localEntry.entity, heroId);
              localEntry.heroId = heroId;
              sharedSetMeleeOnlyHUD(!!localEntry.entity.weapon.isMelee, state.hud.ammoDisplay, state.hud.reloadIndicator, state.hud.meleeCooldown);
            }
            if (socket) socket.emit('heroSelect', { heroId: heroId, clientId: state.localId });
          },
          onLockIn: function (heroId) {
            var localEntry = state && state.players[state.localId];
            if (localEntry) {
              applyHeroWeapon(localEntry.entity, heroId);
              localEntry.heroId = heroId;
              sharedSetMeleeOnlyHUD(!!localEntry.entity.weapon.isMelee, state.hud.ammoDisplay, state.hud.reloadIndicator, state.hud.meleeCooldown);
            }
            if (socket) socket.emit('heroSelect', { heroId: heroId, clientId: state.localId });
            // Don't start countdown — wait for host's startRound event
          }
        });
      }
      // Client countdown is started by the socket 'startRound' handler
    }

    // Guard every client-boot path so a throw can't leave the "Starting match…" cover stuck (mirrors
    // the host's doStartLobby). On success setupClient hides the cover itself at ffaActive = true.
    function safeSetupClient(mapData) {
      try {
        setupClient(mapData);
      } catch (err) {
        console.error('Client session start failed:', err);
        if (typeof window.hideMatchLoadingOverlay === 'function') window.hideMatchLoadingOverlay();
      }
    }
    if (mapName && mapName !== defaultMapId() && typeof fetchMapData === 'function') {
      fetchMapData(mapName).then(safeSetupClient).catch(function (err) { console.error('Client map fetch failed, using default:', err); safeSetupClient(null); });
    } else {
      safeSetupClient(null);
    }
  }

  window.joinFFAGame = function (roomId, existingSocket, lobbySettings) {
    if (!roomId || typeof roomId !== 'string') { alert('Please enter a Room ID'); return; }
    if (window.ffaActive) { try { stopFFAInternal(); } catch (e) {} }

    if (existingSocket) {
      // Reuse lobby socket — already joined room on server
      socket = existingSocket;
      _usingLobbySocket = true;
      attachSocketHandlers();
      initClientSession(lobbySettings || {});
      return;
    }

    ensureSocket();

    socket.emit('joinRoom', roomId, function (res) {
      if (!res || !res.ok) { alert(res && res.error ? res.error : 'Failed to join room'); return; }
      initClientSession(res.settings || {});
    });
  };

  // ── Local FFA (Training Range via FFA tick loop) ──

  window.startLocalFFA = function (settings) {
    if (window.ffaActive) { try { stopFFAInternal(); } catch (e) {} }
    if (window.trainingRangeActive && typeof window.stopTrainingRangeInternal === 'function') {
      try { window.stopTrainingRangeInternal(false); } catch (e) {}
    }

    socket = null; // no networking for local sessions

    var mapName = settings && settings.mapName;
    var preloadedMapData = settings && settings.mapData;

    function doLocal(mapData) {
      startLocalFFASession(settings || {}, mapData);
    }

    // Accept pre-built arena and entities for fallback case
    if (settings && settings._prebuiltArena) {
      startLocalFFASession(settings, null);
      return;
    }

    if (preloadedMapData) {
      try { doLocal(preloadedMapData); } catch (err) { console.error('Local FFA session start failed:', err); }
    } else if (mapName && typeof window.fetchMapData === 'function') {
      window.fetchMapData(mapName).then(doLocal).catch(function (err) {
        console.warn('Local FFA: failed to load map "' + mapName + '"', err);
        // Signal failure so modeTraining adapter can use its own fallback
        if (settings && settings._onMapFail) settings._onMapFail();
      });
    } else {
      doLocal(null);
    }
  };

  function startLocalFFASession(settings, mapData) {
    // Defensive cleanup: remove any leftover arena groups from the scene
    if (typeof scene !== 'undefined' && scene) {
      for (var ci = scene.children.length - 1; ci >= 0; ci--) {
        var cname = scene.children[ci].name;
        if (cname === 'PaintballArena' || cname === 'TrainingRangeArena') {
          scene.remove(scene.children[ci]);
        }
      }
    }

    state = newState(settings);
    state.isHost = true;
    state.localId = '_local';
    state.trainingMode = !!(settings && settings.trainingMode);
    state.allowHeroSwitch = !!(settings && settings.allowHeroSwitch);

    // Build arena
    if (settings && settings._prebuiltArena) {
      state.arena = settings._prebuiltArena;
    } else {
      var gameMode = 'ffa';
      state.arena = (mapData && typeof buildArenaFromMap === 'function')
        ? buildArenaFromMap(mapData, gameMode)
        : (typeof buildArenaFromMap === 'function' ? buildArenaFromMap(getDefaultMapData(), gameMode) : buildPaintballArenaSymmetric());
    }

    // Populate spawnsFFA
    state.spawnsFFA = [];
    if (state.arena.spawnsList && state.arena.spawnsList.length > 0) {
      for (var si = 0; si < state.arena.spawnsList.length; si++) {
        var sp = state.arena.spawnsList[si];
        state.spawnsFFA.push({
          position: new THREE.Vector3(sp.position[0], sp.position[1] || 0, sp.position[2]),
          team: sp.team || 0,
          yaw: spawnFacing(sp)   // degrees -> radians, ONCE
        });
      }
    }
    if (state.spawnsFFA.length === 0 && state.arena.spawns) {
      state.spawnsFFA = [
        { position: state.arena.spawns.A.clone(), team: 0 },
        { position: state.arena.spawns.B ? state.arena.spawns.B.clone() : state.arena.spawns.A.clone(), team: 0 }
      ];
    }

    // Create local player
    _colorIdx = 0;
    var soloSpawn = claimAnySpawn(state._spawnIndex++);
    var localPlayer = createPlayerInstance({
      position: soloSpawn.position,
      color: 0x66ffcc,
      cameraAttached: true
    });

    // Apply requested hero
    var heroId = (settings && settings._heroId) || (typeof window.getCurrentHeroId === 'function' ? window.getCurrentHeroId() : 'marksman');
    applyHeroWeapon(localPlayer, heroId);

    state.players[state.localId] = {
      entity: localPlayer,
      heroId: heroId,
      alive: true,
      isAI: false,
      respawnAt: 0,
      team: 0,
      name: 'Player'
    };
    state.match.scores[state.localId] = { kills: 0, deaths: 0 };
    state._meleeSwingState[state.localId] = { swinging: false, swingEnd: 0 };

    // Build training entities if in training mode
    if (state.trainingMode) {
      var trainingResult = null;

      if (settings._prebuiltTargets || settings._prebuiltBots) {
        // Pre-built entities from fallback arena
        trainingResult = {
          targets: settings._prebuiltTargets || [],
          bots: settings._prebuiltBots || []
        };
      } else if (typeof window._buildTrainingEntities === 'function' && mapData) {
        trainingResult = window._buildTrainingEntities(mapData, state.arena);
      }

      if (trainingResult) {
        // Register static targets
        state.trainingEntities = trainingResult.targets;

        // Register training bots as player entries
        for (var bi = 0; bi < trainingResult.bots.length; bi++) {
          var bot = trainingResult.bots[bi];
          var botId = 'tbot_' + bi;
          state.players[botId] = {
            entity: bot.player,
            heroId: bot.heroId || 'marksman',
            alive: bot.alive,
            isAI: false,
            isTrainingBot: true,
            trainingBot: bot,
            respawnAt: 0,
            team: 0
          };
          state._meleeSwingState[botId] = { swinging: false, swingEnd: 0 };
        }
      }
    }

    // Override match settings for local/training mode
    state.match.killLimit = (settings && settings.killLimit !== undefined) ? settings.killLimit : Infinity;
    state.match.roundsToWin = 1;
    state.inputEnabled = true;
    state.match.roundActive = true;

    // Setup HUD
    setHUDVisible(true);
    showOnlyMenu(null);
    showFFAHUD(true);
    setCrosshairDimmed(false);
    setCrosshairSpread(0);
    sharedSetMeleeOnlyHUD(!!localPlayer.weapon.isMelee, state.hud.ammoDisplay, state.hud.reloadIndicator, state.hud.meleeCooldown);
    updateHUDForLocalPlayer();

    // Pointer lock is NOT acquired here: window.ffaActive is still false (set below), so
    // requestGameplayPointerLock() would no-op — a dead call (task 085). Local FFA acquires the lock
    // when the hero-select overlay closes (heroSelectUI.js:379); the canvas-click listener is the backup.

    // Sync camera to spawn. This path levelled pitch/roll but left YAW at whatever the
    // camera happened to be carrying from the menu — so the spawn's direction was ignored
    // here too, just by a different route than the hardcoded 0 elsewhere.
    localPlayer.syncCameraFromPlayer();
    applySpawnFacing(localPlayer, soloSpawn, true);

    window.ffaActive = true;
    _registerFFAHitProvider();
    state.lastTs = 0;
    lastSnapshotMs = 0;
    state.loopHandle = requestAnimationFrame(tick);

    // Install weapon modifier damage hook if weapon has lifestealStacks
    if (localPlayer.weapon && localPlayer.weapon.lifestealStacks && window.installWeaponModDamageHook) {
      window.installWeaponModDamageHook(localPlayer, '_local', function (victimEntity) {
        var vids = Object.keys(state.players);
        for (var j = 0; j < vids.length; j++) {
          if (state.players[vids[j]] && state.players[vids[j]].entity === victimEntity) return vids[j];
        }
        return null;
      });
    }
  }

  // ── Training Mode: Hero Switching ──
  window.switchFFAHero = function (heroId) {
    if (!state || !state.allowHeroSwitch) return;
    var entry = state.players[state.localId];
    if (!entry || !entry.entity) return;
    if (typeof window._dpFullCleanup === 'function') window._dpFullCleanup(entry.entity);
    applyHeroWeapon(entry.entity, heroId);
    entry.heroId = heroId;
    sharedSetMeleeOnlyHUD(!!entry.entity.weapon.isMelee, state.hud.ammoDisplay, state.hud.reloadIndicator, state.hud.meleeCooldown);
    // Reset weapon modifier stacks and reinstall hook for new hero
    if (window.clearWeaponModifierStacks) window.clearWeaponModifierStacks();
    if (window.cleanupWeaponModifierOverlays) window.cleanupWeaponModifierOverlays();
    updateHUDForLocalPlayer();
  };

  window.stopFFAInternal = function () {
    _tickErrorCount = 0;
    _spawnShortageWarned = false;
    try { if (socket && state) socket.emit('leaveRoom'); } catch (e) {}
    if (state && state.loopHandle) {
      try { cancelAnimationFrame(state.loopHandle); } catch (e) {}
      state.loopHandle = 0;
    }
    try { if (typeof window.closePreRoundHeroSelect === 'function') window.closePreRoundHeroSelect(); } catch (e) {}
    // Clean up respawn hero prompt and round transition flag
    window._roundTransition = false;
    var rhp = document.getElementById('respawnHeroPrompt');
    if (rhp) rhp.classList.add('hidden');
    window._ffaRespawnHeroCallback = null;
    window._cancelRespawnHeroTimer = null;
    if (state) {
      if (state._respawnHeroPromptTimer) clearTimeout(state._respawnHeroPromptTimer);
      if (state.bannerTimerRef && state.bannerTimerRef.id) {
        clearTimeout(state.bannerTimerRef.id);
        state.bannerTimerRef.id = 0;
      }
      if (state.countdownTimerRef && state.countdownTimerRef.id) {
        clearInterval(state.countdownTimerRef.id);
        state.countdownTimerRef.id = 0;
      }
      if (state.heroSelectTimerRef && state.heroSelectTimerRef.id) {
        clearTimeout(state.heroSelectTimerRef.id);
        state.heroSelectTimerRef.id = 0;
      }
      // Destroy all player instances (including AI opponents)
      var ids = Object.keys(state.players);
      for (var i = 0; i < ids.length; i++) {
        var entry = state.players[ids[i]];
        // Clean up Drone Pilot state before destroying player
        if (entry && entry.entity && entry.entity._dpCC && typeof window._dpFullCleanup === 'function') {
          try { window._dpFullCleanup(entry.entity); } catch (e) { console.warn('ffa: dp cleanup failed:', e); }
        }
        if (entry && entry.aiInstance) {
          try { entry.aiInstance.destroy(); } catch (e) { console.warn('ffa: ai.destroy failed:', e); }
        } else if (entry && entry.isTrainingBot && entry.trainingBot) {
          try { entry.trainingBot.destroy(); } catch (e) { console.warn('ffa: trainingBot.destroy failed:', e); }
        } else if (entry && entry.entity) {
          try { entry.entity.destroy(); } catch (e) { console.warn('ffa: player.destroy failed:', e); }
        }
      }
      // Destroy training entities (static targets)
      if (state.trainingEntities) {
        for (var te = 0; te < state.trainingEntities.length; te++) {
          try { state.trainingEntities[te].destroy(); } catch (e) {}
        }
      }
      if (state.arena && state.arena.group && state.arena.group.parent) {
        state.arena.group.parent.remove(state.arena.group);
      }
      showFFAHUD(false);
      if (typeof window.updateAbilityHUD === 'function') window.updateAbilityHUD([]);
      if (typeof window.updateManaHUD === 'function') window.updateManaHUD(null);
      clearKillFeed();
      if (window.clearWeaponModifierStacks) window.clearWeaponModifierStacks();
      if (window.cleanupWeaponModifierOverlays) window.cleanupWeaponModifierOverlays();
      if (typeof clearAllProjectiles === 'function') clearAllProjectiles();
      if (typeof window.sharedClearBursts === 'function') window.sharedClearBursts();
      if (window.vfxCleanupAll) window.vfxCleanupAll();
      if (typeof window.resetScopeADS === 'function') window.resetScopeADS();
      setCrosshairDimmed(false);
      setCrosshairSpread(0);
      if (typeof clearFirstPersonWeapon === 'function') clearFirstPersonWeapon();
    }
    // Reset client-side prediction state
    _predictedPos = null;
    _predictedFeetY = GROUND_Y;
    _predictedVVel = 0;
    _predictedGrounded = true;
    _lastSnapshotTime = 0;
    _prevLocalReloading = false;
    _remoteInterp = {};
    _cleanupAllRemoteDP();

    _unregisterFFAHitProvider();
    window.ffaActive = false;
    window.trainingRangeActive = false;
    if (typeof window.stopFFAScoreboardPolling === 'function') window.stopFFAScoreboardPolling();
    lastSnapshotMs = 0;
    state = null;
    // Detach BEFORE nulling `socket` — detachSocketHandlers needs the socket to
    // call .off() on. The socket is usually window._lobbySocket, which survives the
    // match; a listener left behind is re-added by the next match, not replaced,
    // and every event then fires once per match ever started.
    detachSocketHandlers();
    socket = null;
    _usingLobbySocket = false;
  };
})();
