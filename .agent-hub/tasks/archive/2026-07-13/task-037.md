# Task 037: Ability Icon System — SVG Icons + HUD/Hero Select Rendering

## Assigned To
Worker-1

## Description
Add icon support to the ability system. Create a set of built-in SVG icons, add icon rendering to the ability HUD slots and hero select cards.

## Part 1: Built-In SVG Icons

Create inline SVG data URIs for each existing ability. These are simple geometric/symbolic icons at 48x48 viewbox. Keep them minimal and recognizable.

Create a registry object in a new section of hud.js (or at the top of hud.js):

```javascript
var ABILITY_ICONS = {
  // Slicer
  dash: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path d="M8 24h24l-8-8M32 24l-8 8" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/><line x1="36" y1="12" x2="36" y2="36" stroke="#fff" stroke-width="2" opacity="0.5"/></svg>',

  // Brawler
  grappleHook: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="36" cy="12" r="4" stroke="#fff" stroke-width="2" fill="none"/><path d="M32 16L16 32" stroke="#fff" stroke-width="2" stroke-dasharray="4 2"/><path d="M16 32l-4 4M16 32l4 4M16 32l0 6" stroke="#fff" stroke-width="2" fill="none"/></svg>',

  // Marksman
  unlimitedAmmo: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path d="M14 34V14h6l8 10-8 10h-6z" stroke="#fff" stroke-width="2" fill="none"/><path d="M26 20h8M26 24h10M26 28h8" stroke="#fff" stroke-width="2" opacity="0.7"/></svg>',

  // Mage
  teleport: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="14" cy="24" r="6" stroke="#aa88ff" stroke-width="2" fill="none" stroke-dasharray="3 2"/><circle cx="34" cy="24" r="6" stroke="#aa88ff" stroke-width="2" fill="none"/><path d="M20 24h8" stroke="#aa88ff" stroke-width="2" stroke-dasharray="2 2"/><path d="M24 20l4 4-4 4" stroke="#aa88ff" stroke-width="2" fill="none"/></svg>',

  piercingBlast: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="16" cy="24" r="8" stroke="#aa88ff" stroke-width="2" fill="rgba(170,136,255,0.2)"/><line x1="24" y1="24" x2="44" y2="24" stroke="#aa88ff" stroke-width="3"/><path d="M40 20l4 4-4 4" stroke="#aa88ff" stroke-width="2" fill="none"/></svg>',

  meditate: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="20" r="6" stroke="#4488ff" stroke-width="2" fill="none"/><path d="M18 30c0-3 3-4 6-4s6 1 6 4" stroke="#4488ff" stroke-width="2" fill="none"/><path d="M12 38c3-2 6-3 12-3s9 1 12 3" stroke="#4488ff" stroke-width="1.5" fill="none" opacity="0.5"/><path d="M20 14l4-4 4 4" stroke="#4488ff" stroke-width="1.5" fill="none" opacity="0.6"/></svg>'
};
```

Feel free to adjust the SVGs to look good — these are rough starting points. The icons should be simple, clean, and readable at 48x48. Use white (`#fff`) for most abilities, purple (`#aa88ff`) for Mage abilities, blue (`#4488ff`) for Meditate.

## Part 2: Ability HUD Icon Rendering (hud.js)

Modify `updateAbilityHUD()` to render icons in the ability slots:

1. When creating a slot, add an `<img>` element with class `ability-icon` BEFORE the key-label span
2. Set the img src to a data URI: `'data:image/svg+xml,' + encodeURIComponent(ABILITY_ICONS[abilityId])`
3. If no icon exists for the ability ID, skip the img (fall back to text-only)
4. The key label should overlay the icon in the bottom-right corner

Also: The hudState from `getHUDState()` already includes `id`. Use that to look up the icon.

## Part 3: Hero Select Cards (heroSelectUI.js)

In `buildAbilityHtml()`, add a small inline icon before each ability name:
- Use the same ABILITY_ICONS lookup
- Render as a small 16x16 inline img
- Falls back gracefully if no icon exists

## Part 4: CSS Updates (style.css)

Add styles for icons in ability slots:
```css
.ability-slot .ability-icon {
  position: absolute;
  top: 2px; left: 2px; right: 2px; bottom: 2px;
  width: calc(100% - 4px);
  height: calc(100% - 4px);
  object-fit: contain;
  opacity: 0.85;
  z-index: 1;
}

.ability-slot .key-label {
  /* Move to bottom-right corner overlaying the icon */
  position: absolute;
  bottom: 2px;
  right: 4px;
  z-index: 3;
  font-size: 11px;
  background: rgba(0, 0, 0, 0.6);
  padding: 1px 3px;
  border-radius: 2px;
}

.ability-slot .cooldown-overlay {
  z-index: 2;
}
```

## Part 5: Hero Editor Icon Assignment (devHeroEditor.js)

Add an `icon` dropdown/selector to the ability display in the hero editor:
- When viewing a hero's abilities, show a dropdown next to each ability listing available icons from ABILITY_ICONS
- Allow selecting "none" or any of the built-in icons
- Store the selection as `ability.icon = "dash"` (the key name) in the hero JSON
- The icon field is OPTIONAL — abilities without it use the built-in ABILITY_ICONS lookup by ability ID

**Note:** The ABILITY_ICONS registry should be accessible from both hud.js and devHeroEditor.js. Either:
- Put it on `window.ABILITY_ICONS` in hud.js (it loads first), OR
- Duplicate the icon list in devHeroEditor.js for the dropdown, OR
- Put ABILITY_ICONS in a shared location

Simplest: expose as `window.ABILITY_ICONS` from hud.js.

## Files
- hud.js — ABILITY_ICONS registry + icon rendering in updateAbilityHUD
- heroSelectUI.js — inline icons in buildAbilityHtml
- style.css — icon styling (append at end)
- devHeroEditor.js — icon selector in ability display

## Priority
HIGH

## Dependencies
None
