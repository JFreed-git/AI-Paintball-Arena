# Task 083: Our test browser is MORE FORGIVING than the operator's. Find what else that hides.

## Assigned To
UNASSIGNED — **after the play-test.** Sizeable. Do not start tonight.

## Context — worker-4's headful run, and it inverts everything we assumed
The whole batch has been about tests being **blind** — dead loops, false reds, greens on a corpse.
**This is the opposite failure, and it is worse.**

```
devConsole.js (SHIPS IN index.html):
    try { el.requestPointerLock(); } catch (e) {}

HEADLESS (our CI):   the error is CAUGHT.    Test passes. Forever.
HEADFUL  (operator): the promise REJECTS.    It leaks. Forever.
```

> **We would have tested these green in CI forever, and they would have failed on the operator's
> machine forever.** A half-guard against a two-mode failure does not merely *read* like a guard —
> **it PASSES like one, in exactly the place we look.**

**Headless Chrome grants pointer lock with no user gesture and enforces no cooldown.** So an entire
class of real-browser failure — anything gated on user-gesture semantics, permissions, or focus — is
**structurally invisible** to every test we own.

## THE QUESTION THIS TASK EXISTS TO ANSWER
**What else is our headless environment forgiving that a real browser is not?** Candidates to sweep:
- `requestPointerLock`, `requestFullscreen`, `play()` on media, clipboard, and anything else
  gated on a **real user gesture**
- Permissions prompts, autoplay policy, focus/visibility throttling
- **Anything that returns a promise whose rejection we never handle**

## Requirements
- **Sweep for the CLASS, not the instance.** The two half-guards were found only because someone
  went looking after the first nine.
- Decide, and write down, **which nets must run HEADFUL** — and make the runner say which mode it
  used. (077 already prints which *browser* it got; this is the missing second axis.)
- **A test environment that is more permissive than production cannot certify production.** If a
  whole class can only be seen headful, the suite must either run it headful or **declare the class
  UNTESTED — loudly.** Silence here is the same lie as a silent skip.

## Dependencies
None. **After the operator's play-test.**
