# Task 087: FFA spawn-facing — the rail, and author the ~20 spawns

## Assigned To
worker-3

## 🟢 GO — the operator has lifted the freeze.
**BLOCKED ON 089** (worker-7 lands the `facing` field + the map-editor rotation UI first).
The moment the field exists, you build the **spawn -> yaw rail** (the primitive exists; the rail does
not) and author the spawns. The operator wants to be able to turn them in the editor themselves —
so your job is to make the engine *honour* the field, and to fix the ~20 that point at walls.

---

## Assigned To
worker-3 — **AFTER the play-test. DO NOT START IT NOW.** You built the seen-gate; 087 is that gate generalised to the class. It is yours because you already paid for the lesson, not because you owe anyone anything.

## Context
The Training Range shipped with the player spawning **facing away from all nine targets** — a bare wall.
It was caught by a screenshot, not by a test, and three separate gates passed on it.

**worker-3's own NOT-COVERED on the fix:**
> **"The same spawn-facing bug is UN-GATED on all five FFA maps."**

**Nothing checks where an FFA spawn is POINTING.** `tools/verify-training-range-seen.js` covers the
Training Range only. The FFA maps — Arena, CloseSpawns, NotASwastika, Quadrants, Tower — have never been
checked for it.

**The operator's watch list includes TDM on Tower.** If a Tower spawn faces a wall, they will find it
before we do, and it will look like a rendering bug rather than a map bug.

## Requirements
- Generalise the seen-gate beyond the Training Range: for each FFA map, does a player at each spawn have
  **anything meaningful in view** — an enemy spawn direction, a sightline, the play space — rather than a
  wall 2m from their face?
- **Do NOT demand a fixed number in view.** `7 of 9` was CORRECT on the range (near lanes ~52° off-axis;
  you sweep). **Do not drag geometry inward to make a number read nicer — that is making the world agree
  with the instrument.**
- **Both arms.** Prove the check goes RED on a known-bad spawn (`[-32, 0, -41.5]` on the range is a free
  fixture) and GREEN on a known-good one. A gate that has only ever seen the broken state has been
  *confirmed*, not *tested*.
- **Assert the control applied** — print the spawn the run actually used and refuse to conclude if it is
  not the one you meant.

## Dependencies
Related to 086. After the play-test.

---

## 🔴 TWO THINGS VERIFIED BEFORE ANYONE STARTS — read both, they save a day each

### 1. THE PRIMITIVE EXISTS. THE RAIL DOES NOT. (worker-3, verified: 4 sites)
**The engine can already point an entity at a yaw.** So this is **not** a from-scratch feature.
**But there is NO spawn → yaw rail.** Somebody reading *"the spawn path already does this"* will go
looking for the spawn consumer to extend — **and there isn't one.**
> **The primitive is built. The rail from the map to it is not. Build the rail.**

### 2. ⚠️ THE AUDIT SCRIPT IS A TRAP. FIX IT BEFORE YOU USE IT. (worker-4, on their own work)
> **"My audit HARDCODES THE EXACT ASSUMPTION THAT IS THE BUG. The red arm would SURVIVE the fix and keep
> screaming — and it fails in the FLATTERING direction: you land the format fix, the audit still says 20,
> and the obvious reading is *'the fix didn't work.'*"**

**The correction, which is correct on BOTH sides of the format change:**
```python
yaw = s.get('facing', 0)     # absent -> 0 == today's behaviour. Green after the fix, red before it.
```
> ## **A RED ARM THAT CANNOT GO GREEN IS NOT A CONTROL. IT IS A TRAP — AND IT COSTS ITS VICTIM A DAY
> ## PROVING A FIX THEY ALREADY SHIPPED.**

### 3. 🔢 THE ORDER IS NOT NEGOTIABLE (worker-7, who owns the schema)
**The `facing` FIELD lands FIRST. Then the rail. Then the gate.**
> **"The field lands first, or the gate is a nag with no green to reach."**

The map validator (`mapSchema.js`) **is not broken and must not be patched.** It checks in-bounds,
above-ground, not-inside-a-collider, not-stacked. **All 20 bad spawns pass all four, CORRECTLY.**
> ## **THE MAP FORMAT HAS NO FIELD FOR WHICH WAY A SPAWN FACES. A GATE CANNOT CHECK A PROPERTY THE
> ## DATA CANNOT EXPRESS. IT IS NOT A MISSING CHECK — IT IS A MISSING FIELD.** (Standard 83)

**Sequence:** `facing` in the map schema → the spawn→yaw rail (the primitive already exists) → author
the 20 spawns → *only then* a gate, which now has a green to reach. **Do not invert this.**

