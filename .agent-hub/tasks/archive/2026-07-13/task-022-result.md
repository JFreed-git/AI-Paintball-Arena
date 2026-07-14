# Task 022 Result: Code Audit — Input, Physics, HUD, Crosshair

## Status
Complete

## Worker
Worker-2

---

## input.js Audit

### 1. Keymap Format — PASS
Default keymap covers all expected keys: WASD (axis), Shift (sprint), Space (jump), R (reload), V (melee), Q/E/F/C (abilities). Both ShiftLeft and ShiftRight are mapped to sprint. All types (axis/value, toggle, oneShot) are correct.

### 2. Key Handler Refactor — PASS
`applyKeyDown()` and `applyKeyUp()` correctly dispatch based on binding type:
- Axis: tracked in `_heldAxisKeys`, recomputed via `recomputeAxis()`
- Toggle: set true on down, false on up
- OneShot: set true on down, NOT cleared on up (correct — cleared by `getInputState()`)

### 3. Axis Key Release — PASS
The `_heldAxisKeys` + `recomputeAxis()` approach correctly handles W+S=0 and releasing one key while the other is held. The sum-based approach handles this correctly since it iterates all held keys for the axis.

### 4. getInputState Backward Compat — PASS
Returns object with exactly the same fields: `fireDown, secondaryDown, sprint, reloadPressed, jump, meleePressed, ability1-4, moveX, moveZ`. One-shot clearing for jump, reload, melee preserved.

### 5. ESC Dispatch — PASS with NOTE
Line 236: Correctly calls `toggleSettingsOverlay()` when available, falls back to old behavior. **Note:** Line 154 adds `window.isSettingsOpen && window.isSettingsOpen()` guard to `onPointerLockChange` — this is from another task (018) and properly prevents pointer unlock from exiting game when settings overlay is open.

### 6. Right-Click — PASS
`onMouseDownGeneric`/`onMouseUpGeneric` (lines 72-73) correctly set/clear `secondaryDown` for button 2. `contextmenu` is prevented (line 103). SplitView mouse forwarding also handles button 2 (lines 302, 305).

### 7. Keymap API — PASS with ISSUE

