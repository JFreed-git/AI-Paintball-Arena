# Dev Workbench Reference

Consult this doc when working on: the Electron app, hero editor, weapon model builder, menu builder, map editor, split-screen mode, dev console, or any dev-specific UI/architecture.

## Overview

The dev workbench is a standalone **Electron desktop app** (`npm run dev`). It loads all the same game JS files as `index.html` but replaces `game.js` (bootstrap) with dev-specific files. Includes `devConsole.js` for in-game debug tools. No game server needed — filesystem access is provided directly via Electron's `contextBridge`.

### Launch

```bash
# Dev workbench (standalone, no server needed):
/opt/homebrew/bin/npm run dev

# Game server (for players, no dev tools exposed):
/opt/homebrew/bin/node server.js
```

## Features

### Split-Screen (`devSplitScreen.js`)
Two independent game iframes side by side, each starting at the main menu. Host a lobby from one, join from the other. A control bar at top-center lets you click to acquire pointer lock (play mode) or close to stop. In play mode, the overlay captures input and forwards to the active iframe via postMessage; Tab switches iframes; ESC releases pointer lock back to menu mode. Hero select between rounds auto-releases pointer lock. Each iframe's HUD is self-contained.

### Hero Editor (`devHeroEditor.js`)
Four-view flow: **Gallery → Hub → Editor / Ability Sub-view**.
- **Gallery**: All heroes as cards with rename/delete. "Create New Hero" button.
- **Hub**: Full summary card (identity, stats as baseline + delta + effective, weapon, abilities with icons, action buttons). Click "Edit" for full editor, or click an ability for the Ability Sub-view.
- **Ability Sub-view**: Dedicated editor for individual abilities (params, key, cooldown, duration, maxCharges).
- **Editor**: Three-column layout — left sidebar (character/stats/weapon form), 3D viewport (orbit camera with floating toolbar for view mode/FP View), right panel (hitbox segments or body parts with undo/redo, click-to-select, drag-to-move, shape-specific resize handles, isHead checkbox for head designation). Both sidebars collapsible.

### Weapon Model Builder (in `devHeroEditor.js`)
Compose weapon models from box/cylinder parts with a live orbit-camera 3D preview. Register models into `WEAPON_MODEL_REGISTRY`.

### Menu Builder (`menuBuilder.js`)
Visual drag-and-drop editor. Three-column layout: left (menu selector, element list), viewport (live DOM preview with draggable/resizable elements), right (element properties). Supports all element types (heading, text, button, slider, select, inputs, divider, image). Grid snapping, undo/redo, save/load, reset to defaults. Custom menus override game HTML via `loadCustomMenus()`.

### Map Editor (`mapEditor.js`)
Gallery view showing all saved maps as cards. Click to open editor; exit returns to gallery. "Edit Training Range" button opens the training-range map directly. Full visual editor with all shape types, mirror modes (Z/X/Quad), multi-select, copy/paste, flexible spawn placement, arena boundary visualization, player-mode preview.

**Training entities**: Target and Bot toolbar tools for placing training range entities. Targets are static markers (position with Y offset). Bots have configurable hero (dropdown), patrol speed, and multi-waypoint patrol paths. Waypoints appear as draggable blue spheres connected by path lines. Select a waypoint to edit its Y value or delete it; use "+ Waypoint" to extend the path. All training entities are stored in the map's `trainingTargets` and `trainingBots` arrays and persist through save/load/undo.

### Dev Console (`devConsole.js`)
Press C during gameplay. Hitbox visualization, god mode, unlimited ammo, spectator camera, AI state display.

### Launch Game
"Launch Game" button opens the full game in a fullscreen iframe. Auto-starts server if needed, loads `localhost:3000` with polling/retry. Close button returns to workbench.

### Server Control
"Server" button in sidebar with status dot (gray/amber/green/red). Click to start/stop `node server.js`. Collapsible log panel shows live server output. Auto-stops on window close/reload.

## Key Architecture Decisions

- **`devApp.js` replaces `game.js`** but provides the same globals (`scene`, `camera`, `renderer`) and functions (`setFirstPersonWeapon`, `clearFirstPersonWeapon`). It overrides `showOnlyMenu` to restore dev UI when game modes end. `switchPanel` manages gallery views, hub views, and expanded editor layouts. `hideGameModeUI()` hides all dev UI for full-screen gameplay.
- **Fetch interception**: `electron-fetch-shim.js` monkey-patches `window.fetch` when `window.devAPI` exists (Electron). All `/api/*` calls route to filesystem. When `devAPI` doesn't exist (web), fetch works normally — **zero changes** needed in game code.
- **Socket.IO**: Not loaded in `dev.html`. Split-screen launches iframes that load the full game (including Socket.IO) from localhost:3000.

## Dev Workbench Files

| File | Purpose |
|------|---------|
| `electron-main.js` | Electron entry point. Creates BrowserWindow, loads `dev.html` with preload script. |
| `electron-preload.js` | Exposes `window.devAPI` via `contextBridge` — filesystem CRUD + server process management. |
| `electron-fetch-shim.js` | Monkey-patches `fetch` to intercept `/api/*` calls → filesystem via `devAPI`. |
| `interactionEngine.js` | Shared 3D interaction: orbit camera, click/drag/resize controllers. |
| `dev.html` | Three-column layout HTML. Loads shared game JS + dev-specific files. |
| `devApp.css` | Layout styles for three-column layout, collapsible sidebars, floating toolbars, split-screen HUD. |
| `devApp.js` | Dev bootstrap. Panel switching, gallery views, expanded layout management. |
| `devSplitScreen.js` | Split-screen: two iframes, overlay input forwarding, Tab to switch. |
| `devHeroEditor.js` | Hero editor (gallery/hub/editor/ability views), weapon model builder. |
| `devAudioManager.js` | Hero sound assignment UI: assign audio files to per-hero sound events. |
| `menuBuilder.js` | Visual menu builder: drag/resize/snap, undo/redo. |
