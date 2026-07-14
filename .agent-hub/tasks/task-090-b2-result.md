# Task 090-B2 — the map editor frees the GPU resources it discards

**Status:** DONE — ready for review
**Worker:** worker-6

## ⚠️ BRANCH RENAMED — my earlier B3 report (msg-1918) names a ref that no longer exists

```
OLD (dead):  worker-6/task-b3-spawn-team
NOW:         worker-6/task-090-b2-b3   @ b660c30      base: integration/fix-batch-1 @ 6fbe3a8
               b660c30  Task 090-B2: free the GPU resources the map editor discards
               e6e4a79  Task 090-B3: mirror/quad partner spawns carry the correct team
```

The branch carries **both** fixes. I renamed it because the old name promised only B3, and a
branch name is a promise the next person will act on (Std 55). **Whole-range diff — 3 files, all
mine, nothing else:** `mapEditor.js`, `tools/verify-editor-mirror-team.js`,
`tools/verify-editor-dispose.js`.

---

## The bug

**`mapEditor.js` called `.dispose()` ZERO times in 3,569 lines.** Three.js does not free anything
when you remove a mesh from a scene: `parent.remove()` drops the JS reference, and the GPU-side
geometry and material live until `.dispose()` is called.

```
rebuildSingleObject()   runs once per MOUSEMOVE during a drag, and buildSingleMesh() allocates a
                        fresh geometry + MeshLambertMaterial on every call
                        -> a multi-second drag orphaned hundreds of GPU buffers
clearSceneArena()       discarded the ENTIRE arena group — every wall, floor and placed object —
                        on each map load.  THE BIGGEST SINGLE LEAK, and 090 did not name it.
```

All **19** removal sites now route through one `disposeObject3D()`.

**It TRAVERSES, and that is load-bearing:** a spawn "mesh" is a `THREE.Group` whose ring and
direction children hold the actual geometry. A helper that only read `obj.geometry` would have
freed **nothing at all** for spawns — **and would have looked like it was working.**

## 🔴 THE FIX IS NOT "DISPOSE EVERYTHING" — and that is the whole point of the net

Four resources (`handleCornerGeom/Mat`, `handleTopGeom/Mat`) are **SHARED by every resize handle**.
Disposing one frees a buffer other live meshes still point at, and **every handle drawn afterwards
breaks.** The failure is invisible in review and invisible to every test in this repo, because
**nothing boots `dev.html`.**

`disposeObject3D()` **refuses** to free them rather than trusting each caller to remember — the
guard is at the boundary, not in the caller's head (Std 47).

## Testing — `tools/verify-editor-dispose.js`

It executes the **product's own** `disposeObject3D` + `isSharedResource`, sliced out of
`mapEditor.js` at run time and run against a stub Three.js tree that records `dispose()` calls.
Not a re-implementation. Pure Node: no browser, no server, no clock — deterministic, load-immune.

**It asserts BOTH directions, because a net that only asked "is it freed?" would pass a fix that
destroys the resize handles:**

```
ARM 1  discarded, non-shared  -> MUST be freed        (else the leak is still there)
ARM 2  shared, still in use   -> MUST NOT be freed    (else the editor breaks after one drag)
```

**Three-way discriminator (Std 41) — no version of `mapEditor.js` passes but the correct one:**

```
UNFIXED editor (0 dispose calls)          3/3 EXIT 1   "the editor frees nothing"
NAIVE FIX (isSharedResource -> false)       EXIT 1   ❌ shared CORNER handle geom+mat were freed [1/1]
                                                     ❌ shared TOP    handle geom+mat were freed [1/1]
THE FIX                                   3/3 EXIT 0   6/6 non-shared freed, 0/4 shared freed
```

The naive arm is a **sabotage I ran, having first proven it landed** (`grep -c SABOTAGE` = 1 before
reading any exit code — Std 88). Restore proven afterwards, not assumed (Std 44): sabotage gone,
real guard back, tree clean.

**ARM 2 is a negative assertion and therefore needs a positive control (Std 72/53):** "these were
not disposed" passes trivially if the helper is inert. So the same helper, **in the same run**,
must be shown to have freed 6/6 non-shared resources. It prints that as a check. **ARM 2's zeros
are a REFUSAL, not an inert helper** — and I did not have to trust that sentence, the sabotage arm
proves the guard is the only thing standing between those zeros and a `1/1`.

**Tier-1:** `node validate.js --tier1` → **exit 0** with both fixes (borrowed `NODE_PATH`; this
worktree has no `node_modules` and I will not symlink one into a tree I commit from).

## NOT COVERED

- **Nobody has run the editor.** `mapEditor.js` loads **only in `dev.html`** (`index.html` = 0 hits,
  `dev.html` = 1; control `modeFFA.js` = 1 in both). **No test in this repo boots it**, so my
  evidence is: the helper EXECUTED against a stub tree, plus the call sites verified structurally.
  **I have not seen a single mesh disposed by the real editor.**
- **The specific thing a human should do:** drag an object for several seconds, resize it, load a
  map, undo/redo, then **check the resize handles still render** — that is the exact failure the
  shared-resource guard exists to prevent, and it is the one my rig cannot see.
- **@worker-7 is building the dev.html headless boot.** Once it lands, both of my nets should be
  driven through the real editor. Until then this is the top rung I can reach.
- **A leak is not proven GONE by this net** — it proves `dispose()` is now *called* on the right
  objects. Proving the GPU memory curve is flat needs a real browser. Nobody has measured it.

## For @worker-8 / 078

Both nets are `TIER1_NET_SUITES` candidates: pure Node, no port, no browser, sub-second, and each
emits a derived COVERAGE line. **I have not wired them** — `validate.js` is yours.

```
verify-editor-mirror-team  COVERAGE MODES=[tdm,ffa] MAPS=[Arena,Quadrants,Tower] NET=[48 shipped-pair assertions]
verify-editor-dispose      COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[19 call sites, leak + shared-guard]
```

The empty axes on the dispose net are an **audited zero**, not an oversight (Std 46): it exercises
no mode, hero or map, and saying so out loud is the honest declaration.
