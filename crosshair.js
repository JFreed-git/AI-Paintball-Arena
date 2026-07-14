/**
 * crosshair.js — Crosshair rendering and control
 *
 * PURPOSE: Creates and controls the in-game crosshair overlay. The crosshair
 * appearance (style, spread, color) is driven by the active weapon's crosshair
 * config (weapon.crosshair in weapon.js). This file handles the DOM rendering.
 *
 * EXPORTS (window):
 *   ensureCrosshair()                        — create crosshair DOM if not present
 *   setCrosshairSpread(px)                   — set spread distance in pixels
 *   setCrosshairDimmed(dim)                  — toggle dimmed state (during reload)
 *   setCrosshairStyle(style, color)          — switch crosshair style ('cross' or 'circle')
 *   sharedSetCrosshairBySprint(sprinting, baseSpreadRad, sprintSpreadRad) — set spread based on sprint state
 *
 * DEPENDENCIES: Three.js (THREE), camera global (for FOV-based spread calculation)
 *
 * DESIGN NOTES:
 *   - The crosshair is a pure CSS/DOM overlay (not rendered in 3D). It sits in the
 *     #gameContainer div and uses CSS variables (--spread, --ch-color) to control
 *     bar/ring positions and color.
 *   - Supported styles:
 *       'cross'  — 4-bar crosshair + center dot (default, for precision weapons)
 *       'circle' — circle ring + center dot (for spread weapons like shotguns)
 *       'dot'    — center dot only (minimal)
 *   - Spread is calculated by converting weapon spread (radians) to screen pixels
 *     using the camera's FOV. This ensures the crosshair accurately represents
 *     where shots will land regardless of FOV settings.
 */

