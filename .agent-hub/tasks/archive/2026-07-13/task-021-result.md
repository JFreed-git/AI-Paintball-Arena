# Task 021 Result: Code Audit — Ability System

## Status
Completed

## Worker
Worker-1

## Audit Findings

### 1. AbilityManager API Completeness

All methods work correctly in isolation: `registerPassive`, `registerAbility`, `clearAbilities`, `hasPassive`, `isReady`, `isActive`, `getCooldownPercent`, `activate`, `update`, `getHUDState`, `reset`.

**CRITICAL — `reset()` and `clearAbilities()` don't call `onEnd` for active effects (abilities.js:224-227, 79-84)**

Both methods wipe `_activeEffects` without invoking `onEnd` callbacks. This is called on:
- Round end (via `abilityManager.reset()`)
- Death/respawn
- Hero switch (via `clearAbilities()` in `applyHeroToPlayer`)

Consequences:
- **Grapple line visual leaked**: `player._grappleLine` THREE.Line object stays in the scene, never removed. Memory leak + visual artifact.
- **Player properties not cleaned up**: `_dashDir`, `_dashSpeed`, `_grappleTarget`, `_grappleLine`, `_unlimitedAmmoActive`, `_savedAmmo` persist on the player object.
- **Unlimited ammo flag sticks**: `_unlimitedAmmoActive` stays true. While `onTick` won't run (effect is deleted from `_activeEffects`), the flag persists and could cause issues if any other code checks it.

**Suggested fix**: Add a `_cleanupActiveEffects()` helper that iterates `_activeEffects`, calls `onEnd` for each, then clears the map. Call it from both `reset()` and `clearAbilities()`.

```javascript
AbilityManager.prototype._cleanupActiveEffects = function () {
  for (var eid in this._activeEffects) {
    var effect = _effectRegistry[eid];
    if (effect && effect.onEnd) {
      effect.onEnd(this._player, this._activeEffects[eid].params);
    }
  }
  this._activeEffects = {};
};
```

### 2. Effect Registry

`AbilityManager.registerEffect()` (line 52-54) correctly stores callbacks in the static `_effectRegistry`. Effects are invoked at the right times: `onActivate` in `activate()`, `onTick` in `update()`, `onEnd` in `update()` when duration expires. No issues.

### 3. Dash Effect (lines 236-289)

**MEDIUM — `player.mesh` should be `player._meshGroup` (abilities.js:247)**

