/**
 * hud.js — Shared HUD (Heads-Up Display) management
 *
 * PURPOSE: Centralized HUD element references, visibility toggling, and update
 * functions used by all game modes. Eliminates duplication of getElementById calls,
 * show/hide functions, and health/ammo/reload/sprint display logic.
 *
 * EXPORTS (window):
 *   sharedUpdateHealthBar(fillEl, current, max)
 *   sharedUpdateAmmoDisplay(ammoEl, current, magSize)
 *   sharedSetReloadingUI(isReloading, reloadIndicatorEl)
 *   sharedUpdateStaminaUI(currentStamina, maxStamina, isSprinting, containerEl, fillEl)
 *   sharedHandleReload(weapon, now)
 *   sharedStartReload(weapon, now)
 *   sharedCanShoot(weapon, now, cooldownMs)
 *   sharedSetMeleeOnlyHUD(isMeleeOnly, ammoEl, reloadEl, meleeCdEl)
 *   ABILITY_ICONS                    — SVG data URI registry for ability icons
 *
 * DEPENDENCIES: crosshair.js (setCrosshairDimmed)
 *
 * DESIGN NOTES:
 *   - HUD element references are collected per-mode at mode startup, not globally,
 *     because modes may need different subsets of HUD elements.
 *   - Weapon state machine functions (reload, canShoot) live here because they're
 *     tightly coupled with HUD updates (reload indicator, ammo display).
 *   - The actual crosshair rendering is in crosshair.js; this file only toggles
 *     the crosshair dimmed state during reload.
 *
 * TODO (future):
 *   - Ability cooldown HUD indicators (read from AbilityManager)
 *   - Damage direction indicator (red flash from hit direction)
 *   - Kill feed display
 *   - Weapon name display in all modes (currently only training range)
 *   - Score/round display in HUD during match
 */

