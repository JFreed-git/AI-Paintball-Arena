# Task 004: Double Jump Passive in Physics

## Assigned To
Worker-4

## Context
See plan.md § "Architecture Decisions". Double jump is a Layer 2 passive ability — it hooks into the physics engine and is always on for heroes that have it. The physics system checks `player.abilityManager.hasPassive('doubleJump')` to allow a second jump while airborne.

## Description
Add double jump support to the physics engine. When a player has the 'doubleJump' passive, they can jump once more while airborne. The air jump resets when the player lands on the ground.

## Relevant Files
- physics.js

## Requirements

### Jump Logic Modification
- Find where jumping is handled in the physics update (where `jumpVelocity` is applied when the player is on the ground and jump is requested)
- After the ground-jump check, add an air-jump check:
  ```
  If player is airborne AND jump is requested AND player has 'doubleJump' passive AND air jump not yet used:
    → Apply jumpVelocity to vy
    → Mark air jump as used
  ```
- Check for the passive via: `player.abilityManager && player.abilityManager.hasPassive('doubleJump')`
  - Use optional chaining to be safe: `player.abilityManager?.hasPassive('doubleJump')`
  - If abilityManager doesn't exist (not yet wired), the check simply returns false — no crash

### Air Jump State Tracking
- Add an `_airJumpsUsed` property to the physics state object (wherever per-player physics state is tracked)
- Set `_airJumpsUsed = 0` when the player touches the ground (ground detection already exists)
- Increment `_airJumpsUsed` when an air jump is performed
- Allow 1 air jump (so check `_airJumpsUsed < 1`)

### Edge Cases
- Double jump should use the same `jumpVelocity` as the normal jump (from player/hero stats)
- If the player is already moving upward from a ground jump, the air jump should REPLACE the current vy (set vy = jumpVelocity, not add to it) — this prevents insane height from stacking
- Air jump should work even if the player is falling (vy < 0) — that's the normal use case

### Important
- Do NOT modify any existing ground jump behavior
- Do NOT add any new dependencies or imports
- The `player` object passed to physics functions should already have the `abilityManager` property (wired in a later task), but the code must not crash if it's missing

## Dependencies
None
