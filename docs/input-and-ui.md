# Input and UI Reference

Consult this doc when working on: keyboard/mouse input, keybindings, settings overlay, crosshair rendering, ADS/scope, HUD elements, menus, or pointer lock.

## Input System (`input.js`)

### Default Keybindings

| Key | Action | Type |
|-----|--------|------|
| W/A/S/D | Movement (moveZ/moveX axis) | Axis (held) |
| Shift (L/R) | Sprint | Toggle (held) |
| Space | Jump | One-shot |
| R | Reload | One-shot |
| V | Melee | One-shot |
| Q | Ability 1 | One-shot |
| E | Ability 2 | One-shot |
| F | Ability 3 | One-shot |
| C | Ability 4 | One-shot |
| Left-click | Fire | Held (fireDown) |
| Right-click | Secondary / ADS | Held (secondaryDown) |
| Tab | Scoreboard (non-remappable) | Hold to show |
| ESC | Settings overlay (non-remappable) | Toggle |

### Remappable Keymap System

Keybindings are data-driven via a `_keymap` object mapping `KeyboardEvent.code` → `{ action, type, value }`. Three binding types:
- **Axis** (`value` field): Held keys contribute +1 or -1 to an axis. Multiple keys on the same axis combine correctly.
- **Toggle** (`type: 'toggle'`): True while held, false on release.
- **One-shot** (`type: 'oneShot'`): Set true on press, consumed (cleared) by `getInputState()`.

### Keymap API

```js
window.getKeymap()                                  // current keymap object
window.setKeyBinding(keyCode, action, opts)          // rebind a key
window.resetKeymap()                                // restore defaults
window.loadKeymapForHero(heroId)                    // load resolved keymap for hero (calls applyResolvedKeymap)
window.saveKeymapForHero(heroId)                    // save per-hero keymap to localStorage
window.getDefaultKeymap()                           // copy of default keymap
```

### Three-Tier Layered Keymap Resolution

Keybinds use a three-tier resolution model with sparse delta overrides:

```
Tier 1: _defaultKeymap          (hardcoded in input.js, immutable)
Tier 2: keymap_global           (localStorage — user's baseline customizations)
Tier 3: keymap_[heroId]         (localStorage — per-hero overrides)
```

Both `keymap_global` and `keymap_[heroId]` are **sparse delta objects** — they only store keys the user changed. A `null` value means "remove this default key." Resolution: deep-copy defaults → merge global deltas → merge hero deltas.

#### Layered Keymap API

```js
window.resolveKeymap(heroId)                        // resolve full keymap: defaults → global → hero
window.applyResolvedKeymap(heroId)                  // set _keymap = resolveKeymap(heroId), clear held keys
window.loadGlobalKeymap()                           // read keymap_global from localStorage (or {})
window.saveGlobalKeymap(overrides)                  // write global overrides to localStorage
window.loadHeroKeymapOverrides(heroId)              // read keymap_[heroId] delta from localStorage
window.saveHeroKeymapOverrides(heroId, overrides)   // write hero delta to localStorage
window.setGlobalKeyBinding(newCode, oldCode, action, opts) // update global overrides
window.setHeroKeyBinding(heroId, newCode, oldCode, action, opts) // update hero overrides
window.resetGlobalKeymap()                          // remove keymap_global from localStorage
window.resetHeroKeymap(heroId)                      // remove keymap_[heroId] from localStorage
```

### Interactive Keybind Editor

The settings overlay (ESC menu) Keybinds tab provides a fully interactive editor:

- **Click-to-rebind**: Click any key cell → press the new key → binding updates immediately
- **Auto-swap on conflict**: If the new key is already bound to another action, both swap
- **Global vs Per-Hero mode**: Toggle at top of editor. Global mode edits baseline bindings; Per-Hero mode edits overrides for a specific hero (shown with hero chip selectors)
- **Override highlighting**: In Per-Hero mode, keys that differ from global are shown in green
- **Reset to Defaults**: Clears global overrides (global mode) or hero overrides (per-hero mode)
- **Persistence**: All changes saved to localStorage and survive page reloads
- **Hero select integration**: `heroSelectUI.js` calls `applyResolvedKeymap(heroId)` when a hero is selected, so per-hero keybinds take effect during gameplay

### Right-Click Dual Use

Right-click (`secondaryDown`) serves dual purpose depending on the hero:
- **Most heroes**: ADS/scope zoom (handled by `crosshair.js` `updateScopeADS()`)
- **Mage**: Activates Piercing Blast ability (charge-and-release beam) instead of ADS

The ability system checks if the hero has an ability keyed to `secondaryDown` and takes priority over ADS.

