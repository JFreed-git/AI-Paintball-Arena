/**
 * abilities.js — Ability system runtime
 *
 * PURPOSE: Manages ability state (cooldowns, activation, effect dispatch) for heroes.
 * Ability DEFINITIONS live on hero configs in heroes.js. This file handles the
 * RUNTIME: registering abilities, tracking cooldowns, processing activation,
 * dispatching effect callbacks, and reporting HUD state.
 *
 * EXPORTS (window):
 *   AbilityManager — constructor for per-player ability tracking
 *     Static: registerEffect(), registerWeaponModifier(), applyWeaponModifiers()
 *
 * DEPENDENCIES: None (standalone — timing and input are passed in via update())
 */

(function () {

  // === Static effect registry (shared across all AbilityManager instances) ===
  // Registered once at load time via AbilityManager.registerEffect()
  // Shape: { abilityId: { onActivate, onTick?, onEnd? } }
  var _effectRegistry = {};

  /**
   * AbilityManager — tracks ability state for a single player.
   *
   * @param {Object} player - the player this manager belongs to
   */
  function AbilityManager(player) {
    this._player = player;

    // Passive set: { passiveId: {id} }
    this._passives = {};

    // Ability registry: { abilityId: {id, name, key, cooldownMs, duration?, params?} }
    this._abilities = {};

    // Cooldown tracking: { abilityId: { remaining: ms, total: ms } }
    this._cooldowns = {};

    // Active effect tracking: { abilityId: { remaining: ms, params: {} } }
    this._activeEffects = {};

    // Charge tracking: { abilityId: { current: n, max: n } }
    this._charges = {};

    // Mana system (initialized via initMana if hero uses mana)
    this._mana = 0;
    this._maxMana = 0;
    this._manaRegenRate = 0;
    this._manaRegenDelay = 0;
    this._manaRegenTimer = 0;
    this._hasMana = false;
  }

  // ─── Static: Effect Registry ───────────────────────────────────────

  /**
   * Register effect callbacks for an ability type (static/module-level).
   * Called once at load time, shared across all AbilityManager instances.
   *
   * @param {string} abilityId - the ability this effect handles
   * @param {Object} callbacks - { onActivate(player, params), onTick?(player, params, dt), onEnd?(player, params) }
   */
  AbilityManager.registerEffect = function (abilityId, callbacks) {
    _effectRegistry[abilityId] = callbacks;
  };

  // ─── Registration ──────────────────────────────────────────────────

  /**
   * Register a passive ability.
   * @param {Object} passiveDef - { id }
   */
  AbilityManager.prototype.registerPassive = function (passiveDef) {
    if (!passiveDef || !passiveDef.id) return;
    this._passives[passiveDef.id] = passiveDef;
  };

  /**
   * Register an active ability.
   * @param {Object} abilityDef - { id, name, key, cooldownMs, duration?, params? }
   */
  AbilityManager.prototype.registerAbility = function (abilityDef) {
    if (!abilityDef || !abilityDef.id) return;
    this._abilities[abilityDef.id] = abilityDef;
    // Initialize charges if ability defines maxCharges
    if (abilityDef.maxCharges && abilityDef.maxCharges > 0) {
      this._charges[abilityDef.id] = {
        current: abilityDef.maxCharges,
        max: abilityDef.maxCharges
      };
    }
  };

  /**
   * Clean up all active effects by calling onEnd for each, then clear the map.
   * Prevents leaked visuals (grapple line) and stale player properties.
   */
  AbilityManager.prototype._cleanupActiveEffects = function () {
    for (var eid in this._activeEffects) {
      var effect = _effectRegistry[eid];
      if (effect && effect.onEnd) {
        // interrupted = true. Every path into here is a TEARDOWN, not a successful completion.
        // An effect whose onEnd carries a gameplay side effect (teleporting the player, firing
        // a beam, restoring ammo) must NOT perform it here — see the `interrupted` contract on
        // registerEffect.
        //
        // There are FOUR such paths, and every one converges on this single function. That
        // convergence is what makes the contract hold everywhere, rather than only where it
        // happens to have been tested:
        //   death       update()'s dead-player guard                    -> here
        //   round end   Player.resetForRound -> am.reset()              -> here
        //   hero swap   applyHeroToPlayer    -> am.clearAbilities()     -> here
        //   disconnect  removePlayer -> Player.destroy -> clearAbilities-> here
        //
        // This comment used to name three of them. It omitted DISCONNECT — which is the one
        // path with no test on it, and therefore the one that most needed writing down. A
        // comment that undercounts its own callers is how a path goes missing.
        effect.onEnd(this._player, this._activeEffects[eid].params, true);
      }
    }
    this._activeEffects = {};
    // Also clean up any active fire pools (decoupled from effect lifecycle)
    _cleanupAllFirePools(this._player);
  };

  /**
   * Remove all registered abilities and passives (used when switching heroes).
   */
  AbilityManager.prototype.clearAbilities = function () {
    this._cleanupActiveEffects();
    this._passives = {};
    this._abilities = {};
    this._cooldowns = {};
    this._charges = {};
  };

  // ─── Queries ───────────────────────────────────────────────────────

  /**
   * Check if this player has a specific passive ability.
   */
  AbilityManager.prototype.hasPassive = function (passiveId) {
    return !!this._passives[passiveId];
  };

  /**
   * Get a registered passive definition by ID.
   * @returns {Object|null} the passiveDef or null
   */
  AbilityManager.prototype.getPassive = function (passiveId) {
    return this._passives[passiveId] || null;
  };

  /**
   * Check if an ability is ready to use (off cooldown).
   */
  AbilityManager.prototype.isReady = function (abilityId) {
    // Charge-based: ready if charges > 0
    var charges = this._charges[abilityId];
    if (charges) return charges.current > 0;
    // Standard: ready if off cooldown
    var cd = this._cooldowns[abilityId];
    return !cd || cd.remaining <= 0;
  };

  /**
   * Check if an ability is currently active (effect in progress).
   */
  AbilityManager.prototype.isActive = function (abilityId) {
    return !!this._activeEffects[abilityId];
  };

  /**
   * Get cooldown progress for an ability (0.0 = ready, 1.0 = just activated).
   */
  AbilityManager.prototype.getCooldownPercent = function (abilityId) {
    var cd = this._cooldowns[abilityId];
    if (!cd || cd.total <= 0) return 0;
    return Math.max(0, Math.min(1, cd.remaining / cd.total));
  };

  // ─── Activation ────────────────────────────────────────────────────

  /**
   * Activate an ability by ID.
   * Checks cooldown, dispatches onActivate callback, starts cooldown and duration tracking.
   *
   * @param {string} abilityId
   * @returns {boolean} true if the ability was activated
   */
  AbilityManager.prototype.activate = function (abilityId) {
    var def = this._abilities[abilityId];
    if (!def) return false;

    // Must be off cooldown
    if (!this.isReady(abilityId)) return false;

    // Block reactivation while an instance is active (if configured)
    if (def.params && def.params.preventWhileActive && this._activeEffects[abilityId]) return false;

    // Look up effect callbacks
    var effect = _effectRegistry[abilityId];

    // Call onActivate if registered (return false to abort activation)
    if (effect && effect.onActivate) {
      if (effect.onActivate(this._player, def.params || {}) === false) return false;
    }

    // Start cooldown (charge-aware)
    var charges = this._charges[abilityId];
    if (charges) {
      // Charge-based: consume 1 charge, start recharge cooldown if not already running
      charges.current--;
      if (!this._cooldowns[abilityId] || this._cooldowns[abilityId].remaining <= 0) {
        this._cooldowns[abilityId] = {
          remaining: def.cooldownMs,
          total: def.cooldownMs
        };
      }
    } else {
      // Standard cooldown
      this._cooldowns[abilityId] = {
        remaining: def.cooldownMs,
        total: def.cooldownMs
      };
    }

    // If the ability has a duration, track it as an active effect
    if (def.duration && def.duration > 0) {
      var effectParams = Object.assign({ duration: def.duration }, def.params || {});
      this._activeEffects[abilityId] = {
        remaining: def.duration,
        params: effectParams
      };
    }

    return true;
  };

  // ─── Update ────────────────────────────────────────────────────────

  /**
   * Tick all cooldowns and active effect durations each frame.
   * Calls onTick for active effects, and onEnd when effects expire.
   *
   * @param {number} dt - delta time in milliseconds
   */
  AbilityManager.prototype.update = function (dt) {
    // ── Dead players do not tick effects. ──
    // Player.takeDamage() sets alive=false but does NOT clean up abilities; that only happens
    // in resetForRound() at RESPAWN. Without this guard, a dead player keeps running onTick for
    // the whole respawn delay — a Drone Pilot who dies holding fire in turret mode keeps
    // shooting (the mode's input phase skips dead players, so fireDown stays stuck true).
    // Force-end once, at death, so the teardown happens on the corpse rather than on the
    // freshly-respawned player. This is only safe because onEnd now receives interrupted=true
    // and no longer fires the beam / teleports / restores stale ammo on a forced end.
    var p = this._player;
    if (p && p.alive === false) {
      if (!this._deadCleanupDone) {
        this._deadCleanupDone = true;
        this._cleanupActiveEffects();
      }
      return;
    }
    this._deadCleanupDone = false;

    // Tick down cooldowns (with charge restoration)
    for (var id in this._cooldowns) {
      if (this._cooldowns[id].remaining > 0) {
        this._cooldowns[id].remaining -= dt;
        if (this._cooldowns[id].remaining <= 0) {
          // Restore a charge if this is a charge-based ability
          var charges = this._charges[id];
          if (charges) {
            charges.current = Math.min(charges.current + 1, charges.max);
            // If still below max, restart cooldown for next charge
            if (charges.current < charges.max) {
              var chargeDef = this._abilities[id];
              if (chargeDef) {
                this._cooldowns[id].remaining = chargeDef.cooldownMs;
                this._cooldowns[id].total = chargeDef.cooldownMs;
              }
            }
          }
        }
      }
    }

    // Tick down active effects
    for (var eid in this._activeEffects) {
      var ae = this._activeEffects[eid];
      var effect = _effectRegistry[eid];

      // Call onTick while active
      if (effect && effect.onTick) {
        effect.onTick(this._player, ae.params, dt);
      }

      ae.remaining -= dt;
      if (ae.remaining <= 0) {
        // Effect expired naturally — interrupted = false, so onEnd MAY perform its
        // gameplay side effect (this is the ability actually completing).
        if (effect && effect.onEnd) {
          effect.onEnd(this._player, ae.params, false);
        }
        delete this._activeEffects[eid];
      }
    }

    // Mana regen
    if (this._hasMana) {
      if (this._manaRegenTimer > 0) {
        this._manaRegenTimer -= dt;
      } else if (this._mana < this._maxMana) {
        this._mana = Math.min(this._maxMana, this._mana + this._manaRegenRate * (dt / 1000));
      }
    }

    // Tick active fire pools (decoupled from ability effect lifecycle)
    _tickActiveFirePools(this._player, dt);
  };

  // ─── HUD State ─────────────────────────────────────────────────────

  /**
   * Returns HUD-ready state for all registered abilities (not passives).
   * @returns {Array} [{id, name, key, cooldownPct, isActive, isReady}]
   */
  AbilityManager.prototype.getHUDState = function () {
    var result = [];
    for (var id in this._abilities) {
      var def = this._abilities[id];
      var chg = this._charges[def.id];
      var entry = {
        id: def.id,
        name: def.name,
        key: def.key,
        cooldownPct: this.getCooldownPercent(def.id),
        isActive: this.isActive(def.id),
        isReady: this.isReady(def.id)
      };
      if (chg) {
        entry.charges = chg.current;
        entry.maxCharges = chg.max;
      }
      result.push(entry);
    }
    return result;
  };

  // ─── Lifecycle ─────────────────────────────────────────────────────

  /**
   * Reset all cooldowns and active effects (called between rounds).
   */
  AbilityManager.prototype.reset = function () {
    this._cleanupActiveEffects();
    this._cooldowns = {};
    // Restore all charges to max
    for (var id in this._charges) {
      this._charges[id].current = this._charges[id].max;
    }
    if (this._hasMana) {
      this._mana = this._maxMana;
      this._manaRegenTimer = 0;
    }
  };

  // ─── Mana System ──────────────────────────────────────────────────

  /**
   * Initialize the mana system for this player.
   * Called from applyHeroToPlayer() if the hero defines a mana config.
   * @param {Object} manaConfig - { maxMana, regenRate, regenDelay }
   */
  AbilityManager.prototype.initMana = function (manaConfig) {
    if (!manaConfig) return;
    this._hasMana = true;
    this._maxMana = manaConfig.maxMana || 100;
    this._mana = this._maxMana;
    this._manaRegenRate = manaConfig.regenRate || 10;
    this._manaRegenDelay = manaConfig.regenDelay || 2000;
    this._manaRegenTimer = 0;
  };

  AbilityManager.prototype.hasMana = function () {
    return this._hasMana;
  };

  AbilityManager.prototype.getMana = function () {
    return this._mana;
  };

  AbilityManager.prototype.getMaxMana = function () {
    return this._maxMana;
  };

  /**
   * Consume mana. Returns false if insufficient, otherwise deducts and resets regen timer.
   * @param {number} amount
   * @returns {boolean}
   */
  AbilityManager.prototype.consumeMana = function (amount) {
    if (!this._hasMana) return false;
    if (this._mana < amount) return false;
    this._mana -= amount;
    this._manaRegenTimer = this._manaRegenDelay;
    return true;
  };

  /**
   * Add mana (capped at maxMana).
   * @param {number} amount
   */
  AbilityManager.prototype.addMana = function (amount) {
    if (!this._hasMana) return;
    this._mana = Math.min(this._maxMana, this._mana + amount);
  };

  /**
   * Reset the mana regen delay timer (called when mana is consumed externally).
   */
  AbilityManager.prototype.resetManaRegenDelay = function () {
    this._manaRegenTimer = this._manaRegenDelay;
  };

  // ─── Static: Weapon Modifier Registry ────────────────────────────
  // Weapon modifiers change how the weapon fires (e.g. meleeOnly, lockOn, burst).
  // Separate from passives (gameplay behaviors) and abilities (active cooldown skills).
  // Registered once at load time; applied during applyHeroToPlayer() after weapon creation.

  var _weaponModifierRegistry = {};

  /**
   * Register a weapon modifier handler (static/module-level).
   * @param {string} modifierId - the modifier id (e.g. 'meleeOnly', 'lockOnTracking')
   * @param {Function} applyFn - function(weapon, params) that mutates the weapon
   */
  AbilityManager.registerWeaponModifier = function (modifierId, applyFn) {
    _weaponModifierRegistry[modifierId] = applyFn;
  };

  /**
   * Apply weapon modifiers to a player's weapon.
   * Called from applyHeroToPlayer() after weapon creation.
   * @param {Object} player - the player whose weapon to modify
   * @param {Array} modifiers - [{id, params?}]
   */
  AbilityManager.applyWeaponModifiers = function (player, modifiers) {
    if (!modifiers || !player || !player.weapon) return;
    for (var i = 0; i < modifiers.length; i++) {
      var mod = modifiers[i];
      var fn = _weaponModifierRegistry[mod.id];
      if (fn) fn(player.weapon, mod.params || {});
    }
  };

  // ─── Weapon Modifier Handlers ──────────────────────────────────

  AbilityManager.registerWeaponModifier('meleeOnly', function (weapon) {
    weapon.meleeOnly = true;
    weapon.isMelee = true;  // forward-compat
  });

  AbilityManager.registerWeaponModifier('meleeWeapon', function (weapon) {
    weapon.isMelee = true;
  });

  AbilityManager.registerWeaponModifier('ignoreHeadshots', function (weapon) {
    weapon.ignoreHeadshots = true;
  });

  AbilityManager.registerWeaponModifier('lockOnTracking', function (weapon, params) {
    weapon.lockOn = {
      coneAngle: params.coneAngle || 15,
      maxRange: params.maxRange || 60,
      turnRate: params.turnRate || 3.0,
      targetHead: !!params.targetHead
    };
  });

  AbilityManager.registerWeaponModifier('burstFire', function (weapon, params) {
    weapon.burst = { count: params.count || 3, delayMs: params.delayMs || 80 };
  });

  AbilityManager.registerWeaponModifier('manaCostPerShot', function (weapon, params) {
    weapon.manaCostPerShot = params.cost || 1;
  });

  AbilityManager.registerWeaponModifier('multiPellet', function (weapon, params) {
    weapon.pellets = params.count || 1;
  });

  AbilityManager.registerWeaponModifier('lifestealStacks', function (weapon, params) {
    weapon.lifestealStacks = {
      percentPerStack: params.percentPerStack || 2,
      maxStacks: params.maxStacks || 10,
      timeoutMs: params.timeoutMs || 8000
    };
  });

  window.AbilityManager = AbilityManager;

  // === ABILITY EFFECT IMPLEMENTATIONS BELOW ===
  // ─── Dash Effect ───────────────────────────────────────────────────
  // Burst of velocity in the player's look direction (200ms duration).
  // Used by Slicer hero. params.speed defaults to 30.

  AbilityManager.registerEffect('dash', {

    onActivate: function (player, params) {
      var speed = params.speed || 30;

      // Dash in movement direction (WASD-relative), falling back to look direction
      var dir = null;
      var moveX = player.input ? (player.input.moveX || 0) : 0;
      var moveZ = player.input ? (player.input.moveZ || 0) : 0;
      var hasMovement = (moveX !== 0 || moveZ !== 0);

      if (hasMovement && window.camera && player.cameraAttached) {
        // Build world-space move direction from WASD input + camera yaw (XZ only)
        var fwd = new THREE.Vector3();
        window.camera.getWorldDirection(fwd);
        fwd.y = 0;
        if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
        fwd.normalize();
        var right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));
        if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
        right.normalize();
        var d = new THREE.Vector3();
        d.addScaledVector(fwd, moveZ);
        d.addScaledVector(right, moveX);
        if (d.lengthSq() > 1e-6) {
          d.normalize();
          dir = { x: d.x, y: 0, z: d.z };
        }
      }

      // Fallback: look direction (also used for AI/remote)
      if (!dir) {
        var yaw = 0;
        if (window.camera && player.cameraAttached) {
          yaw = window.camera.rotation.y;
          dir = { x: -Math.sin(yaw), y: 0, z: -Math.cos(yaw) };
        } else if (player._meshGroup) {
          yaw = player._meshGroup.rotation.y;
          dir = { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) };
        } else {
          dir = { x: 0, y: 0, z: -1 };
        }
      }

      // Store dash direction for onTick
      player._dashDir = dir;
      player._dashSpeed = speed;

      // Play dash sound if available
      if (typeof playGameSound === 'function') playGameSound('dash');
    },

    onTick: function (player, params, dt) {
      if (!player._dashDir) return;
      var speed = player._dashSpeed || params.speed || 30;
      // Convert dt from milliseconds to seconds for position-based movement
      var dtSec = dt / 1000;

      // Dash drives position directly (physics has no persistent vx/vz), so it must
      // move through the SAME swept collision pass the walk path uses. A discrete
      // `position.x += v*dt` teleports the player across the gap between frames: at
      // dash speed and a long frame it lands on the far side of a wall, and the
      // push-out pass — which only ever sees the END point — finds no overlap and
      // agrees. That is the tunnel. The mover substeps by half-radius and resolves each
      // step, so the wall is never skipped over.
      //
      // movePlayerWithCollisions, NOT the bare moveWithCollisions: the player-flavoured
      // one also restores the player's own invariant, that the origin rides EYE_HEIGHT
      // above the feet. The generic mover deliberately will not guess an entity's y
      // convention (physics.js:630). We are moving a player, so we owe it the player rule.
      window.movePlayerWithCollisions(
        player,
        player._dashDir.x * speed * dtSec,
        player._dashDir.z * speed * dtSec,
        _getActiveArena()
      );
    },

    onEnd: function (player) {
      delete player._dashDir;
      delete player._dashSpeed;
    }
  });

  // ─── Arena access ────────────────────────────────────────────────
  // The single place that answers "which arena is live?". Everything below that
  // needs geometry derives from it. Five near-identical copies of this FFA-then-
  // Training lookup used to exist in this file and were free to drift apart.
  //
  // _getActiveArena() returns the arena OBJECT, not just its colliders, because
  // the engine helpers (moveWithCollisions, isPointClear) need the whole thing:
  // colliders AND arena.group.userData for bounds. Hand them an array and they
  // silently skip the arena-bounds clamp.

  function _getActiveArena() {
    var ffaState = (typeof window.getFFAState === 'function') ? window.getFFAState() : null;
    if (ffaState && ffaState.arena) return ffaState.arena;
    var trainState = (typeof window.getTrainingRangeState === 'function') ? window.getTrainingRangeState() : null;
    if (trainState && trainState.arena) return trainState.arena;
    return null;
  }

  function _getActiveColliders() {
    var arena = _getActiveArena();
    return (arena && arena.colliders) ? arena.colliders : [];
  }

  function _getActiveSolids() {
    var arena = _getActiveArena();
    return (arena && arena.solids) ? arena.solids : [];
  }

  // ─── Grapple Hook Effect ─────────────────────────────────────────
  // Fires a hook forward; if an enemy is within range and cone angle,
  // pulls them toward the Brawler over the duration. params: maxRange, pullSpeed.

  // _getGrappleCandidates removed — use window.getAllHitCandidates() instead

  // ── Grapple visual helpers ──────────────────────────────────────
  var GRAPPLE_CHAIN_SEGMENTS = 16;
  var GRAPPLE_ENERGY_NODES = 5;

  function _updateChainPositions(arr, start, end, segments, time) {
    var dx = end.x - start.x;
    var dy = end.y - start.y;
    var dz = end.z - start.z;
    var dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    // Parabolic sag proportional to distance, capped
    var sag = Math.min(dist * 0.12, 1.5);
    // Perpendicular vibration axis (horizontal, perpendicular to chain direction)
    var perpX = -dz;
    var perpZ = dx;
    var perpLen = Math.sqrt(perpX * perpX + perpZ * perpZ);
    if (perpLen > 0.001) { perpX /= perpLen; perpZ /= perpLen; }
    else { perpX = 1; perpZ = 0; }
    for (var i = 0; i <= segments; i++) {
      var t = i / segments;
      var sagOffset = sag * 4 * t * (1 - t);
      // Small lateral vibration that decays toward endpoints
      var vibAmp = 0.06 * Math.sin(t * Math.PI) * Math.sin(time * 12 + t * 8);
      arr[i * 3]     = start.x + dx * t + perpX * vibAmp;
      arr[i * 3 + 1] = start.y + dy * t - sagOffset;
      arr[i * 3 + 2] = start.z + dz * t + perpZ * vibAmp;
    }
  }

  function _cleanupGrappleVisuals(player) {
    // Clear stun from target before losing the reference
    if (player._grappleTarget) {
      if (player._grappleTarget.cameraAttached) {
        window._blockCameraRotation = false;
      }
      delete player._grappleTarget._grappleStunned;
    }
    if (player._grappleLine && window.scene) {
      window.scene.remove(player._grappleLine);
      if (player._grappleLine.geometry) player._grappleLine.geometry.dispose();
      if (player._grappleLine.material) player._grappleLine.material.dispose();
    }
    if (player._grappleHook && window.scene) {
      window.scene.remove(player._grappleHook);
      player._grappleHook.traverse(function (c) {
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      });
    }
    if (player._grappleNodes) {
      for (var i = 0; i < player._grappleNodes.length; i++) {
        var n = player._grappleNodes[i];
        if (window.scene) window.scene.remove(n);
        if (n.geometry) n.geometry.dispose();
        if (n.material) n.material.dispose();
      }
    }
    delete player._grappleLine;
    delete player._grappleHook;
    delete player._grappleNodes;
    delete player._grappleStartTime;
  }

  AbilityManager.registerEffect('grappleHook', {

    onActivate: function (player, params) {
      var maxRange = params.maxRange || 30;
      var pullSpeed = params.pullSpeed || 20;
      var CONE_HALF_ANGLE = 0.3; // radians

      // Get aim direction
      // Camera convention: forward = (0,0,-1) rotated by camera quaternion
      // Mesh convention (faceToward): yaw = atan2(dx,dz), forward = (sin(yaw), 0, cos(yaw))
      var dir;
      if (typeof THREE !== 'undefined') {
        if (window.camera && player.cameraAttached) {
          dir = new THREE.Vector3(0, 0, -1).applyQuaternion(window.camera.quaternion);
        } else if (player._meshGroup) {
          var meshYaw = player._meshGroup.rotation.y;
          dir = new THREE.Vector3(Math.sin(meshYaw), 0, Math.cos(meshYaw));
        }
      }
      if (!dir) dir = new THREE.Vector3(0, 0, -1);

      // Get player position
      var origin = player.position.clone();

      // Find best target in cone
      var hitCandidates = window.getAllHitCandidates(player);
      var bestTarget = null;
      var bestDist = maxRange + 1;

      for (var i = 0; i < hitCandidates.length; i++) {
        var candidate = hitCandidates[i].entity;

        // Grapple pulls PEOPLE — and this is a POSITIVE test, deliberately, not a blacklist.
        //
        // getAllHitCandidates() hands out everything HITTABLE, which is a much bigger set than
        // everything PULLABLE. Today that includes the Drone Pilot's Command Center and drone
        // (DeployableEntity) and the Training Range's practice targets (modeFFA.js:992-996).
        // Neither is player-shaped: the pull below moves the target with
        // movePlayerWithCollisions, which restores the player invariant
        // `position.y === feetY + EYE_HEIGHT`. Pull a Command Center and it levitates to eye
        // height; pull a practice target — which has no `position` and no `feetY` at all — and
        // `candidate.position.clone()` throws before it even gets that far.
        //
        // I originally wrote this as `if (candidate instanceof DeployableEntity) continue;`.
        // That was the right SHAPE and the wrong SCOPE: a blacklist can only exclude the things
        // its author happened to think of, and I did not think of the targets. Anything added to
        // the hit-candidate registry later would silently become grappleable again. So: name what
        // a grapple target IS, and let everything else fail closed.
        //
        // The test is `isPlayerBody` — the ENGINE'S OWN predicate (physics.js:659, set in
        // player.js:69), and NOT a hand-rolled `instanceof Player`. That matters, because the very
        // next thing this effect does is hand the target to movePlayerWithCollisions, and the
        // generic mover THROWS on exactly this flag. Two predicates for one concept is two things
        // that can drift: an `instanceof` check here would REFUSE a future player-shaped body that
        // sets isPlayerBody without extending Player — which is precisely the case worker-3's
        // declared field exists to allow. Ask the same question the mover asks, and the acquisition
        // filter and the mover's guard cannot disagree.
        if (candidate.isPlayerBody !== true) continue;

        var toTarget = candidate.position.clone().sub(origin);
        var dist = toTarget.length();
        if (dist > maxRange || dist < 0.5) continue;

        toTarget.normalize();
        var angle = Math.acos(Math.max(-1, Math.min(1, dir.dot(toTarget))));
        if (angle > CONE_HALF_ANGLE) continue;

        if (dist < bestDist) {
          bestDist = dist;
          bestTarget = candidate;
        }
      }

      // Store grapple state on player
      player._grappleTarget = bestTarget;
      player._grapplePullSpeed = pullSpeed;
      player._grappleStartTime = performance.now();

      // Stun the target — blocks all input during the pull
      if (bestTarget) {
        bestTarget._grappleStunned = true;
        if (bestTarget.cameraAttached) window._blockCameraRotation = true;
      }

      // Create grapple visuals
      if (bestTarget && typeof THREE !== 'undefined' && window.scene) {
        // Chain line with catenary sag (16 segments)
        var geom = new THREE.BufferGeometry();
        var positions = new Float32Array((GRAPPLE_CHAIN_SEGMENTS + 1) * 3);
        _updateChainPositions(positions, origin, bestTarget.position, GRAPPLE_CHAIN_SEGMENTS, 0);
        geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        var mat = new THREE.LineBasicMaterial({ color: 0x44ff44, linewidth: 2, transparent: true, opacity: 0.9 });
        player._grappleLine = new THREE.Line(geom, mat);
        player._grappleLine.frustumCulled = false;
        window.scene.add(player._grappleLine);

        // Hook mesh at target (cone + ring to suggest a grapple claw)
        var hookGroup = new THREE.Group();
        var clawGeom = new THREE.ConeGeometry(0.12, 0.35, 4);
        var clawMat = new THREE.MeshBasicMaterial({ color: 0x66dd66 });
        var claw = new THREE.Mesh(clawGeom, clawMat);
        claw.rotation.x = Math.PI; // point tip toward player
        hookGroup.add(claw);
        var ringGeom = new THREE.TorusGeometry(0.14, 0.03, 4, 8);
        var ringMat = new THREE.MeshBasicMaterial({ color: 0x88ffaa });
        var ring = new THREE.Mesh(ringGeom, ringMat);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = 0.18;
        hookGroup.add(ring);
        hookGroup.position.copy(bestTarget.position);
        hookGroup.frustumCulled = false;
        window.scene.add(hookGroup);
        player._grappleHook = hookGroup;

        // Energy nodes (small glowing spheres that travel along the chain)
        player._grappleNodes = [];
        for (var n = 0; n < GRAPPLE_ENERGY_NODES; n++) {
          var nodeGeom = new THREE.SphereGeometry(0.07, 4, 4);
          var nodeMat = new THREE.MeshBasicMaterial({ color: 0xaaffcc, transparent: true, opacity: 0.8 });
          var node = new THREE.Mesh(nodeGeom, nodeMat);
          node.frustumCulled = false;
          window.scene.add(node);
          player._grappleNodes.push(node);
        }

        // Impact burst at grapple target
        _spawnBurstParticle(bestTarget.position.clone(), 0x44ff44, 0.3, 250);
      }

      if (typeof playGameSound === 'function') playGameSound('grapple');
    },

    onTick: function (player, params, dt) {
      if (!player._grappleTarget) return;

      var target = player._grappleTarget;

      // If target died during pull, clean up visuals immediately
      if (!target.alive) {
        _cleanupGrappleVisuals(player);
        player._grappleTarget = null;
        return;
      }

      var pullSpeed = player._grapplePullSpeed || params.pullSpeed || 20;
      var dtSec = dt / 1000;

      // Calculate direction from target toward brawler
      var dx = player.position.x - target.position.x;
      var dy = player.position.y - target.position.y;
      var dz = player.position.z - target.position.z;
      var dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

      // Stop pulling if target is close enough
      var stopDist = params.pullStopDistance || 3;
      if (dist < stopDist) {
        _cleanupGrappleVisuals(player);
        player._grappleTarget = null;
        return;
      }

      // Normalize direction and pull the target through the swept collision pass.
      // The old code moved the target discretely and THEN called resolveCollisions3D
      // once. Push-out only ever sees the END point, so at high pullSpeed / a long
      // frame the target lands past a wall, push-out finds no overlap, and the target
      // is dragged straight through the geometry. Sweeping fixes the whole class.
      // movePlayerWithCollisions: the target is always a player body (Player or TrainingBot —
      // deployables are excluded at acquisition, below), so it gets the player y-invariant.
      var invDist = 1 / Math.max(dist, 0.01);
      window.movePlayerWithCollisions(
        target,
        dx * invDist * pullSpeed * dtSec,
        dz * invDist * pullSpeed * dtSec,
        _getActiveArena()
      );

      // Sync target mesh
      if (typeof target._syncMeshPosition === 'function') {
        target._syncMeshPosition();
      }

      // ── Update grapple visuals ──
      var time = (performance.now() - (player._grappleStartTime || 0)) / 1000;

      // Update chain with catenary sag + vibration
      if (player._grappleLine && player._grappleLine.geometry) {
        var posAttr = player._grappleLine.geometry.getAttribute('position');
        if (posAttr) {
          _updateChainPositions(posAttr.array, player.position, target.position, GRAPPLE_CHAIN_SEGMENTS, time);
          posAttr.needsUpdate = true;
        }
        // Pulse chain opacity
        player._grappleLine.material.opacity = 0.7 + 0.3 * Math.abs(Math.sin(time * 6));
      }

      // Update hook position + orient toward player
      if (player._grappleHook) {
        player._grappleHook.position.copy(target.position);
        player._grappleHook.lookAt(player.position);
      }

      // Animate energy nodes traveling along chain (target → player)
      if (player._grappleNodes) {
        for (var n = 0; n < player._grappleNodes.length; n++) {
          // Each node has a phase offset so they're spaced along the chain
          var phase = (time * 1.8 + n / GRAPPLE_ENERGY_NODES) % 1.0;
          var t = phase;
          // Lerp along chain from target to player
          var nx = target.position.x + (player.position.x - target.position.x) * t;
          var ny = target.position.y + (player.position.y - target.position.y) * t;
          var nz = target.position.z + (player.position.z - target.position.z) * t;
          // Add the same sag as the chain
          var sagAmt = Math.min(dist * 0.12, 1.5);
          ny -= sagAmt * 4 * t * (1 - t);
          player._grappleNodes[n].position.set(nx, ny, nz);
          // Pulse opacity
          player._grappleNodes[n].material.opacity = 0.5 + 0.5 * Math.abs(Math.sin(time * 8 + n * 1.3));
        }
      }

      // Force target to face the grappler
      if (typeof target.faceToward === 'function') {
        target.faceToward(player.position);
      }
      if (target.cameraAttached && window.camera) {
        var fdx = player.position.x - target.position.x;
        var fdz = player.position.z - target.position.z;
        window.camera.rotation.y = Math.atan2(-fdx, -fdz);
      }
    },

    onEnd: function (player) {
      _cleanupGrappleVisuals(player);
      delete player._grappleTarget;
      delete player._grapplePullSpeed;
    }
  });

  // ─── Unlimited Ammo Effect ──────────────────────────────────────
  // Marksman's "Overdrive" ability: weapon stops consuming ammo for the duration.
  // Ammo is kept at magSize each tick; original count restored when effect ends.

  AbilityManager.registerEffect('unlimitedAmmo', {
    onActivate: function (player, params) {
      if (player.weapon) {
        player._unlimitedAmmoActive = true;
        player._savedAmmo = player.weapon.ammo;
      }
      if (typeof playGameSound === 'function') playGameSound('powerup');
    },
    onTick: function (player, params, dt) {
      if (player.weapon && player._unlimitedAmmoActive) {
        player.weapon.ammo = player.weapon.magSize;
      }
    },
    onEnd: function (player, params, interrupted) {
      // Restore the pre-Overdrive ammo only when the effect actually ran its course.
      // resetForRound() calls weapon.reset() and THEN abilityManager.reset(), so on a forced
      // end this would write the stale saved count straight over the fresh magazine.
      if (!interrupted && player.weapon && player._savedAmmo !== undefined) {
        player.weapon.ammo = player._savedAmmo;
      }
      delete player._unlimitedAmmoActive;
      delete player._savedAmmo;
    }
  });

  // ─── Mage Effects ────────────────────────────────────────────────

  // Helper: get solids array from active game mode (for raycasting)

  // Helper: get horizontal look direction
  // Uses camera.rotation.y directly (same approach as the working dash ability).
  // Camera convention: yaw=0 faces -Z, forward = (-sin(yaw), 0, -cos(yaw))
  // Mesh convention: yaw=0 faces +Z, forward = (sin(yaw), 0, cos(yaw))
  function _getHorizontalLookDir(player) {
    if (typeof THREE === 'undefined') return { x: 0, y: 0, z: -1 };
    var yaw;
    if (window.camera && player.cameraAttached) {
      yaw = window.camera.rotation.y;
      return new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    } else if (player._meshGroup) {
      yaw = player._meshGroup.rotation.y;
      return new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    }
    return new THREE.Vector3(0, 0, -1);
  }

  // Helper: get full look direction (with vertical component) for beam aiming.
  // Builds a fresh quaternion from camera Euler angles to avoid auto-sync issues.
  function _getFullLookDir(player) {
    if (typeof THREE === 'undefined') return new THREE.Vector3(0, 0, -1);
    if (window.camera && player.cameraAttached) {
      var euler = new THREE.Euler(window.camera.rotation.x, window.camera.rotation.y, 0, 'YXZ');
      var q = new THREE.Quaternion().setFromEuler(euler);
      return new THREE.Vector3(0, 0, -1).applyQuaternion(q).normalize();
    }
    // Remote player: use forward vector from input (includes pitch from client's camera)
    if (player.input && player.input.forward && player.input.forward.isVector3) {
      return player.input.forward.clone().normalize();
    }
    if (player._meshGroup) {
      return new THREE.Vector3(0, 0, -1).applyQuaternion(player._meshGroup.quaternion).normalize();
    }
    return new THREE.Vector3(0, 0, -1);
  }

  // Helper: create a temporary visual sphere that fades out
  function _spawnBurstParticle(pos, color, size, lifetimeMs) {
    if (typeof THREE === 'undefined' || !window.scene) return;
    var geom = new THREE.SphereGeometry(size, 6, 6);
    var mat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.8 });
    var mesh = new THREE.Mesh(geom, mat);
    mesh.position.copy(pos);
    window.scene.add(mesh);
    var start = performance.now();
    var _bvfxKey = window.vfxStartRAF ? window.vfxStartRAF(function () {
      window.scene.remove(mesh);
      geom.dispose();
      mat.dispose();
    }) : 0;
    function fade() {
      var elapsed = performance.now() - start;
      if (elapsed >= lifetimeMs) {
        window.scene.remove(mesh);
        geom.dispose();
        mat.dispose();
        if (_bvfxKey && window.vfxEndRAF) window.vfxEndRAF(_bvfxKey);
        return;
      }
      mat.opacity = 0.8 * (1 - elapsed / lifetimeMs);
      mesh.scale.setScalar(1 + elapsed / lifetimeMs);
      var _brid = requestAnimationFrame(fade);
      if (_bvfxKey && window.vfxRAFStep) window.vfxRAFStep(_bvfxKey, _brid);
    }
    var _brid0 = requestAnimationFrame(fade);
    if (_bvfxKey && window.vfxRAFStep) window.vfxRAFStep(_bvfxKey, _brid0);
  }

  // Helper: create/remove a screen-space color overlay for the local player
  function _showScreenOverlay(id, color, opacity) {
    var el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div');
      el.id = id;
      el.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:50;transition:opacity 0.15s;';
      document.body.appendChild(el);
      if (window.vfxTrackOverlay) window.vfxTrackOverlay(id);
    }
    el.style.backgroundColor = color;
    el.style.opacity = String(opacity);
    el.style.display = '';
  }
  function _hideScreenOverlay(id) {
    var el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  // Helper: fallback teleport destination — horizontal projection with binary-search
  // Used when the 3D raycast misses everything (aiming at sky, beyond range).
  function _calcTeleportDestFallback(player, params) {
    var maxRange = params.maxRange || 25;
    var snapTolerance = params.snapTolerance || 1.5;
    var dir = _getHorizontalLookDir(player);
    var origin = player.position.clone();
    var solids = _getActiveSolids();

    // Binary search for max clear distance before hitting a wall
    var safeDist = maxRange;
    if (typeof window.hasBlockingBetween === 'function' && solids.length > 0) {
      var lo = 0, hi = maxRange;
      for (var step = 0; step < 8; step++) {
        var mid = (lo + hi) / 2;
        var testPt = origin.clone().add(dir.clone().multiplyScalar(mid));
        if (window.hasBlockingBetween(origin, testPt, solids)) {
          hi = mid;
        } else {
          lo = mid;
        }
      }
      safeDist = Math.max(0, lo - 0.5);
    }
    var dest = origin.clone().add(dir.clone().multiplyScalar(safeDist));

    // Snap to ground at destination
    var groundY = window.GROUND_Y || 0;
    if (typeof window.getGroundHeight === 'function') {
      var gh = window.getGroundHeight(dest, solids, dest.y, false);
      if (Math.abs(gh - (player.feetY || groundY)) <= snapTolerance || gh > groundY) {
        groundY = gh;
      }
    }

    return { x: dest.x, z: dest.z, groundY: groundY };
  }

  // Helper: calculate teleport destination using 3D cursor raycast
  // 1. Raycast along full look direction against arena solids
  // 2. Top surface hit → place ghost at hit point
  // 3. Side surface hit → above midpoint = on top, below midpoint = beside on ground
  // 4. No hit → fallback to horizontal max-range projection
  // ── Teleport destination legality ─────────────────────────────────
  // _calcTeleportDestRaw() raycasts to a SURFACE, and a surface point is NOT a place a
  // player can stand: the ray stops on the face of a wall, and a PLAYER_RADIUS capsule
  // centred on that face overlaps the wall. The old code wrote that point straight into
  // player.position and left push-out to sort it out afterwards — which is exactly the
  // "teleports me a bit into the wall" the operator reported.
  //
  // isPointClear() (physics.js, engine-owned) is the authority on "can a player stand
  // here". Ask it. If the answer is no, walk the destination back along the aim line
  // until it says yes. Return null when NOTHING on the line is legal — the caller must
  // then refuse the teleport rather than write and pray.
  //
  // No `typeof window.isPointClear === 'function'` guard on purpose: physics.js loads
  // before abilities.js. If it were missing, a guard here would silently restore the
  // very bug this exists to kill; a ReferenceError says so out loud.
  function _clampDestToClear(dest, origin, arena) {
    if (!dest) return null;
    if (window.isPointClear(dest.x, dest.z, dest.groundY, arena)) return dest;

    var bx = dest.x - origin.x;
    var bz = dest.z - origin.z;
    var span = Math.sqrt(bx * bx + bz * bz);
    if (!(span > 1e-6)) return null;

    // March back toward the player in fixed steps, taking the furthest legal point.
    var STEP = 0.25;
    for (var d = span - STEP; d > 0; d -= STEP) {
      var t = d / span;
      var cx = origin.x + bx * t;
      var cz = origin.z + bz * t;
      if (window.isPointClear(cx, cz, dest.groundY, arena)) {
        return { x: cx, z: cz, groundY: dest.groundY };
      }
    }
    return null;
  }

  // The ONLY teleport-destination entry point. Every raw return path (surface hit,
  // block-top snap, binary-search fallback) funnels through the legality clamp here,
  // so no caller can obtain an illegal destination — including the ghost preview,
  // which must show the player the spot they will ACTUALLY land on.
  function _calcTeleportDest(player, params) {
    var raw = _calcTeleportDestRaw(player, params);
    return _clampDestToClear(raw, player.position, _getActiveArena());
  }

  function _calcTeleportDestRaw(player, params) {
    var maxRange = params.maxRange || 25;
    var solids = _getActiveSolids();

    // Need THREE and solids for raycasting
    if (typeof THREE === 'undefined' || solids.length === 0) {
      return _calcTeleportDestFallback(player, params);
    }

    var dir = _getFullLookDir(player);
    var origin = player.position.clone();

    // Raycast along the full 3D aim direction
    var raycaster = new THREE.Raycaster(origin, dir, 0, maxRange);
    var hits = raycaster.intersectObjects(solids, true);

    if (hits.length === 0) {
      // No direct hit — try a horizontal raycast to find the block the player
      // is looking toward. When aiming slightly above a block, the 3D ray sails
      // over it, but the horizontal component still points at it.
      var horizDir = new THREE.Vector3(dir.x, 0, dir.z);
      if (horizDir.lengthSq() > 0.001) {
        horizDir.normalize();
        var horizRay = new THREE.Raycaster(origin, horizDir, 0, maxRange);
        var horizHits = horizRay.intersectObjects(solids, true);
        if (horizHits.length > 0) {
          var hh = horizHits[0];
          var blockBox = new THREE.Box3().setFromObject(hh.object);
          var topY = blockBox.max.y;
          // Only snap to block top if aiming upward (cursor is above horizon)
          // and the block top is above the base ground level
          var bgy = window.GROUND_Y || 0;
          if (dir.y > 0 && topY > bgy) {
            var destX = hh.point.x;
            var destZ = hh.point.z;
            var ddx = destX - origin.x;
            var ddz = destZ - origin.z;
            var dFlatDist = Math.sqrt(ddx * ddx + ddz * ddz);
            if (dFlatDist <= maxRange) {
              // LOS check: ray to standing height above block top
              var ghostStand = new THREE.Vector3(destX, topY + 1.5, destZ);
              if (typeof window.hasBlockingBetween !== 'function' ||
                  !window.hasBlockingBetween(origin, ghostStand, solids)) {
                return { x: destX, z: destZ, groundY: topY };
              }
            }
          }
        }
      }
      return _calcTeleportDestFallback(player, params);
    }

    var hit = hits[0];
    var hitPoint = hit.point.clone();

    // Transform face normal from local to world space
    var hitNormal = hit.face ? hit.face.normal.clone() : new THREE.Vector3(0, 1, 0);
    if (hit.object && hit.object.matrixWorld) {
      hitNormal.transformDirection(hit.object.matrixWorld).normalize();
    }

    var baseGroundY = window.GROUND_Y || 0;
    var destX, destZ, destGroundY;

    if (hitNormal.y > 0.7) {
      // ── Top surface hit (floor or block top) ──
      // Place ghost directly at the hit point
      destX = hitPoint.x;
      destZ = hitPoint.z;
      destGroundY = hitPoint.y;
    } else {
      // ── Side surface hit ──
      // Determine if aiming at upper or lower half of the block
      var hitObj = hit.object;
      var bbox = new THREE.Box3().setFromObject(hitObj);
      var blockMidY = (bbox.min.y + bbox.max.y) / 2;

      if (hitPoint.y >= blockMidY) {
        // Upper half → place ghost on top of the block
        destX = hitPoint.x;
        destZ = hitPoint.z;
        destGroundY = bbox.max.y;
      } else {
        // Lower half → place ghost on ground beside the block
        // Step back along the face normal to avoid clipping into the wall
        var offset = hitNormal.clone();
        offset.y = 0;
        if (offset.length() > 0.01) offset.normalize();
        destX = hitPoint.x + offset.x * 1.0;
        destZ = hitPoint.z + offset.z * 1.0;
        // Snap to ground at destination
        destGroundY = baseGroundY;
        if (typeof window.getGroundHeight === 'function') {
          var testPt = new THREE.Vector3(destX, hitPoint.y, destZ);
          var gh = window.getGroundHeight(testPt, solids, hitPoint.y, false);
          if (gh >= baseGroundY) destGroundY = gh;
        }
      }
    }

    // Range clamp: if flat XZ distance exceeds maxRange, clamp and re-snap ground
    var dx = destX - origin.x;
    var dz = destZ - origin.z;
    var flatDist = Math.sqrt(dx * dx + dz * dz);
    if (flatDist > maxRange) {
      var scale = maxRange / flatDist;
      destX = origin.x + dx * scale;
      destZ = origin.z + dz * scale;
      // Re-snap ground at clamped position
      destGroundY = baseGroundY;
      if (typeof window.getGroundHeight === 'function') {
        var clampPt = new THREE.Vector3(destX, origin.y, destZ);
        var gh2 = window.getGroundHeight(clampPt, solids, origin.y, false);
        if (gh2 >= baseGroundY) destGroundY = gh2;
      }
    }

    // LOS check: ray to standing height above destination (not the surface
    // itself, which would clip through the block the player is landing on)
    if (typeof window.hasBlockingBetween === 'function') {
      var ghostBase = new THREE.Vector3(destX, destGroundY + 1.5, destZ);
      if (window.hasBlockingBetween(origin, ghostBase, solids)) {
        return _calcTeleportDestFallback(player, params);
      }
    }

    return { x: destX, z: destZ, groundY: destGroundY };
  }

  // Helper: create translucent ghost mesh for teleport preview
  function _createTeleportGhost(player) {
    if (typeof THREE === 'undefined' || !window.scene) return null;
    var group = new THREE.Group();
    // Solid silhouette: body cylinder + head sphere + wireframe outline
    var bodyGeom = new THREE.CylinderGeometry(0.35, 0.35, 1.5, 12);
    var headGeom = new THREE.SphereGeometry(0.25, 10, 8);
    var mat = new THREE.MeshBasicMaterial({ color: 0x9944ff, transparent: true, opacity: 0.45 });
    var body = new THREE.Mesh(bodyGeom, mat);
    body.position.y = 0.75;
    group.add(body);
    var head = new THREE.Mesh(headGeom, mat);
    head.position.y = 1.7;
    group.add(head);
    // Wireframe outline for visibility at distance
    var wireMat = new THREE.MeshBasicMaterial({ color: 0xcc88ff, wireframe: true, transparent: true, opacity: 0.6 });
    var wireBody = new THREE.Mesh(bodyGeom, wireMat);
    wireBody.position.y = 0.75;
    group.add(wireBody);
    // Ground ring indicator
    var ringGeom = new THREE.RingGeometry(0.5, 0.7, 24);
    var ringMat = new THREE.MeshBasicMaterial({ color: 0x9944ff, transparent: true, opacity: 0.5, side: THREE.DoubleSide });
    var ring = new THREE.Mesh(ringGeom, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;
    group.add(ring);
    group.traverse(function (c) { c.frustumCulled = false; });
    window.scene.add(group);
    return group;
  }

  function _removeTeleportGhost(player) {
    if (!player._teleportGhost) return;
    if (window.scene) window.scene.remove(player._teleportGhost);
    player._teleportGhost.traverse(function (c) {
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    });
    delete player._teleportGhost;
  }

  // ─── Teleport Effect ─────────────────────────────────────────────
  // Mage Q: Press Q to show preview ghost at destination. Press Q again or
  // left-click to confirm and blink. Preview stays open until confirmed or
  // safety timeout (duration) expires.

  AbilityManager.registerEffect('teleport', {
    onActivate: function (player, params) {
      var am = player.abilityManager;
      var manaCost = params.manaCost || 30;

      // Mana check — return false to abort activation if not enough mana
      // (mana is NOT consumed here; it's deferred to confirmation in onEnd)
      if (am && am.hasMana && am.hasMana()) {
        if (am.getMana() < manaCost) {
          return false;
        }
      }

      // Calculate initial destination
      var dest = _calcTeleportDest(player, params);
      player._teleportDest = dest;
      player._teleportPreviewing = true;
      player._teleportCancelled = false;
      // Track fire state so we only confirm on a NEW click, not held fire
      var inp = player.input || {};
      player._teleportPrevFire = !!inp.fireDown;
      player._teleportPrevAbility1 = !!inp.ability1;
      player._teleportPrevSecondary = !!inp.secondaryDown;
      // Skip confirmation on the activation frame (Q is still down)
      player._teleportActivatedFrame = true;

      // Create ghost mesh at destination. dest is null when no legal landing point
      // exists on the aim line — hide the ghost rather than parking it at the origin,
      // so "there is nowhere to land" reads as nowhere-to-land and not as land-on-me.
      player._teleportGhost = _createTeleportGhost(player);
      if (player._teleportGhost) {
        player._teleportGhost.visible = !!dest;
        if (dest) player._teleportGhost.position.set(dest.x, dest.groundY, dest.z);
      }

      // Show purple screen tint to indicate preview mode
      if (player.cameraAttached) {
        _showScreenOverlay('teleportOverlay', 'rgba(153,68,255,0.12)', 1);
      }

      if (typeof playGameSound === 'function') playGameSound('teleport');
    },

    onTick: function (player, params, dt) {
      if (!player._teleportPreviewing) return;

      var inp = player.input || {};

      // ── Right-click cancel detection (rising edge of secondaryDown) ──
      if (!player._teleportActivatedFrame) {
        var secondaryRising = !!inp.secondaryDown && !player._teleportPrevSecondary;
        if (secondaryRising) {
          player._teleportCancelled = true;
          inp.secondaryDown = false;
          player._consumedSecondary = true;
          player._suppressSecondaryUntilRelease = true;
          var am = player.abilityManager;
          if (am && am._activeEffects['teleport']) {
            am._activeEffects['teleport'].remaining = 0;
          }
          player._teleportPrevSecondary = false;
          return;
        }
      }

      // Check for confirmation: NEW Q press or NEW left-click (rising edge only)
      // This prevents instant confirmation when the player is holding fire.
      if (!player._teleportActivatedFrame) {
        var fireRising = !!inp.fireDown && !player._teleportPrevFire;
        var abilityRising = !!inp.ability1 && !player._teleportPrevAbility1;
        if (abilityRising || fireRising) {
          inp.fireDown = false;
          player._consumedFire = true;
          player._suppressFireUntilRelease = true;
          var am2 = player.abilityManager;
          if (am2 && am2._activeEffects['teleport']) {
            am2._activeEffects['teleport'].remaining = 0;
          }
          player._teleportPrevFire = false;
          player._teleportPrevAbility1 = !!inp.ability1;
          player._teleportPrevSecondary = !!inp.secondaryDown;
          return;
        }
      }
      // Clear activation frame flag after first tick
      delete player._teleportActivatedFrame;
      player._teleportPrevFire = !!inp.fireDown;
      player._teleportPrevAbility1 = !!inp.ability1;
      player._teleportPrevSecondary = !!inp.secondaryDown;

      // Recalculate destination each frame based on current look direction
      var dest = _calcTeleportDest(player, params);
      player._teleportDest = dest;

      // Update ghost position. dest is null when the aim line offers no legal landing
      // point; hide the ghost so the preview never promises a spot we will refuse.
      if (player._teleportGhost) {
        player._teleportGhost.visible = !!dest;
        if (dest) {
          player._teleportGhost.position.set(dest.x, dest.groundY, dest.z);
          // Pulse ghost opacity (fixed range to avoid feedback drift)
          var t = performance.now() * 0.006;
          var pulse = 0.35 + 0.2 * Math.sin(t);
          player._teleportGhost.traverse(function (c) {
            if (c.material && c.material.opacity !== undefined) {
              c.material.opacity = pulse;
            }
          });
        }
      }

      // Pulse screen overlay
      if (player.cameraAttached) {
        var el = document.getElementById('teleportOverlay');
        if (el) {
          var a = 0.08 + 0.06 * Math.sin(performance.now() * 0.004);
          el.style.backgroundColor = 'rgba(153,68,255,' + a.toFixed(3) + ')';
        }
      }
    },

    onEnd: function (player, params, interrupted) {
      var am = player.abilityManager;
      var manaCost = params.manaCost || 30;

      // A forced teardown (death, round reset, hero swap) is a CANCEL, not a confirm.
      // Without this, dying while the ghost preview is up teleports the *respawned* player
      // to the stale destination — onEnd runs at respawn, after resetForRound() revives them.
      if (player._teleportCancelled || interrupted) {
        // ── Cancelled: no teleport, no mana cost, clear cooldown ──
        if (am) delete am._cooldowns['teleport'];
      } else {
        // ── Confirmed ──
        // The destination must be legal AT THE MOMENT WE WRITE IT. The clamp inside
        // _calcTeleportDest keeps the GHOST honest; THIS is the guard that keeps the
        // WRITE honest, and it is the one that actually matters — it sits immediately
        // before the position assignment, so nothing that can populate _teleportDest can
        // put a player inside geometry: not a stale preview from a frame where the world
        // had since moved, not a future caller, not a network path. Validate at the write,
        // not merely at the source that happens to feed it today.
        var dest = player._teleportDest;
        if (dest && !window.isPointClear(dest.x, dest.z, dest.groundY, _getActiveArena())) {
          dest = null;
        }

        // Mana is charged only AFTER the destination is known-good. The old order consumed
        // it first and only then looked at dest, so a confirm with no usable destination
        // billed the player 30 mana AND the cooldown for a teleport that never happened.
        // A null destination is now a normal, reachable outcome (aim at a wall you cannot
        // fit against), so that mis-ordering would fire in real play.
        var canAfford = true;
        if (!dest) {
          canAfford = false;
          if (am) delete am._cooldowns['teleport'];   // refused: charge nothing
        } else if (am && am.hasMana && am.hasMana()) {
          if (!am.consumeMana(manaCost)) {
            // Insufficient mana at confirmation — treat as cancel
            canAfford = false;
            if (am) delete am._cooldowns['teleport'];
          }
        }

        if (dest && canAfford) {
          var eyeH = window.EYE_HEIGHT || 1.6;

          // Burst at origin
          _spawnBurstParticle(player.position.clone(), 0x9944ff, 0.4, 300);

          player.position.x = dest.x;
          player.position.z = dest.z;
          player.feetY = dest.groundY;
          player.position.y = dest.groundY + eyeH;
          player.grounded = true;
          player.verticalVelocity = 0;

          // Sync camera for local player
          if (player.cameraAttached && window.camera) {
            window.camera.position.set(player.position.x, player.position.y, player.position.z);
          }
          if (typeof player._syncMeshPosition === 'function') player._syncMeshPosition();

          // Burst at destination
          _spawnBurstParticle(player.position.clone(), 0x9944ff, 0.5, 400);
        }
      }

      // Clean up ghost + overlay + flags (always runs)
      _removeTeleportGhost(player);
      _hideScreenOverlay('teleportOverlay');
      delete player._teleportDest;
      delete player._teleportPreviewing;
      delete player._teleportCancelled;
      delete player._teleportActivatedFrame;
      delete player._teleportPrevFire;
      delete player._teleportPrevAbility1;
      delete player._teleportPrevSecondary;
    }
  });

  // ─── Piercing Blast Effect ───────────────────────────────────────
  // Mage right-click: Hold to charge (drains mana), release to fire beam.
  // Cooldown starts AFTER firing, not on activation.

  function _pbFireBeam(player, params) {
    var damage = (player._pbManaSpent || 0) * (params.damagePerMana || 2);
    var beamRange = params.beamRange || 50;
    var dir = _getFullLookDir(player);
    var origin = player.position.clone();

    // Simple hitscan: check all enemy candidates. Pass the shooter's team so same-team players (and
    // allied deployables) are skipped in TDM — no friendly fire (task 107; mirrors the drone at 2920).
    var hitCandidates = window.getAllHitCandidates(player, player._team || 0);
    var bestHit = null;
    var bestDist = beamRange + 1;

    for (var i = 0; i < hitCandidates.length; i++) {
      var c = hitCandidates[i].entity;
      if (!c.alive) continue;

      // Sphere intersection test — use getHitTarget for accurate bounding if available
      var hitTarget = (typeof c.getHitTarget === 'function') ? c.getHitTarget() : null;
      var targetPos = hitTarget ? hitTarget.position : c.position;
      var hitRadius = hitTarget ? hitTarget.radius : (c.radius || 1.0);
      var toC = targetPos.clone().sub(origin);
      var dot = toC.dot(dir);
      if (dot < 0 || dot > beamRange) continue;
      var closest = origin.clone().add(dir.clone().multiplyScalar(dot));
      var dist = closest.distanceTo(targetPos);
      if (dist < hitRadius && dot < bestDist) {
        bestDist = dot;
        bestHit = c;
      }
    }

    // Deal damage to first hit (host-authoritative: only host applies damage)
    var ffaState = window.getFFAState ? window.getFFAState() : null;
    var isNonHostClient = ffaState && !ffaState.isHost;
    if (!isNonHostClient && bestHit && typeof bestHit.takeDamage === 'function' && damage > 0) {
      bestHit._lastDamagedByEntity = player; // for kill attribution in death sweep
      bestHit.takeDamage(damage);
      if (player._onDamageDealt) player._onDamageDealt(bestHit, damage);
    }

    // Visual: beam line from player to hit/max range
    if (typeof THREE !== 'undefined' && window.scene) {
      var endPt = bestHit ? bestHit.position.clone() : origin.clone().add(dir.clone().multiplyScalar(beamRange));
      var geom = new THREE.BufferGeometry();
      var positions = new Float32Array([
        origin.x, origin.y, origin.z,
        endPt.x, endPt.y, endPt.z
      ]);
      geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      var mat = new THREE.LineBasicMaterial({ color: 0x9944ff, linewidth: 2, transparent: true, opacity: 1.0 });
      var beamLine = new THREE.Line(geom, mat);
      beamLine.frustumCulled = false;
      window.scene.add(beamLine);

      // Fade beam over 300ms
      var start = performance.now();
      var _pbvfxKey = window.vfxStartRAF ? window.vfxStartRAF(function () {
        window.scene.remove(beamLine);
        geom.dispose();
        mat.dispose();
      }) : 0;
      function fadeBeam() {
        var elapsed = performance.now() - start;
        if (elapsed >= 300) {
          window.scene.remove(beamLine);
          geom.dispose();
          mat.dispose();
          if (_pbvfxKey && window.vfxEndRAF) window.vfxEndRAF(_pbvfxKey);
          return;
        }
        mat.opacity = 1.0 - (elapsed / 300);
        var _pbrid = requestAnimationFrame(fadeBeam);
        if (_pbvfxKey && window.vfxRAFStep) window.vfxRAFStep(_pbvfxKey, _pbrid);
      }
      var _pbrid0 = requestAnimationFrame(fadeBeam);
      if (_pbvfxKey && window.vfxRAFStep) window.vfxRAFStep(_pbvfxKey, _pbrid0);

      // Impact burst if hit a target
      if (bestHit) {
        _spawnBurstParticle(bestHit.position.clone(), 0xcc66ff, 0.5, 300);
      }
    }

    if (typeof playGameSound === 'function') playGameSound('beam');

    // Override cooldown to post-fire duration (actual cooldown starts NOW)
    var am = player.abilityManager;
    if (am) {
      var postCd = params.postFireCooldownMs || 1000;
      am._cooldowns['piercingBlast'] = { remaining: postCd, total: postCd };
    }

    // Clean up charging state
    player._pbCharging = false;
    delete player._pbManaSpent;
    delete player._pbStartTime;

    // Clean up charge visual
    if (player._pbChargeVisual && window.scene) {
      window.scene.remove(player._pbChargeVisual);
      if (player._pbChargeVisual.geometry) player._pbChargeVisual.geometry.dispose();
      if (player._pbChargeVisual.material) player._pbChargeVisual.material.dispose();
      delete player._pbChargeVisual;
    }

    // Clean up screen overlay
    if (player.cameraAttached) _hideScreenOverlay('pbChargeOverlay');
  }

  AbilityManager.registerEffect('piercingBlast', {
    onActivate: function (player, params) {
      // Block activation if mana system is active but mana is empty
      var am = player.abilityManager;
      if (am && am.hasMana && am.hasMana() && am.getMana() <= 0) {
        return false;
      }

      player._pbCharging = true;
      player._pbManaSpent = 0;
      player._pbStartTime = performance.now();

      // Create charge visual: purple sphere in front of player
      if (typeof THREE !== 'undefined' && window.scene) {
        var geom = new THREE.SphereGeometry(0.2, 10, 10);
        var mat = new THREE.MeshBasicMaterial({ color: 0xbb77ff, transparent: true, opacity: 0.7 });
        player._pbChargeVisual = new THREE.Mesh(geom, mat);
        player._pbChargeVisual.frustumCulled = false;
        var dir = _getFullLookDir(player);
        player._pbChargeVisual.position.copy(player.position).add(dir.clone().multiplyScalar(1.2));
        window.scene.add(player._pbChargeVisual);
      }

      // Purple screen edge tint while charging
      if (player.cameraAttached) {
        _showScreenOverlay('pbChargeOverlay', 'transparent', 1);
        var el = document.getElementById('pbChargeOverlay');
        if (el) {
          el.style.background = 'radial-gradient(ellipse at center, transparent 50%, rgba(153,68,255,0.2) 100%)';
        }
      }
    },

    onTick: function (player, params, dt) {
      if (!player._pbCharging) return;

      var dtSec = dt / 1000;
      var am = player.abilityManager;
      var drainRate = params.manaDrainRate || 20;
      var maxChargeMs = params.maxChargeMs || 3000;

      // Drain mana while charging (partial drain if mana < full tick amount)
      var drainAmount = drainRate * dtSec;
      if (am && am.hasMana && am.hasMana()) {
        var available = am.getMana();
        if (available > 0) {
          var actualDrain = Math.min(drainAmount, available);
          am.consumeMana(actualDrain);
          player._pbManaSpent = (player._pbManaSpent || 0) + actualDrain;
        }
        // When mana runs out, charging simply stops draining (player releases to fire)
      } else {
        // No mana system — use time-based charge
        player._pbManaSpent = (player._pbManaSpent || 0) + drainAmount;
      }

      // Update charge visual: grow sphere + pulse + follow aim
      var chargeElapsed = performance.now() - (player._pbStartTime || 0);
      var chargePct = Math.min(1, chargeElapsed / maxChargeMs);

      if (player._pbChargeVisual) {
        var scale = 0.4 + chargePct * 1.6;
        player._pbChargeVisual.scale.setScalar(scale);
        player._pbChargeVisual.material.opacity = 0.5 + chargePct * 0.4;
        player._pbChargeVisual.material.color.setHex(chargePct < 0.5 ? 0xbb77ff : 0xdd99ff);
        var dir = _getFullLookDir(player);
        player._pbChargeVisual.position.copy(player.position).add(dir.clone().multiplyScalar(1.2));
      }

      // Update screen overlay intensity with charge
      if (player.cameraAttached) {
        var el = document.getElementById('pbChargeOverlay');
        if (el) {
          var alpha = 0.15 + chargePct * 0.25;
          el.style.background = 'radial-gradient(ellipse at center, transparent 40%, rgba(153,68,255,' + alpha.toFixed(2) + ') 100%)';
        }
      }

      // Auto-fire conditions: max charge reached, or right-click released
      var shouldFire = false;
      if (chargeElapsed >= maxChargeMs) shouldFire = true;
      if (player.input && player.input.secondaryDown === false) shouldFire = true;

      if (shouldFire) {
        _pbFireBeam(player, params);
      }
    },

    onEnd: function (player, params, interrupted) {
      // Fire the beam only when the ability actually completed. On a forced teardown the
      // caster is dead / respawning / swapping hero — firing here made a CORPSE deal damage.
      if (player._pbCharging && !interrupted) {
        _pbFireBeam(player, params);
      }
      delete player._pbCharging;
      delete player._pbManaSpent;
      delete player._pbStartTime;
      if (player._pbChargeVisual && window.scene) {
        window.scene.remove(player._pbChargeVisual);
        if (player._pbChargeVisual.geometry) player._pbChargeVisual.geometry.dispose();
        if (player._pbChargeVisual.material) player._pbChargeVisual.material.dispose();
        delete player._pbChargeVisual;
      }
      if (player.cameraAttached) _hideScreenOverlay('pbChargeOverlay');
    }
  });

  // ─── Meditate Effect ─────────────────────────────────────────────
  // Mage E: 5s channel, freezes player, restores mana. Interrupted by damage.
  // Movement freeze is handled by the game mode (before physics).
  // This effect handles: damage interrupt, mana restore, visuals.

  function _cleanupMeditateVisuals(player) {
    if (player._meditateRing && window.scene) {
      window.scene.remove(player._meditateRing);
      if (player._meditateRing.geometry) player._meditateRing.geometry.dispose();
      if (player._meditateRing.material) player._meditateRing.material.dispose();
      delete player._meditateRing;
    }
    if (player._meditateColumn && window.scene) {
      window.scene.remove(player._meditateColumn);
      player._meditateColumn.traverse(function (c) {
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      });
      delete player._meditateColumn;
    }
    if (player.cameraAttached) _hideScreenOverlay('meditateOverlay');
  }

  AbilityManager.registerEffect('meditate', {
    onActivate: function (player, params) {
      player._meditating = true;
      player._meditateLastHP = player.health;

      var am = player.abilityManager;
      if (am && am.hasMana && am.hasMana()) {
        player._meditateStartMana = am.getMana();
      }

      // Visual: blue ring on ground
      if (typeof THREE !== 'undefined' && window.scene) {
        var ringGeom = new THREE.RingGeometry(1.0, 1.3, 32);
        var ringMat = new THREE.MeshBasicMaterial({ color: 0x4488ff, transparent: true, opacity: 0.5, side: THREE.DoubleSide });
        player._meditateRing = new THREE.Mesh(ringGeom, ringMat);
        player._meditateRing.rotation.x = -Math.PI / 2;
        player._meditateRing.position.set(player.position.x, (player.feetY || 0) + 0.05, player.position.z);
        player._meditateRing.frustumCulled = false;
        window.scene.add(player._meditateRing);

        // Visual: translucent blue light column
        var colGeom = new THREE.CylinderGeometry(0.6, 0.8, 4, 16, 1, true);
        var colMat = new THREE.MeshBasicMaterial({ color: 0x4488ff, transparent: true, opacity: 0.08, side: THREE.DoubleSide });
        player._meditateColumn = new THREE.Mesh(colGeom, colMat);
        player._meditateColumn.position.set(player.position.x, (player.feetY || 0) + 2, player.position.z);
        player._meditateColumn.frustumCulled = false;
        window.scene.add(player._meditateColumn);
      }

      // Screen overlay for local player
      if (player.cameraAttached) {
        _showScreenOverlay('meditateOverlay', 'rgba(40,100,255,0.08)', 1);
      }

      if (typeof playGameSound === 'function') playGameSound('meditate');
    },

    onTick: function (player, params, dt) {
      if (!player._meditating) return;

      // Interrupt on damage
      var interruptOnDamage = params.interruptOnDamage !== false;
      if (interruptOnDamage && player.health < player._meditateLastHP) {
        player._meditating = false;
        _cleanupMeditateVisuals(player);
        return;
      }
      player._meditateLastHP = player.health;

      // Restore mana gradually over the duration
      var am = player.abilityManager;
      if (am && am.hasMana && am.hasMana() && am.addMana) {
        var duration = params.duration || 5000;
        var restoreAmount = params.manaRestoreAmount || 50;
        var manaPerMs = restoreAmount / duration;
        am.addMana(manaPerMs * dt);
      }

      // Animate visuals
      var t = performance.now() * 0.003;

      // Pulse ring
      if (player._meditateRing) {
        player._meditateRing.material.opacity = 0.3 + 0.25 * Math.sin(t);
        player._meditateRing.rotation.z += dt * 0.0005;
      }

      // Pulse column
      if (player._meditateColumn) {
        player._meditateColumn.material.opacity = 0.05 + 0.06 * Math.sin(t * 1.3);
        var colScale = 1.0 + 0.05 * Math.sin(t * 0.7);
        player._meditateColumn.scale.set(colScale, 1, colScale);
      }

      // Pulse screen overlay
      if (player.cameraAttached) {
        var el = document.getElementById('meditateOverlay');
        if (el) {
          var a = 0.06 + 0.04 * Math.sin(t * 1.5);
          el.style.backgroundColor = 'rgba(40,100,255,' + a.toFixed(3) + ')';
        }
      }
    },

    onEnd: function (player) {
      player._meditating = false;
      _cleanupMeditateVisuals(player);

      var am = player.abilityManager;
      if (am && am.resetManaRegenDelay) am.resetManaRegenDelay();

      delete player._meditateLastHP;
      delete player._meditateStartMana;
    }
  });

  // ─── Fire Pool Effect ──────────────────────────────────────────
  // Mage F: Press F to show preview ghost of pool at target location.
  // Left-click or F again to confirm (consumes mana, places pool).
  // Right-click to cancel (no mana cost, no cooldown).
  // While active the pool damages enemies standing in it.

  // Calculate fire pool target position (reuses teleport's ground-finding patterns)
  function _calcFirePoolDest(player, params) {
    var castRange = params.castRange || 25;
    if (typeof THREE === 'undefined') {
      return { x: player.position.x, y: player.feetY || 0, z: player.position.z };
    }

    var dir = _getFullLookDir(player);
    var origin = player.position.clone();
    var solids = _getActiveSolids();

    if (solids.length > 0) {
      var raycaster = new THREE.Raycaster(origin, dir, 0, castRange);
      var hits = raycaster.intersectObjects(solids, true);
      if (hits.length > 0) {
        var hit = hits[0];
        var hitNormal = hit.face ? hit.face.normal.clone() : new THREE.Vector3(0, 1, 0);
        if (hit.object && hit.object.matrixWorld) {
          hitNormal.transformDirection(hit.object.matrixWorld).normalize();
        }
        if (hitNormal.y > 0.5) {
          return { x: hit.point.x, y: hit.point.y, z: hit.point.z };
        } else {
          return { x: hit.point.x, y: player.feetY || (window.GROUND_Y || 0), z: hit.point.z };
        }
      }
    }

    // Fallback: horizontal projection at feet height
    var horizDir = _getHorizontalLookDir(player);
    var dest = origin.clone().add(horizDir.multiplyScalar(castRange));
    return { x: dest.x, y: player.feetY || (window.GROUND_Y || 0), z: dest.z };
  }

  function _createFirePoolGhost(radius, height) {
    if (typeof THREE === 'undefined' || !window.scene) return null;
    var group = new THREE.Group();

    // Ground disc preview
    var discGeom = new THREE.CircleGeometry(radius, 32);
    var discMat = new THREE.MeshBasicMaterial({
      color: 0x2266ff, transparent: true, opacity: 0.3, side: THREE.DoubleSide
    });
    var disc = new THREE.Mesh(discGeom, discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.05;
    group.add(disc);

    // Ring outline
    var ringGeom = new THREE.RingGeometry(radius * 0.85, radius, 32);
    var ringMat = new THREE.MeshBasicMaterial({
      color: 0x44aaff, transparent: true, opacity: 0.4, side: THREE.DoubleSide
    });
    var ring = new THREE.Mesh(ringGeom, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.08;
    group.add(ring);

    // Height cylinder
    if (height > 0) {
      var cylGeom = new THREE.CylinderGeometry(radius, radius, height, 32, 1, true);
      var cylMat = new THREE.MeshBasicMaterial({
        color: 0x2266ff, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false
      });
      var cyl = new THREE.Mesh(cylGeom, cylMat);
      cyl.position.y = height / 2;
      group.add(cyl);
    }

    group.traverse(function (c) { c.frustumCulled = false; });
    window.scene.add(group);
    return group;
  }

  function _removeFirePoolGhost(player) {
    if (!player._firePoolGhost) return;
    if (window.scene) window.scene.remove(player._firePoolGhost);
    player._firePoolGhost.traverse(function (c) {
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    });
    delete player._firePoolGhost;
  }

  function _cleanupSingleFirePool(pool) {
    if (pool.disc && window.scene) {
      window.scene.remove(pool.disc);
      if (pool.disc.geometry) pool.disc.geometry.dispose();
      if (pool.disc.material) pool.disc.material.dispose();
    }
    if (pool.ring && window.scene) {
      window.scene.remove(pool.ring);
      if (pool.ring.geometry) pool.ring.geometry.dispose();
      if (pool.ring.material) pool.ring.material.dispose();
    }
    if (pool.cyl && window.scene) {
      window.scene.remove(pool.cyl);
      if (pool.cyl.geometry) pool.cyl.geometry.dispose();
      if (pool.cyl.material) pool.cyl.material.dispose();
    }
  }

  function _cleanupAllFirePools(player) {
    if (!player._activeFirePools) return;
    for (var i = 0; i < player._activeFirePools.length; i++) {
      _cleanupSingleFirePool(player._activeFirePools[i]);
    }
    player._activeFirePools = [];
  }

  /** Tick all active fire pools for a player (damage, animation, expiry). */
  function _tickActiveFirePools(player, dt) {
    if (!player._activeFirePools || player._activeFirePools.length === 0) return;

    // Clean up all pools if player is dead
    if (!player.alive) {
      _cleanupAllFirePools(player);
      return;
    }

    var ffaState = window.getFFAState ? window.getFFAState() : null;
    var isNonHostClient = ffaState && !ffaState.isHost;

    for (var i = player._activeFirePools.length - 1; i >= 0; i--) {
      var pool = player._activeFirePools[i];
      pool.remainingMs -= dt;

      if (pool.remainingMs <= 0) {
        _cleanupSingleFirePool(pool);
        player._activeFirePools.splice(i, 1);
        continue;
      }

      // Damage enemies in radius + height (host only). Pass the owner's team so a teammate standing in
      // the pool takes no DoT in TDM — no friendly fire (task 107; mirrors the drone at 2920).
      if (!isNonHostClient) {
        var hitCandidates = window.getAllHitCandidates(player, player._team || 0);
        for (var j = 0; j < hitCandidates.length; j++) {
          var candidate = hitCandidates[j].entity;
          if (!candidate.alive) continue;
          var dx = candidate.position.x - pool.pos.x;
          var dz = candidate.position.z - pool.pos.z;
          var horizDist = Math.sqrt(dx * dx + dz * dz);
          // Check horizontal radius and vertical height (use feetY for actual vertical pos)
          var cy = (typeof candidate.feetY === 'number') ? candidate.feetY : candidate.position.y;
          var poolBottom = pool.pos.y - 0.5;
          var poolTop = pool.pos.y + (pool.height || 3);
          if (horizDist < pool.radius && cy >= poolBottom && cy <= poolTop) {
            candidate._lastDamagedByEntity = player;
            var fireDmg = pool.dps * (dt / 1000);
            candidate.takeDamage(fireDmg);
            if (player._onDamageDealt) player._onDamageDealt(candidate, fireDmg);
          }
        }
      }

      // Animate visuals
      var t = performance.now() * 0.003;
      if (pool.disc) {
        pool.disc.material.opacity = 0.3 + 0.15 * Math.sin(t + i);
      }
      if (pool.ring) {
        pool.ring.material.opacity = 0.35 + 0.2 * Math.sin(t * 1.5 + i);
        pool.ring.rotation.z += dt * 0.0008;
      }
      if (pool.cyl) {
        pool.cyl.material.opacity = 0.07 + 0.04 * Math.sin(t * 1.2 + i);
      }
    }
  }

  AbilityManager.registerEffect('firePool', {

    onActivate: function (player, params) {
      var am = player.abilityManager;
      var manaCost = params.manaCost || 40;
      var radius = params.radius || 4;

      // Mana check — return false to abort if not enough mana
      // (mana is NOT consumed here; deferred to confirmation in onEnd)
      if (am && am.hasMana && am.hasMana()) {
        if (am.getMana() < manaCost) return false;
      }

      // Calculate initial destination
      var dest = _calcFirePoolDest(player, params);
      player._firePoolDest = dest;
      player._firePoolPreviewing = true;
      player._firePoolCancelled = false;
      // Track input state for rising-edge detection
      var inp = player.input || {};
      player._fpPrevFire = !!inp.fireDown;
      player._fpPrevAbility3 = !!inp.ability3;
      player._fpPrevSecondary = !!inp.secondaryDown;
      // Skip confirmation on the activation frame (F is still down)
      player._fpActivatedFrame = true;

      // Create ghost at destination
      var height = params.height || 3;
      player._firePoolGhost = _createFirePoolGhost(radius, height);
      if (player._firePoolGhost) {
        player._firePoolGhost.position.set(dest.x, dest.y, dest.z);
      }

      // Screen overlay
      if (player.cameraAttached) {
        _showScreenOverlay('firePoolOverlay', 'rgba(34,102,255,0.10)', 1);
      }

      if (typeof playGameSound === 'function') playGameSound('firePool');
    },

    onTick: function (player, params, dt) {
      // ── Phase A: Preview mode (confirm/cancel) ──
      if (player._firePoolPreviewing) {
        var inp = player.input || {};

        // Right-click cancel (rising edge)
        if (!player._fpActivatedFrame) {
          var secondaryRising = !!inp.secondaryDown && !player._fpPrevSecondary;
          if (secondaryRising) {
            player._firePoolCancelled = true;
            inp.secondaryDown = false;
            player._consumedSecondary = true;
            player._suppressSecondaryUntilRelease = true;
            var am = player.abilityManager;
            if (am && am._activeEffects['firePool']) {
              am._activeEffects['firePool'].remaining = 0;
            }
            player._fpPrevSecondary = false;
            return;
          }
        }

        // Confirm: NEW F press or NEW left-click (rising edge)
        if (!player._fpActivatedFrame) {
          var fireRising = !!inp.fireDown && !player._fpPrevFire;
          var abilityRising = !!inp.ability3 && !player._fpPrevAbility3;
          if (abilityRising || fireRising) {
            inp.fireDown = false;
            player._consumedFire = true;
            player._suppressFireUntilRelease = true;
            player._firePoolPreviewing = false;
            // Remove ghost
            _removeFirePoolGhost(player);
            _hideScreenOverlay('firePoolOverlay');

            // Consume mana NOW
            var am2 = player.abilityManager;
            var manaCost = params.manaCost || 40;
            if (am2 && am2.hasMana && am2.hasMana()) {
              if (!am2.consumeMana(manaCost)) {
                // Can't afford — treat as cancel
                player._firePoolCancelled = true;
                if (am2 && am2._activeEffects['firePool']) {
                  am2._activeEffects['firePool'].remaining = 0;
                }
                return;
              }
            }

            var dest = player._firePoolDest;
            var radius = params.radius || 4;
            var poolHeight = params.height || 3;
            var poolPos = new THREE.Vector3(dest.x, dest.y, dest.z);

            // Build pool entry for the active-pools array
            var poolEntry = {
              pos: poolPos,
              radius: radius,
              height: poolHeight,
              dps: params.damagePerSecond || 20,
              remainingMs: params.duration || 10000,
              disc: null,
              ring: null,
              cyl: null
            };

            // Create active pool visuals
            if (typeof THREE !== 'undefined' && window.scene) {
              var discGeom = new THREE.CircleGeometry(radius, 32);
              var discMat = new THREE.MeshBasicMaterial({
                color: 0x2266ff, transparent: true, opacity: 0.4, side: THREE.DoubleSide
              });
              poolEntry.disc = new THREE.Mesh(discGeom, discMat);
              poolEntry.disc.rotation.x = -Math.PI / 2;
              poolEntry.disc.position.set(dest.x, dest.y + 0.05, dest.z);
              poolEntry.disc.frustumCulled = false;
              window.scene.add(poolEntry.disc);

              var ringGeom = new THREE.RingGeometry(radius * 0.8, radius, 32);
              var ringMat = new THREE.MeshBasicMaterial({
                color: 0x44aaff, transparent: true, opacity: 0.5, side: THREE.DoubleSide
              });
              poolEntry.ring = new THREE.Mesh(ringGeom, ringMat);
              poolEntry.ring.rotation.x = -Math.PI / 2;
              poolEntry.ring.position.set(dest.x, dest.y + 0.08, dest.z);
              poolEntry.ring.frustumCulled = false;
              window.scene.add(poolEntry.ring);

              // Height cylinder
              if (poolHeight > 0) {
                var cylGeom = new THREE.CylinderGeometry(radius, radius, poolHeight, 32, 1, true);
                var cylMat = new THREE.MeshBasicMaterial({
                  color: 0x2266ff, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false
                });
                poolEntry.cyl = new THREE.Mesh(cylGeom, cylMat);
                poolEntry.cyl.position.set(dest.x, dest.y + poolHeight / 2, dest.z);
                poolEntry.cyl.frustumCulled = false;
                window.scene.add(poolEntry.cyl);
              }
            }

            if (!player._activeFirePools) player._activeFirePools = [];
            player._activeFirePools.push(poolEntry);

            _spawnBurstParticle(poolPos.clone().add(new THREE.Vector3(0, 0.2, 0)), 0x2266ff, 0.5, 350);

            // End the ability effect immediately so it can be recast
            if (am2 && am2._activeEffects['firePool']) {
              am2._activeEffects['firePool'].remaining = 0;
            }
            return;
          }
        }

        // Clear activation frame flag after first tick
        delete player._fpActivatedFrame;
        player._fpPrevFire = !!inp.fireDown;
        player._fpPrevAbility3 = !!inp.ability3;
        player._fpPrevSecondary = !!inp.secondaryDown;

        // Recalculate destination each frame
        var dest = _calcFirePoolDest(player, params);
        player._firePoolDest = dest;

        // Update ghost position
        if (player._firePoolGhost) {
          player._firePoolGhost.position.set(dest.x, dest.y, dest.z);
          var t = performance.now() * 0.006;
          var pulse = 0.25 + 0.15 * Math.sin(t);
          player._firePoolGhost.traverse(function (c) {
            if (c.material && c.material.opacity !== undefined) {
              c.material.opacity = pulse;
            }
          });
        }

        // Pulse screen overlay
        if (player.cameraAttached) {
          var el = document.getElementById('firePoolOverlay');
          if (el) {
            var a = 0.07 + 0.05 * Math.sin(performance.now() * 0.004);
            el.style.backgroundColor = 'rgba(34,102,255,' + a.toFixed(3) + ')';
          }
        }
        return;
      }
      // Phase B (active pool ticking) is handled by _tickActiveFirePools in AbilityManager.update()
    },

    onEnd: function (player, params, interrupted) {
      // An interrupted preview never became a pool, so refund it like an explicit cancel.
      if (player._firePoolCancelled || (interrupted && player._firePoolPreviewing)) {
        // Cancelled: no mana cost, clear cooldown
        var am = player.abilityManager;
        if (am) delete am._cooldowns['firePool'];
      }

      // Clean up ghost/preview only — active pools are managed by _tickActiveFirePools
      _removeFirePoolGhost(player);
      _hideScreenOverlay('firePoolOverlay');
      delete player._firePoolDest;
      delete player._firePoolPreviewing;
      delete player._firePoolCancelled;
      delete player._fpActivatedFrame;
      delete player._fpPrevFire;
      delete player._fpPrevAbility3;
      delete player._fpPrevSecondary;
    }
  });

  // ═══════════════════════════════════════════════════════════════════
  // ─── Drone Pilot — DeployableEntity + Ability Effects ─────────────
  // ═══════════════════════════════════════════════════════════════════

  // ── DeployableEntity ──────────────────────────────────────────────
  // Lightweight hittable entity for CC and drone. Implements the same
  // interface as Player for hit-testing: alive, position, getHitSegments(),
  // takeDamage(), getBodyCenter(), getHeadPosition(), _syncMeshPosition().

  function DeployableEntity(opts) {
    opts = opts || {};
    this.alive = true;
    this.position = opts.position ? opts.position.clone() : new THREE.Vector3();
    this.feetY = opts.feetY || 0;
    this.maxHealth = opts.maxHealth || 100;
    this.health = this.maxHealth;
    this._hitboxConfig = opts.hitbox || [];
    this._hitSegments = [];
    this._hitboxYaw = opts.yaw || 0;
    this._headSegment = null;
    this._bodyCenter = new THREE.Vector3();
    this._meshGroup = new THREE.Group();
    this._ownerPlayerId = opts.ownerId || null;
    this._entityType = opts.entityType || 'deployable';

    // Build hit segments from config (same format as Player)
    for (var i = 0; i < this._hitboxConfig.length; i++) {
      var cfg = this._hitboxConfig[i];
      var shape = cfg.shape || 'box';
      var seg;
      if (shape === 'sphere') {
        seg = { name: cfg.name, shape: 'sphere', center: new THREE.Vector3(), radius: cfg.radius || 0.25, damageMultiplier: cfg.damageMultiplier || 1.0 };
      } else if (shape === 'cylinder') {
        seg = { name: cfg.name, shape: 'cylinder', center: new THREE.Vector3(), radius: cfg.radius || 0.3, halfHeight: (cfg.height || 0.5) / 2, damageMultiplier: cfg.damageMultiplier || 1.0 };
      } else {
        seg = { name: cfg.name, shape: 'box', center: new THREE.Vector3(), halfW: (cfg.width || 0.5) / 2, halfH: (cfg.height || 0.5) / 2, halfD: (cfg.depth || 0.5) / 2, yaw: this._hitboxYaw, damageMultiplier: cfg.damageMultiplier || 1.0 };
      }
      if (cfg.isHead) { seg.isHead = true; this._headSegment = seg; }
      this._hitSegments.push(seg);
    }

    this._syncMeshPosition();

    if (typeof scene !== 'undefined' && scene) {
      scene.add(this._meshGroup);
    }
  }

  DeployableEntity.prototype.getHitSegments = function () { return this._hitSegments; };

  DeployableEntity.prototype.getBodyCenter = function () { return this._bodyCenter; };

  DeployableEntity.prototype.getHeadPosition = function () {
    return this._headSegment ? this._headSegment.center : this._bodyCenter;
  };

  DeployableEntity.prototype.takeDamage = function (amount) {
    if (!this.alive) return;
    this.health -= amount;
    if (this.health <= 0) {
      this.alive = false;
      this.health = 0;
    }
  };

  DeployableEntity.prototype._syncMeshPosition = function () {
    this._meshGroup.position.set(this.position.x, this.feetY, this.position.z);
    // Update hitbox segment positions
    var posX = this.position.x;
    var posZ = this.position.z;
    var feetY = this.feetY;
    var yaw = this._hitboxYaw;
    var cosY = Math.cos(yaw);
    var sinY = Math.sin(yaw);
    for (var i = 0; i < this._hitboxConfig.length; i++) {
      var cfg = this._hitboxConfig[i];
      var seg = this._hitSegments[i];
      var ox = cfg.offsetX || 0;
      var oz = cfg.offsetZ || 0;
      var rx = cosY * ox + sinY * oz;
      var rz = -sinY * ox + cosY * oz;
      seg.center.set(posX + rx, feetY + (cfg.offsetY || 0), posZ + rz);
      if (seg.shape === 'box') seg.yaw = yaw;
    }
    // Body center
    if (this._hitSegments.length > 0) {
      var bcx = 0, bcy = 0, bcz = 0;
      for (var j = 0; j < this._hitSegments.length; j++) {
        bcx += this._hitSegments[j].center.x;
        bcy += this._hitSegments[j].center.y;
        bcz += this._hitSegments[j].center.z;
      }
      var n = this._hitSegments.length;
      this._bodyCenter.set(bcx / n, bcy / n, bcz / n);
    }
  };

  DeployableEntity.prototype.destroy = function () {
    this.alive = false;
    this.health = 0;
    if (this._meshGroup && typeof scene !== 'undefined' && scene) {
      scene.remove(this._meshGroup);
    }
    if (this._meshGroup) {
      this._meshGroup.traverse(function (c) {
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      });
    }
  };

  // ── Drone Pilot helpers ───────────────────────────────────────────

  // ── Drone collision ───────────────────────────────────────────────
  // The drone uses NEITHER physics mover. Not movePlayerWithCollisions — that restores
  // `position.y = feetY + EYE_HEIGHT`, which would yank a flyer down to standing height
  // every frame. And not the generic moveWithCollisions either: that one is HORIZONTAL,
  // and a drone needs to collide with the tops and undersides of geometry it flies over
  // and under, which is a genuinely 3D question the horizontal mover does not answer.
  //
  // So the drone keeps its own 3D push-out. What it was MISSING was never the push-out —
  // it was the SWEEP. It took the technique (substep by half-radius, resolve every step)
  // and not the helper. See the call site.
  var DRONE_RADIUS = 0.5;
  var DRONE_HALF_H = 0.2;

  function _resolveDroneCollisions(droneEnt, drone, colliders) {
    // Floor clamp
    var floorY = (window.GROUND_Y || 0) + 0.5;
    if (droneEnt.position.y < floorY) {
      droneEnt.position.y = floorY;
      droneEnt.feetY = floorY - 0.2;
      if (drone.velocity.y < 0) drone.velocity.y = 0;
    }

    // Arena colliders (supports OBB and AABB)
    for (var dci = 0; dci < colliders.length; dci++) {
      var col = colliders[dci];
      if (!col) continue;

      if (col.isOBB) {
        // OBB: transform drone position into collider's local space
        var odx = droneEnt.position.x - col.centerX;
        var ody = droneEnt.position.y - col.centerY;
        var odz = droneEnt.position.z - col.centerZ;
        var olx = col.cos * odx + col.sin * odz;
        var olz = -col.sin * odx + col.cos * odz;
        var olapX = (col.halfW + DRONE_RADIUS) - Math.abs(olx);
        var olapY = (col.halfH + DRONE_HALF_H) - Math.abs(ody);
        var olapZ = (col.halfD + DRONE_RADIUS) - Math.abs(olz);
        if (olapX > 0 && olapY > 0 && olapZ > 0) {
          var plx = 0, ply = 0, plz = 0;
          if (olapX <= olapY && olapX <= olapZ) {
            plx = (olx > 0 ? olapX : -olapX);
          } else if (olapY <= olapX && olapY <= olapZ) {
            ply = (ody > 0 ? olapY : -olapY);
          } else {
            plz = (olz > 0 ? olapZ : -olapZ);
          }
          // Rotate push vector back to world space
          droneEnt.position.x += col.cos * plx - col.sin * plz;
          droneEnt.position.y += ply;
          droneEnt.position.z += col.sin * plx + col.cos * plz;
          // Zero velocity component along the push direction
          if (plx !== 0) {
            // Local X axis in world = (cos, 0, sin)
            var dot = drone.velocity.x * col.cos + drone.velocity.z * col.sin;
            drone.velocity.x -= dot * col.cos;
            drone.velocity.z -= dot * col.sin;
          }
          if (ply !== 0) drone.velocity.y = 0;
          if (plz !== 0) {
            // Local Z axis in world = (-sin, 0, cos)
            var dotZ = drone.velocity.x * (-col.sin) + drone.velocity.z * col.cos;
            drone.velocity.x -= dotZ * (-col.sin);
            drone.velocity.z -= dotZ * col.cos;
          }
        }
        continue;
      }

      // Derive center + half-extents from Box3 (.min/.max) or legacy format
      var cx, cy, cz, chw, chh, chd;
      if (col.min && col.max) {
        cx = (col.min.x + col.max.x) / 2;
        cy = (col.min.y + col.max.y) / 2;
        cz = (col.min.z + col.max.z) / 2;
        chw = (col.max.x - col.min.x) / 2;
        chh = (col.max.y - col.min.y) / 2;
        chd = (col.max.z - col.min.z) / 2;
      } else if (col.halfW) {
        cx = col.x || 0; cy = col.y || 0; cz = col.z || 0;
        chw = col.halfW; chh = col.halfH; chd = col.halfD;
      } else {
        continue;
      }
      // Simple AABB push-out
      var ddx = droneEnt.position.x - cx;
      var ddy = droneEnt.position.y - cy;
      var ddz = droneEnt.position.z - cz;
      var overlapX = (chw + DRONE_RADIUS) - Math.abs(ddx);
      var overlapY = (chh + DRONE_HALF_H) - Math.abs(ddy);
      var overlapZ = (chd + DRONE_RADIUS) - Math.abs(ddz);
      if (overlapX > 0 && overlapY > 0 && overlapZ > 0) {
        // Push out along smallest overlap axis
        if (overlapX <= overlapY && overlapX <= overlapZ) {
          droneEnt.position.x += (ddx > 0 ? overlapX : -overlapX);
          drone.velocity.x = 0;
        } else if (overlapY <= overlapX && overlapY <= overlapZ) {
          droneEnt.position.y += (ddy > 0 ? overlapY : -overlapY);
          drone.velocity.y = 0;
        } else {
          droneEnt.position.z += (ddz > 0 ? overlapZ : -overlapZ);
          drone.velocity.z = 0;
        }
      }
    }
  }

  // ── CC Mesh Builder ───────────────────────────────────────────────
  // Creates a box-shaped command center mesh with a door opening on one face.

  function _buildCCMesh(w, d, h, doorW, doorH, yaw, color) {
    var group = new THREE.Group();
    var mat = new THREE.MeshLambertMaterial({ color: color || 0x336644, transparent: false });
    var wallThick = 0.15;

    // Four walls as thin boxes. Door is cut into the front wall (facing yaw direction).
    // Back wall (full)
    var backGeom = new THREE.BoxGeometry(w, h, wallThick);
    var back = new THREE.Mesh(backGeom, mat);
    back.position.set(0, h / 2, -d / 2);
    group.add(back);

    // Left wall (full)
    var leftGeom = new THREE.BoxGeometry(wallThick, h, d);
    var left = new THREE.Mesh(leftGeom, mat);
    left.position.set(-w / 2, h / 2, 0);
    group.add(left);

    // Right wall (full)
    var rightGeom = new THREE.BoxGeometry(wallThick, h, d);
    var right = new THREE.Mesh(rightGeom, mat);
    right.position.set(w / 2, h / 2, 0);
    group.add(right);

    // Front wall — split around door opening
    // Left section of front wall
    var frontLeftW = (w - doorW) / 2;
    if (frontLeftW > 0.01) {
      var flGeom = new THREE.BoxGeometry(frontLeftW, h, wallThick);
      var fl = new THREE.Mesh(flGeom, mat);
      fl.position.set(-w / 2 + frontLeftW / 2, h / 2, d / 2);
      group.add(fl);
    }
    // Right section of front wall
    var frontRightW = (w - doorW) / 2;
    if (frontRightW > 0.01) {
      var frGeom = new THREE.BoxGeometry(frontRightW, h, wallThick);
      var fr = new THREE.Mesh(frGeom, mat);
      fr.position.set(w / 2 - frontRightW / 2, h / 2, d / 2);
      group.add(fr);
    }
    // Top section above door
    var aboveDoorH = h - doorH;
    if (aboveDoorH > 0.01) {
      var topGeom = new THREE.BoxGeometry(doorW, aboveDoorH, wallThick);
      var top = new THREE.Mesh(topGeom, mat);
      top.position.set(0, doorH + aboveDoorH / 2, d / 2);
      group.add(top);
    }

    // Roof
    var roofGeom = new THREE.BoxGeometry(w, wallThick, d);
    var roof = new THREE.Mesh(roofGeom, mat);
    roof.position.set(0, h, 0);
    group.add(roof);

    // Floor (thin, for visual)
    var floorGeom = new THREE.BoxGeometry(w, 0.05, d);
    var floorMat = new THREE.MeshLambertMaterial({ color: 0x224433 });
    var floor = new THREE.Mesh(floorGeom, floorMat);
    floor.position.set(0, 0.025, 0);
    group.add(floor);

    // Turret mount (small box on top)
    var turretBaseGeom = new THREE.BoxGeometry(0.8, 0.3, 0.8);
    var turretMat = new THREE.MeshLambertMaterial({ color: 0x556655 });
    var turretBase = new THREE.Mesh(turretBaseGeom, turretMat);
    turretBase.position.set(0, h + 0.15, 0);
    group.add(turretBase);

    // Turret head pivot (rotates with camera yaw/pitch)
    var turretPivot = new THREE.Group();
    turretPivot.position.set(0, h + 0.2, 0);
    var barrelGeom = new THREE.CylinderGeometry(0.08, 0.08, 1.2, 6);
    var barrel = new THREE.Mesh(barrelGeom, turretMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0, 0.6);
    turretPivot.add(barrel);
    group.add(turretPivot);
    group._turretPivot = turretPivot;

    // ── Ammo stockpile visuals on roof (back half, behind turret) ──
    var stockZ = -d * 0.3;
    var stockY = h + 0.02;
    var crateMat = new THREE.MeshLambertMaterial({ color: 0x888888 });
    var missileMat = new THREE.MeshLambertMaterial({ color: 0xcc4422 });
    var bulletCrates = [];
    var missilePods = [];
    // 10 bullet crates (2 rows of 5) — left side
    for (var bi = 0; bi < 10; bi++) {
      var row = Math.floor(bi / 5);
      var col = bi % 5;
      var crateGeom = new THREE.BoxGeometry(0.18, 0.1, 0.12);
      var crate = new THREE.Mesh(crateGeom, crateMat);
      crate.position.set(
        -1.1 + col * 0.28,
        stockY + 0.07,
        stockZ - 0.35 + row * 0.35
      );
      crate.visible = false;
      group.add(crate);
      bulletCrates.push(crate);
    }
    // 5 missiles — right side
    for (var mi = 0; mi < 5; mi++) {
      var mGroup = new THREE.Group();
      var bodyGeom = new THREE.CylinderGeometry(0.04, 0.04, 0.3, 6);
      var body = new THREE.Mesh(bodyGeom, missileMat);
      body.rotation.x = Math.PI / 2;
      mGroup.add(body);
      var noseGeom = new THREE.ConeGeometry(0.04, 0.1, 6);
      var nose = new THREE.Mesh(noseGeom, missileMat);
      nose.rotation.x = -Math.PI / 2;
      nose.position.set(0, 0, -0.2);
      mGroup.add(nose);
      mGroup.position.set(
        0.55 + mi * 0.25,
        stockY + 0.07,
        stockZ
      );
      mGroup.visible = false;
      group.add(mGroup);
      missilePods.push(mGroup);
    }
    group._padBulletCrates = bulletCrates;
    group._padMissilePods = missilePods;

    group.rotation.y = yaw;
    return group;
  }

  // Build a ghost preview mesh (translucent, for placement)
  function _buildCCGhost(w, d, h, doorW, doorH) {
    var group = new THREE.Group();
    // Simple translucent box showing CC outline
    var geom = new THREE.BoxGeometry(w, h, d);
    var edges = new THREE.EdgesGeometry(geom);
    var lineMat = new THREE.LineBasicMaterial({ color: 0x44ff66, transparent: true, opacity: 0.8 });
    var wireframe = new THREE.LineSegments(edges, lineMat);
    wireframe.position.set(0, h / 2, 0);
    group.add(wireframe);

    // Filled translucent volume
    var fillMat = new THREE.MeshBasicMaterial({ color: 0x44ff66, transparent: true, opacity: 0.15, side: THREE.DoubleSide });
    var fill = new THREE.Mesh(geom.clone(), fillMat);
    fill.position.set(0, h / 2, 0);
    group.add(fill);

    // Door marker (small plane on front face)
    var doorGeom = new THREE.PlaneGeometry(doorW, doorH);
    var doorMat = new THREE.MeshBasicMaterial({ color: 0xffff44, transparent: true, opacity: 0.3, side: THREE.DoubleSide });
    var doorMarker = new THREE.Mesh(doorGeom, doorMat);
    doorMarker.position.set(0, doorH / 2, d / 2 + 0.01);
    group.add(doorMarker);

    return group;
  }

  // ── CC Collider Builder ───────────────────────────────────────────
  // Creates box colliders for CC walls and roof (for movement blocking).
  // Returns {walls: [...], door: collider, all: [...]}

  function _buildCCColliders(ccPos, w, d, h, doorW, doorH, yaw) {
    var wallThick = 0.3;
    var cos = Math.cos(yaw);
    var sin = Math.sin(yaw);

    function rotateOffset(lx, lz) {
      return { x: ccPos.x + cos * lx + sin * lz, z: ccPos.z + -sin * lx + cos * lz };
    }

    // Helper: create oriented box collider for physics.js OBB path.
    // hw/hh/hd are local half-extents; yaw rotates the box in world space.
    function makeBox(lx, ly, lz, hw, hh, hd) {
      var rp = rotateOffset(lx, lz);
      var cx = rp.x, cy = ccPos.y + ly, cz = rp.z;
      var box = {
        isOBB: true,
        centerX: cx, centerY: cy, centerZ: cz,
        halfW: hw, halfH: hh, halfD: hd,
        yaw: yaw, cos: cos, sin: sin,
        _dpCollider: true
      };
      // AABB min/max for broad-phase and ground detection compatibility
      var absC = Math.abs(cos), absS = Math.abs(sin);
      var hwWorld = hw * absC + hd * absS;
      var hdWorld = hw * absS + hd * absC;
      box.min = new THREE.Vector3(cx - hwWorld, cy - hh, cz - hdWorld);
      box.max = new THREE.Vector3(cx + hwWorld, cy + hh, cz + hdWorld);
      return box;
    }

    var walls = [];
    // Back wall
    walls.push(makeBox(0, h / 2, -d / 2, w / 2, h / 2, wallThick / 2));
    // Left wall
    walls.push(makeBox(-w / 2, h / 2, 0, wallThick / 2, h / 2, d / 2));
    // Right wall
    walls.push(makeBox(w / 2, h / 2, 0, wallThick / 2, h / 2, d / 2));
    // Front wall left section
    var flw = (w - doorW) / 2;
    if (flw > 0.01) {
      walls.push(makeBox(-w / 2 + flw / 2, h / 2, d / 2, flw / 2, h / 2, wallThick / 2));
    }
    // Front wall right section
    if (flw > 0.01) {
      walls.push(makeBox(w / 2 - flw / 2, h / 2, d / 2, flw / 2, h / 2, wallThick / 2));
    }
    // Above door
    var aboveDoorH = h - doorH;
    if (aboveDoorH > 0.01) {
      walls.push(makeBox(0, doorH + aboveDoorH / 2, d / 2, doorW / 2, aboveDoorH / 2, wallThick / 2));
    }
    // Roof
    walls.push(makeBox(0, h, 0, w / 2, wallThick / 2, d / 2));

    // Door collider (toggleable, closes the door opening)
    var door = makeBox(0, doorH / 2, d / 2, doorW / 2, doorH / 2, wallThick / 2);

    return { walls: walls, door: door, all: walls.concat([door]) };
  }

  // ── Drone mesh builder ────────────────────────────────────────────

  function _buildDroneMesh(color) {
    var group = new THREE.Group();
    var mat = new THREE.MeshLambertMaterial({ color: color || 0x44aa66, transparent: true, opacity: 1.0 });

    // Main body (flat box)
    var bodyGeom = new THREE.BoxGeometry(0.8, 0.2, 0.8);
    var body = new THREE.Mesh(bodyGeom, mat);
    group.add(body);

    // Four arms + rotors
    var armMat = new THREE.MeshLambertMaterial({ color: 0x555555, transparent: true, opacity: 1.0 });
    var rotorMat = new THREE.MeshBasicMaterial({ color: 0x88ccaa, transparent: true, opacity: 0.6 });
    var armOffsets = [
      { x: 0.5, z: 0.5 }, { x: -0.5, z: 0.5 },
      { x: 0.5, z: -0.5 }, { x: -0.5, z: -0.5 }
    ];
    for (var i = 0; i < armOffsets.length; i++) {
      var armGeom = new THREE.BoxGeometry(0.1, 0.05, 0.1);
      var arm = new THREE.Mesh(armGeom, armMat);
      arm.position.set(armOffsets[i].x, 0.05, armOffsets[i].z);
      group.add(arm);

      var rotorGeom = new THREE.CylinderGeometry(0.2, 0.2, 0.02, 8);
      var rotor = new THREE.Mesh(rotorGeom, rotorMat);
      rotor.position.set(armOffsets[i].x, 0.15, armOffsets[i].z);
      group.add(rotor);
    }

    // Camera/gun underneath
    var gunGeom = new THREE.CylinderGeometry(0.04, 0.04, 0.4, 6);
    var gunMat = new THREE.MeshLambertMaterial({ color: 0x333333, transparent: true, opacity: 1.0 });
    var gun = new THREE.Mesh(gunGeom, gunMat);
    gun.rotation.x = Math.PI / 2;
    gun.position.set(0, -0.15, 0.3);
    group.add(gun);

    return group;
  }

  // ── Missile drone visual (small orbiting meshes) ──────────────────

  function _buildMissileDrones(count, color) {
    var meshes = [];
    for (var i = 0; i < count; i++) {
      var geom = new THREE.ConeGeometry(0.06, 0.2, 4);
      var mat = new THREE.MeshLambertMaterial({ color: color || 0xff6644 });
      var mesh = new THREE.Mesh(geom, mat);
      mesh.rotation.x = Math.PI / 2;
      meshes.push(mesh);
      if (typeof scene !== 'undefined' && scene) scene.add(mesh);
    }
    return meshes;
  }

  function _updateMissileDronePositions(meshes, parentPos, time) {
    for (var i = 0; i < meshes.length; i++) {
      var angle = (i / meshes.length) * Math.PI * 2 + time * 2;
      var radius = 0.7;
      meshes[i].position.set(
        parentPos.x + Math.cos(angle) * radius,
        parentPos.y - 0.1,
        parentPos.z + Math.sin(angle) * radius
      );
      meshes[i].rotation.y = angle + Math.PI / 2;
    }
  }

  function _cleanupMissileDrones(meshes) {
    if (!meshes) return;
    for (var i = 0; i < meshes.length; i++) {
      if (typeof scene !== 'undefined' && scene) scene.remove(meshes[i]);
      if (meshes[i].geometry) meshes[i].geometry.dispose();
      if (meshes[i].material) meshes[i].material.dispose();
    }
  }

  // ── Full cleanup of all drone pilot state ─────────────────────────

  function _dpFullCleanup(player) {
    // Remove CC
    if (player._dpCC) {
      var cc = player._dpCC;
      // Remove colliders from arena
      var arena = _getActiveArena();
      if (arena && arena.colliders) {
        // Remove tagged colliders
        for (var ci = arena.colliders.length - 1; ci >= 0; ci--) {
          if (arena.colliders[ci]._dpCollider) {
            arena.colliders.splice(ci, 1);
          }
        }
      }
      // Remove CC mesh
      if (cc.entity) cc.entity.destroy();
      if (cc.meshGroup && typeof scene !== 'undefined' && scene) {
        scene.remove(cc.meshGroup);
        cc.meshGroup.traverse(function (c) {
          if (c.geometry) c.geometry.dispose();
          if (c.material) c.material.dispose();
        });
      }
      // Remove CC solids
      if (cc.solids && arena && arena.solids) {
        for (var si = 0; si < cc.solids.length; si++) {
          var sidx = arena.solids.indexOf(cc.solids[si]);
          if (sidx !== -1) arena.solids.splice(sidx, 1);
        }
      }
    }

    // Remove drone
    if (player._dpDrone) {
      if (player._dpDrone.entity) player._dpDrone.entity.destroy();
      _cleanupMissileDrones(player._dpDrone.missileMeshes);
    }

    // Unregister hit candidate provider
    if (player._dpHitProvider) {
      window.unregisterHitCandidateProvider(player._dpHitProvider);
      delete player._dpHitProvider;
    }

    // Remove ghost
    if (player._dpGhost && typeof scene !== 'undefined' && scene) {
      scene.remove(player._dpGhost);
      player._dpGhost.traverse(function (c) {
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      });
    }

    // Remove build preview
    if (player._dpBuildPreview && typeof scene !== 'undefined' && scene) {
      scene.remove(player._dpBuildPreview);
      player._dpBuildPreview.traverse(function (c) {
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      });
    }

    // Remove HUD elements
    var hudIds = ['dpModeIndicator', 'dpCCHealthBar', 'dpDroneHealthBar', 'dpAmmoDisplay',
                  'dpPadStatus', 'dpBuildProgress', 'dpProximityPrompt', 'dpRebuildTimer',
                  'dpAttackOverlay'];
    for (var hi = 0; hi < hudIds.length; hi++) {
      var el = document.getElementById(hudIds[hi]);
      if (el && el.parentNode) el.parentNode.removeChild(el);
    }

    // Reset mode
    if (player._dpMode !== 'body' && player.cameraAttached) {
      player._meshGroup.visible = false; // camera-attached hides mesh
    }

    // Clear all _dp state
    delete player._dpCC;
    delete player._dpDrone;
    delete player._dpMode;
    delete player._dpBuilding;
    delete player._dpBuildTimer;
    delete player._dpBuildPreview;
    delete player._dpGhost;
    delete player._dpPreviewing;
    delete player._dpCCUnderAttack;
    delete player._dpPrevAbility1;
    delete player._dpPrevFire;
    delete player._dpPrevSecondary;
    delete player._dpActivatedFrame;
    delete player._dpBuildConfirmed;
    delete player._dpCancelled;
    delete player._dpPlaceDest;
    delete player._dpPlaceValid;
    delete player._dpPlaceYaw;
    delete player._dpLastBulletFireTime;
    delete player._dpLastMissileFireTime;
    delete player._consumedFire;
    delete player._suppressFireUntilRelease;
    delete player._consumedSecondary;
    delete player._suppressSecondaryUntilRelease;
  }

  // ── Force pilot back to body mode ─────────────────────────────────

  function _dpForceToBody(player) {
    if (!player._dpMode || player._dpMode === 'body') return;
    player._dpMode = 'body';
    // Show pilot mesh (camera-attached players hide it, but for non-local it should show)
    if (!player.cameraAttached) {
      player._meshGroup.visible = true;
    }
    // Open CC door if CC still exists
    if (player._dpCC && player._dpCC.doorOpen === false) {
      player._dpCC.doorOpen = true;
      _dpToggleDoorCollider(player, true);
    }
  }

  // ── Door collider toggle ──────────────────────────────────────────

  function _dpToggleDoorCollider(player, open) {
    if (!player._dpCC) return;
    var arena = _getActiveArena();
    if (!arena || !arena.colliders) return;
    var doorCol = player._dpCC.doorCollider;
    if (!doorCol) return;

    if (open) {
      // Remove door collider from arena
      var idx = arena.colliders.indexOf(doorCol);
      if (idx !== -1) arena.colliders.splice(idx, 1);
    } else {
      // Add door collider to arena
      if (arena.colliders.indexOf(doorCol) === -1) {
        arena.colliders.push(doorCol);
      }
    }
  }

  // ── Shot event queue for LAN sync ──────────────────────────────────
  window._dpPendingShots = [];

  // ── Drone Pilot: fire weapon from entity position ─────────────────
  // Used for turret and drone firing (bypasses normal handleShooting)

  function _dpFireBullet(player, origin, damage, cooldownMs, speed, range, lastFireKey) {
    var now = performance.now();
    var lastFire = player[lastFireKey] || 0;
    if (now - lastFire < cooldownMs) return false;
    player[lastFireKey] = now;

    var dir = _getFullLookDir(player);
    var solids = _getActiveSolids();
    // Filter out CC's own solids so turret/drone don't hit own structure
    var ccSolids = (player._dpCC && player._dpCC.solids) ? player._dpCC.solids : [];
    if (ccSolids.length > 0) {
      solids = solids.filter(function (s) { return ccSolids.indexOf(s) === -1; });
    }
    // Pass the owner's team so same-team entities are excluded (no drone/turret friendly fire in TDM).
    var hitCandidates = window.getAllHitCandidates ? window.getAllHitCandidates(player, player._team || 0) : [];
    var targets = [];
    var targetEntities = [];
    // Exclude own CC and drone entities from targets
    var ownCC = player._dpCC ? player._dpCC.entity : null;
    var ownDrone = player._dpDrone ? player._dpDrone.entity : null;
    for (var i = 0; i < hitCandidates.length; i++) {
      var c = hitCandidates[i];
      if (c.entity && c.entity.alive && c.entity !== player && c.entity !== ownCC && c.entity !== ownDrone) {
        targets.push({ segments: c.entity.getHitSegments(), entity: c.entity, id: c.id });   // candidates emit `id`, not `playerId` (task 107 D)
        targetEntities.push(c.entity);
      }
    }

    // Create a temporary weapon-like object for sharedFireWeapon
    var pseudoWeapon = {
      damage: damage,
      cooldownMs: cooldownMs,
      projectileSpeed: speed,
      projectileGravity: 0,
      maxRange: range,
      spreadRad: 0.01,
      sprintSpreadRad: 0.01,
      pellets: 1,
      modelType: 'rifle',
      ammo: 999,
      magSize: 999,
      lastShotTime: 0
    };

    if (typeof window.sharedFireWeapon === 'function') {
      window.sharedFireWeapon(pseudoWeapon, origin.clone(), dir, {
        spreadOverride: 0.01,
        solids: solids,
        targets: targets,
        projectileTargetEntities: targetEntities,
        tracerColor: 0x44ff88,
        onHit: function (target, point, dist, pelletIdx, damageMultiplier) {
          var mult = damageMultiplier || 1.0;
          var ent = target.entity || target;
          // Route the kill through modeFFA's existing death-sweep attribution (modeFFA.js Phase 1d):
          // tag the victim with the pilot entity as its last attacker so a drone/turret kill is
          // credited to the pilot and counts toward round-end (task 102). Without this tag the drone
          // applies damage but the kill is never recorded, so the round can never end.
          if (typeof ent.takeDamage === 'function') { ent._lastDamagedByEntity = player; ent.takeDamage(damage * mult); }
          if (player.cameraAttached) {
            if (typeof playGameSound === 'function') playGameSound('hit_marker', { headshot: mult > 1 });
          }
        }
      });
    }
    // Queue shot event for LAN clients
    window._dpPendingShots.push({
      o: [origin.x, origin.y, origin.z],
      d: [dir.x, dir.y, dir.z],
      s: speed,
      c: 0x44ff88
    });
    return true;
  }

  function _dpFireMissile(player, origin, damage, cooldownMs, speed, range, lastFireKey) {
    var now = performance.now();
    var lastFire = player[lastFireKey] || 0;
    if (now - lastFire < cooldownMs) return false;
    player[lastFireKey] = now;

    var dir = _getFullLookDir(player);
    var solids = _getActiveSolids();
    // Filter out CC's own solids so turret/drone don't hit own structure
    var ccSolids = (player._dpCC && player._dpCC.solids) ? player._dpCC.solids : [];
    if (ccSolids.length > 0) {
      solids = solids.filter(function (s) { return ccSolids.indexOf(s) === -1; });
    }
    // Pass the owner's team so same-team entities are excluded (no drone/turret friendly fire in TDM).
    var hitCandidates = window.getAllHitCandidates ? window.getAllHitCandidates(player, player._team || 0) : [];
    var targets = [];
    var targetEntities = [];
    // Exclude own CC and drone entities from targets
    var ownCC = player._dpCC ? player._dpCC.entity : null;
    var ownDrone = player._dpDrone ? player._dpDrone.entity : null;
    for (var i = 0; i < hitCandidates.length; i++) {
      var c = hitCandidates[i];
      if (c.entity && c.entity.alive && c.entity !== player && c.entity !== ownCC && c.entity !== ownDrone) {
        targets.push({ segments: c.entity.getHitSegments(), entity: c.entity, id: c.id });   // candidates emit `id`, not `playerId` (task 107 D)
        targetEntities.push(c.entity);
      }
    }

    var pseudoWeapon = {
      damage: damage,
      cooldownMs: cooldownMs,
      projectileSpeed: speed,
      projectileGravity: 3,
      maxRange: range,
      spreadRad: 0,
      sprintSpreadRad: 0,
      pellets: 1,
      modelType: 'rifle',
      ammo: 999,
      magSize: 999,
      lastShotTime: 0
    };

    if (typeof window.sharedFireWeapon === 'function') {
      window.sharedFireWeapon(pseudoWeapon, origin.clone(), dir, {
        spreadOverride: 0,
        solids: solids,
        targets: targets,
        projectileTargetEntities: targetEntities,
        tracerColor: 0xff6644,
        onHit: function (target, point, dist, pelletIdx, damageMultiplier) {
          var mult = damageMultiplier || 1.0;
          var ent = target.entity || target;
          // Route the kill through modeFFA's existing death-sweep attribution (modeFFA.js Phase 1d):
          // tag the victim with the pilot entity as its last attacker so a drone/turret kill is
          // credited to the pilot and counts toward round-end (task 102). Without this tag the drone
          // applies damage but the kill is never recorded, so the round can never end.
          if (typeof ent.takeDamage === 'function') { ent._lastDamagedByEntity = player; ent.takeDamage(damage * mult); }
          if (player.cameraAttached) {
            if (typeof playGameSound === 'function') playGameSound('hit_marker', { headshot: mult > 1 });
          }
        }
      });
    }
    // Queue shot event for LAN clients
    window._dpPendingShots.push({
      o: [origin.x, origin.y, origin.z],
      d: [dir.x, dir.y, dir.z],
      s: speed,
      g: 3,
      c: 0xff6644
    });
    return true;
  }

  // ════════════════════════════════════════════════════════════════════
  // ─── deployCommandCenter — Master Ability (Q key) ──────────────────
  // ════════════════════════════════════════════════════════════════════

  AbilityManager.registerEffect('deployCommandCenter', {

    onActivate: function (player, params) {
      // If CC already exists, don't allow re-deployment
      if (player._dpCC) return false;

      player._dpPreviewing = true;
      player._dpBuildConfirmed = false;
      player._dpCancelled = false;
      player._dpMode = player._dpMode || 'body';

      // Track input for rising-edge detection
      var inp = player.input || {};
      player._dpPrevFire = !!inp.fireDown;
      player._dpPrevAbility1 = !!inp.ability1;
      player._dpPrevSecondary = !!inp.secondaryDown;
      player._dpActivatedFrame = true;

      // Create ghost mesh
      var w = params.ccWidth || 4;
      var d = params.ccDepth || 4;
      var h = params.ccHeight || 3;
      var doorW = params.doorWidth || 1.2;
      var doorH = params.doorHeight || 2.2;
      player._dpGhost = _buildCCGhost(w, d, h, doorW, doorH);
      if (typeof scene !== 'undefined' && scene) {
        scene.add(player._dpGhost);
      }

      if (player.cameraAttached) {
        _showScreenOverlay('dpPlaceOverlay', 'rgba(68,255,102,0.08)', 1);
      }

      return true; // allow activation
    },

    onTick: function (player, params, dt) {
      // ── Phase A: Placement preview ──
      if (player._dpPreviewing) {
        var inp = player.input || {};
        var placementRange = params.placementRange || 5;
        var w = params.ccWidth || 4;
        var d = params.ccDepth || 4;
        var h = params.ccHeight || 3;

        // Raycast from camera/eye to ground for placement position
        var dest = null;
        var valid = false;
        if (typeof THREE !== 'undefined') {
          var dir = _getFullLookDir(player);
          var eyePos;
          if (window.camera && player.cameraAttached) {
            eyePos = window.camera.position.clone();
          } else {
            // Remote player: derive eye position from entity
            var eyeH = (player._meshConfig && player._meshConfig.eyeHeight) || 1.6;
            eyePos = player.position.clone();
            eyePos.y = player.feetY + eyeH;
          }
          var solids = _getActiveSolids();
          var raycaster = new THREE.Raycaster(
            eyePos, dir, 0, placementRange + 5
          );
          var hits = raycaster.intersectObjects(solids, true);
          if (hits.length > 0) {
            var hit = hits[0];
            // Check if hit is on a roughly horizontal surface (top face)
            var normal = hit.face ? hit.face.normal.clone() : new THREE.Vector3(0, 1, 0);
            if (hit.object && hit.object.matrixWorld) {
              normal.transformDirection(hit.object.matrixWorld);
            }
            if (normal.y > 0.85) {
              dest = { x: hit.point.x, y: hit.point.y, z: hit.point.z };
            }
          }
          // Fallback: project to ground plane
          if (!dest) {
            if (dir.y < -0.01) {
              var groundY = window.GROUND_Y || 0;
              var t = (groundY - eyePos.y) / dir.y;
              if (t > 0 && t < placementRange + 5) {
                dest = { x: eyePos.x + dir.x * t, y: groundY, z: eyePos.z + dir.z * t };
              }
            }
          }
        }

        if (!dest) {
          // Fallback: place in front of player
          var hdir = _getHorizontalLookDir(player);
          var groundY = player.feetY || (window.GROUND_Y || 0);
          dest = {
            x: player.position.x + hdir.x * 3,
            y: groundY,
            z: player.position.z + hdir.z * 3
          };
        }

        // Range check — clamp to placementRange if too far
        var dx = dest.x - player.position.x;
        var dz = dest.z - player.position.z;
        var dist = Math.sqrt(dx * dx + dz * dz);
        if (dist <= placementRange) {
          valid = true;
        } else if (dist > 0.01) {
          // Clamp dest to max range along horizontal direction
          var scale = placementRange / dist;
          dest.x = player.position.x + dx * scale;
          dest.z = player.position.z + dz * scale;
          valid = true;
        }

        // Compute CC world-space AABB half-extents accounting for door-facing rotation
        var doorYaw = Math.atan2(player.position.x - dest.x, player.position.z - dest.z);
        var cosY = Math.cos(doorYaw), sinY = Math.sin(doorYaw);
        var absC = Math.abs(cosY), absS = Math.abs(sinY);
        var ccHalfW = (w / 2) * absC + (d / 2) * absS;
        var ccHalfD = (w / 2) * absS + (d / 2) * absC;

        // Overlap check against existing colliders
        if (valid) {
          var colliders = _getActiveColliders();
          for (var ci = 0; ci < colliders.length; ci++) {
            var col = colliders[ci];
            if (!col || col._dpCollider) continue;
            // Derive center and half-extents from Box3 or legacy format
            var cx, cy, cz, chw, chh, chd;
            if (col.min && col.max) {
              cx = (col.min.x + col.max.x) / 2;
              cy = (col.min.y + col.max.y) / 2;
              cz = (col.min.z + col.max.z) / 2;
              chw = (col.max.x - col.min.x) / 2;
              chh = (col.max.y - col.min.y) / 2;
              chd = (col.max.z - col.min.z) / 2;
            } else if (col.halfW) {
              cx = col.x || 0; cy = col.y || 0; cz = col.z || 0;
              chw = col.halfW; chh = col.halfH; chd = col.halfD;
            } else {
              continue;
            }
            // AABB overlap test using rotated CC extents
            if (Math.abs(dest.x - cx) < chw + ccHalfW &&
                Math.abs(dest.z - cz) < chd + ccHalfD &&
                Math.abs(dest.y + h / 2 - cy) < chh + h / 2) {
              valid = false;
              break;
            }
          }
        }

        // Update ghost
        if (player._dpGhost) {
          player._dpGhost.position.set(dest.x, dest.y, dest.z);
          player._dpGhost.rotation.y = doorYaw;

          // Color: green = valid, red = invalid
          var ghostColor = valid ? 0x44ff66 : 0xff4444;
          var t = performance.now() * 0.005;
          var pulse = 0.12 + 0.08 * Math.sin(t);
          player._dpGhost.traverse(function (c) {
            if (c.material) {
              if (c.material.color) c.material.color.setHex(ghostColor);
              if (c.material.opacity !== undefined && c.material.transparent) {
                c.material.opacity = (c.material.opacity > 0.5) ? 0.6 + 0.2 * Math.sin(t) : pulse;
              }
            }
          });
        }

        player._dpPlaceDest = dest;
        player._dpPlaceValid = valid;
        player._dpPlaceYaw = doorYaw;

        // ── Right-click cancel ──
        if (!player._dpActivatedFrame) {
          var secRising = !!inp.secondaryDown && !player._dpPrevSecondary;
          if (secRising) {
            player._dpCancelled = true;
            inp.secondaryDown = false;
            player._consumedSecondary = true;
            player._suppressSecondaryUntilRelease = true;
            var am = player.abilityManager;
            if (am && am._activeEffects['deployCommandCenter']) {
              am._activeEffects['deployCommandCenter'].remaining = 0;
            }
            return;
          }
        }

        // ── Confirm placement (Q or click, rising edge, must be valid) ──
        if (!player._dpActivatedFrame && valid) {
          var fireRising = !!inp.fireDown && !player._dpPrevFire;
          var abilityRising = !!inp.ability1 && !player._dpPrevAbility1;
          if (fireRising || abilityRising) {
            inp.fireDown = false;
            player._consumedFire = true;
            player._suppressFireUntilRelease = true;
            player._dpPreviewing = false;
            player._dpBuildConfirmed = true;
            player._dpBuildTimer = 0;

            // Remove ghost
            if (player._dpGhost && typeof scene !== 'undefined' && scene) {
              scene.remove(player._dpGhost);
              player._dpGhost.traverse(function (c) {
                if (c.geometry) c.geometry.dispose();
                if (c.material) c.material.dispose();
              });
              player._dpGhost = null;
            }
            _hideScreenOverlay('dpPlaceOverlay');

            // Show transparent blue "building" mesh at the placement site
            var bpCcW = params.ccWidth || 4, bpCcD = params.ccDepth || 4;
            var bpCcH = params.ccHeight || 3, bpDoorW = params.doorWidth || 1.2, bpDoorH = params.doorHeight || 2.2;
            var buildPreview = _buildCCMesh(bpCcW, bpCcD, bpCcH, bpDoorW, bpDoorH, player._dpPlaceYaw, 0x4488ff);
            buildPreview.position.set(player._dpPlaceDest.x, player._dpPlaceDest.y, player._dpPlaceDest.z);
            buildPreview.traverse(function (c) {
              if (c.isMesh && c.material) {
                c.material.transparent = true;
                c.material.opacity = 0.3;
                c.material.color.setHex(0x4488ff);
                c.material.depthWrite = false;
              }
            });
            if (typeof scene !== 'undefined' && scene) scene.add(buildPreview);
            player._dpBuildPreview = buildPreview;

            // Freeze player during build
            player._dpBuilding = true;

            // Show build progress HUD
            if (player.cameraAttached) {
              var progEl = document.getElementById('dpBuildProgress');
              if (!progEl) {
                progEl = document.createElement('div');
                progEl.id = 'dpBuildProgress';
                progEl.style.cssText = 'position:fixed;bottom:180px;left:50%;transform:translateX(-50%);width:200px;height:12px;background:rgba(0,0,0,0.6);border:1px solid #44ff66;border-radius:6px;overflow:hidden;z-index:60;';
                var fill = document.createElement('div');
                fill.id = 'dpBuildProgressFill';
                fill.style.cssText = 'width:0%;height:100%;background:#44ff66;transition:width 0.1s;';
                progEl.appendChild(fill);
                document.body.appendChild(progEl);
              }
              progEl.style.display = '';
            }

            player._dpPrevFire = false;
            player._dpPrevAbility1 = !!inp.ability1;
            return;
          }
        }

        delete player._dpActivatedFrame;
        player._dpPrevFire = !!inp.fireDown;
        player._dpPrevAbility1 = !!inp.ability1;
        player._dpPrevSecondary = !!inp.secondaryDown;
        return;
      }

      // ── Phase B: Building ──
      if (player._dpBuilding && player._dpBuildConfirmed && !player._dpCC) {
        var buildTimeMs = params.buildTimeMs || 12000;
        player._dpBuildTimer = (player._dpBuildTimer || 0) + dt;

        // Update build progress HUD
        var pct = Math.min(1, player._dpBuildTimer / buildTimeMs);
        if (player.cameraAttached) {
          var fillEl = document.getElementById('dpBuildProgressFill');
          if (fillEl) fillEl.style.width = (pct * 100) + '%';
        }

        if (player._dpBuildTimer >= buildTimeMs) {
          // ── Build complete: spawn CC ──
          player._dpBuilding = false;
          var dest = player._dpPlaceDest;
          var yaw = player._dpPlaceYaw;
          var ccW = params.ccWidth || 4;
          var ccD = params.ccDepth || 4;
          var ccH = params.ccHeight || 3;
          var doorW = params.doorWidth || 1.2;
          var doorH = params.doorHeight || 2.2;

          // Hide build progress
          var progEl = document.getElementById('dpBuildProgress');
          if (progEl) progEl.style.display = 'none';

          // Remove build preview mesh
          if (player._dpBuildPreview && typeof scene !== 'undefined' && scene) {
            scene.remove(player._dpBuildPreview);
            player._dpBuildPreview.traverse(function (c) {
              if (c.geometry) c.geometry.dispose();
              if (c.material) c.material.dispose();
            });
            player._dpBuildPreview = null;
          }

          // Build CC mesh
          var ccMesh = _buildCCMesh(ccW, ccD, ccH, doorW, doorH, yaw, 0x336644);
          ccMesh.position.set(dest.x, dest.y, dest.z);
          if (typeof scene !== 'undefined' && scene) scene.add(ccMesh);

          // Build CC colliders and add to arena
          var ccColliders = _buildCCColliders(
            { x: dest.x, y: dest.y, z: dest.z }, ccW, ccD, ccH, doorW, doorH, yaw
          );
          var arena = _getActiveArena();
          if (arena && arena.colliders) {
            for (var wi = 0; wi < ccColliders.walls.length; wi++) {
              arena.colliders.push(ccColliders.walls[wi]);
            }
            // Door starts open — don't add door collider yet
          }

          // Build CC solids (for raycasting/blocking LOS) — reuse wall meshes
          var ccSolids = [];
          ccMesh.traverse(function (c) {
            if (c.isMesh) ccSolids.push(c);
          });
          if (arena && arena.solids) {
            for (var ssi = 0; ssi < ccSolids.length; ssi++) {
              arena.solids.push(ccSolids[ssi]);
            }
          }

          // Create CC entity for HP/hit detection
          var ccEntity = new DeployableEntity({
            position: new THREE.Vector3(dest.x, dest.y + ccH / 2, dest.z),
            feetY: dest.y,
            maxHealth: params.ccMaxHealth || 500,
            yaw: yaw,
            ownerId: player._dpOwnerId || null,
            entityType: 'commandCenter',
            hitbox: [{
              name: 'cc_body',
              shape: 'box',
              offsetX: 0,
              offsetY: 0,
              offsetZ: 0,
              width: ccW,
              height: ccH,
              depth: ccD,
              damageMultiplier: 1.0
            }]
          });
          // Hide the entity's own mesh (we use ccMesh instead)
          ccEntity._meshGroup.visible = false;

          // Calculate turret position and launchpad position
          var cosY = Math.cos(yaw);
          var sinY = Math.sin(yaw);
          var turretPos = new THREE.Vector3(
            dest.x, dest.y + ccH + 0.5, dest.z
          );
          // Roof center position for drone spawn
          var roofY = dest.y + ccH + 0.04;
          // Door center (for proximity detection)
          var doorCenter = new THREE.Vector3(
            dest.x + sinY * (ccD / 2),
            dest.y + doorH / 2,
            dest.z + cosY * (ccD / 2)
          );

          // Store CC state
          player._dpCC = {
            entity: ccEntity,
            colliderData: ccColliders,
            doorCollider: ccColliders.door,
            doorOpen: true,
            meshGroup: ccMesh,
            solids: ccSolids,
            position: new THREE.Vector3(dest.x, dest.y, dest.z),
            yaw: yaw,
            turretPos: turretPos,
            roofY: roofY,
            ccWidth: ccW,
            ccDepth: ccD,
            ccHeight: ccH,
            doorCenter: doorCenter,
            // Ammo pools
            padBullets: 0,
            padMissiles: 0,
            turretBullets: params.turretMaxBullets || 100,
            turretMissiles: params.turretMaxMissiles || 3,
            _missileRegenTimer: params.padMissileRegenIntervalMs || 5000
          };

          // Register hit candidate provider for CC.
          // Contract (see config.js / docs/heroes-and-combat.md): a provider is
          // (excludeEntity, team) => [{ entity, id, team }]. `id` — NOT `playerId` — is what
          // every consumer reads. Deployables are not in the mode's player table, so their id
          // resolves to no player entry and consumers route them down the non-player damage path.
          player._dpHitProvider = function (excludeEntity, team) {
            var results = [];
            var ownerTeam = player._team || 0;
            // The owner can never target their OWN deployables (the shooter is passed as excludeEntity;
            // for the pilot's rifle AND while piloting the drone/turret it is the pilot entity). This is
            // what stops "even I can kill it" in every mode, including FFA where teams are 0 (task 102).
            if (excludeEntity === player) return results;
            // TDM guard: never offer a teammate's deployable as a target. Now live — task 102 stamps the
            // owner's team onto player._team (modeFFA per-entry loop), so ownerTeam is real, not 0.
            if (team && ownerTeam && team === ownerTeam) return results;
            var ownerId = player._dpOwnerId || 'local';
            if (player._dpCC && player._dpCC.entity && player._dpCC.entity.alive && player._dpCC.entity !== excludeEntity) {
              results.push({ entity: player._dpCC.entity, id: 'cc_' + ownerId, team: ownerTeam });
            }
            if (player._dpDrone && player._dpDrone.entity && player._dpDrone.entity.alive && player._dpDrone.entity !== excludeEntity) {
              results.push({ entity: player._dpDrone.entity, id: 'drone_' + ownerId, team: ownerTeam });
            }
            return results;
          };
          window.registerHitCandidateProvider(player._dpHitProvider);

          // Create drone on CC roof
          var droneSpawn = new THREE.Vector3(dest.x, roofY + 0.5, dest.z);
          var droneEntity = new DeployableEntity({
            position: droneSpawn.clone(),
            feetY: roofY,
            maxHealth: params.droneMaxHealth || 120,
            yaw: yaw,
            ownerId: player._dpOwnerId || null,
            entityType: 'drone',
            hitbox: [{
              name: 'drone_body',
              shape: 'box',
              offsetX: 0,
              offsetY: 0,
              offsetZ: 0,
              width: 1.0,
              height: 0.4,
              depth: 1.0,
              damageMultiplier: 1.0
            }]
          });
          // Replace entity mesh with drone mesh
          droneEntity._meshGroup.visible = false;
          var droneMesh = _buildDroneMesh(0x44aa66);
          droneEntity._droneMesh = droneMesh;
          droneMesh.position.copy(droneEntity.position);
          if (typeof scene !== 'undefined' && scene) scene.add(droneMesh);

          // Create missile drone visuals
          var missileMeshes = _buildMissileDrones(params.droneMaxMissiles || 5, 0xff6644);

          player._dpDrone = {
            entity: droneEntity,
            velocity: new THREE.Vector3(),
            bullets: params.droneMaxBullets || 200,
            missiles: params.droneMaxMissiles || 5,
            alive: true,
            rebuilding: false,
            rebuildTimer: 0,
            missileMeshes: missileMeshes
          };

          // Teleport pilot to just outside the CC door so they aren't trapped in walls
          var exitDist = 1.5;
          var exitX = dest.x + Math.sin(yaw) * (ccD / 2 + exitDist);
          var exitZ = dest.z + Math.cos(yaw) * (ccD / 2 + exitDist);
          var eyeH = (typeof window.EYE_HEIGHT !== 'undefined') ? window.EYE_HEIGHT : 1.6;
          player.position.set(exitX, dest.y + eyeH, exitZ);
          player.feetY = dest.y;
          player.grounded = true;
          player.verticalVelocity = 0;
          player._syncMeshPosition();
          if (player.cameraAttached && window.camera) {
            player.syncCameraFromPlayer();
          }

          // Play build complete sound
          if (typeof playGameSound === 'function') playGameSound('powerup');
        }
        return;
      }

      // ── Phase C: CC active — tick regen, damage, drone physics ──
      if (player._dpCC) {
        // Safety: ensure build freeze is cleared once CC exists
        if (player._dpBuilding) player._dpBuilding = false;

        var cc = player._dpCC;
        var dtSec = dt / 1000;

        // ── CC damage check ──
        // Destruction is keyed on !alive, matching the drone's check below and
        // DeployableEntity.takeDamage(), which sets alive=false AND health=0 in the same call.
        // (Testing health<=0 *inside* an `if (alive)` guard is unreachable: the two can never
        // both hold, so the CC had no death path at all.)
        if (cc.entity) {
          if (cc.entity.alive && cc.entity.health < cc.entity.maxHealth) {
            player._dpCCUnderAttack = performance.now();
          }
          if (!cc.entity.alive || cc.entity.health <= 0) {
            // CC destroyed
            _dpForceToBody(player);
            // Destroy drone too
            if (player._dpDrone && player._dpDrone.entity) {
              player._dpDrone.entity.destroy();
              if (player._dpDrone.entity._droneMesh && typeof scene !== 'undefined' && scene) {
                scene.remove(player._dpDrone.entity._droneMesh);
                // Dispose, matching the drone-death path below. This block was unreachable until
                // the destruction branch above was fixed, so the leak was latent; it is live now.
                player._dpDrone.entity._droneMesh.traverse(function (c) {
                  if (c.geometry) c.geometry.dispose();
                  if (c.material) c.material.dispose();
                });
              }
              _cleanupMissileDrones(player._dpDrone.missileMeshes);
              player._dpDrone = null;
            }
            // Clean up CC
            var arena = _getActiveArena();
            if (arena && arena.colliders) {
              for (var ri = arena.colliders.length - 1; ri >= 0; ri--) {
                if (arena.colliders[ri]._dpCollider) arena.colliders.splice(ri, 1);
              }
            }
            if (cc.solids && arena && arena.solids) {
              for (var rsi = 0; rsi < cc.solids.length; rsi++) {
                var sidx = arena.solids.indexOf(cc.solids[rsi]);
                if (sidx !== -1) arena.solids.splice(sidx, 1);
              }
            }
            if (cc.meshGroup && typeof scene !== 'undefined' && scene) {
              scene.remove(cc.meshGroup);
              cc.meshGroup.traverse(function (c) {
                if (c.geometry) c.geometry.dispose();
                if (c.material) c.material.dispose();
              });
            }
            cc.entity.destroy();
            if (player._dpHitProvider) {
              window.unregisterHitCandidateProvider(player._dpHitProvider);
              delete player._dpHitProvider;
            }
            player._dpCC = null;
            // Reset cooldown so CC can be rebuilt
            return;
          }
        }

        // ── Ammo regeneration ──
        // Economy (operator ruling, task 097): the SHARED POOL (cc.padBullets / cc.padMissiles) is the
        // main reserve both the turret and the drone draw from at fire time. It regenerates FIRST; once
        // it is full, the overflow tops up each deployable's PRIVATE buffer (turret and drone), which
        // are mutually exclusive — neither can draw the other's. That private buffer is what keeps a
        // drone that drains the shared pool from starving the turret (the reported bug).
        var padRegenRate = params.padBulletRegenRate || 15;
        var droneMaxBullets = params.droneMaxBullets || 200;
        var turretMaxBullets = params.turretMaxBullets || 100;
        var droneMaxMissiles = params.droneMaxMissiles || 5;
        var turretMaxMissiles = params.turretMaxMissiles || 3;
        var sharedPoolMaxBullets = params.sharedPoolMaxBullets || 200;
        var sharedPoolMaxMissiles = params.sharedPoolMaxMissiles || 5;
        var regenDrone = player._dpDrone && player._dpDrone.alive ? player._dpDrone : null;

        // Shared pool refills first; overflow above its max spills into BOTH private buffers (capped).
        cc.padBullets += padRegenRate * dtSec;
        if (cc.padBullets > sharedPoolMaxBullets) {
          var overflow = cc.padBullets - sharedPoolMaxBullets;
          cc.padBullets = sharedPoolMaxBullets;
          cc.turretBullets = Math.min(cc.turretBullets + overflow, turretMaxBullets);
          if (regenDrone) regenDrone.bullets = Math.min(regenDrone.bullets + overflow, droneMaxBullets);
        }

        // Missile regen (interval-based): shared pool first, then one into each private buffer.
        cc._missileRegenTimer -= dt;
        if (cc._missileRegenTimer <= 0) {
          cc._missileRegenTimer = params.padMissileRegenIntervalMs || 5000;
          if (cc.padMissiles < sharedPoolMaxMissiles) {
            cc.padMissiles++;
          } else {
            if (cc.turretMissiles < turretMaxMissiles) cc.turretMissiles++;
            if (regenDrone && regenDrone.missiles < droneMaxMissiles) regenDrone.missiles++;
          }
        }

        // ── Update pad ammo visuals ──
        if (cc.meshGroup) {
          var crates = cc.meshGroup._padBulletCrates;
          if (crates) {
            for (var bci = 0; bci < crates.length; bci++) {
              crates[bci].visible = cc.padBullets >= (bci + 1) * 20;
            }
          }
          var pods = cc.meshGroup._padMissilePods;
          if (pods) {
            for (var mpi = 0; mpi < pods.length; mpi++) {
              pods[mpi].visible = cc.padMissiles >= mpi + 1;
            }
          }
        }

        // ── Drone rebuild ──
        if (player._dpDrone && !player._dpDrone.alive && player._dpDrone.rebuilding) {
          player._dpDrone.rebuildTimer -= dt;
          if (player._dpDrone.rebuildTimer <= 0) {
            // Respawn drone on CC roof
            var newDroneEntity = new DeployableEntity({
              position: new THREE.Vector3(cc.position.x, cc.roofY + 0.5, cc.position.z),
              feetY: cc.roofY,
              maxHealth: params.droneMaxHealth || 120,
              yaw: cc.yaw,
              ownerId: player._dpOwnerId || null,
              entityType: 'drone',
              hitbox: [{
                name: 'drone_body', shape: 'box',
                offsetX: 0, offsetY: 0, offsetZ: 0,
                width: 1.0, height: 0.4, depth: 1.0,
                damageMultiplier: 1.0
              }]
            });
            newDroneEntity._meshGroup.visible = false;
            var newDroneMesh = _buildDroneMesh(0x44aa66);
            newDroneEntity._droneMesh = newDroneMesh;
            newDroneMesh.position.copy(newDroneEntity.position);
            if (typeof scene !== 'undefined' && scene) scene.add(newDroneMesh);

            var newMissileMeshes = _buildMissileDrones(params.droneMaxMissiles || 5, 0xff6644);

            player._dpDrone = {
              entity: newDroneEntity,
              velocity: new THREE.Vector3(),
              bullets: params.droneMaxBullets || 200,
              missiles: params.droneMaxMissiles || 5,
              alive: true,
              rebuilding: false,
              rebuildTimer: 0,
              missileMeshes: newMissileMeshes
            };
          }
        }

        // ── Drone check destruction ──
        if (player._dpDrone && player._dpDrone.alive && player._dpDrone.entity && !player._dpDrone.entity.alive) {
          // Drone just died
          player._dpDrone.alive = false;
          player._dpDrone.rebuilding = true;
          player._dpDrone.rebuildTimer = params.droneRebuildTimeMs || 8000;
          if (player._dpDrone.entity._droneMesh && typeof scene !== 'undefined' && scene) {
            scene.remove(player._dpDrone.entity._droneMesh);
            player._dpDrone.entity._droneMesh.traverse(function (c) {
              if (c.geometry) c.geometry.dispose();
              if (c.material) c.material.dispose();
            });
          }
          _cleanupMissileDrones(player._dpDrone.missileMeshes);
          player._dpDrone.missileMeshes = [];
          // If in drone mode, switch to turret
          if (player._dpMode === 'drone') {
            // Restore drone mesh opacity in case it was transparent for pilot
            player._dpMode = 'turret';
          }
        }

        // ── Drone flight physics (when in drone mode) ──
        if (player._dpMode === 'drone' && player._dpDrone && player._dpDrone.alive) {
          var drone = player._dpDrone;
          var droneEnt = drone.entity;
          var droneFlySpeed = params.droneFlySpeed || 18;
          var droneAccel = params.droneAccel || 40;

          if (player.input) {
            var inp = player.input;

            // Compute move direction from camera (local) or look dir (remote)
            var camDir = _getHorizontalLookDir(player);
            camDir.y = 0;
            if (camDir.lengthSq() > 0.001) camDir.normalize();
            else camDir.set(0, 0, -1);

            var camRight = new THREE.Vector3().crossVectors(camDir, new THREE.Vector3(0, 1, 0)).normalize();

            var moveDir = new THREE.Vector3();
            moveDir.addScaledVector(camDir, inp.moveZ || 0);
            moveDir.addScaledVector(camRight, inp.moveX || 0);
            if (moveDir.lengthSq() > 1) moveDir.normalize();

            // Vertical: jumpHeld = up (continuous while held), sprint = down
            var vertInput = (inp.jumpHeld ? 1 : 0) - (inp.sprint ? 1 : 0);

            // Apply acceleration
            drone.velocity.addScaledVector(moveDir, droneAccel * dtSec);
            drone.velocity.y += vertInput * droneAccel * dtSec;

            // Apply drag
            drone.velocity.multiplyScalar(Math.pow(0.05, dtSec));

            // Clamp speed
            if (drone.velocity.length() > droneFlySpeed) {
              drone.velocity.setLength(droneFlySpeed);
            }

            // Move position — SWEPT, not discrete. A single `position += velocity * dt`
            // lets the drone jump clean over a wall between frames, and the push-out pass
            // only ever sees the END point: it finds no overlap and agrees. That is the
            // same tunnel dash had, in 3D. Sweep in sub-steps no longer than half a drone
            // radius and resolve after each, so a wall can never be skipped over.
            //
            // The step is recomputed from drone.velocity every sub-step (not captured up
            // front) because _resolveDroneCollisions ZEROES the velocity component it
            // pushes against — re-reading it means the drone stops on contact instead of
            // grinding the rest of the frame's motion into the wall.
            var dColliders = _getActiveColliders();
            var dSpeed = drone.velocity.length();
            var dSubSteps = Math.min(32, Math.max(1, Math.ceil((dSpeed * dtSec) / (DRONE_RADIUS * 0.5))));
            var dSubDt = dtSec / dSubSteps;
            for (var dsi = 0; dsi < dSubSteps; dsi++) {
              droneEnt.position.addScaledVector(drone.velocity, dSubDt);
              droneEnt.feetY = droneEnt.position.y - 0.2;
              _resolveDroneCollisions(droneEnt, drone, dColliders);
            }

            // Update drone hitbox yaw from look direction
            var dLookDir = _getHorizontalLookDir(player);
            droneEnt._hitboxYaw = Math.atan2(dLookDir.x, dLookDir.z);

            droneEnt._syncMeshPosition();
            if (droneEnt._droneMesh) {
              droneEnt._droneMesh.position.copy(droneEnt.position);
              // Tilt drone slightly based on velocity
              var tiltX = -drone.velocity.z * 0.02;
              var tiltZ = drone.velocity.x * 0.02;
              // Yaw from camera for local player, from entity yaw for remote
              var droneYaw = (player.cameraAttached && window.camera) ? window.camera.rotation.y : (droneEnt._hitboxYaw || 0);
              droneEnt._droneMesh.rotation.set(
                Math.max(-0.3, Math.min(0.3, tiltX)),
                droneYaw,
                Math.max(-0.3, Math.min(0.3, tiltZ))
              );
            }

            // Sync camera to drone position each frame (inside the drone body)
            if (player.cameraAttached && window.camera) {
              window.camera.position.copy(droneEnt.position);
              // Make drone mesh mostly transparent for the pilot
              if (droneEnt._droneMesh && !droneEnt._droneMesh._pilotTransparent) {
                droneEnt._droneMesh._pilotTransparent = true;
                droneEnt._droneMesh.traverse(function (c) {
                  if (c.isMesh && c.material) { c.material.opacity = 0.15; c.material.depthWrite = false; }
                });
              }
            }

            // Update missile drone visuals
            if (drone.missileMeshes && drone.missileMeshes.length > 0) {
              _updateMissileDronePositions(drone.missileMeshes, droneEnt.position, performance.now() / 1000);
            }

            // ── Drone weapons ──
            // Left click = bullets. Shared pool first, then the drone's PRIVATE stock (task 097) — the
            // drone draws the same shared pool the turret does, and each keeps its own private buffer.
            if (inp.fireDown && ((cc && cc.padBullets >= 1) || drone.bullets > 0)) {
              var bulletOrigin = droneEnt.position.clone();
              bulletOrigin.y -= 0.15;
              if (_dpFireBullet(player, bulletOrigin,
                  params.droneBulletDamage || 12, params.droneBulletCooldownMs || 100,
                  params.droneBulletSpeed || 120, params.droneBulletRange || 150,
                  '_dpLastBulletFireTime')) {
                if (cc && cc.padBullets >= 1) cc.padBullets -= 1;
                else drone.bullets--;
              }
            }

            // Right click = missiles. Shared pool first, then the drone's private stock.
            if (inp.secondaryDown && ((cc && cc.padMissiles >= 1) || drone.missiles > 0)) {
              var missileOrigin = droneEnt.position.clone();
              if (_dpFireMissile(player, missileOrigin,
                  params.droneMissileDamage || 50, params.droneMissileCooldownMs || 800,
                  params.droneMissileSpeed || 60, params.droneMissileRange || 200,
                  '_dpLastMissileFireTime')) {
                if (cc && cc.padMissiles >= 1) cc.padMissiles -= 1;
                else drone.missiles--;
                // Remove one missile mesh
                if (drone.missileMeshes.length > drone.missiles) {
                  var removedMesh = drone.missileMeshes.pop();
                  if (typeof scene !== 'undefined' && scene) scene.remove(removedMesh);
                  if (removedMesh.geometry) removedMesh.geometry.dispose();
                  if (removedMesh.material) removedMesh.material.dispose();
                }
              }
            }

            // ── Roof-contact landing ──
            // The drone no longer siphons the shared pool into its private stock on roof contact
            // (task 097): it draws the shared pool DIRECTLY at fire time, so a roof-reload would just
            // let it hoard the pool and re-starve the turret. Only the roof fall-through guard remains.
            if (cc) {
              var droneBottom = droneEnt.position.y - 0.1; // half body height
              var roofTop = cc.roofY;
              // Check drone is over CC footprint (rotated AABB)
              var relX = droneEnt.position.x - cc.position.x;
              var relZ = droneEnt.position.z - cc.position.z;
              var cosR = Math.cos(-cc.yaw), sinR = Math.sin(-cc.yaw);
              var localX = relX * cosR - relZ * sinR;
              var localZ = relX * sinR + relZ * cosR;
              var overCC = Math.abs(localX) < cc.ccWidth / 2 && Math.abs(localZ) < cc.ccDepth / 2;
              if (overCC && droneBottom <= roofTop + 0.3) {
                // Prevent drone from falling through the roof
                if (droneBottom < roofTop) {
                  droneEnt.position.y = roofTop + 0.1;
                }
              }
            }
          }
        }

        // ── Turret weapons (when in turret mode) ──
        if (player._dpMode === 'turret' && player.input) {
          var inp = player.input;

          // Sync camera/barrel to turret position
          if (player.cameraAttached && window.camera) {
            window.camera.position.copy(cc.turretPos);
            if (cc.meshGroup && cc.meshGroup._turretPivot) {
              cc.meshGroup._turretPivot.rotation.y = window.camera.rotation.y - cc.meshGroup.rotation.y;
              cc.meshGroup._turretPivot.rotation.x = window.camera.rotation.x;
            }
          } else if (cc.meshGroup && cc.meshGroup._turretPivot) {
            // Remote player: derive turret barrel rotation from input.forward
            var lookDir = _getFullLookDir(player);
            var barrelYaw = Math.atan2(-lookDir.x, -lookDir.z);
            cc.meshGroup._turretPivot.rotation.y = barrelYaw - cc.meshGroup.rotation.y;
            cc.meshGroup._turretPivot.rotation.x = Math.asin(-lookDir.y);
          }

          // Left click = turret bullets. Draw from the SHARED POOL first, fall back to the turret's
          // PRIVATE stock when the pool is empty (task 097). The drone can drain the pool but never the
          // turret's private stock.
          if (inp.fireDown && (cc.padBullets >= 1 || cc.turretBullets > 0)) {
            var turretOrigin = cc.turretPos.clone();
            if (_dpFireBullet(player, turretOrigin,
                params.turretBulletDamage || 12, params.turretBulletCooldownMs || 100,
                params.turretBulletSpeed || 120, params.turretBulletRange || 150,
                '_dpLastBulletFireTime')) {
              if (cc.padBullets >= 1) cc.padBullets -= 1;
              else cc.turretBullets--;
            }
          }

          // Right click = turret missiles. Shared pool first, then the turret's private stock.
          if (inp.secondaryDown && (cc.padMissiles >= 1 || cc.turretMissiles > 0)) {
            var turretMissileOrigin = cc.turretPos.clone();
            if (_dpFireMissile(player, turretMissileOrigin,
                params.turretMissileDamage || 50, params.turretMissileCooldownMs || 1500,
                params.turretMissileSpeed || 60, params.turretMissileRange || 200,
                '_dpLastMissileFireTime')) {
              if (cc.padMissiles >= 1) cc.padMissiles -= 1;
              else cc.turretMissiles--;
            }
          }
        }

        // ── Update drone mesh for idle drone (turret/body mode) ──
        if (player._dpDrone && player._dpDrone.alive && player._dpMode !== 'drone') {
          var d = player._dpDrone;
          if (d.entity._droneMesh) {
            d.entity._droneMesh.position.copy(d.entity.position);
            // Restore full opacity when not piloting
            if (d.entity._droneMesh._pilotTransparent) {
              d.entity._droneMesh._pilotTransparent = false;
              d.entity._droneMesh.traverse(function (c) {
                if (c.isMesh && c.material) { c.material.opacity = 1.0; c.material.depthWrite = true; }
              });
            }
          }
          if (d.missileMeshes) _updateMissileDronePositions(d.missileMeshes, d.entity.position, performance.now() / 1000);
        }

        // ── Proximity prompt ("Press E to enter") ──
        if (player.cameraAttached && player._dpMode === 'body' && cc.doorOpen) {
          var dx = player.position.x - cc.doorCenter.x;
          var dz = player.position.z - cc.doorCenter.z;
          var distToDoor = Math.sqrt(dx * dx + dz * dz);
          var promptEl = document.getElementById('dpProximityPrompt');
          if (distToDoor < 2.5) {
            if (!promptEl) {
              promptEl = document.createElement('div');
              promptEl.id = 'dpProximityPrompt';
              promptEl.style.cssText = 'position:fixed;bottom:220px;left:50%;transform:translateX(-50%);color:#44ff66;font-size:14px;font-family:monospace;background:rgba(0,0,0,0.5);padding:4px 12px;border-radius:4px;z-index:60;pointer-events:none;';
              promptEl.textContent = 'Press E to enter Command Center';
              document.body.appendChild(promptEl);
            }
            promptEl.style.display = '';
          } else if (promptEl) {
            promptEl.style.display = 'none';
          }
        } else {
          var promptEl = document.getElementById('dpProximityPrompt');
          if (promptEl) promptEl.style.display = 'none';
        }

        // ── HUD updates ──
        if (player.cameraAttached) {
          _dpUpdateHUD(player, params);
        }
      }
    },

    onEnd: function (player, params, interrupted) {
      // An interrupted placement/build never produced a CC, so refund it like a cancel.
      if (player._dpCancelled || (interrupted && !player._dpCC)) {
        // Cancelled: clear cooldown
        var am = player.abilityManager;
        if (am) delete am._cooldowns['deployCommandCenter'];
      }

      // Clean up ghost/preview
      if (player._dpGhost && typeof scene !== 'undefined' && scene) {
        scene.remove(player._dpGhost);
        player._dpGhost.traverse(function (c) {
          if (c.geometry) c.geometry.dispose();
          if (c.material) c.material.dispose();
        });
      }
      // ...and the BUILD preview. The build freezes the player for its whole duration, so
      // dying mid-build is the expected outcome — and this mesh was never removed on that
      // path, so every interrupted build orphaned one in the scene forever.
      if (player._dpBuildPreview && typeof scene !== 'undefined' && scene) {
        scene.remove(player._dpBuildPreview);
        player._dpBuildPreview.traverse(function (c) {
          if (c.geometry) c.geometry.dispose();
          if (c.material) c.material.dispose();
        });
        delete player._dpBuildPreview;
      }
      player._dpBuilding = false;
      _hideScreenOverlay('dpPlaceOverlay');
      var progEl = document.getElementById('dpBuildProgress');
      if (progEl) progEl.style.display = 'none';

      delete player._dpPreviewing;
      delete player._dpBuildConfirmed;
      delete player._dpCancelled;
      delete player._dpActivatedFrame;
      delete player._dpPrevFire;
      delete player._dpPrevAbility1;
      delete player._dpPrevSecondary;
      delete player._dpGhost;
      delete player._dpPlaceDest;
      delete player._dpPlaceValid;
      delete player._dpPlaceYaw;
      delete player._dpBuildTimer;

      // If CC was never built (cancelled during build), clean up build state
      if (player._dpBuilding) {
        player._dpBuilding = false;
      }

      // Note: CC/drone cleanup happens via _dpFullCleanup on death/round end,
      // NOT here (the effect stays active for 10 minutes while CC is alive)
    }
  });

  // ════════════════════════════════════════════════════════════════════
  // ─── dpEnterExit — Enter/Exit CC (E key) ──────────────────────────
  // ════════════════════════════════════════════════════════════════════

  AbilityManager.registerEffect('dpEnterExit', {
    onActivate: function (player, params) {
      if (!player._dpCC) return false;
      var cc = player._dpCC;

      if (player._dpMode === 'body') {
        // Check proximity to door
        var dx = player.position.x - cc.doorCenter.x;
        var dz = player.position.z - cc.doorCenter.z;
        var dist = Math.sqrt(dx * dx + dz * dz);
        if (dist > 2.5) return false; // Too far

        // Enter CC → turret mode
        player._dpMode = 'turret';
        cc.doorOpen = false;
        _dpToggleDoorCollider(player, false);

        // Hide pilot mesh
        if (!player.cameraAttached) {
          player._meshGroup.visible = false;
        }

        // Move pilot inside CC (prevent them from being stuck outside)
        player.position.set(cc.position.x, cc.position.y + 1, cc.position.z);
        player.feetY = cc.position.y;

        // Camera to turret
        if (player.cameraAttached && window.camera) {
          window.camera.position.copy(cc.turretPos);
        }

        // Hide proximity prompt
        var promptEl = document.getElementById('dpProximityPrompt');
        if (promptEl) promptEl.style.display = 'none';

        if (typeof playGameSound === 'function') playGameSound('powerup');
        return true;
      }

      if (player._dpMode === 'turret' || player._dpMode === 'drone') {
        // Exit CC → body mode
        _dpForceToBody(player);

        // Position pilot at door
        var cosY = Math.cos(cc.yaw);
        var sinY = Math.sin(cc.yaw);
        var exitX = cc.doorCenter.x + sinY * 1.5;
        var exitZ = cc.doorCenter.z + cosY * 1.5;
        player.position.set(exitX, cc.position.y + 1.6, exitZ);
        player.feetY = cc.position.y;

        if (player.cameraAttached && window.camera) {
          player.syncCameraFromPlayer();
        }

        if (typeof playGameSound === 'function') playGameSound('powerup');
        return true;
      }

      return false;
    }
  });

  // ════════════════════════════════════════════════════════════════════
  // ─── dpToggleDroneTurret — Toggle Drone/Turret (F key) ────────────
  // ════════════════════════════════════════════════════════════════════

  AbilityManager.registerEffect('dpToggleDroneTurret', {
    onActivate: function (player, params) {
      if (!player._dpCC) return false;

      if (player._dpMode === 'turret') {
        // Switch to drone
        if (!player._dpDrone || !player._dpDrone.alive) return false;

        // Give drone a small upward boost when switching to it
        player._dpDrone.velocity.set(0, 5, 0);

        player._dpMode = 'drone';

        // Move camera to drone (inside the body)
        if (player.cameraAttached && window.camera) {
          window.camera.position.copy(player._dpDrone.entity.position);
        }

        return true;
      }

      if (player._dpMode === 'drone') {
        // Switch back to turret (drone stays in place)
        player._dpMode = 'turret';
        player._dpDrone.velocity.set(0, 0, 0); // Stop drone movement

        // Move camera to turret
        if (player.cameraAttached && window.camera && player._dpCC) {
          window.camera.position.copy(player._dpCC.turretPos);
        }

        return true;
      }

      // Can't toggle if in body mode (must enter CC first with E)
      return false;
    }
  });

  // ── Drone Pilot HUD update ────────────────────────────────────────

  function _dpUpdateHUD(player, params) {
    var cc = player._dpCC;
    if (!cc) return;

    // Mode indicator
    var modeEl = document.getElementById('dpModeIndicator');
    if (!modeEl) {
      modeEl = document.createElement('div');
      modeEl.id = 'dpModeIndicator';
      modeEl.style.cssText = 'position:fixed;top:60px;right:12px;color:#44ff66;font-size:14px;font-weight:bold;font-family:monospace;background:rgba(0,0,0,0.6);padding:4px 10px;border-radius:4px;border:1px solid #44ff66;z-index:60;pointer-events:none;';
      document.body.appendChild(modeEl);
    }
    var modeText = (player._dpMode || 'body').toUpperCase();
    modeEl.textContent = modeText;
    modeEl.style.display = '';

    // CC health bar
    var ccHealthEl = document.getElementById('dpCCHealthBar');
    if (!ccHealthEl) {
      ccHealthEl = document.createElement('div');
      ccHealthEl.id = 'dpCCHealthBar';
      ccHealthEl.style.cssText = 'position:fixed;top:90px;right:12px;width:120px;z-index:60;pointer-events:none;';
      ccHealthEl.innerHTML = '<div style="color:#aaa;font-size:10px;font-family:monospace;margin-bottom:2px;">CC HEALTH</div>' +
        '<div style="width:100%;height:8px;background:rgba(0,0,0,0.6);border:1px solid #666;border-radius:3px;overflow:hidden;">' +
        '<div id="dpCCHealthFill" style="width:100%;height:100%;background:#44ff66;transition:width 0.1s;"></div></div>';
      document.body.appendChild(ccHealthEl);
    }
    ccHealthEl.style.display = '';
    var ccFill = document.getElementById('dpCCHealthFill');
    if (ccFill && cc.entity) {
      var pct = Math.max(0, cc.entity.health / cc.entity.maxHealth * 100);
      ccFill.style.width = pct + '%';
      ccFill.style.background = pct > 50 ? '#44ff66' : (pct > 25 ? '#ffaa44' : '#ff4444');
    }

    // Drone health bar
    var droneHealthEl = document.getElementById('dpDroneHealthBar');
    if (!droneHealthEl) {
      droneHealthEl = document.createElement('div');
      droneHealthEl.id = 'dpDroneHealthBar';
      droneHealthEl.style.cssText = 'position:fixed;top:120px;right:12px;width:120px;z-index:60;pointer-events:none;';
      droneHealthEl.innerHTML = '<div style="color:#aaa;font-size:10px;font-family:monospace;margin-bottom:2px;">DRONE</div>' +
        '<div style="width:100%;height:8px;background:rgba(0,0,0,0.6);border:1px solid #666;border-radius:3px;overflow:hidden;">' +
        '<div id="dpDroneHealthFill" style="width:100%;height:100%;background:#44aaff;transition:width 0.1s;"></div></div>';
      document.body.appendChild(droneHealthEl);
    }
    if (player._dpDrone && player._dpDrone.alive) {
      droneHealthEl.style.display = '';
      var dFill = document.getElementById('dpDroneHealthFill');
      if (dFill) {
        var dpct = Math.max(0, player._dpDrone.entity.health / player._dpDrone.entity.maxHealth * 100);
        dFill.style.width = dpct + '%';
        dFill.style.background = dpct > 50 ? '#44aaff' : (dpct > 25 ? '#ffaa44' : '#ff4444');
      }
    } else if (player._dpDrone && player._dpDrone.rebuilding) {
      droneHealthEl.style.display = '';
      var dFill = document.getElementById('dpDroneHealthFill');
      if (dFill) {
        dFill.style.width = '0%';
      }
      // Show rebuild timer
      var rebuildEl = document.getElementById('dpRebuildTimer');
      if (!rebuildEl) {
        rebuildEl = document.createElement('div');
        rebuildEl.id = 'dpRebuildTimer';
        rebuildEl.style.cssText = 'position:fixed;top:140px;right:12px;color:#ff8844;font-size:11px;font-family:monospace;z-index:60;pointer-events:none;';
        document.body.appendChild(rebuildEl);
      }
      rebuildEl.textContent = 'Rebuilding: ' + Math.ceil(player._dpDrone.rebuildTimer / 1000) + 's';
      rebuildEl.style.display = '';
    } else {
      droneHealthEl.style.display = 'none';
      var rebuildEl = document.getElementById('dpRebuildTimer');
      if (rebuildEl) rebuildEl.style.display = 'none';
    }

    // Ammo display (mode-dependent)
    var ammoEl = document.getElementById('dpAmmoDisplay');
    if (!ammoEl) {
      ammoEl = document.createElement('div');
      ammoEl.id = 'dpAmmoDisplay';
      ammoEl.style.cssText = 'position:fixed;top:160px;right:12px;color:#fff;font-size:12px;font-family:monospace;background:rgba(0,0,0,0.5);padding:4px 8px;border-radius:4px;z-index:60;pointer-events:none;';
      document.body.appendChild(ammoEl);
    }
    // Show the EFFECTIVE ammo this deployable can fire = shared pool + its own private stock (task 097),
    // since fire draws the pool first then the private buffer.
    if (player._dpMode === 'turret') {
      ammoEl.textContent = 'Bullets: ' + Math.floor(cc.padBullets + cc.turretBullets) + ' | Missiles: ' + Math.floor(cc.padMissiles + cc.turretMissiles);
      ammoEl.style.display = '';
    } else if (player._dpMode === 'drone' && player._dpDrone) {
      ammoEl.textContent = 'Bullets: ' + Math.floor(cc.padBullets + player._dpDrone.bullets) + ' | Missiles: ' + Math.floor(cc.padMissiles + player._dpDrone.missiles);
      ammoEl.style.display = '';
    } else {
      ammoEl.style.display = 'none';
    }

    // Shared pool — the "main reserve" both the turret and drone draw from first (task 097).
    var padEl = document.getElementById('dpPadStatus');
    if (!padEl) {
      padEl = document.createElement('div');
      padEl.id = 'dpPadStatus';
      padEl.style.cssText = 'position:fixed;top:185px;right:12px;color:#888;font-size:10px;font-family:monospace;z-index:60;pointer-events:none;';
      document.body.appendChild(padEl);
    }
    padEl.textContent = 'CC Stock: ' + Math.floor(cc.padBullets) + 'b / ' + Math.floor(cc.padMissiles) + 'm';
    padEl.style.display = '';

    // Under attack warning
    if (player._dpCCUnderAttack && (performance.now() - player._dpCCUnderAttack < 2000)) {
      _showScreenOverlay('dpAttackOverlay', 'rgba(255,0,0,0.08)', 1);
    } else {
      _hideScreenOverlay('dpAttackOverlay');
    }
  }

  // ── Expose cleanup for modeFFA round reset / death ────────────────
  window._dpFullCleanup = _dpFullCleanup;
  window._dpForceToBody = _dpForceToBody;

  // ── Remote DP mesh builders for client-side sync ──────────────────

  // Build a CC mesh + colliders for a remote player's CC.
  // Returns { meshGroup, colliders, solids, doorCollider } handle.
  window.dpBuildRemoteCC = function (pos, yaw, w, d, h, doorW, doorH) {
    w = w || 4; d = d || 4; h = h || 3;
    doorW = doorW || 1.2; doorH = doorH || 2.2;
    var meshGroup = _buildCCMesh(w, d, h, doorW, doorH, yaw, 0x336644);
    meshGroup.position.set(pos[0], pos[1], pos[2]);
    if (typeof scene !== 'undefined' && scene) scene.add(meshGroup);
    var ccColliders = _buildCCColliders(
      { x: pos[0], y: pos[1], z: pos[2] }, w, d, h, doorW, doorH, yaw
    );
    var solids = [];
    meshGroup.traverse(function (c) { if (c.isMesh) solids.push(c); });
    return {
      meshGroup: meshGroup,
      colliders: ccColliders,
      solids: solids,
      doorCollider: ccColliders.door,
      doorOpen: true,
      position: { x: pos[0], y: pos[1], z: pos[2] },
      yaw: yaw,
      ccWidth: w, ccDepth: d, ccHeight: h
    };
  };

  // Build a drone mesh for a remote player's drone.
  window.dpBuildRemoteDrone = function () {
    var mesh = _buildDroneMesh(0x44aa66);
    if (typeof scene !== 'undefined' && scene) scene.add(mesh);
    return mesh;
  };

  // Clean up a remote player's DP meshes and colliders.
  window.dpCleanupRemote = function (handle) {
    if (!handle) return;
    var arena = _getActiveArena();
    // Remove CC mesh
    if (handle.meshGroup && typeof scene !== 'undefined' && scene) {
      scene.remove(handle.meshGroup);
      handle.meshGroup.traverse(function (c) {
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      });
    }
    // Remove colliders from arena
    if (arena && arena.colliders && handle.colliders) {
      var allCols = handle.colliders.all || [];
      for (var i = arena.colliders.length - 1; i >= 0; i--) {
        if (allCols.indexOf(arena.colliders[i]) !== -1) {
          arena.colliders.splice(i, 1);
        }
      }
    }
    // Remove solids from arena
    if (arena && arena.solids && handle.solids) {
      for (var si = 0; si < handle.solids.length; si++) {
        var idx = arena.solids.indexOf(handle.solids[si]);
        if (idx !== -1) arena.solids.splice(idx, 1);
      }
    }
    // Remove drone mesh
    if (handle.droneMesh && typeof scene !== 'undefined' && scene) {
      scene.remove(handle.droneMesh);
      handle.droneMesh.traverse(function (c) {
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      });
    }
    // Remove build preview
    if (handle.buildPreview && typeof scene !== 'undefined' && scene) {
      scene.remove(handle.buildPreview);
      handle.buildPreview.traverse(function (c) {
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      });
    }
  };

  // Build a translucent CC preview mesh (for building phase).
  window.dpBuildRemoteBuildPreview = function (pos, yaw, w, d, h, doorW, doorH) {
    w = w || 4; d = d || 4; h = h || 3;
    doorW = doorW || 1.2; doorH = doorH || 2.2;
    var mesh = _buildCCMesh(w, d, h, doorW, doorH, yaw, 0x4488ff);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.traverse(function (c) {
      if (c.isMesh && c.material) {
        c.material.transparent = true;
        c.material.opacity = 0.3;
        c.material.color.setHex(0x4488ff);
        c.material.depthWrite = false;
      }
    });
    if (typeof scene !== 'undefined' && scene) scene.add(mesh);
    return mesh;
  };

})();
