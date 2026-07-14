/**
 * heroes.js — Hero registry and hero-to-player application
 *
 * PURPOSE: Single source of truth for all hero definitions. Each hero defines the
 * complete character: stats (health, speed, jump), weapon config, visual identity,
 * hitbox dimensions, and abilities. This is the DATA layer — the UI for hero
 * selection lives in heroSelectUI.js.
 *
 * EXPORTS (window):
 *   HEROES              — array of hero definition objects (frozen)
 *   getHeroById(id)     — lookup a hero by string id
 *   applyHeroToPlayer(player, heroId) — apply hero stats + weapon + visuals to a Player
 *
 * DEPENDENCIES: weapon.js (Weapon class), player.js (Player.swapWeaponModel)
 *
 * HERO DATA MODEL:
 *   {
 *     id:            string    — unique identifier
 *     name:          string    — display name
 *     description:   string    — short description for UI
 *     color:         number    — hex color for mesh, tracers, UI accents
 *
 *     maxHealth:     number    — starting/max health
 *     walkSpeed:     number    — walk speed (m/s)
 *     sprintSpeed:   number    — sprint speed (m/s)
 *     jumpVelocity:  number    — initial jump velocity (m/s upward)
 *
 *     hitbox: [               — array of named hitbox segments
 *       {
 *         name: string,       — label (e.g. "head", "torso", "legs")
 *         width: number,      — X extent (meters)
 *         height: number,     — Y extent
 *         depth: number,      — Z extent
 *         offsetY: number,    — center Y relative to player feet
 *         damageMultiplier: number — damage scaling on hit (2.0 = headshot)
 *       }
 *     ]
 *
 *     modelType:     string    — key into a hero model builder (future)
 *     weapon:        object    — weapon config passed to new Weapon(hero.weapon)
 *
 *     weaponModifiers: array   — weapon behavior overrides [{id, params?}]
 *                                Applied after weapon creation via AbilityManager.applyWeaponModifiers().
 *                                IDs: meleeOnly, lockOnTracking, burstFire, manaCostPerShot, multiPellet.
 *     passives:      array     — passive ability definitions (checked by game systems)
 *     abilities:     array     — active ability definitions (managed by abilities.js)
 *   }
 *
 * TODO (future):
 *   - More heroes (sniper, medic, engineer, etc.)
 *   - Hero-specific 3D character models (modelType → heroModels.js)
 *   - Hitbox segments for headshot/limb damage multipliers
 *   - Per-hero voice lines / sound effects
 *   - Hero unlock/progression system
 *   - External hero editor tool (read/write hero configs without touching code)
 *   - AI hero selection (random or counter-pick based on difficulty)
 */

