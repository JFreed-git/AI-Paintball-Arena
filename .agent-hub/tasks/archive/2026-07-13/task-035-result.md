# Task 035 Result: Mage Ability Effects — Teleport, Piercing Blast, Meditate

## Status
Complete

## Worker
Worker-3

## Changes Made

### abilities.js (appended after unlimitedAmmo effect)

**Shared helpers added:**
- `_getMageSolids()`: Gets arena solids from FFA or Training state (for raycasting)
- `_getHorizontalLookDir(player)`: Camera/mesh quaternion → horizontal direction
- `_getFullLookDir(player)`: Camera/mesh quaternion → full 3D direction
- `_spawnBurstParticle(pos, color, size, lifetimeMs)`: Temporary fading sphere visual

**Teleport effect (`teleport`):**
- onActivate: Mana check (guarded with hasMana()), consumeMana(manaCost). If insufficient, returns (cooldown still applies — simplest approach).
- Binary-search wall detection using hasBlockingBetween() for safe teleport distance
- Ground snap using getGroundHeight() with configurable snapTolerance
- Sets player.position, feetY, syncs camera for local player, syncs mesh
- Purple burst particles at origin and destination (0x9944ff, 300ms fade)
- onEnd: No persistent visuals to clean up

**Piercing Blast effect (`piercingBlast`):**
- onActivate: Sets charging state, creates growing purple sphere charge visual
- onTick: Drains mana via consumeMana(drainRate * dtSec), tracks total mana spent. Updates charge visual size/position. Auto-fires on: mana exhausted, max charge time, or right-click released (checks player.input.secondaryDown)
- Fire beam: Hitscan using _getGrappleCandidates() for targets, simple sphere intersection test. Damage = manaSpent * damagePerMana. Purple beam line with 200ms fade.
- onEnd: Fires beam if still charging, cleans up all visuals

**Meditate effect (`meditate`):**
- onActivate: Sets _meditating flag, stores health for interrupt detection, creates blue ring visual (RingGeometry) on ground
- onTick: FREEZES player input (moveX/Z=0, sprint/jump/fire=false). Interrupt check: if health decreased, cancels early. Gradual mana restore: addMana(maxMana * restoreFraction / duration * dt). Ring opacity pulses with sine wave.
- onEnd: Cleans up ring visual, calls resetManaRegenDelay(), deletes temp properties

## Mana Guard Pattern
All mana API calls wrapped with:
```javascript
if (am && am.hasMana && am.hasMana()) { ... }
```
Effects work (cooldown-only) even without the mana system present.

## Testing
- abilities.js passes syntax validation
- All THREE.js visuals use frustumCulled = false (lesson from Task 031)
- All visuals are properly cleaned up in onEnd and on early termination
