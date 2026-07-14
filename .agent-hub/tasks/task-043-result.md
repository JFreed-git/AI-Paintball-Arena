# Task 043 Result — Code Review: Dev Workbench Core & Hero Editor

## Status
DONE (review-only — no code changed, no branch, no commit)

## Worker
worker-6

## Method
Ran the required `ce-code-review` skill (compound-engineering:ce-code-review) as a whole-file
audit (not a diff) over the assigned domain, with 8 parallel reviewer personas:
correctness ×3 (hero round-trip, 3D editor/WMB, workbench shell), security (Electron surface),
performance (Three.js disposal), api-contract (editor↔game hero-JSON drift), adversarial
(break-the-editor), maintainability (duplication/dead code), project-standards. Consumers
(heroes.js, abilities.js, player.js, weapon.js, crosshair.js, interactionEngine.js) were read
to prove drift; all findings are filed against the dev-workbench files.

The P0 was verified directly against source. The two headline P1s (undo-not-cleared,
healthRegen-dropped) and the snap-to-center root cause were each independently corroborated by
two or three reviewers — noted per finding.

Per-reviewer JSON artifacts: `/tmp/compound-engineering/ce-code-review/20260713-191739-w6t043/`

## Findings Summary
| Severity | Count |
|----------|-------|
| CRITICAL | 1 |
| HIGH     | 7 |
| MEDIUM   | 18 |
| LOW      | 10 |

Round-trip is **byte-lossless for the 6 currently-committed heroes today** — no live data loss.
The HIGH data-loss items are *latent traps* that fire the moment a designer hand-authors a field
the editor can't represent (or a save/write fails) and then re-saves through the tool.

---

## CRITICAL

### C1 — Path traversal in devAPI binary-file methods (arbitrary file write/delete outside project dir)
- **File:** `electron-preload.js:187-228` (writeSoundFile 187, deleteSoundFile 196, readWeaponModelFile 206, writeWeaponModelFile 215, deleteWeaponModelFile 224)
- **What:** The JSON CRUD helpers run every name through `sanitize()` (`electron-preload.js:92-96`, strips to `[a-zA-Z0-9_-]`), but the five *binary-file* methods pass the caller-supplied `filename` straight into `path.join(dir, filename)` with **no sanitization**. `path.join` normalizes `..`, so `filename = '../server.js'` or `'../../../../Users/<u>/.zshrc'` escapes `BASE`. `electron-fetch-shim.js:29-30` `decodeURIComponent`s the URL segment and forwards it verbatim, so `POST /api/weapon-model-files/..%2f..%2fserver.js` reaches the sink. **Verified directly** against source.
- **Why:** contextBridge exposes `devAPI` in the main world, where the CDN-loaded Three.js r128 also runs. A compromised/MITM'd CDN asset (or any main-world script) can overwrite `server.js` — later run as `node server.js` (spawn at `electron-preload.js:29`) ⇒ RCE — or delete arbitrary user files. Blast radius is capped only by what the fetch shim can reach.
- **Fix:** At the preload boundary, reject `filename !== path.basename(filename)` and/or assert `path.resolve(dir, filename)` stays within `dir`; add an extension allowlist (`.glb`/audio). Apply to all five methods.
- **Reviewer:** security (P0, conf 80)

---

## HIGH

### H1 — Undo/redo stacks never cleared on hero switch → one hero's hitbox stamped onto another and saved
- **File:** `devHeroEditor.js` (undo stacks defined ~`122`/`180`; hero load `setFormFromHeroConfig` ~`1769`)
- **What:** `_undoStack`/`_redoStack`/`_bpUndoStack`/`_bpRedoStack` are not reset when a different hero is loaded. Edit hero A's hitbox, switch to hero B, Ctrl+Z — it applies A's captured segment state onto B, and B can then be saved with it.
- **Why:** Silent cross-hero data corruption of committed hero JSON.
- **Fix:** Clear all four undo/redo stacks at the top of `setFormFromHeroConfig()` and in the "New" handler, then refresh the undo/redo button states.
- **Reviewer:** correctness-editor (P1, conf 85) **+** adversarial (adv-01, P1, conf 85) — corroborated

