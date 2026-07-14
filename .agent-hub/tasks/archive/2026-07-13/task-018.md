# Task 018: ESC Settings Overlay

## Assigned To
Worker-3

## Context
See plan.md and vision.md § "Input & Keybinds" and "Crosshair Customization". Currently ESC exits the game immediately. The vision wants ESC to open an in-game settings overlay with keybind settings, crosshair settings, and a "Leave Game" button.

## Description
Create an in-game settings overlay that opens when ESC is pressed (the ESC behavior change is in Task 017's input.js refactor — it calls `window.toggleSettingsOverlay()`). The overlay has sections for keybinds (read-only list for now), crosshair (placeholder), and a "Leave Game" button.

## Relevant Files
- menuNavigation.js (add toggle function and overlay logic)
- index.html (add overlay div — place it BEFORE the closing `</body>` tag, AFTER all existing menu divs)
- style.css (add styles — append ALL new styles at the END of the file. Use ONLY selectors starting with `#settingsOverlay` or `.settings-`)

## Requirements

### HTML (index.html)
Add before `</body>`, after all existing menu/game elements:
```html
<div id="settingsOverlay" class="hidden">
  <div class="settings-panel">
    <h2 class="settings-title">Settings</h2>
    <div class="settings-tabs">
      <button class="settings-tab active" data-tab="keybinds">Keybinds</button>
      <button class="settings-tab" data-tab="crosshair">Crosshair</button>
    </div>
    <div class="settings-content">
      <div id="settingsKeybinds" class="settings-tab-content">
        <!-- Keybind list populated by JS -->
      </div>
      <div id="settingsCrosshair" class="settings-tab-content hidden">
        <p style="color: #888; text-align: center; padding: 40px;">Crosshair customization coming soon</p>
      </div>
    </div>
    <div class="settings-footer">
      <button id="settingsLeaveGame" class="settings-leave-btn">Leave Game</button>
      <button id="settingsClose" class="settings-close-btn">Resume</button>
    </div>
  </div>
</div>
```

### CSS (style.css — APPEND AT END OF FILE)
- `#settingsOverlay`: fixed fullscreen, black semi-transparent background (rgba(0,0,0,0.7)), z-index 2000 (above everything), display flex, align-items center, justify-content center
- `#settingsOverlay.hidden`: display none
- `.settings-panel`: background #1a1a2e, border-radius 12px, max-width 600px, width 90%, max-height 80vh, overflow-y auto, padding 30px, color white
- `.settings-title`: font-size 24px, margin-bottom 20px, text-align center
- `.settings-tabs`: display flex, gap 4px, margin-bottom 20px, border-bottom 2px solid #333
- `.settings-tab`: background none, border none, color #888, padding 10px 20px, cursor pointer, font-size 14px, border-bottom 2px solid transparent
- `.settings-tab.active`: color white, border-bottom-color #4af
- `.settings-content`: min-height 200px
- `.settings-tab-content.hidden`: display none
- `.settings-footer`: margin-top 30px, display flex, justify-content space-between, padding-top 20px, border-top 1px solid #333
- `.settings-leave-btn`: background #c0392b, color white, border none, padding 10px 24px, border-radius 6px, cursor pointer, font-size 14px
- `.settings-leave-btn:hover`: background #e74c3c
- `.settings-close-btn`: background #2d6a4f, color white, border none, padding 10px 24px, border-radius 6px, cursor pointer, font-size 14px
- `.settings-close-btn:hover`: background #40916c

### Keybind Display
In the `#settingsKeybinds` section, populate a list of current keybinds:
- Show each action with its current key binding
- Format as a grid/table: Action Name | Current Key
- Actions to show: Move Forward, Move Back, Move Left, Move Right, Sprint, Jump, Reload, Melee, Ability 1 (Q), Ability 2 (E), Ability 3 (F), Ability 4 (C)
- For each action, display the key label (e.g., "W", "Space", "Shift")
- Read current bindings from `window.getKeymap()` if available, otherwise use hardcoded defaults
- For now, this is READ-ONLY (no click-to-rebind — that's Task 020)

### JavaScript (menuNavigation.js)

**Toggle Function:**
```javascript
window.toggleSettingsOverlay = function() {
  var overlay = document.getElementById('settingsOverlay');
  if (!overlay) return;
  var isOpen = !overlay.classList.contains('hidden');
  if (isOpen) {
    // Close settings, resume game
    overlay.classList.add('hidden');
    // Re-request pointer lock to resume gameplay
    var canvas = document.querySelector('canvas');
    if (canvas) canvas.requestPointerLock();
  } else {
    // Open settings, pause input
    overlay.classList.remove('hidden');
    // Populate keybind list
    populateKeybindList();
    // Exit pointer lock so mouse cursor is visible
    document.exitPointerLock();
  }
};

window.isSettingsOpen = function() {
  var overlay = document.getElementById('settingsOverlay');
  return overlay && !overlay.classList.contains('hidden');
};
```

**Tab Switching:**
- Add click listeners to `.settings-tab` buttons
- Toggle `active` class on tabs and `hidden` on tab content

**Leave Game Button:**
- Click handler calls the existing game stop functions: `stopFFAInternal()` or `stopTrainingRangeInternal()`
- Then shows main menu: `showOnlyMenu('mainMenu')`
- Then closes the settings overlay
- Hides HUD: `setHUDVisible(false)`

**Resume Button:**
- Click handler closes the settings overlay and re-requests pointer lock

**Pointer Lock Interaction:**
- When settings overlay is open, the pointer lock "release" handler in input.js should NOT trigger the old exit behavior
- Check: `if (window.isSettingsOpen && window.isSettingsOpen()) return;` — add this guard at the top of the pointer lock release handler
- **IMPORTANT**: This means you DO need to add one small guard line in input.js. Add it at the very top of the pointerlock change handler, before any other logic:
  ```javascript
  if (window.isSettingsOpen && window.isSettingsOpen()) return;
  ```
  This is a one-line addition, not a refactor, and won't conflict with Task 017's keymap refactor.

### DO NOT
- Do NOT refactor input.js key handlers (that's Task 017)
- Do NOT modify hud.js or abilities.js
- Do NOT use HUD-related CSS selectors (#healthContainer, #abilityHUD, etc.)
- Append ALL new CSS at the end of style.css to avoid merge conflicts with Task 016

## Dependencies
None (but works best after Task 017 provides `toggleSettingsOverlay` call from ESC)
