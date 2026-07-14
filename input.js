/**
 * input.js — Keyboard/mouse input, pointer lock, and the gameplay-input gate
 *
 * PURPOSE: Captures WASD movement, mouse look, sprint, reload, jump, and fire inputs.
 *          Owns three things nothing else may duplicate:
 *            1. isGameplayInputLive() — the single answer to "should input drive the
 *               player right now?". Overlays consult it; they do not invent their own flag.
 *            2. resetInputState()     — the single way to flush held input.
 *            3. requestGameplayPointerLock() — the single pointer-lock acquirer for GAMEPLAY.
 *            4. safeRequestPointerLock(el)  — the single SAFE way to ask for a lock on ANY
 *               element, in any context (editor, overlays). It does not decide whether the
 *               lock is appropriate; it only stops a refusal from escaping. Nothing in this
 *               repo may call el.requestPointerLock() directly — a refusal is an uncaught
 *               error inside whatever tick asked for it (task 081).
 *          Keybindings are data-driven via a three-tier layered keymap (see below).
 *
 * EXPORTS (window):
 *   Input gate:   isGameplayInputLive, resetInputState, setGameplayInputBlocked,
 *                 requestGameplayPointerLock, safeRequestPointerLock
 *   Input state:  getInputState, resetCameraToDefaults
 *   Key labels:   codeToLabel, codesForAction, getKeyLabelForAction
 *   Keymap:       getKeymap, resolveKeymap, applyResolvedKeymap,
 *                 loadGlobalKeymap, saveGlobalKeymap,
 *                 loadHeroKeymapOverrides, saveHeroKeymapOverrides,
 *                 setGlobalKeyBinding, setHeroKeyBinding,
 *                 resetGlobalKeymap, resetHeroKeymap
 * EXPORTS (bare global): bindPlayerControls, DEFAULT_CAMERA_POS
 *
 * DEPENDENCIES: THREE (r128), camera/renderer globals (game.js),
 *               mouseSensitivity (menuNavigation.js),
 *               isSettingsOpen/toggleSettingsOverlay (menuNavigation.js),
 *               getADSSensMultiplier (crosshair.js),
 *               updateFFAScoreboard (ffaScoreboard.js),
 *               showOnlyMenu/setHUDVisible (menuNavigation.js), `mouse` global
 */

// Camera defaults and reset live with player controls
const DEFAULT_CAMERA_POS = new THREE.Vector3(0, (typeof GROUND_Y !== 'undefined' ? GROUND_Y : -1) + (typeof EYE_HEIGHT !== 'undefined' ? EYE_HEIGHT : 2.0), 5);
const DEFAULT_CAMERA_YAW = 0;   // facing -Z
const DEFAULT_CAMERA_PITCH = 0; // level
function resetCameraToDefaults() {
  if (typeof camera === 'undefined' || !camera) return;
  camera.position.copy(DEFAULT_CAMERA_POS);
  camera.rotation.order = 'YXZ';
  camera.rotation.x = DEFAULT_CAMERA_PITCH;
  camera.rotation.y = DEFAULT_CAMERA_YAW;
  camera.rotation.z = 0;
  camera.up.set(0, 1, 0);
}

/* ── Data-driven keymap ── */
var _defaultKeymap = {
  // Mouse buttons
  'Mouse0':     { action: 'fireDown',      type: 'toggle' },
  'Mouse2':     { action: 'secondaryDown', type: 'toggle' },
  // Movement (axis values)
  'KeyW':       { action: 'moveZ',    value: 1 },
  'KeyS':       { action: 'moveZ',    value: -1 },
  'KeyA':       { action: 'moveX',    value: -1 },
  'KeyD':       { action: 'moveX',    value: 1 },
  // Toggles (true while held)
  'ShiftLeft':  { action: 'sprint',   type: 'toggle' },
  'ShiftRight': { action: 'sprint',   type: 'toggle' },
  // One-shots (true once, cleared after read)
  'Space':      { action: 'jump',     type: 'oneShot' },
  'KeyR':       { action: 'reloadPressed', type: 'oneShot' },
  'KeyV':       { action: 'meleePressed',  type: 'oneShot' },
  // Abilities (fire once per keypress)
  'KeyQ':       { action: 'ability1', type: 'oneShot' },
  'KeyE':       { action: 'ability2', type: 'oneShot' },
  'KeyF':       { action: 'ability3', type: 'oneShot' },
  'KeyC':       { action: 'ability4', type: 'oneShot' }
};
var _keymap = JSON.parse(JSON.stringify(_defaultKeymap));

