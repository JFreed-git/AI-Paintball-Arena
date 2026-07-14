# Game Modes Reference

Consult this doc when working on: FFA multiplayer, training range, round flow, scoreboard, lobby UI, game setup, or AI bot integration.

## FFA Multiplayer (`modeFFA.js`)

The primary competitive mode. Host-authoritative architecture supporting 2-8 players (human + AI bots) with Socket.IO networking.

### Architecture

- **Host** runs all game logic: physics, hit detection, damage, scoring, round flow. Broadcasts `snapshot` events at a fixed rate.
- **Client** sends `input` events each frame. Receives snapshots and applies them with client-side prediction (lerp reconciliation with a snap threshold for large teleports).
- **Unified input pipeline:** All players — including the host's own local player — are processed through the same `entity.input` interface. Input sources differ (host reads keyboard via `applyLocalInput()`, remote players read from socket `input` events), but both paths write to the same `entity.input` fields. Shared `Player` prototype methods handle state-dependent input overrides: `applyMovementFreezes(input)` zeros movement when meditating/building/grapple-stunned, `applyCombatSuppression(input)` zeros fire/melee when in ability previews, DP turret/drone mode, sprint lockout, etc., and `syncCameraWithModeCheck()` delegates to `syncCameraFromPlayer()` unless the DP ability is controlling the camera. Training range also runs through this same pipeline via `startLocalFFA()`, so new freeze/suppression states only need to be added in `player.js`.
- Game mode logic runs in its own `requestAnimationFrame` loop, separate from the main `animate()` loop in `game.js`.
- See `modeFFA.js` for lerp/snap constants and snapshot rate.

### Host Tick Phases (`simulateHostTick`)

The host tick runs in ordered phases to ensure hitboxes are current before ray tests:

1. **Phase 1 — Input + Physics:** For each human player, apply input to `entity.input`, call `entity.applyMovementFreezes(input)`, run `updateFullPhysics()`, sync mesh/hitboxes, call `entity.syncCameraWithModeCheck()`. Local player uses `applyLocalInput()`; remote players read from `state._remoteInputs[]`. Training bots and AI players are skipped.
2. **Phase 1b — AI:** `tickAIPlayers()` runs AI state machines, physics, and shooting for bot players.
3. **Phase 1b2 — Training Bots:** `tickTrainingBots()` updates patrol bots (training mode only).
4. **Phase 1b3 — Training Targets:** `tickTrainingTargets()` updates static target respawn timers (training mode only).
5. **Phase 1c — Abilities:** `abilityManager.update(dt)` and `activateAbilitiesForPlayer()` for all players (human + AI) in a single loop. Training bots are skipped.
6. **Phase 1d — Death sweep:** Catches kills from ability damage (abilities call `takeDamage()` but don't handle death/respawn directly). Training bots are skipped (they handle their own death/respawn).
7. **Phase 2 — Combat:** `entity.applyCombatSuppression(input)`, then `handleMelee()`, `handleShooting()`, `handleReload()` for all human players in a single loop — no distinction between host and remote. Training bots and AI players are skipped.
8. **Phase 3 — Projectiles:** `updateProjectiles(dt)` advances all live projectiles.
9. **Phase 4+:** Hitbox viz, weapon modifier overlays, HUD updates, snapshot broadcast.

### Session Lifecycle (two invariants worth knowing)

**The tick re-arms its `requestAnimationFrame` FIRST, before any work that can throw.**
It used to re-arm on its last line, which meant a single exception anywhere in the tick
skipped the re-arm and killed the game loop permanently — while `game.js`'s render loop
kept drawing, so the player saw a frozen-but-rendering world with no error. `tick()` now
re-arms up front and runs the body in a `try/catch`: one bad frame costs a frame, not the
match. A tick that throws on `MAX_CONSECUTIVE_TICK_ERRORS` frames in a row is treated as a
broken match and torn down cleanly (see `abortMatchOnTickFailure()` in `modeFFA.js`) rather
than spinning at 60fps forever. **Do not move the re-arm back to the end of the function.**

**Socket handlers are registered through a registry, so teardown is symmetric.**
The FFA socket is frequently `window._lobbySocket` — a *persistent singleton* that outlives
any one match. A listener left on it is **re-added, not replaced**, by the next match, so a
handler that isn't detached makes every event fire once per match ever started (two
projectiles per shot, two kills per kill, on the rematch). To make that impossible to get
wrong, `modeFFA.js` registers every listener through `on(event, fn)`, which records it in
`_socketHandlers`; `detachSocketHandlers()` tears down exactly what was attached in one call,
and `stopFFAInternal()` calls it *before* nulling the socket. **Register socket listeners via
`on()` / remove via `off()` — never call `socket.on()` directly**, or teardown won't know
about your handler. Regression coverage: `test-ffa-lifecycle.js`.

