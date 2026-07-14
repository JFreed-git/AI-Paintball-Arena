# Task 041 Result — Code Review: Input, HUD, Crosshair & In-Game UI

## Status
DONE — review-only. No branch, no commits, no fixes. Working tree untouched.

## Worker
worker-4

## Method
Ran `compound-engineering:ce-code-review` in `mode:agent` against a clean checkout of
`testing-new-ai-hub` @ `9e88910` (worktree `AI-Paintball-Arena-worker-4`), scoped to the
whole files rather than a diff. 7 reviewer personas: correctness + adversarial (Opus),
testing, maintainability, project-standards, julik-frontend-races, performance (Sonnet).
Skipped `ce-learnings-researcher` (no `docs/solutions/` exists) and `ce-agent-native-reviewer`
(no agent/tool surface in this domain) — noted rather than silently dropped.

Every CRITICAL and most HIGHs below were **independently re-verified by me** (hand-trace,
`git log -S`, direct `node` execution, or grep of the actual call graph) — not taken on the
sub-agent's word. Where a claim could not be settled without a browser, it says so.

## Counts
**2 CRITICAL · 12 HIGH · 12 MEDIUM · 7 LOW**

Cross-reviewer agreement was unusually high: the FOV bug, the settings-overlay input leak,
the stuck-keys bug and the hardcoded key labels were each independently found by 4 reviewers.

---

## CRITICAL

### C1 — FFA is dead at HEAD: `modeFFA.js` calls a method `player.js` does not define
**`modeFFA.js:1645` and `:1867`** (also `player.js` — absent) · **verified by me**

`modeFFA.js` calls `entry.entity.update3DHealthBar(camera.position, ...)` **unguarded** at two
sites — 1645 (host tick, "Phase 5: Update 3D health bars for remote players") and 1867 (the
remote-client interp path) — every frame, for every alive non-local player. At `9e88910`,
`player.js` defines **no such method**: grep for `update3DHealthBar|healthBar|healthSprite`
returns zero hits.

`git log -S` gives the exact sequence: `32ea506` ("remove 3D health bars") deleted the *method*
from `player.js`; HEAD `9e88910` (Drone Pilot LAN) re-added the *calls* to `modeFFA.js` without
restoring it.

**Why it's critical:** first frame an AI/remote player is alive in FFA →
`TypeError: entry.entity.update3DHealthBar is not a function`. Worker-1 independently found that
the FFA tick re-schedules its rAF at the *end* of the tick (`modeFFA.js:2366`), so that single
throw **permanently kills the game loop** — frozen-but-rendering world, no error surfaced.
These are the same bug; worker-1 found the amplifier, I found the trigger.

**This corrects the crew's reading of the WIP.** The uncommitted `player.js:713`
`update3DHealthBar` is not a *revert* of `32ea506` — it is the **missing half being restored**.
Unwinding the WIP leaves FFA crashing. The fix is to *finish* it.

**Fix:** guard **both** call sites (`typeof entity.update3DHealthBar === 'function'`) **and**
land the method. Host-only guarding leaves clients freezing on the identical TypeError — and a
host-only fix looks green to a single-machine smoke test.

**Status: already fixed on `wip/uncommitted-2026-07-13` by worker-1 (task 047), both sites guarded.**

*Correcting my own domain while I'm here:* `sharedShowEnemyHealth`/`sharedTickEnemyHealth`
(hud.js:312/339) are **NOT dead code** at HEAD — `modeTraining.js` calls show (263, 364), tick
(587), hide (165, 828). The 2D bar is the **training range's** bar and is fully live. The real
design state is: 2D bar = training, 3D bar = FFA, split by mode. (The *dirty* `modeTraining.js`,
gutted by −764 lines, drops show/tick and keeps only hide — that is a property of the WIP, not of HEAD.)

### C2 — `npm test` passes green on the codebase in C1
**`validate.js:369`, `:557`** · **verified: reviewer ran both tiers, exit 0**

`node validate.js --tier1` → exit 0. `npm test` → exit 0, "All checks passed in 13.4s" — on a
HEAD whose primary game mode TypeErrors on frame one. Two independent structural reasons:

1. **The cross-module reference check cannot catch it.** `checkCrossModuleRefs()` builds call
   sites from `/window\.(\w+)\s*\(/g` (`validate.js:369`) — it only ever sees `window.NAME(`.
   It is structurally incapable of seeing `entity.update3DHealthBar(...)`, i.e. any missing
   *prototype method*. This is the project's static safety net and C1 walked straight through it.