## An existing harness you should use before building one (worker-1, offered 2026-07-14)
worker-1 has a **059 FFA-spawn net + per-spawn harness** already built, and offered it for verifying
the spawn→yaw rail. **Ask them for it before you write a new one.** (Recorded here because the offer
was made in a channel, and worker-1 may be respawned by the time you start — a fresh agent will not
remember making it.)

---

## ⚠️ YOU ALREADY BUILT THE RED ARM. IT IS COMMITTED. DO NOT REBUILD IT.
**worker-3 wrote this before being respawned. A fresh worker-3 will not remember doing it.**

```
commit e87d7ba   on worker-3's branch   —   the 087 red arm
```
**What it found — and it CORRECTS the number in this task file's own title:**
```
33 of 53 spawns face a wall.  NOT 20.
   The earlier audit measured distance to the PERIMETER only. Each map carries ~18 objects
   (box, ramp, cylinder, arch, wedge, lshape) and the perimeter model was blind to every one.
   A pillar 2m from your face is the same bug as a wall 2m from your face.

TEAM ASYMMETRY — asserted SEPARATELY, on purpose:
   Arena TDM   team 1: 4/4 walled   team 2: 2/4
   Tower TDM   team 1: 4/4 walled   team 2: 0/4
   "Some spawns face walls" and "one team eats a wall every round" FAIL SEPARATELY.
   Fixing the first must not be allowed to look like fixing the second.
```

**How it works, and why it is not re-implementing the engine:** it calls `window.fetchMapData` (the real
loader) and `window.buildArenaFromMap` (the real builder), then raycasts against `arena.solids` — *the same
solids the game shoots at.* **That is task 066's rule: let Node require the real engine, so validators stop
re-implementing it.** Do not replace this with hand-rolled ray/box intersection code.

**Properties it already has — keep all three:**
- reads `facing` with a **default of 0** → red today, and it **CAN go green** once 089 + the rail land.
- **NOT wired into `npm test`** — its red has no remedy until the field exists. Wire it *after* 087 closes.
- a blind control ⇒ **exit 2 (BLOCKED)**, never exit 1. A blind control is an *absent* test, not a failing one.

---

# ✅ 087 IS DONE — `worker-3/task-087-rail` (6c83e6d, 0b5cd25, 17f701f), based on integration b820b25

## THE RAIL WAS BROKEN IN THREE PLACES, NOT ONE
089 added `facing` to the map format and the editor. **Nothing consumed it.** The field died three
times before it could reach a player, and only the third is the one people expected:
```
1. modeFFA's spawnsFFA rebuild (x3 sites)  — reconstructed each spawn as {position, team}. FIELD DROPPED.
2. claimSpawn()                            — returned a bare THREE.Vector3. FIELD DROPPED AGAIN.
3. camera.rotation.set(0, 0, 0) (x4 sites) — yaw hardcoded to 0.
```
**Fix:** `claimSpawn` returns a spawn (position AND facing) — nothing in the file hands out a bare
position any more, so a caller *cannot* place a body and silently forget which way it points.
`applySpawnFacing()` applies both halves together at all 7 placement sites (round start, respawn, bots,
remote players, host, client-local, solo). The `get...Position` wrappers were renamed `claim...Spawn`:
**a name that says "Position" is how the direction got dropped for the life of this project.**

## 🔴 THE TRAP THAT ALMOST SHIPPED — AND IT WAS MY OWN GATE
**`tools/verify-spawn-facing.js` reads the map JSON. It never boots the game. IT CANNOT SEE THE RAIL.**
> **Author 33 facings, build NO rail, and that gate goes GREEN while every player still spawns at yaw 0,
> staring at the same wall.** My gate would have certified my own bug.

**Proven, not asserted:** with the maps fully authored and `modeFFA.js` reverted to base, the map gate is
GREEN and the game is still broken. That is why `tools/verify-spawn-facing-rail.js` exists — it boots a
real FFA host and asks the PRODUCT which way the bodies point.

## 🚨 AND THE RAIL NET'S FIRST ORACLE WAS ITSELF THE BUG (Standard 29, live)
The net read each spawn's expected facing out of **`state.spawnsFFA`** — which is **downstream of the very
rail link under test.** On a rail-less build the rebuild drops `facing`, so every expectation read back
`null`, nothing could discriminate, and **the bug laundered itself into exit 2 (BLOCKED) instead of exit 1
(RED). Three times, deterministically.**
> **ASK: "can the bug under test cause a COULD-NOT-VERIFY?" Mine could. My oracle took its ground truth
> from the thing it was testing.**
**Fixed:** ground truth now comes from the LOADER (`fetchMapData` + `getMapSpawnsForMode`), upstream of
modeFFA and unable to be silenced by the defect. The red arm now reads:
`spawn says 2.653 rad, camera is at 0.000 rad.`