// Track which axis keys are currently held, for correct release behavior
// e.g. if W and S are both held, moveZ should be 0; releasing W should set moveZ = -1
var _heldAxisKeys = {}; // { 'KeyW': true, 'KeyS': true, ... }

/* Paintball input state (inputs live here; physics elsewhere) */
const INPUT_STATE = { fireDown: false, secondaryDown: false, sprint: false, reloadPressed: false, jump: false, jumpHeld: false, meleePressed: false, ability1: false, ability2: false, ability3: false, ability4: false, moveX: 0, moveZ: 0 };

/* ── Input ownership: one predicate, one reset ──
 * Every overlay, menu, tick and key handler asks isGameplayInputLive() instead of
 * assembling its own combination of flags. Adding a new blocking overlay means
 * registering a block here — not inventing another boolean elsewhere.
 */
var _inputBlocks = {}; // { reason: true } — explicit blocks registered by overlays

function isGameplayInputLive() {
  // Input is only live while a game mode is running.
  var modeActive = !!(window.trainingRangeActive || window.ffaActive || window._splitScreenActive);
  if (!modeActive) return false;
  // ...and nothing is covering the screen or eating keys.
  if (window.editorActive) return false;
  if (window._heroSelectOpen) return false;
  if (window.devConsoleOpen) return false;
  if (window._roundTransition) return false;
  if (typeof window.isSettingsOpen === 'function' && window.isSettingsOpen()) return false;
  for (var reason in _inputBlocks) {
    if (_inputBlocks[reason]) return false;
  }
  return true;
}

/**
 * Register/clear an explicit input block. Overlays that aren't covered by the flags
 * above call this instead of adding a new global boolean.
 * Blocking also flushes held input, so a key held as the overlay opens can't latch.
 */
function setGameplayInputBlocked(reason, blocked) {
  if (!reason) return;
  if (blocked) {
    _inputBlocks[reason] = true;
    resetInputState();
  } else {
    delete _inputBlocks[reason];
  }
}

/**
 * Zero ALL input. Iterates INPUT_STATE rather than an enumerated list, so it can't
 * drift out of date as fields are added (the old svResetKeys reset only 9 of 13).
 * Idempotent — safe to call at any time.
 */
function resetInputState() {
  _heldAxisKeys = {};
  for (var k in INPUT_STATE) {
    if (typeof INPUT_STATE[k] === 'number') INPUT_STATE[k] = 0;
    else INPUT_STATE[k] = false;
  }
}

// Recompute an axis value from all currently held keys for that axis
function recomputeAxis(axisAction) {
  var sum = 0;
  for (var code in _heldAxisKeys) {
    if (!_heldAxisKeys[code]) continue;
    var binding = _keymap[code];
    if (binding && binding.action === axisAction && binding.value !== undefined) {
      sum += binding.value;
    }
  }
  // Clamp to -1..1
  INPUT_STATE[axisAction] = Math.max(-1, Math.min(1, sum));
}

// Mouse button state — routed through keymap for rebindable mouse buttons
function onMouseDownGeneric(e) { applyKeyDown('Mouse' + e.button); }
function onMouseUpGeneric(e) { applyKeyUp('Mouse' + e.button); }

/**
 * The single point where a game-mode tick consumes input (modeFFA.js:1343,
 * modeTraining.js). One-shot actions are consumed (cleared) on read.
 *
 * Gating HERE as well as in the key handlers is deliberate belt-and-braces. The keydown
 * gate stops NEW presses while an overlay is up, but a key already HELD when the overlay
 * opens is still latched in INPUT_STATE — so without this, opening the settings menu while
 * holding fire would keep the player shooting. Returning a neutral snapshot means the tick
 * cannot act on stale input no matter which path opened the overlay.
 *
 * This returns a neutral COPY and does not clear the live INPUT_STATE, so a key-up that
 * arrives while an overlay is open still resolves normally.
 *
 * It deliberately makes NO promise that held input "resumes" when the overlay closes.
 * Overlay-open also runs setGameplayInputBlocked(reason, true) -> resetInputState(), which
 * flushes held keys on purpose so a key down as the overlay opens cannot latch. Flushing
 * and resuming are mutually exclusive, and the flush is the one we want: an earlier version
 * of this comment claimed both, and a test was written that faithfully encoded the
 * impossible half. The guarantee is "input goes neutral while an overlay is up" — nothing
 * about what survives it.
 */
function neutralInputState() {
  var out = {};
  for (var k in INPUT_STATE) out[k] = (typeof INPUT_STATE[k] === 'number') ? 0 : false;
  return out;
}

