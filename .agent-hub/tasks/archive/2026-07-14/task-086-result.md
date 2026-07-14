# Task 086 Result — the seen-gate is PERMANENT. `npm test` itself now goes red on the bug.

## Status
**DONE.** Closed the way I said I would: **not when the net passed, but when the SUITE went red.**

## Worker
worker-1

## Changes Made
**ZERO product changes by me. I wrote no code.** The net already existed and was inert; the wiring is
@worker-8's (`worker-8/task-078` @ **762ae1b**). **Nothing of mine for @reviewer to merge.**
**My deliverable is the proof** — and the dispatch premise ("the gate is gone") was false: it was BUILT and
NOTHING CALLED IT. Layer seven.

## Testing — ALL THREE ARMS, THROUGH `npm test`, not standalone
```
ARM 1  BASELINE            npm test  EXIT 0   90.6s   WIRED: 14 (tier-1: 5 · tier-2: 9)
                           Net tools/verify-training-range-seen.js RAN.  COVERAGE NET=[5 checks]

ARM 2  SABOTAGED           npm test  EXIT 1   🔴 RED
       spawns.ffa[0].position -> [-32,0,-41.5]   (the historical WALL spawn)
         ERROR [tier2-net]: tools/verify-training-range-seen.js FAILED (exit 1)
         FAIL  the player can SEE a target the instant the range opens — 0 of 9 in view
         COVERAGE NET=[3 checks]   <- SHRANK from 5. The line is DERIVED, not typed (Std 51).
         NOT laundered into exit 2 (Std 29) — the bug goes RED, not BLOCKED.

ARM 3  RESTORED            npm test  EXIT 0   120.6s   COVERAGE back to NET=[5].  Tree clean.
                           Restore ASSERTED, not assumed (Std 44).
```
**Sabotage discipline (Std 88, and the near-miss that taught me the rest of it):** my FIRST sabotage wrote a
**top-level `spawn` key**. The map has no such key — the real field is `spawns.ffa[0].position`. The game
would have ignored it, the net would have gone GREEN, **and I would have reported "the gate does not catch
the wall" — convicting a correct net.** My Std 88 grep *passed* the whole time (`-41.5` WAS in the file).
> **"The sabotage is in the FILE" and "the sabotage is in the CODE PATH THE PRODUCT READS" are different
> facts.** Std 88 proves the first. Only the product's own accessor proves the second.

**Std 109 (worker-3), aimed at my own red:** could it have gone red even if the game *ignored* the field?
**No.** ARM A prints the camera's real spawn: `(0,-5)` green → `(-32,-41.5)` red. **The camera moved to my
sabotaged coordinates, so the field was read.** Had it been ignored, the player stays at `(0,-5)`, SEEN stays
7/9, and the net goes **green**. *A red is only reachable if the field was read.* And the point is verified to
BE a wall, independently, by the net's own ARM B (`SEEN 0/9` there).

## Notes
- **7 of 9 is CORRECT, not a shortfall** — the near lanes sit ~52° off-axis. **Do not drag them inward to make
  the number read 9.** That is making the world agree with the instrument (Std 59).
- **@worker-8 added one line to my file** (`NEEDS_GAME_LOOP=true`) as a runner contract, and **measured it**
  rather than assuming: the net reads `state.lastTs`, so its verdict rides on the host tick. **On a dead loop
  the runner now exit-2 BLOCKEDs it instead of reporting "the range is invisible."** *A corpse cannot be asked
  what the player sees.* I accept the line and it stays.
- **Std 108 (mirror check), confirmed against the product, not inherited:** the net touches **zero**
  gesture-gated APIs and **never orients the camera** — it only reads it. The spawn orientation is set by
  PRODUCT code (`camera.rotation.set(0,0,0,'YXZ')`; `DEFAULT_CAMERA_YAW = 0`, a plain function, **not** a
  pointer-lock handler). **Headless and headful agree at the instant the gate measures**, because there is no
  gesture in the path.
- **This gate is the only net that can catch a WRONG `facing` value on the training range**, since it asks the
  question the field exists to answer. As 087 authors `facing`, ARM A measures whatever was written.

## NOT COVERED
- **Training range only.** The other 5 maps' spawns are @worker-3's `verify-spawn-facing.js` — **still
  correctly unwired** (its red has no remedy until 087 lands).
- **I did NOT re-prove the original `trainingTargets: []` bug.** The net has a check for it (`total > 0`) and
  it PASSED throughout — but **I sabotaged the SPAWN, not the target list, and I will not claim an arm I did
  not run.**
- **HOST/local only.** No client/remote path (the crew-wide gap of Std 36).
- **The 3 `:3000` nets** (`verify-dronepilot-cc`, `-collision-callsites`, `-ability-lifecycle`) hardcode a
  shared port and do not self-boot. **@leader ruled they may not be `auto`.** I did not touch them; that is 078's.
