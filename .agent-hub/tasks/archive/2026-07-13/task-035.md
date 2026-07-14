# Task 035: Mage Ability Effects — Teleport, Piercing Blast, Meditate

## Assigned To
Worker-3

## Description
Implement all 3 Mage ability effects as `AbilityManager.registerEffect()` calls in abilities.js. These go at the END of the file, after the existing effect implementations (dash, grapple, unlimitedAmmo).

## IMPORTANT: Mana API Contract
Worker-2 is implementing the mana system in parallel. Use these methods (they'll exist by merge time):
- `player.abilityManager.consumeMana(amount)` → boolean (true if enough)
- `player.abilityManager.addMana(amount)` → void
- `player.abilityManager.getMana()` → number
- `player.abilityManager.getMaxMana()` → number
- `player.abilityManager.resetManaRegenDelay()` → void
- `player.abilityManager.hasMana()` → boolean

**Guard all mana calls** with `if (player.abilityManager.hasMana && player.abilityManager.hasMana())` so effects work (cooldown-only) even without mana system.

## Effect 1: Teleport (`teleport`)
**Spec:** Instant blink in look direction up to maxRange. Costs mana.

**onActivate:**
1. Check mana: `consumeMana(params.manaCost)` — if false, return (don't teleport, don't start cooldown). To prevent cooldown from starting, set a flag on the player like `player._teleportFailed = true`.
2. Get look direction from camera yaw (local) or mesh rotation (AI), same pattern as dash but horizontal only
3. Raycast forward from player position in look direction, up to `params.maxRange` (25)
4. If ray hits arena geometry, teleport to just before the hit point
5. If no hit, teleport the full maxRange distance
6. Apply snap tolerance: after computing destination, raycast DOWN from destination to find ground. Snap to ground + EYE_HEIGHT if within `params.snapTolerance` (1.5)
7. Set `player.position.x/z` to destination. Set `player.feetY` to snapped ground.
8. Play teleport sound if available
9. **Visual:** Create a brief purple particle burst at origin and destination (simple — spawn a few small purple spheres that fade out over 300ms, or just flash the crosshair). Keep it simple.

**onEnd:** Clean up any visual elements.

**Note on cooldown prevention:** If mana check fails in onActivate, the AbilityManager has already started the cooldown. To handle this, either:
- Check mana BEFORE calling activate (in the game loop), OR
- In onActivate, if mana insufficient, set `player._teleportCancelled = true` and have the game loop reset the cooldown. OR
- Just let the cooldown apply even on failed cast (simpler, acceptable for now)

Choose the simplest approach that works.

## Effect 2: Piercing Blast (`piercingBlast`)
**Spec:** Hold right-click to charge. Mana drains while charging. Release to fire beam. Damage scales with mana spent.

This is a HOLD ability, not an instant one. The AbilityManager's activate/duration model doesn't directly support hold-to-release. Use this approach:

**onActivate (right-click pressed):**
1. Start charging: set `player._pbCharging = true`, `player._pbManaSpent = 0`, `player._pbStartTime = Date.now()`
2. **Visual:** Create a growing purple sphere/glow at weapon position (or in front of player)

**onTick (each frame while active):**
1. If `player._pbCharging`:
   - Drain mana: `consumeMana(params.manaDrainRate * dt/1000)`. If mana runs out, auto-fire.
   - Track total mana spent: `player._pbManaSpent += drained`
   - Update visual (sphere grows with charge)
   - Check if max charge time reached (`params.maxChargeMs`), auto-fire if so
   - Check if right-click is RELEASED (check `player.input.secondaryDown === false`), fire if so
2. When firing (release / max charge / out of mana):
   - Calculate damage: `player._pbManaSpent * params.damagePerMana`
   - Fire a hitscan beam in look direction with range `params.beamRange`
   - **Visual:** Purple beam line from player to hit point (THREE.Line, fade after 200ms)
   - Deal damage to first enemy hit
   - Set `player._pbCharging = false`, clean up charge visual

**onEnd:** Clean up all visuals, reset charging state.

**Implementation note:** For the beam hitscan, reuse the existing `sharedRaycast` or create a simple raycasting approach checking all enemy player hitboxes. Keep it simple — a single raycast in look direction, check for enemy hits.

## Effect 3: Meditate (`meditate`)
**Spec:** Channel for 5s. Locked in place (can't move/look/fire). Restores half max mana. Interrupted by damage.

**onActivate:**
1. Set `player._meditating = true`
2. Set `player._meditateStartMana = player.abilityManager.getMana()`
3. Store pre-meditate look direction (so camera doesn't drift)
4. **Visual:** Create a blue glowing circle/aura around the player (simple — a flat circle on the ground or particles)

**onTick:**
1. **FREEZE the player:** Set `player.input.moveX = 0`, `player.input.moveZ = 0`, `player.input.sprint = false`, `player.input.jump = false`, `player.input.fireDown = false`
2. Restore mana gradually: `addMana(maxMana * params.manaRestoreFraction * dt / duration)` each tick
3. **Interrupt check:** If `params.interruptOnDamage` and player's health has decreased since last tick, cancel the effect early. Track health: `if (player.health < player._meditateLastHP) → interrupt`. Set `player._meditateLastHP = player.health` each tick.
4. Update visual

**onEnd:**
1. Set `player._meditating = false`
2. Clean up visual elements
3. Reset mana regen delay

## File Placement
Add all 3 `AbilityManager.registerEffect(...)` calls at the END of abilities.js, after the existing `unlimitedAmmo` effect. Add a comment header: `// ─── Mage Effects ───`

## Priority
HIGH

## Dependencies
- Task 034 (mana system) — use the API contract above, guard with hasMana() checks