### Split-View Input Forwarding

In dev workbench split-screen mode, the parent overlay captures input and forwards it to iframes via `postMessage` events: `svMouseMove`, `svMouseDown`, `svMouseUp`, `svKeyDown`, `svKeyUp`, `svResetKeys`.

## Crosshair System (`crosshair.js`)

### Styles

- **`cross`** — 4-bar crosshair + optional center dot (default, for precision weapons like Marksman's rifle)
- **`circle`** — Circle ring + center dot (for spread weapons like Brawler's shotgun)
- **`dot`** — Center dot only (minimal style)

Style and color are set per-weapon via `weapon.crosshair = { style, baseSpreadPx, sprintSpreadPx, color }`.

### Crosshair Customization

The ESC menu Crosshair tab provides full customization using a three-tier layered resolution model (same pattern as keybinds):

```
Tier 1: hero.weapon.crosshair  (from hero JSON — immutable defaults)
Tier 2: crosshair_global       (localStorage — baseline overrides for all heroes)
Tier 3: crosshair_[heroId]     (localStorage — per-hero overrides)
```

Tiers 2 and 3 are sparse delta objects — only changed properties are stored.

ADS crosshair uses parallel storage: `crosshair_ads_global` and `crosshair_ads_[heroId]`, with a `copyPrimary` key (default `true`).

#### Properties

| Property | Type | Default | Range | Description |
|----------|------|---------|-------|-------------|
| `style` | string | `'cross'` | `'cross'` / `'circle'` / `'dot'` | Crosshair shape |
| `color` | string | `'#00ff88'` | Any hex color | Crosshair color |
| `barLength` | number | `14` | 4–40 px | Length of cross bars / ring thickness |
| `barThickness` | number | `2` | 1–8 px | Thickness of bars and ring border |
| `gap` | number | `0` | 0–20 px | Static gap/offset from center to where bars begin (additive with dynamic spread) |
| `showDot` | boolean | `true` | — | Center dot visible |
| `dotSize` | number | `4` | 2–12 px | Center dot diameter |
| `dotShape` | string | `'circle'` | `'circle'` / `'square'` / `'diamond'` / `'triangle'` / `'cross'` | Center dot shape variant |
| `showGlow` | boolean | `true` | — | Drop-shadow glow effect |
| `opacity` | number | `1.0` | 0.1–1.0 | Overall crosshair opacity |
| `showAccuracy` | boolean | `true` | — | Show dynamic spread (accuracy visualization) |
| `circleRadius` | number | `20` | 6–60 px | Static ring radius for circle style when showAccuracy is off |
| `tShape` | boolean | `false` | — | Hide top bar for T-shape crosshair (cross style only) |
| `showOutline` | boolean | `false` | — | Dark outline/border around all crosshair elements |
| `outlineThickness` | number | `2` | 1–4 px | Outline border thickness |
| `outlineColor` | string | `'#000000'` | Any hex color | Outline border color |
| `showOuterLines` | boolean | `false` | — | Second layer of crosshair arms (cross style only) |
| `outerLength` | number | `6` | 2–30 px | Outer line bar length |
| `outerThickness` | number | `2` | 1–8 px | Outer line bar thickness |
| `outerOffset` | number | `10` | 0–40 px | Outer line offset from inner bars |
| `outerOpacity` | number | `1.0` | 0.1–1.0 | Outer line opacity |
| `scaleWithResolution` | boolean | `false` | — | Scale crosshair consistently across displays (reference: 1080p) |

#### Customization API

```js
window.CROSSHAIR_DEFAULTS                      // default values for all properties
window.loadCrosshairGlobal()                    // read crosshair_global from localStorage (or {})
window.saveCrosshairGlobal(delta)               // write global overrides to localStorage
window.loadCrosshairHero(heroId)                // read crosshair_[heroId] delta from localStorage
window.saveCrosshairHero(heroId, delta)         // write hero delta to localStorage
window.resetCrosshairGlobal()                   // remove crosshair_global from localStorage
window.resetCrosshairHero(heroId)               // remove crosshair_[heroId] from localStorage
window.resolveCrosshairConfig(heroId)           // resolve: hero defaults → global → per-hero
window.applyCrosshairConfig(config)             // apply resolved config to live #crosshair DOM

// ADS crosshair API
window.loadCrosshairADSGlobal()                // read crosshair_ads_global from localStorage
window.saveCrosshairADSGlobal(delta)           // write ADS global overrides
window.loadCrosshairADSHero(heroId)            // read crosshair_ads_[heroId] delta
window.saveCrosshairADSHero(heroId, delta)     // write ADS hero delta
window.resetCrosshairADSGlobal()               // remove crosshair_ads_global
window.resetCrosshairADSHero(heroId)           // remove crosshair_ads_[heroId]
window.resolveADSCrosshairConfig(heroId)       // resolve ADS config; returns null if copyPrimary is true
```

#### CSS Variables

The crosshair DOM element uses these CSS custom properties, set by `applyCrosshairConfig()`:

| Variable | Default | Description |
|----------|---------|-------------|
| `--ch-bar-length` | `14px` | Bar length for cross style |
| `--ch-bar-thickness` | `2px` | Bar/ring border thickness |
| `--ch-dot-size` | `4px` | Center dot diameter |
| `--ch-color` | `#00ff88` | Crosshair color |
| `--spread` | `10px` | Dynamic spread (set by game modes) |
| `--ch-gap` | `0px` | Static gap/offset from center |
| `--ch-outline-thickness` | `2px` | Outline border thickness |
| `--ch-outline-color` | `#000000` | Outline border color |
| `--ch-outer-length` | `6px` | Outer line bar length |
| `--ch-outer-thickness` | `2px` | Outer line bar thickness |
| `--ch-outer-offset` | `10px` | Outer line offset from inner bars |
| `--ch-outer-opacity` | `1.0` | Outer line opacity |

#### Toggle Classes

| Class | Effect |
|-------|--------|
| `.ch-hide-dot` | Hides the center dot element |
| `.ch-no-glow` | Removes `drop-shadow` filter from all crosshair elements |
| `.ch-show-outline` | Adds `box-shadow` outline around bars, ring, and dot. Triangle and cross dot shapes use `filter: drop-shadow()` instead (their `box-shadow` is suppressed with `none`) since box-shadow can't trace CSS-border triangles or pseudo-element crosses |
| `.ch-t-shape` | Hides top bar (and outer top bar) for T-shape |
| `.ch-dot-square` | Square dot (border-radius: 0) |
| `.ch-dot-diamond` | Diamond dot (rotated 45deg square) |
| `.ch-dot-triangle` | Triangle dot (CSS border trick). Outline uses `filter: drop-shadow()` via `.ch-show-outline.ch-dot-triangle` |
| `.ch-dot-cross` | Cross-shaped dot (pseudo-element lines). Outline uses `filter: drop-shadow()` via `.ch-show-outline.ch-dot-cross` |
| `.ch-show-outer` | Shows outer line bars |

#### Editor Features

- **Global vs Per-Hero mode**: Toggle between editing baseline (all heroes) or overrides for a specific hero
- **Live preview**: Miniature crosshair renders in preview box, updates on every input change
- **Override highlighting**: In Per-Hero mode, properties that differ from global are highlighted green
- **Reset to Defaults**: Clears global overrides (global mode) or hero overrides (per-hero mode), including ADS overrides
- **Persistence**: All changes saved to localStorage and survive page reloads
- **Hero switch integration**: `applyHeroToPlayer()` calls `resolveCrosshairConfig()` + `applyCrosshairConfig()` so per-hero crosshair settings take effect during gameplay
- **Numeric slider values**: Range sliders have paired number inputs for exact value entry with bidirectional sync
- **Gap / Offset**: Static distance from center to where bars/ring begin (additive with dynamic spread)
- **Outline / Border**: Dark outline around all crosshair elements via `box-shadow`
- **T-Shape**: Hide top bar for clearer target visibility (cross style only)
- **Dot shape variety**: Circle, square, diamond, triangle, and cross dot shapes
- **Outer lines**: Second layer of crosshair arms with independent length, thickness, offset, and opacity
- **Scale with resolution**: Consistent crosshair size across displays (reference: 1080p)
- **ADS-specific crosshair**: Separate config that activates during scope/ADS, with "Copy Primary" toggle

#### ADS Crosshair

The ADS crosshair system uses separate storage keys (`crosshair_ads_global`, `crosshair_ads_[heroId]`) with a `copyPrimary: true` default. When `copyPrimary` is true (default), the ADS crosshair is identical to the primary crosshair. When set to false, a full independent ADS crosshair config can be customized.

The crosshair swap is immediate — it triggers the moment the ADS button is pressed/released, not when the FOV zoom animation completes. On ADS button press, `updateScopeADS()` saves the primary config, resolves the ADS config, and applies it. On button release, the primary config is restored immediately. `resetScopeADS()` also restores the primary if an ADS config was active.

### Spread

Spread is converted from weapon radians to screen pixels using camera FOV (`spreadRadToPx()`), so the crosshair accurately represents where shots land regardless of FOV settings. `sharedSetCrosshairBySprint()` is called every frame by game modes to toggle between base and sprint spread.

### Scope / ADS System

Fully implemented in `crosshair.js`:

```js
updateScopeADS(weapon, isADSHeld, dt) → { adsActive, spreadMultiplier }
resetScopeADS()
```

- Lerps camera FOV between default (75) and `weapon.scope.zoomFOV` at speed 12
- Fades crosshair opacity based on zoom progress (invisible when fully scoped)
- Returns `spreadMultiplier` for use by firing code (e.g., Marksman's 0.15x while scoped)
- `resetScopeADS()` called on hero switch, round end, death

### Weapon Scope Config

```js
weapon.scope = {
  type: 'scope' | 'ironsights',   // visual type (for future overlay)
  zoomFOV: 35,                     // target FOV when ADS
  spreadMultiplier: 0.15           // multiplied against base spread while ADS
}
```

## HUD (`hud.js`)

### Standard HUD Elements

| Element | DOM ID | Description |
|---------|--------|-------------|
| Health bar | `healthFill` | Width % based on current/max health |
| Ammo display | `ammoDisplay` | "current/magSize" or infinity symbol for magSize 0 |
| Reload indicator | `reloadIndicator` | Shown during reload, dims crosshair |
| Stamina bar | `staminaBarContainer` / `staminaFill` | White bar above health bar; drains while sprinting, regens when idle |
| Melee cooldown | `meleeCooldown` | SVG circular timer showing melee cooldown progress |
| Weapon name | `weaponNameDisplay` | Hero/weapon name (training range) |

### Mana Bar

```js
window.updateManaHUD(mana, maxMana)  // show/update mana bar; pass null to hide
```

DOM: `#manaBarContainer` > `#manaBar` > `#manaFill` + `#manaText`. Shown only for heroes with a mana system (e.g., Mage).

### Ability HUD

```js
window.updateAbilityHUD(hudState)  // array of {id, name, key, cooldownPct, isActive, isReady}
```

DOM: `#abilityHUD` container. Dynamically creates/reconciles ability slot elements with:
- SVG icon from `ABILITY_ICONS` registry (keyed by ability ID)
- Key label (Q/E/F/C/RMB)
- Cooldown overlay that recedes upward as cooldown progresses
- CSS classes: `.ready`, `.active`, `.on-cooldown`

### ABILITY_ICONS Registry

`hud.js` exports `window.ABILITY_ICONS` — an object mapping ability IDs to inline SVG strings. Used by the ability HUD, hero select UI, and dev hero editor. Current icons: `dash`, `grappleHook`, `unlimitedAmmo`, `teleport`, `piercingBlast`, `meditate`.

### Weapon State Machine

Shared reload/fire logic in `hud.js` (tightly coupled with HUD updates):

```js
sharedHandleReload(weapon, now, heroId)     // check if reload finished, refill ammo
sharedStartReload(weapon, now, heroId)      // initiate reload (magSize 0 = no reload)
sharedCanShoot(weapon, now, cooldownMs)     // check fire readiness
```

## Menu System

### Menu Navigation (`menuNavigation.js`)

Menus are DOM elements toggled via CSS `hidden` class through `showOnlyMenu(id)`. Menu IDs include: `mainMenu`, `startGameMenu`, `gameSetupMenu`, `lobbyMenu`, `trainingMenu`, `resultMenu`, `postMatchResults`.

Settings (sensitivity, FOV, player name) persist in `localStorage`.

### Menu Renderer (`menuRenderer.js`)

Renders menu DOM from JSON config objects. `loadCustomMenus()` fetches saved menus from `/api/menus` and replaces hardcoded HTML with custom layouts. Used at startup by both `game.js` and `devApp.js`.

### Settings Overlay

ESC during gameplay opens `#settingsOverlay` instead of immediately exiting. Managed by `modeFFA.js`:
- `toggleSettingsOverlay()` — toggle visibility, release/reacquire pointer lock
- `isSettingsOpen()` — check state
- Tabs: Keybinds (interactive rebinding editor), Crosshair (full customization editor)
- Footer: "Leave Game" (exits to menu) and "Resume" (closes overlay)

## Key Files

| File | Role |
|------|------|
| `input.js` | Keyboard/mouse input, pointer lock, remappable keymaps, split-view forwarding |
| `crosshair.js` | Crosshair rendering, spread calculation, scope/ADS system |
| `hud.js` | Health/ammo/reload/stamina/mana/ability HUD, weapon state machine, ability icon registry |
| `menuNavigation.js` | Menu toggle, settings persistence, game setup UI, lobby UI |
| `menuRenderer.js` | JSON config → DOM menu rendering, custom menu loading |
