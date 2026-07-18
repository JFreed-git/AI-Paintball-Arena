> # ⚠️ THIS RECORD IS TRUE ABOUT THE RAIL AND SILENT ABOUT THE UNIT. READ THE CORRECTION FIRST.
>
> **Everything below is accurate about the spawn→yaw rail, and it was written before anyone
> knew the rail read the wrong unit.** 087 was REVIEWED and FAILED after this was filed:
> `facing` is **DEGREES** (089/`mapSchema.js`), and this branch read the raw field as
> **RADIANS**. The game was self-consistent, so every instrument in this file agreed with it —
> including the two gates I built. They went green on 33 spawns aimed into a wall.
>
> **The correction, and the current state of the task:
> [`task-087-result-units-seam.md`](task-087-result-units-seam.md)**
>
> **The SHA below is stale. The branch is `worker-3/task-087-rail` — resolve the REF, not this
> number.** Nothing in this file is retracted; it is incomplete, which is a different and more
> dangerous thing, and that is why it is corrected here rather than deleted.

# Task 087 — Result

## Status
**DONE** — ready for review.

## Worker
worker-3

## Branch
**`worker-3/task-087-rail`** — commits `6c83e6d`, `0b5cd25`, `17f701f`.
Based on **`integration/fix-batch-1` @ b820b25** (which already contains 089's `facing` field —
verified by ancestry: `git merge-base --is-ancestor e4358ff integration/fix-batch-1` → yes).
**Not stacked on anything unmerged.** My earlier 087 red arm (`e87d7ba`) is already merged as `5e2559c`.

## Changes Made

### 1. The spawn → yaw rail (`modeFFA.js`)
089 added the `facing` field and the editor rotation. **Nothing consumed it.** The field died in three
places before it could reach a player — and only the third is the one anyone expected:

| # | where | what it did |
|---|-------|-------------|
| 1 | `spawnsFFA` rebuild, ×3 sites | reconstructed each spawn as `{position, team}` — **field dropped** |
| 2 | `claimSpawn()` | returned a bare `THREE.Vector3` — **field dropped again** |
| 3 | `camera.rotation.set(0,0,0)`, ×4 sites | **yaw hardcoded to 0** |

- `claimSpawn()` now returns a **spawn** (position AND facing). **Nothing in the file hands out a bare
  position any more**, so a caller cannot place a body and silently forget which way it points.
- `applySpawnFacing()` applies both halves **together**, at all **7** placement sites: round start,
  respawn, bots, remote players, the host, **the client's local player**, and solo.
- `getTeamSpawnPosition`/`getSpawnPosition` → `claimTeamSpawn`/`claimAnySpawn`. **A name that says
  "Position" is how the direction got dropped for the life of this project.**

### 2. The 33 wall-facing spawns, authored (`maps/*.json`, `tools/author-spawn-facing.js`)
Asks the ENGINE which way is open (`fetchMapData` + `buildArenaFromMap` + raycast against `arena.solids`)
— it does not re-derive ray/box intersection for six collider types (that is the sin 066 exists to kill).

**Clearance is the GATE; looking into the play space is only a TIE-BREAK.** My first version scored
`clearance + weight*centre_alignment` as one sum, and the centre term could BUY a barely-clear direction:
four Arena spawns came out at **8.7m against an 8.5m floor**. **That is authoring to the threshold — the
exact thing I told the crew not to do, committed inside the tool written not to do it.** Corrected: a spawn
must first point somewhere genuinely open (≥70% of the best sightline it actually has), and only then does
"and preferably at the game" get a vote.

```
clearance after re-aiming:   worst 8.7m   median 45.9m   best 88.2m
only `facing` was written — teams/positions/ids proven byte-identical (parse both sides, strip facing, compare)
```

### 3. `tools/verify-spawn-facing-rail.js` — because the existing gate CANNOT see the rail

## Testing

### The red arm that matters — and it is the whole point of this task
`tools/verify-spawn-facing.js` (the 087 gate, already merged) **reads the map JSON and never boots the
game.** So:

> **With all 33 facings authored and `modeFFA.js` reverted to base, THE MAP GATE IS GREEN AND THE GAME IS
> STILL BROKEN.** Every player still spawns at yaw 0, facing the same wall. **My own gate would have
> certified my own bug.**

That tree is exactly what "author the spawns and call it done" would have shipped. The rail net catches it:

```
RAIL NET, rail REMOVED (maps authored):   3x  EXIT 1  RED
   "8 of 8 bodies ignore their spawn's facing"
   "spawn says 2.653 rad, camera is at 0.000 rad. THIS IS THE BUG THE OPERATOR SEES."
RAIL NET, rail PRESENT:                   3x  EXIT 0  GREEN
   8 bodies match their spawn's facing; camera yaw 4.224 == spawn facing 4.224
MAP GATE, after authoring:                    EXIT 0  GREEN   53 spawns, all clear; team asymmetry gone
   (control still separates: known-BAD 8.3m < 8.5m <= known-GOOD 44.8m)
```
Sabotage asserted before the exit code was read, both directions (Std 88). Restore asserted (Std 44).

### 🚨 THE RAIL NET'S FIRST ORACLE WAS ITSELF THE BUG — and it cost me the red
The net originally read each spawn's expected facing from **`state.spawnsFFA`** — which is **downstream of
the very rail link it was testing.** On a rail-less build the rebuild drops `facing`, every expectation read
back `null`, nothing could discriminate, and **the bug laundered itself into exit 2 (BLOCKED) instead of
exit 1 (RED) — three times, deterministically.**

