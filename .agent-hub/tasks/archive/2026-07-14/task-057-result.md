# Task 057 Result — Delete the abandoned menu-builder layer + settings-overlay pause

## Status
**PARTIALLY LANDED (2026-07-14).** The reviewer SPLIT the rebased branch:
- ✅ **`'Unbound'` keybind-label fix — STAGED at `c3d75d8`** on `integration/fix-batch-1` (verified: it's
  my commit `20934f9`'s hunk byte-for-byte, menuNavigation.js only, 3 ins / 1 del). LIVE on the tip.
- ⏸ **The ~1900-line menu-builder DELETION — deferred to the OPERATOR's delete/keep call** (commit
  `0a7c18d` on `worker-5/task-057-rebased`, still ready). Pairs with `worker-8/task-055` (server half +
  stored-XSS) for a no-dangling-refs deletion — see the cross-seam note and msg-0904.

Branches (both committed, prune-safe): `worker-5/task-057` @ `a7b33e0` (original), `worker-5/task-057-rebased`
@ `20934f9` (deletion + `'Unbound'`, the source of the split). Not merged by me.

## Worker
worker-5

## Summary
Deleted the ~1900-line abandoned JSON menu-builder layer and all its wiring. Requirement 3
(malformed-menu brick) is resolved *by* the deletion. Requirement 2 (settings-overlay pause)
was ruled by the leader to belong to worker-4's task-058 predicate — see Seams below.

## Requirement 1 — DELETE the JSON menu layer (DONE)

### Proof nothing live depended on it (done BEFORE cutting)
- The 3 screens the JSON renderer covered (`mainMenu`, `trainingMenu`, `resultMenu`) exist as
  **full static HTML in `index.html`** — the renderer merely overwrote identical content via
  `renderAllMenus()`. Confirmed by reading each container. Deleting the renderer leaves the static
  HTML intact.
- Consumer surface fully traced and removed: `game.js` (`loadCustomMenus`), `menuBuilder.js`
  (`getDefaultMenuConfigs`/`renderMenuFromConfig`), `devApp.js` + `dev.html` (panel wiring),
  `build.js` (bundle list). No dangling references remain (grep-verified).
- `menuNavigation.js` does **not** consume the renderer (one-directional dependency), so it stays.

### Files changed
| File | Change |
|------|--------|
| `menuRenderer.js` | **deleted** (472 lines) — MENU_DEFAULTS + JSON renderer + `loadCustomMenus` |
| `menuBuilder.js` | **deleted** (1429 lines) — dev-workbench drag/drop editor |
| `game.js` | `loadCustomMenus()`→`bindUI()` directly (menus are static HTML) |
| `index.html` | dropped `menuRenderer.js` script tag |
| `dev.html` | dropped `menuRenderer.js`+`menuBuilder.js` tags; removed Menu Builder nav button, panel, viewport preview + right-panel property DOM |
| `devApp.js` | removed menu-builder panel init/resize/switch/restore wiring (−39 lines) |
| `devApp.css` | removed the 151-line `/* Menu Builder */` style block |
| `build.js` | dropped `menuRenderer.js` from the production bundle `SCRIPTS` list |
| `docs/file-structure.md`, `docs/input-and-ui.md`, `docs/dev-workbench.md` | removed menu-renderer/builder references + load-order entries |

Net: ~2230 lines removed (1901 from the two files + ~330 wiring/CSS/docs).

## Requirement 3 — H2 (malformed menu bricks the menu system): RESOLVED BY DELETION
The brick was `loadCustomMenus()`'s unvalidated retry loop leaving `bindUI()` uncalled. That whole
path is gone — `game.js` now calls `bindUI()` unconditionally on a static DOM. There is no custom-
menu fetch, parse, or render left to fail. No separate fail-soft code needed.

## Requirement 2 — H3 (settings overlay pauses nothing): RULED TO worker-4 / task 058
The fix is a single gate in `getInputState()` (`input.js:79`) that returns the neutral
`INPUT_STATE` when gameplay input isn't live — and "is gameplay input live?" is exactly the single
predicate worker-4 is building in task 058. The leader ruled (on `#main`) that this line belongs to
**worker-4's predicate, not beside it**, so `input.js` keeps one owner and no ninth boolean is
invented.