### Game Modes

| Mode | Description |
|------|-------------|
| FFA (Free-For-All) | Default. All players compete individually. First to kill limit wins the round. |
| TDM (Team Deathmatch) | `mode: 'tdm'`. Teams compete for combined kill count. Team colors assigned via lobby. |
| Elimination | `noRespawns` flag. No respawning — last player/team alive wins the round. |

### Match Flow

1. **Game Setup** (`gameSetupMenu`): Host selects map, mode, rounds to win, kill limit, elimination toggle
2. **Lobby** (`lobbyMenu`): Players join via room code, host adds AI bot slots, assigns teams. Host clicks "Start Game"
3. **Hero Select** (`heroSelectOverlay`): Timed hero selection before first round and between rounds
4. **Gameplay**: Round plays until kill limit reached or elimination. `roundFlow.js` handles countdown banners
5. **Round End**: Banner shows round winner. If rounds-to-win not reached, hero select → next round
6. **Match End**: `postMatchResults` screen shows final scoreboard with option to return to lobby or menu

### AI Bot Slots

The host can add up to 7 AI bot slots from the lobby. Each slot configures: hero (or random), difficulty (Easy/Medium/Hard), and team assignment. AI bots run client-side on the host using `aiOpponent.js`.

### Mana-Per-Shot

Before firing, the mode checks `weapon.manaCostPerShot > 0` and blocks the shot if insufficient mana. Mana is consumed on each shot. Both host-side (all players) and client-side (local player prediction) paths enforce this.

### Settings Overlay

ESC during gameplay opens the in-game settings overlay (`settingsOverlay`) instead of immediately exiting. The overlay has two tabs:
- **Keybinds**: Displays and allows remapping keybindings
- **Crosshair**: Full crosshair customization editor (style, color, gap, outline, t-shape, dot shapes, outer lines, opacity, resolution scale, ADS-specific crosshair)

"Leave Game" button in the settings overlay exits to main menu. "Resume" closes the overlay and re-locks the pointer.

### Key Exports

```
window.startFFAHost(roomId, settings)  — start hosting
window.joinFFAGame(roomId, playerName) — join as client
window.getFFAState()                   — current mode state (players, arena, etc.)
window.stopFFAInternal()               — clean shutdown
window.ffaActive                       — true while FFA is running
window.toggleSettingsOverlay()         — toggle ESC settings menu
window.isSettingsOpen()                — check if settings overlay is open
```

## Training Range (`modeTraining.js` → `modeFFA.js`)

Free practice mode with no rounds, scoring, or networking. Implemented as a **local-only FFA session** — `modeTraining.js` is a thin adapter that calls `window.startLocalFFA()` from `modeFFA.js`. This means training uses the same tick loop, combat pipeline, hit provider, and entity management as multiplayer FFA, just configured differently (no socket, no rounds, hero switching allowed, infinite kill limit).

### Architecture

- `modeTraining.js` owns the `createTarget()` factory and `buildFromMapData()` which constructs training entities from map data. It exposes `window._buildTrainingEntities()` for `modeFFA.js` to call.
- `modeFFA.js` owns `startLocalFFA()` / `startLocalFFASession()` which sets up a host-like FFA session with `socket = null`, `state.localId = '_local'`, and `state.trainingMode = true`.
- Training bots are registered in `state.players` with `isTrainingBot: true` and ticked via `tickTrainingBots()` in Phase 1b2 of the host tick. Static targets are in `state.trainingEntities` and ticked via `tickTrainingTargets()` in Phase 1b3.
- The FFA hit provider includes both training bots (via `state.players`) and static targets (via `state.trainingEntities`).
- Hero switching calls `window.switchFFAHero()` which updates the local player entry in-place.

### Features