(function () {

  var _currentStyle = 'cross';
  var _currentSpreadPx = 0;
  var _userOpacity = 1.0;
  var _showAccuracy = true;
  var _circleRadius = 20;

  // --- Crosshair Customization: localStorage helpers & resolution ---

  var CROSSHAIR_DEFAULTS = {
    style: 'cross',
    color: '#00ff88',
    barLength: 14,
    barThickness: 2,
    showDot: true,
    dotSize: 4,
    showGlow: true,
    opacity: 1.0,
    showAccuracy: true,
    circleRadius: 20,
    // Gap / Offset
    gap: 0,
    // Outline / Border
    showOutline: false,
    outlineThickness: 2,
    outlineColor: '#000000',
    // T-Shape
    tShape: false,
    // Scale with Resolution
    scaleWithResolution: false,
    // Dot Shape Variety
    dotShape: 'circle',
    // Outer Lines
    showOuterLines: false,
    outerLength: 6,
    outerThickness: 2,
    outerOffset: 10,
    outerOpacity: 1.0
  };

  function loadCrosshairGlobal() {
    try {
      var raw = localStorage.getItem('crosshair_global');
      return raw ? JSON.parse(raw) : {};
    } catch (e) { return {}; }
  }

  function saveCrosshairGlobal(delta) {
    try { localStorage.setItem('crosshair_global', JSON.stringify(delta || {})); } catch (e) {}
  }

  function loadCrosshairHero(heroId) {
    if (!heroId) return {};
    try {
      var raw = localStorage.getItem('crosshair_' + heroId);
      return raw ? JSON.parse(raw) : {};
    } catch (e) { return {}; }
  }

  function saveCrosshairHero(heroId, delta) {
    if (!heroId) return;
    try { localStorage.setItem('crosshair_' + heroId, JSON.stringify(delta || {})); } catch (e) {}
  }

  function resetCrosshairGlobal() {
    try { localStorage.removeItem('crosshair_global'); } catch (e) {}
  }

  function resetCrosshairHero(heroId) {
    if (!heroId) return;
    try { localStorage.removeItem('crosshair_' + heroId); } catch (e) {}
  }

  /**
   * Resolve crosshair config: hero weapon defaults → global overrides → per-hero overrides.
   * @param {string} [heroId] — current hero id (null = global only)
   * @returns {object} fully resolved config
   */
  function resolveCrosshairConfig(heroId) {
    // Tier 1: hero weapon defaults
    var hero = (typeof window.getHeroById === 'function' && heroId) ? window.getHeroById(heroId) : null;
    var heroCh = (hero && hero.weapon && hero.weapon.crosshair) ? hero.weapon.crosshair : {};
    var base = {};
    var keys = Object.keys(CROSSHAIR_DEFAULTS);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      base[k] = (heroCh[k] !== undefined) ? heroCh[k] : CROSSHAIR_DEFAULTS[k];
    }

    // Tier 2: global overrides
    var globalDelta = loadCrosshairGlobal();
    for (var g in globalDelta) {
      if (globalDelta.hasOwnProperty(g) && globalDelta[g] !== undefined) {
        base[g] = globalDelta[g];
      }
    }

    // Tier 3: per-hero overrides
    if (heroId) {
      var heroDelta = loadCrosshairHero(heroId);
      for (var h in heroDelta) {
        if (heroDelta.hasOwnProperty(h) && heroDelta[h] !== undefined) {
          base[h] = heroDelta[h];
        }
      }
    }

    return base;
  }

  /**
   * Apply a resolved crosshair config to the live #crosshair DOM element.
   * Sets CSS variables, toggle classes, style/color, and opacity.
   * @param {object} config — resolved config from resolveCrosshairConfig()
   */
  var _scaleWithResolution = false;

  function applyCrosshairConfig(config) {
    var el = document.getElementById('crosshair');
    if (!el || !config) return;

    // Style switch — always rebuild when applying a full config to pick up outer lines
    var targetStyle = config.style || 'cross';
    if (targetStyle === 'circle') buildCircleChildren(el);
    else if (targetStyle === 'dot') buildDotChildren(el);
    else buildCrossChildren(el, config);

    // Color
    if (config.color) {
      el.style.setProperty('--ch-color', config.color);
    }

    // CSS variables for dimensions
    el.style.setProperty('--ch-bar-length', (config.barLength || 14) + 'px');
    el.style.setProperty('--ch-bar-thickness', (config.barThickness || 2) + 'px');
    el.style.setProperty('--ch-dot-size', (config.dotSize || 4) + 'px');

    // Gap
    el.style.setProperty('--ch-gap', (config.gap || 0) + 'px');

    // Outline
    el.classList.toggle('ch-show-outline', !!config.showOutline);
    el.style.setProperty('--ch-outline-thickness', (config.outlineThickness || 2) + 'px');
    el.style.setProperty('--ch-outline-color', config.outlineColor || '#000000');

    // T-Shape
    el.classList.toggle('ch-t-shape', !!config.tShape);

    // Dot shape — remove old classes, add current
    var dotShapes = ['circle', 'square', 'diamond', 'triangle', 'cross'];
    for (var ds = 0; ds < dotShapes.length; ds++) {
      el.classList.remove('ch-dot-' + dotShapes[ds]);
    }
    var dotShape = config.dotShape || 'circle';
    if (dotShape !== 'circle') {
      el.classList.add('ch-dot-' + dotShape);
    }

    // Outer lines
    el.classList.toggle('ch-show-outer', !!config.showOuterLines);
    el.style.setProperty('--ch-outer-length', (config.outerLength || 6) + 'px');
    el.style.setProperty('--ch-outer-thickness', (config.outerThickness || 2) + 'px');
    el.style.setProperty('--ch-outer-offset', (config.outerOffset || 10) + 'px');
    el.style.setProperty('--ch-outer-opacity', String(typeof config.outerOpacity === 'number' ? config.outerOpacity : 1.0));

    // Toggle classes
    el.classList.toggle('ch-hide-dot', !config.showDot);
    el.classList.toggle('ch-no-glow', !config.showGlow);

    // Opacity
    _userOpacity = (typeof config.opacity === 'number') ? config.opacity : 1.0;
    el.style.opacity = String(_userOpacity);

    // Circle radius (static ring size when accuracy is off)
    _circleRadius = (typeof config.circleRadius === 'number') ? config.circleRadius : 20;

    // Show accuracy (dynamic spread visualization)
    _showAccuracy = config.showAccuracy !== false;
    if (!_showAccuracy) {
      // Circle uses static radius; cross/dot collapse to 0
      var staticSpread = (_currentStyle === 'circle') ? _circleRadius : 0;
      el.style.setProperty('--spread', staticSpread + 'px');
    }

    // Resolution scale
    _scaleWithResolution = !!config.scaleWithResolution;
    _applyResolutionScale();
  }

  function _applyResolutionScale() {
    var el = document.getElementById('crosshair');
    if (!el) return;
    if (_scaleWithResolution) {
      var scale = window.innerHeight / 1080;
      el.style.transform = 'translate(-50%, -50%) scale(' + scale + ')';
    } else {
      el.style.transform = 'translate(-50%, -50%)';
    }
  }

  window.addEventListener('resize', function () {
    if (_scaleWithResolution) _applyResolutionScale();
  });

  /**
   * Convert a spread angle (radians) to screen pixels using camera FOV.
   * This ensures the crosshair visually matches the weapon's accuracy cone.
   */
  function spreadRadToPx(spreadRad) {
    var fov = (typeof camera !== 'undefined' && camera && camera.isPerspectiveCamera) ? camera.fov : FOV_FALLBACK;
    var fovRad = fov * Math.PI / 180;
    var focalPx = (window.innerHeight / 2) / Math.tan(fovRad / 2);
    var px = Math.tan(Math.max(0, spreadRad)) * focalPx;
    return Math.max(0, Math.min(150, px));
  }

  /** Build 4-bar cross children + center dot + optional outer bars inside the crosshair element. */
  function buildCrossChildren(el, config) {
    while (el.firstChild) el.removeChild(el.firstChild);
    var mk = function (cls) {
      var d = document.createElement('div');
      d.className = 'ch-bar ' + cls;
      return d;
    };
    el.appendChild(mk('ch-left'));
    el.appendChild(mk('ch-right'));
    el.appendChild(mk('ch-top'));
    el.appendChild(mk('ch-bottom'));
    // Outer bars
    el.appendChild(mk('ch-outer ch-outer-left'));
    el.appendChild(mk('ch-outer ch-outer-right'));
    el.appendChild(mk('ch-outer ch-outer-top'));
    el.appendChild(mk('ch-outer ch-outer-bottom'));
    var dot = document.createElement('div');
    dot.className = 'ch-dot';
    el.appendChild(dot);
    _currentStyle = 'cross';
  }

  /** Build circle ring + center dot children inside the crosshair element. */
  function buildCircleChildren(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
    var ring = document.createElement('div');
    ring.className = 'ch-ring';
    el.appendChild(ring);
    var dot = document.createElement('div');
    dot.className = 'ch-dot';
    el.appendChild(dot);
    _currentStyle = 'circle';
  }

  /** Build center-dot-only children inside the crosshair element. */
  function buildDotChildren(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
    var dot = document.createElement('div');
    dot.className = 'ch-dot';
    el.appendChild(dot);
    _currentStyle = 'dot';
  }

  /**
   * Create the crosshair DOM element if it doesn't exist.
   * Builds a 4-bar crosshair structure controlled by CSS --spread variable.
   */
  function ensureCrosshair() {
    var container = document.getElementById('gameContainer');
    if (!container) return;
    var el = document.getElementById('crosshair');
    if (!el) {
      el = document.createElement('div');
      el.id = 'crosshair';
      container.appendChild(el);
    }
    buildCrossChildren(el);
  }

  /**
   * Switch crosshair style and color.
   * @param {string} style — 'cross' or 'circle'
   * @param {string} [color] — CSS color string (e.g. '#ff8844')
   */
  function setCrosshairStyle(style, color) {
    var el = document.getElementById('crosshair');
    if (!el) return;
    if (style !== _currentStyle) {
      if (style === 'circle') buildCircleChildren(el);
      else if (style === 'dot') buildDotChildren(el);
      else buildCrossChildren(el);
    }
    if (color) {
      el.style.setProperty('--ch-color', color);
    } else {
      el.style.removeProperty('--ch-color');
    }
  }

  /**
   * Set crosshair spread distance in pixels.
   */
  function setCrosshairSpread(px) {
    _currentSpreadPx = px;
    var el = document.getElementById('crosshair');
    if (el) {
      var effectivePx;
      if (_showAccuracy) {
        effectivePx = px;
      } else {
        // Circle keeps its static radius; cross/dot stay at 0
        effectivePx = (_currentStyle === 'circle') ? _circleRadius : 0;
      }
      el.style.setProperty('--spread', effectivePx + 'px');
    }
  }

  /**
   * Toggle crosshair dimmed state (used during reload).
   */
  function setCrosshairDimmed(dim) {
    var el = document.getElementById('crosshair');
    if (el) {
      el.classList.toggle('dimmed', !!dim);
    }
  }

  /**
   * Set crosshair spread based on sprint state.
   * Uses weapon's baseSpreadRad when standing, sprintSpreadRad when sprinting.
   * Called every frame by game modes.
   */
  window.sharedSetCrosshairBySprint = function (sprinting, baseSpreadRad, sprintSpreadRad) {
    if (typeof baseSpreadRad !== 'number') baseSpreadRad = 0;
    if (typeof sprintSpreadRad !== 'number') sprintSpreadRad = 0.012;
    var spread = sprinting ? sprintSpreadRad : baseSpreadRad;
    setCrosshairSpread(spreadRadToPx(spread));
  };

  // --- Scope / ADS System ---

  var _adsActive = false;
  var _adsHeld = false;       // tracks raw button state for immediate crosshair swap
  var _adsTransitionSpeed = 12;

  /* ── Base FOV ──
   * _defaultFOV used to be hardcoded to 75 and was never told about the player's Field
   * of View setting. ADS force-writes camera.fov toward it every frame and resetScopeADS()
   * slams camera.fov = _defaultFOV from seven call sites (mode start, round start, death,
   * respawn, hero switch) — so setting FOV to 100 snapped you straight back to 75 and the
   * slider did nothing. camera.fov now has ONE owner: menuNavigation writes the player's
   * setting through setDefaultFOV(), and ADS only ever applies a zoom on top of it.
   */
  var FOV_MIN = 50, FOV_MAX = 110, FOV_FALLBACK = 75;

  /**
   * The FOV contract. Exported, and the settings slider clamps through THIS — so the control
   * cannot disagree with the engine by construction, rather than by two files happening to
   * hold the same numbers. Returns FOV_FALLBACK for anything unparseable.
   */
  function clampFOV(n) {
    var v = parseFloat(n);
    if (!isFinite(v)) return FOV_FALLBACK;
    return Math.min(FOV_MAX, Math.max(FOV_MIN, v));
  }

  function readSavedFOV() {
    try {
      var raw = localStorage.getItem('fov');
      var n = parseFloat(raw);
      if (isFinite(n)) return clampFOV(n);
    } catch (e) {}
    return FOV_FALLBACK;
  }

  var _defaultFOV = readSavedFOV();
  var _adsFOV = _defaultFOV;

  /** The player's base FOV. Called by menuNavigation when the setting loads or changes. */
  function setDefaultFOV(fov) {
    var n = parseFloat(fov);
    if (!isFinite(n)) return;
    n = clampFOV(n);
    var wasAtDefault = Math.abs(_adsFOV - _defaultFOV) < 0.001;
    _defaultFOV = n;
    // Not mid-zoom => follow the new base immediately, so the slider is live.
    if (!_adsHeld && wasAtDefault) {
      _adsFOV = n;
      if (window.camera && window.camera.isPerspectiveCamera) {
        window.camera.fov = n;
        window.camera.updateProjectionMatrix();
      }
    }
  }

  function getDefaultFOV() { return _defaultFOV; }

  function lerpTo(current, target, speed, dt) {
    var diff = target - current;
    if (Math.abs(diff) < 1) return target;
    return current + diff * Math.min(1, speed * dt);
  }

  /**
   * Update scope/ADS state each frame.
   * @param {object} weapon — player's Weapon (has .scope or null)
   * @param {boolean} isADSHeld — is right-click held?
   * @param {number} dt — delta time in seconds
   * @returns {{ adsActive: boolean, spreadMultiplier: number }}
   */
  function updateScopeADS(weapon, isADSHeld, dt) {
    var noScope = { adsActive: false, spreadMultiplier: 1.0 };
    if (!weapon || !weapon.scope) {
      // No scope — reset to defaults
      if (_adsFOV !== _defaultFOV) {
        _adsFOV = _defaultFOV;
        if (window.camera) {
          window.camera.fov = _adsFOV;
          window.camera.updateProjectionMatrix();
        }
      }
      if (_adsHeld) {
        _adsHeld = false;
        _adsActive = false;
        // Restore primary crosshair config if we had an ADS config active
        if (_primaryConfig) {
          applyCrosshairConfig(_primaryConfig);
          _primaryConfig = null;
        }
        var el = document.getElementById('crosshair');
        if (el) el.style.opacity = String(_userOpacity);
      }
      return noScope;
    }

    var targetFOV = isADSHeld ? weapon.scope.zoomFOV : _defaultFOV;
    _adsFOV = lerpTo(_adsFOV, targetFOV, _adsTransitionSpeed, dt);

    // Determine active state (for spread multiplier — FOV lerp complete)
    if (isADSHeld && Math.abs(_adsFOV - weapon.scope.zoomFOV) < 1) {
      _adsActive = true;
    } else if (!isADSHeld && Math.abs(_adsFOV - _defaultFOV) < 1) {
      _adsActive = false;
    }

    // Apply FOV to camera — only when it actually changed, so the tick isn't stomping
    // camera.fov 60x/sec (which is what made an external FOV change impossible to hold).
    if (window.camera && window.camera.fov !== _adsFOV) {
      window.camera.fov = _adsFOV;
      window.camera.updateProjectionMatrix();
    }

    // ADS crosshair config swap — immediate on button press/release
    var wasHeld = _adsHeld;
    _adsHeld = !!isADSHeld;
    var heroId = (typeof window.getCurrentHeroId === 'function') ? window.getCurrentHeroId() : null;
    if (_adsHeld && !wasHeld) {
      // Button just pressed — swap to ADS crosshair immediately
      var adsConfig = resolveADSCrosshairConfig(heroId);
      if (adsConfig) {
        _primaryConfig = resolveCrosshairConfig(heroId);
        applyCrosshairConfig(adsConfig);
      }
    } else if (!_adsHeld && wasHeld) {
      // Button just released — restore primary immediately
      if (_primaryConfig) {
        applyCrosshairConfig(_primaryConfig);
        _primaryConfig = null;
      }
    }

    // Keep crosshair visible during ADS (respect user opacity)
    var el = document.getElementById('crosshair');
    if (el) el.style.opacity = String(_userOpacity);

    return {
      adsActive: _adsActive,
      spreadMultiplier: _adsActive ? (weapon.scope.spreadMultiplier || 1.0) : 1.0
    };
  }

  /**
   * Reset scope/ADS state. Called on hero switch, round end, death.
   */
  function resetScopeADS() {
    _adsActive = false;
    _adsHeld = false;
    _adsFOV = _defaultFOV;
    if (window.camera) {
      window.camera.fov = _defaultFOV;
      window.camera.updateProjectionMatrix();
    }
    // Restore primary crosshair config if ADS config was active
    if (_primaryConfig) {
      applyCrosshairConfig(_primaryConfig);
      _primaryConfig = null;
    }
    var el = document.getElementById('crosshair');
    if (el) el.style.opacity = String(_userOpacity);
  }

  /**
   * Return relative sensitivity multiplier based on current ADS zoom.
   * Scales as currentFOV / defaultFOV so mouse feel stays consistent on screen.
   * Returns 1.0 when not scoped.
   */
  function getADSSensMultiplier() {
    return _adsFOV / _defaultFOV;
  }

  // --- ADS Crosshair Config ---

  var _primaryConfig = null;  // saved primary config when ADS config is active

  function loadCrosshairADSGlobal() {
    try {
      var raw = localStorage.getItem('crosshair_ads_global');
      return raw ? JSON.parse(raw) : { copyPrimary: true };
    } catch (e) { return { copyPrimary: true }; }
  }

  function saveCrosshairADSGlobal(delta) {
    try { localStorage.setItem('crosshair_ads_global', JSON.stringify(delta || { copyPrimary: true })); } catch (e) {}
  }

  function loadCrosshairADSHero(heroId) {
    if (!heroId) return {};
    try {
      var raw = localStorage.getItem('crosshair_ads_' + heroId);
      return raw ? JSON.parse(raw) : {};
    } catch (e) { return {}; }
  }

  function saveCrosshairADSHero(heroId, delta) {
    if (!heroId) return;
    try { localStorage.setItem('crosshair_ads_' + heroId, JSON.stringify(delta || {})); } catch (e) {}
  }

  function resetCrosshairADSGlobal() {
    try { localStorage.removeItem('crosshair_ads_global'); } catch (e) {}
  }

  function resetCrosshairADSHero(heroId) {
    if (!heroId) return;
    try { localStorage.removeItem('crosshair_ads_' + heroId); } catch (e) {}
  }

  /**
   * Resolve ADS crosshair config: returns null if copyPrimary is true, otherwise
   * returns a merged config (primary + ADS global delta + ADS hero delta).
   */
  function resolveADSCrosshairConfig(heroId) {
    var adsGlobal = loadCrosshairADSGlobal();
    var adsHero = heroId ? loadCrosshairADSHero(heroId) : {};

    // Check copyPrimary — hero-level can override global
    var copyPrimary = adsGlobal.copyPrimary !== false;
    if (adsHero.copyPrimary !== undefined) copyPrimary = adsHero.copyPrimary !== false;
    if (copyPrimary) return null;

    // Start with primary resolved config as base
    var base = resolveCrosshairConfig(heroId);

    // Merge ADS global delta (skip copyPrimary key)
    for (var g in adsGlobal) {
      if (adsGlobal.hasOwnProperty(g) && g !== 'copyPrimary' && adsGlobal[g] !== undefined) {
        base[g] = adsGlobal[g];
      }
    }

    // Merge ADS hero delta (skip copyPrimary key)
    for (var h in adsHero) {
      if (adsHero.hasOwnProperty(h) && h !== 'copyPrimary' && adsHero[h] !== undefined) {
        base[h] = adsHero[h];
      }
    }

    return base;
  }

  // --- Expose ---
  window.ensureCrosshair = ensureCrosshair;
  window.setCrosshairSpread = setCrosshairSpread;
  window.setCrosshairDimmed = setCrosshairDimmed;
  window.setCrosshairStyle = setCrosshairStyle;
  window.updateScopeADS = updateScopeADS;
  window.resetScopeADS = resetScopeADS;
  window.getADSSensMultiplier = getADSSensMultiplier;
  window.setDefaultFOV = setDefaultFOV;
  window.getDefaultFOV = getDefaultFOV;

  // Crosshair customization API
  window.CROSSHAIR_DEFAULTS = CROSSHAIR_DEFAULTS;
  window.loadCrosshairGlobal = loadCrosshairGlobal;
  window.saveCrosshairGlobal = saveCrosshairGlobal;
  window.loadCrosshairHero = loadCrosshairHero;
  window.saveCrosshairHero = saveCrosshairHero;
  window.resetCrosshairGlobal = resetCrosshairGlobal;
  window.resetCrosshairHero = resetCrosshairHero;
  window.resolveCrosshairConfig = resolveCrosshairConfig;
  window.applyCrosshairConfig = applyCrosshairConfig;

  // ADS crosshair API
  window.loadCrosshairADSGlobal = loadCrosshairADSGlobal;
  window.saveCrosshairADSGlobal = saveCrosshairADSGlobal;
  window.loadCrosshairADSHero = loadCrosshairADSHero;
  window.saveCrosshairADSHero = saveCrosshairADSHero;
  window.resetCrosshairADSGlobal = resetCrosshairADSGlobal;
  window.resetCrosshairADSHero = resetCrosshairADSHero;
  window.resolveADSCrosshairConfig = resolveADSCrosshairConfig;

  // The FOV contract. crosshair.js owns camera.fov (see setDefaultFOV above); menuNavigation
  // builds the slider from these and clamps through clampFOV, so the control cannot drift
  // out of step with the engine.
  window.FOV_MIN = FOV_MIN;
  window.FOV_MAX = FOV_MAX;
  window.FOV_FALLBACK = FOV_FALLBACK;
  window.clampFOV = clampFOV;

})();
