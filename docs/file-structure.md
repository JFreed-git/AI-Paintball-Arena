# File Structure Reference

Consult this doc when working on: module dependencies, script load order, understanding which file owns which functionality, or adding new scripts.

## File Table

### Game Files (loaded in index.html)

| File | Purpose |
|------|---------|
| `config.js` | Shared constants (`GAME_CONFIG`), hit candidate provider registry (`registerHitCandidateProvider`, `unregisterHitCandidateProvider`, `getAllHitCandidates`) |
| `vfxRegistry.js` | Centralized VFX lifecycle tracker — prevents orphaned RAF chains and DOM overlays during game transitions. `vfxCleanupAll()` force-cancels everything. |
| `audio.js` | Web Audio sound engine: synthesis playback, file-based hero sounds via `hero_sounds.json`, spatial audio |
| `weapon.js` | `Weapon` class — stats + state, `reset()` for rounds |
| `weaponModels.js` | `WEAPON_MODEL_REGISTRY` — model type keys → `THREE.Group` builders; GLTF/GLB loading |
| `physics.js` | 3D movement engine: gravity, jumping, sprint stamina, ground detection, collision |
| `crosshair.js` | Crosshair rendering, spread, scope/ADS system, three-tier layered customization + persistence |
| `hud.js` | Shared HUD: reload state machine, health/ammo/stamina/mana bars, enemy health bar on hit, ability cooldown icons + charge badges, `ABILITY_ICONS` SVG registry |
| `roundFlow.js` | Round banners and countdown sequence |
| `heroes.js` | Hero registry, `applyHeroToPlayer()`, baseline system, `loadHeroesFromServer()` |
| `abilities.js` | `AbilityManager` — effect registry, cooldowns, activation, mana system, weapon modifiers, `DeployableEntity` class |
| `heroSelectUI.js` | Card-based hero selection overlay |
| `menuRenderer.js` | Menu config → DOM renderer, `loadCustomMenus()` |
| `input.js` | Keyboard/mouse input, pointer lock, remappable keymap system (global + per-hero) |
| `environment.js` | Scene setup — lights, sky, fog, ground plane |
| `player.js` | `Player` class — segmented hitbox, body parts mesh, weapon, `AbilityManager`, shared input pipeline (`applyMovementFreezes`, `applyCombatSuppression`, `syncCameraWithModeCheck`) |
| `arenaBuilder.js` | Shared arena construction helpers |
| `arenaCompetitive.js` | Competitive arena with waypoints and symmetric spawns |
| `arenaTraining.js` | Training range with shooting lanes and bot patrol routes |
| `mapFormat.js` | Map JSON serialization, shape types, collider generation, `buildArenaFromMap()` |
| `mapSchema.js` | Map validation (`validateMap()`), `normalizeSpawns()`, pure-data colliders. No THREE/DOM, so `validate.js` gates every map in tier-1 with no browser. Asks `physics.js isPointClear()` what is solid rather than owning a copy — see [physics-and-arenas.md](physics-and-arenas.md) |
| `mapThumbnail.js` | Overhead map thumbnail renderer (offscreen orthographic scene) |
| `menuNavigation.js` | Menu toggle via `showOnlyMenu(id)`, settings persistence, game setup UI, lobby UI |
| `projectiles.js` | `sharedFireWeapon()`, projectile/hitscan, ray intersection per shape, lock-on tracking |
| `weaponModifiers.js` | Shared weapon modifier post-damage effects (lifesteal stacks, healing, overlays). Used by both FFA and Training modes. |
| `aiOpponent.js` | Multi-state AI with A* pathfinding and playstyles |
| `trainingBot.js` | Configurable patrol bots for training range (accepts heroId, patrolSpeed, patrol path) |
| `modeTraining.js` | Training range thin adapter — owns `createTarget()` and `buildFromMapData()`, delegates to `modeFFA.js` via `startLocalFFA()` |
| `modeFFA.js` | FFA multiplayer + local sessions — host-authoritative, client prediction, team/elimination, AI bots, lobby, round flow, `startLocalFFA()` for training range |
| `ffaScoreboard.js` | Scoreboard overlay (Tab key) and post-match results |
| `game.js` | Bootstrap: creates `scene`/`camera`/`renderer`, master render loop, first-person weapon viewmodel |
| `devConsole.js` | Dev console: god mode, hitbox viz, spectator cam (toggle with 'C') |
| `server.js` | Express + Socket.IO relay server, REST API, production mode |
| `index.html` | Main HTML page with all DOM and script tags in dependency order |
| `style.css` | All CSS for menus, HUD, overlays, and game UI |

