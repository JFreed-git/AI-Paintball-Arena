# Task 003: Ability HUD Cooldown Display

## Assigned To
Worker-3

## Context
See plan.md § "HUD API" for the function signature. The ability HUD shows cooldown state for each of the player's active abilities (not passives). It will be called from the game loop with data from `AbilityManager.getHUDState()`.

## Description
Add an ability cooldown display to the HUD. This shows small cooldown indicator slots at the bottom-center of the screen, one per active ability the hero has. Each slot shows the ability's keybind letter, a cooldown overlay, and visual feedback when the ability is active or ready.

## Relevant Files
- hud.js (add the `updateAbilityHUD` function)
- style.css (add styles for ability HUD)
- index.html (add the container element)

## Requirements

### HTML (index.html)
- Add a container div `<div id="abilityHUD"></div>` near the other HUD elements (after the melee cooldown indicator area)
- Place it at the bottom-center of the screen

### CSS (style.css)
- `#abilityHUD`: fixed position, bottom 20px, center horizontally, display flex, gap 8px, z-index matching other HUD elements, pointer-events none
- `.ability-slot`: 48x48px, border-radius 6px, background rgba(0,0,0,0.6), border 2px solid rgba(255,255,255,0.3), position relative, display flex, align-items center, justify-content center
- `.ability-slot .key-label`: font-size 14px, color white, font-weight bold, z-index 1
- `.ability-slot .cooldown-overlay`: absolute inset 0, background rgba(0,0,0,0.7), clip-path based on cooldown percentage (fills from bottom to top)
- `.ability-slot.ready`: border-color rgba(0,255,150,0.8) (green glow when ready)
- `.ability-slot.active`: border-color rgba(255,200,0,0.9), background rgba(255,200,0,0.2) (gold highlight when active)
- `.ability-slot.on-cooldown`: opacity 0.7

### JavaScript (hud.js)
- Add function `updateAbilityHUD(hudState)` where hudState is an array of:
  `{id, name, key, cooldownPct, isActive, isReady}`
  - `key` is like "ability1" — map to display labels: ability1→"Q", ability2→"E", ability3→"F", ability4→"C"
  - `cooldownPct` is 0.0 (ready) to 1.0 (full cooldown)
- The function should:
  1. Get the `#abilityHUD` container
  2. Create/update slot elements to match the hudState array length
  3. For each slot: set the key label, update cooldown overlay clip-path, toggle ready/active/on-cooldown classes
  4. If hudState is empty or null, hide the container
- Export on window: `window.updateAbilityHUD = updateAbilityHUD`
- Use efficient DOM updates (reuse existing elements, only create/remove when count changes)

## Dependencies
None
