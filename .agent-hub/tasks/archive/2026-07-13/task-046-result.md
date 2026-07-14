# Task 046 Result — Cross-Cutting System Architecture Review (the whole-project verdict)

## Status
DONE — review-only. No branch, no commits, no fixes.

## Worker
worker-5

---

## THE VERDICT (read this first)

**The codebase is fundamentally SOUND and worth patching. It does NOT need a ground-up rebuild.**
The operator's instinct — "a massive mess, refactors on refactors, buggy code stacked on buggy
code" — is **half right, and worth taking seriously, but it points at the wrong conclusion.** There
IS real refactor sediment and there ARE a few genuinely rotten seams. But they are **localized and
mostly inert**, not systemic rot. Every one of the eight domain reviews this session reached the
same shape of answer independently: *sound engine, one wrong part — replace the part, keep the
engine.* When six reviewers looking at six different subsystems all say "patch, don't rewrite," that
convergence is itself the strongest evidence that the foundation is fine.

**What to actually do, in one sentence:** fix the ~15 CRITICALs the batch found, then do **three
targeted structural jobs** (a lifecycle rewrite of one module, an algorithm swap of one function,
and one outright deletion), consolidate the mutable global state and the copy-pasted editor
utilities, and add a test net to the load-bearing paths that currently have none. That is **weeks of
focused work, not a rewrite measured in months.**

**The one systemic root cause** (everything else is local): **coordination through unowned, mutable
global state.** Not the `window.*` module system itself — that is a fine convention. The disease is
~18 raw mutable state flags/objects living on that namespace with **no owner, no setter, no teardown
discipline**, held together by script load-order luck and 182 defensive `typeof`-guards. That single
pattern is what produces the three worst recurring bug classes in the whole batch (detailed below).

### The three genuinely rotten things (and only these)
1. **`modeFFA.js` session/lifecycle management** — restructure around an explicit `Session` object.
2. **`physics.js` `resolveCollisions3D`** — the collision *resolver* is the wrong algorithm; replace
   that one function (the physics engine around it is sound).
3. **The JSON menu-builder layer** (`menuBuilder.js` + the `MENU_DEFAULTS`/renderer in
   `menuRenderer.js`) — an abandoned refactor that never worked end-to-end; **delete it.**

Everything else is patch-level: dead-code removal, de-duplication, and file splits along seams the
code already marks with its own section comments.

---

## Evidence

### 1. The module system — sound convention, undisciplined state

Every file is an IIFE exposing `window.*`; all cross-module calls go through that namespace. Raw
numbers: **~246 unique `window.*` assignments**, **182 `typeof window.X === 'function'` guards**
across ~87 functions, and shared bare globals (`scene`/`camera`/`renderer`) that everyone touches.

That sounds alarming, but the breakdown matters:
- ~14 constants/registries + ~5 classes + ~209 function-style APIs — **these are fine.** A `window.*`
  function namespace is a perfectly workable module system at 42k lines. It is not the problem.
- **~18 raw mutable STATE primitives are the problem:** `ffaActive`, `trainingRangeActive`,
  `_lobbyState`, `_lobbySocket`, `gameSetupConfig`, `_splitScreenActive`, `_splitViewMode`,
  `devShowHitboxes`/`devGodMode`/`devSpectatorMode`, `_roundTransition`, `_dpPendingShots`,
  `_blockCameraRotation`, and friends — each writable from 30+ files with zero encapsulation, no
  setter, no change notification. `_lobbyState` alone is referenced 84×, `_lobbySocket` 25×.

