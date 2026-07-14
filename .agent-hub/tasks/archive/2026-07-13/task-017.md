# Task 017: Data-Driven Keymap Refactor

## Assigned To
Worker-2

## Context
See plan.md § "Keymap" and vision.md § "Input & Keybinds". The input system currently uses hardcoded switch/if-else statements for key detection. It needs to be refactored to a data-driven keymap lookup that supports runtime remapping and per-hero keybind storage.

## Description
Refactor input.js from hardcoded key handlers to a keymap-driven system. Each key is mapped to an action, and the keymap can be modified at runtime for rebinding. Support per-hero keybind overrides stored in localStorage.

## Relevant Files
- input.js (ONLY this file)

## Requirements

### Default Keymap Object
Define a module-level keymap object that maps `event.code` values to actions:

```javascript
var _defaultKeymap = {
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
  // Abilities (true while held)
  'KeyQ':       { action: 'ability1', type: 'toggle' },
  'KeyE':       { action: 'ability2', type: 'toggle' },
  'KeyF':       { action: 'ability3', type: 'toggle' },
  'KeyC':       { action: 'ability4', type: 'toggle' },
};
var _keymap = null; // active keymap, initialized from defaults
```

### Refactored Key Handlers
Replace the hardcoded switch/if-else in `onGlobalKeyDown` and `onGlobalKeyUp` with keymap lookups:

```javascript
function onGlobalKeyDown(e) {
  // ... existing early returns for editor, splitview, etc.
  var binding = _keymap[e.code];
  if (binding) {
    if (binding.value !== undefined) {
      // Axis input
      INPUT_STATE[binding.action] = binding.value;
    } else {
      INPUT_STATE[binding.action] = true;
    }
    return;
  }
  // Non-remappable keys handled below (Tab, ESC, etc.)
}

function onGlobalKeyUp(e) {
  var binding = _keymap[e.code];
  if (binding) {
    if (binding.value !== undefined) {
      // Axis release — but only if this key's value matches current state
      // (prevents KeyW release from zeroing moveZ if KeyS is also held)
      if (INPUT_STATE[binding.action] === binding.value) {
        INPUT_STATE[binding.action] = 0;
      }
    } else if (binding.type !== 'oneShot') {
      INPUT_STATE[binding.action] = false;
    }
    return;
  }
}
```

### Non-Remappable Keys
Keep these hardcoded (NOT in the keymap):
- **ESC**: Change to call `window.toggleSettingsOverlay()` if it exists, otherwise fall back to the old behavior (stop game mode, show main menu). This enables Task 018's settings overlay.
- **Tab**: Scoreboard toggle (keep existing behavior)
- **Mouse buttons**: Left-click (fireDown), right-click (secondaryDown) — these stay as mouse handlers, not keyboard keymap

### Keymap API (window exports)
```javascript
window.getKeymap = function() { return _keymap; }
window.setKeyBinding = function(keyCode, action, opts) {
  // Remove old binding for this action (find and delete)
  // Set new binding
  _keymap[keyCode] = { action: action, type: opts.type, value: opts.value };
}
window.resetKeymap = function() {
  _keymap = JSON.parse(JSON.stringify(_defaultKeymap));
}
window.loadKeymapForHero = function(heroId) {
  var saved = localStorage.getItem('keymap_' + heroId);
  if (saved) {
    try { _keymap = JSON.parse(saved); } catch(e) { window.resetKeymap(); }
  } else {
    window.resetKeymap();
  }
}
window.saveKeymapForHero = function(heroId) {
  localStorage.setItem('keymap_' + heroId, JSON.stringify(_keymap));
}
window.getDefaultKeymap = function() {
  return JSON.parse(JSON.stringify(_defaultKeymap));
}
```

### Initialization
- On module load, initialize `_keymap` from defaults: `_keymap = JSON.parse(JSON.stringify(_defaultKeymap))`
- Do NOT auto-load from localStorage on startup — the game mode will call `loadKeymapForHero()` when a hero is selected

### Backward Compatibility
- `getInputState()` return shape must NOT change — same fields as before
- All existing gameplay must work identically after the refactor
- The `INPUT_STATE` object keeps the same shape

### SplitView Support
- If split-view input forwarding exists, update it to work with the keymap system
- The forwarded events should use the same keymap lookup

### DO NOT
- Do NOT modify style.css, index.html, menuNavigation.js, or hud.js
- Do NOT implement the visual keybind remapping UI (that's Task 020)
- Do NOT change mouse button handling (fire, secondary)

## Dependencies
None
