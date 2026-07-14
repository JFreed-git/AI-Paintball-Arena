# Task 090 Result — Map editor: bug hunt + design review

## Status
FINDINGS FILED — no code changed (per requirement "file findings; do NOT fix them").
Worker: worker-6. Branch: `worker-6/task-090`, based on integration tip `599006f`.
Reviewed file: `mapEditor.js` (3364 lines) + its event wiring in `dev.html`.

## SCOPE — how this was reviewed, and what that does NOT cover
This is a **static read** of `mapEditor.js` reasoning through the real authoring flows
(place / select / drag / resize / undo / delete / copy-paste / save / load / new / switch-map,
and the "~20 spawns across 5 maps" flow 087 is about to hit). I did **not** click a live
Electron GUI, so anything that only shows up in real interaction — drag feel, focus/timing
races, GL/renderer quirks, actual mouse-picking accuracy — is in NOT-COVERED at the bottom for
a human play-test. Every finding below cites `file:line` so it can be confirmed at the source.

Line numbers are on `599006f`. **worker-7's 089 (spawn rotation) is editing this same file in
parallel** — a couple of findings (D3 hidden shortcuts, spawn-has-no-rotation-field) touch the
area 089 changes; I flag those as coordinate-with-089 rather than fix-blindly.

---

# BUGS (functional defects)

### B1 — Selecting an object pushes an undo state, so Ctrl+Z "does nothing"
`onMouseDown` calls `pushUndo()` on a *plain selection click* for every entity kind
(`mapEditor.js:2781, 2789, 2803, 2815`), each props-panel field `change` calls it again
(`:2638` → `applyPropsToSelected` `:1714/1728/1746/1764/1775`), and even a **no-op** "already
mirrored" attempt pushes one (`:1084, :1123`). The undo stack is capped at 50 (`MAX_UNDO`,
`:108`). So a minute of clicking around evicts every *real* edit from the stack, and each Ctrl+Z
first has to walk back through a pile of no-op selection snapshots. This reads to a user as
"undo is broken." It is the highest-impact bug because it silently defeats the primary safety net.
**Fix direction (not applied):** snapshot on the *first drag move* / on commit, not on select.

### B2 — Three.js geometry+material leak on every rebuild; worst mid-drag
`clearEditorScene` (`:543`) and `rebuildSingleObject` (`:1804`) remove the old mesh from its
parent but never call `.geometry.dispose()` / `.material.dispose()`. `rebuildSingleObject` runs
**once per `mousemove`** during an object drag (`:2975`) and during resize (`:1393`), and
`buildSingleMesh` (`:1140`) allocates a fresh geometry + `MeshLambertMaterial` every call. A
multi-second drag therefore orphans dozens–hundreds of GPU buffers that are never freed; `undo`
/ `rebuildEditorScene` add more. This is exactly the "resource disposal leak" class — invisible
until a long editing session degrades. (The shared handle geoms/mats at `:83–86` are fine.)

### B3 — TDM/CTF mirror/quad spawns are created with `team: 0`
When placing spawns in a team mode, the primary spawn gets an alternating team 1/2
(`placeSpawnAt:1946–1955`), but every mirror/quad **partner** is hard-coded `team: 0`
(`:1982, :2006, :2013, :2020, :2038`, and the manual mirror button `mirrorSelected:1106`). For a
symmetric TDM/CTF map the mirror partner should get the *opposite* team; `team:0` partners are
unusable for team spawning, and because the balance counter only tallies `team===1/2`
(`:1950–1955`) they also skew subsequent auto-assignment. (FFA is unaffected — team 0 is correct
there — so 087, if FFA, won't hit this, but it's a real defect for the team modes the editor
advertises.)