function getInputState() {
  if (!isGameplayInputLive()) return neutralInputState();

  const out = { ...INPUT_STATE };
  if (INPUT_STATE.reloadPressed) {
    out.reloadPressed = true;
    INPUT_STATE.reloadPressed = false;
  }
  if (INPUT_STATE.jump) {
    out.jump = true;
    INPUT_STATE.jump = false;
  }
  if (INPUT_STATE.meleePressed) {
    out.meleePressed = true;
    INPUT_STATE.meleePressed = false;
  }
  if (INPUT_STATE.ability1) { out.ability1 = true; INPUT_STATE.ability1 = false; }
  if (INPUT_STATE.ability2) { out.ability2 = true; INPUT_STATE.ability2 = false; }
  if (INPUT_STATE.ability3) { out.ability3 = true; INPUT_STATE.ability3 = false; }
  if (INPUT_STATE.ability4) { out.ability4 = true; INPUT_STATE.ability4 = false; }
  return out;
}
// Expose to paintball mode
window.getInputState = getInputState;

/**
 * The ONE pointer-lock owner. Every re-lock in the codebase routes through this —
 * previously five call sites each hand-rolled their own guard, which is how the game
 * ended up grabbing the cursor on the main menu with no match running.
 * Also swallows the rejection browsers throw when a lock is requested too soon after
 * a user-initiated Escape exit.
 */
/**
 * The ONE safe way to ask for a pointer lock, on ANY element, in ANY context — gameplay, the
 * settings overlay, the map editor. It answers exactly one question: "ask for the lock without
 * letting a refusal escape." It deliberately does NOT decide whether the lock is appropriate;
 * that is the caller's business (see requestGameplayPointerLock for the gameplay answer).
 *
 * requestPointerLock can fail two DIFFERENT ways and both have to be swallowed, or a refused
 * lock becomes an uncaught error that kills whatever tick called it:
 *   - SYNCHRONOUS throw (WrongDocumentError in a detached/headless document, SecurityError
 *     without a user gesture) — observed in headless Chrome;
 *   - a REJECTED PROMISE (newer Chrome, e.g. requesting too soon after a user Escape).
 * Failing to lock is never fatal: clicking the canvas re-acquires it.
 *
 * This exists because the guard used to live only inside the gameplay acquirer, and seven raw
 * `el.requestPointerLock()` calls — three of them in modeFFA, the mode people actually play —
 * were left holding an unguarded promise. The comment naming that exact failure mode was sitting
 * ten lines above them the whole time. Guard the CLASS, not the instance you happened to hit.
 */
function safeRequestPointerLock(el) {
  if (!el || typeof el.requestPointerLock !== 'function') return;
  if (document.pointerLockElement === el) return; // already locked
  try {
    var p = el.requestPointerLock();
    if (p && typeof p.catch === 'function') p.catch(function () {});
  } catch (e) { /* refused — not fatal */ }
}

function requestGameplayPointerLock() {
  if (window._splitViewMode) return;      // parent overlay owns the lock
  if (!isGameplayInputLive()) return;     // no match, or an overlay is up
  var canvas = (typeof renderer !== 'undefined' && renderer) ? renderer.domElement : null;
  safeRequestPointerLock(canvas);
}

function bindPlayerControls(renderer) {
  // Window and renderer-level listeners
  window.addEventListener('resize', onWindowResize);
  if (renderer && renderer.domElement) {
    renderer.domElement.addEventListener('mousemove', onMouseMove);
    // Additional input hooks for Paintball mode
    renderer.domElement.addEventListener('mousedown', onMouseDownGeneric);
    renderer.domElement.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    // Click canvas to acquire pointer lock when a game mode is active
    renderer.domElement.addEventListener('click', requestGameplayPointerLock);
  }

  // mouseup is bound to the WINDOW, not the canvas: a button released over an overlay
  // (or outside the window) never reaches the canvas, which used to latch fireDown on
  // permanently — an unkillable auto-fire.
  window.addEventListener('mouseup', onMouseUpGeneric);

  // Losing focus never delivers the keyup, so held keys used to stay latched: alt-tab
  // while holding W and the player walked into a wall forever.
  window.addEventListener('blur', resetInputState);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') resetInputState();
  });

  // Global listeners
  document.addEventListener('pointerlockchange', onPointerLockChange);
  document.addEventListener('keydown', onGlobalKeyDown);
  document.addEventListener('keyup', onGlobalKeyUp);
}

