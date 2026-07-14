# Plan: Phase 4e + 4f + 4i — HUD Redesign, ESC/Keybind System, Unlimited Ammo

## Previous Work
- Tasks 001-010: Ability framework, Slicer dash/double jump, AI awareness, HUD cooldowns
- Tasks 011-015: Sniper scope, Marksman burst, Brawler grapple, Gunner sprint lockout

## Current Goal
1. **HUD Redesign (4e)** — Health bar → bottom-left (bigger), ability slots → bottom-right, improved cooldown animation
2. **ESC Settings Overlay + Keybind System (4f)** — ESC opens settings overlay (not exit), data-driven keymap, per-hero keybinds, "Leave Game" button
3. **Marksman Unlimited Ammo (4i)** — Active ability: bypass ammo for N seconds

## File Boundaries (Critical for parallel work)

| Task | input.js | menuNavigation.js | hud.js | style.css | index.html | abilities.js |
|------|----------|-------------------|--------|-----------|------------|-------------|
| 016 (HUD) | — | — | ✓ | HUD selectors ONLY | HUD elements ONLY | — |
| 017 (Keymap) | ✓ | — | — | — | — | — |
| 018 (Settings) | — | ✓ | — | NEW selectors at EOF | NEW div before </body> | — |
| 019 (Ammo) | — | — | — | — | — | ✓ (append) |

## Batch 1: 4 Parallel Tasks

| Task | Worker | Description |
|------|--------|-------------|
| 016  | W1     | HUD layout redesign |
| 017  | W2     | Data-driven keymap refactor |
| 018  | W3     | ESC settings overlay |
| 019  | W4     | Marksman unlimited ammo ability |

## Batch 2: After Batch 1

| Task | Worker | Deps | Description |
|------|--------|------|-------------|
| 020  | Any    | 017, 018 | Interactive keybind remapping UI |

## API Contracts

### Keymap (Task 017)
```javascript
window.getKeymap()        → current keymap object
window.setKeyBinding(action, keyCode) → rebind a key
window.resetKeymap()      → restore defaults
window.loadKeymapForHero(heroId) → load per-hero overrides from localStorage
window.saveKeymapForHero(heroId) → save current keymap for hero
```

### Settings Overlay (Task 018)
```javascript
window.toggleSettingsOverlay() → show/hide the overlay
window.isSettingsOpen()        → boolean
```

### ESC Dispatch (Task 017 → Task 018)
Task 017 changes ESC handler to call `window.toggleSettingsOverlay()` if it exists, else falls back to old exit behavior. Task 018 provides the function.
