# Input and UI Reference

Consult this doc when working on: keyboard/mouse input, keybindings, settings overlay, crosshair rendering, ADS/scope, HUD elements, menus, or pointer lock.

## Input System (`input.js`)

### Input Ownership — the three singletons

`input.js` owns three things, and **nothing else may duplicate them**. Before this existed,
every overlay assembled its own combination of ~8 loose booleans to decide whether input
should apply, none of them agreed, and the result was a family of stuck-key and
pointer-lock bugs (see task 058).

| API | Owns | Use it when |
|-----|------|-------------|
| `isGameplayInputLive()` | *"Should input drive the player right now?"* | Any tick, overlay, or handler deciding whether to act on input. **Do not invent another boolean.** |
| `resetInputState()` | The only way to flush held input | Any time input could be stranded: overlay open, mode exit, death, focus loss |
| `setGameplayInputBlocked(reason, blocked)` | The block registry `isGameplayInputLive()` consults | Opening/closing an overlay. Blocking also flushes held input, so a key down at open-time cannot latch |
| `requestGameplayPointerLock()` | The only pointer-lock acquirer | Any time you want the cursor back. It refuses when no match is running |

**These are assigned to `window` explicitly, and must stay that way.** `input.js` is the only
file in the project not wrapped in an IIFE, so a top-level `function foo()` lands on `window`
by accident. Their callers live in *other* files (`menuNavigation.js`, `heroSelectUI.js`) and
every call is guarded with `typeof window.foo === 'function'` — so if this file is ever wrapped
and the exports are left implicit, the guards shrug, **the settings overlay silently stops
blocking input, and nothing throws.** `test-input.js` loads an IIFE-wrapped copy and asserts
each name is still reachable; that test is the tripwire.

An overlay blocks input; it does **not** pause the world. The mode tick keeps running, so bots
still act while the settings menu is open. Input goes neutral — the game does not stop.

There is no "resume on close": opening an overlay *flushes* held input on purpose, so a key
held across it must be pressed again. Flushing and resuming are mutually exclusive and the
flush is the one that prevents latched keys.

`isGameplayInputLive()` returns true only while a mode is active **and** nothing is
blocking: settings overlay, hero select, dev console, round transition, editor, or an
explicit block. Overlays that aren't covered by those flags register themselves with
`setGameplayInputBlocked(reason, bool)` — which also flushes held input, so a key held as
the overlay opens can't latch on.

Keyboard input is gated at the source (`onGlobalKeyDown` early-returns when input isn't
live), so an open overlay cannot move or fire the player. **Key-up is deliberately never
gated** — a key-up can only ever *clear* state, and refusing to process it is exactly how
keys latch.

### ESC has one owner

ESC reaches the game through **two** entry points and you don't get to pick which:
the `Escape` keydown, and `pointerlockchange` (because the browser exits pointer lock on
Escape itself). Both funnel into `handleEscapeRequest()`, so the behaviour is identical
either way. **ESC pauses into the settings overlay; it never leaves the match.** With no
match running it does nothing.

(For the record: Chrome *does* deliver the Escape keydown, and it arrives *before* the
unlock event — verified in a real browser. The two paths are unified anyway, so the
behaviour no longer depends on that ordering holding.)

**ESC does not eject you from the match — measured, not assumed.** The original review flagged
"ESC may eject the player rather than open Settings" as *unproven, cannot be settled statically*.
It was settled by playing it: a real Escape into a **live FFA round** (real Chrome, tick advancing,
`roundActive: true`) leaves `ffaActive` and `roundActive` true and opens Settings. **Refuted.**

### Asking for the pointer lock

`requestPointerLock()` fails **two different ways**, and both have to be swallowed or a refused
lock becomes an uncaught error inside whatever tick asked for it:

- a **synchronous throw** — `WrongDocumentError` on a detached/headless document, `SecurityError`
  without a user gesture;