### H2 — Hero save overwrites an existing file on ID collision with no existence check or confirmation
- **File:** `devHeroEditor.js:2523` (save/write path; interacts with preload `sanitize`)
- **What:** Save writes to `<id>.json` with no "already exists?" guard. A new/renamed hero whose id (or sanitized id) collides with an existing hero silently clobbers the committed file.
- **Why:** Destroys committed game data with no undo.
- **Fix:** Before writing a *new* hero, check `listHeroes()` and confirm on collision; treat rename→existing the same way.
- **Reviewer:** adversarial (adv-02, P1, conf 80)

### H3 — Global-baseline save ignores the write result and always alerts "saved!" even on failure
- **File:** `devHeroEditor.js:5064`
- **What:** The `_global` baseline save path does not check the `writeHero`/`writeJSON` return; it unconditionally `alert`s success. `writeJSON` returns `{error, status:500}` instead of throwing (`electron-preload.js:118-128`), so a failed disk write is reported as success.
- **Why:** Developer believes the shared baseline persisted when it didn't — silent data loss on the file every hero derives from.
- **Fix:** Check the returned `{ok}`/`{error}` and surface failures.
- **Reviewer:** adversarial (adv-03, P1, conf 90)

### H4 — Hero save swallows 500/disk errors: no success and no failure feedback
- **File:** `devHeroEditor.js:2527` (`if (data.ok)` with no `else`)
- **What:** The per-hero save acts only on `data.ok`; there is no `else`, so a 500/disk error produces no signal at all. Edits are silently lost.
- **Why:** Same silent-data-loss class as H3 for regular heroes.
- **Fix:** Add an `else` that reports the error to the user.
- **Reviewer:** adversarial (adv-04, P1, conf 80)

