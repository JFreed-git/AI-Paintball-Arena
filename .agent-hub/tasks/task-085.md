# Task 085: Two DEAD pointer-lock calls in modeFFA — and the check that passes because of it

## Assigned To
worker-4 — **AFTER the operator's play-test. NOT before. See the ruling below.**

## Context
worker-4, auditing their own 081:

> **My 081 pass criterion was "0 uncaught pointer-lock page errors." At TWO of the nine sites,
> 081 achieves that BY THE CALL NEVER HAPPENING.**
>
> **"I spent the night writing *'can this check pass if the subsystem did nothing at all?'* into the
> standards — and then shipped one that does."**

The reviewer proved the match-start lock is **redundant**: `heroSelectUI` exits the lock on open and
re-acquires on close, and the player's real lock is `input.js:220`, on the hero-card click.

## THE FIX
**DELETE the two dead FFA calls.** **NOT** "move `ffaActive = true` above them so they fire" —
**making a redundant call fire again is worse than deleting it.** The guard itself
(`safeRequestPointerLock`, the other 7 sites) is unaffected and still correct.

## THE LEADER'S RULING — WHY THIS WAITS
**The PRODUCT is safe. The CLAIM is inflated. Those are different problems and only one is urgent.**

- All 9 sites are **guarded**. The bug that threw at match boot is **fixed and verified in both browser
  modes.** Nothing the operator can do will hit it.
- What is wrong is that **"9/9 guarded" reads like "9/9 exercised," and at 2 sites it is not.**
- **Deleting product code in `modeFFA.js` while the operator is mid-play-test buys us nothing and risks
  something.** Dead code that never fires is not a live bug. **We do not touch the product on the morning
  of a play-test to improve a test's honesty.**

## Requirements
1. **NOW (test-side, cheap, do it whenever):** the 081 result and any coverage line must say
   **"7 of 9 sites EXERCISED; 2 are dead code, NOT EXERCISED."** **Do not let 9/9 stand unqualified.**
   An unearned true number is exactly the thing this batch exists to kill.
2. **AFTER the play-test:** delete the two dead calls, and re-run with a criterion that **cannot pass on
   a call that never happens** (assert the call FIRED and was guarded, not merely that nothing threw).

## Dependencies
None. **Part 2 waits for the play-test.**
