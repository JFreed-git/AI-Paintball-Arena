# Task 087: The spawn-facing bug is UN-GATED on all five FFA maps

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
