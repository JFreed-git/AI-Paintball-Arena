# Task 016: HUD Layout Redesign

## Assigned To
Worker-1

## Context
See plan.md and vision.md § "HUD Redesign". The HUD needs to be reorganized: health bar moves to bottom-left and gets bigger, ability slots move to bottom-right, and cooldown animation uses a fill-from-bottom effect.

## Description
Redesign the HUD layout by repositioning elements and improving the ability cooldown visual. This is primarily CSS changes with minor HTML adjustments.

## Relevant Files
- style.css (**ONLY modify existing HUD selectors**: #healthContainer, #healthBar, #healthFill, #ammoRow, #ammoDisplay, #reloadIndicator, #meleeCooldown, #abilityHUD, .ability-slot, and related)
- index.html (**ONLY modify existing HUD elements** inside #gameContainer — do NOT add new overlay divs)
- hud.js (update updateAbilityHUD if needed for cooldown animation)

## Requirements

### Health Bar → Bottom-Left, Bigger
- Move `#healthContainer` from `right: 20px; bottom: 20px` to `left: 20px; bottom: 20px`
- Make the health bar wider: increase min-width from 220px to 300px (or width: 300px)
- Make the health bar taller: increase `#healthBar` height from 12px to 18px
- Keep the existing green gradient fill, backdrop blur, and semi-transparent background
- Keep weapon name, sprint indicator, ammo row, and melee cooldown inside the container

### Ability Slots → Bottom-Right
- Move `#abilityHUD` from `left: 50%; transform: translateX(-50%)` (centered) to `right: 20px; bottom: 80px`
- Remove the `transform: translateX(-50%)` centering
- Position it above where the health container USED to be (bottom-right), giving it visual prominence
- Keep the flex layout with gap between slots

### Cooldown Animation: Fill-From-Bottom
The vision specifies:
1. When ability activates: square **grays out** (dark semi-transparent overlay covers entire slot)
2. A **fill line starts at the bottom** and rises as cooldown progresses
3. Everything **below** the line is full color (ready); everything **above** is grayed
4. Line reaches the top when cooldown completes

Current implementation uses `clip-path: inset(X% 0 0 0)` which clips from the TOP down. Change to:
- The `.cooldown-overlay` should fill the ENTIRE slot when on cooldown (gray it out fully)
- Add a SECOND element (`.cooldown-fill`) that grows from bottom to top, REVEALING the ready state beneath
- OR: reverse the clip-path so the gray overlay shrinks from bottom to top as cooldown progresses

**Simplest approach:** Keep `.cooldown-overlay` as the gray cover, but change the clip-path direction:
- At cooldown start (cooldownPct = 1.0): `clip-path: inset(0 0 0 0)` — full gray cover
- As cooldown ticks down: `clip-path: inset(0 0 X% 0)` where X% grows from 0 to 100 — the gray recedes upward from the bottom, revealing ready state
- At cooldown end (cooldownPct = 0.0): `clip-path: inset(0 0 100% 0)` — no gray, fully ready

Update `updateAbilityHUD()` in hud.js to use this reversed clip-path:
```javascript
// Current (fills top-down):
overlay.style.clipPath = 'inset(' + (topPct) + '% 0 0 0)';
// New (gray recedes upward from bottom):
var bottomPct = (1 - cooldownPct) * 100;
overlay.style.clipPath = 'inset(0 0 ' + bottomPct + '% 0)';
```

### Visual Polish
- `.ability-slot.on-cooldown`: keep opacity 0.7
- `.ability-slot.ready`: green border glow (existing), maybe add a brief pulse/flash when transitioning from cooldown to ready
- Ensure ability key labels (Q, E, F, C) remain visible at all times, even during cooldown overlay

### DO NOT
- Do NOT add new overlay divs (settings overlay is Task 018)
- Do NOT modify input.js, menuNavigation.js, or abilities.js
- Do NOT add styles for #settingsOverlay (that's Task 018)
- Keep all style.css changes within the existing HUD section of the stylesheet

## Dependencies
None