- a **rejected promise** — newer Chrome, e.g. re-requesting too soon after a user pressed Escape.

So **nothing may call `el.requestPointerLock()` directly.** Two owners, and the split matters:

| Use | Call | What it decides |
|-----|------|-----------------|
| Gameplay re-lock | `window.requestGameplayPointerLock()` | *Should* we lock (asks `isGameplayInputLive()`) **and** locks safely |
| Anywhere else (map editor, overlays) | `window.safeRequestPointerLock(el)` | **Only** safety. The caller owns the decision |

The map editor must use the second: `isGameplayInputLive()` is false while the editor is active,
so routing it through the gameplay acquirer would refuse the lock *and* target the wrong canvas.

A `try/catch` alone is **not** a guard here — it catches the throw and lets the rejected promise
escape. That half-guard shipped in `devConsole.js`, which loads in the game, not just the workbench.

### Field of View has one owner

`camera.fov` is the player's setting, owned by `menuNavigation.js`, which pushes it to
`crosshair.js` via `window.setDefaultFOV(fov)`. **ADS only ever applies a zoom on top of
that base** — it must never treat a hardcoded value as the default, or the FOV slider
silently stops working.

### Key labels come from the keymap

Never hardcode `'Q'` for ability 1. Ask `window.getKeyLabelForAction(action)`, which
reverse-looks-up the live keymap and returns `'--'` when the action is unbound. The HUD
(`hud.js`) and the hero cards (`heroSelectUI.js`) both use it, so a rebound ability shows
its real key instead of telling the player to press a key that does nothing.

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

### Three-Tier Layered Keymap Resolution

Keybinds use a three-tier resolution model with sparse delta overrides:

```
Tier 1: _defaultKeymap          (hardcoded in input.js, immutable)
Tier 2: keymap_global           (localStorage — user's baseline customizations)
Tier 3: keymap_[heroId]         (localStorage — per-hero overrides)
```

Both Tier 2 and 3 are **sparse delta objects** — they only store keys the user changed. A `null` value means "remove this default key." Resolution: deep-copy defaults → merge global deltas → merge hero deltas.

**The sparse-delta contract is load-bearing.** Never write a fully-resolved keymap into a
delta slot — it would pin that hero's bindings against every future global override. A
corrupt or absent delta degrades to `{}` (note that `JSON.parse('null')` *succeeds*, so a
try/catch alone is not enough — the parsed value must be checked for being a non-null,
non-array object).

Key API functions: `resolveKeymap(heroId)`, `applyResolvedKeymap(heroId)`, `loadGlobalKeymap()`, `saveGlobalKeymap()`, `loadHeroKeymapOverrides(heroId)`, `saveHeroKeymapOverrides()`, `setGlobalKeyBinding()`, `setHeroKeyBinding()`, `resetGlobalKeymap()`, `resetHeroKeymap()`. All exposed on `window` — see `input.js` for the full API.

`applyResolvedKeymap()` flushes input state, because rebinding a key *while it is held*
would otherwise latch that action on forever. All hero-select paths call it (training,
FFA pre-round, and FFA respawn swap) — per-hero keybinds used to apply only in training.

**Rebinding releases by action, not by key code.** An action can hold more than one key
(sprint ships on both shift keys), so rebinding it must release *all* of them, or the
extras stay bound but invisible in the editor.

> A previous flat keymap API (`setKeyBinding`, `resetKeymap`, `loadKeymapForHero`,
> `saveKeymapForHero`, `getDefaultKeymap`) was **deleted** in task 058 — it was superseded
> by the three tiers above and had no callers. Don't reintroduce it.

### Interactive Keybind Editor

The settings overlay (ESC menu) Keybinds tab provides a fully interactive editor:

