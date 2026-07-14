/**
 * modeTraining.js — Training range mode (thin adapter)
 *
 * PURPOSE: Free-practice mode with static targets and patrol bots. Now delegates
 *          to modeFFA.js via startLocalFFA() — same tick loop, same combat
 *          pipeline, just configured as a local-only session with training entities.
 * EXPORTS (window): trainingRangeActive, switchTrainingHero, startTrainingRange,
 *                   stopTrainingRangeInternal, getTrainingRangeState,
 *                   _buildTrainingEntities
 * DEPENDENCIES: THREE (r128), scene/camera/renderer globals (game.js),
 *               arenaTraining.js, trainingBot.js, modeFFA.js (startLocalFFA),
 *               menuNavigation.js (showOnlyMenu, setHUDVisible)
 */

(function () {
  window.trainingRangeActive = false;
  window.getTrainingRangeState = function () {
    var ffaState = window.getFFAState ? window.getFFAState() : null;
    if (!ffaState) return null;
    // Provide backward-compatible .player accessor pointing to the local player entity
    var localEntry = ffaState.players && ffaState.players[ffaState.localId];
    ffaState.player = localEntry ? localEntry.entity : null;
    ffaState.currentHeroId = localEntry ? localEntry.heroId : null;
    return ffaState;
  };

  var TARGET_RADIUS = 0.35;
  var TARGET_TILT_DURATION = 2000; // ms before target pops back up

  // ── Static Target ──

  function createTarget(position) {
    var grp = new THREE.Group();

    // Pedestal
    var pedestalGeom = new THREE.CylinderGeometry(0.15, 0.2, 1.0, 12);
    var pedestalMat = new THREE.MeshLambertMaterial({ color: 0x888888 });
    var pedestal = new THREE.Mesh(pedestalGeom, pedestalMat);
    pedestal.position.y = 0.5;
    grp.add(pedestal);

    // Head sphere (hit target)
    var headGeom = new THREE.SphereGeometry(TARGET_RADIUS, 16, 16);
    var headMat = new THREE.MeshLambertMaterial({ color: 0xff4444 });
    var head = new THREE.Mesh(headGeom, headMat);
    head.position.y = 1.0 + TARGET_RADIUS;
    grp.add(head);

    grp.position.set(position.x, position.y, position.z);
    scene.add(grp);

    var targetObj = {
      group: grp,
      headMesh: head,
      headMat: headMat,
      active: true,
      tiltTimer: 0,
      _origColor: 0xff4444,
      getHitTarget: function () {
        if (!this.active) return null;
        return {
          position: new THREE.Vector3(
            grp.position.x,
            grp.position.y + 1.0 + TARGET_RADIUS,
            grp.position.z
          ),
          radius: TARGET_RADIUS
        };
      },
      // Segmented hitbox interface for projectile system
      getHitSegments: function () {
        if (!this.active) return [];
        var cx = grp.position.x;
        var headY = grp.position.y + 1.0 + TARGET_RADIUS;
        var cz = grp.position.z;
        return [{
          shape: 'sphere',
          center: new THREE.Vector3(cx, headY, cz),
          radius: TARGET_RADIUS,
          damageMultiplier: 1.0,
          name: 'head'
        }];
      },
      takeDamage: function () {
        this.onHit();
      },
      onHit: function () {
        if (!this.active) return;
        this.active = false;
        this.tiltTimer = performance.now() + TARGET_TILT_DURATION;
        // Tilt back and gray out
        grp.rotation.x = -0.4;
        headMat.color.setHex(0x666666);
      },
      update: function () {
        if (!this.active && performance.now() >= this.tiltTimer) {
          // Pop back up
          this.active = true;
          grp.rotation.x = 0;
          headMat.color.setHex(this._origColor);
        }
      },
      destroy: function () {
        if (grp.parent) grp.parent.remove(grp);
        grp.traverse(function (child) {
          if (child.geometry) child.geometry.dispose();
          if (child.material) child.material.dispose();
        });
      }
    };
    // 'alive' getter mirrors 'active' for projectile system compatibility
    Object.defineProperty(targetObj, 'alive', {
      get: function () { return targetObj.active; }
    });
    // Expose head center position for lock-on target acquisition
    targetObj.position = new THREE.Vector3(
      grp.position.x,
      grp.position.y + 1.0 + TARGET_RADIUS,
      grp.position.z
    );
    return targetObj;
  }

  // ── Build training entities from map data ──

  function buildFromMapData(mapData, arena) {
    var targets = [];
    var tgtArr = mapData.trainingTargets || [];
    for (var i = 0; i < tgtArr.length; i++) {
      var tp = tgtArr[i].position || [0, 0, 0];
      targets.push(createTarget(new THREE.Vector3(tp[0], GROUND_Y + (tp[1] || 0), tp[2])));
    }

    var bots = [];
    var botArr = mapData.trainingBots || [];
    for (var b = 0; b < botArr.length; b++) {
      var bd = botArr[b];
      var path = [];
      var pp = bd.patrolPath || [];
      for (var p = 0; p < pp.length; p++) {
        path.push(new THREE.Vector3(pp[p][0], GROUND_Y + EYE_HEIGHT + (pp[p][1] || 0), pp[p][2]));
      }
      bots.push(new TrainingBot({
        patrolPath: path,
        arena: arena,
        maxHealth: 60,
        color: 0xff5555,
        heroId: bd.heroId || 'marksman',
        patrolSpeed: bd.patrolSpeed || 3.0
      }));
    }
    return { targets: targets, bots: bots };
  }

  // Expose factory for modeFFA.js to call
  window._buildTrainingEntities = function (mapData, arena) {
    return buildFromMapData(mapData, arena);
  };

  // ── Hero switching (delegates to modeFFA) ──

  window.switchTrainingHero = function (heroId) {
    if (typeof window.switchFFAHero === 'function') {
      window.switchFFAHero(heroId);
    }
    // Update weapon name display for training HUD
    var wnDisplay = document.getElementById('weaponNameDisplay');
    if (wnDisplay) {
      var hero = window.getHeroById ? window.getHeroById(heroId) : null;
      wnDisplay.textContent = hero ? hero.name : '';
    }
  };

  // ── Start / Stop ──

  window.startTrainingRange = function (opts) {
    // Cross-mode cleanup
    if (window.trainingRangeActive && typeof window.stopTrainingRangeInternal === 'function') {
      try { window.stopTrainingRangeInternal(false); } catch (e) {}
    }
    if (window.ffaActive && typeof window.stopFFAInternal === 'function') {
      try { window.stopFFAInternal(); } catch (e) {}
    }

    var requestedHeroId = (opts && opts._heroId) || (window.getCurrentHeroId ? window.getCurrentHeroId() : 'marksman');
    var mapName = (opts && opts.mapName) || 'training-range';

    // Helper to call startLocalFFA with guard (modeFFA.js loads after modeTraining.js)
    var _doStartLocal = function (cfg) {
      if (window.startLocalFFA) window.startLocalFFA(cfg);
      else console.error('modeTraining: startLocalFFA not available');
    };

    function startDefault() {
      var arena = buildTrainingRangeArena();

      // Create targets
      var targets = [];
      for (var i = 0; i < arena.targetPositions.length; i++) {
        targets.push(createTarget(arena.targetPositions[i]));
      }

      // Create bots
      var bots = [];
      for (var b = 0; b < arena.botPatrolPaths.length; b++) {
        bots.push(new TrainingBot({
          patrolPath: arena.botPatrolPaths[b],
          arena: arena,
          maxHealth: 60,
          color: 0xff5555
        }));
      }

      _doStartLocal({
        // The map we ASKED for — it did not load, which is why we are standing up the built-in
        // range instead. Passing it lets the session declare `mapLoadFailed` against the right
        // name; without it the fallback is indistinguishable from "no map was ever requested".
        // (_prebuiltArena short-circuits before any fetch, so this cannot trigger a second one.)
        mapName: mapName,
        trainingMode: true,
        allowHeroSwitch: true,
        killLimit: Infinity,
        _heroId: requestedHeroId,
        _prebuiltArena: arena,
        _prebuiltTargets: targets,
        _prebuiltBots: bots
      });
      window.trainingRangeActive = true;
      showTrainingExtras();
    }

    _doStartLocal({
      mapName: mapName,
      trainingMode: true,
      allowHeroSwitch: true,
      killLimit: Infinity,
      _heroId: requestedHeroId,
      _onMapFail: function () {
        console.warn('Training range: map load failed, falling back to default arena');
        startDefault();
      }
    });
    window.trainingRangeActive = true;
    showTrainingExtras();
  };

  function showTrainingExtras() {
    // Show weapon name display
    var wnDisplay = document.getElementById('weaponNameDisplay');
    if (wnDisplay) {
      wnDisplay.classList.remove('hidden');
      var heroId = window.getCurrentHeroId ? window.getCurrentHeroId() : 'marksman';
      var hero = window.getHeroById ? window.getHeroById(heroId) : null;
      wnDisplay.textContent = hero ? hero.name : '';
    }
    // Enemy health bar starts hidden
    if (window.sharedHideEnemyHealth) window.sharedHideEnemyHealth();
  }

  window.stopTrainingRangeInternal = function (showMenu) {
    if (showMenu === undefined) showMenu = true;

    // Close hero select if open
    if (window._heroSelectOpen && typeof window.closeHeroSelect === 'function') {
      window.closeHeroSelect();
    }

    // Delegate cleanup to modeFFA
    if (typeof window.stopFFAInternal === 'function') {
      window.stopFFAInternal();
    }

    // Hide training-specific HUD elements
    var wnDisplay = document.getElementById('weaponNameDisplay');
    if (wnDisplay) wnDisplay.classList.add('hidden');
    if (window.sharedHideEnemyHealth) window.sharedHideEnemyHealth();

    window.trainingRangeActive = false;
    if (showMenu) {
      try { document.exitPointerLock(); } catch (e) {}
      showOnlyMenu('mainMenu');
      setHUDVisible(false);
    }
  };

})();
