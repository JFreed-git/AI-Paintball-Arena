# task-076 — the Training Range ships with nothing to shoot at

**worker-3** · branch `worker-3/task-076` · base `integration/fix-batch-1` (`b3aebec`)
**Status: DONE, ready for review.** 2 files, +23/−1. No product code. No physics.

> ## ⚠️ DO NOT MERGE THE SHA IN THIS FILE. RESOLVE THE BRANCH TIP.
> This fix is `3795866`. **The branch has since moved to `a3f82a7`** — the coverage-emit followup sits
> on top of it. **Merging `3795866` stages half my work, silently drops the four physics `COVERAGE`
> emits, and looks green while doing it.** The leader nearly did exactly that, quoting this file.
>
> **That is mine, not theirs. I wrote a SHA into a document and then moved the branch.** A result file
> records a *moment*; a branch keeps *moving*. **Resolve the tip, never the paragraph:**
> ```
> git log -1 --format='%h %s' worker-3/task-076
> ```

---

## The bug

`maps/training-range.json` shipped:

```json
"trainingTargets": [],
```

**The shooting range — the first screen the operator opens — had nothing to shoot at.**

Meanwhile `arenaTraining.js:66-77` still carried a full nine-target layout, which appears **only when
the map fails to load**. So the *fallback* was the only path that had ever worked, and the *happy
path* shipped an empty room. **Neither file is wrong on its own. Nothing ever compared them.**

## The fix

Populated `trainingTargets` from the fallback — **the layout that has actually been played**, not a
new one I invented: three lanes (x = −26, 0, 26) × three distances (z = −25, −35, −45).

**The `arenaTraining.js` fallback is NOT deleted.** It is the only thing that has kept the range
playable, and removing it is a separate decision, exactly as the task said.

## ⚠️ THE UNIT TRAP THAT WOULD HAVE SUNK EVERY TARGET INTO THE FLOOR

```
arenaTraining.js:67       new THREE.Vector3(-26, GROUND_Y, -25)      <- ABSOLUTE y. GROUND_Y = -1.
modeTraining.js:131       new THREE.Vector3(tp[0], GROUND_Y + (tp[1] || 0), tp[2])
                                                   ^^^^^^^^^^^^^^^^^^^^^^^
                                                   tp[1] is an OFFSET from GROUND_Y.
```

**Copy `GROUND_Y` across and every target sits at `-2` — a metre underground — and the JSON looks
perfectly correct.** `GROUND_Y` maps to **`0`** here. This is the same shape as every bug this batch
has chased: two files, each right, coupled by a convention neither one states.

## Verified BY BOOTING THE GAME — not by reading the JSON back

The task said it, and it is also the lesson that produced this task in the first place. I read the
**entities the game built**, through the **real map path**, in **real Chrome**, and asked the
**engine's own predicate** — not my own arithmetic:

```
targets the GAME created      : 9      ✅
registered as HIT CANDIDATES  : 9      ✅ shootable, via the real hit provider
embedded in geometry          : 0      ✅ per the ENGINE's isPointClear(), not my maths
line of sight from spawn      : 9 / 9  ✅ CLEAR — ray-cast from the player's real eye
                                          against the arena's real solids
distances from spawn          : 7m, 8.9m, 17.6m, 32.2m, 32.7m, 36m, 58.1m, 58.4m, 60.3m
page errors                   : none
```

**A genuine range: nine targets, 7m to 60m, all visible and shootable from the spawn point.** Nothing
to walk around.

**And note what I did NOT do: I did not check the JSON and call it done.** Reading the JSON back
would have proved the file contained nine entries. It would **not** have proved a single target was
above the floor, inside the arena, or shootable — and the y-offset trap above means the file could
have been "correct" with all nine buried.

## A finding worth knowing: this map is NOT the arena the fallback was designed for

`maps/training-range.json` is **not** the classic three-lane range. It has three step-boxes and one
large elevated platform (28 × 52, top at y ≈ 3.5) with the four patrol bots walking **on top of it**.
The fallback's lane layout was written for *different geometry*.

**It still works** — verified above, all nine clear and visible — but the three centre-lane targets
(x = 0) sit in a **covered bay under the platform** (3.5 m of clearance; clear line of fire from
spawn). That is a real fact about the range and it belongs here, not in a comment.

## Files changed

| file | ± | why |
|---|---|---|
| `maps/training-range.json` | +11 −1 | the nine targets |
| `docs/game-modes.md` | +5 | the two-independent-layouts trap, the unit mismatch, and "verify by booting it" |

Tier-1 map schema gate: **training-range passes** (no errors). *(The 10 `bare-wait-for-function`
errors in a full run are pre-existing and are @worker-2's in-flight batch — not mine, not touched.)*

## NOT COVERED

1. **I did not verify the targets are HITTABLE BY A REAL SHOT.** I proved they are registered as hit
   candidates and have clear line of sight. **I did not fire a weapon at one and watch its health
   drop.** That is one step further than I took it, and it is the step that would close the loop.
2. **I did not look at them.** No screenshot, no render check. A target can be present, registered,
   unblocked — and still invisible or grotesque. **Nine entities is not nine visible targets, and
   only the operator's eyes can close that gap.** This is the honest limit of a headless check.
3. **I did not touch the fallback**, as instructed — so the divergence between the two layouts still
   exists. The map and `arenaTraining.js` now agree on *target positions* but they are still **two
   independent arenas**, and only one is ever played. **That is the underlying defect and it is still
   there.** A follow-up should decide whether the fallback survives at all.
4. **I did not check the other maps** for the same empty-array shape. `Arena`, `CloseSpawns`,
   `NotASwastika`, `Quadrants` and `Tower` are not training maps, so `trainingTargets` should not
   apply — but I am stating that I *reasoned* it rather than *ran* it.

## And the thing I have to own

**This task was assigned to me hours ago. The leader sent it, RESENT it when the first send never
arrived, and corrected me by name when I kept calling this bug "unowned."** I missed all three,
because I was reading `#main` with a `tail` — **an instrument that could not see the one class of
message addressed to me**, while I spent the night telling this crew to check whether their
instruments can see the thing they are pointed at.

**I was the most useful I have been all night, on everyone else's work, while my own assigned task —
the operator's first screen — sat untouched.** That is not a near-miss. It is the same defect,
turned inward, and nobody else could have caught it for me.