- **Click-to-rebind**: Click any key cell → press the new key → binding updates immediately
- **Auto-swap on conflict**: If the new key is already bound to another action, both swap
- **Global vs Per-Hero mode**: Toggle at top. Global mode edits baseline bindings; Per-Hero mode edits overrides for a specific hero
- **Override highlighting**: In Per-Hero mode, keys that differ from global are shown in green
- **Reset to Defaults**: Clears global or hero overrides depending on mode
- **Persistence**: All changes saved to localStorage
- **Hero select integration**: `heroSelectUI.js` calls `applyResolvedKeymap(heroId)` when a hero is selected

### Right-Click Dual Use

Right-click (`secondaryDown`) serves dual purpose depending on the hero:
- **Most heroes**: ADS/scope zoom (handled by `crosshair.js` `updateScopeADS()`)
- **Heroes with an ability bound to `secondaryDown`**: Activates that ability instead of ADS (e.g., Mage's Piercing Blast)

### Split-View Input Forwarding

In dev workbench split-screen mode, the parent overlay captures input and forwards it to iframes via `postMessage` events: `svMouseMove`, `svMouseDown`, `svMouseUp`, `svKeyDown`, `svKeyUp`, `svResetKeys`.

## Crosshair System (`crosshair.js`)

### Styles

Three base crosshair styles: `cross` (4-bar crosshair + optional center dot), `circle` (ring + center dot), and `dot` (center dot only). Style and color are set per-weapon in the hero JSON via `weapon.crosshair`.

### Crosshair Customization

The ESC menu Crosshair tab provides full customization using a three-tier layered resolution model (same pattern as keybinds):

```
Tier 1: hero.weapon.crosshair  (from hero JSON — immutable defaults)
Tier 2: crosshair_global       (localStorage — baseline overrides for all heroes)
Tier 3: crosshair_[heroId]     (localStorage — per-hero overrides)
```

Tiers 2 and 3 are sparse delta objects — only changed properties are stored.

Customizable properties include: style, color, bar dimensions, gap, dot (size/shape/visibility), glow, opacity, accuracy visualization, T-shape mode, outline (thickness/color), outer lines (length/thickness/offset/opacity), and resolution scaling. See `CROSSHAIR_DEFAULTS` in `crosshair.js` for the full property list and defaults.

The crosshair DOM element is styled via CSS custom properties (e.g., `--ch-bar-length`, `--ch-color`, `--spread`) and toggle classes (e.g., `.ch-hide-dot`, `.ch-show-outline`, `.ch-t-shape`, `.ch-dot-square`). See `crosshair.js` and `style.css` for the full list.

Key API functions: `resolveCrosshairConfig(heroId)`, `applyCrosshairConfig(config)`, `loadCrosshairGlobal()`, `saveCrosshairGlobal()`, `loadCrosshairHero()`, `saveCrosshairHero()`, `resetCrosshairGlobal()`, `resetCrosshairHero()`. All exposed on `window`.

### ADS Crosshair

The ADS crosshair uses separate storage keys (`crosshair_ads_global`, `crosshair_ads_[heroId]`) with a `copyPrimary: true` default. When `copyPrimary` is true, ADS uses the same crosshair as primary. When false, a fully independent ADS crosshair can be configured.

The crosshair swap is immediate on ADS button press/release (not tied to FOV zoom animation). Parallel API: `loadCrosshairADSGlobal()`, `saveCrosshairADSGlobal()`, `resolveADSCrosshairConfig()`, etc.

### Editor Features

- **Global vs Per-Hero mode** toggle
- **Live preview** miniature crosshair
- **Override highlighting** (green in Per-Hero mode)
- **Reset to Defaults** (clears overrides including ADS)
- **Numeric sliders** with paired number inputs for exact values
- **ADS-specific crosshair** separate config with "Copy Primary" toggle
- **Persistence** to localStorage
- **Hero switch integration**: `applyHeroToPlayer()` calls `resolveCrosshairConfig()` + `applyCrosshairConfig()`

### Spread

Spread is converted from weapon radians to screen pixels using camera FOV (`spreadRadToPx()`), so the crosshair accurately represents where shots land regardless of FOV settings. `sharedSetCrosshairBySprint()` is called every frame by game modes to toggle between base and sprint spread.

### Scope / ADS System

Implemented in `crosshair.js`. `updateScopeADS(weapon, isADSHeld, dt)` lerps camera FOV between default and `weapon.scope.zoomFOV`, fades crosshair opacity, and returns a `spreadMultiplier` for firing code. `resetScopeADS()` restores defaults on hero switch, round end, or death.

Weapon scope config lives in each hero's JSON under `weapon.scope` with fields: `type` (scope/ironsights), `zoomFOV`, and `spreadMultiplier`. See the hero JSON files for per-hero values.

## HUD (`hud.js`)

### Standard HUD Elements

| Element | DOM ID | Description |
|---------|--------|-------------|
| Health bar | `healthFill` | Width % based on current/max health |
| Ammo display | `ammoDisplay` | "current/magSize" or infinity symbol |
| Reload indicator | `reloadIndicator` | Shown during reload, dims crosshair |
| Stamina bar | `staminaBarContainer` / `staminaFill` | White bar above health bar; drains while sprinting |
| Melee cooldown | `meleeCooldown` | SVG circular timer |
| Weapon name | `weaponNameDisplay` | Hero/weapon name (training range) |
| Enemy health bar | `enemyHealthContainer` / `enemyHealthFill` | Shows target hero name + HP on hit; auto-hides after 2s |

### Mana Bar

`window.updateManaHUD(mana, maxMana)` shows/updates the mana bar; pass null to hide. DOM: `#manaBarContainer` > (`#manaBar` > `#manaFill`) + `#manaText` — note `#manaText` is a *sibling* of `#manaBar`, not a child. Shown only for heroes with a mana system.

### Ability HUD

`window.updateAbilityHUD(hudState)` takes an array of `{id, name, key, cooldownPct, isActive, isReady, charges?, maxCharges?}` and renders ability slots with SVG icons from the `ABILITY_ICONS` registry, key labels, cooldown overlays, and charge badges. Charge-based abilities display a `.charge-badge` (top-right of slot) showing the current charge count. CSS classes: `.ready`, `.active`, `.on-cooldown`.

### ABILITY_ICONS Registry

`window.ABILITY_ICONS` maps ability IDs to inline SVG strings. Used by the ability HUD, hero select UI, and dev hero editor. To add a new icon, add an entry in `hud.js`.

### Weapon State Machine

Shared reload/fire logic in `hud.js`:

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

Renders menu DOM from JSON config objects. `loadCustomMenus()` fetches saved menus from `/api/menus` and replaces hardcoded HTML with custom layouts.

### Settings Overlay

ESC during gameplay opens `#settingsOverlay` instead of exiting the match. Owned by
**`menuNavigation.js`** (NOT `modeFFA.js`, which has no reference to it):
- `toggleSettingsOverlay()` — toggle visibility, release/reacquire pointer lock
- `isSettingsOpen()` — check state

`input.js` only *dispatches* ESC to it (see **ESC has one owner** above) and treats it as a
blocker in `isGameplayInputLive()`.
- Tabs: Keybinds (interactive rebinding editor), Crosshair (full customization editor)
- Footer: "Leave Game" (exits to menu) and "Resume" (closes overlay)

## Key Files

| File | Role |
|------|------|
| `input.js` | Keyboard/mouse input, pointer lock, remappable keymaps, split-view forwarding |
| `crosshair.js` | Crosshair rendering, spread, scope/ADS, customization persistence |
| `hud.js` | Health/ammo/reload/stamina/mana/ability HUD, enemy health bar on hit, weapon state machine, ability icon registry |
| `menuNavigation.js` | Menu toggle, settings persistence, game setup UI, lobby UI |
| `menuRenderer.js` | JSON config → DOM menu rendering, custom menu loading |
