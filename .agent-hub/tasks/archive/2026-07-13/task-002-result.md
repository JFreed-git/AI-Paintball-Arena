# Task 002 Result: AbilityManager Core Enhancement

## Status
Complete

## Worker
Worker-2

## Changes Made
- **abilities.js**: Rewrote AbilityManager from skeleton to full-featured ability runtime

### New API Surface
| Method | Type | Description |
|--------|------|-------------|
| `constructor(player)` | Instance | Takes player reference (changed from old 3-arg signature) |
| `registerPassive({id})` | Instance | Register a passive ability |
| `registerAbility({id, name, key, cooldownMs, duration?, params?})` | Instance | Register an active ability |
| `clearAbilities()` | Instance | Remove all registered abilities and passives |
| `hasPassive(id)` | Instance | Check if passive is registered (kept from original) |
| `isReady(abilityId)` | Instance | Check if ability is off cooldown |
| `isActive(abilityId)` | Instance | Check if ability effect is currently running |
| `getCooldownPercent(abilityId)` | Instance | 0.0 (ready) to 1.0 (just activated) |
| `activate(abilityId)` | Instance | Check cooldown → call onActivate → start cooldown + duration |
| `update(dt)` | Instance | Tick cooldowns and active effects, call onTick/onEnd |
| `getHUDState()` | Instance | Returns [{id, name, key, cooldownPct, isActive, isReady}] |
| `reset()` | Instance | Clear all cooldowns and active effects |
| `AbilityManager.registerEffect(id, {onActivate, onTick?, onEnd?})` | Static | Register effect callbacks (shared across instances) |

### Key Design Decisions
- Cooldowns and durations use **milliseconds** (matching `cooldownMs` and `duration` in hero JSON)
- `_effectRegistry` is module-level (inside IIFE), accessed via static `registerEffect()`
- Passives stored as object map (`{id: def}`) for O(1) lookup instead of array scan
- `activate()` returns boolean so callers know if activation succeeded
- `// === ABILITY EFFECT IMPLEMENTATIONS BELOW ===` comment placed before `})()` for Task 007

## Testing
Ran 14 unit tests via Node.js with window shim:
1. Constructor — creates instance with player ref
2. registerPassive + hasPassive — registers and queries passives
3. registerAbility — stores ability definitions
4. Pre-activation queries — isReady=true, cooldownPct=0 before use
5. registerEffect + activate — calls onActivate, returns true
6. Post-activation state — isReady=false, isActive=true, cooldownPct=1.0
7. Cooldown rejection — activate returns false when on cooldown
8. Unknown ability rejection — activate returns false for unregistered ID
9. getHUDState — returns correct shape with all fields
10. update + onEnd — ticks duration to expiry, calls onEnd callback
11. Cooldown tick — cooldown elapses correctly over time
12. reset — clears cooldowns and active effects
13. clearAbilities — removes all passives, abilities, cooldowns, effects
14. Null guards — registerPassive/registerAbility handle null/missing id

All tests passed.

## Notes
- Constructor signature changed from `(heroPassives, heroAbilities, weaponAbilities)` to `(player)` — callers use `registerPassive()`/`registerAbility()` instead
- Task 007 (Dash effect) should append code after the `// === ABILITY EFFECT IMPLEMENTATIONS BELOW ===` comment
- Used git worktree to avoid branch conflicts with other concurrent workers