Line 247: `} else if (player.mesh) {` — Player class uses `this._meshGroup`, not `this.mesh`. The property `player.mesh` is always undefined, so the quaternion lookup fails for AI/remote players (who don't have `cameraAttached`).

Result: AI Slicer bots always dash in world -Z direction regardless of facing, because the fallback at line 257 fires: `dir = { x: 0, y: 0, z: -1 }`.

Compare with grapple hook (line 334) which correctly uses `player._meshGroup`.

**Suggested fix**: Change line 247 to `} else if (player._meshGroup) {`

**LOW — onTick does not apply vertical dash movement (abilities.js:274-283)**

`onTick` only moves X/Z. Vertical movement is handled via `verticalVelocity` set in `onActivate` (line 266). However, during the 200ms dash duration, normal gravity also applies to `verticalVelocity`, so an upward dash gets dampened by gravity within the first few frames. This is likely fine for a 200ms burst but worth noting if dash feels "floaty" or "weak" when looking up.

### 4. Grapple Hook Effect (lines 321-448)

**LOW — Grapple chain line freezes when target dies mid-pull (abilities.js:392-395)**

When target dies, `player._grappleTarget` is set to null but the visual chain line stays at its last position (not updated or removed). The line persists frozen in the scene until `onEnd` fires when the duration expires (up to 1500ms later). Minor visual artifact.

**Suggested fix**: Move the line cleanup into the target-death check:
```javascript
if (!target.alive) {
  if (player._grappleLine && window.scene) {
    window.scene.remove(player._grappleLine);
    player._grappleLine.geometry.dispose();
    player._grappleLine.material.dispose();
    delete player._grappleLine;
  }
  player._grappleTarget = null;
  return;
}
```

**MEDIUM — Grapple pull ignores collision (abilities.js:413-415)**

Target position is moved directly toward the brawler without any collision checking. The target can be pulled through walls and solid objects. This is a gameplay issue, not a crash.

**LOW — Grapple THREE.Vector3 fallback outside THREE guard (abilities.js:341)**

`if (!dir) dir = new THREE.Vector3(0, 0, -1);` is outside the `if (typeof THREE !== 'undefined')` block. Would crash if THREE isn't loaded, but THREE is always loaded first via CDN so this is practically safe.

**No issues with:**
- Candidate finding (`_getGrappleCandidates`) — correctly handles both FFA and training modes
- Self-grapple prevention (line 353: `if (candidate === player) continue`)
- Cone angle check (line 360: proper acos clamping)
- Visual chain creation/disposal in onEnd

### 5. Unlimited Ammo Effect (lines 454-474)

**LOW — Saved ammo restoration ignores mid-effect reloads (abilities.js:467-469)**

`onEnd` restores `_savedAmmo` (captured at activation). If the player reloads during the effect (which won't practically happen since onTick keeps ammo at magSize), the restored count would overwrite the reload's result. Not a real problem in practice since the tick keeps ammo full, but the logic is worth documenting.

**No issues with:**
- onTick correctly keeping ammo at magSize each frame
- Interaction with burst fire (burst consumes ammo, onTick refills immediately)
- Sound playback guard

### 6. Hero JSON Data

All JSON files validated. Required fields present on all ability definitions.

| Hero | passives | abilities | Issues |
|------|----------|-----------|--------|
| slicer.json | `[{id: "doubleJump"}]` | `[{id: "dash", key: "ability1", ...}]` | None |
| brawler.json | `[]` | `[{id: "grappleHook", key: "secondaryDown", ...}]` | None |
| marksman.json | `[]` | `[{id: "unlimitedAmmo", key: "ability1", ...}]` | None |
| gunner.json | `[{id: "sprintLockout"}]` | `[]` | None |
| sniper.json | `[]` | `[]` | None |

All abilities have: `id`, `name`, `key`, `cooldownMs`, `duration`, `params`. Keys map correctly: `ability1` → Q, `secondaryDown` → right-click.

**NOTE — Built-in heroes in heroes.js lack ability data (heroes.js:58-190)**

The hardcoded marksman and brawler in heroes.js have empty `passives: []` and `abilities: []` arrays. They also have different stats (marksman: 166ms cooldown vs JSON's 130ms, brawler: 120 HP vs JSON's 200 HP). If `loadHeroesFromServer()` fails, players get ability-less heroes. This is by design (fallback) but worth noting.

### 7. applyHeroToPlayer (heroes.js:244-349)

Works correctly:
- Guards null player ✓
- Falls back to first hero ✓
- Calls `clearAbilities()` before registering new ones ✓
- Guards `player.abilityManager` existence ✓
- Registers both passives and abilities from hero data ✓

The only issue is the `clearAbilities()` not calling `onEnd` (covered in finding #1 above).

### 8. Potential Crashes

No unchecked null/undefined access that would cause crashes in normal gameplay. All effect callbacks guard their targets (`if (!player._grappleTarget) return;`, `if (player.weapon && ...)`, etc.).

The `for...in` + `delete` pattern in `update()` (line 192) is safe in JavaScript — deleted properties during iteration are skipped.

## Summary Table

| # | Severity | File:Line | Description |
|---|----------|-----------|-------------|
| 1 | **CRITICAL** | abilities.js:224,79 | `reset()` / `clearAbilities()` don't call `onEnd` — grapple line leaks, properties persist |
| 2 | **MEDIUM** | abilities.js:247 | Dash uses `player.mesh` (undefined) instead of `player._meshGroup` — AI dashes always go -Z |
| 3 | **MEDIUM** | abilities.js:413 | Grapple pull moves target through walls (no collision check) |
| 4 | **LOW** | abilities.js:392 | Grapple chain line freezes when target dies mid-pull |
| 5 | **LOW** | abilities.js:341 | Grapple THREE.Vector3 fallback outside THREE guard |
| 6 | **LOW** | abilities.js:469 | Unlimited ammo restores pre-activation ammo count |
| 7 | **NOTE** | heroes.js:58-190 | Built-in hero defs have empty abilities (fallback only) |