(function () {

  // Global baseline defaults — used when _global.json is not yet loaded
  var DEFAULT_BASELINE = {
    walkSpeed: 4.5,
    sprintSpeed: 8.5,
    jumpVelocity: 8.5,
    sprintStamina: 100,
    staminaDrain: 10,
    staminaRegen: 15,
    staminaRegenDelay: 0,
    healthRegen: 10,
    healthRegenDelay: 5
  };
  window.HERO_BASELINE = DEFAULT_BASELINE;

  // The hero registry is loaded from the server (heroes/*.json) — see loadHeroesFromServer().
  //
  // There is deliberately NO hardcoded fallback roster here. There used to be one, and it was a
  // second source of truth that had silently drifted from the real data: it carried only 2 of the
  // 5 shipped heroes (mage, slicer and dronePilot were simply absent), both entries had EMPTY
  // abilities and passives arrays, and their weapon damage had gone stale (marksman 20 vs the real
  // 15, brawler 8 vs 6). Because applyHeroToPlayer() substituted HEROES[0] for any id it could not
  // resolve, asking for a Drone Pilot before the fetch landed silently handed you a stale,
  // ability-less Marksman wearing the Drone Pilot name — no error, no clue.
  //
  // A partial fallback is strictly worse than none: it turns a loud failure into a wrong one.
  // Callers must wait for the registry (heroesReady / whenHeroesReady) — asking for a
  // hero before it is loaded now THROWS instead of quietly producing the wrong character.
  var HEROES = [];
  var _heroesLoaded = false;

  /**
   * True once the roster has actually been loaded from the server.
   */
  function areHeroesLoaded() {
    return _heroesLoaded && !!(window.HEROES && window.HEROES.length);
  }

  /**
   * Look up a hero by its string id. Returns the hero object, or null.
   *
   * This is a pure lookup and stays null-tolerant on purpose: read-only callers (HUD,
   * crosshair, scoreboard) legitimately ask about a hero that may not resolve, and should
   * not be crashed for it. The LOUD failure lives in applyHeroToPlayer(), which is the
   * function that actually produced a wrong character — see the note there.
   */
  function getHeroById(id) {
    var list = window.HEROES || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  /**
   * Load the hero roster from the server API into window.HEROES.
   *
   * Idempotent — repeated calls return the SAME promise, so callers can await it freely
   * without firing extra fetches. There is no fallback roster: if this fails, the game has
   * no heroes and says so, loudly. It does not quietly substitute a stale one.
   *
   * Returns a Promise resolving to the loaded roster (also exposed as window.heroesReady).
   */
  var _loadPromise = null;

  function loadHeroesFromServer() {
    if (_loadPromise) return _loadPromise;

    // Load global baseline alongside heroes
    var baselinePromise = fetch('/api/heroes/_global')
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });

    var heroesPromise = fetch('/api/heroes').then(function (r) { return r.json(); }).then(function (names) {
      if (!names || !names.length) return [];
      var promises = names.map(function (name) {
        return fetch('/api/heroes/' + encodeURIComponent(name)).then(function (r) { return r.json(); });
      });
      return Promise.all(promises);
    });

    _loadPromise = Promise.all([heroesPromise, baselinePromise]).then(function (results) {
      var heroes = results[0];
      var baseline = results[1];
      if (baseline && baseline._isGlobalBaseline) {
        window.HERO_BASELINE = baseline;
      }
      var valid = (heroes || []).filter(function (h) { return h && h.id; });
      if (!valid.length) {
        // No roster means no game. Fail loudly rather than limping on with a wrong character.
        throw new Error('[heroes] server returned no valid heroes — the game has no playable roster.');
      }
      window.HEROES = valid;
      HEROES = valid;
      _heroesLoaded = true;
      return valid;
    }).catch(function (err) {
      _heroesLoaded = false;
      // Do NOT swallow this. The old code caught and ignored it, "keeping built-in heroes as
      // fallback" — which is how a failed hero load became invisible.
      console.error('[heroes] FAILED to load the hero roster. The game has no heroes.', err);
      throw err;
    });

    return _loadPromise;
  }

  /**
   * Run cb once the roster is loaded (immediately if it already is).
   */
  function whenHeroesReady(cb) {
    if (areHeroesLoaded()) { cb(window.HEROES); return; }
    loadHeroesFromServer().then(cb);
  }

  /**
   * Apply a hero's full configuration to a Player instance.
   * Updates weapon, stats (health, speed, jump), visuals (mesh color, weapon model),
   * and prepares ability tracking.
   *
   * Called when:
   *   - Player confirms hero selection (pre-round)
   *   - Player switches hero in training range
   *   - AI is assigned a hero
   *
   * @param {Player} player - the Player instance to update
   * @param {string} heroId - the hero id to apply
   * @returns {object|null} the hero object, or null if not found
   */
  function applyHeroToPlayer(player, heroId) {
    if (!player) return null;

    // THE RACE. This function BUILDS a character, so it is the one place that must never
    // guess. The old line was:
    //     var hero = getHeroById(heroId) || window.HEROES[0] || BUILTIN_HEROES[0];
    // Before the roster landed, a Drone Pilot / Mage / Slicer request silently became
    // HEROES[0] — a stale, ability-less Marksman wearing the requested hero's name. No error,
    // no abilities, no clue. Nothing legitimate applies a hero before the roster loads, so
    // this is always a race or a programmer bug: say so, loudly.
    if (!areHeroesLoaded()) {
      throw new Error(
        '[heroes] applyHeroToPlayer(' + JSON.stringify(heroId) + ') called before the hero roster ' +
        'loaded. There is no fallback roster by design — a partial one silently handed out the ' +
        'wrong character. Await the heroesReady promise / whenHeroesReady callback before ' +
        'starting a mode.'
      );
    }

    var hero = getHeroById(heroId);

    if (!hero) {
      // The roster IS loaded, but there is no such hero. Unlike the race above, this id can
      // arrive from the network (a LAN client picks its own hero), so it must NOT throw into
      // the host tick — a malicious client could abort the match with a junk id. Fail LOUDLY
      // and fall back to an explicit, named default instead of a silent one.
      // (Validating client-supplied heroIds at the socket boundary belongs to the input-spoofing
      // work — task 055 / worker-8 — not here.)
      var fallback = window.HEROES[0];
      console.error(
        '[heroes] unknown heroId ' + JSON.stringify(heroId) + ' — no such hero in the roster (' +
        window.HEROES.map(function (h) { return h.id; }).join(', ') + '). ' +
        'Falling back to ' + JSON.stringify(fallback.id) + '.'
      );
      hero = fallback;
    }

    // Apply weapon
    player.weapon = new Weapon(hero.weapon);
    player.weapon.reset();

    // Apply weapon modifiers (new system — modifiers stored in hero.weaponModifiers[])
    if (hero.weaponModifiers && hero.weaponModifiers.length && typeof AbilityManager !== 'undefined') {
      AbilityManager.applyWeaponModifiers(player, hero.weaponModifiers);
    }

    // Backward compat: migrate old weapon-level modifier properties (pre-weaponModifiers JSON)
    var w = hero.weapon;
    if (w.meleeOnly) { player.weapon.meleeOnly = true; player.weapon.isMelee = true; }
    if (w.isMelee) player.weapon.isMelee = true;
    if (w.lockOn) player.weapon.lockOn = w.lockOn;
    if (w.burst) player.weapon.burst = w.burst;
    if (w.manaCostPerShot) player.weapon.manaCostPerShot = w.manaCostPerShot;

    // Apply character stats — resolve baseline + delta for movement stats
    player.maxHealth = hero.maxHealth;
    player.health = hero.maxHealth;
    if (hero._usesBaseline) {
      var bl = window.HERO_BASELINE || DEFAULT_BASELINE;
      player.walkSpeed = bl.walkSpeed + (hero.walkSpeed || 0);
      player.sprintSpeed = bl.sprintSpeed + (hero.sprintSpeed || 0);
      player._jumpVelocity = bl.jumpVelocity + (hero.jumpVelocity || 0);
      player.sprintStamina = (bl.sprintStamina || 100) + (hero.sprintStamina || 0);
      player.staminaDrain = (bl.staminaDrain || 10) + (hero.staminaDrain || 0);
      player.staminaRegen = (bl.staminaRegen || 15) + (hero.staminaRegen || 0);
      player.staminaRegenDelay = (bl.staminaRegenDelay || 0) + (hero.staminaRegenDelay || 0);
      player.healthRegen = (bl.healthRegen || 10) + (hero.healthRegen || 0);
      player.healthRegenDelay = (bl.healthRegenDelay || 5) + (hero.healthRegenDelay || 0);
    } else {
      player.walkSpeed = hero.walkSpeed;
      player.sprintSpeed = hero.sprintSpeed;
      player._jumpVelocity = hero.jumpVelocity;
      player.sprintStamina = (typeof hero.sprintStamina === 'number') ? hero.sprintStamina : 100;
      player.staminaDrain = (typeof hero.staminaDrain === 'number') ? hero.staminaDrain : 10;
      player.staminaRegen = (typeof hero.staminaRegen === 'number') ? hero.staminaRegen : 15;
      player.staminaRegenDelay = (typeof hero.staminaRegenDelay === 'number') ? hero.staminaRegenDelay : 0;
      player.healthRegen = (typeof hero.healthRegen === 'number') ? hero.healthRegen : 10;
      player.healthRegenDelay = (typeof hero.healthRegenDelay === 'number') ? hero.healthRegenDelay : 5;
    }
    player._currentStamina = player.sprintStamina;
    player._staminaRegenTimer = 0;

    // Apply visual color and body parts, then rebuild mesh
    player._color = hero.color;
    if (hero.bodyParts && hero.bodyParts.length > 0) {
      player._bodyParts = hero.bodyParts;
    } else {
      player._bodyParts = null;
    }
    if (typeof player.rebuildMesh === 'function') {
      player.rebuildMesh();
    }

    // Recolor body parts that don't have their own per-part color
    if (player._meshGroup && hero.bodyParts) {
      var partIndex = 0;
      player._meshGroup.traverse(function (child) {
        if (child.isMesh && child.material && child.userData && child.userData.isBodyPart) {
          if (!hero.bodyParts[partIndex] || !hero.bodyParts[partIndex].color) {
            if (child.material.color) {
              child.material.color.setHex(hero.color);
            }
          }
          partIndex++;
        }
      });
    } else if (player._meshGroup) {
      player._meshGroup.traverse(function (child) {
        if (child.isMesh && child.material && child.userData && child.userData.isBodyPart) {
          if (child.material.color) {
            child.material.color.setHex(hero.color);
          }
        }
      });
    }

    // Swap weapon model on player mesh (rebuildMesh created a fresh attach point)
    if (typeof player.swapWeaponModel === 'function') {
      player.swapWeaponModel(hero.weapon.modelType || 'default');
    }

    // For camera-attached (local) players: update crosshair style and first-person viewmodel
    if (player.cameraAttached) {
      if (typeof window.resolveCrosshairConfig === 'function' && typeof window.applyCrosshairConfig === 'function') {
        var chConfig = window.resolveCrosshairConfig(heroId);
        window.applyCrosshairConfig(chConfig);
      } else {
        var ch = hero.weapon.crosshair;
        if (typeof setCrosshairStyle === 'function' && ch) {
          setCrosshairStyle(ch.style || 'cross', ch.color || null);
        }
      }
      if (typeof setFirstPersonWeapon === 'function') {
        setFirstPersonWeapon(
          hero.weapon.modelType || 'default',
          hero.weapon.fpOffset || null,
          hero.weapon.fpRotation || null
        );
      }
    }

    // Apply segmented hitbox config
    if (typeof player.setHitboxConfig === 'function') {
      player.setHitboxConfig(hero.hitbox);
    }

    // Apply camera offset if defined (for first-person eye position)
    if (hero.cameraOffset) {
      player._cameraOffset = {
        x: hero.cameraOffset.x || 0,
        y: hero.cameraOffset.y || 0,
        z: hero.cameraOffset.z || 0
      };
    } else {
      player._cameraOffset = null;
    }

    // Store hero id on player for reference
    player._heroId = heroId;

    // Wire abilities into AbilityManager
    if (player.abilityManager) {
      player.abilityManager.clearAbilities();
      if (hero.passives && hero.passives.length) {
        for (var pi = 0; pi < hero.passives.length; pi++) {
          player.abilityManager.registerPassive(hero.passives[pi]);
        }
      }
      if (hero.abilities && hero.abilities.length) {
        for (var ai = 0; ai < hero.abilities.length; ai++) {
          player.abilityManager.registerAbility(hero.abilities[ai]);
        }
      }
      // Initialize mana system if hero defines a mana config
      if (hero.mana && typeof player.abilityManager.initMana === 'function') {
        player.abilityManager.initMana(hero.mana);
      }
    }

    return hero;
  }

  // --- Expose ---
  window.HEROES = HEROES;                       // [] until the server roster lands
  window.getHeroById = getHeroById;
  window.applyHeroToPlayer = applyHeroToPlayer;
  window.loadHeroesFromServer = loadHeroesFromServer;

  // Wait for the roster before starting a mode or applying a hero.
  window.areHeroesLoaded = areHeroesLoaded;
  window.whenHeroesReady = whenHeroesReady;
  Object.defineProperty(window, 'heroesReady', {
    get: function () { return loadHeroesFromServer(); }
  });

  // window.BUILTIN_HEROES is intentionally GONE. It was a hand-maintained duplicate of
  // heroes/*.json that had drifted (2 of 5 heroes, empty abilities, stale damage numbers).
  // If you are reaching for a hardcoded roster, you want window.heroesReady instead.

})();