### B4 — Two implicit globals leak out of the module (`_nextSpawnMirrorPairId`, `_nextSpawnQuadGroupId`)
Both are assigned without `var` (`:271–272`) and consumed at `:247/:251`; they are never declared
in the module's `var` block. In non-strict code that silently creates **window globals**, defeating
the IIFE isolation the whole codebase relies on (CLAUDE.md: "public APIs on `window.*`, everything
else scoped"). If `generateSpawnMirrorPairId()` is ever reached before `recalcNextSpawnMirrorIds()`
seeds them, it evaluates `undefined++` → `smp_NaN`. Low blast radius today (init order currently
seeds them first) but a real latent bug + isolation break. **Fix:** declare both with `var`.

### B5 — Deleting a map wipes the working edits with no undo
`onDeleteMap` (`:3188`) deletes the file, then resets `mapData` to a fresh new-map — but unlike
`onNew` (`:3222`) and `onLoadConfirm` (`:3169`) it does **not** call `pushUndo()` first. If you
delete the map you're currently editing, any unsaved edits are gone with no recovery. The file
deletion is confirmed; the silent wipe of in-editor state is not.

---

# DESIGN — "works, but a person would resent it" (ranked by real annoyance)

### D1 — You can lose an hour by clicking Exit; and there is no Ctrl+S  ⟵ worst
`Exit` → `stopEditor` (`:2629`, `:509`) tears the editor down with **no unsaved-changes prompt**,
and there is **no Ctrl+S binding at all** (`onKeyDown` `:3007–3064` handles Z/C/V/D/A but not S —
in a browser Ctrl+S would hit the page-save dialog). So the most-expected shortcut is absent and
the easiest way to destroy unsaved work has no guard — while `New` *does* confirm (`:3221`), which
makes it feel arbitrary. This is the single change that would most reduce authoring pain and risk.

### D2 — Copy / paste / duplicate don't work on spawns (the 087 flow)
`copySelected` (`:2267`), `pasteClipboard` (`:2295`) and `duplicateSelected` (`:2212`, guarded by
`if (!selectedObj) return`) all operate **only on `selectedObjects`** (geometry), never on
`selectedSpawnEntry`. With a spawn selected, Ctrl+C / Ctrl+V / Ctrl+D silently do nothing.
Authoring ~20 spawns therefore means ~20 individual placements — you cannot tune one spawn and
clone it. Mirror mode (place-1-get-2, or 4 in quad) is the *only* multiplier and it's positional,
not a real duplicate. This is precisely the "miserable to author 24 spawns across 5 maps" the task
called out. (Same gap for targets/bots, lower priority.)

### D3 — A whole keyboard vocabulary exists that nobody is told about
`R` rotate, `M` mirror, `G`/`E` snap toggles, `P` player-walk, Arrow↑/↓ nudge-Y, Ctrl+C/V/D/A,
right-drag = look, WASD = fly, wheel = zoom (`onKeyDown:3022–3064`, `onMouseDown:2758`,
`onWheel:2994`). None are surfaced in the UI except the few toolbar buttons; there is no help/`?`
overlay. A first-time author (or 087) discovers maybe a third of the editor. The `editorPlayerHint`
element only appears inside player mode. **Coordinate with 089** — spawn rotation adds another
shortcut to an already-undocumented set; a small key-legend would pay for both tasks at once.

### D4 — Undo granularity is per-keystroke, so "undo my last change" takes many presses
Independent of B1: each props field edits fires its own `pushUndo` (`:2637–2639` → applyProps),
so changing X, then Z, then Y, then color on one object is 4 undo steps. Users expect one edit =
one undo. Same code area as B1; worth fixing together (coalesce a drag/edit into a single entry).

### D5 — A map can be saved advertising a mode it has no spawns for
`onSettingsApply` writes `supportedModes` straight from the checkboxes (`:3290`); `onSave` then
runs `pruneEmptySpawnModes` (`:3124`) which deletes any empty spawn-mode array. Nothing reconciles
the two — so you can check "CTF", never place a CTF spawn, save, and ship a map that *claims* CTF
but has zero CTF spawns. That's the same "advertise a mode it can't spawn into" failure the code's
own comment warns about (`:346–356`), reached through the supportedModes door instead. At minimum
Save should warn when `supportedModes` names a mode with no spawns.

### D6 — Smaller friction worth a line each
- **Save silently overwrites** an existing map of the same name with no "overwrite?" confirm
  (`onSave:3138`) — easy to clobber another map by typing a name that already exists.
- **Paste lands at screen-center**, not at the cursor (`pasteClipboard:2299` uses a fake event at
  `innerWidth/2, innerHeight/2`) — surprising vs. every other editor.
- **Multi-select can only recolor**: with >1 selected, the props panel hides X/Y/Z/rot/size and
  `applyPropsToSelected` only writes `color` (`:1762–1772`, `showMultiPropsPanel:1589`) — no way to
  set a shared Y or rotate a group from the panel.
- **Load has no unsaved-changes prompt** (`onLoadConfirm:3164`) — less severe than D1 because it
  *does* `pushUndo` first, so it's recoverable, but it's inconsistent with New.

---

## NOT COVERED — hand to a human play-test
1. **Live interaction feel**: real drag smoothness, resize-handle pickability at grazing camera
   angles, mouse-picking accuracy against overlapping objects (`getHitObject:2471` read but not
   exercised).
2. **Rebuild-heavy paths I did not deep-read**: `rebuildEditorScene`/`rebuildSpawnMeshes`/
   `rebuildTargetMeshes`/`rebuildBotMeshes` (`:581–800`) and object mirror-sync helpers
   (`:905–1063`) — I read the spawn equivalents and the leak (B2) applies, but per-path correctness
   of the bot path-line and quad-rotation math wasn't traced end-to-end.
3. **Actual save/load round-trip fidelity** against a real server / `mapFormat.js` — I confirmed
   edits write into `mapData` refs (so Save *should* persist them) but did not run a save→reload→
   diff to prove no field is dropped.
4. **089's spawn-rotation** — not yet on this tip; the "spawn has no rotation field in the props
   panel" (`showSpawnPropsPanel:1629` hides the rot row) is expected pre-089, flagged for coordination.
5. Interaction between the editor and an active FFA session (`startMapEditor:417` stops FFA) — not
   exercised live.
