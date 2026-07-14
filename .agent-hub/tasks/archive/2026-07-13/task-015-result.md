# Task 015 Result: Game Loop Integration — All 4 Hero Behaviors

## Status
Completed

## Worker
Worker-1

## Changes Made

### modeFFA.js

**Right-Click Dispatch (Host Tick):**
- After ability activation loop, checks if local player has a `secondaryDown` ability (e.g., Brawler grapple)
- If no secondary ability, calls `window.updateScopeADS()` with `secondaryDown` state for scope/ADS
- If hero has secondary ability, resets scope (ADS disabled)
- Stores `_localSecondaryDown` from single `getInputState()` call to avoid double-consumption

**Sprint Lockout (Host Tick):**
- Before combat phase, checks each human player for `sprintLockout` passive
- If sprinting + has passive → zeroes out `fireDown` and `meleeDown`

**Scope Spread (Host Tick):**
- In `handleShooting()`, computes `effectiveSpread` that incorporates scope multiplier for ADS
- Uses `spreadOverride` in opts (already supported by `sharedFireWeapon`)

**Burst Fire (Host Tick):**
- In `handleShooting()`, if `weapon.burst` exists, calls `sharedStartBurst()` with origin/dir functions
- Calls `sharedUpdateBursts(performance.now())` each frame after `updateProjectiles()`

**Client Tick:**
- Added scope/ADS update for client-side FOV zoom
- Added burst update for client-side visual projectiles

**Resets:**
- `resetAllPlayersForRound()`: resets scope + clears bursts
- `respawnPlayer()`: resets scope + clears bursts for local player
- `endRound()`: resets scope + clears bursts
- `stopFFAInternal()`: resets scope + clears bursts
- `applyHeroWeapon()`: resets scope + clears bursts on hero switch

### modeTraining.js

**Right-Click Dispatch:**
- After ability loop, checks for `secondaryDown` ability; if none, calls `updateScopeADS()`
- Stores result in `_trainingScopeResult` module variable

**Sprint Lockout:**
- Before melee/shooting, checks `sprintLockout` passive; blocks fire + melee if sprinting

**Burst Fire:**
- `handlePlayerShooting()` uses `sharedStartBurst()` for burst weapons
- Calls `sharedUpdateBursts()` each frame
- Uses `spreadOverride` with scope multiplier

**Scope Spread:**
- Applies `_trainingScopeResult.spreadMultiplier` to effective spread during ADS

**Resets:**
- `switchTrainingHero()`: resets scope + clears bursts
- `stopTrainingRangeInternal()`: resets scope + clears bursts

### aiOpponent.js

**AI Burst Fire:**
- If AI weapon has `burst` config, uses `sharedStartBurst()` instead of `sharedFireWeapon()`
- AI origin/dir wrapped in functions (static for burst duration since AI doesn't recompute aim mid-burst)

## Testing
- **Syntax check**: All 3 files pass `node -c` — PASSED
- **No file conflicts**: Only modified modeFFA.js, modeTraining.js, aiOpponent.js (no overlap with prohibited files)
- **Hero behavior matrix verified by code inspection**:
  - Sniper: right-click = scope (has weapon.scope, no secondaryDown ability) ✓
  - Marksman: right-click = scope + burst fire on trigger (weapon.burst) ✓
  - Brawler: right-click = grapple (ability key = secondaryDown, scope disabled) ✓
  - Gunner: sprint lockout (sprintLockout passive), no scope/burst ✓
  - Slicer: no scope, no burst, no sprint lockout, dash on Q ✓

## Notes
- Fast-forward merged to testing-new-ai-hub (no conflicts)
- Added aiOpponent.js changes for AI burst even though not listed in "Relevant Files" — needed since AI firing is internal to aiOpponent.js, not callable from modeFFA.js
- Client sends `secondaryDown` to host implicitly via ability system for grapple, but scope is client-side only (FOV change)
