# Task 002: AbilityManager Core Enhancement

## Assigned To
Worker-2

## Context
See plan.md § "AbilityManager API Contract" for the full API surface. This is the central runtime for the ability system — all other tasks depend on this API.

## Description
Enhance the existing `AbilityManager` class in abilities.js to support full ability registration, activation, effect dispatch, and HUD state reporting. The existing skeleton has cooldown tracking and `hasPassive()` — build on it, don't rewrite from scratch.

## Relevant Files
- abilities.js

## Requirements

### Registration
- `registerPassive(passiveDef)` — accepts `{id}`, stores in internal passive set
- `registerAbility(abilityDef)` — accepts `{id, name, key, cooldownMs, duration, params}`, stores in ability registry
- Both methods should be callable multiple times (e.g., when hero changes)
- Add `clearAbilities()` to remove all registered abilities and passives (used when switching heroes)

### Activation
- `activate(abilityId)` — checks cooldown is ready, looks up registered effect, calls `onActivate(player, params)`, starts cooldown timer, returns `true` if activated
- If the ability has a `duration`, track it as an active effect that ticks down

### Effect Registry (static/module-level)
- `AbilityManager.registerEffect(abilityId, {onActivate, onTick, onEnd})` — registers effect callbacks at module level (not per-instance)
- `onActivate(player, params)` — called when ability activates
- `onTick(player, params, dt)` — called each frame while active (optional)
- `onEnd(player, params)` — called when duration expires (optional)
- Effects are registered once at load time and shared across all AbilityManager instances

### Queries
- `hasPassive(id)` — already exists, keep it working
- `isReady(abilityId)` → boolean (cooldown elapsed)
- `isActive(abilityId)` → boolean (currently in active effect)
- `getCooldownPercent(abilityId)` → 0.0 (ready) to 1.0 (just activated)

### Update
- `update(dt)` — tick all cooldowns and active effect durations. When an active effect expires, call its `onEnd` callback.

### HUD State
- `getHUDState()` — returns array of `{id, name, key, cooldownPct, isActive, isReady}` for all registered abilities (not passives — passives have no HUD representation)

### Lifecycle
- `reset()` — clear all cooldowns, active effects (called between rounds)

### Code Style
- Keep the IIFE pattern `(function() { ... })()`
- Expose on `window`: `window.AbilityManager = AbilityManager`
- Leave a clear comment at the end of the IIFE (before the closing `})()`) that says:
  `// === ABILITY EFFECT IMPLEMENTATIONS BELOW ===`
  This is where Task 007 will add effect code.

## Dependencies
None
