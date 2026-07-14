# Task 029 Result: Bug Fix — Mage hero not appearing in hero selection

## Status
Completed

## Worker
Worker-1

## Root Cause
`heroes/mage.json` did not exist. The server's `/api/heroes` endpoint reads all `.json` files from the `heroes/` directory and `loadHeroesFromServer()` fetches them. No Mage file = no Mage in selection.

## Fix
Created `heroes/mage.json` based on the full Mage spec in vision.md.

### Mage Hero Stats
- **Health**: 90 (squishy caster)
- **Walk/Sprint**: 4.5 / 8.5 (average mobility)
- **Color**: Purple (#8755ff / 0x8755ff)

### Weapon: Lock-On Projectiles
- Low damage (12), moderate fire rate (250ms cooldown)
- 15 round magazine, 2s reload
- Projectile speed 80 (not hitscan), no gravity
- Slight spread (0.02 rad), no scope (right-click is Piercing Blast)
- Circle crosshair style in purple

### Abilities (3 active, 1 passive)
| Ability | Key | Cooldown | Duration | Params |
|---------|-----|----------|----------|--------|
| Teleport | Q (ability1) | 6s | instant | maxRange: 25, manaCost: 30, snapTolerance: 1.5 |
| Piercing Blast | Right-click (secondaryDown) | 1s | instant | manaDrainRate: 20, damagePerMana: 2.5, maxChargeMs: 3000, beamRange: 200 |
| Meditate | E (ability2) | 15s | 5s | manaRestoreFraction: 0.5, interruptOnDamage: true |
| **Passive**: manaRegen | — | — | — | — |

### Mana Config (future system)
Top-level `mana` field: `{ maxMana: 100, regenRate: 10, regenDelay: 2000 }`

### Notes
- Abilities use cooldown-based placeholders. The actual mana resource system and effect implementations (lock-on curving, teleport preview, charge-to-fire, meditate channel) are Phase 4j tasks.
- The hero will appear in hero selection immediately, but abilities won't have effects until their `AbilityManager.registerEffect()` implementations are written.
- Hitbox: sphere head + cylinder torso (similar to Marksman)
- Body parts: purple sphere head + purple cylinder torso

## Testing
- **JSON validation**: Parsed successfully with `JSON.parse()` — PASSED
- **Server compatibility**: `/api/heroes` reads all `.json` from heroes/ directory — Mage will be served automatically
- **Fast-forward merged** to testing-new-ai-hub (no conflicts)
