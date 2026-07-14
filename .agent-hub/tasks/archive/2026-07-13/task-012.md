# Task 012: Marksman Tri-Burst Fire System

## Assigned To
Worker-2

## Context
See plan.md § "Burst Fire". The Marksman's weapon should fire 3 shots per trigger pull with a short delay between each. This is always-on — not a toggled ability. It's a weapon behavior.

## Description
Add burst fire support to the projectile/weapon system. When a weapon has `burst` config data, a single trigger pull fires multiple shots in rapid succession with a delay between each. Manage burst state so the game loop can tick active bursts each frame.

## Relevant Files
- projectiles.js (burst fire logic)
- heroes/marksman.json (add burst config to weapon data)

## Requirements

### Burst Fire Logic (projectiles.js)

Add a burst state manager. Active bursts are tracked at module level (inside the IIFE):

```javascript
var _activeBursts = [];  // array of active burst sequences
```

**`sharedStartBurst(weapon, origin, dirFn, opts)`**
- Called when the player pulls the trigger on a burst weapon
- `dirFn` is a function that returns the current aim direction (not a static vector — the player may move their aim between burst shots)
- `origin` is a function or vector for the current fire origin position
- Creates a burst entry: `{ weapon, originFn, dirFn, opts, remaining: burst.count - 1, nextShotTime: now + burst.delayMs }`
- Fires the FIRST shot immediately using `sharedFireWeapon(weapon, origin, dir, opts)`
- Pushes the burst entry to `_activeBursts`
- Returns the result of the first shot

**`sharedUpdateBursts(nowMs)`**
- Called each frame from the game loop
- Iterates `_activeBursts`, for each entry:
  - If `nowMs >= entry.nextShotTime`:
    - Get current origin and direction from the functions
    - Fire one shot via `sharedFireWeapon(entry.weapon, origin, dir, entry.opts)`
    - Decrement `entry.remaining`
    - Set `entry.nextShotTime = nowMs + entry.weapon.burst.delayMs`
  - If `entry.remaining <= 0`: remove from `_activeBursts`
- Export on window: `window.sharedUpdateBursts = sharedUpdateBursts`

**`sharedClearBursts()`**
- Clears all active bursts (called on round reset, hero switch, etc.)
- Export on window: `window.sharedClearBursts = sharedClearBursts`

### Ammo Handling
- Each shot in a burst consumes 1 ammo from `weapon.ammo`
- If weapon runs out of ammo mid-burst, cancel remaining burst shots
- The cooldown (`weapon.cooldownMs`) applies AFTER the full burst completes (not between burst shots — `burst.delayMs` controls intra-burst timing)
- Set `weapon.lastShotTime` to the time of the LAST shot in the burst, so the full cooldown applies after

### Marksman Hero Data (heroes/marksman.json)
Add `burst` config to the weapon object:
```json
"burst": {
  "count": 3,
  "delayMs": 80
}
```

Also adjust the Marksman's weapon stats for burst feel:
- Keep `cooldownMs: 130` — this is the delay BETWEEN bursts (after all 3 shots fire)
- Keep `damage: 15` per shot (so a full burst = 45 damage if all hit)
- Keep `magSize: 10` — gives 3 full bursts + 1 extra shot

### Window Exports
- `window.sharedStartBurst = sharedStartBurst`
- `window.sharedUpdateBursts = sharedUpdateBursts`
- `window.sharedClearBursts = sharedClearBursts`

### Important
- Do NOT modify the existing `sharedFireWeapon()` function — burst calls it internally
- The game loop integration (calling sharedStartBurst instead of sharedFireWeapon for burst weapons, and calling sharedUpdateBursts each frame) happens in Task 015
- Burst state is global (module-level), not per-player — this is fine since the host processes one player at a time

## Dependencies
None
