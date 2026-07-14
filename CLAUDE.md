# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**IMPORTANT:** Keep this file and `docs/*.md` up to date. Whenever you make changes that affect architecture, networking, physics, module APIs, or other documented details, update the relevant file as part of the same task. Docs should explain **concepts, architecture, and where to find things** — not duplicate exact numbers, defaults, or config values that live in source files (those go stale). Point to the source file instead.

## Development Commands

- **Node/npm path:** `/opt/homebrew/bin/node` and `/opt/homebrew/bin/npm` (Homebrew install — `npm`/`node` are NOT on the default shell PATH in this environment, so always use full paths)
- **Start game server:** `/opt/homebrew/bin/node server.js` (serves on `http://0.0.0.0:3000`)
- **Start dev workbench:** `/opt/homebrew/bin/npm run dev` (launches Electron desktop app — no server needed)
- **Production build:** `/opt/homebrew/bin/node build.js` (concatenates + minifies to `bundle.min.js`; server auto-detects and serves it)
- **Install dependencies:** `/opt/homebrew/bin/npm install` (express, socket.io, electron)
- **Run tests:** `/opt/homebrew/bin/npm test` — **read the next two lines before you trust its green.**
- **Static checks only:** `/opt/homebrew/bin/node validate.js --tier1` (JSON schemas, script order, cross-module refs; <1s, no browser)

> ### ⚠️ What `npm test` actually covers — and what it does not
>
> `npm test` runs **`validate.js` and nothing else**: tier-1 static checks, then the four tier-1 net
> suites below, then a Puppeteer smoke test that boots the Training Range once per hero, boots a solo
> FFA host with one AI bot, and checks exit cleanup. **The smoke test's pass/fail signal is "did the
> page throw an uncaught error"** — it does not assert that a shot was fired, that a bot moved, or
> that a player landed where it should.
>
> **There are 15 committed test suites in this repo. `npm test` runs 4 of them.**
> **Wired** (`TIER1_NET_SUITES` in `validate.js` — pure Node, no browser, load-immune):
> `tests/physics-{collision,invariants,pointclear}.test.js` and `test-input.js`.
> **NOT wired, and therefore run by nothing:** `tests/physics-walking.test.js`, `test-modes.js`,
> `test-ffa-{spawns,lifecycle}.js`, `test-ai-{bots,nav}.js`, and all five `tools/verify-*.js`.
> They are real and they pass — **run them directly** (`node test-modes.js`); each exits non-zero on
> failure. **If you wire one up, edit `TIER1_NET_SUITES` and update this block.**
>
> **Not covered by anything, as of this writing:** pointer lock, ADS/FOV, the HUD, LAN with a
> second machine, TDM, and the `noRespawns` win condition.
>
> This warning exists because the line it replaced said `npm test` ran "static analysis + Puppeteer
> smoke tests" and stopped there — and a reader reasonably inferred coverage that did not exist,
> while the game threw an exception on frame one. **A green means only what it measured.** If you
> wire the suites up, update this block; do not delete it.
- No linter — vanilla JS loaded directly via `<script>` tags in index.html

## Architecture

Browser-based 3D first-person paintball game using **Three.js** (r128, loaded via CDN) with two modes: FFA multiplayer (host-authoritative, supports AI bots and human players) via **Socket.IO**, and a Training Range for target practice.

### Module System

All JS files use IIFEs `(function() { ... })()` for scope isolation. Public APIs are exposed on `window.*` (e.g., `window.startFFAHost`, `window.joinFFAGame`, `window.getInputState`). Cross-module communication happens entirely through these window globals. Script load order in index.html matters — `game.js` loads last and bootstraps everything. See [`docs/file-structure.md`](docs/file-structure.md) for the full file table and load orders.

### Shared Globals

`game.js` creates the Three.js `scene`, `camera`, and `renderer` as bare globals. Every other module reads/writes these directly. The local player is a full `Player` instance (same as bots/remote players) with `cameraAttached: true` — this hides the mesh and syncs the camera position to/from the player entity. Look direction comes from the camera rotation rather than the mesh.

## Key Rules

**Tick ordering:** Each game mode's tick must update ALL entity physics and call `_syncMeshPosition()` BEFORE `handlePlayerShooting()`/`sharedFireWeapon()` and `updateProjectiles(dt)`. After all updates, call `if (window.devShowHitboxes && window.updateHitboxVisuals) window.updateHitboxVisuals();`. See `docs/physics-and-arenas.md` for full details.

## Engineering Standards — read before you trust a green

Every rule below was paid for by a bug that shipped in *this* codebase. Full record, with the bug
behind each one, in [`docs/engineering-standards.md`](docs/engineering-standards.md).

1. **A green means only what it measured.** Ask what question your green actually answers.
2. **A helper is not a fix until something CALLS it.** Grep for callers — of the old contract too.
3. **Never write the past tense of a check you have not run.**
4. **A missing or unrunnable test is a HARD FAILURE.** `exit 2` (BLOCKED) is the loudest result, never a skip.
5. **No fixed sleeps, no inherited library defaults.** Poll the post-condition; a clock may never reach a verdict.
6. **Prove non-vacuity by showing the RED.** A check that has never failed is one you know nothing about.
7. **State your NOT COVERED.** A green with no inventory is a green you cannot audit.
8. **Call the engine; never copy its constants.** A copy doesn't have to drift to be wrong — it can be born incomplete.
9. **"Untestable" is a claim.** It needs evidence like any other. So does "the box was just busy."
10. **A clean merge is not a correct merge.** Two right branches in different files can merge green and break the game.
11. **A declaration must be EMITTED BY THE RUN, never typed.** Only a derived number can go *down*; a typed one keeps claiming coverage the run stopped producing.

**Building any check — a test, a grep, an audit?** It needs two controls: feed it something you know
is **true** (if it can't see that, it's blind, and its silence proves nothing), and something you know
is **false** (if it reports that, it's over-sensitive, and it will hand you a confident wrong answer).

## Reference Docs

| Doc | Read when working on... |
|-----|------------------------|
| [`docs/engineering-standards.md`](docs/engineering-standards.md) | **Read first.** Why a green here may mean nothing, and the ten rules that stop it. Full evidence in `.agent-hub/pinned.md` |
| [`docs/file-structure.md`](docs/file-structure.md) | File table, script load orders (index.html and dev.html), module dependencies |
| [`docs/heroes-and-combat.md`](docs/heroes-and-combat.md) | Heroes, hitbox segments, body parts, weapons, projectiles, damage, abilities, mana system |
| [`docs/game-modes.md`](docs/game-modes.md) | FFA multiplayer mode, training range, round flow, scoreboard, lobby/game setup |
| [`docs/input-and-ui.md`](docs/input-and-ui.md) | Input system, remappable keymaps, settings overlay, crosshair/ADS, HUD, menus |
| [`docs/physics-and-arenas.md`](docs/physics-and-arenas.md) | Movement, gravity, collision, arena construction, map format, tick ordering |
| [`docs/networking-and-server.md`](docs/networking-and-server.md) | Socket.IO events, LAN multiplayer, REST API, server.js, production mode |
| [`docs/dev-workbench.md`](docs/dev-workbench.md) | Electron app, hero editor, WMB, menu builder, map editor, split-screen |