**Issue #1: `setKeyBinding` removes ALL bindings for an action**
- **File:** input.js, line 350-353
- **Severity:** Medium
- **Description:** `setKeyBinding('KeyZ', 'sprint', {type:'toggle'})` removes BOTH `ShiftLeft` and `ShiftRight` bindings for sprint. This means sprint can only be bound to one key at a time after a rebind, even though it defaults to two keys.
- **Suggested Fix:** Either accept this as a design choice (documented in Task 020's UI), or change `setKeyBinding` to only remove the old binding for the specific keyCode being replaced, not all bindings for the action. For axes (moveX, moveZ), removing all bindings is especially problematic since they need both + and - keys.
- **Workaround:** After using `setKeyBinding` for one key, call it again for the second key to re-add the pair. But this deletes the first again. The API needs an `addKeyBinding` separate from `replaceKeyBinding`, or an option to preserve other bindings.

**Issue #2: `setKeyBinding` doesn't preserve `value` for axis rebinds if not passed**
- **File:** input.js, line 358
- **Severity:** Low
- **Description:** If `opts.value` is undefined (caller forgets it), the axis binding won't have a `value` property and will behave as a toggle instead of an axis. The API should perhaps validate that axis actions always have a value.
- **Suggested Fix:** No-op for now; Task 020 UI should always pass the correct opts.

---

## physics.js Audit

### 1. Double Jump Placement — PASS
Air jump check is correctly placed as `else if` after the ground jump (line 334), preventing both from triggering on the same frame.

### 2. _airJumpsUsed Tracking — PASS
Reset on ground contact in three places:
- Line 330: `if (state.grounded) state._airJumpsUsed = 0` — at top of jump section
- Line 356: `state._airJumpsUsed = 0` — when landing (feetY <= groundH)
This is redundant but safe. No place where it's missed.

### 3. Jump Velocity — PASS
Line 338: Air jump REPLACES `verticalVelocity` (assignment, not +=). This is correct — a double jump should override falling speed.

### 4. Guard Clause — PASS
Line 336: Uses optional chaining `state.abilityManager?.hasPassive('doubleJump')`. If `abilityManager` is null/undefined, the expression short-circuits to undefined (falsy), preventing the jump. **Note:** Optional chaining (`?.`) is ES2020 — the codebase uses vanilla JS so this should work in all modern browsers, but may fail in very old environments. This is acceptable.

### 5. No Issues Found

---

## hud.js Audit

### 1. updateAbilityHUD DOM Reconciliation — PASS
Lines 145-158: Correctly removes excess children and adds new ones as needed. Uses `while` loops comparing `container.children.length` to `hudState.length`.

### 2. Cooldown Animation — PASS with NOTE
Lines 170-177: `clipPath: 'inset(0 0 ' + bottomPct + '% 0)'` clips from the bottom, which means the gray overlay covers the TOP of the slot and recedes downward as cooldown completes. This is a standard "filling up" pattern.

**Verify:** The comment says "gray recedes upward from bottom" but the `inset(top right bottom left)` with `bottom: X%` clips the bottom X%, meaning the visible area is the top. So the overlay is visible at the top and shrinks downward — this shows cooldown progress correctly (full gray → clears as cooldown finishes).

### 3. Key Label Mapping — PASS
Line 129: `KEY_LABELS = { ability1: 'Q', ability2: 'E', ability3: 'F', ability4: 'C' }` — matches the keymap defaults.

### 4. Null/Empty Handling — PASS
Line 139: `!hudState || hudState.length === 0` → clears container. Line 137: null container check. Graceful.

### 5. No Issues Found

---

## crosshair.js Audit

### 1. FOV Transition (lerpTo) — PASS with NOTE
Line 149-153: `lerpTo(current, target, speed, dt)` uses `current + diff * Math.min(1, speed * dt)`. This is a standard exponential lerp. With `speed = 12` and 60fps (`dt ≈ 0.016`), the per-frame factor is `12 * 0.016 = 0.192`, meaning ~19% of remaining distance per frame. Convergence threshold is `|diff| < 1` (FOV degree), which is reasonable. `Math.min(1, speed * dt)` prevents overshooting on lag spikes. **PASS.**

### 2. Scope Spread Multiplier — PASS
Line 206: Returns `weapon.scope.spreadMultiplier` when ADS active, `1.0` otherwise. Correct.

### 3. Crosshair Hiding — PASS
Lines 198-201: `zoomProgress` calculates how close FOV is to default (1.0 = at default, 0.0 = fully zoomed). Opacity fades from 1→0 as player zooms in. The formula handles the `zoomFOV < defaultFOV` case correctly.

**Edge case note:** If `zoomFOV === defaultFOV` (a scope that doesn't actually zoom), `Math.abs(weapon.scope.zoomFOV - _defaultFOV)` = 0, denominator becomes `Math.max(1, 0)` = 1, and `zoomProgress` = 1 - 0/1 = 1. Opacity stays at 1. **Correct behavior.**

### 4. resetScopeADS — PASS
Lines 213-222: Resets `_adsActive`, `_adsFOV`, camera FOV, and crosshair opacity to defaults. All state is cleaned up.

### 5. No-Scope Weapons — PASS
Lines 163-179: If weapon has no scope, immediately resets FOV to default if it was modified, resets ADS state, restores crosshair opacity, and returns `{ adsActive: false, spreadMultiplier: 1.0 }`. Correct.

**Minor note:** The no-scope path sets `_adsActive = false` and `el.style.opacity = '1'` every frame when ADS was not previously active. The `if (_adsFOV !== _defaultFOV)` and `if (_adsActive)` guards prevent unnecessary DOM writes in the common case. **OK.**

---

## Summary

| File | Issues Found | Severity |
|------|-------------|----------|
| input.js | 2 issues | Medium, Low |
| physics.js | 0 issues | — |
| hud.js | 0 issues | — |
| crosshair.js | 0 issues | — |

### Issues to Address

| # | File | Line | Severity | Description |
|---|------|------|----------|-------------|
| 1 | input.js | 350-353 | Medium | `setKeyBinding` removes ALL bindings for an action, breaking multi-key bindings (e.g., ShiftLeft+ShiftRight both → sprint). Axis actions (moveX, moveZ) need both + and - keys but removing all for the action removes both. Task 020 UI should be aware of this limitation. |
| 2 | input.js | 358 | Low | `setKeyBinding` doesn't validate that axis actions have a `value` property. Missing `value` would make the binding behave as a toggle instead. Task 020 UI should ensure correct opts are passed. |

### Overall Assessment
**Code quality is good.** The refactored keymap system works correctly for the default use case and all gameplay is backward compatible. The two input.js issues are about the remapping API edge cases that will be relevant when Task 020 (keybind UI) is implemented. No critical bugs, crashes, or logic errors found. Physics double jump, HUD ability display, and scope/ADS system are all clean implementations.
