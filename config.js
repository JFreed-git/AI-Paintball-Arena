/**
 * config.js — Cross-system shared constants
 *
 * PURPOSE: Single source of truth for timing and game-flow constants that are
 * referenced by multiple systems/modes. Constants that belong to a specific
 * system (e.g. GRAVITY in physics.js, SNAPSHOT_RATE in modeFFA.js) stay in
 * that system's file.
 *
 * EXPORTS (window):
 *   GAME_CONFIG — frozen object with shared constants
 *   registerHitCandidateProvider(fn) — register a mode's hit-candidate provider
 *   unregisterHitCandidateProvider(fn) — unregister a provider
 *   getAllHitCandidates(excludeEntity, team) — returns [{entity, id, team}] from all providers
 *
 * DEPENDENCIES: None (loads first)
 *
 * CONSUMED BY:
 *   roundFlow.js — ROUND_BANNER_MS, COUNTDOWN_SECONDS
 *   heroSelectUI.js — HERO_SELECT_SECONDS
 *
 * TODO (future):
 *   - Could be loaded from a JSON file for external editor support
 *   - May add difficulty presets here (Easy/Medium/Hard reaction times, aim error)
 */

(function () {

  var GAME_CONFIG = {

    // --- Round Flow ---
    ROUND_BANNER_MS: 1200,               // ms to display round result banners
    COUNTDOWN_SECONDS: 3,                // default countdown duration (3-2-1-GO)

    // --- Hero Selection ---
    HERO_SELECT_SECONDS: 15,             // seconds for pre-round hero selection

    // --- Combat ---
    SHOT_DELAY_AFTER_COUNTDOWN: 300,     // ms grace period before firing after countdown
  };

  // Freeze to prevent accidental mutation
  Object.freeze(GAME_CONFIG);

  window.GAME_CONFIG = GAME_CONFIG;

  // ── Default-map sentinel (task 116, 109/F4) ──────────────────────
  // THE one owner of the "no map file — build the built-in arena in code" map id. It was hand-copied
  // across modeFFA (the `mapName !== …` fetch-skip branches), menuNavigation (defaults + the map
  // dropdown's default <option value>), and devApp — one typo desynced the fetch-skip logic. Every
  // consumer now reads window.DEFAULT_MAP_ID; nobody re-writes the literal. config.js loads first, so
  // it is defined before any consumer runs. (validate.js derives the coverage map-universe from this
  // owner, not from a literal copied into modeFFA.)
  window.DEFAULT_MAP_ID = '__default__';

  // ── Hostility predicate (task 108, absorbs 109/F2) ───────────────
  // The ONE rule for "are these two hostile?", so no provider or damage path re-derives it
  // (they used to, inconsistently — the ffa provider gated on TDM, the drone provider did not).
  // Two entities are hostile UNLESS we're in a team mode and they share a real (non-zero) team.
  // FFA / arena / training carry team 0 for everyone, so everyone is hostile there — unchanged
  // behaviour. Only 'tdm' is team-based today; extend HERE if another mode becomes team-based.
  window.areHostile = function (shooterTeam, targetTeam, mode) {
    if (mode === 'tdm' && shooterTeam && targetTeam && shooterTeam === targetTeam) return false;
    return true;
  };

  // ── Hit Candidate Provider Registry ──────────────────────────────
  // Each game mode registers a provider that returns hittable entities.
  // getAllHitCandidates() concatenates results from all active providers.
  //
  // Provider signature: function(excludeEntity, team) → [{ entity, id, team }]
  //   entity — hittable object with .alive, .position, .getHitSegments(), .takeDamage()
  //   id     — string for kill attribution (socket ID, "bot_0", "target_3", etc.)
  //   team   — number (0 = no team). DERIVED from the shooter entity if the caller omits it
  //            (see getAllHitCandidates) so a source can't friendly-fire by forgetting the arg.

  var _hitCandidateProviders = [];

  window.registerHitCandidateProvider = function (fn) {
    if (typeof fn === 'function' && _hitCandidateProviders.indexOf(fn) === -1) {
      _hitCandidateProviders.push(fn);
    }
  };

  window.unregisterHitCandidateProvider = function (fn) {
    var idx = _hitCandidateProviders.indexOf(fn);
    if (idx !== -1) _hitCandidateProviders.splice(idx, 1);
  };

  // The registry is duck-typed, so a provider that emits the wrong field name (e.g. `playerId`
  // instead of `id`) silently yields undefined ids at every consumer instead of failing. That
  // has now happened twice. Warn once per offending provider rather than letting it go quiet.
  var _warnedProviders = [];

  function _validateBatch(batch, providerIdx) {
    if (_warnedProviders.indexOf(providerIdx) !== -1) return;
    for (var i = 0; i < batch.length; i++) {
      var c = batch[i];
      var bad = !c || !c.entity || typeof c.id === 'undefined';
      if (bad) {
        _warnedProviders.push(providerIdx);
        console.warn(
          '[hit-registry] provider #' + providerIdx + ' returned an entry that does not match the ' +
          'contract { entity, id, team } — consumers read `.id`, so kill attribution and team ' +
          'filtering will silently break for it.', c
        );
        return;
      }
    }
  }

  window.getAllHitCandidates = function (excludeEntity, team) {
    // HALF 1 of the central damage seam (task 108): derive the shooter's team from the shooter
    // ENTITY when the caller omits it, so friendly-fire filtering can't be lost by forgetting the
    // arg. `_team` is stamped on every player/pilot entity each frame (modeFFA Phase 1c). A caller
    // that passes a truthy team still wins (belt-and-suspenders for the explicit 102/107 args).
    var effTeam = team || (excludeEntity && typeof excludeEntity._team === 'number' ? excludeEntity._team : 0) || 0;
    var results = [];
    for (var i = 0; i < _hitCandidateProviders.length; i++) {
      var batch = _hitCandidateProviders[i](excludeEntity, effTeam);
      if (batch) {
        _validateBatch(batch, i);
        for (var j = 0; j < batch.length; j++) results.push(batch[j]);
      }
    }
    return results;
  };

})();