function onMouseMove(event) {
  if (window._splitScreenActive) return; // iframes handle their own mouse via postMessage

  // The SINGLE predicate. This used to be a private four-boolean copy that agreed with
  // isGameplayInputLive() on two of them and silently disagreed on devConsoleOpen,
  // _roundTransition, editorActive and every setGameplayInputBlocked() block. The visible
  // consequence: #devConsole is a small centred panel with no backdrop, so moving the mouse
  // toward a console button ROTATED THE CAMERA BEHIND IT. The settings overlay escaped that
  // only because #settingsOverlay happens to be position:fixed inset:0 — CSS was doing the
  // work the predicate was supposed to do.
  if (!isGameplayInputLive()) return;

  // Camera-specific, and deliberately NOT folded into isGameplayInputLive(): this blocks
  // camera rotation only, while input as a whole stays live.
  if (window._blockCameraRotation) return;

  // Raycasting mouse coords (kept for completeness)
  mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
  mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;

  // Camera rotation based on mouse movement and sensitivity
  const movementX = event.movementX || 0;
  const movementY = event.movementY || 0;

  const base = 0.002;
  const adsMult = (typeof window.getADSSensMultiplier === 'function') ? window.getADSSensMultiplier() : 1.0;
  const factor = base * mouseSensitivity * adsMult;

  camera.rotation.y -= movementX * factor;
  camera.rotation.x -= movementY * factor;

  // Limit vertical rotation and prevent roll
  const maxPitch = Math.PI / 2 - 0.004; // allow ~±89.6°
  camera.rotation.x = Math.max(-maxPitch, Math.min(maxPitch, camera.rotation.x));
  camera.rotation.z = 0;
}


function onWindowResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

/**
 * The ONE owner of "the player asked to pause".
 *
 * ESC has two entry points and we do not get to choose which one fires:
 *  - the Escape keydown (onGlobalKeyDown), and
 *  - pointerlockchange, because the browser exits pointer lock on Escape itself.
 *
 * Measured in a real pointer-locked Chrome, BOTH fire, in this order:
 *   pointerlockchange(locked) -> keydown:Escape -> pointerlockchange(UNLOCKED)
 * (An earlier review of this file claimed Chrome swallows the Escape keydown and that ESC
 * therefore ejected you from the match. That was a hypothesis; it was tested and REFUTED.
 * Do not reintroduce it — the browser does deliver the keydown.)
 *
 * The bug was never a missing event, it was two handlers disagreeing: keydown opened the
 * settings overlay while pointerlockchange treated "unlocked" as "leave the match". They
 * only produced the right outcome because keydown happens to land first. Behaviour that
 * depends on event ordering is correct by luck, not by construction.
 *
 * Both entry points now funnel here, so the outcome is identical whichever one arrives.
 */
function handleEscapeRequest() {
  var settingsOpen = (typeof window.isSettingsOpen === 'function') && window.isSettingsOpen();
  var modeActive = !!(window.trainingRangeActive || window.ffaActive || window._splitScreenActive);

  // With no match running there is nothing to pause. Without this, ESC on the main menu
  // opened the in-game settings overlay ON TOP of the menu, and closing it grabbed pointer
  // lock with no game running — cursor gone, menu unclickable.
  if (!modeActive && !settingsOpen) return;

  // Another overlay already owns the screen: ESC must not stack Settings on top of it.
  // These guards live HERE, in the owner, and not in one of the two callers. They used to sit
  // only in onPointerLockChange — and every one of these states RELEASES pointer lock when it
  // opens, so that path never runs in them and the keydown path (which had no guards at all)
  // was the only one that did. ESC on the FFA hero-select grid opened Settings over the grid,
  // and Resume then grabbed pointer lock, leaving the player unable to click a hero card.
  // A predicate duplicated into one of two callers is not a funnel; it is a coin flip on
  // which door you came through.
  if (window._heroSelectOpen) return;
  if (window._roundTransition) return;
  if (window.devConsoleOpen) return;

  // Never leave the match: ESC pauses into the settings overlay.
  if (typeof window.toggleSettingsOverlay === 'function') {
    window.toggleSettingsOverlay();
    return;
  }
  // Fallback only for entry points that never loaded menuNavigation.js (e.g. dev harnesses).
  if (window.ffaActive) {
    try { if (typeof stopFFAInternal === 'function') stopFFAInternal(); } catch (e) {}
  } else if (window.trainingRangeActive) {
    try { if (typeof stopTrainingRangeInternal === 'function') stopTrainingRangeInternal(); } catch (e) {}
  }
  if (typeof showOnlyMenu === 'function') showOnlyMenu('mainMenu');
  if (typeof setHUDVisible === 'function') setHUDVisible(false);
}