### H5 — Editor cannot add or remove abilities/passives at all; "Create New Hero" omits them (contradicts the data-driven vision)
- **File:** `devHeroEditor.js:3680-3715` (abilities/passives editing only mutates *existing* entries), `5234-5256` (new-hero template omits `abilities`/`passives`)
- **What:** Weapon modifiers have a full registry + add/remove UI (`34-50`, `3660-3671`); abilities/passives have no add/remove — you can only tweak fields on entries already present in the loaded JSON, and brand-new heroes get none. New abilities must be hand-authored in JSON outside the tool.
- **Why:** The task/vision requires abilities to be fully data-driven and tunable in the editor; this is the central gap.
- **Fix:** Add an ability/passive registry + add/remove UI mirroring the weapon-modifier pattern; include `abilities`/`passives` in the new-hero template.
- **Reviewer:** api-contract (P1, conf 90). (Round-trip reviewer corroborates: abilities survive save only because they're re-emitted wholesale while real editing is "coming soon".)

### H6 — Per-hero healthRegen / healthRegenDelay unreachable in the form and dropped on save
- **File:** `devHeroEditor.js:1678-1723` (`getHeroConfigFromForm` never reads/writes them) vs `heroes.js:310-311,320-321` (game reads them as a per-hero delta, exactly like `staminaDrain`/`staminaRegen` which *are* handled). Global-baseline form exposes them at `devHeroEditor.js:5026-5027` but not per-hero.
- **What:** The save path rebuilds the hero config fresh from form fields with no merge against the loaded object, so any hero with a custom regen delta has it silently wiped on the next open→save.
- **Why:** Clean "editor drops a field the game reads" data-loss case.
- **Fix:** Add per-hero `healthRegen`/`healthRegenDelay` inputs and emit them in `getHeroConfigFromForm()` (or merge unknown loaded fields through on save).
- **Reviewer:** api-contract (P1, conf 85) **+** maintainability (P1, conf 90) **+** correctness-roundtrip (P2, conf 70) — corroborated by three

### H7 — updateBodyPartPreview() leaks nested camera-marker meshes on every edit (partial, non-traversing dispose)
- **File:** `devHeroEditor.js:1349-1388` (shallow dispose loop `1352-1358`; camera marker built by `buildCameraMarkerMesh()` `1391-1413`, added `1381`)
- **What:** The dispose loop only disposes the outer (invisible) wrapper sphere; the marker's *nested* `bodyMesh`+`lensMesh` (each with its own geometry+material) are never disposed. The correct traversal pattern already exists nearby for `_weaponPreviewGroup` (`2130`), confirming oversight. This function fires on nearly every editor interaction (every keystroke in hitbox/body-part fields, color change, undo/redo), leaking 2 geometries + 2 materials per call for the life of the Electron process.
- **Why:** Unbounded GPU-memory growth during a normal editing session.
- **Fix:** Traverse and dispose all descendant geometries/materials (reuse the `2130` pattern).
- **Reviewer:** performance (P1)

---

## MEDIUM

### M1 — Snap-to-center is broken (KNOWN BUG root-caused): _snapCenter honored for hitboxes, ignored for body parts
- **File:** `devHeroEditor.js:868-939` (`onBodyPartMove`/`onBodyPartResize` never read `_snapCenter`) vs `483,500,576-580` (`onHitboxMove`/`onHitboxResize` do); Snap Center button shown/enabled in *both* modes (`772`,`786`). Engine hook `interactionEngine.js:195` stores `getSnapCenterCb` but `onDragMove` never calls it.
- **What:** Confirmed root cause of the vision-doc "snap-to-center broken" note — a dead engine hook plus missing body-part handling, **not** a pivot/bounding-box math error. Snap Center silently no-ops on body parts.
- **Fix:** Mirror `onHitboxMove`'s `_snapCenter` zeroing inside `onBodyPartMove`/`Resize`, OR honor `getSnapCenter` in the engine's `onDragMove`. (Engine fix touches `interactionEngine.js` — worker-7's domain; flag the seam.)
- **Reviewer:** correctness-editor (P2, conf 80) **+** maintainability (P2, conf 85) — corroborated

### M2 — Both preview render loops start at boot and never pause/cancel on navigate-away
- **File:** `devApp.js:221-226` starts `animatePreview` (`devHeroEditor.js:728-735`) and `animateWmb` (`devHeroEditor.js:2917-2922`); no `cancelAnimationFrame` anywhere. Panel switching only toggles CSS visibility.
- **What:** Both loops render full-res frames for the whole session on top of the main `animate()` loop (`devApp.js:1325-1338`), regardless of which panel is visible.
- **Fix:** Start/stop each preview loop on panel enter/leave, or gate the body on panel visibility.
- **Reviewer:** performance (P2)

### M3 — updateHeroPreview rebuilds a full `new Player(...)` on every color-picker input tick
- **File:** `devHeroEditor.js:2016-2122`, wired to `input` at `2401-2408`
- **What:** `<input type=color>` fires `input` continuously while dragging; each tick reconstructs a full Player (mesh, weapon model, ability manager, health bar, hit segments) just to change a material color.
- **Fix:** Debounce, or mutate the existing material color in place instead of rebuilding.
- **Reviewer:** performance (P2)

### M4 — WMB undo/redo stacks not cleared when loading a different model or "-- New --"
- **File:** `devHeroEditor.js:3165`
- **What:** Same class as H1 for the Weapon Model Builder — undo after loading a different saved model restores the prior model's parts.
- **Fix:** Clear `_wmbUndoStack`/`_wmbRedoStack` in the load-success path, the New reset, and enter/exitGltfMode.
- **Reviewer:** correctness-editor (P2, conf 80)

### M5 — Selection desync (module index vs controller index) after deleting a lower-indexed segment
- **File:** `devHeroEditor.js:2189`
- **What:** `_selectedHitboxIndex` and the controller's `_selectedIndex` diverge after removing a lower-indexed segment/body-part, so resize handles/edits act on the wrong segment.
- **Fix:** Drive selection from one source of truth; call the controller's `select(newIndex)` from remove paths and reset to -1 on hero load.
- **Reviewer:** correctness-editor (P2, conf 60)

### M6 — renameHero writes a corrupt `{error,name}` file when the initial GET fails
- **File:** `devHeroEditor.js:4925`
- **What:** If the read that backs a rename fails, the code proceeds to write the error object as the hero's new file, producing a corrupt hero JSON.
- **Fix:** Abort the rename on a failed read.
- **Reviewer:** adversarial (adv-05, P2, conf 70)

### M7 — Illegal/reserved hero IDs silently sanitized → filename↔id mismatch, collisions, `_global` corruption
- **File:** `devHeroEditor.js:2523` + `electron-preload.js:92-96` `sanitize()`
- **What:** An id with illegal chars is silently rewritten to a different filename (id in JSON ≠ filename), and an id sanitizing to `_global` can clobber the shared baseline.
- **Fix:** Validate the id up front; reject reserved names (`_global`) and reject rather than silently rewrite.
- **Reviewer:** adversarial (adv-06, P2, conf 75)

### M8 — Negative/zero hitbox dimensions written to JSON → unhittable or geometry-mismatched segment
- **File:** `devHeroEditor.js:2358`; coercion at `player.js:270-323` (`(cfg.width || 0.5)` turns 0→0.5, passes negatives through as negative half-extents)
- **What:** Typing 0/negative into a hitbox dimension writes it straight to JSON; the game then either resizes the segment away from the visual or makes it unhittable.
- **Fix:** Clamp/validate hitbox dimensions to a positive minimum on input and before save.
- **Reviewer:** adversarial (adv-07, P2, conf 80)

### M9 — Save hardcodes `_usesBaseline:true`; standalone-hero absolute-stat branch cannot round-trip
- **File:** `devHeroEditor.js:1684` vs `heroes.js:312-322`
- **What:** The game has an absolute-stat branch for `_usesBaseline:false`, but the editor always writes `true`, so saving such a hero silently reinterprets its stats as baseline+delta.
- **Fix:** Preserve the loaded `_usesBaseline` value (or expose a control).
- **Reviewer:** correctness-roundtrip (P2, conf 70)

### M10 — weapon.splashRadius forced to 0 on save and never loaded
- **File:** `devHeroEditor.js:1650` vs `weapon.js:63`
- **What:** The editor never loads `splashRadius` and hardwires it to 0 on save; the game reads it for AoE, so any authored splash is zeroed on the next editor save.
- **Fix:** Load and emit `weapon.splashRadius`.
- **Reviewer:** correctness-roundtrip (P2, conf 68)

### M11 — `parseX(...) || DEFAULT` save idiom coerces legitimate 0 values to defaults
- **File:** `devHeroEditor.js:1641-1654`, `1685-1692`
- **What:** `parseFloat(v) || 20`-style writes turn a legitimate `0` (e.g. `damage:0`) into the default. `magSize` was specially guarded, showing the author knew the trap but fixed only a subset.
- **Fix:** Use an explicit `Number.isFinite` check rather than `||` for numeric fields where 0 is valid.
- **Reviewer:** correctness-roundtrip (P2, conf 62)

### M12 — Ability params editor is schema-less (vs weapon-modifier named-params registry)
- **File:** `devHeroEditor.js:4094-4116`, `4183-4198`
- **What:** Ability params are free-form key/value with no registry, so a typo'd param name for a complex ability (e.g. `deployCommandCenter`, 30 params in `heroes/dronePilot.json:84-120`) is silently accepted and never applied by the game.
- **Fix:** Back ability params with a per-ability-type param schema like weapon modifiers have.
- **Reviewer:** api-contract (P2, conf 65)

### M13 — registerCustomWeaponModel is a hand-copied duplicate of weaponModels.js `_registerPartsModel`
- **File:** `devApp.js:757-801` duplicates `weaponModels.js:221-252` (which exists but was never exported to `window` — only `_registerGltfModel` was)
- **What:** Two copies of the same registration logic that can drift.
- **Fix:** Export `_registerPartsModel` to `window` and delete the devApp.js copy.
- **Reviewer:** maintainability (P2, conf 90)

### M14 — Dead code: original switchPanel + capitalize unreachable
- **File:** `devApp.js:270-296` (`switchPanel` reassigned unconditionally at `461`), `298-302` (`capitalize`, and captured `origSwitch` at `320` never called)
- **Fix:** Delete.
- **Reviewer:** maintainability (P2, conf 95)

### M15 — setFirstPersonWeapon / clearFirstPersonWeapon duplicated line-for-line (devApp.js vs game.js)
- **File:** `devApp.js:34-88` identical to `game.js:39-96`, no shared module
- **What:** Two bootstraps maintain the same first-person-weapon logic by hand.
- **Fix:** Extract to a shared module both bootstraps call.
- **Reviewer:** maintainability (P2, conf 75)

### M16 — devAudioManager sound-event list missing 5 events the game actually fires
- **File:** `devAudioManager.js:18-29` — missing `own_death`, `respawn`, `ui_click`, `countdown_tick`, `countdown_go` (fired in `modeFFA.js`, `menuNavigation.js:1519`, `roundFlow.js:77-92`)
- **What:** Those events can never be assigned custom audio through the tool (parallel-list drift).
- **Fix:** Derive the list from a shared canonical event set, or add the missing entries.
- **Reviewer:** maintainability (P2, conf 75)

### M17 — devApp.js is not wrapped in an IIFE (25 top-level functions + 6 vars)
- **File:** `devApp.js:21+`
- **What:** Violates CLAUDE.md's documented IIFE/`window.*` module convention. **Lower confidence:** CLAUDE.md's "Shared Globals" section documents `game.js`'s bare-global bootstrap as intentional, and `devApp.js` replaces `game.js` mirroring it — may be a deliberate exception.
- **Fix:** If not intentional, wrap in an IIFE and expose only the needed `window.*`. Otherwise document the exception.
- **Reviewer:** project-standards (P2, conf 60)

### M18 — Spawned game server not terminated on renderer reload (orphan process + EADDRINUSE)
- **File:** `electron-preload.js:22` (`_serverProc` lives in preload module state; only `process.on('exit')` at `86-90` kills it) + `electron-main.js:22` (`win.reload()`)
- **What:** Cmd+R re-runs preload with `_serverProc=null` while the old `node server.js` keeps the port; next start hits EADDRINUSE and leaks processes.
- **Fix:** Own the child in the main process via ipcMain, or stop it on reload/before-quit.
- **Reviewer:** security (P2, conf 85)

---

## LOW

### L1 — Create-New-Hero persists a bare skeleton to disk before any edit
- **File:** `devHeroEditor.js:5259` — abandoning a new hero leaves a committed half-hero on disk. **Fix:** defer the first write until the user saves. (adversarial adv-08, P3)

### L2 — Split-screen acts on postMessage from any origin; outbound targetOrigin '*'
- **File:** `devSplitScreen.js:373-390` — `onIframeMessage` acts on `svEscape`/`svHeroSelectOpen` with no `evt.origin`/`evt.source` check; a stray message can force-stop the session. **Fix:** validate origin/source; scope targetOrigin. (correctness-shell shell-3 **+** adversarial adv-09 — corroborated, P3)

### L3 — Editor mutates window.HEROES in place via a shared ability reference
- **File:** `devHeroEditor.js:1936-1937`, `2001-2008` — `_stashedAbilities`/`_stashedPassives` alias live `window.HEROES`; the icon `<select>` mutates it in place, so ability-icon edits persist without Save and survive a discard. **Fix:** deep-copy on stash. (correctness-roundtrip roundtrip-5, P3)

### L4 — No schema/type validation before writeJSON commits a hero to disk
- **File:** `electron-preload.js:118-128` — no backstop against a malformed/NaN hero overwriting good committed data. **Fix:** validate against a hero schema before write. (correctness-roundtrip roundtrip-6, P3)

### L5 — Dead/vestigial hero-JSON fields round-tripped but never read
- **File:** `weapon.crosshair.baseSpreadPx`/`sprintSpreadPx` (unread by `crosshair.js:40-61,109-118`), `weapon.abilities` (always `[]`, unread past storage, `weapon.js:100`), `bodyParts[].linkedTo` (editor-only, unread by `player.js:157-206`), `weapon.scope.overlay` (hardcoded `null`, unread). **Fix:** remove or wire up. (api-contract, P3)

### L6 — devApp.js omits window.triggerFPMeleeSwing (defined in game.js:102)
- **File:** `devApp.js:34-88` — melee gun-butt swing is silently dead when a mode runs in the dev shell (callers in `modeFFA.js` are `typeof`-guarded, so no crash). **Fix:** provide the shim or document the dev-shell gap. (correctness-shell shell-1, P3)

### L7 — dev.html omits ffaScoreboard.js and mapThumbnail.js that index.html loads
- **File:** `dev.html:662-664` vs `index.html:291,305` — Tab-scoreboard and map thumbnails silently unavailable in the dev shell (all consumers `typeof`-guarded). **Fix:** add the scripts or document the gap. (correctness-shell shell-2, P3)

### L8 — Launch Game button double-dispatch
- **File:** `devApp.js:1235-1242` — the button is a `.dev-nav-btn`, so both `launchGame()` and `wireSidebarNav`'s `switchPanel('launchGame')` fire on one click; `stopPropagation` doesn't stop the sibling listener. No visible break, fragile. **Fix:** de-register one path. (correctness-shell shell-4, P3)

### L9 — Split-screen switch key is Digit1 but docs and the file's own header say Tab
- **File:** `devSplitScreen.js:398` (`e.code === 'Digit1'`) vs `docs/dev-workbench.md` and the file header comment. Docs drift. **Fix:** reconcile code and docs. (project-standards, P3/LOW, conf 90)

### L10 — devAudioManager "Remove" writes null instead of deleting the key
- **File:** `devAudioManager.js:244` — leaves cosmetic JSON cruft; inert (`audio.js:561` treats null as falsy). **Fix:** `delete` the key. (correctness-shell residual, P3)

---

## Notes / Residual Risks
- **Snap-to-center engine fix crosses into interactionEngine.js (worker-7's domain)** — the pure dev-side fix (M1) can be done in `onBodyPartMove`/`Resize` alone; coordinate with worker-7 if the engine `getSnapCenter` hook is wired instead.
- Round-trip is lossless *today* only because ability/passive/weaponModifier editing is "coming soon" and those blocks are re-emitted wholesale — **re-audit for param loss once real ability editing (H5) lands.**
- `electron-main.js` does not pin `contextIsolation:true`/`nodeIntegration:false` — safe by current Electron defaults but unpinned; a future flip would give CDN-origin script full Node. (security residual)
- The split-screen iframe (localhost:3000) does **not** receive `devAPI` — preload is main-frame only, which caps the C1 blast radius to what the main-world page can reach.
- Server spawn itself is injection-safe: fixed literals `/opt/homebrew/bin/node` + `['server.js']`, no shell, no renderer input.
- Testing gaps across reviewers: no hero round-trip fidelity test (read→setForm→getConfig→deep-equal), no dev.html↔game.js global-parity test, no path-traversal rejection test for the binary-file devAPI methods, no negative/NaN hero write test.

---

## Architecture Assessment

**Verdict: structurally SOUND at the seams, but the hero editor's save layer is rotten and should be rebuilt around a single canonical hero model. Patch the shell (devApp.js / split-screen / console / Electron); rewrite the editor's form↔JSON serialization. Net: a focused rewrite of one layer, not a ground-up teardown.**

### What is sound (patch it)
- **The Electron/dev-shell split is a genuinely good design.** `devApp.js` cleanly replaces `game.js` while providing the same globals, and `electron-fetch-shim.js` monkey-patching `/api/*` → filesystem means the game code runs **unchanged** in web and Electron. That is the right seam and it holds. The bugs here (C1 path traversal, M18 orphan server, H3/H4 unchecked write results) are **localized defects on a sound boundary** — fix the five unsanitized methods and check write results and this layer is solid.
- **devSplitScreen.js, devConsole.js, devAudioManager.js** are self-contained and mostly correct; their findings are all P3 polish (origin checks, a null-vs-delete, docs drift). No structural rot.
- **The four-view state machine** (Gallery→Hub→Editor→Ability) is coherent; its bugs are missing resets (undo stacks, selection index), not a broken model.

### What is rotten (rewrite it)
The rot is concentrated in **one place: `getHeroConfigFromForm()` and its load counterpart in `devHeroEditor.js` (~1607-1766)** — the form↔JSON serialization layer. Evidence of "refactors on refactors, buggy code stacked on buggy code":
1. **The save path rebuilds the hero from scratch off DOM fields instead of round-tripping the loaded object.** This is the single root design flaw behind H6, M9, M10, M11 and L5 simultaneously — every field the form doesn't have an input for is *structurally guaranteed* to be lost on save. It's lossless today only by luck (the 6 committed heroes happen not to use the dropped fields, and abilities/passives are stashed-and-re-emitted wholesale because their editing is "coming soon").
2. **Fossil layers from prior iterations:** `_usesBaseline` is hardcoded `true` (M9) even though the game keeps a whole absolute-stat branch for `false` — a supported code path the editor can no longer produce. `splashRadius`/`scope.overlay`/`weapon.abilities` are force-written to constants (M10, L5). Weapon modifiers got a proper registry + add/remove UI; abilities/passives never did (H5) and are edited through a different, schema-less mechanism (M12). These are two or three different eras of "how we edit a hero" layered in one file without the old ones removed.
3. **Duplication that will drift:** the editor re-implements weapon-model registration (M13), first-person weapon setup (M15), and the hitbox/body-part build that also lives in `player.js` — so what the editor previews is not guaranteed to be what the game builds.

### Rough rewrite cost
- **The right fix is a canonical `Hero` model** (one schema, shared by editor and game) with the editor operating on a **deep copy of the loaded object** — mutate known fields, preserve unknown ones, validate before write. That deletes H6/M9/M10/M11/L4/L5 as a *class* rather than one-by-one, and makes H5/M12 (real ability editing) additive instead of a fourth bolt-on.
- Scope: rewrite `getHeroConfigFromForm()` + the load path + add a shared schema/validator (~a few hundred lines in `devHeroEditor.js`, plus exporting 2-3 helpers from `heroes.js`/`weaponModels.js` so the editor stops duplicating them). The 3D viewport, undo/redo, and view routing can stay — they're sound.
- `devHeroEditor.js` at 5292 lines is large but not the problem per se; the problem is that ~150 of those lines encode a lossy, fossil-laden serializer. **Do not rewrite the whole file** — rewrite that layer.

### Bottom line for the operator
The dev workbench is **not** a "massive mess" the way the physics/networking domains may be — the architecture is basically right. But the hero editor has the classic "buggy code stacked on buggy code" signature in exactly one layer (form→JSON save), and that layer is worth rebuilding around a canonical model before more heroes are authored through it, because every save currently risks silently dropping data the game reads. Everything else is patch-in-place.