- **Map-based loading**: By default loads `maps/training-range.json` via `fetchMapData()`. Falls back to the hardcoded `arenaTraining.js` arena if the map file can't be loaded. Custom maps with `trainingTargets`/`trainingBots` arrays can be played by passing `opts.mapName`.
- **Static targets**: Placed via map data's `trainingTargets` array. Each has a position `[x, yOffset, z]` where Y offset is relative to `GROUND_Y`.

  ⚠️ **The map layout and the `arenaTraining.js` fallback layout are two independent sets of targets, and only the map's runs in normal play.** The fallback appears *only* when the map fetch fails, so it can look healthy for months while the shipped range is empty — which is exactly what happened: `training-range.json` shipped `"trainingTargets": []` and the range had nothing to shoot at, while `arenaTraining.js` still carried a full nine-target layout that only a *failed* map load could reveal. If you change one, ask whether the other still agrees. **And note the units differ between them: `arenaTraining.js` uses an absolute `GROUND_Y`, while `trainingTargets` takes an OFFSET from it — so `GROUND_Y` maps to `0` here, and copying `-1` across sinks every target a metre into the floor.**

  Verify a range by **booting it and reading the entities the game built** (`getFFAState().trainingEntities`, and `isPointClear()` for each), not by reading the JSON back. The JSON being right is not the same fact as the range being playable.
- **Patrol bots** (`trainingBot.js`): Configurable per-bot `heroId` and `patrolSpeed`. Walk patrol paths defined in map data's `trainingBots` array. Respawn after being killed with full hero re-application.
- **Enemy health bar**: When any enemy is hit (by normal weapons, melee, or Drone Pilot turret/drone), a health bar HUD appears in the top-right corner showing the target's hero name and remaining HP. Auto-hides after 2 seconds. Driven by `sharedShowEnemyHealth()` / `sharedTickEnemyHealth()` from `hud.js`.
- Hero selection available (untimed) via H key during play
- Targets and bots can be designed in the Map Editor (see `docs/dev-workbench.md`)

### Key Exports

```
window.startTrainingRange(opts)       — start training mode (opts.mapName defaults to 'training-range')
window.stopTrainingRangeInternal()    — clean shutdown (delegates to stopFFAInternal)
window.trainingRangeActive            — true while training is running
window.getTrainingRangeState()        — current state (backward-compat wrapper over getFFAState)
window.startLocalFFA(settings)        — start local-only FFA session (used by training adapter)
window.switchFFAHero(heroId)          — switch hero in training/local mode
```

## Round Flow (`roundFlow.js`)

Handles the visual round flow: "Round X" banner → 3-2-1-GO countdown → gameplay → "Round Over" banner. Used by FFA mode between rounds.

## Scoreboard (`ffaScoreboard.js`)

- **Tab-held scoreboard** (`scoreboardOverlay`): Shows during FFA gameplay while Tab is held. Columns: rank, player name, hero, kills, deaths, score. Local player row highlighted. Team dividers in TDM mode.
- **Post-match results** (`postMatchResults`): Full-screen results after match ends with final scoreboard and navigation buttons.
- Polls periodically while FFA is active via `startFFAScoreboardPolling()`.

### Key Exports

```
window.updateFFAScoreboard()      — refresh scoreboard data
window.showPostMatchResults()     — show post-match screen
window.clearFFAScoreboard()       — reset
window.startFFAScoreboardPolling() / window.stopFFAScoreboardPolling()
```

## Key Files

| File | Role |
|------|------|
| `modeFFA.js` | FFA multiplayer: host-authoritative game loop, client prediction, lobby, round/match flow |
| `modeTraining.js` | Training range: local single-player practice |
| `ffaScoreboard.js` | Tab scoreboard and post-match results |
| `roundFlow.js` | Round banners and countdown sequence |
| `menuNavigation.js` | Menu navigation, game setup UI, lobby UI |
| `heroSelectUI.js` | Timed/untimed hero selection overlay |
| `aiOpponent.js` | 7-state AI with A* pathfinding (used as bots in FFA and training). Nav-graph edges are traversability-gated and directed: `_walkReaches` marches `getGroundHeight` along each height-spanning edge so a walking bot only gets an edge it can actually travel (ramps yes, sheer cliffs no — and cliffs one-way downward). When a target is unreachable on foot (elevated, no ramp), the bot repositions to a firing vantage instead of running in circles beneath it. |
| `trainingBot.js` | Configurable patrol bots for training range (hero, speed, patrol path) |