function onPointerLockChange() {
  if (window._splitViewMode) return;      // iframe: parent overlay manages lock
  if (window._splitScreenActive) return;  // parent: devSplitScreen manages its own lifecycle

  const canvas = (typeof renderer !== 'undefined' && renderer) ? renderer.domElement : null;
  const locked = document.pointerLockElement === canvas;
  if (locked) return;

  // Whatever caused the unlock, the keys held at that moment will never see a keyup.
  resetInputState();

  // This ONE guard cannot move into handleEscapeRequest, and the asymmetry is the point:
  // here, "settings is open" means the settings overlay ITSELF released the lock when it
  // opened — so this unlock is not an ESC press and must be ignored. In the owner, "settings
  // is open" means the exact opposite: ESC should CLOSE it. Same condition, opposite verdict,
  // so it belongs to the caller that has to interpret the EVENT.
  if (typeof window.isSettingsOpen === 'function' && window.isSettingsOpen()) return;

  // The hero-select / round-transition / dev-console guards used to live here. They now live
  // in handleEscapeRequest, the owner — see the note there.
  //
  // This mode check stays: it is not about overlays, it is about which modes the
  // "unlock means the user pressed ESC" heuristic applies to at all. Split-screen is excluded
  // because devSplitScreen.js owns its own input.
  if (!(window.ffaActive || window.trainingRangeActive)) return;

  // Focused + visible => the user pressed Escape. Otherwise (alt-tab) just leave the
  // lock released; clicking the canvas re-acquires it.
  const focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
  const visible = typeof document.visibilityState === 'string' ? (document.visibilityState === 'visible') : true;
  if (!focused || !visible) return;

  handleEscapeRequest();
}

/**
 * Apply a keydown event code via the keymap.
 * Shared by onGlobalKeyDown and svKeyDown.
 */
function applyKeyDown(code) {
  var binding = _keymap[code];
  if (!binding) return false;

  if (binding.value !== undefined) {
    // Axis input — track held state and recompute
    _heldAxisKeys[code] = true;
    recomputeAxis(binding.action);
  } else {
    INPUT_STATE[binding.action] = true;
  }
  // Track physical held state for jump (separate from one-shot)
  if (binding.action === 'jump') INPUT_STATE.jumpHeld = true;
  return true;
}

/**
 * Apply a keyup event code via the keymap.
 * Shared by onGlobalKeyUp and svKeyUp.
 */
function applyKeyUp(code) {
  var binding = _keymap[code];
  if (!binding) return false;

  if (binding.value !== undefined) {
    // Axis release — remove from held set and recompute
    delete _heldAxisKeys[code];
    recomputeAxis(binding.action);
  } else if (binding.type !== 'oneShot') {
    INPUT_STATE[binding.action] = false;
  }
  // Track physical held state for jump (separate from one-shot)
  if (binding.action === 'jump') INPUT_STATE.jumpHeld = false;
  return true;
}

function onGlobalKeyDown(e) {
  if (window.editorActive) return;
  if (window._splitViewMode) {
    // Forward ESC to parent so it can stop split screen when cursor not locked
    if (e.key === 'Escape') {
      window.parent.postMessage({ type: 'svEscape' }, '*');
    }
    return; // iframe: parent forwards all other input via postMessage
  }
  if (window._splitScreenActive) return; // parent: devSplitScreen.js handles all input

  // Non-remappable: ESC. Routed through the single owner shared with onPointerLockChange.
  // Not gated on isGameplayInputLive() — ESC is how you get OUT of a blocking overlay.
  if (e.key === 'Escape') {
    handleEscapeRequest();
    return;
  }

  // Non-remappable: Tab (scoreboard)
  if (e.code === 'Tab') {
    e.preventDefault();
    var hasRoom = window._lobbyState && window._lobbyState.roomId;
    if (window.ffaActive || hasRoom) {
      var sb = document.getElementById('scoreboardOverlay');
      if (sb) sb.classList.remove('hidden');
      if (typeof window.updateFFAScoreboard === 'function') window.updateFFAScoreboard();
    }
    return;
  }

  // OS key auto-repeat re-fires keydown ~30x/sec while a key is held. Without this,
  // a held ability key re-arms its one-shot every repeat and re-casts the moment the
  // cooldown allows — "fire once per keypress" was never actually true.
  if (e.repeat) return;

  // The single gate: no gameplay input while a menu or overlay owns the screen.
  if (!isGameplayInputLive()) return;

  applyKeyDown(e.code);
}