### Data Files

| Path | Purpose |
|------|---------|
| `heroes/*.json` | Hero definitions (stats, weapon, abilities, hitbox, body parts). `_global.json` is the baseline. |
| `maps/*.json` | Map definitions (dimensions, spawns, objects) |
| `menus/*.json` | Custom menu layouts |
| `sounds/*.json` | Sound synthesis definitions |
| `sounds/hero_sounds.json` | Hero + event → audio file mapping |
| `sounds/files/` | Uploaded `.wav`/`.mp3` audio files |

### Dev/Build Files

| File | Purpose |
|------|---------|
| `validate.js` | Automated test script (`npm test`): Tier 1 static analysis (JSON schemas, script order, cross-module refs) + Tier 2 Puppeteer headless smoke tests |
| `build.js` | Concatenates game scripts in order and minifies to `bundle.min.js` |
| `devAudioManager.js` | Hero sound assignment UI for dev workbench |
| `electron-main.js` | Electron entry point |
| `electron-preload.js` | `contextBridge` API for filesystem access |
| `electron-fetch-shim.js` | Routes `/api/*` fetch calls to filesystem in Electron |
| `interactionEngine.js` | Shared 3D interaction engine (orbit camera, click/drag) for dev editors |
| `devApp.js` | Dev workbench bootstrap (replaces `game.js` in dev.html) |
| `devHeroEditor.js` | Hero/weapon editor with 3D preview, gallery, hub view |
| `devSplitScreen.js` | Split-screen mode: two independent iframes |
| `menuBuilder.js` | Visual menu builder with drag-and-drop |
| `mapEditor.js` | Visual map editor with fly camera, training target/bot placement, waypoint editing |
| `devApp.css` | Dev workbench layout styles |
| `dev.html` | Dev workbench HTML |

## Script Load Order

### index.html (Game)

```
Three.js (CDN) → GLTFLoader (CDN) → Socket.IO (CDN) →
config.js → vfxRegistry.js → audio.js → weapon.js → weaponModels.js → physics.js → crosshair.js →
hud.js → roundFlow.js → heroes.js → abilities.js → heroSelectUI.js →
menuRenderer.js →
input.js → environment.js →
player.js → arenaBuilder.js → arenaCompetitive.js → arenaTraining.js →
mapSchema.js → mapFormat.js → mapThumbnail.js →
menuNavigation.js →
projectiles.js → weaponModifiers.js → aiOpponent.js → trainingBot.js →
modeTraining.js → modeFFA.js → ffaScoreboard.js →
game.js → devConsole.js
```

Note: `menuNavigation.js` loads after `mapFormat.js` and `mapThumbnail.js` because it depends on them for the game setup map grid.

Note: `mapSchema.js` sits between `physics.js` and `mapFormat.js`, and both sides of that are load-bearing. It reads `GROUND_Y` / `MAX_STEP_HEIGHT` / `isPointClear` from `physics.js` (and **throws** if they are absent rather than guessing), and `mapFormat.js` delegates `normalizeSpawns()` to it. Move it before `physics.js` and map validation dies loudly at startup. `build.js` lists it in the same position for the production bundle.

### dev.html (Electron Dev Workbench)

Loads the same shared scripts but replaces `game.js` with dev-specific bootstrap, swaps Socket.IO for the fetch shim, and omits `modeFFA.js`/`ffaScoreboard.js`/`mapThumbnail.js`:

```
Three.js (CDN) → GLTFLoader (CDN) → electron-fetch-shim.js → interactionEngine.js →
config.js → vfxRegistry.js → audio.js → weapon.js → weaponModels.js → physics.js → crosshair.js →
hud.js → roundFlow.js → heroes.js → abilities.js → heroSelectUI.js →
menuRenderer.js →
input.js → environment.js →
player.js → arenaBuilder.js → arenaCompetitive.js → arenaTraining.js →
mapSchema.js → mapFormat.js → menuNavigation.js → mapEditor.js →
projectiles.js → weaponModifiers.js → aiOpponent.js → trainingBot.js →
modeTraining.js → modeFFA.js →
menuBuilder.js → devAudioManager.js → devSplitScreen.js → devHeroEditor.js → devConsole.js → devApp.js
```

Note: dev.html omits `ffaScoreboard.js`, `mapThumbnail.js`, and `game.js` (replaced by dev-specific bootstrap). It includes `modeFFA.js` (required by `modeTraining.js` for `startLocalFFA()`). It adds `mapEditor.js`, `menuBuilder.js`, and other dev-only files.
