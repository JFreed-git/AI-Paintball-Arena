# Task 024: Code Audit — UI, Settings, Hero Select, Hero Editor, Projectiles

## Assigned To
Worker-4

## Description
Full audit of all UI and display code added this session, plus the burst fire system in projectiles.js.

## Files to Audit
- heroSelectUI.js — Ability display on hero select cards
- devHeroEditor.js + dev.html — Hero editor ability display section
- menuNavigation.js — ESC settings overlay, toggleSettingsOverlay, keybind list population
- index.html — New HUD element positions, settings overlay DOM
- style.css — HUD repositioning, ability slot styles, settings overlay styles
- projectiles.js — Burst fire system (sharedStartBurst, sharedUpdateBursts, sharedClearBursts)

## Audit Checklist

### heroSelectUI.js
1. **Ability display**: Does buildAbilityHtml correctly render passives and abilities?
2. **camelToTitle**: Does it handle edge cases (single word, all caps, empty string)?
3. **Key mapping**: Is ability1-4 → Q/E/F/C correct?
4. **No abilities**: Does it gracefully handle empty/missing arrays?

### devHeroEditor.js + dev.html
1. **Abilities section**: Is the HTML section correctly structured in dev.html?
2. **populateAbilitiesDisplay**: Does it correctly format passive names, ability info, and params?
3. **Load/clear timing**: Is it called when a hero is loaded and cleared on new hero?

### menuNavigation.js (Settings Overlay)
1. **toggleSettingsOverlay**: Does pointer lock exit/re-acquire correctly?
2. **Keybind list**: Does populateKeybindList read from getKeymap() correctly? Fallback to defaults?
3. **Tab switching**: Do tabs toggle correctly?
4. **Leave Game**: Does it properly stop the active game mode, show menu, hide HUD, close overlay?
5. **Resume**: Does it close overlay and re-acquire pointer lock?
6. **isSettingsOpen**: Does it correctly report overlay state?

### index.html + style.css
1. **HUD positioning**: Is health bar now bottom-left? Are ability slots bottom-right?
2. **Settings overlay**: Is it positioned correctly (z-index 2000, fullscreen, hidden by default)?
3. **No style conflicts**: Do the new settings styles conflict with existing game styles?
4. **Responsive**: Does the settings panel work on different window sizes?

### projectiles.js
1. **sharedStartBurst**: Does it fire the first shot immediately? Does it queue remaining shots correctly?
2. **sharedUpdateBursts**: Does it fire queued shots at the right timing? Does it handle ammo depletion mid-burst?
3. **sharedClearBursts**: Does it properly clear all active bursts?
4. **Cooldown**: Is weapon.lastShotTime set to the time of the LAST burst shot (not the first)?
5. **Memory**: Are completed bursts removed from the _activeBursts array?

## Output Format
Write findings to result file. For each issue: file, line (approx), severity (critical/medium/low), suggested fix.

## Dependencies
None