function onGlobalKeyUp(e) {
  if (window.editorActive) return;
  if (window._splitViewMode) return;
  if (window._splitScreenActive) return;

  // Non-remappable: Tab release
  if (e.code === 'Tab') {
    var sb = document.getElementById('scoreboardOverlay');
    if (sb) sb.classList.add('hidden');
    return;
  }

  // Deliberately NOT gated on isGameplayInputLive(): a key-up can only ever CLEAR state,
  // and refusing to process it is exactly how keys latch. If the key-down was blocked,
  // this is a harmless no-op.
  applyKeyUp(e.code);
}

/* ── SplitView input forwarding (postMessage from parent overlay) ── */
window.addEventListener('message', function (evt) {
  if (!window._splitViewMode) return;
  var d = evt.data;
  if (!d || !d.type) return;

  switch (d.type) {
    case 'svMouseMove': {
      if (window._blockCameraRotation) break;
      var base = 0.002;
      var adsMult = (typeof window.getADSSensMultiplier === 'function') ? window.getADSSensMultiplier() : 1.0;
      var factor = base * mouseSensitivity * adsMult;
      camera.rotation.y -= d.movementX * factor;
      camera.rotation.x -= d.movementY * factor;
      var maxPitch = Math.PI / 2 - 0.004;
      camera.rotation.x = Math.max(-maxPitch, Math.min(maxPitch, camera.rotation.x));
      camera.rotation.z = 0;
      break;
    }
    case 'svMouseDown':
      applyKeyDown('Mouse' + d.button);
      break;
    case 'svMouseUp':
      applyKeyUp('Mouse' + d.button);
      break;
    case 'svKeyDown':
      // Non-remappable: Tab
      if (d.code === 'Tab') {
        var hasRoom = window._lobbyState && window._lobbyState.roomId;
        if (window.ffaActive || hasRoom) {
          var sb = document.getElementById('scoreboardOverlay');
          if (sb) sb.classList.remove('hidden');
          if (typeof window.updateFFAScoreboard === 'function') window.updateFFAScoreboard();
        }
        break;
      }
      applyKeyDown(d.code);
      break;
    case 'svKeyUp':
      // Non-remappable: Tab
      if (d.code === 'Tab') {
        var sb = document.getElementById('scoreboardOverlay');
        if (sb) sb.classList.add('hidden');
        break;
      }
      applyKeyUp(d.code);
      break;
    case 'svResetKeys':
      // Was an enumerated list that reset 9 of 13 fields (jump/jumpHeld/reloadPressed/
      // meleePressed leaked through). Shares the one reset now, so it can't drift again.
      resetInputState();
      break;
  }
});

/* ── Keymap API ──
 * NOTE: the old flat keymap API (setKeyBinding / resetKeymap / loadKeymapForHero /
 * saveKeymapForHero / getDefaultKeymap) was deleted here. It was superseded by the
 * three-tier layered API below and had ZERO callers repo-wide — and one of the corpses,
 * saveKeymapForHero(), wrote a FULLY RESOLVED keymap into the `keymap_<heroId>` slot
 * that resolveKeymap() reads as a SPARSE DELTA, which would have permanently pinned a
 * hero's bindings against every future global override.
 */
window.getKeymap = function () { return _keymap; };

/* ── Key labels (single source of truth) ──
 * The HUD, the hero cards and the settings editor all used to hardcode "ability1 = Q".
 * They now ask the live keymap, so a rebind is reflected everywhere instead of the HUD
 * telling the player to press a key that does nothing.
 */
/**
 * NOTE THE NAME. This must NOT be called codeToLabel().
 *
 * input.js is not wrapped in an IIFE, so a top-level `function codeToLabel` here is a bare
 * global — and menuNavigation.js declares its OWN global `function codeToLabel` (:1585) and
 * loads AFTER us (index.html:282 vs :294). Its declaration silently overwrote ours,
 * including the window.codeToLabel we thought we were exporting. getKeyLabelForAction()
 * resolves the global at call time, so the HUD's key labels were actually coming from
 * menuNavigation's copy — decided purely by script order, and it would have flipped the
 * moment anyone reordered the tags or deleted the other copy.
 *
 * A unique name makes label resolution deterministic and un-shadowable.
 */
function keyCodeToLabel(code) {
  if (!code) return '--';
  if (code === 'Mouse0') return 'LMB';
  if (code === 'Mouse1') return 'MMB';
  if (code === 'Mouse2') return 'RMB';
  if (code === 'Space') return 'Space';
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'Ctrl';
  if (code === 'AltLeft' || code === 'AltRight') return 'Alt';
  if (code.indexOf('Key') === 0) return code.slice(3);
  if (code.indexOf('Digit') === 0) return code.slice(5);
  if (code.indexOf('Arrow') === 0) return code.slice(5);
  if (code.indexOf('Numpad') === 0) return 'Num' + code.slice(6);
  return code;
}

