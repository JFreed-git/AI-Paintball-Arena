/**
 * weaponModifiers.js — Shared weapon modifier post-damage effects
 *
 * PURPOSE: Owns lifesteal stack state, healing logic, timeout cleanup, and
 *          visual overlays. Called from both FFA and Training mode onHit
 *          callbacks after applying damage. Mode-specific logic (kill scoring,
 *          respawn, network) stays in each mode.
 * EXPORTS (window): applyWeaponModifierEffects, installWeaponModDamageHook,
 *                   clearWeaponModifierStacks, clearWeaponModifierStacksForPlayer,
 *                   updateWeaponModifierOverlays, cleanupWeaponModifierOverlays
 * DEPENDENCIES: THREE (r128), camera global (game.js), physics.js (hasBlockingBetween)
 */

(function () {
  // ── Module-scoped state ──
  // _stacks[shooterId][victimId] = { count, lastAppliedAt, timeoutMs }
  var _stacks = {};
  // _overlays[victimId] = DOM div
  var _overlays = {};

  // ── Internal helpers ──

  function applyStack(shooterId, victimId, config) {
    if (!_stacks[shooterId]) _stacks[shooterId] = {};
    var entry = _stacks[shooterId][victimId];
    if (!entry) {
      entry = { count: 0, lastAppliedAt: 0, timeoutMs: config.timeoutMs || 8000 };
      _stacks[shooterId][victimId] = entry;
    }
    entry.count = Math.min(entry.count + 1, config.maxStacks);
    entry.lastAppliedAt = performance.now();
    entry.timeoutMs = config.timeoutMs || 8000;
    return entry.count;
  }

  function ensureOverlay(victimId) {
    if (_overlays[victimId]) return _overlays[victimId];
    var div = document.createElement('div');
    div.className = 'lifesteal-stack-indicator';
    div.style.display = 'none';
    document.body.appendChild(div);
    _overlays[victimId] = div;
    return div;
  }

  // ── Window exports ──

  /**
   * Core entry point: apply lifesteal stacks and heal shooter.
   * Called from onHit callbacks in both FFA and Training modes.
   */
  window.applyWeaponModifierEffects = function (shooter, shooterId, victim, victimId, damage) {
    if (!shooter || !shooter.weapon || !shooter.weapon.lifestealStacks) return;
    if (!victimId || shooterId === victimId) return;
    var config = shooter.weapon.lifestealStacks;
    var count = applyStack(shooterId, victimId, config);
    if (shooter.alive) {
      var heal = damage * count * config.percentPerStack / 100;
      shooter.health = Math.min(shooter.maxHealth, shooter.health + heal);
    }
  };

  /**
   * Install _onDamageDealt callback on an entity so ability/fire-pool damage
   * routes through applyWeaponModifierEffects.
   * resolveVictimId(victimEntity) — mode-provided callback returning the
   * victim's string ID or null.
   */
  window.installWeaponModDamageHook = function (entity, shooterId, resolveVictimId) {
    entity._onDamageDealt = function (victimEntity, damage) {
      if (!entity.weapon || !entity.weapon.lifestealStacks) return;
      var victimId = resolveVictimId(victimEntity);
      if (!victimId || victimId === shooterId) return;
      var config = entity.weapon.lifestealStacks;
      var count = applyStack(shooterId, victimId, config);
      if (entity.alive) {
        var heal = damage * count * config.percentPerStack / 100;
        entity.health = Math.min(entity.maxHealth, entity.health + heal);
      }
    };
  };

  /** Reset all stacks (round reset, mode stop). */
  window.clearWeaponModifierStacks = function () {
    _stacks = {};
  };

  /** Clear stacks involving a specific player (death). */
  window.clearWeaponModifierStacksForPlayer = function (playerId) {
    delete _stacks[playerId];
    var shooterIds = Object.keys(_stacks);
    for (var i = 0; i < shooterIds.length; i++) {
      delete _stacks[shooterIds[i]][playerId];
    }
  };

  /**
   * Per-frame: expire timed-out stacks, then position DOM overlays for the
   * local player's stacks on enemies.
   * resolveEntity(victimId) — returns the entity or null.
   * cameraPos — camera.position
   * solids — arena solids array for LOS checks
   */
  window.updateWeaponModifierOverlays = function (localShooterId, resolveEntity, cameraPos, solids) {
    var now_ = performance.now();

    // First pass: expire timed-out stacks across all shooters
    var shooterIds = Object.keys(_stacks);
    for (var si = 0; si < shooterIds.length; si++) {
      var victims = _stacks[shooterIds[si]];
      var vids = Object.keys(victims);
      for (var vi = 0; vi < vids.length; vi++) {
        var sEntry = victims[vids[vi]];
        if (now_ - sEntry.lastAppliedAt >= sEntry.timeoutMs) {
          delete victims[vids[vi]];
        }
      }
      if (Object.keys(victims).length === 0) delete _stacks[shooterIds[si]];
    }

    // Second pass: show overlays for local player's stacks
    var localStacks = _stacks[localShooterId] || {};
    var activeVictims = {};
    var lvids = Object.keys(localStacks);
    for (var li = 0; li < lvids.length; li++) {
      var vid = lvids[li];
      var ent = resolveEntity(vid);
      if (!ent || !ent.alive) continue;

      var sx, sy;
      if (ent._healthBarScreenY !== undefined && ent._healthBar2D && ent._healthBar2D.style.display !== 'none') {
        sx = ent._healthBarScreenX;
        sy = ent._healthBarScreenY - 10;
      } else {
        var headPos = ent.getHeadPosition ? ent.getHeadPosition() : ent.position;
        var indicatorPos = headPos.clone();
        indicatorPos.y += 0.45;
        if (solids && typeof hasBlockingBetween === 'function' && hasBlockingBetween(cameraPos, indicatorPos, solids)) continue;
        var projected = indicatorPos.clone();
        projected.project(camera);
        if (projected.z > 1) continue;
        var hw = window.innerWidth / 2;
        var hh = window.innerHeight / 2;
        sx = (projected.x * hw) + hw;
        sy = -(projected.y * hh) + hh - 10;
      }

      activeVictims[vid] = true;
      var div = ensureOverlay(vid);
      div.textContent = '\uD83E\uDE78 ' + localStacks[vid].count + 'x';
      div.style.display = '';
      div.style.left = sx + 'px';
      div.style.top = sy + 'px';
      div.style.transform = 'translate(-50%, -100%)';
    }

    // Hide overlays for victims no longer in active set
    var ovids = Object.keys(_overlays);
    for (var oi = 0; oi < ovids.length; oi++) {
      if (!activeVictims[ovids[oi]]) {
        _overlays[ovids[oi]].style.display = 'none';
      }
    }
  };

  /** Remove all DOM overlay elements (mode stop). */
  window.cleanupWeaponModifierOverlays = function () {
    var vids = Object.keys(_overlays);
    for (var i = 0; i < vids.length; i++) {
      var el = _overlays[vids[i]];
      if (el && el.parentNode) el.parentNode.removeChild(el);
    }
    _overlays = {};
  };
})();
