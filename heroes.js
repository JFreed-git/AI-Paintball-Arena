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

  var HEROES = [
    {
      id: 'marksman',
      name: 'Marksman',
      description: 'Precise single-shot marker. High accuracy, moderate fire rate.',
      color: 0x66ffcc,

      // Character stats
      maxHealth: 100,
      walkSpeed: 4.5,
      sprintSpeed: 8.5,
      jumpVelocity: 8.5,

      // Hitbox segments — head/torso/legs with damage multipliers
      hitbox: [
        { name: "head",  width: 0.5, height: 0.5, depth: 0.5, offsetY: 2.95, damageMultiplier: 2.0 },
        { name: "torso", width: 0.6, height: 0.9, depth: 0.5, offsetY: 2.05, damageMultiplier: 1.0 },
        { name: "legs",  width: 0.5, height: 1.1, depth: 0.5, offsetY: 0.55, damageMultiplier: 0.75 }
      ],

      // Visual model key (future: maps to hero model builder)
      modelType: 'standard',

      // Weapon configuration — passed to new Weapon(hero.weapon)
      weapon: {
        cooldownMs: 166,
        magSize: 6,
        reloadTimeSec: 2.5,
        damage: 20,
        spreadRad: 0,
        sprintSpreadRad: 0.012,
        maxRange: 200,
        projectileSpeed: 120,
        projectileGravity: 0,
        splashRadius: 0,
        scope: {
          type: 'scope',
          zoomFOV: 35,
          overlay: null,
          spreadMultiplier: 0.15
        },
        modelType: 'rifle',
        tracerColor: 0x66ffcc,
        crosshair: {
          style: 'cross',
          baseSpreadPx: 8,
          sprintSpreadPx: 20,
          color: '#00ffaa'
        },
        meleeDamage: 25,
        meleeRange: 2.0,
        meleeCooldownMs: 600,
        meleeSwingMs: 350,
        meleeUseHitMultiplier: true,
        abilities: []
      },

      // Weapon modifiers (behavioral overrides applied after weapon creation)
      weaponModifiers: [],

      // Visual body parts (custom 3D model pieces)
      bodyParts: [
        { name: "head", shape: "sphere", radius: 0.25, offsetX: 0, offsetY: 1.6, offsetZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0 },
        { name: "torso", shape: "cylinder", radius: 0.275, height: 0.9, offsetX: 0, offsetY: 1.1, offsetZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0 }
      ],

      // Passive abilities (checked by game systems like physics.js)
      passives: [],

      // Active abilities with cooldowns (managed by abilities.js)
      abilities: []
    },

    {
      id: 'brawler',
      name: 'Brawler',
      description: 'Devastating close-range shotgun. 8 pellets per blast.',
      color: 0xff8844,

      maxHealth: 120,
      walkSpeed: 4.2,
      sprintSpeed: 8.0,
      jumpVelocity: 8.5,

      hitbox: [
        { name: "head",  width: 0.55, height: 0.5, depth: 0.55, offsetY: 2.95, damageMultiplier: 2.0 },
        { name: "torso", width: 0.7,  height: 0.9, depth: 0.55, offsetY: 2.05, damageMultiplier: 1.0 },
        { name: "legs",  width: 0.55, height: 1.1, depth: 0.55, offsetY: 0.55, damageMultiplier: 0.75 }
      ],

      modelType: 'standard',

      weapon: {
        cooldownMs: 600,
        magSize: 4,
        reloadTimeSec: 3.0,
        damage: 8,
        spreadRad: 0.06,
        sprintSpreadRad: 0.10,
        maxRange: 60,
        pellets: 8,
        projectileSpeed: 120,
        projectileGravity: 0,
        splashRadius: 0,
        scope: {
          type: 'ironsights',
          zoomFOV: 55,
          overlay: null,
          spreadMultiplier: 0.5
        },
        modelType: 'shotgun',
        tracerColor: 0xff8844,
        crosshair: {
          style: 'circle',
          baseSpreadPx: 24,
          sprintSpreadPx: 40,
          color: '#ff8844'
        },
        meleeDamage: 40,
        meleeRange: 3.0,
        meleeCooldownMs: 600,
        meleeSwingMs: 350,
        meleeUseHitMultiplier: true,
        abilities: []
      },

      // Weapon modifiers (behavioral overrides applied after weapon creation)
      weaponModifiers: [],

      bodyParts: [
        { name: "head", shape: "sphere", radius: 0.275, offsetX: 0, offsetY: 1.6, offsetZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0 },
        { name: "torso", shape: "cylinder", radius: 0.3, height: 0.9, offsetX: 0, offsetY: 1.1, offsetZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0 }
      ],

      passives: [],
      abilities: []
    }
  ];

  // These are the built-in defaults, used as fallbacks and for seeding.
  var BUILTIN_HEROES = HEROES;

  /**
   * Look up a hero by its string id.
   * Returns the hero object or null if not found.
   */
  function getHeroById(id) {
    var list = window.HEROES || BUILTIN_HEROES;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  // ── AI-playable hero filter (single source of truth) ────────────────
  // Some heroes cannot be played by a bot. The Drone Pilot's kit is "deploy a fortified Command
  // Center and pilot a drone" — a build-and-command loop the AI has no behaviour for, so a bot
  // assigned to it just stands inert. A HUMAN picking any hero is unaffected; this gates ONLY
  // bot/AI hero assignment (lobby dropdown + random/default pick). See task 103.
  //
  // Excluded by STABLE ID, and this is deliberate — it fails CLOSED. An id blocklist keeps
  // excluding the hero even if the loaded hero list ever drops a field; a per-hero `aiPlayable`
  // data flag would fail OPEN (a missing flag silently lets the hero back into the bot pool).
  // To make a future hero un-pickable by bots, add its id here — the one place both paths read.
  var AI_EXCLUDED_HERO_IDS = ['dronePilot'];

  function isAIPlayableHero(id) {
    return AI_EXCLUDED_HERO_IDS.indexOf(id) === -1;
  }

  // The subset of the live hero roster a bot may be assigned. Reads window.HEROES at call time,
  // so it reflects the server-loaded roster (which the built-in fallback set does not include).
  function getAIPlayableHeroes() {
    var list = window.HEROES || BUILTIN_HEROES || [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id && isAIPlayableHero(list[i].id)) out.push(list[i]);
    }
    return out;
  }

  /**
   * Load all heroes from the server API and replace window.HEROES.
   * Falls back to built-in heroes on failure.
   * Returns a Promise that resolves when heroes are loaded.
   */
  function loadHeroesFromServer() {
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

    return Promise.all([heroesPromise, baselinePromise]).then(function (results) {
      var heroes = results[0];
      var baseline = results[1];
      if (baseline && baseline._isGlobalBaseline) {
        window.HERO_BASELINE = baseline;
      }
      if (heroes && heroes.length) {
        var valid = heroes.filter(function (h) { return h && h.id; });
        if (valid.length) window.HEROES = valid;
      }
    }).catch(function () {
      // Keep built-in heroes as fallback
    });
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
    var hero = getHeroById(heroId) || window.HEROES[0] || BUILTIN_HEROES[0];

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
  window.HEROES = HEROES;
  window.BUILTIN_HEROES = BUILTIN_HEROES;
  window.getHeroById = getHeroById;
  window.isAIPlayableHero = isAIPlayableHero;
  window.getAIPlayableHeroes = getAIPlayableHeroes;
  window.applyHeroToPlayer = applyHeroToPlayer;
  window.loadHeroesFromServer = loadHeroesFromServer;

})();
