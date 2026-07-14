# Task 017 Result: Data-Driven Keymap Refactor

## Status
Complete

## Worker
Worker-2

## Changes Made
- **input.js**: Refactored from hardcoded switch/if-else to data-driven keymap system

### Key Changes
| Before | After |
|--------|-------|
| `switch (e.code) { case 'KeyW': _w = true; ...}` | `applyKeyDown(e.code)` → keymap lookup |
| `_w`, `_a`, `_s`, `_d` booleans + `recomputeMoveAxes()` | `_heldAxisKeys` object + `recomputeAxis(action)` |
| Duplicated logic in keyboard + splitview handlers | Shared `applyKeyDown()`/`applyKeyUp()` functions |
| ESC → hardcoded stop game mode | ESC → `toggleSettingsOverlay()` if exists, else old behavior |

### New API (window exports)
| Function | Description |
|----------|-------------|
| `getKeymap()` | Returns active keymap object |
| `setKeyBinding(keyCode, action, opts)` | Rebind a key (removes old binding for same action) |
| `resetKeymap()` | Reset to default keymap |
| `loadKeymapForHero(heroId)` | Load per-hero keymap from localStorage |
| `saveKeymapForHero(heroId)` | Save current keymap for hero to localStorage |
| `getDefaultKeymap()` | Returns deep copy of default keymap |

### Keymap Format
```javascript
{ 'KeyW': { action: 'moveZ', value: 1 }, 'Space': { action: 'jump', type: 'oneShot' }, ... }
```
- `value` = axis input (-1/1), omitted for boolean inputs
- `type: 'toggle'` = true while held, false on release
- `type: 'oneShot'` = true once, cleared by `getInputState()`

### Non-Remappable Keys (hardcoded)
- ESC: Settings overlay toggle (or fallback to old stop-game behavior)
- Tab: Scoreboard show/hide
- Mouse buttons: fire, secondary (mouse handlers, not keymap)

## Testing
Ran 9 tests via Node.js:
1. Syntax check — file loads
2. Default keymap — all expected bindings present with correct types
3. getInputState shape — backward compatible (same fields)
4. Window exports — all 6 keymap API functions exported
5. setKeyBinding — rebinds key, removes old binding for same action
6. resetKeymap — restores defaults
7. getDefaultKeymap — returns independent copy (immutable)
8. Save/load per hero — roundtrips through localStorage
9. Load missing hero — falls back to defaults

All tests passed.

## Notes
- `getInputState()` return shape is unchanged — full backward compatibility
- SplitView forwarding now uses same `applyKeyDown()`/`applyKeyUp()` as keyboard handlers
- Axis key tracking (`_heldAxisKeys`) correctly handles W+S=0, release W → moveZ=-1
- Per-hero keymap is NOT auto-loaded on startup — game mode must call `loadKeymapForHero()`
- Visual keybind remapping UI is Task 020 (not implemented here)
