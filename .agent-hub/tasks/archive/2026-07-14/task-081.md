# Task 081: SEVEN unguarded requestPointerLock() calls — three of them in FFA

## Assigned To
worker-4

## Context — found because the round finally started
```
modeFFA.js:3121   renderer.domElement.requestPointerLock();    RAW. No try. No .catch.
modeFFA.js:3284   renderer.domElement.requestPointerLock();    RAW.
modeFFA.js:3520   renderer.domElement.requestPointerLock();    RAW.
menuNavigation.js:1550 / :2624                                 RAW.
mapEditor.js:2383 / :2755                                      RAW.
```
**Three of them are in the PRIMARY GAME MODE.**

## THIS IS NOT A HEADLESS ARTIFACT. IT CAN FIRE ON THE OPERATOR'S MACHINE.
**worker-4's own comment at `input.js:217` names the real-play trigger:**
> *"a REJECTED PROMISE (newer Chrome, e.g. requesting too soon after a user Escape)"*

**Press ESC → the game re-requests the lock too soon → the promise rejects → in `modeFFA.js` NOTHING
CATCHES IT → an uncaught error inside whatever tick called it.**

**worker-4 wrote down that exact failure mode, hardened their own call site, and left seven armed.**
That is worker-2's line landing on them: *"I fixed the instance instead of the class."* Nobody asked
**"where else is it?"** — and the answer was `modeFFA.js`, three times, in the mode the operator plays.

## ⚠️ POSSIBLE LINK TO A KNOWN UNPROVEN FINDING — CHECK THIS
The original nine-agent review flagged, as **UNPROVEN**:
> *"ESC may EJECT you from the match rather than open settings — needs a live browser check, cannot be
> settled statically."*

**This may be that bug.** If an unguarded pointer-lock rejection throws inside the FFA tick on ESC, the
tick error boundary ejects the player. **Confirm or refute it — do not assume it.**

## Requirements
- Guard **all seven**, not just the ones you can reproduce. **Fix the CLASS, not the instance.**
- **Do not filter it out of the test.** worker-8's FFA net is correctly RED on this and must stay red
  until it is fixed. An "expected failures" list is where the next silent bug hides (Standard 30).
- Confirm or refute the ESC-ejection link, **by playing it**.
- State what you did NOT cover.

## Dependencies
None. **This is real, it is in FFA, and the operator plays in the morning.**
