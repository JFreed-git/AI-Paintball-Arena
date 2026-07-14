# Task 019 Result: Marksman Unlimited Ammo Ability

## Status
Complete

## Worker
Worker-4

## Changes Made

### abilities.js
- **Added `unlimitedAmmo` effect** (lines 450-474) via `AbilityManager.registerEffect()`:
  - `onActivate`: Sets `player._unlimitedAmmoActive = true`, saves current ammo to `player._savedAmmo`, plays 'powerup' sound
  - `onTick`: Keeps `weapon.ammo = weapon.magSize` every tick while active (undoes ammo consumption from sharedFireWeapon)
  - `onEnd`: Restores ammo to saved count, deletes temporary flags

### heroes/marksman.json
- **Added Overdrive ability** to hero-level `abilities` array:
  - `id: "unlimitedAmmo"`, `name: "Overdrive"`, `key: "ability1"` (Q key)
  - `cooldownMs: 20000` (20 second cooldown), `duration: 5000` (5 second active)
  - `params: {}` (no extra parameters needed)

## Testing
- Verified abilities.js has no syntax errors by reviewing full effect structure
- Confirmed onActivate/onTick/onEnd follow same pattern as dash and grappleHook effects
- Confirmed `_unlimitedAmmoActive` flag is set/cleared correctly for HUD to detect
- Confirmed ammo restore on end uses saved value (not magSize — doesn't give free ammo)
- Hero-level `abilities` array is correctly separate from `weapon.abilities` array

## Notes
- `player._unlimitedAmmoActive` flag is available for hud.js to show "∞" (HUD modification is a separate task)
- Edge cases handled: death/hero-switch clears via AbilityManager.reset()/clearAbilities() which removes active effects
- Commit: `5533932` merged to `testing-new-ai-hub` (fast-forward)
