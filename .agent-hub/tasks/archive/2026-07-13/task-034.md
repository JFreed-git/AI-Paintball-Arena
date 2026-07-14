# Task 034: Mage Mana System + Mana Bar HUD

## Assigned To
Worker-2

## Description
Implement the mana resource system for the Mage hero and add a visible mana bar to the HUD.

## Mana System Spec (from vision.md)
- **Shared mana pool** across all abilities. Each hero's JSON can have a `mana` config: `{ maxMana: 100, regenRate: 10, regenDelay: 2000 }`
- **Passive regen** kicks in after `regenDelay` ms of not consuming mana. Regen rate = `regenRate` per second.
- **Any mana-consuming action** resets the regen delay timer.

## Implementation

### abilities.js — Add mana to AbilityManager
Add these properties/methods to the AbilityManager prototype (in the prototype methods section, BEFORE the effect implementations):

**Constructor additions:**
- `this._mana = 0` — current mana
- `this._maxMana = 0` — max mana
- `this._manaRegenRate = 0` — mana per second during regen
- `this._manaRegenDelay = 0` — ms of no drain before regen starts
- `this._manaRegenTimer = 0` — countdown to regen start
- `this._hasMana = false` — flag for whether this hero uses mana

**New method: `initMana(manaConfig)`** — called from `applyHeroToPlayer()` in heroes.js
```javascript
if (manaConfig) {
  this._hasMana = true;
  this._maxMana = manaConfig.maxMana || 100;
  this._mana = this._maxMana; // start full
  this._manaRegenRate = manaConfig.regenRate || 10;
  this._manaRegenDelay = manaConfig.regenDelay || 2000;
  this._manaRegenTimer = 0;
}
```

**New methods:**
- `hasMana()` → boolean
- `getMana()` → current mana
- `getMaxMana()` → max mana
- `consumeMana(amount)` → boolean (false if insufficient, otherwise deducts and resets regen timer)
- `addMana(amount)` → void (capped at maxMana)
- `resetManaRegenDelay()` → resets the regen delay timer

**update(dt) addition:** If `_hasMana`, tick the regen timer down. When timer <= 0, add `regenRate * (dt/1000)` mana per tick.

**reset() addition:** Reset mana to maxMana, reset regen timer.

**getHUDState() addition:** Include `{ mana: this._mana, maxMana: this._maxMana }` if hasMana.

### heroes.js — Wire mana init
In `applyHeroToPlayer()`, after registering abilities, check if `heroData.mana` exists and call `player.abilityManager.initMana(heroData.mana)`.

### hud.js — Mana bar display
Add an `updateManaHUD(mana, maxMana)` function:
- Get/create a mana bar element inside `#manaBarContainer`
- Show a horizontal blue bar that fills proportionally to `mana/maxMana`
- Only visible when the hero has mana (hide container when not applicable)
- Call this from wherever `updateAbilityHUD` is called

### index.html — Mana bar DOM
Add a `#manaBarContainer` div near the ability HUD area (above the ability slots, per vision.md spec).

### style.css — Mana bar styles
- Position above ability slots (bottom-right area)
- Horizontal blue bar, similar width to ability HUD
- Background: dark translucent, fill: bright blue (#4488ff or similar)

## File Boundaries (to avoid merge conflicts)
- abilities.js: Add mana properties to constructor, add prototype methods BEFORE the "=== ABILITY EFFECT IMPLEMENTATIONS ===" comment
- heroes.js: Add 2-3 lines to applyHeroToPlayer
- hud.js: Add new function at end of file
- index.html: Add mana bar DOM element near #abilityHUD
- style.css: Append mana bar styles at end of file

## Priority
HIGH

## Dependencies
None
