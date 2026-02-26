/**
 * vfxRegistry.js — Centralized VFX lifecycle tracker
 *
 * PURPOSE: Prevents orphaned visual effects (tracers, burst particles, ability beams,
 * DOM overlays) when game transitions happen mid-animation. All RAF-based visual
 * effects register with this module, and vfxCleanupAll() force-cancels everything.
 *
 * EXPORTS (window):
 *   vfxStartRAF(cleanupFn) — register a new RAF chain, returns key
 *   vfxRAFStep(key, rafId) — store the latest RAF handle for a chain
 *   vfxEndRAF(key)         — mark natural completion (unregister)
 *   vfxTrackOverlay(elementId) — register a DOM overlay for cleanup
 *   vfxCleanupAll()        — cancel all RAF chains + remove all tracked overlays
 *
 * DEPENDENCIES: None
 */

(function () {

  var _nextKey = 1;

  // Active RAF chains: { key: { rafId: number, cleanupFn: function } }
  var _rafChains = {};

  // Tracked DOM overlay element IDs
  var _overlayIds = {};

  /**
   * Register a new RAF chain. Returns a key used to track it.
   * @param {Function} cleanupFn — called during force-cleanup to remove meshes/materials
   * @returns {number} key
   */
  function vfxStartRAF(cleanupFn) {
    var key = _nextKey++;
    _rafChains[key] = { rafId: 0, cleanupFn: cleanupFn || null };
    return key;
  }

  /**
   * Store the latest requestAnimationFrame handle for a chain.
   * Called each frame so we can cancel the most recent RAF.
   * @param {number} key
   * @param {number} rafId — return value of requestAnimationFrame()
   */
  function vfxRAFStep(key, rafId) {
    if (_rafChains[key]) {
      _rafChains[key].rafId = rafId;
    }
  }

  /**
   * Mark a RAF chain as naturally completed (animation finished on its own).
   * @param {number} key
   */
  function vfxEndRAF(key) {
    delete _rafChains[key];
  }

  /**
   * Register a DOM overlay element ID for cleanup.
   * @param {string} elementId
   */
  function vfxTrackOverlay(elementId) {
    _overlayIds[elementId] = true;
  }

  /**
   * Force-cleanup all tracked VFX:
   * 1. Cancel all active RAF chains (calling their cleanup functions)
   * 2. Remove all tracked DOM overlay elements
   */
  function vfxCleanupAll() {
    // Cancel all RAF chains
    var keys = Object.keys(_rafChains);
    for (var i = 0; i < keys.length; i++) {
      var entry = _rafChains[keys[i]];
      if (entry.rafId) {
        try { cancelAnimationFrame(entry.rafId); } catch (e) {}
      }
      if (entry.cleanupFn) {
        try { entry.cleanupFn(); } catch (e) {}
      }
    }
    _rafChains = {};

    // Remove all tracked DOM overlays
    var overlayKeys = Object.keys(_overlayIds);
    for (var j = 0; j < overlayKeys.length; j++) {
      var el = document.getElementById(overlayKeys[j]);
      if (el && el.parentNode) {
        el.parentNode.removeChild(el);
      }
    }
    _overlayIds = {};
  }

  window.vfxStartRAF = vfxStartRAF;
  window.vfxRAFStep = vfxRAFStep;
  window.vfxEndRAF = vfxEndRAF;
  window.vfxTrackOverlay = vfxTrackOverlay;
  window.vfxCleanupAll = vfxCleanupAll;

})();