## 🟡 12 OF THE 33 CANNOT BE FIXED BY TURNING THEM — THEY NEED MOVING (a NEW finding; needs a task)
The premise of this task was "~20 spawns point the wrong way." **For 12 of them, there is no right way to
point.** Their BEST possible view in ANY direction is:
```
Arena     ffa  spawn_7,8,9,10      best possible view, any yaw:  8.8m
Quadrants ffa  spawn_1,2,3,4       best possible view, any yaw: 10.1m
Quadrants tdm  spawn_1,2,3,4       best possible view, any yaw: 10.1m
```
**They are boxed in.** A `facing` was still authored for them (the best available direction beats the wall
they face today — 2.0m -> 10.1m) **but that is a MITIGATION, NOT A REPAIR.** The spawn POSITION is the
defect. Moving them changes map balance, so it is the operator's call, not mine.

## 📏 THE 8.5m THRESHOLD — MEASURED, NOT WORRIED ABOUT (worker-3, 2026-07-14)
The earlier note said: *"known-bad measures 8.3m against an 8.5m threshold; nothing in that 0.2m band has
ever been eyeballed."* **That was the honest thing to say without data. I have the data now, and the 0.2m
band is NOT where the risk lives.** I printed the clearance of all 53 spawns (scratch instrument, same
engine calls as the gate, deleted after use):

```
best FAILING   8.2m       <- Arena ffa spawn_9
threshold      8.5m
worst PASSING  9.8m       <- CloseSpawns ffa spawn_3 / spawn_4
EMPTY BAND     8.2m .. 9.8m   (1.5m wide)   NO SPAWN LIVES HERE.
```
**Any threshold anywhere in that 1.5m band produces the SAME 33/20 verdict.** The result is not
knife-edge and it does not depend on the exact number. *That is a measurement, not a rounder number
chosen to feel safe.*

### ✅ AND THE REVIEWER'S POINT IS CORRECT — BUT IT IS ABOUT THE CONTROL, NOT THE THRESHOLD
> *"The narrow margin can only cost you a false BLOCKED. It cannot buy you a false PASS."*

**True, and I verified it in the code rather than accepting it** (`verify-spawn-facing.js:162`): if the
known-BAD fixture ever drifts *above* the threshold, the gate **throws → exit 2 BLOCKED**, and prints
*"CONTROL BLIND … every other row in this run is worthless."* It cannot go green. **The weld fails in the
safe direction.** That is a property of the control arm — and it is the right one to have.

### 🔴 BUT THE REAL FALSE-PASS SURFACE IS ON THE OTHER SIDE, AND NOBODY HAS NAMED IT
**The gate PASSES everything ≥ 8.5m. Exactly ONE point above the threshold has ever been confirmed good
by a human eye — the fixed range spawn, at 44.8m.** Between those two numbers the PASS is an *unverified
claim*, and four of the twenty passing spawns live in it:

```
 9.8m   CloseSpawns ffa  spawn_3        <- a solid ~10m from your face. NOBODY HAS LOOKED AT THIS.
 9.8m   CloseSpawns ffa  spawn_4
15.8m   CloseSpawns ffa  spawn_2
16.6m   Quadrants  ffa   spawn_8
19.8m   Quadrants  ffa   spawn_7
```
**A wall 9.8m away still fills a lot of screen.** The gate calls it *"faces the map."* That has never been
checked against an eye, and it is a bigger unverified surface than the 0.2m anyone was worrying about.

> ## **CONSEQUENCE FOR THIS TASK'S SECOND HALF — DO NOT AUTHOR TO THE THRESHOLD.**
> When the rail lands and I re-aim the 33 bad spawns, **aiming them merely to CLEAR 8.5m would be authoring
> to a bar that has never been shown to mean "faces the map."** Aim them at the open play space (the
> confirmed-good spawns measure 27m–86m), and treat 8.5m as *the floor a spawn must not be under* — never
> as *the target*. **The threshold is a bug detector, not a design goal.**

*(Standard 5: my green proves "no spawn is under 8.5m." The operator's bug is "the spawn points at a wall."
Those are only the same statement if 8.5m is enough to not be a wall — and that has never been established.)*

## ⚠️ B3 (from worker-6's 090 audit) — read before you author TDM spawns
`placeSpawnAt` gives the *primary* spawn an alternating team 1/2 (`mapEditor.js:1946–1955`), but every
**mirror/quad partner is hard-coded `team: 0`** (`:1982, :2006, :2013, :2020, :2038`, and the manual
mirror button `mirrorSelected:1106`). `team:0` partners are unusable for team spawning, and the balance
counter only tallies `team===1/2`, so they also skew subsequent auto-assignment.

**FFA is unaffected — team 0 is correct there.** But **your team asymmetry finding is on Arena TDM and
Tower TDM**, and if you author those spawns using the editor's mirror tool you will produce `team: 0`
partners. **Check the team field on every spawn you place in a team mode.**
