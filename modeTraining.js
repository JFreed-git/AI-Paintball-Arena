/**
 * modeTraining.js — Training range mode
 *
 * PURPOSE: Free-practice mode with static targets and patrol bots. No rounds or
 *          match flow — player trains indefinitely until ESC. Supports hero/weapon
 *          switching via the 'H' key overlay (heroSelectUI.js).
 * EXPORTS (window): trainingRangeActive, switchTrainingHero, startTrainingRange,
 *                   stopTrainingRangeInternal
 * DEPENDENCIES: THREE (r128), scene/camera/renderer globals (game.js),
 *               hud.js, crosshair.js, physics.js, projectiles.js, weapon.js,
 *               heroes.js, heroSelectUI.js, input.js, player.js (Player),
 *               arenaTraining.js, trainingBot.js,
 *               menuNavigation.js (showOnlyMenu, setHUDVisible)
 * NOTE: Mode flag is still window.trainingRangeActive (for backward compat, rename later)
 */

(function () {
  window.trainingRangeActive = false;
  window.getTrainingRangeState = function () { return state; };

  var WALK_SPEED = 4.5;
  var SPRINT_SPEED = 8.5;
  var PLAYER_RADIUS = 0.5;
  var PLAYER_HEALTH = 100;
  var TARGET_RADIUS = 0.35;
  var TARGET_TILT_DURATION = 2000; // ms before target pops back up

  var state = null;
  var _trainingHitProvider = null;

  // ── Weapon modifier helpers ──

  function resolveTrainingVictimId(entity) {
    if (!state) return null;
    for (var i = 0; i < state.bots.length; i++) {
      if (state.bots[i] === entity || state.bots[i].player === entity) return 'bot_' + i;
    }
    return null; // static targets — no lifesteal
  }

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

  // ── HUD ──

  function getHudElements() {
    return {
      healthContainer: document.getElementById('healthContainer'),
      healthFill: document.getElementById('healthFill'),
      ammoDisplay: document.getElementById('ammoDisplay'),
      reloadIndicator: document.getElementById('reloadIndicator'),
      staminaBarContainer: document.getElementById('staminaBarContainer'),
      staminaFill: document.getElementById('staminaFill'),
      weaponNameDisplay: document.getElementById('weaponNameDisplay'),
      meleeCooldown: document.getElementById('meleeCooldown'),
    };
  }

  function showTrainingHUD(show) {
    if (!state) return;
    var hud = state.hud;
    if (hud.healthContainer) hud.healthContainer.classList.toggle('hidden', !show);
    if (hud.weaponNameDisplay) hud.weaponNameDisplay.classList.toggle('hidden', !show);
    // Hide enemy health (not used in training)
    var enemyHC = document.getElementById('enemyHealthContainer');
    if (enemyHC) enemyHC.classList.add('hidden');
  }

  function updateWeaponNameDisplay() {
    if (!state || !state.hud.weaponNameDisplay) return;
    var hero = window.getHeroById ? window.getHeroById(state.currentHeroId) : null;
    state.hud.weaponNameDisplay.textContent = hero ? hero.name : '';
  }

  function updateHUD() {
    if (!state) return;
    var p = state.player;
    sharedUpdateHealthBar(state.hud.healthFill, p.health, PLAYER_HEALTH);
    if (!p.weapon.isMelee) {
      sharedUpdateAmmoDisplay(state.hud.ammoDisplay, p.weapon.ammo, p.weapon.magSize);
    }
    sharedUpdateMeleeCooldown(state.hud.meleeCooldown, p.weapon, performance.now());

  }

  // ── Hero switching ──

  window.switchTrainingHero = function (heroId) {
    if (!state) return;
    var hero = window.getHeroById ? window.getHeroById(heroId) : null;
    if (!hero) return;
    state.currentHeroId = heroId;
    state.tracerColor = hero.color;
    if (typeof window.applyHeroToPlayer === 'function') {
      window.applyHeroToPlayer(state.player, heroId);
    } else {
      state.player.weapon = new Weapon(hero.weapon);
    }
    if (typeof window.resetScopeADS === 'function') window.resetScopeADS();
    if (typeof window.sharedClearBursts === 'function') window.sharedClearBursts();
    // Reset weapon modifier stacks and reinstall hook for new hero
    if (window.clearWeaponModifierStacks) window.clearWeaponModifierStacks();
    if (window.cleanupWeaponModifierOverlays) window.cleanupWeaponModifierOverlays();
    if (state.player.weapon && state.player.weapon.lifestealStacks && window.installWeaponModDamageHook) {
      window.installWeaponModDamageHook(state.player, '_local', resolveTrainingVictimId);
    }
    updateWeaponNameDisplay();
    sharedSetMeleeOnlyHUD(!!state.player.weapon.isMelee, state.hud.ammoDisplay, state.hud.reloadIndicator, state.hud.meleeCooldown);
    updateHUD();
  };

  // ── Melee ──
  var _meleeSwinging = false;
  var _meleeSwingEnd = 0;

  function handleMelee(input, now) {
    if (!state || !state.player || !state.player.alive) return;
    var w = state.player.weapon;

    if (_meleeSwinging) {
      if (now >= _meleeSwingEnd) _meleeSwinging = false;
      return;
    }
    if (!input.meleePressed) return;
    if (w.reloading) return;
    if ((now - w.lastMeleeTime) < w.meleeCooldownMs) return;

    var dir = new THREE.Vector3();
    camera.getWorldDirection(dir);

    // Build melee targets from all hit candidates
    var candidates = window.getAllHitCandidates(state.player);
    var meleeTargets = [];
    for (var ci = 0; ci < candidates.length; ci++) {
      var c = candidates[ci];
      var segs = c.entity.getHitSegments ? c.entity.getHitSegments() : [];
      if (segs.length > 0) {
        meleeTargets.push({ segments: segs, entity: c.entity });
      } else {
        var ht = c.entity.getHitTarget ? c.entity.getHitTarget() : null;
        if (ht) meleeTargets.push({ position: ht.position, radius: ht.radius, entity: c.entity });
      }
    }

    sharedMeleeAttack(w, camera.position.clone(), dir, {
      solids: state.arena.solids,
      targets: meleeTargets,
      onHit: function (target, point, dist, totalDamage) {
        var ent = target.entity || target;
        if (typeof ent.takeDamage === 'function') {
          ent.takeDamage(totalDamage);
        } else if (typeof ent.onHit === 'function') {
          ent.onHit();
        }
        if (window.applyWeaponModifierEffects) {
          var _vid = resolveTrainingVictimId(ent);
          if (_vid) window.applyWeaponModifierEffects(state.player, '_local', ent, _vid, totalDamage);
        }
        state.stats.hits++;
      }
    });

    state.stats.shots++;
    // Check bot kills
    for (var i = 0; i < state.bots.length; i++) {
      if (!state.bots[i].alive && !state.bots[i]._countedKill) {
        state.stats.kills++;
        state.bots[i]._countedKill = true;
      }
    }

    _meleeSwinging = true;
    _meleeSwingEnd = now + w.meleeSwingMs;
    if (typeof playGameSound === 'function') playGameSound('melee_swing', { heroId: state.currentHeroId || undefined });
    if (typeof window.triggerFPMeleeSwing === 'function') window.triggerFPMeleeSwing(w.meleeSwingMs);
    if (state.player.triggerMeleeSwing) state.player.triggerMeleeSwing(w.meleeSwingMs);
    updateHUD();
  }

  // ── Shooting ──

  var _trainingScopeResult = { adsActive: false, spreadMultiplier: 1.0 };

  function handlePlayerShooting(input, now) {
    var w = state.player.weapon;

    // isMelee weapons: block during swing animation
    if (w.isMelee && _meleeSwinging) {
      if (now >= _meleeSwingEnd) _meleeSwinging = false;
      else return;
    }

    if (input.reloadPressed) {
      if (sharedStartReload(w, now, state.currentHeroId)) {
        sharedSetReloadingUI(true, state.hud.reloadIndicator);
      }
      return;
    }
    if (w.reloading) return;

    if (input.fireDown && !w.reloading && w.ammo <= 0) {
      if (typeof playGameSound === 'function') playGameSound('dry_fire', { heroId: state.currentHeroId || undefined });
      if (sharedStartReload(w, now, state.currentHeroId)) sharedSetReloadingUI(true, state.hud.reloadIndicator);
      return;
    }

    // Mana-per-shot check: block firing if not enough mana
    if (input.fireDown && w.manaCostPerShot > 0 && state.player.abilityManager) {
      var _amTR = state.player.abilityManager;
      if (_amTR.hasMana && _amTR.hasMana() && _amTR.getMana() < w.manaCostPerShot) {
        if (typeof playGameSound === 'function') playGameSound('dry_fire', { heroId: state.currentHeroId || undefined });
        return;
      }
    }

    if (input.fireDown && sharedCanShoot(w, now, w.cooldownMs)) {
      // Build multi-target array from all hit candidates
      var candidates = window.getAllHitCandidates(state.player);
      var allTargets = [];
      var allEntities = [];
      for (var ci = 0; ci < candidates.length; ci++) {
        var c = candidates[ci];
        var segs = c.entity.getHitSegments ? c.entity.getHitSegments() : [];
        if (segs.length > 0) {
          allTargets.push({ segments: segs, entity: c.entity });
        } else {
          var ht = c.entity.getHitTarget ? c.entity.getHitTarget() : null;
          if (ht) allTargets.push({ position: ht.position, radius: ht.radius, entity: c.entity });
        }
        allEntities.push(c.entity);
      }

      // Compute effective spread (scope reduces spread)
      var effectiveSpread = w.spreadRad;
      if (input.sprint) effectiveSpread = w.sprintSpreadRad;
      if (_trainingScopeResult.adsActive) effectiveSpread *= _trainingScopeResult.spreadMultiplier;

      var fireOpts = {
        spreadOverride: effectiveSpread,
        heroId: state.currentHeroId || undefined,
        solids: state.arena.solids,
        targets: allTargets,
        projectileTargetEntities: allEntities,
        tracerColor: state.tracerColor,
        onHit: function (target, point, dist, pelletIdx, damageMultiplier) {
          var mult = w.ignoreHeadshots ? 1.0 : (damageMultiplier || 1.0);
          var ent = target.entity || target;
          if (typeof ent.takeDamage === 'function') {
            ent.takeDamage(w.damage * mult);
          } else if (typeof ent.onHit === 'function') {
            ent.onHit();
          }
          if (window.applyWeaponModifierEffects) {
            var _vid = resolveTrainingVictimId(ent);
            if (_vid) window.applyWeaponModifierEffects(state.player, '_local', ent, _vid, w.damage * mult);
          }
          if (typeof playGameSound === 'function') playGameSound('hit_marker', { heroId: state.currentHeroId || undefined, headshot: mult > 1 });
          state.stats.hits++;
        }
      };

      var result;
      if (w.burst && window.sharedStartBurst) {
        var originFn = function () { return camera.position.clone(); };
        var dirFn = function () { var d = new THREE.Vector3(); camera.getWorldDirection(d); return d; };
        result = window.sharedStartBurst(w, originFn, dirFn, fireOpts);
      } else {
        var dir = new THREE.Vector3();
        camera.getWorldDirection(dir);
        result = sharedFireWeapon(w, camera.position.clone(), dir, fireOpts);
      }

      // isMelee weapons: trigger swing animation after fire
      if (w.isMelee) {
        _meleeSwinging = true;
        _meleeSwingEnd = now + (w.meleeSwingMs || 350);
        if (typeof playGameSound === 'function') playGameSound('melee_swing', { heroId: state.currentHeroId || undefined });
        if (typeof window.triggerFPMeleeSwing === 'function') window.triggerFPMeleeSwing(w.meleeSwingMs || 350);
        if (state.player.triggerMeleeSwing) state.player.triggerMeleeSwing(w.meleeSwingMs || 350);
      }

      // Consume mana per shot if applicable
      if (w.manaCostPerShot > 0 && state.player.abilityManager) {
        var _amShot = state.player.abilityManager;
        if (_amShot.consumeMana) _amShot.consumeMana(w.manaCostPerShot);
      }

      state.stats.shots++;
      for (var i = 0; i < state.bots.length; i++) {
        if (!state.bots[i].alive && !state.bots[i]._countedKill) {
          state.stats.kills++;
          state.bots[i]._countedKill = true;
        }
      }
      updateHUD();

      if (result.magazineEmpty) {
        if (sharedStartReload(w, now, state.currentHeroId)) {
          sharedSetReloadingUI(true, state.hud.reloadIndicator);
        }
      }
    }
  }

  function updateReload(now) {
    if (state.player.weapon.isMelee) return;
    if (sharedHandleReload(state.player.weapon, now, state.currentHeroId)) {
      sharedSetReloadingUI(false, state.hud.reloadIndicator);
      updateHUD();
    }
  }

  // ── Main loop ──

  function tick(ts) {
    if (!window.trainingRangeActive || !state) return;

    var dt = state.lastTs ? Math.min(0.05, (ts - state.lastTs) / 1000) : 0;
    state.lastTs = ts;

    // Don't process game input while hero select is open
    if (window._heroSelectOpen) {
      state.loopHandle = requestAnimationFrame(tick);
      return;
    }

    var input = window.getInputState ? window.getInputState() : { moveX: 0, moveZ: 0, sprint: false, fireDown: false, reloadPressed: false };

    // Suppress fire/secondary until button release (set by ability confirm/cancel)
    if (state.player._suppressFireUntilRelease) {
      if (!input.fireDown) delete state.player._suppressFireUntilRelease;
      else input.fireDown = false;
    }
    if (state.player._suppressSecondaryUntilRelease) {
      if (!input.secondaryDown) delete state.player._suppressSecondaryUntilRelease;
      else input.secondaryDown = false;
    }

    // Ignore initial stuck fire
    if (!state.inputArmed) {
      if (input.fireDown) { input.fireDown = false; }
      else { state.inputArmed = true; }
    }

    // Propagate input flags to player.input for ability effects to read
    if (!state.player.input) state.player.input = {};
    state.player.input.moveX = input.moveX || 0;
    state.player.input.moveZ = input.moveZ || 0;
    state.player.input.secondaryDown = !!input.secondaryDown;
    state.player.input.ability1 = !!input.ability1;
    state.player.input.ability3 = !!input.ability3;
    state.player.input.fireDown = !!input.fireDown;

    // Meditate freeze: block movement BEFORE physics so player can't slide
    if (state.player._meditating) {
      input.moveX = 0;
      input.moveZ = 0;
      input.sprint = false;
      input.jump = false;
    }
    // Grapple stun: block all movement while being pulled
    if (state.player._grappleStunned) {
      input.moveX = 0;
      input.moveZ = 0;
      input.sprint = false;
      input.jump = false;
    }

    sharedSetCrosshairBySprint(!!input.sprint, state.player.weapon.spreadRad, state.player.weapon.sprintSpreadRad);

    // Player physics
    var prevGrounded = state.player.grounded;
    updateFullPhysics(
      state.player,
      { moveX: input.moveX || 0, moveZ: input.moveZ || 0, sprint: !!input.sprint, jump: !!input.jump, jumpHeld: !!input.jumpHeld },
      { colliders: state.arena.colliders, solids: state.arena.solids },
      dt
    );
    state.player._hitboxYaw = camera.rotation.y;
    state.player._syncMeshPosition();
    state.player.syncCameraFromPlayer();

    // Stamina HUD (after physics so _currentStamina is up to date)
    sharedUpdateStaminaUI(state.player._currentStamina, state.player.sprintStamina, !!input.sprint, state.hud.staminaBarContainer, state.hud.staminaFill);

    // Movement sounds
    if (typeof playGameSound === 'function') {
      var _hid = state.currentHeroId || undefined;
      if (prevGrounded && !state.player.grounded) playGameSound('jump', { heroId: _hid });
      if (!prevGrounded && state.player.grounded) playGameSound('land', { heroId: _hid });
      var moving = (input.moveX !== 0 || input.moveZ !== 0);
      if (moving && state.player.grounded && typeof playFootstepIfDue === 'function') {
        playFootstepIfDue(!!input.sprint, state.currentHeroId, performance.now());
      }
    }

    // Update bots and targets BEFORE shooting/projectiles so hitboxes are fresh
    for (var i = 0; i < state.bots.length; i++) {
      state.bots[i].update(dt, camera.position);
      // Reset kill-counted flag on respawn
      if (state.bots[i].alive) {
        state.bots[i]._countedKill = false;
      }
    }
    for (var t = 0; t < state.targets.length; t++) {
      state.targets[t].update();
    }

    // Ability update + input activation
    if (state.player.abilityManager) {
      state.player.abilityManager.update(dt * 1000);
      // Check if an ability consumed fire/secondary this frame (e.g., teleport/firePool confirm/cancel)
      var _consumedSecondary = !!(state.player._consumedSecondary);
      if (state.player._consumedSecondary) delete state.player._consumedSecondary;
      if (state.player._consumedFire) {
        input.fireDown = false;
        state.player.input.fireDown = false;
        delete state.player._consumedFire;
      }
      var secondaryJustPressed = !!input.secondaryDown && !state._prevSecondaryDown && !_consumedSecondary;
      var abilities = state.player.abilityManager.getHUDState();
      for (var ai = 0; ai < abilities.length; ai++) {
        var abilityKey = abilities[ai].key;
        var keyActive = abilityKey === 'secondaryDown' ? secondaryJustPressed : input[abilityKey];
        if (keyActive) {
          state.player.abilityManager.activate(abilities[ai].id);
        }
      }
    }
    state._prevSecondaryDown = !!input.secondaryDown;

    // Scope/ADS: if hero has weapon.scope and no ability consumed secondaryDown
    _trainingScopeResult = { adsActive: false, spreadMultiplier: 1.0 };
    var hasSecondaryAbility = false;
    if (state.player.abilityManager) {
      var hudState = state.player.abilityManager.getHUDState();
      for (var si = 0; si < hudState.length; si++) {
        if (hudState[si].key === 'secondaryDown') { hasSecondaryAbility = true; break; }
      }
    }
    if (!hasSecondaryAbility && window.updateScopeADS && state.player.weapon) {
      _trainingScopeResult = window.updateScopeADS(state.player.weapon, !!input.secondaryDown, dt);
    } else if (window.updateScopeADS) {
      window.updateScopeADS(state.player.weapon, false, dt);
    }

    // Melee + Shooting
    var now = performance.now();
    // isMelee weapons: V-key triggers weapon fire (same as left-click)
    if (state.player.weapon.isMelee && input.meleePressed) {
      input.fireDown = true;
      input.meleePressed = false;
    }
    // Legacy meleeOnly weapons: left-click triggers melee swing, not fire
    if (state.player.weapon.meleeOnly && !state.player.weapon.isMelee && input.fireDown) {
      input.meleePressed = true;
      input.fireDown = false;
    }
    // Sprint lockout: heroes with sprintLockout passive can't fire while sprinting
    var sprintLocked = input.sprint && state.player.abilityManager && state.player.abilityManager.hasPassive('sprintLockout');
    if (sprintLocked) {
      input.fireDown = false;
      input.meleePressed = false;
    }
    // Ability preview: block combat input while previewing placement (teleport/firePool)
    if (state.player._teleportPreviewing || state.player._firePoolPreviewing) {
      input.fireDown = false;
      input.secondaryDown = false;
      input.meleePressed = false;
    }
    // Meditate freeze: block combat input (movement already blocked before physics)
    if (state.player._meditating) {
      input.fireDown = false;
      input.secondaryDown = false;
      input.meleePressed = false;
    }
    // Grapple stun: block all combat + ability input while being pulled
    if (state.player._grappleStunned) {
      input.fireDown = false;
      input.secondaryDown = false;
      input.meleePressed = false;
      input.ability1 = false;
      input.ability2 = false;
      input.ability3 = false;
    }
    handleMelee(input, now);
    // isMelee weapons: always call handlePlayerShooting (it has its own swing guard)
    // non-isMelee: only call when not in V-key melee swing
    if (state.player.weapon.isMelee || !_meleeSwinging) handlePlayerShooting(input, now);
    updateReload(now);

    // Update live projectiles (all entity hitboxes are now fresh)
    if (typeof updateProjectiles === 'function') updateProjectiles(dt);
    if (typeof window.sharedUpdateBursts === 'function') window.sharedUpdateBursts(performance.now());

    // Update 3D health bars after combat so damage shows on the same frame
    for (var hbi = 0; hbi < state.bots.length; hbi++) {
      if (state.bots[hbi].alive) {
        state.bots[hbi].player.update3DHealthBar(camera.position, state.arena ? state.arena.solids : []);
      }
    }

    // Update weapon modifier overlays (lifesteal stack indicators)
    if (window.updateWeaponModifierOverlays) {
      window.updateWeaponModifierOverlays('_local', function (vid) {
        if (vid.indexOf('bot_') === 0) {
          var idx = parseInt(vid.substring(4), 10);
          return (state.bots[idx] && state.bots[idx].alive) ? state.bots[idx].player : null;
        }
        return null;
      }, camera.position, state.arena ? state.arena.solids : null);
    }

    // Update hitbox visualization after all positions are current
    if (window.devShowHitboxes && window.updateHitboxVisuals) window.updateHitboxVisuals();

    updateHUD();

    // Update ability HUD + mana HUD
    if (state.player.abilityManager && typeof window.updateAbilityHUD === 'function') {
      window.updateAbilityHUD(state.player.abilityManager.getHUDState());
    }
    if (state.player.abilityManager) {
      var _tam = state.player.abilityManager;
      if (_tam.hasMana && _tam.hasMana() && typeof window.updateManaHUD === 'function') {
        window.updateManaHUD(_tam.getMana(), _tam.getMaxMana());
      } else if (typeof window.updateManaHUD === 'function') {
        window.updateManaHUD(null);
      }
    }

    // Update audio listener for spatial sound
    if (typeof window.updateAudioListener === 'function') {
      window.updateAudioListener(camera.position, camera.quaternion);
    }

    state.loopHandle = requestAnimationFrame(tick);
  }

  // ── Start / Stop ──

  // Shared initialization: creates player, state, HUD, and starts tick loop
  function finishTrainingInit(arena, targets, bots, heroId, tracerColor, weaponOpts) {
    // Create player
    var player = new Player({
      cameraAttached: true,
      walkSpeed: WALK_SPEED,
      sprintSpeed: SPRINT_SPEED,
      radius: PLAYER_RADIUS,
      maxHealth: PLAYER_HEALTH,
      color: 0x66ffcc,
      weapon: new Weapon(weaponOpts)
    });

    // Apply full hero config (stats, weapon model, crosshair, first-person viewmodel)
    if (typeof window.applyHeroToPlayer === 'function') {
      window.applyHeroToPlayer(player, heroId);
    }

    player.resetForRound(arena.spawns.A);
    player.syncCameraFromPlayer();
    camera.rotation.x = 0;
    camera.rotation.z = 0;

    state = {
      arena: arena,
      player: player,
      targets: targets,
      bots: bots,
      currentHeroId: heroId,
      tracerColor: tracerColor,
      hud: getHudElements(),
      stats: { shots: 0, hits: 0, kills: 0 },
      inputArmed: false,
      lastTs: 0,
      loopHandle: 0
    };

    setHUDVisible(true);
    showOnlyMenu(null);
    showTrainingHUD(true);
    updateWeaponNameDisplay();
    sharedSetCrosshairBySprint(false);
    sharedSetReloadingUI(false, state.hud.reloadIndicator);
    updateHUD();

    if (renderer && renderer.domElement && renderer.domElement.requestPointerLock) {
      renderer.domElement.requestPointerLock();
    }

    window.trainingRangeActive = true;

    // Install weapon modifier damage hook if weapon has lifestealStacks
    if (player.weapon && player.weapon.lifestealStacks && window.installWeaponModDamageHook) {
      window.installWeaponModDamageHook(player, '_local', resolveTrainingVictimId);
    }

    // Register hit candidate provider so abilities (grapple, piercing beam) find our entities
    _trainingHitProvider = function (excludeEntity) {
      if (!state) return [];
      var results = [];
      for (var bi = 0; bi < state.bots.length; bi++) {
        var bot = state.bots[bi];
        if (!bot.alive || bot === excludeEntity || bot.player === excludeEntity) continue;
        results.push({ entity: bot, id: 'bot_' + bi, team: 0 });
      }
      for (var ti = 0; ti < state.targets.length; ti++) {
        var tgt = state.targets[ti];
        if (!tgt.alive || tgt === excludeEntity) continue;
        results.push({ entity: tgt, id: 'target_' + ti, team: 0 });
      }
      return results;
    };
    window.registerHitCandidateProvider(_trainingHitProvider);

    state.lastTs = 0;
    state.loopHandle = requestAnimationFrame(tick);
  }

  // Build targets and bots from map data arrays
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

  window.startTrainingRange = function (opts) {
    if (window.trainingRangeActive) {
      try { if (typeof stopTrainingRangeInternal === 'function') stopTrainingRangeInternal(); } catch (e) {}
    }
    // Cross-mode cleanup: stop FFA if active
    if (window.ffaActive && typeof window.stopFFAInternal === 'function') {
      try { window.stopFFAInternal(); } catch (e) {}
    }
    // Defensive cleanup: remove any leftover arena groups from the scene
    if (typeof scene !== 'undefined' && scene) {
      for (var ci = scene.children.length - 1; ci >= 0; ci--) {
        var cname = scene.children[ci].name;
        if (cname === 'PaintballArena' || cname === 'TrainingRangeArena') {
          scene.remove(scene.children[ci]);
        }
      }
    }
    var requestedHeroId = (opts && opts._heroId) || (window.getCurrentHeroId ? window.getCurrentHeroId() : 'marksman');
    var hero = window.getHeroById ? window.getHeroById(requestedHeroId) : null;
    var weaponOpts = hero ? hero.weapon : {};
    var tracerColor = hero ? hero.color : 0x66ffcc;
    var heroId = hero ? hero.id : 'marksman';

    var mapName = (opts && opts.mapName) || 'training-range';
    if (typeof window.fetchMapData === 'function') {
      // Load from saved map (defaults to training-range)
      window.fetchMapData(mapName).then(function (mapData) {
        var arena = window.buildArenaFromMap(mapData, 'ffa');
        var result = buildFromMapData(mapData, arena);
        finishTrainingInit(arena, result.targets, result.bots, heroId, tracerColor, weaponOpts);
      }).catch(function (err) {
        console.warn('Training range: failed to load map "' + mapName + '", falling back to default', err);
        startDefault();
      });
    } else {
      startDefault();
    }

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

      finishTrainingInit(arena, targets, bots, heroId, tracerColor, weaponOpts);
    }
  };

  window.stopTrainingRangeInternal = function (showMenu) {
    if (showMenu === undefined) showMenu = true;

    // Close hero select if open
    if (window._heroSelectOpen && typeof window.closeHeroSelect === 'function') {
      window.closeHeroSelect();
    }

    if (state && state.loopHandle) {
      try { cancelAnimationFrame(state.loopHandle); } catch (e) {}
      state.loopHandle = 0;
    }

    // Destroy bots
    if (state && state.bots) {
      for (var i = 0; i < state.bots.length; i++) {
        try { state.bots[i].destroy(); } catch (e) {}
      }
      state.bots = [];
    }

    // Destroy targets
    if (state && state.targets) {
      for (var t = 0; t < state.targets.length; t++) {
        try { state.targets[t].destroy(); } catch (e) {}
      }
      state.targets = [];
    }

    // Destroy player
    if (state && state.player) {
      try { state.player.destroy(); } catch (e) {}
      state.player = null;
    }

    // Remove arena
    if (state && state.arena && state.arena.group && state.arena.group.parent) {
      state.arena.group.parent.remove(state.arena.group);
    }

    if (state) showTrainingHUD(false);
    if (typeof window.updateAbilityHUD === 'function') window.updateAbilityHUD([]);
    if (typeof window.updateManaHUD === 'function') window.updateManaHUD(null);

    if (typeof clearAllProjectiles === 'function') clearAllProjectiles();
    if (typeof window.sharedClearBursts === 'function') window.sharedClearBursts();
    if (typeof window.resetScopeADS === 'function') window.resetScopeADS();
    if (window.clearWeaponModifierStacks) window.clearWeaponModifierStacks();
    if (window.cleanupWeaponModifierOverlays) window.cleanupWeaponModifierOverlays();
    setCrosshairDimmed(false);
    setCrosshairSpread(0);
    if (typeof clearFirstPersonWeapon === 'function') clearFirstPersonWeapon();

    // Unregister hit candidate provider
    if (_trainingHitProvider) {
      window.unregisterHitCandidateProvider(_trainingHitProvider);
      _trainingHitProvider = null;
    }

    _meleeSwinging = false;
    _meleeSwingEnd = 0;
    window.trainingRangeActive = false;
    if (showMenu) {
      try { document.exitPointerLock(); } catch (e) {}
      showOnlyMenu('mainMenu');
      setHUDVisible(false);
    }
    state = null;
  };

})();