/** Every key code currently bound to an action (axis actions disambiguated by value). */
function codesForAction(keymap, action, value) {
  var out = [];
  for (var code in keymap) {
    var b = keymap[code];
    if (!b || b.action !== action) continue;
    if (value !== undefined && b.value !== value) continue;
    if (value === undefined && b.value !== undefined) continue;
    out.push(code);
  }
  return out;
}

/** Display label for whatever key is CURRENTLY bound to an action ('--' if unbound). */
function getKeyLabelForAction(action, value) {
  var codes = codesForAction(_keymap, action, value);
  return codes.length ? keyCodeToLabel(codes[0]) : '--';
}

/* ── EXPORTS ──
 *
 * These four are the cross-file contract: other modules call them as window.*, and their
 * CALL SITES LIVE IN FILES THIS ONE DOES NOT OWN.
 *   setGameplayInputBlocked   <- menuNavigation.js (settings overlay open/close)
 *   requestGameplayPointerLock<- heroSelectUI.js
 *   isGameplayInputLive       <- overlays/menus asking "may input drive the player?"
 *   resetInputState           <- anything needing to flush held input
 *
 * They MUST be assigned explicitly, not left to leak. input.js is the only file in the
 * project that is not wrapped in an IIFE, so a top-level `function foo()` currently lands
 * on window by accident. Wrap this file — which is the project's own stated convention —
 * and every one of these silently becomes undefined. Every caller guards with
 * `typeof window.foo === 'function'`, so nothing throws and no test goes red: the settings
 * overlay would simply stop blocking input and held keys would latch again. That is the
 * exact bug tasks 057 and 058 exist to fix, resurrected in silence.
 *
 * Explicit assignment makes the export survive the wrap. See test-input.js's export-contract
 * test, which fails if any name here regresses to an implicit global.
 */
window.isGameplayInputLive = isGameplayInputLive;
window.resetInputState = resetInputState;
window.setGameplayInputBlocked = setGameplayInputBlocked;
window.requestGameplayPointerLock = requestGameplayPointerLock;
window.safeRequestPointerLock = safeRequestPointerLock;

// Exported as keyCodeToLabel, NOT codeToLabel: menuNavigation.js squats the latter as a
// bare global, so `window.codeToLabel = ...` here would be silently overwritten when that
// file loads. Exporting a name that gets clobbered is worse than not exporting it.
window.keyCodeToLabel = keyCodeToLabel;
window.codesForAction = codesForAction;
window.getKeyLabelForAction = getKeyLabelForAction;

/* ── Three-Tier Layered Keymap API ── */

/**
 * Parse a stored delta defensively. JSON.parse('null') SUCCEEDS and returns null, so a
 * try/catch alone was not enough — resolveKeymap() then did Object.keys(null) and threw
 * a TypeError, taking down hero select and the settings menu. Arrays and primitives
 * parse fine too and silently produce garbage bindings keyed by array index.
 */
