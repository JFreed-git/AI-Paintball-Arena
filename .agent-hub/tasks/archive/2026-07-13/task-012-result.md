# Task 012 Result: Marksman Tri-Burst Fire System

## Status
Complete

## Worker
Worker-2

## Changes Made

### projectiles.js
Added burst fire manager (3 new functions):

| Function | Description |
|----------|-------------|
| `sharedStartBurst(weapon, origin, dirFn, opts)` | Fires first shot immediately, queues remaining burst shots. `origin` can be a function or vector. `dirFn` is re-evaluated each shot for aim tracking. Falls through to `sharedFireWeapon` for non-burst weapons. |
| `sharedUpdateBursts(nowMs)` | Called each frame. Fires queued burst shots when `burst.delayMs` has elapsed. Cancels burst if ammo depleted mid-burst. Updates `weapon.lastShotTime` to last shot time. |
| `sharedClearBursts()` | Clears all active bursts (round reset, hero switch). |

Module-level state: `var _activeBursts = []`

Window exports: `window.sharedStartBurst`, `window.sharedUpdateBursts`, `window.sharedClearBursts`

### heroes/marksman.json
Added burst config to weapon object:
```json
"burst": {
  "count": 3,
  "delayMs": 80
}
```
Existing stats kept as-is: cooldownMs=130, damage=15, magSize=10.

## Testing
Ran 9 tests via Node.js with THREE.js/browser shims:
1. Syntax check — file loads without error
2. Window exports — all 3 functions exported correctly
3. First burst shot — fires immediately, consumes 1 ammo
4. Second burst shot — fires at 85ms, consumes 1 ammo
5. Third burst shot — fires at 170ms, consumes 1 ammo
6. Burst complete — no extra shots after count reached
7. Ammo depletion — burst cancelled when ammo reaches 0 mid-burst
8. clearBursts — stops queued shots immediately
9. Non-burst weapon — falls through to normal sharedFireWeapon

All tests passed.

## Notes
- Game loop integration (calling `sharedStartBurst` instead of `sharedFireWeapon` for burst weapons, and calling `sharedUpdateBursts` each frame) happens in Task 015
- `sharedFireWeapon()` was NOT modified — burst calls it internally per the requirements
- `dirFn` is a function (not static vector) so the player's aim direction is re-evaluated between burst shots
- Burst iteration goes in reverse to safely splice during iteration
