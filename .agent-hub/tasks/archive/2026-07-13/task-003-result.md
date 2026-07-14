# Task 003 Result: Ability HUD Cooldown Display

## Status
Complete

## Worker
Worker-3

## Changes Made

### index.html
- Added `<div id="abilityHUD"></div>` container after the `#ui` div, inside `#gameContainer` (bottom-center positioning via CSS)

### style.css
- `#abilityHUD`: fixed position, bottom 20px, centered with transform, flex layout with 8px gap, z-index 150, pointer-events none
- `#abilityHUD:empty`: hidden when no slots
- `.ability-slot`: 48x48px, border-radius 6px, dark background, white border, relative positioning for overlay
- `.ability-slot .key-label`: 14px bold white monospace text, z-index 1 to sit above overlay
- `.ability-slot .cooldown-overlay`: absolute inset 0, dark overlay with clip-path for bottom-to-top fill
- `.ability-slot.ready`: green border (rgba(0, 255, 150, 0.8))
- `.ability-slot.active`: gold border + gold tinted background
- `.ability-slot.on-cooldown`: opacity 0.7

### hud.js
- Added `updateAbilityHUD(hudState)` function exported on `window`
- Key mapping: ability1→"Q", ability2→"E", ability3→"F", ability4→"C"
- Efficient DOM reconciliation: reuses existing slot elements, only creates/removes when count changes
- Cooldown overlay uses `clip-path: inset(topPct% 0 0 0)` to fill from bottom to top
- Toggles ready/active/on-cooldown CSS classes based on state
- Handles null/empty hudState by clearing container

## Testing
- Node.js smoke test: verified `updateAbilityHUD` is exported on window
- Verified null and empty array inputs handled gracefully (clears container)
- Verified IIFE loads without errors
- Verified HTML placement is correct (after #ui, before menus)
- Verified CSS does not conflict with existing styles

## Notes
- The function matches the API contract in plan.md: `updateAbilityHUD(hudState)` where hudState is `[{id, name, key, cooldownPct, isActive, isReady}]`
- Will be wired up by Task 006 (Player + game loop integration)