(function () {

  // ========== Ability Icon Registry ==========

  var ABILITY_ICONS = {
    // Slicer
    dash: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path d="M8 24h24l-8-8M32 24l-8 8" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/><line x1="36" y1="12" x2="36" y2="36" stroke="#fff" stroke-width="2" opacity="0.5"/></svg>',

    // Brawler
    grappleHook: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="36" cy="12" r="4" stroke="#fff" stroke-width="2" fill="none"/><path d="M32 16L16 32" stroke="#fff" stroke-width="2" stroke-dasharray="4 2"/><path d="M16 32l-4 4M16 32l4 4M16 32l0 6" stroke="#fff" stroke-width="2" fill="none"/></svg>',

    // Marksman
    unlimitedAmmo: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path d="M14 34V14h6l8 10-8 10h-6z" stroke="#fff" stroke-width="2" fill="none"/><path d="M26 20h8M26 24h10M26 28h8" stroke="#fff" stroke-width="2" opacity="0.7"/></svg>',

    // Mage
    teleport: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="14" cy="24" r="6" stroke="#aa88ff" stroke-width="2" fill="none" stroke-dasharray="3 2"/><circle cx="34" cy="24" r="6" stroke="#aa88ff" stroke-width="2" fill="none"/><path d="M20 24h8" stroke="#aa88ff" stroke-width="2" stroke-dasharray="2 2"/><path d="M24 20l4 4-4 4" stroke="#aa88ff" stroke-width="2" fill="none"/></svg>',

    piercingBlast: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="16" cy="24" r="8" stroke="#aa88ff" stroke-width="2" fill="rgba(170,136,255,0.2)"/><line x1="24" y1="24" x2="44" y2="24" stroke="#aa88ff" stroke-width="3"/><path d="M40 20l4 4-4 4" stroke="#aa88ff" stroke-width="2" fill="none"/></svg>',

    meditate: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="20" r="6" stroke="#4488ff" stroke-width="2" fill="none"/><path d="M18 30c0-3 3-4 6-4s6 1 6 4" stroke="#4488ff" stroke-width="2" fill="none"/><path d="M12 38c3-2 6-3 12-3s9 1 12 3" stroke="#4488ff" stroke-width="1.5" fill="none" opacity="0.5"/><path d="M20 14l4-4 4 4" stroke="#4488ff" stroke-width="1.5" fill="none" opacity="0.6"/></svg>',

    firePool: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><ellipse cx="24" cy="34" rx="14" ry="6" stroke="#2266ff" stroke-width="2" fill="rgba(34,102,255,0.25)"/><path d="M18 28c0-4 3-8 6-10 3 2 6 6 6 10" stroke="#44aaff" stroke-width="2" fill="rgba(68,170,255,0.3)"/><path d="M21 30c0-2 1.5-5 3-6 1.5 1 3 4 3 6" stroke="#66ccff" stroke-width="1.5" fill="rgba(100,200,255,0.3)"/></svg>',

    // Drone Pilot
    deployCommandCenter: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect x="10" y="18" width="28" height="20" rx="2" stroke="#44ff66" stroke-width="2" fill="none"/><rect x="20" y="28" width="8" height="10" stroke="#44ff66" stroke-width="1.5" fill="rgba(68,255,102,0.2)"/><line x1="10" y1="18" x2="24" y2="10" stroke="#44ff66" stroke-width="2"/><line x1="38" y1="18" x2="24" y2="10" stroke="#44ff66" stroke-width="2"/><circle cx="24" cy="6" r="2" fill="#44ff66" opacity="0.6"/></svg>',

    dpEnterExit: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect x="12" y="14" width="24" height="24" rx="2" stroke="#44ff66" stroke-width="2" fill="none"/><path d="M24 26l-6-6M24 26l6-6" stroke="#44ff66" stroke-width="2" fill="none" stroke-linecap="round"/><line x1="24" y1="26" x2="24" y2="38" stroke="#44ff66" stroke-width="2"/></svg>',

    dpToggleDroneTurret: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect x="16" y="20" width="16" height="4" rx="1" stroke="#44ff66" stroke-width="2" fill="none"/><line x1="20" y1="24" x2="18" y2="30" stroke="#44ff66" stroke-width="1.5"/><line x1="28" y1="24" x2="30" y2="30" stroke="#44ff66" stroke-width="1.5"/><circle cx="18" cy="30" r="2" stroke="#44ff66" stroke-width="1" fill="none"/><circle cx="30" cy="30" r="2" stroke="#44ff66" stroke-width="1" fill="none"/><circle cx="20" cy="14" r="2" stroke="#44ff66" stroke-width="1" fill="none"/><circle cx="28" cy="14" r="2" stroke="#44ff66" stroke-width="1" fill="none"/><line x1="20" y1="16" x2="20" y2="20" stroke="#44ff66" stroke-width="1"/><line x1="28" y1="16" x2="28" y2="20" stroke="#44ff66" stroke-width="1"/></svg>'
  };

  window.ABILITY_ICONS = ABILITY_ICONS;

  // ========== Weapon State Machine ==========

  /**
   * Check if a reload just finished and reset weapon state.
   * Returns true if reload completed this frame.
   */
  window.sharedHandleReload = function (weapon, now, heroId) {
    if (weapon.reloading && now >= weapon.reloadEnd) {
      weapon.reloading = false;
      weapon.ammo = weapon.magSize;
      if (typeof playGameSound === 'function') playGameSound('reload_end', { heroId: heroId || undefined });
      return true;
    }
    return false;
  };

  /**
   * Start a reload if not already reloading and magazine isn't full.
   * Returns true if reload was initiated.
   */
  window.sharedStartReload = function (weapon, now, heroId) {
    if (weapon.magSize === 0) return false; // infinite ammo — no reload
    if (weapon.reloading || weapon.ammo >= weapon.magSize) return false;
    weapon.reloading = true;
    var reloadSec = weapon.reloadTimeSec || 2.5;
    weapon.reloadEnd = now + reloadSec * 1000;
    if (typeof playGameSound === 'function') playGameSound('reload_start', { heroId: heroId || undefined, _duration: reloadSec });
    return true;
  };

  /**
   * Check whether a weapon is ready to fire (not reloading, has ammo, cooldown elapsed).
   */
  window.sharedCanShoot = function (weapon, now, cooldownMs) {
    return !weapon.reloading && weapon.ammo > 0 && (now - weapon.lastShotTime) >= cooldownMs;
  };

  // ========== HUD Element Updates ==========

  /**
   * Toggle reload indicator visibility + crosshair dimming.
   */
  window.sharedSetReloadingUI = function (isReloading, reloadIndicatorEl) {
    if (reloadIndicatorEl) {
      reloadIndicatorEl.classList.toggle('hidden', !isReloading);
    }
    if (typeof setCrosshairDimmed === 'function') {
      setCrosshairDimmed(isReloading);
    }
  };

  /**
   * Update sprint stamina bar. Shows when sprinting or stamina < max; hides when full and idle.
   */
  window.sharedUpdateStaminaUI = function (currentStamina, maxStamina, isSprinting, containerEl, fillEl) {
    if (!containerEl || !fillEl) return;
    var show = isSprinting || currentStamina < maxStamina;
    containerEl.classList.toggle('hidden', !show);
    if (show) {
      var pct = Math.max(0, Math.min(100, (currentStamina / Math.max(1, maxStamina)) * 100));
      fillEl.style.width = pct + '%';
    }
  };

  /**
   * Update a health bar fill element (width %) given current and max health.
   */
  window.sharedUpdateHealthBar = function (fillEl, current, max) {
    if (!fillEl) return;
    current = Number(current) || 0;
    max = Number(max) || 1;
    var pct = Math.max(0, Math.min(100, (current / Math.max(1, max)) * 100));
    fillEl.style.width = pct + '%';
  };

  /**
   * Update ammo display text.
   */
  window.sharedUpdateAmmoDisplay = function (ammoEl, current, magSize) {
    if (!ammoEl) return;
    if (magSize === 0) {
      ammoEl.textContent = '\u221E'; // infinity symbol
    } else {
      ammoEl.textContent = current + '/' + magSize;
    }
  };

  /**
   * Toggle HUD elements for melee weapons (isMelee) vs gun weapons.
   * isMelee: hide ammo + reload, keep melee cooldown visible.
   * gun: show ammo + reload as normal, melee cooldown managed elsewhere.
   */
  window.sharedSetMeleeOnlyHUD = function (isMeleeOnly, ammoEl, reloadEl, meleeCdEl) {
    if (ammoEl) ammoEl.style.display = isMeleeOnly ? 'none' : '';
    if (reloadEl) reloadEl.classList.add('hidden'); // always hide reload on switch
    if (meleeCdEl) meleeCdEl.classList.toggle('hidden', !isMeleeOnly);
  };

  // ========== Ability HUD ==========

  /**
   * The key label ALWAYS comes from the live keymap (input.js). Never hardcode 'Q' here.
   *
   * There is deliberately no { ability1: 'Q', ... } fallback map. A hardcoded map is how
   * this bug existed in the first place — the same literal was copied into five files, and
   * every copy went stale the moment a player rebound anything, leaving the HUD telling
   * them to press a key that does nothing. A plausible-looking default map sitting here
   * would just get copied again by the next person who needs a label.
   *
   * If input.js somehow isn't loaded, show '--' rather than inventing a key. Saying
   * "I don't know" is strictly better than confidently naming the wrong key.
   */
  function keyLabelFor(action) {
    if (typeof window.getKeyLabelForAction !== 'function') return '--';
    return window.getKeyLabelForAction(action) || '--';
  }

  /**
   * Update ability cooldown HUD slots.
   * @param {Array|null} hudState - array of {id, name, key, cooldownPct, isActive, isReady}
   */
  window.updateAbilityHUD = function (hudState) {
    var container = document.getElementById('abilityHUD');
    if (!container) return;

    if (!hudState || hudState.length === 0) {
      container.innerHTML = '';
      return;
    }

    // Reconcile slot count
    while (container.children.length > hudState.length) {
      container.removeChild(container.lastChild);
    }
    while (container.children.length < hudState.length) {
      var slot = document.createElement('div');
      slot.className = 'ability-slot';
      var icon = document.createElement('img');
      icon.className = 'ability-icon';
      icon.alt = '';
      slot.appendChild(icon);
      var label = document.createElement('span');
      label.className = 'key-label';
      slot.appendChild(label);
      var overlay = document.createElement('div');
      overlay.className = 'cooldown-overlay';
      slot.appendChild(overlay);
      var chargeBadge = document.createElement('span');
      chargeBadge.className = 'charge-badge';
      slot.appendChild(chargeBadge);
      container.appendChild(slot);
    }

    // Update each slot
    for (var i = 0; i < hudState.length; i++) {
      var state = hudState[i];
      var el = container.children[i];
      var iconEl = el.querySelector('.ability-icon');
      var keyLabel = el.querySelector('.key-label');
      var cdOverlay = el.querySelector('.cooldown-overlay');

      if (keyLabel) keyLabel.textContent = keyLabelFor(state.key);

      // Set icon from registry (look up by icon override, then by ability id)
      var iconKey = state.icon || state.id;
      var svgData = ABILITY_ICONS[iconKey];
      if (iconEl) {
        if (svgData) {
          iconEl.src = 'data:image/svg+xml,' + encodeURIComponent(svgData);
          iconEl.style.display = '';
        } else {
          iconEl.style.display = 'none';
        }
      }

      // Cooldown overlay: gray covers entire slot, recedes upward from bottom as cooldown progresses
      var pct = Math.max(0, Math.min(1, state.cooldownPct || 0));
      if (pct > 0) {
        var bottomPct = (1 - pct) * 100;
        cdOverlay.style.clipPath = 'inset(0 0 ' + bottomPct + '% 0)';
        cdOverlay.style.display = '';
      } else {
        cdOverlay.style.display = 'none';
      }

      // Charge badge
      var chargeBadge = el.querySelector('.charge-badge');
      if (chargeBadge) {
        if (state.maxCharges != null) {
          chargeBadge.textContent = state.charges;
          chargeBadge.style.display = '';
        } else {
          chargeBadge.style.display = 'none';
        }
      }

      // Toggle state classes
      el.classList.toggle('ready', !!state.isReady);
      el.classList.toggle('active', !!state.isActive);
      el.classList.toggle('on-cooldown', pct > 0 && !state.isActive && !state.isReady);
    }
  };

  /**
   * Update melee cooldown circular timer.
   * Shows remaining cooldown as a filling arc; hidden when no weapon has melee.
   */
  var MELEE_CD_CIRCUMFERENCE = 2 * Math.PI * 11; // r=11 matches SVG
  window.sharedUpdateMeleeCooldown = function (containerEl, weapon, now) {
    if (!containerEl) return;
    if (!weapon || !weapon.meleeCooldownMs) {
      containerEl.classList.add('hidden');
      return;
    }
    containerEl.classList.remove('hidden');
    var elapsed = now - (weapon.lastMeleeTime || 0);
    var progress = Math.min(1, elapsed / weapon.meleeCooldownMs);
    var offset = MELEE_CD_CIRCUMFERENCE * (1 - progress);
    var fillCircle = containerEl.querySelector('.melee-cd-fill');
    if (fillCircle) {
      fillCircle.style.strokeDashoffset = offset;
    }
    containerEl.classList.toggle('on-cooldown', progress < 1);
  };

  /**
   * Update the mana bar HUD.
   * @param {number|null} mana - current mana (null to hide)
   * @param {number|null} maxMana - max mana
   */
  window.updateManaHUD = function (mana, maxMana) {
    var container = document.getElementById('manaBarContainer');
    if (!container) return;

    if (mana === null || mana === undefined || !maxMana) {
      container.classList.add('hidden');
      return;
    }

    container.classList.remove('hidden');
    var fill = document.getElementById('manaFill');
    var text = document.getElementById('manaText');
    var pct = Math.max(0, Math.min(100, (mana / maxMana) * 100));
    if (fill) fill.style.width = pct + '%';
    if (text) text.textContent = Math.floor(mana) + '/' + Math.floor(maxMana);
  };

  // ========== Enemy Health Bar ==========

  var _enemyHealthTimer = 0;
  var ENEMY_HEALTH_SHOW_MS = 2000;

  /**
   * Show the enemy health bar HUD when an entity is hit.
   * @param {object} entity - The entity that was hit (must have .health and .maxHealth)
   * @param {string} [heroId] - Hero ID for label display
   */
  window.sharedShowEnemyHealth = function (entity, heroId) {
    var container = document.getElementById('enemyHealthContainer');
    var fill = document.getElementById('enemyHealthFill');
    var label = container ? container.querySelector('.label') : null;
    if (!container || !fill || !entity) return;

    var hp = entity.health != null ? entity.health : 0;
    var maxHp = entity.maxHealth || 100;
    var pct = Math.max(0, Math.min(100, (hp / Math.max(1, maxHp)) * 100));

    fill.style.width = pct + '%';
    if (label) {
      var name = 'Enemy';
      if (heroId && typeof window.getHeroById === 'function') {
        var hero = window.getHeroById(heroId);
        if (hero && hero.name) name = hero.name;
      }
      label.textContent = name;
    }
    container.classList.remove('hidden');
    _enemyHealthTimer = performance.now() + ENEMY_HEALTH_SHOW_MS;
  };

  /**
   * Hide the enemy health bar if the display timer has expired.
   * Call each frame from the game mode tick.
   */
  window.sharedTickEnemyHealth = function () {
    if (_enemyHealthTimer > 0 && performance.now() >= _enemyHealthTimer) {
      var container = document.getElementById('enemyHealthContainer');
      if (container) container.classList.add('hidden');
      _enemyHealthTimer = 0;
    }
  };

  /** Force-hide the enemy health bar (mode shutdown). */
  window.sharedHideEnemyHealth = function () {
    var container = document.getElementById('enemyHealthContainer');
    if (container) container.classList.add('hidden');
    _enemyHealthTimer = 0;
  };

})();
