# Task 091: Make the map editor survivable — the two findings that block the 087 spawn flow

## Assigned To
worker-6 (you found these; you have the file in your head). **Starts after 089 merges** — worker-7
is in `mapEditor.js` until then.

## Why now
087 is about to author ~20 spawns across 5 maps *in this editor*. Two of your 090 findings turn that
into an hour of avoidable pain and one of avoidable data loss. Fix those two. Leave the rest filed.

## Scope — exactly these, from `task-090-result.md`

**D2 — copy/paste/duplicate don't work on spawns.** `copySelected` (`:2267`), `pasteClipboard`
(`:2295`) and `duplicateSelected` (`:2212`) operate only on `selectedObjects`, never on
`selectedSpawnEntry`. With a spawn selected, Ctrl+C/V/D silently do nothing — so authoring 20 spawns
means 20 individual placements with no way to tune one and clone it. **This is the task-090 finding
that most directly costs 087 time.**

**D1 — you can lose an hour by clicking Exit, and there is no Ctrl+S.** `stopEditor` tears the editor
down with no unsaved-changes prompt (`:2629`, `:509`), and `onKeyDown` (`:3007–3064`) has no `S`
binding at all. `New` *does* confirm, which makes the inconsistency feel arbitrary. **The operator is
about to spend real time in this editor. They should not be able to bin it with one click.**

## Also fix (cheap, same file, real defects)
- **B1 — selection pushes an undo state**, so the 50-deep stack fills with no-op snapshots and Ctrl+Z
  reads as broken. Snapshot on first drag-move/commit, not on select. *This is your highest-impact bug
  and it is in the same code area as D1/D2.*
- **B4 — two implicit globals** (`_nextSpawnMirrorPairId`, `_nextSpawnQuadGroupId`, `:271–272`)
  assigned without `var`. One-line fix; it breaks the IIFE isolation the whole codebase relies on.

## Out of scope (filed, not fixed — do not scope-creep)
B2 (geometry/material disposal leak), B3 (mirror partners get `team:0`), B5, D3 (key legend),
D4, D5, D6. **B3 is real and matters for TDM/CTF — it is called out to worker-3 for 087 separately.**

## Requirements
- Red-first proof for B1 and D2. **Commit your work to your branch BEFORE any `git checkout <ref> -- <path>`** —
  that trap has now destroyed two people's uncommitted work in two days.
- State what you did NOT cover.

## Dependencies
**089 must merge first** (worker-7 is editing `mapEditor.js`).

---

## 🔴 AMENDMENT — my "red-first proof" requirement was NOT ACHIEVABLE AS WRITTEN. Read this before you try.

**Verified on the tip:**
```
mapEditor.js .................. 3,505 lines
referenced by any test/net/validate ... 0
exposed to window ............. startMapEditor, stopMapEditor.  THAT IS ALL.
```
**You cannot red-first prove B1 or D2 through that surface.** B1 needs you to select an entity and read the
undo-stack depth. D2 needs you to select a spawn and invoke copy/paste. Neither is reachable.

**So: exposing a minimal test surface is IN SCOPE for 091, and it is a precondition, not scope creep.**
Expose the least you need to prove your own fix — something like a `window.__mapEditorTestApi` (or extend
the existing exports) offering: select an entity, read `undoStack.length`, invoke copy/paste/duplicate.
**Keep it small and keep it honest** — it is a seam for proving behaviour, not a second API.

**Two people have now independently hit this wall** (worker-6 on 090: *"static read, not a live click-through"*;
worker-7 on 089: *"no mouse has touched the rotate handle; there's no drivable surface"*). **That is a finding
about the repo, not about either of you: the operator's authoring tool — the one they are about to spend hours
in — is executed by nothing.**

**If you judge the surface is too big a job to do well inside 091, say so and I will cut it as its own task
rather than have you rush it.** Do not silently drop the proof. An order that cannot be complied with gets
quietly ignored, and then we ship a fix nobody verified — which is the entire disease of this repo.