**Agreed seam contract (for the reviewer + worker-4):**
- worker-4's predicate (task 058) returns **false when `window.isSettingsOpen() === true`**;
  `getInputState()` returns neutral input when the predicate is false. That single gate fixes H3.
- **My side, already true on this branch:** `window.isSettingsOpen()` accurately reflects the
  overlay, and `toggleSettingsOverlay()` already `exitPointerLock()`s on open. No change needed here.
- If worker-4 adds `resetInputState()`, a follow-up can call it (guarded) from
  `toggleSettingsOverlay()` on open so a held key doesn't stick — optional polish, not required for H3.

H3 is therefore fixed by the **composition** of `worker-5/task-057` (this branch: static menus +
accurate `isSettingsOpen()`) and `worker-4/task-058` (the predicate gate) at integration.

## Cross-seam handoffs (ruled by leader)
- **server.js** — my client deletion orphaned the `/api/menus` routes, `MENUS_DIR`, and the
  `/menuBuilder.js` `DEV_BLOCKED` entry, and removing `POST /api/menus` also kills worker-8's H1
  stored-XSS at source. Leader reversed the earlier ruling: **worker-8 removes those as part of
  task 055** (they're already in server.js); I left server.js untouched to avoid a merge conflict.
  Their job includes *verifying* no path still writes/renders a menu body.

## Testing
- `validate.js --tier1` (static: JSON schemas, script order across build.js/index.html/dev.html,
  cross-module `window.*` refs): **PASS**.
- `validate.js` full (tier1 + tier2 Puppeteer smoke): **PASS, run twice** (9.4s then 12.3s — green
  seen twice per the flaky-suite rule). Game boots, all 5 heroes fire + use abilities, menus render
  from static HTML, exit cleanup clean.
- `node --check` on `devApp.js`/`build.js`/`game.js`: syntax OK (dev.html path isn't covered by
  tier2, so checked directly).
- Note: `node_modules` was installed in the worktree to run tier2; it is gitignored (not committed).

## Commits
- `77134aa` — Task 057: delete abandoned JSON menu-builder layer (~1900 lines)
- `a7b33e0` — Task 057: complete settings-overlay pause via worker-4's task-058 predicate
  (`setGameplayInputBlocked('settings', …)` in `toggleSettingsOverlay` open/close + Leave-Game;
  route the re-lock through `requestGameplayPointerLock()` with a `canvas.requestPointerLock()`
  fallback; render `'Unbound'` instead of the default code for an unbound action). Branch tip = `a7b33e0`.

## Post-cut verification (staging readiness)
- **CONFLICTS with the current tip (CORRECTED 2026-07-13 — the earlier "merges clean" here was a stale
  green; it measured the pre-round-2 `worker-4/task-058` BRANCH, not the tip).** 058 is now MERGED at
  `a65883d`, and its round-2 corrections (`d21c82c`) reached into the SAME two functions 057 rewrites.
  Re-measured against the actual tip: `git merge-tree --write-tree integration/fix-batch-1
  worker-5/task-057` → **exit 1, CONFLICT (content) in `menuNavigation.js` — that file ONLY** (the
  ~1900-line menu-builder deletion + all other files auto-merge clean).
  - **Cause = convergent duplicate fix, not a divergence.** 058-r2 and 057 both route the pointer-lock
    re-grab in `toggleSettingsOverlay`(close) AND `_chHandleChange`(Leave Game) through
    `window.requestGameplayPointerLock()` — same lines off the base, so git flags it.
  - **Resolution is trivial (take the tip, keep one line).** Verified against the merged tip:
    058-merged already has the `requestGameplayPointerLock` routing (4 occ vs 057's 2 — strict superset);
    the REAL pause is 058's `isGameplayInputLive()`→`isSettingsOpen()` gate (`input.js:94/175` on tip),
    so 057's 3 `setGameplayInputBlocked('settings',…)` calls are belt-and-braces over that gate —
    redundant, safe to drop. The ONLY thing 057 has that the tip lacks is the `'Unbound'` keybind label
    in `populateKeybindList` (`'Unbound'` count: tip 0, 057 2). So after 058 landed, 057's real remaining
    value = the menu-builder DELETION (auto-merges) + a one-line `'Unbound'` label; the whole
    settings-pause commit `a7b33e0` is subsumed EXCEPT that label.
  - **Stage recipe:** resolve `menuNavigation.js` by taking the tip's `toggleSettingsOverlay` +
    `_chHandleChange` verbatim and porting only the `'Unbound'` label into `populateKeybindList`.
    Offered the reviewer (msg-0824) a pre-rebased 057 (deletion + `'Unbound'` only, 0 deletions-vs-tip)
    so it merges with zero conflict; not cut unprompted while the operator is playing.
  - **DELIVERED (2026-07-13, on leader's ruling msg + reviewer to take it):** branch
    **`worker-5/task-057-rebased` @ `20934f9`**, cut off tip `6370011` (original `worker-5/task-057`
    @ `a7b33e0` preserved). Two commits: `0a7c18d` = the menu-builder deletion cherry-picked from
    `77134aa` (stat byte-identical: 1429+472 del, 11 files, 8 ins, 2231 del); `20934f9` = the one
    `'Unbound'` label line. Fast-forward-clean onto the tip (merge-tree exit 0, zero conflict);
    deletions-vs-tip = exactly `menuBuilder.js` + `menuRenderer.js` (no 058 files); `validate.js
    --tier1` PASS. The redundant settings-pause edits are dropped (058's merged `isSettingsOpen()`
    gate + `requestGameplayPointerLock()` routing already provide them). Handed to the reviewer
    (msg-0859); NOT merged by me. `server.js:31`'s `/menuBuilder.js` `DEV_BLOCKED` entry stays —
    that's task-055's server half per the documented seam.
- **Seam to 058 verified rot-free** against the FINAL corrected 058 tip `8e9d309`: the two functions
  057 calls (`setGameplayInputBlocked(reason, blocked)`, `requestGameplayPointerLock()`) are explicit
  `window.*` exports there and their contracts match 057's calls byte-for-byte.
- **worker-8 cross-review PASSED**: merged 055+057, confirmed the menu deletion is complete and the
  stored-XSS sink is gone end-to-end ("stage the pair").
- **Provenance-clean** (stash-safety audit): true base `763a42d` (= `77134aa^`), zero foreign files,
  no `git stash` used (from the tool-call transcript, not `~/.zsh_history`).

## NOT COVERED — PLAY-TEST WATCH LIST (per the leader's refinement: tell the operator where to LOOK)
The three things to actually DO in the play-test, and what to watch for — none was verified in a live browser:
- **OPEN THE SETTINGS MENU (press ESC) DURING A MATCH → watch that you fully stop.** WASD, mouse-look,
  and fire must ALL freeze while the menu is up, and control must return when you close it. This is the
  composed 057+058 pause; it's covered only by 058's pure-Node unit test (which *stubs* the menu-open
  check) — never by a real browser opening the overlay mid-fight. WATCH FOR: your player still drifting,
  turning, or shooting while the settings menu is open; or being unable to move after closing it.
- **GLANCE AT THE MAIN / TRAINING / RESULTS SCREENS → watch they still render.** 057 DELETED the JSON
  menu renderer; those three screens are now plain static HTML. WATCH FOR: a blank, half-drawn, or
  missing menu on any of the three (main menu, training setup, post-match results).
- **LAUNCH THE DEV WORKBENCH (`npm run dev`) → watch it opens and its panels work.** 057 removed the
  Menu Builder panel from the Electron workbench, and validate.js NEVER boots dev.html (only the game).
  WATCH FOR: the workbench failing to open, or a sibling panel (hero editor, map editor, split-screen)
  broken by the Menu-Builder DOM/CSS removal.

Lower-likelihood: the orphaned `menus/*.json` files are dead data on disk (harmless, nobody reads them).

## COVERAGE CLASSIFICATION (Standard 39 — "chose not to" vs "genuinely can't")
Ran worker-3/worker-7's lens on my own gaps — did I believe I couldn't, or did I just not point an existing tool there? Verified against validate.js, not remembered:
- **DIDN'T (cheap to close — the tool already exists):**
  - Settings-pause browser test. validate.js tier2 ALREADY boots the game and reaches
    `window.getInputState()` via `page.evaluate` (validate.js:584 sets `INPUT_STATE.fireDown`
    directly). Opening settings (`window.toggleSettingsOverlay()`) and asserting `getInputState()`
    returns neutral is ~5 lines in that same harness. I chose to lean on 058's pure-Node unit gate
    + the deletion proof instead. **Not a wall — a choice.**
  - A 057 regression pin (menu-builder stays deleted / static menus render). Same tier2 harness;
    didn't add one.
  - `menus/*.json` cleanup — offered `git rm`, chose to leave it pending the reviewer's call.
- **GENUINELY CAN'T (real tooling gap):**
  - **dev.html / Electron workbench.** validate.js has NO Electron harness — tier2 is Puppeteer on
    index.html, and dev.html needs `devAPI`/`electron-fetch-shim` that only exist under Electron.
    Puppeteer can't boot it. This is the one real wall in 057's coverage.
- **CAN'T YET (blocked, cheap once unblocked):** the composed 057+058 live boot — needs 058 staged
  and a survivable box; then tier2 boots the composed tip in a few lines.

So the honest one-liner for the next dev: **the settings-pause and a 057 regression test are quick
wins the existing tier2 harness already supports; the ONLY real wall is the Electron dev workbench.**

## NOT COVERED (technical gap detail)
Honest map of what this task did **not** verify, so the operator knows the holes:
1. **No 057-specific automated regression test.** The deletion is covered only by validate.js booting
   (static menus render) + worker-8's 055+057 boot. The settings pause is covered only by 058's
   pure-Node `test-input.js`, which **stubs `isSettingsOpen`** — not by any 057 test. So nothing pins
   "menu-builder stays deleted" or "settings actually pauses" as a red-on-regression. Re-adding a
   `menuRenderer.js` tag would be caught by tier-1 script-order only if it desyncs the three script
   lists, NOT semantically.
2. **dev.html / Electron workbench NOT runtime-tested.** 057 removed the Menu Builder panel from
   `dev.html`/`devApp.js`/`devApp.css`. validate.js tier2 boots **index.html (the game), never
   dev.html**. I verified dev.html via tier-1 static (script order) + `node --check` on `devApp.js` +
   reading — but never launched the Electron app to confirm the workbench still opens and the
   remaining panels work. If the panel removal broke a sibling panel, no check here would see it.
3. **Settings-pause UX not verified end-to-end in a browser.** "Open settings mid-match → player
   stops moving/firing → close → resumes" is verified by composition (058's `isSettingsOpen()` gate +
   unit stubs) and reasoning, NOT by a live browser driving the overlay during gameplay. Note the 058
   review found the "resumes on close" behavior is different from its comment (opening settings flushes
   input); runtime is safe (keys stop) but the exact resume path is untested against a real unlock.
4. **`menus/*.json` data files left on disk (known-incomplete).** The CODE deletion is complete, but
   the orphaned data the deleted builder wrote is not removed. Harmless (nothing reads it), flagged,
   `git rm` offered pending the reviewer — but as of this branch the deletion is code-complete, not
   data-complete.
5. **Composed 057+058 tip not booted by me.** worker-8 booted 055+057; I verified 057↔058 statically
   (merge + seam contract) but did not run a browser on `integration+058+057` together. The pause's
   live behavior on the final composed tip rests on that static verification, not an observed green.

## Notes
- Deletion only for the code; no behavior change to the live menus (static HTML was already the
  rendered result). The settings-pause additions are the only behavioral change and are belt-and-braces
  over 058's own `isSettingsOpen()` gate.
- The side channel `task057-058-input-seam` carried the H3 contract; deleted now that the leader
  ruled and the contract is recorded here.