The 182 `typeof`-guards are the *symptom*: because nothing guarantees a producer ran before a
consumer, every cross-module call defends itself — and each guard **silently no-ops** if the
producer is missing or load order shifts, with no logging. A missing function is indistinguishable
from a feature intentionally turned off. Two **real eval-time load-order landmines** were found and
verified (`ffaScoreboard.js:108` caches `window.escapeHTML` at module-eval; `devApp.js:1254` wraps
`window.showOnlyMenu` at eval) — both currently safe *only because today's 33-script order in
index.html happens to be correct.* And index.html vs dev.html have **already silently diverged** by
two files (`ffaScoreboard.js`, `mapThumbnail.js` missing from dev.html), caught only by manual grep.

**Why this is THE root cause:** the same disease surfaces in three different domains as three
different "haunted" bugs, all traced to state on the global bus with no lifecycle owner:
- **task-038 (modeFFA):** "second match is haunted" — `stopFFAInternal` must *manually remember* to
  reset a module-level `state`, `socket`, `_handlersAttached`, and a spray of prediction vars, and it
  demonstrably forgets `socket.off()`, `_dpPendingShots`, and the round timers. Every second-match
  bug traces here.
- **task-042 (menu, mine):** the lobby→FFA socket handoff — `window._lobbySocket` is a persistent
  singleton handed to modeFFA and nulled, but never cleaned up: stale handlers fire mid-match, Leave
  Game leaks the room, post-match Back-to-Lobby has dead buttons.
- **task-045 (server):** the client tick is a partial, diverged copy of the host tick; dual
  simulation with only half a sync path.

Three teams, three files, one flaw. **Verdict: keep the `window.*` module system; consolidate the
~18 mutable flags into a handful of owned state objects (`FFAState`, `LobbyState`, `DevFlags`), each
owned by one file; make the two eval-time captures lazy; add a script-parity + load-order static
check to `validate.js`.** Do not rewrite the module system.

### 2. Archaeology — the refactor layers, live vs dead

The operator's "refactors on refactors" is real, but only **one** refactor is actively half-wired
right now. Here is the full accounting:

| Refactor layer | State | Live path | Dead path | Recommendation |
|---|---|---|---|---|
| **3D vs 2D enemy health bar** | **MID-FLIGHT WIP** (uncommitted) | 3D bar re-added to `player.js:713`, driven from `modeFFA.js:1710/1940` | 2D `sharedShowEnemyHealth`/`sharedTickEnemyHealth` (`hud.js:312/339`) now **zero callers**; 2D *hide* still called | **Decide + finish.** Verified regression: training patrol bots (`state.bots`) get **no** health indicator at all — the 3D loops only walk `state.players`. Do not commit half-wired. |
| **JSON menu-builder** (`menuBuilder.js` + `MENU_DEFAULTS`/renderer) | **ABANDONED** | the 3 static HTML screens it re-skins | covers only 3 of 8 screens; `action` field write-only dead; **no `menus/` dir ever existed**; authored menus can't display in-game | **DELETE** (my task-042 verdict, independently re-confirmed). |
| **Weapon god-object → traits** (vision Phase 4a) | **DONE** (I was wrong to suspect otherwise) | `weaponModifiers.js` IS the shipped trait system — 5/6 heroes use it, 12+ combat call sites | only `weapon.js:100 abilities:[]` is dead (always `[]`, never read) | Delete the one dead field; **update `vision.md`** — Phase 4a already shipped. |
| **"Unified input pipeline"** (commit 32ea506) | **DONE** (misleadingly named) | `git show --stat` confirms it never touched `input.js`; it extracted 3 Player methods out of the mode files + removed the old 3D health bar | — | No action; the name just misled everyone (including me at first). |
| **6 inert dead layers** (worker-3's table) | dead but harmless | — | `arenaCompetitive.js` (entire 203-line file unreachable), 1v1 AI target assumption, `fireHitscan`/`rayHitsAABB`, `AIOpponent.takeDamage`, `weapon.splashRadius`, dead exports | delete at leisure; **none are load-bearing** — which is itself evidence against "rot." |

The important nuance: **six dead layers in physics's 4.5k lines is real sediment, but every one is
inert or locally-scoped, not load-bearing.** Sediment you can sweep up is very different from a
rotten foundation. This codebase has the former.

### 3. Cross-domain duplication — the "copy the pattern, don't extract it" habit

The clearest system-wide *smell* (verified across files): when a pattern is needed a third time,
nobody goes back to extract it — they copy it again.
- **Undo/redo stack idiom reimplemented 5×** across 3 editors: `mapEditor.js:2396`,
  `menuBuilder.js:210`, and `devHeroEditor.js` **three separate internal copies** (hitbox, body-part,
  WMB). This is not cosmetic — it directly produced two of worker-6's HIGH bugs (undo not cleared on
  context switch), because each copy needs its own manually-remembered `.reset()`. → Extract one
  `createUndoStack({snapshot, restore, max})` factory with a `.reset()` contract.