function loadKeymapDelta(storageKey) {
  var raw;
  try { raw = localStorage.getItem(storageKey); } catch (e) { return {}; }
  if (!raw) return {};
  var parsed;
  try { parsed = JSON.parse(raw); } catch (e) { return {}; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return parsed;
}

function saveKeymapDelta(storageKey, overrides) {
  try { localStorage.setItem(storageKey, JSON.stringify(overrides || {})); } catch (e) {}
}

window.loadGlobalKeymap = function () {
  return loadKeymapDelta('keymap_global');
};

window.saveGlobalKeymap = function (overrides) {
  saveKeymapDelta('keymap_global', overrides);
};

window.loadHeroKeymapOverrides = function (heroId) {
  if (!heroId) return {};
  return loadKeymapDelta('keymap_' + heroId);
};

window.saveHeroKeymapOverrides = function (heroId, overrides) {
  if (!heroId) return;
  saveKeymapDelta('keymap_' + heroId, overrides);
};

window.resolveKeymap = function (heroId) {
  // Tier 1: deep-copy defaults
  var resolved = JSON.parse(JSON.stringify(_defaultKeymap));
  // Tier 2: merge global deltas
  var globalOverrides = window.loadGlobalKeymap();
  var gKeys = Object.keys(globalOverrides);
  for (var i = 0; i < gKeys.length; i++) {
    var code = gKeys[i];
    if (globalOverrides[code] === null) {
      delete resolved[code];
    } else {
      resolved[code] = globalOverrides[code];
    }
  }
  // Tier 3: merge hero deltas
  if (heroId) {
    var heroOverrides = window.loadHeroKeymapOverrides(heroId);
    var hKeys = Object.keys(heroOverrides);
    for (var j = 0; j < hKeys.length; j++) {
      var hCode = hKeys[j];
      if (heroOverrides[hCode] === null) {
        delete resolved[hCode];
      } else {
        resolved[hCode] = heroOverrides[hCode];
      }
    }
  }
  return resolved;
};

window.applyResolvedKeymap = function (heroId) {
  _keymap = window.resolveKeymap(heroId);
  // Clearing the held-key set alone left INPUT_STATE latched: rebinding a key WHILE it
  // was held (hold Shift, rebind Sprint) pinned that action true forever, because the
  // eventual key-up no longer matched any binding.
  resetInputState();
};

/**
 * Write one binding into an override delta.
 *
 * `baseResolved` is the keymap this tier layers on top of (defaults for the global tier;
 * defaults+global for the hero tier).
 *
 * The old version nulled `oldCode` whenever it was a default key, which CORRUPTED the
 * settings panel's auto-swap. Swapping is two calls, and the second one clobbered the
 * binding the first had just written:
 *
 *   rebind Jump -> W  =>  call 1 writes { KeyW: null, Space: {moveZ,+1} }
 *                         call 2 sees oldCode 'Space' is a default key and NULLS it
 *                     =>  { KeyW: {jump}, Space: null }  -- Move Forward bound to NOTHING
 *
 * Two changes fix it: (1) never null a code the delta has already reassigned in this
 * swap, and (2) release ALL codes bound to the action, not just the first one found —
 * which also clears the orphan ShiftRight that rebinding Sprint used to leave behind,
 * bound but invisible in the editor.
 */
/**
 * TWO maps, and the difference between them is the whole correctness argument:
 *
 *   effective — what is bound RIGHT NOW (this tier's delta already applied). Used to FIND the
 *               codes currently driving `action`, so we can release every one of them.
 *   inherited — what the tier BELOW us binds (for global: the hardcoded defaults; for a hero:
 *               defaults + global). Used to decide HOW to release a code:
 *                 bound below  -> write null, to MASK the inherited binding
 *                 not below    -> delete, because only our own delta put it there
 *
 * The old code used ONE map for both questions and could not tell "a lower tier binds this"
 * from "I bound this myself a moment ago". It papered over that with
 * `if (overrides[code]) continue`, which skipped releasing any code this tier's delta already
 * held — so RE-REBINDING AN ACTION AT THE SAME TIER LEFT THE OLD KEY LIVE. Rebind Sprint
 * Shift->G, then G->H: both G and H fired sprint, and the editor showed only G. The rebind
 * looked like it had silently failed while a ghost key kept working.
 *
 * That guard was never needed for the swap it was written for: each call recomputes the base
 * from the saved delta, so a swap partner has already left `stale` by the second call.
 */
function writeBinding(overrides, effective, inherited, newCode, action, opts) {
  var value = (opts && opts.value !== undefined) ? opts.value : undefined;

  var stale = codesForAction(effective, action, value);
  for (var i = 0; i < stale.length; i++) {
    var code = stale[i];
    if (code === newCode) continue;
    if (inherited[code]) {
      overrides[code] = null;   // a lower tier binds it — mask it
    } else {
      delete overrides[code];   // only our own delta bound it — drop it, leave no dead entry
    }
  }

  var binding = { action: action };
  if (opts && opts.type) binding.type = opts.type;
  if (value !== undefined) binding.value = value;
  overrides[newCode] = binding;
  return overrides;
}

window.setGlobalKeyBinding = function (newCode, oldCode, action, opts) {
  var overrides = window.loadGlobalKeymap();
  var effective = window.resolveKeymap(null);   // defaults + global deltas so far
  var inherited = _defaultKeymap;               // the tier below global IS the defaults
  window.saveGlobalKeymap(writeBinding(overrides, effective, inherited, newCode, action, opts));
};

window.setHeroKeyBinding = function (heroId, newCode, oldCode, action, opts) {
  var overrides = window.loadHeroKeymapOverrides(heroId);
  var effective = window.resolveKeymap(heroId); // defaults + global + this hero's deltas
  var inherited = window.resolveKeymap(null);   // the tier below a hero IS defaults + global
  window.saveHeroKeymapOverrides(heroId, writeBinding(overrides, effective, inherited, newCode, action, opts));
};

window.resetGlobalKeymap = function () {
  localStorage.removeItem('keymap_global');
};

window.resetHeroKeymap = function (heroId) {
  localStorage.removeItem('keymap_' + heroId);
};