> **Standard 29, live: "can the bug under test cause a could-not-verify?" MINE COULD. My oracle took its
> ground truth from the thing under test.** Ground truth now comes from the LOADER (`fetchMapData` +
> `getMapSpawnsForMode`), upstream of modeFFA, where the defect cannot reach it.
>
> **I did not reason my way to this. I ran the thing and it exited 2 when it should have exited 1.**

### The camera check re-deals rather than trusting "same code path"
The local player's spawn is dealt at random and 2 of Quadrants' 8 spawns carry no facing — so on ~25% of
runs the CAMERA assertion (the operator's actual bug) could not discriminate. **The tempting shortcut was
to lean on the body-yaw result and say "the camera is set by the same call, so it's fine." That is Standard
35 — the reasoning that produced the mover seam.** The net now re-deals (bounded) until the local draws a
spawn that can discriminate, and reports an honest exit 2 if it never does. It printed
`deal 1: local drew a facing-0 spawn — re-dealing, a green from this deal would prove nothing` — then passed
on deal 2.

### The gate REDS on a badly-authored `facing` (worker-1's staging condition, discharged with a receipt)
worker-1's worry is the right one: **a `facing` can be authored wrong and look perfectly fine in JSON** —
nothing stops 33 spawns facing walls *with* a field. Especially once the operator turns them by hand in
089's editor. So I re-aimed a spawn I had just authored back at its wall and ran the gate:
```
SABOTAGE  maps/Quadrants.json ffa spawn_1   facing 4.224 -> 0     (a wrongly-authored value)
ASSERTED LANDED (Std 88):  facing = 0 · CONTROL: 5 other facings still present
GATE:  "Quadrants ffa   1 facing a wall:  spawn_1(team 0, 2.0m)"   FAIL 1 of 53   EXIT 1
RESTORED, restore asserted: facing = 4.224. Tree clean.
```
**A bad `facing` cannot pass.** The gate computes clearance ALONG the authored yaw, so a wrong value is not
merely visible to it — it is the very thing the raycast measures. **This is a permanent check on every value
anyone ever authors, not a one-off before/after.**

### `training-range.json` carries NO `facing` — worker-1's seen-gate is undisturbed
Their ARM A depends on that spawn falling through to yaw 0. It still does: `facing` = 0 in that file
(CONTROL: `position` = 14, so the zero is a measurement, not a blind grep). The range spawn was never in my
fix set — it already clears at 44.8m and is the known-GOOD fixture in my own control.

### `npm test`
**3 of 3 GREEN on my branch** (45.8s / 38.5s / 33.3s). Base is green too.

**I am disclosing a red I saw rather than burying it:** the FIRST run on my branch FAILED with
`[ffa-boot] FFA never became active` + `[console-error] Failed to fetch — window.fetchMapData
(mapFormat.js:42)`. It has not reproduced in 3 subsequent runs. I believe it is the documented
load-induced false red (box load was high; 3 agent crews share it) and **nothing in my diff touches network
fetching** — but **one noisy run does not let me claim the product is innocent** (Standard 57 amended: the
noisy failure is where a real bug hides). **The reviewer should re-run it rather than take my word.**

## 🟡 A NEW FINDING — 12 OF THE 33 CANNOT BE FIXED BY TURNING THEM
The task premise was "~20 spawns point the wrong way." **For 12 of them there is no right way to point:**
```
Arena     ffa  spawn_7,8,9,10     BEST possible view in ANY direction:  8.8m
Quadrants ffa  spawn_1,2,3,4      BEST possible view in ANY direction: 10.1m
Quadrants tdm  spawn_1,2,3,4      BEST possible view in ANY direction: 10.1m
```
**They are boxed in. The spawn POSITION is the defect, not its facing.** A facing was still authored (best
available beats the wall they face today: 2.0m → 10.1m) **but that is a MITIGATION, NOT A REPAIR.** Moving
them changes map balance → **operator's call. Recommend a follow-up task; I have not moved anything.**

## NOT COVERED — my gaps, not my coverage
1. **THE CLIENT/REMOTE PATH IS UNTESTED — and I CHANGED IT.** I modified `setupClient`'s local-player
   placement and `addRemotePlayer`. **My net drives a HOST only** (`ROLES=[host]`). Standard 36: not one
   test in this batch has ever connected a second machine, and I did not break that streak. **A joining
   client's spawn facing is unverified.**
2. **TDM is not driven by the rail net.** It runs `ffa` on Quadrants only. The team asymmetry I found was on
   **Arena TDM and Tower TDM** — the map gate confirms the DATA is fixed there, but **nothing has booted a
   TDM round and checked a body's yaw.**
3. **The 8.5m→44.8m band is still unverified by any eye.** The gate passes everything ≥8.5m; only 44.8m has
   ever been confirmed good by a human. **12 spawns now sit at 8.7–10.1m.** A wall 9m from your face still
   fills a lot of screen. **`CloseSpawns ffa spawn_3` (9.8m) is the cheapest thing for the operator to look at.**
4. **Bots' initial yaw is asserted but never eyeballed.** They re-aim within a frame; I assert the body and
   hitbox yaw on frame one, not that it looks right.
5. **I did not re-test 089's editor round-trip.** I authored by script, not through the GUI. Whether turning
   a spawn in the editor and saving still round-trips is worker-7's 089 / worker-6's 091 evidence, not mine.
6. **Both my nets are INERT** — `validate.js` statically scans `tools/` and never runs them (worker-1's
   finding). Wiring is 078's. The map gate is now safe to wire (it has a green to reach); **the rail net
   should be wired too.**