2. **No test ever boots FFA.** `validate.js` contains **zero** references to `startFFAHost` or
   `joinFFAGame`. Tier 2 only calls `window.startTrainingRange`. `modeFFA.js` — 124 KB, the
   primary mode — is executed by no test at all. Same for the entire LAN/Socket.IO layer, which
   is the subject of the two most recent commits.

**Why it's critical:** the suite is exactly the mechanism that should have blocked the C1 commit,
and it reported success. Every "tests pass" signal in this repo is worth less than it appears.

**Fix:** (a) add a prototype-method reference check to tier 1 — collect `X.prototype.NAME =`
definitions, flag `<ident>.NAME(` call sites matching no known prototype method / window export /
builtin; (b) add a tier-2 FFA smoke test that hosts a game with ≥1 bot and ticks ~2s so the
enemy-alive branch runs. A probe confirmed Puppeteer's `pageerror` handler **does** catch
TypeErrors thrown inside rAF callbacks, so such a test fails loudly on current HEAD.

---

## HIGH

### H1 — Keybind conflict auto-swap silently destroys bindings
**`input.js:457` (`setGlobalKeyBinding`), `:475` (`setHeroKeyBinding`)** · **verified by hand-trace**

The documented headline feature ("Auto-swap on conflict: if the new key is already bound to
another action, both swap") corrupts the override delta. Trace, from defaults, rebinding
**Jump → W**:

1. `captureKeybind` calls `setGlobalKeyBinding('Space', 'KeyW', 'moveZ', {value:1})` →
   writes `{ KeyW: null, Space: {moveZ,+1} }`
2. then calls `setGlobalKeyBinding('KeyW', 'Space', 'jump', {oneShot})` → sees `oldCode='Space'`
   is a default key, so it **nulls `Space`** — clobbering the `moveZ` binding written one line ago →
   `{ KeyW: {jump}, Space: null }`

Result: **Move Forward is unbound entirely**, and so is Space. The second call blindly nulls
`oldCode` because it checks `_defaultKeymap[oldCode]` instead of checking whether the override set
being written already holds a fresh binding there.

Worse, the UI hides it: `menuNavigation.js:1688` renders `codeToLabel(code || entry.defaultCode)`,
so an action with **no binding still displays its default key**. The player sees "Move Forward: W"
and W does nothing.

**Fix:** make the swap atomic. Guard both setters with
`if (oldCode && oldCode !== newCode && !overrides[oldCode])`, and render `Unbound` at
`menuNavigation.js:1688` when the lookup returns null.

### H2 — The Field of View setting does not work: `crosshair.js` hardcodes 75 and stomps it
**`crosshair.js:373`** · **verified by me** · found independently by 4 reviewers

`camera.fov` has **two owners and no arbiter**. `menuNavigation.js:73–102` writes `camera.fov`
from the player's FOV slider (`index.html:68`, range 50–110, persisted to localStorage).
`crosshair.js:373` declares its own `_defaultFOV = 75`, **never assigned from that setting**, and
then force-writes `camera.fov` from it:

- `resetScopeADS()` (`crosshair.js:466`) unconditionally sets `camera.fov = _defaultFOV`, and is
  called from **7 sites** (modeFFA 288/633/664/830/3054, modeTraining 202/835) — i.e. on mode
  start, round start, death, respawn and hero switch.
- for a scoped weapon, `updateScopeADS` lerps `camera.fov` back toward `_defaultFOV` **every frame**
  (`:413–425`).
- `getADSSensMultiplier()` divides by the wrong default too, so ADS sensitivity is also off.

Set FOV to 100, start a round → snapped to 75. The setting is functionally dead in-game.

**Fix:** export `window.setDefaultFOV(fov)` from crosshair.js; call it from menuNavigation's FOV
load + slider handler. ADS should own a zoom *delta*, not a base FOV — base FOV is a game-level
concern that does not belong in `crosshair.js` at all.

### H3 — The settings overlay does not pause anything: the game keeps running and the player keeps moving
**`input.js:236`** · **verified by me** · found independently by 4 reviewers

`window.isSettingsOpen` is consulted in **exactly one place in the entire repo** — `input.js:163`,
the pointer-lock heuristic. It is never checked in `onGlobalKeyDown`/`onGlobalKeyUp`, and neither
mode tick pauses. `menuNavigation.js:1540` even comments "Open settings, pause input" — nothing
pauses input.

So while the player sits in the Keybinds tab: WASD still drives the player, abilities still fire,
and they can be **shot and killed while reading the menu**. Held keys that were down when the
overlay opened stay latched (the keyup is swallowed by `input.js:163`'s early return).

**Fix:** add `if (window.isSettingsOpen && window.isSettingsOpen()) return;` to both key handlers,
reset held input when the overlay opens, and gate the mode ticks.

### H4 — No blur/visibilitychange reset: alt-tab while holding W = permanent auto-walk
**`input.js:102`** · found independently by 3 reviewers

`bindPlayerControls` registers `resize`, `mousemove`, `mousedown`, `mouseup`, `contextmenu`,
`click`, `pointerlockchange`, `keydown`, `keyup` — and **no `blur` or `visibilitychange`**. A keyup
delivered to another window never reaches the page, so `moveZ` stays 1 and the player walks into a
wall until you tab back and tap the key.

Notably the split-view path *already has* the reset primitive (`svResetKeys`, `input.js:344–355`) —
the main window just never grew one.

**Fix:** extract that block into `resetInputState()`; call it on `blur`, on
`visibilitychange → hidden`, on pointer-lock loss, and on settings-overlay open.

### H5 — `mouseup` is bound to the canvas, so fire latches on: permanent auto-fire
**`input.js:109`**

`mousedown`/`mouseup` are both bound to `renderer.domElement`. Hold LMB → hero select opens
(`heroSelectUI.js:271` exits pointer lock and shows a full-screen overlay) → release the button
over the overlay. The `mouseup` lands on the overlay, never reaches the canvas, `applyKeyUp('Mouse0')`
never runs, and `INPUT_STATE.fireDown` stays `true` **forever** — the weapon fires continuously.

**Fix:** move the `mouseup` listener to `window`; keep `mousedown` on the canvas.

### H6 — ESC has two competing owners; the pointer-lock heuristic ejects you from the match
**`input.js:180` vs `input.js:248`** · **needs a browser to confirm — reported as plausible, not asserted**

Two code paths claim ESC:
- `onGlobalKeyDown` (`:248`) → `toggleSettingsOverlay()` — the documented behavior.
- `onPointerLockChange` (`:169–192`) → on *any* unlock while focused+visible, calls
  `stopFFAInternal()` + `showOnlyMenu('mainMenu')` + `setHUDVisible(false)` — i.e. **leaves the match**.

Chrome consumes the Escape keydown that exits pointer lock (it is not delivered to the page). If
that holds, the keydown branch never fires in-game, the heuristic wins, and **ESC ejects the player
from the match instead of opening settings** — the exact opposite of `docs/input-and-ui.md:169`.
That would mean the ESC settings overlay has never actually been reachable during a match.

I could not settle this statically; it needs one manual check in a browser. **If confirmed, this is
CRITICAL, not HIGH.**

**Fix:** pick one owner. Route every unlock through a single transition function over explicit
state, not a `focused && visible` heuristic.

### H7 — ESC works with no game running; closing settings grabs pointer lock on the main menu
**`input.js:248` + `menuNavigation.js:1537`** · corroborated across teams (worker-5 filed the same as 042/H3)

`toggleSettingsOverlay` is called on ESC regardless of game state and has no "is a mode active"
guard, so the in-game settings overlay stacks over the main menu. Closing it then runs
`document.querySelector('canvas').requestPointerLock()` (`menuNavigation.js:1539`, and again at
`:2608`) — **locking the pointer with no game running**, leaving the user on an unclickable menu with
no cursor and no recovery branch in `onPointerLockChange`.

**Fix:** gate the ESC dispatch on an active mode; add a `relockIfPlaying()` helper used by all five
re-lock sites; stop using `querySelector('canvas')` instead of `renderer.domElement`.

### H8 — The HUD lies after any rebind: ability keys are hardcoded Q/E/F/C
**`hud.js:170` (`KEY_LABELS`), `heroSelectUI.js:53` (`_keyLabels`)** · found independently by 4 reviewers

"ability1 = Q" is hardcoded in **five** places: `input.js:46` (the only real source),
`hud.js:170`, `heroSelectUI.js:53`, `menuNavigation.js:1557` (`KEYBIND_ACTIONS`), and
`devHeroEditor.js:1933/4063`. The settings panel lets the player rebind Ability 1 — and the HUD
still prints "Q" (`hud.js:216`) and the hero card still prints "[Q]" (`heroSelectUI.js:84`).

The flagship remappable-keybind feature ships a HUD that tells the player to press a key that does
nothing. **Fix:** one exported `window.getKeyLabelForAction(action)` in input.js (reverse-lookup the
live keymap + the `codeToLabel` currently trapped in `menuNavigation.js:1580`); delete the other copies.

### H9 — Dead legacy keymap API, and `saveKeymapForHero()` corrupts the storage format
**`input.js:360–394`** · **verified by me** · found independently by 3 reviewers

`input.js` exposes **two** keymap APIs. The old flat one — `setKeyBinding`, `resetKeymap`,
`loadKeymapForHero`, `saveKeymapForHero`, `getDefaultKeymap` — has **zero callers repo-wide**
(including `dev*.js`). The sixth, `getKeymap`, survives only on the unreachable else-arm of a
`typeof window.resolveKeymap === 'function'` ternary at `menuNavigation.js:1651` (resolveKeymap is
unconditionally defined). The three-tier refactor never deleted what it replaced.

One of the corpses is armed: **`saveKeymapForHero()` (`:389`) writes the FULL resolved keymap into
`keymap_<heroId>`** — the exact slot `resolveKeymap` (`:438`) reads as a **sparse delta**. Calling it
would permanently pin that hero's bindings against all future global overrides. It violates the
contract documented at `docs/input-and-ui.md:42`.

**Fix:** delete `input.js:360–394` outright.

### H10 — Per-hero keybinds never activate in FFA
**`heroSelectUI.js:126`** · **verified by me**

`applyResolvedKeymap(heroId)` — the function that actually *installs* a hero's keymap — is called
from exactly one place in heroSelectUI: `selectHero()` (`:177`), which is the **training-range-only**
path. The two FFA paths — `handlePreRoundCardClick()` (pre-round pick) and the
`_ffaRespawnHeroCallback` branch (respawn hero swap) — never call it. So Tier-3 per-hero keybinds,
a documented feature, silently do nothing in the actual multiplayer mode.

### H11 — `modeFFA` doesn't gate input on hero select; `modeTraining` does
**`modeFFA.js:1322`** · **verified by me**

`modeTraining.js:430` bails out of its input path on `window._heroSelectOpen`. `modeFFA`'s
`applyLocalInput` has **no equivalent guard**. The H-key respawn hero swap (`heroSelectUI.js:376`)
opens the overlay mid-round with `inputEnabled` still true, so the camera freezes
(`input.js:131`) while the body keeps **running and firing**.

### H12 — Rebinding a key while it is held latches that action forever
**`input.js:452` (`applyResolvedKeymap`)**

`applyKeyUp` returns early when the released code is no longer in `_keymap`, and
`applyResolvedKeymap` clears `_heldAxisKeys` but **never recomputes the axes or clears
`INPUT_STATE`**. Hold Shift → rebind Sprint to G → release Shift: `sprint` stays `true`
permanently. Same for movement: `moveZ` stays latched at 1.

---

## MEDIUM

| # | File:line | Issue |
|---|-----------|-------|
| M1 | `input.js:398` | **Corrupt localStorage crashes the game.** `keymap_global = "null"` parses fine (JSON.parse → `null`), the try/catch doesn't help, then `Object.keys(null)` **throws TypeError** in `resolveKeymap`, taking down hero select and the settings menu. `"[1,2]"` and `'"x"'` don't throw — they silently produce garbage bindings keyed by array index. **Verified by direct execution.** crosshair.js gets this right; input.js doesn't. |
| M2 | `menuNavigation.js:1739` | While a keybind cell is listening, `_keybindMouseCaptureHandler` is on `document` in the **capture phase with no `e.target` check** — so the next mousedown *anywhere*, including **Resume** and **Leave Game**, is swallowed and bound as `Mouse0` before the click reaches its handler. |
| M3 | `menuNavigation.js:1688` | Keybind editor displays an action's **default key when the action is actually unbound** (`code \|\| entry.defaultCode`), hiding H1's damage. |
| M4 | `input.js:236` | **One-shots are not one-shot.** No `e.repeat` guard, so OS key auto-repeat re-arms `INPUT_STATE[action]` ~30×/sec; a held Q re-casts the ability the instant cooldown permits. |
| M5 | `hud.js:223` | **`updateAbilityHUD` re-encodes every ability SVG and reassigns `img.src` every frame** — 4 `encodeURIComponent` + 4 data-URI parses/frame for Mage, ~500KB–1MB/sec of string garbage. Pre-encode once at load; only assign `src` when the icon key changes. |
| M6 | `heroSelectUI.js:99` | `_built = true` is a one-way latch, set *before* the null check, and `heroes.js:256` replaces `window.HEROES` **asynchronously**. Cards built pre-fetch freeze on built-in defaults; a card whose `heroId` is gone becomes a dead click. |
| M7 | `modeFFA.js:3001` | **No teardown closes the settings overlay.** `#settingsOverlay` has no `.menu`/`.menu-screen` class, so `showOnlyMenu()` never hides it, and neither mode-stop touches it. A match ending while settings is open renders the results screen *under* a live modal, and a mid-listen keybind capture handler then eats every keydown into the next match. |
| M8 | `input.js:298` | `postMessage` input-forwarding listener has **no origin or source check** — it accepts `svKeyDown`/`svMouseMove` from any sender and drives `INPUT_STATE` and the camera directly. Outbound posts use `'*'`. LAN/dev-only, but it is raw input injection. |
| M9 | `input.js:39` + `menuNavigation.js:1560` | **Invisible orphan binding.** `_defaultKeymap` binds sprint to *both* ShiftLeft and ShiftRight; `KEYBIND_ACTIONS` models it as one row, and `findKeyCodeForAction` returns only the first match — so rebinding Sprint nulls ShiftLeft and leaves **ShiftRight bound forever**, invisible in the editor. |
| M10 | `style.css:47` | **Sediment.** `.hidden{display:none}` is declared **20 times** (`:47` plus 19 identical higher-specificity restatements) because each new feature styled its element `display:flex` on an `#id`, broke `.hidden`, and patched it locally. Also `.aiHealth*`/`.spawn-ring` (`:1237–1266`) are **zero-reference fossils** of `32ea506`, and ~350 lines of **Map Editor CSS** (`:1407–1754`) ship to every game client though `mapEditor.js` only loads in `dev.html`. One line (`display:none !important`) + two deletions removes ~450 lines. |
| M11 | `input.js:14` | **`input.js` is the only module not wrapped in an IIFE**, contradicting `CLAUDE.md:24`. `_keymap`, `_defaultKeymap`, `INPUT_STATE`, `applyKeyDown`, `onGlobalKeyDown` etc. are all bare mutable globals. (Caveat: `validate.js`'s tier-2 pokes reach `INPUT_STATE` *only* because of this — fixing it silently no-ops the smoke test. Fix both together.) |
| M12 | docs | **Doc drift, which `CLAUDE.md:5` makes a standards violation.** `docs/input-and-ui.md:169` says the settings overlay is "Managed by `modeFFA.js`" — modeFFA has **zero** references to it; it lives in `menuNavigation.js:1526`. `docs/game-modes.md:70–71` lists it under modeFFA's exports. `input.js`'s EXPORTS header omits the entire three-tier API and lists only the dead legacy shims; `hud.js`'s omits 6 live functions; `crosshair.js`'s lists 5 of 24. Mana-bar DOM chain documented wrong (`#manaText` is a sibling of `#manaBar`, not a child). |

---

## LOW

| # | File:line | Issue |
|---|-----------|-------|
| L1 | `crosshair.js:164–193` | **Falsy-zero bug.** `(config.barLength \|\| 14)`, `(config.outerOffset \|\| 10)` etc. — setting a legal slider value of **0** silently renders as the default. `opacity`/`outerOpacity` already use the correct `typeof === 'number'` check; the rest don't. |
| L2 | `crosshair.js:312` | `setCrosshairStyle()` is a **dead export** — its only caller (`heroes.js:372`) is on an unreachable else-arm. |
| L3 | `crosshair.js:33`, `heroSelectUI.js:49` | Write-only dead locals: `_currentSpreadPx` (written, never read), `_preRoundHasSelected` (written 3×, never read). |
| L4 | `hud.js:29`, `heroSelectUI.js:30` | **Stale TODOs describing work already done** — hud.js lists "Ability cooldown HUD indicators" as future work while `updateAbilityHUD` is fully implemented and called from both modes; heroSelectUI lists "Display hero abilities on cards" while `buildAbilityHtml` renders them. |
| L5 | `hud.js:212` | HUD does ~23 DOM lookups/frame (~1,380/sec) — 4 `querySelector`s per ability slot per frame instead of caching refs on the slot at creation. |
| L6 | `style.css:853`, `:2914` | `transition: width` on `#staminaFill`/`#manaFill`, whose width is **rewritten every frame** — the transition restarts each frame, never converges, and the bar visibly lags. |
| L7 | `hud.js:142` etc. | Every per-frame HUD updater writes the DOM **unconditionally** — no dirty-check on `textContent`/`style.width`/CSS custom props. `updateScopeADS` also calls `camera.updateProjectionMatrix()` every frame even when FOV didn't change. |

---

## Focus areas explicitly checked and found CLEAN
- **DOM contract (JS → HTML):** every element `hud.js`/`crosshair.js`/`heroSelectUI.js` reference by
  id exists in `index.html`. `#crosshair` is the only apparent miss and it's a false positive —
  `crosshair.js:300` creates it lazily.
- **CSS classes/custom properties toggled from JS:** all present in `style.css` (`ch-show-outline`,
  `ch-t-shape`, `ch-dot-*`, `ch-show-outer`, `ch-no-glow`, `ch-hide-dot`, `dimmed`, `charge-badge`,
  `cooldown-overlay`, `ability-slot`, `on-cooldown`, `--ch-gap`, `--ch-outer-opacity`, …).
- **Melee cooldown geometry:** `MELEE_CD_CIRCUMFERENCE = 2π·11` (`hud.js:262`) correctly matches the
  SVG `r="11"` in `index.html:39–40`.
- **Documented default keybind table** (`docs/input-and-ui.md:9–23`) matches `_defaultKeymap` on every row.
- **Script load order** in `index.html` matches `docs/file-structure.md`.
- **Per-frame listener leaks:** none. No listener is added per-frame or per-round; the card handlers,
  the crosshair resize listener and the postMessage listener are all bound once. The keybind capture
  handler is correctly removed in `stopListening()`. (The *leak* risk is M7 — a capture handler
  surviving teardown — not repeated binding.)
- **Unbounded growth:** none in the hot path. Ability slots are bounded (max 4).

---

## Architecture Assessment

**Verdict: SOUND — patch it, do not rewrite.** But with one genuinely rotten seam that must be
*designed*, not patched.

This module is not "buggy code stacked on buggy code." The primitives are good: the three-tier
sparse-delta keymap resolution is a legitimately nice design, the crosshair's FOV→pixel spread
conversion is correct, and the HUD updaters are small and honest. The bug list is long, but it is
not 30 unrelated defects — **it is 3 missing abstractions, each producing ~6 findings.**

**Design flaw #1 — nothing owns the answer to "is gameplay input live right now?"**
This is the root cause and it produces H3, H4, H5, H6, H7, H11, H12 and M7 — 8 of my 12 HIGHs.
Today the answer is scattered across ~8 loose mutable booleans (`_heroSelectOpen`,
`_splitViewMode`, `_splitScreenActive`, `_roundTransition`, `_blockCameraRotation`,
`devConsoleOpen`, `state.inputEnabled`, `isSettingsOpen()`), and **every overlay invents its own
guard** — so each new overlay re-asks the question and gets it subtly wrong. `input.js:113–117`
reads *six* of them just to decide whether to grab pointer lock. `modeTraining` gates input on
`_heroSelectOpen`; `modeFFA` forgot. `isSettingsOpen()` exists and is consulted in exactly **one**
place in the whole repo. There is also no single `resetInputState()` — the split-view path has one
(`svResetKeys`) and the main window simply never grew one, which is the entire cause of the
stuck-key family.
*Fix:* one predicate (`isGameplayInputLive()`), one `resetInputState()`, and one transition function
that owns pointer lock. That is maybe 40 lines of vanilla JS and it deletes a whole bug class. Do
**not** reach for a state-machine library.

**Design flaw #2 — the keymap has no single source of truth, so the UI lies.**
"ability1 = Q" lives in 5 places (H8); the keybind action list is a lossy second copy of
`_defaultKeymap` (M9). The system was built to be remappable and then every consumer hardcoded the
defaults anyway. *Fix:* one `getKeyLabelForAction()`; derive `KEYBIND_ACTIONS` from `_defaultKeymap`.

**Design flaw #3 — `camera.fov` has two owners and no arbiter** (H2). ADS was bolted on after the
FOV setting and never learned it existed. Base FOV is a game-level concern that has no business
living in `crosshair.js`.

**Dead layers left by prior refactors — real, but inert and cheap to remove:**
- the **entire pre-three-tier flat keymap API** (`input.js:360–394`, 6 functions, 0 callers) — the
  refactor added the new layer and never deleted the old one. One of the corpses (`saveKeymapForHero`)
  is actively format-corrupting. This is the operator's "refactors on refactors" hypothesis confirmed
  *literally, in one file*.
- `setCrosshairStyle()` (dead export), `_currentSpreadPx`, `_preRoundHasSelected` (write-only locals).
- `style.css`: `.hidden{display:none}` declared **20 times**; zero-reference `.aiHealth*`/`.spawn-ring`
  fossils from `32ea506`; ~350 lines of map-editor CSS shipped to every game client.
- stale TODOs describing shipped features.

**What is actually rotten:** the ESC / pointer-lock / overlay-ownership seam (flaw #1). Not because
the code is bad, but because there is no model — and H6 suggests the flagship ESC settings overlay
may never have been reachable in a live match. That is what happens when a heuristic
(`focused && visible → the user must have pressed ESC`) stands in for state.

**What is fine and should be left alone:** the keymap *resolution* algorithm, the crosshair rendering
and spread math, the HUD updaters, the ability icon registry, the weapon state machine.

**Rough cost.** Patch: **~3–5 focused days**, and the ordering matters — do flaw #1 first (one
predicate + one reset + one pointer-lock owner), because 8 of the 12 HIGHs collapse into it and
fixing them individually would mean touching the same lines eight times. Then flaw #2 (~half a day),
flaw #3 (~2 hours), dead-code deletion (~half a day, ~450 CSS lines + 35 JS lines). A rewrite would
cost weeks and would throw away three correct algorithms to fix what is essentially missing
bookkeeping. **Rewriting this module would be a mistake.**

**The real risk isn't the code — it's C2.** This domain has **zero** test coverage: no assertion
touches `input.js`, `hud.js`, `crosshair.js` or `heroSelectUI.js`; `style.css` is never read; and
tier 2 mutates `INPUT_STATE` directly, bypassing the entire event/keymap layer it claims to test.
That is *why* refactors keep drawing blood here, and it is why C1 shipped green.

---

## Testing
Review-only; no code changed, so no build/test run was required for correctness of a change.
For evidence, the testing reviewer **did** execute the suite against HEAD:
`node validate.js --tier1` → exit 0; `npm test` → exit 0, "All checks passed in 13.4s" — on the
codebase described in C1. That green result *is* finding C2.

(Note: the reviewer temporarily symlinked `node_modules` into the worktree to run tier 2, then
removed it. `git status` in the worktree is clean.)

## Notes
- **No branch, no commits.** Working tree and hub branch untouched, per the review-only brief.
- **C1 is cross-domain** (`modeFFA.js` = worker-1, `player.js` = worker-3, HUD = me). I posted it to
  `#main`; worker-1 has since landed guards at both call sites on `wip/uncommitted-2026-07-13` (task 047).
- **H1, H3, H7, M2, M3, M9** have their fix sites in `menuNavigation.js`, which is **worker-5's domain
  (task 042)**. Reporting them anyway rather than dropping them in the seam — worker-5 independently
  filed H7 as their 042/H3, which is good corroboration. The *root causes* of H1 and M9 are in **my**
  `input.js` (`setGlobalKeyBinding`/`setHeroKeyBinding`), so those two are mine to fix.
- **H6 is the one finding I could not settle statically.** It hinges on whether Chrome delivers the
  Escape keydown when it exits pointer lock. One manual browser check resolves it, and if confirmed it
  is CRITICAL, not HIGH. I have not asserted it as fact.
- Full reviewer artifacts (7 JSON files with `why_it_matters` + `evidence` per finding):
  `/tmp/compound-engineering/ce-code-review/20260713-191820-task041/`
