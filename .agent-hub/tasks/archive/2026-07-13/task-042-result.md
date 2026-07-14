# Task 042 Result — Code Review: Menu System

## Status
DONE — review-only (no branch, no commits, no fixes, per batch rules).

## Worker
worker-5

## Scope
Whole-file review (not a diff) of the menu system, reviewed as newly-written code:
- `menuNavigation.js` (2610 lines) — screen flow, settings persistence, lobby + Socket.IO client, keybind editor, crosshair editor
- `menuRenderer.js` (472 lines) — JSON menu defaults + DOM renderer + custom-menu loader
- `menuBuilder.js` (1429 lines) — dev-workbench drag/drop menu authoring tool

Note: the task named a `menus/` directory — **it does not exist**. Menu definitions live inline in
`MENU_DEFAULTS` (menuRenderer.js); custom menus are server-persisted under `MENUS_DIR` and fetched from
`/api/menus`. That absence is itself a finding (see #15).

## Method
Ran the mandated `compound-engineering:ce-code-review` skill (mode:agent) with four persona
reviewers — correctness, adversarial, security, maintainability+architecture — over the three files,
plus cross-module reads of `input.js`, `modeFFA.js`, `game.js`, and `server.js`. Merged and deduped;
cross-reviewer agreement is noted per finding. I then **directly verified** every load-bearing
cross-module claim myself (ESC dispatch, socket handoff, server route, dead fields, poll timer) rather
than trusting the sub-agents. Run artifacts: `/tmp/compound-engineering/ce-code-review/20260713-191750-daa715cd/`.

## Findings Summary
| Severity | Count |
|----------|-------|
| CRITICAL | 0 |
| HIGH     | 4 |
| MEDIUM   | 9 |
| LOW      | 3 |

Severity maps P0→CRITICAL, P1→HIGH, P2→MEDIUM, P3→LOW. Nothing rises to CRITICAL because this is a
self-hosted LAN game (no public attack surface, no data at rest of value); the two injection findings
are real but LAN-scoped.

---

## HIGH

### H1 — Stored XSS: custom menu `text` rendered via `innerHTML` from an unauthenticated endpoint
`menuRenderer.js:174` (enabling condition: `server.js:168`) — reviewers: security (conf 100, verified)
`renderElement()`'s `text` case does `root.innerHTML = cfg.text` with no sanitization. `cfg` comes from a
custom menu JSON that **every client auto-loads at boot** (`game.js:218` → `loadCustomMenus` →
`renderAllMenus`). `POST /api/menus/:name` (server.js:168) is **unauthenticated and writes `req.body`
verbatim** — `sanitizeMapName` only cleans the filename, never the body. Any peer on the LAN can POST a
menu whose `id` overrides `mainMenu` with a `text` element containing `<img src=x onerror=...>`; every
client that reloads executes it. Same untrusted path also feeds `image.src` (line 301) and `applyStyles`
(148/320) — lower impact, validate together.
**Fix:** validate custom-menu shape on load; render `text` via `textContent`/escaped HTML; reserve raw
HTML for trusted `MENU_DEFAULTS`. Add body validation (and ideally auth) to the server route.

### H2 — A single malformed custom menu can brick the whole menu system (no validation, no fallback, bindUI never runs)
`menuRenderer.js:419-461` (+ `server.js:168`) — reviewers: maintainability, adversarial, correctness, security (conf 100, verified)
`loadCustomMenus()` merges server configs with **zero schema validation**, then `renderAllMenus` iterates
`config.elements`. A bad shape (e.g. `elements` not an array, or a config overriding a built-in `id` but
missing the buttons `bindUI()` binds by id) throws inside render. The failure propagates to the outer
`.catch`, which **re-runs the same broken configs** and throws again unhandled — so `bindUI()` never
executes and the entire menu becomes non-interactive. Because the server accepts any body (H1), one bad
POST permanently bricks every client until the file is deleted on disk.
**Fix:** per-menu try/catch that falls back to the default for that id; validate before merge; deep-merge
rather than wholesale-replace; ensure `bindUI()` runs even if rendering a custom menu fails.

### H3 — ESC opens the settings overlay over ANY screen with no in-game guard
`input.js:248` + `menuNavigation.js:1526-1549` — reviewers: maintainability, adversarial (conf 100, verified)
The ESC handler calls `window.toggleSettingsOverlay()` **unconditionally** whenever the function exists
(always, once menuNavigation loads). `toggleSettingsOverlay()` only checks that `#settingsOverlay` exists
— never `ffaActive`/`trainingRangeActive` or the current screen. `#settingsOverlay` is
`position:fixed; z-index:2000`, so pressing ESC on the main menu / game-setup / lobby stacks the in-game
settings overlay **over** those screens (two screens visible at once), and its Resume path then calls
`canvas.requestPointerLock()` with no game running.
**Fix:** gate the ESC→toggle and the Resume/close `requestPointerLock` on `ffaActive || trainingRangeActive`.

### H4 — `menuNavigation.js` (2610 lines) mixes five unrelated concerns in one IIFE
`menuNavigation.js:1` — reviewers: maintainability (conf 100)
One module carries: (1) menu navigation + settings persistence, (2) the entire lobby + its Socket.IO
client (~488-1481), (3) the keybind editor (~1556-1879), (4) the crosshair editor (~1881-2548),
(5) the ADS crosshair editor. This is the root cause behind several bugs below (the lobby socket lifecycle
and the crosshair-grid duplication both live here). It is patchable, not a rewrite (see Architecture
Assessment), but the split is the highest-leverage structural fix.
**Fix:** extract `lobbyClient.js`, `keybindEditor.js`, `crosshairEditor.js`; leave `menuNavigation.js`
as just `bindUI()`/`showOnlyMenu()`/screen transitions (~700 lines).

---

## MEDIUM

### M1 — Lobby socket handlers never detached at the FFA handoff; stale handlers fire during gameplay
`menuNavigation.js:1448-1449` + `modeFFA.js:2309/2977` — reviewers: correctness, adversarial (conf 100, verified)
`launchFFAFromLobby()` nulls `window._lobbySocket` and passes the live socket to modeFFA, which reuses the
**same** socket object (`socket = existingSocket`) and calls `attachSocketHandlers()` to add gameplay
handlers — but nobody `.off()`s the lobby handlers registered in `lobbyEnsureSocket()`
(`playerList`/`roomClosed`/`hostTransfer`/`gameStarted`). (Verified: the only `.off()` calls in modeFFA,
lines 937/2806, are for `heroSelect`.) If the server emits `roomClosed` mid-match, the stale lobby handler
runs `lobbyCleanup()` + `showOnlyMenu('gameSetupMenu')` **during gameplay**.
**Fix:** in `launchFFAFromLobby()`, `.off()` the four lobby handlers before transferring the socket.

### M2 — "Leave Game" never tears down the lobby socket/room; stale socket reused next session
`menuNavigation.js:2574-2595` — reviewers: maintainability, adversarial (conf 100, verified)
The `#settingsLeaveGame` handler stops the mode and shows the main menu but **never calls
`lobbyCleanup()`**. `window._lobbySocket` stays connected to the abandoned room (ghost room / phantom host
on the server), and `lobbyEnsureSocket()` (line 543) returns that same stale socket the next time the user
hosts or joins.
**Fix:** call `lobbyCleanup()` unconditionally in the Leave Game handler.

### M3 — Post-match "Back to Lobby" lands on a screen with permanently dead Ready/Start buttons
`menuNavigation.js:465-474` + `1448-1449` — reviewers: maintainability, correctness (conf 100, verified)
`launchFFAFromLobby()` nulls `window._lobbySocket` after handing it to modeFFA, and nothing ever restores
it. `postMatchToLobby` re-shows `lobbyMenu`, but `bindLobbyUI`'s Ready/Start handlers early-return on
`!window._lobbySocket` (lines 512, 522), so both buttons silently no-op.
**Fix:** re-establish a lobby socket on "Back to Lobby", or hide `postMatchToLobby` when
`window._lobbySocket` is null.

### M4 — Stale `window._lobbyState` after teardown → Tab opens the scoreboard on menu screens
`menuNavigation.js:2574` (+ results Back 452, ESC teardown input.js:264) → symptom at `input.js:267` — reviewers: correctness (conf 75, verified)
Leave Game / results "Back to Main Menu" / the ESC stop-path all leave `window._lobbyState` populated. The
Tab handler shows the scoreboard when `window.ffaActive || (window._lobbyState && _lobbyState.roomId)`
(input.js:267), so pressing Tab on the main menu after a game pops the scoreboard overlay.
**Fix:** call `lobbyCleanup()` (which nulls `_lobbyState`) in every teardown path.

### M5 — XSS: hero ability name injected unescaped into the keybind grid `innerHTML`
`menuNavigation.js:1696-1700` — reviewers: security (conf 75)
The per-hero keybind editor concatenates the hero ability `displayName` into `grid.innerHTML`. Ability
names come from `window.HEROES`, loaded from the unauthenticated `/api/heroes`. A peer can POST a hero with
an ability name of `<img onerror=...>`; a victim opening per-hero keybinds executes it. Same LAN threat
class as H1.
**Fix:** `escapeHtml(displayName)` or build the grid via `textContent`.

### M6 — `action` field on menu elements is a dead, write-only contract
`menuRenderer.js:67,74,104` (+ `menuBuilder.js:832,897`) — reviewers: maintainability (conf 100, verified)
`action:'showMenu:...'` is stored in `MENU_DEFAULTS` and editable in the builder, but **nothing reads it**
(repo-wide grep: the only `.action` reads are the input keymap and keybind editor, unrelated). Navigation
is wired entirely by `elementId` in `bindUI()`. This is a leftover from an abandoned data-driven-dispatch
refactor and actively misleads: editing a button's `action` in the builder does nothing.
**Fix:** implement action dispatch in the renderer, or delete the field + its builder UI row.

### M7 — Joiner back-navigation routes to `gameSetupMenu` (which they never initialized); `joinedFrom` recorded but never used
`menuNavigation.js:534-539` / `568-571` / `692`+`755` — reviewers: adversarial, maintainability (conf 100, verified)
`lobbyBackBtn` and the `roomClosed` handler both hardcode `showOnlyMenu('gameSetupMenu')`. A non-host
joiner arrived via `startGameMenu` and never ran `initGameSetup()`, so they land on an uninitialized
map-select screen. `_lobbyState.joinedFrom` is written specifically to fix this (692, 755) but is **never
read** anywhere.
**Fix:** route back to the recorded `joinedFrom`, or call `initGameSetup()` before showing gameSetupMenu.

### M8 — ~65-line crosshair settings-grid builder duplicated near-verbatim (primary vs ADS)
`menuNavigation.js:2148-2214` vs `2285-2345` — reviewers: maintainability (conf 75)
`populateCrosshairEditor()` and `_chBuildADSSection()` contain the same select/color/range/toggle
control-building loop twice. Any new crosshair setting must be added in both places.
**Fix:** extract `buildCrosshairSettingsGrid(resolvedConfig, targetGridEl)` and call it from both.

### M9 — `renderElement()` and `renderPreviewElement()` reimplement the same 9-type switch independently
`menuRenderer.js:160-326` vs `menuBuilder.js:401-590` — reviewers: maintainability (conf 75)
The live renderer and the builder preview each have their own copy of the element-type switch (heading /
text / button / slider / select / numberInput / textInput / divider / image). They already disagree
(builder shows `[Image]` placeholder; live sets `img.src`), and each new element type must be added twice.
This is the duplication called out in the task focus areas.
**Fix:** factor one element-builder parameterized by preview-vs-live mode.

---

## LOW

### L1 — Lobby-browser poll timer (3s `setInterval`) never cleared when joining a room
`menuNavigation.js:150` / `223` / `741` (timer defined at 114-178) — reviewers: correctness (conf 100, verified)
`lobbyBrowserStopPolling()` runs on every start-game exit path **except** the join-success paths
(row-click at 150, manual code at 223 → `window.lobbyJoinRoom`). Worse, `_lobbyPollTimer` and
`lobbyBrowserStopPolling` are **closure-locals inside `bindUI()`**, while `window.lobbyJoinRoom` is a
module-scope function — so it structurally *cannot* stop the timer. The 3s `/api/rooms` fetch keeps firing
through the lobby and the entire match.
**Fix:** hoist the timer to module scope (or expose a `window` hook) and stop it on join success.

### L2 — Custom menus authored in the builder can never be displayed in the running game
`menuRenderer.js:385` / `menuBuilder.js:1220-1256` — reviewers: maintainability (conf 75, verified)
`renderAllMenus()` only renders into a container that already exists by id. `createNewMenu()`/`saveMenu()`
let authors create arbitrary new menu ids with no matching container and no navigation entry point, and no
`menus/` directory exists in the repo. The entire authoring subsystem (JSON renderer + drag/drop builder +
undo/redo + alignment snap, ~1900 lines) has never produced a usable in-game result beyond re-skinning the
3 pre-existing containers.
**Fix:** decide the subsystem's fate (see Architecture Assessment) — most likely delete it.

### L3 — `pushUndo()` fires on every drag/resize *start* even with no movement
`menuBuilder.js:652,673` — reviewers: correctness (conf 75)
Undo snapshots are pushed on mousedown before any move happens, so a click that selects an element pollutes
the undo stack with a no-op state. UX-only.
**Fix:** snapshot on first actual movement (in `onPreviewMouseMove`) rather than on mousedown.

---

## Residual Risks (noted, not counted as findings)
- `menuNavigation.js:146` — `playerCount`/`maxPlayers` are interpolated into `lobbyBrowserRender` HTML
  without `escapeHtml`, but the server computes them as integers (`server.js:606-607,846`), so not
  currently exploitable. Escape for robustness.
- `bindUI()` is **not idempotent** (re-adds listeners, creates a fresh `_lobbyPollTimer` closure). It runs
  exactly once today (game.js uses `loadCustomMenus() ELSE bindUI()`, and loadCustomMenus calls bindUI
  once), so double-binding is currently unreachable — but any future second call stacks duplicate handlers
  on the static lobby/start-game nodes and orphans a poll timer.
- Crosshair preview `cssText` (menuNavigation.js:1993-2094) uses local/hero config only, not live peer
  data — CSS-only, no JS execution.

## Testing Gaps
- No test drives a mid-match `roomClosed` on a non-host client (the trigger for M1).
- No test that Leave Game / Back / ESC tears down socket + `_lobbyState` (M2, M3, M4).
- No test that joining via browser/manual code stops the `/api/rooms` poll timer (L1).
- No test feeds a malformed/hostile custom menu through `loadCustomMenus()` (H1, H2).
- No test that a builder-authored custom menu can be reached in-game (L2).

---

## Architecture Assessment

**Verdict: MIXED — patch the navigation/lobby core, DELETE the JSON menu-builder layer.**

The menu system is two subsystems of very different health fused into one domain.

**1. The imperative screen/lobby state machine (keep + patch, ~2-4 days, low risk).**
`showOnlyMenu()` + `bindUI()` + the lobby client is a plain, imperative "hide all, show one" state
machine driving the real screens (main / start-game / game-setup / lobby / in-game / post-match). It is
**structurally sound** — every bug above is a *missing guard or an incomplete handoff*, not a wrong design:
ESC lacks an in-game check (H3), the lobby→FFA socket handoff is one-directional and never cleaned up
(M1/M2/M3), teardown paths forget `lobbyCleanup()` (M4), and back-navigation ignores the field that exists
to fix it (M7). The one genuinely bad design decision is the **implicit socket-ownership protocol** carried
on `window._lobbySocket` / `window._lobbyState` / `window.gameSetupConfig`: ownership silently transfers to
modeFFA and never comes back, and nothing enforces who may touch the socket when. That coordination bus,
plus the 2610-line junk-drawer file (H4), is what produces the whole M1–M4 cluster. Fix = split the file
into focused modules and make the socket handoff explicit and reversible (a single owner with clear
acquire/release). No rewrite needed.

**2. The JSON menu-renderer + drag/drop builder (delete it, ~1900 lines).**
`MENU_DEFAULTS` + `renderElement()` (menuRenderer.js) and all of `menuBuilder.js` are a **half-finished
refactor that was never wired up and should be removed, not extended.** Evidence:
- It only covers **3 of the ~8 real screens** (main, training, result). The 5 screens with actual
  complexity — game-setup, lobby, settings overlay, scoreboard, post-match — remain hardcoded HTML in
  index.html and *cannot* be expressed in this renderer's vocabulary (absolute-positioned primitives only;
  no lists, no team sections, no dynamic rows).
- Its `action` field is a **dead write-only contract** (M6, grep-verified).
- Authored menus **have no container to render into and no navigation entry point** (L2), and **no `menus/`
  directory exists anywhere in the repo** — meaning this entire authoring pipeline has never once produced a
  usable result in the game.
- It duplicates the element-render switch (M9) and duplicates 3 screens that already exist as static HTML.

So it is pure carrying cost: ~1900 lines, its own XSS surface (H1) and brick surface (H2), and a second
copy of logic that must be kept in sync. Recommendation: **delete `menuBuilder.js` and the JSON renderer
layer**, keep the 3 covered screens as the plain HTML the other 5 already are. If data-driven menus are
genuinely wanted later, that is a deliberate greenfield feature, not something to salvage from this stub.

**Rough cost:** patching the concrete defects (ESC guard, socket handoff/cleanup, dead-field + duplication
removal, malformed-menu hardening, file split) is bounded mechanical work, **~2-4 days, no redesign**.
Deleting the JSON/builder layer is a subtraction that *reduces* surface area and removes H1/H2/M6/M9/L2
outright. A full rewrite of the menu system is **not** warranted.

## Branch
None — review-only batch, no code changed.
