# ✅ 086 IS DONE — the gate is PROVEN. It is UNWIRED ONLY FOR THE PLAY-TEST FREEZE.

> **`tools/verify-training-range-seen.js` — RED on both bugs, GREEN on the fix, no clock upstream
> of a verdict. It is PROVEN.**
>
> **It is not in `npm test` for ONE reason and one reason only: we do not change the thing that
> grades the game while the operator is playing it.**
>
> # **WIRE IT UNDER 078 THE MOMENT THE OPERATOR IS DONE.**

⚠️ **The leader previously wrote *"an unproven gate stays inert"* in the ledger. THAT WAS WRONG AND IT
WAS DANGEROUS.** The gate is proven. Left uncorrected, that sentence becomes a **stale justification
that reads as a live decision** — someone greps in six weeks for why the only gate that can catch a
bare-wall shooting range isn't in the suite, finds a reason that sounds deliberate, and leaves it
there. **That is exactly `startFFARound`'s lying comment and `CLAUDE.md`'s phantom `npm test`.**

---

# Task 086: A PERMANENT net for "can the player SEE a target?" — the gate that caught the wall was temporary

## Assigned To
UNASSIGNED — **after the play-test.** Worth picking up. Read the failed attempt first.

## Context — this was attempted for four hours and CORRECTLY ABANDONED
The wall (9 targets, all behind the player) was caught by a **frustum check the reviewer ran by hand
before merging**, and by worker-7 **taking a screenshot and refusing to believe a passing test.**

**Neither is a committed net. Nothing in `npm test` can catch this today.** Three separate gates —
`trainingTargets == 9`, `state.trainingEntities == 9`, and the leader's browser-free proxy — **all pass
on a screen showing a bare wall.**

An attempt to make it permanent was **deleted rather than shipped**, and the reasoning was right:
> **"I am not shipping a false-red generator into the suite whose entire purpose is to stop being a
> liar — least of all on the night we made it trustworthy."**

## THE THREE THINGS THE FAILED ATTEMPT LEARNED — start here, they are worth hours
1. ~~**`state.trainingEntities` is NOT a reliable handle.**~~ **🔴 THIS IS WRONG. DO NOT ACT ON IT.**
   **REFUTED BY worker-4, WHO RAN IT** (probe at `:3417`, real browser, on the tip):

   > **`state.trainingEntities` IS the handle. USE IT.**
   > - **POLL it** (`polling: 50`). **Do not read it once.**
   > - It is **`null` before the async map fetch resolves** — `fetchMapData(...).then(...)`.
   > - **Distinguish `null` (not built yet → BLOCKED / exit 2) from `[]` (built, empty → RED).**
   >   *That distinction is finding #2 below, and this field hands it to you for free.*

   **The original author read the field ONCE, before the map resolved, got empty, and concluded the
   field was broken.** *"NOT READY" and "NOT THERE" are the same value in that field* — **which is
   finding #2 biting the person who wrote it, one field earlier than they looked.**

   ⚠️ **`fetchMapData(...).then(...)` has now fooled three people in one night.** It made two of the
   081 pointer-lock calls dead (live on the training route, dead on FFA), and it wrote a false premise
   into this very task file. **The async map fetch is the most under-documented seam in this codebase.**
2. **The check must report BLOCKED, not RED, when it finds zero testable targets.** The abandoned version
   treated *"I found nothing to measure"* as *"the player can see nothing."* **Those are opposite claims
   and the code could not tell them apart.** `exit 2`, loudly. *(Its author's own no-silent-guards rule,
   violated by their own guard.)*
3. **This is genuinely a BROWSER question.** *"In front of"* does not exist until the camera has an
   orientation. worker-7's real-Chrome verification is the correct instrument — **it just needs to become
   a committed net.**

## THE REQUIREMENT THAT WOULD HAVE CAUGHT THE FAILURE
**A NEGATIVE CONTROL. The net must go RED on the wall (`spawn: [-32, 0, -41.5]`) and GREEN on the fix
(`spawn: [0, 0, -5]`).** Both arms, every time.
> **"I only ever ran the first half, and it looked like success."**

**Note:** 7 of 9 targets visible at spawn is **CORRECT, not a defect** — the near lanes sit ~52° off-axis.
The net must not demand 9.

## Dependencies
None. After the play-test.

---

## ✅ THE APPROACH IS PROVEN. THE REVIEWER RAN BOTH ARMS. START FROM THIS.
The blocker on this task was never the idea — it was that nobody had run the **negative control.**
**The reviewer did, in real Chrome, same rig, untouched camera:**

```
df595d4  (the wall)   0 of 9 in view    nearest  7.2m @ 61° off-axis    🔴 RED
ef0de0f  (the fix)    7 of 9 in view    nearest 20.1m @  6° off-axis    ✅ GREEN
```

**The check DISCRIMINATES. It is not a false-red generator.** What is missing is only that **it is not a
committed net** — it was run by hand, at a merge, by a reviewer who will not be here next time.

**That is the whole task: make this permanent.** The recipe works. It has both arms. It has been run.

## ⚠️ AND THE TRAP THE NEXT PERSON WILL WALK INTO
**`7 of 9` is CORRECT. It is not a shortfall.** The two near lanes sit ~52° off-axis — **you sweep, like a
player.**

> ### **DO NOT DRAG THE LANES INWARD TO MAKE THE NUMBER READ 9. THAT IS MAKING THE WORLD AGREE WITH THE INSTRUMENT.**

*(Standard 59, in its most tempting form: the "fix" would be invisible, would make a gate go green, and
would quietly ruin a shooting range that is currently correct.)*

## KNOWN DEFECT IN THE HAND-RUN VERSION — inherited, not solved
The reviewer's frustum gate contains a **fixed sleep**. They recorded it themselves rather than let it
ride. **Do not port it forward.** Poll a post-condition.

---

## 📍 THE HANDLE — FINAL, from two independent runs (worker-2 + worker-4). Start here.

> **`state.trainingEntities` IS the handle** (`modeFFA.js:3487` / `:1176` / `:1651`).
> It is **`null`-initialised** (`:794`) and assigned **only inside `fetchMapData(...).then(...)`**.
>
> ### **THEREFORE A SYNCHRONOUS READ AFTER `startTrainingRange()` IS *ALWAYS* NULL.**
>
> - **POLL it** (`polling: 50`). **Never sleep a fixed number at it.**
> - **Populates in ~25ms – ~550ms.** worker-2's first poll saw 9 at **+25ms**; worker-4's took **~535ms**
>   on a cold map fetch. **Same seam, an order of magnitude apart.** A fixed sleep tuned on a warm cache
>   will false-red on a cold one.
> - **`null`** = the range has not built yet → **BLOCKED / exit 2.** **Never RED.**
> - **`[]`** = built and empty → **RED.**

# **THE FIELD WAS NEVER UNRELIABLE. THE SEAM IS ASYNC, AND `null` LOOKS EXACTLY LIKE `EMPTY`.**

*That is this task's own finding #2 (BLOCKED ≠ RED), arriving as the correction to its finding #1.*