- **Dev/game bootstrap duplication:** `setFirstPersonWeapon`/`clearFirstPersonWeapon` byte-identical
  in `game.js:43` and `devApp.js:37`; `registerCustomWeaponModel` (`devApp.js:757`) is now pure dead
  duplication of the already-exported `weaponModels._registerPartsModel`. Root cause: **dev.html
  never loads game.js and runs a parallel bootstrap.** → shared module.
- **menuRenderer vs menuBuilder** element-switch (9 types, twice) — disappears when the JSON layer is
  deleted.

### 4. The god files — 4 of 5 split cleanly, 1 is a genuine KEEP

| File | Lines | Verdict | Why |
|---|---|---|---|
| `devHeroEditor.js` | 5292 | **SPLIT** | 6 sub-tools already delineated by the author's own section comments (hero editor / WMB / GLTF import / hero hub / weapon-modifier subview / gallery). |
| `abilities.js` | 4115 | **SPLIT** | Framework + N hand-coded abilities; 2 Drone-Pilot abilities alone are 47% of the file. The `registerEffect()` registry makes per-ability extraction mechanical → `abilitiesCore.js` + `abilitiesDronePilot.js`. |
| `modeFFA.js` | 3360 | **SPLIT** (after the lifecycle rewrite) | HUD DOM, lobby-AI DOM (wrong layer — belongs with menuNavigation), and ~800 lines of socket/session plumbing are cleanly separable from the core sim. |
| `menuNavigation.js` | 2610 | **SPLIT** | 5 concerns (my task-042 H4): nav, lobby+socket client, keybind editor, crosshair editor, ADS editor. |
| `mapEditor.js` | 3312 | **KEEP** | Genuine domain complexity of one cohesive interactive 3D level editor. Size matches the job. |

The pattern: these files are big **by absorption** (modeFFA absorbed AI mode, then Training Range),
not by inherent domain size — with mapEditor the honest exception. Splitting is subtractive
refactoring on already-working code, low risk.

### 5. The missing safety net (why every refactor keeps drawing blood)

There is **no test coverage on any load-bearing path**: `npm test` (`validate.js`) smoke-tests only
the Training Range. All 3360 lines of `modeFFA.js` (the entire multiplayer path), the collision
resolver, the LAN socket contract, the production bundle, and every editor round-trip have **zero**
automated coverage. Six consecutive collision fixes shipped with no regression net — which is the
actual reason the physics bugs keep recurring. This is not a nitpick; it is *why* refactors here
turn into "refactors on refactors." The collision resolver and ray primitives are pure functions
over plain objects — testable in Node today, no browser, inside `validate.js --tier1`.

---

## Prioritised structural work (what to delete, complete, leave alone)

Ordered cheapest-value-first. Effort is rough and assumes the per-domain CRITICAL fixes (from tasks
038–045) land first — those are separate and mostly small.

**TIER 0 — do before anything else (contain the bleeding)**
- **Finish or revert the uncommitted 3D/2D health-bar WIP.** It is half-wired in the main worktree
  and two batch CRITICALs (FFA crash on frame 1, training bots) exist *only* because it is
  unfinished. Fixing on top of a half-applied refactor just buries it. *(~half day to finish + wire
  training bots, or revert.)*

