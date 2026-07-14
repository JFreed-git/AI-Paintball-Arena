# Task 037 Result: Ability Icon System

## Status: DONE

## Summary
Added SVG icon support to the ability system across HUD, hero select cards, and the hero editor.

## Changes Made

### hud.js
- Added `ABILITY_ICONS` registry with SVG data URIs for 6 abilities: `dash`, `grappleHook`, `unlimitedAmmo`, `teleport`, `piercingBlast`, `meditate`
- Exposed as `window.ABILITY_ICONS` for cross-module access
- Modified `updateAbilityHUD()` to create `<img class="ability-icon">` elements in ability slots
- Icon lookup: uses `state.icon` override first, falls back to `state.id` key match
- If no icon found, the `<img>` is hidden (graceful fallback to key-label only)
- Updated header comment to document new export

### heroSelectUI.js
- Modified `buildAbilityHtml()` to add inline 16x16 icon images before ability names on hero select cards
- Uses same `window.ABILITY_ICONS` registry with `ab.icon` override → `ab.id` fallback
- Falls back gracefully if no icon exists for the ability

### style.css
- Added `.ability-slot .ability-icon`: absolute positioned, fills slot with 2px padding, 0.85 opacity, z-index 1
- Updated `.ability-slot .key-label`: repositioned to bottom-right corner with dark background pill overlay, font-size 11px, z-index 3
- Added `z-index: 2` to `.ability-slot .cooldown-overlay` for proper layering (icon < overlay < label)

### devHeroEditor.js
- Added `_stashedPassives` and `_stashedAbilities` variables to preserve ability data across save cycles
- `populateAbilitiesDisplay()` now stashes its arguments and wires up icon selector dropdowns
- Each ability shows an icon dropdown with all available icons from `ABILITY_ICONS` + "(auto)" default
- Selecting an icon sets `ability.icon = "key"` on the stashed ability data; selecting "(auto)" removes the override
- Icon preview shown next to the dropdown (full opacity for explicit, 50% for auto-matched)
- `getHeroConfigFromForm()` now includes stashed passives/abilities in output (fixes existing bug where abilities were lost on save)

## Icon Registry
| Key | Hero | Visual |
|-----|------|--------|
| `dash` | Slicer | Arrow with speed line (white) |
| `grappleHook` | Brawler | Hook with dashed rope (white) |
| `unlimitedAmmo` | Marksman | Ammo clip with lines (white) |
| `teleport` | Mage | Two circles with arrow (purple) |
| `piercingBlast` | Mage | Circle with beam (purple) |
| `meditate` | Mage | Sitting figure with halo (blue) |

## Commit
`e38b548` — Task 037: Ability icon system — SVG registry, HUD/hero-select/editor rendering