**TIER 1 — the three rotten seams**
- **DELETE the JSON menu-builder layer** — `menuBuilder.js` (1429) + `MENU_DEFAULTS`/renderer in
  `menuRenderer.js`. Removes ~1900 lines, an XSS surface, a brick surface, and a duplicated element
  renderer. Pure subtraction. *(~half day, mostly verification.)*
- **Rewrite `physics.js resolveCollisions3D`** as vertical-pass → horizontal swept-slide →
  grounded-only step-up query. Ship worker-3's ~6-line `rising` gate *first* to kill the reported
  teleport immediately, then do the full swap behind new tier-1 physics tests. All 4 callers keep
  their signatures. *(gate: hours; full rewrite: ~2 days incl. re-tuning ramps/dash.)*
- **Restructure `modeFFA.js` around an explicit `Session` object** owning `{state, socket, handlers,
  timers, predictionState}` with one `session.destroy()` that iterates what setup registered so it
  cannot forget. This permanently kills the "second-match-haunted" class (038) AND my lobby-handoff
  cluster (042). Then split into `ffaHost`/`ffaClient`/`ffaNetworking`/`ffaCombat`. *(~2–3 days,
  mechanical — protocol and tick order don't change.)*

**TIER 2 — de-duplicate and consolidate state**
- Consolidate the ~18 mutable global flags into owned state objects (`FFAState`, `LobbyState`,
  `DevFlags`). *(~1–2 days, incremental.)*
- Extract `createUndoStack()` factory; migrate the 3 editors' 5 copies to it. *(~1 day, fixes real bugs.)*
- Extract the game/dev shared bootstrap (`setFirstPersonWeapon` etc.); delete the dead
  `registerCustomWeaponModel` copy. *(~half day.)*
- Split `devHeroEditor.js` and `abilities.js` along their existing section boundaries. *(~1–2 days each,
  low risk.)*

**TIER 3 — the safety net (do in parallel, pays for itself immediately)**
- Add tier-1 pure-function tests for `resolveCollisions3D` + ray primitives (worker-3 lists the exact
  invariants). Add FFA coverage to `validate.js` (currently zero). Add an index.html↔dev.html
  script-parity + load-order static check. *(~1–2 days total.)*

**LEAVE ALONE (sound, don't touch):** `game.js`, `roundFlow.js`, `ffaScoreboard.js`, the Socket.IO
**wire protocol** (contract-checked clean, zero schema mismatches), `server.js`'s host-authority
model + `relayHostEvent`, `config.js`, `environment.js`, `audio.js`, `mapEditor.js`, the physics
engine *around* the resolver, gravity/jump integration, and `weaponModifiers.js` (Phase 4a shipped).

---

## Method
Ran the required `ce-code-review` skill (mode:agent) scoped to cross-module structure, with two
dedicated structural sub-agents: (A) god-file decomposition + cross-domain duplication, (B)
`window.*` namespace sustainability + refactor archaeology. I inventoried the global namespace and
script order myself first, then had the agents deepen and independently verify. I also read the five
peer domain reports already in the archive (038 core loop, 040 physics, 042 menu [mine], 043 dev
workbench, 045 server) and folded their verdicts and dead-layer tables into this synthesis rather
than re-deriving them. Corrections I made during synthesis: the weapon→traits refactor is **done**
(not half-finished — `weaponModifiers.js` is live), and the `window.*` model itself is **not** the
root cause (the unowned mutable state on it is). Structural artifacts:
`/tmp/compound-engineering/ce-code-review/20260713-191750-daa715cd/sys-*.json`.

## Testing
N/A — review-only, no code changed. The load-bearing finding *is* the absence of tests (Tier 3 above).

## Branch
None — review-only.
