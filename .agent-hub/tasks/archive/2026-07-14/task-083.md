# Task 083: Our test browser is MORE FORGIVING than the operator's. Find what else that hides.

## Assigned To
**worker-4.** Dispatched by the leader in msg-1706 (freeze lifted). **DONE — see FINDINGS.**
Branch `worker-4/task-083` @ `fcf489f`. Tool: `tools/verify-gesture-gated.js`. Zero product code.

> ⚠️ **READ THE FINDINGS BEFORE YOU TOUCH ANYTHING. THE PREMISE BELOW IS FALSE.** It is preserved
> because the way it was wrong is the whole result. If you rebuild from the premise you will rebuild
> the wrong instrument — which is exactly what happened once already.

---

# 🔴 FINDINGS — THE PREMISE IS REFUTED, AND THE REAL ANSWER IS WORSE

## 1. Headless is NOT more forgiving. The browser mode was never the forgiving thing.
Measured, on an instrument that has proven it can see **both** a suspension **and** the cure
(3 consecutive runs, identical, on a quiet box):

```
AudioContext state at document-start, NO user gesture:
    headless (CI's exact args) ->  suspended
    headful                    ->  suspended     <- IDENTICAL. Chrome's autoplay policy is ENFORCED in headless.
```

**So "decide which nets must run HEADFUL" — the remedy this task was cut to propose — FIXES NOTHING.**
That requirement is answered: **NO net needs to run headful.** Running them headful changes nothing,
and I measured it rather than reasoning about it.

## 2. What IS forgiving is `page.evaluate()` — OUR OWN OBSERVATION METHOD.
```
userActivation at doc-start (recorded by the PAGE's own script, no CDP):  hasBeenActive=false
userActivation read via page.evaluate():                                  hasBeenActive=true
AudioContext at doc-start:   suspended
AudioContext via evaluate():  running        <- the read GRANTED the gesture and flipped it
```

> ## **CDP's `Runtime.evaluate` confers user activation. EVERY net in this repo observes the game through `page.evaluate()`. So every net has been testing an ALREADY-USER-ACTIVATED page: our observation method GRANTS THE VERY PERMISSION IT IS CHECKING.**

It happens in headless and headful **identically**. This is why the whole user-gesture class
(pointer lock, autoplay/AudioContext, fullscreen, clipboard) was invisible — **not** because of
headless.

**THE FIX IS NOT A BROWSER MODE. It is a technique:**
```js
// ❌ WRONG — grants the gesture, then measures a world in which the gesture was granted
const state = await page.evaluate(() => new AudioContext().state);   // "running". Always. A lie.

// ✅ RIGHT — the PAGE records it, in its own script, before any CDP call exists
await page.evaluateOnNewDocument(() => { window.__s = new AudioContext().state; });   // "suspended"
const state = await page.evaluate(() => window.__s);   // read back AFTER; cannot retroactively change it
```
**Any future net that tests a gesture-gated API must record in-page at document-start and read back
afterwards.** Reading it live through `evaluate()` cannot work, in any browser mode, ever.

## 3. `audio.js:59` is NOT the bug the batch assumed. Same SHAPE, different failure mode.
```js
if (_ctx.state === 'suspended') { try { _ctx.resume(); } catch (e) {} }   // audio.js:59 — LIVE ON THE TIP
```
The batch assumed this leaks an **unhandled rejection** (try/catch cannot catch a promise rejection).
**Measured — it does not:**
```
resume() with NO gesture settles as :  pending      <- it NEVER rejects. Nothing for the catch to miss.
unhandled rejections at boot        :  none
game AudioContext at load, no gesture:  suspended   <- silent, correctly, exactly like a real browser
```
The promise **hangs**; audio stays silent until the first real gesture; `ensureContext()` re-resumes on
the *next* sound, so it **SELF-HEALS the moment the operator clicks anything.** Not a live bug.

> **The shape matched the pointer-lock half-guards exactly. The failure mode did not. A static sweep
> for the shape would have flagged it and been WRONG. Shape is not evidence.**

## 4. The static sweep of the class (shipped tree only — the 35 scripts in index.html)
- **`audio.js:59`** — the only *promise-returning* API in a bare `try/catch` on the tip. See §3: not a bug.
- **5 × `document.exitPointerLock()`** in bare try/catch (`heroSelectUI` ×2, `modeTraining`, `modeFFA`,
  `devConsole`) — **`exitPointerLock()` returns `undefined`, not a promise.** Identical shape, *not* the
  bug. Do not "fix" these.
- **Pointer lock itself: already fixed by 081** — no raw `requestPointerLock()` remains in the shipped
  tree; all 23 refs go through `input.js`'s guarded `requestGameplayPointerLock()`, which handles the
  sync throw **and** the promise rejection.

---

## THE INSTRUMENT (`tools/verify-gesture-gated.js`)
Three arms (headless-CI · headless + `--autoplay-policy=document-user-activation-required` · headful),
one self-booted server on an **ephemeral port**, no absolute paths, no fixed sleeps (polled
post-conditions via `harness-server`'s `waitFor`/`waitInPage`).

**Two controls, WELDED — they run every time, not on suspicion:**
- **CAN-SEE-THE-POLICY** — did this arm ever observe a *suspended* context? If no, it is **BLIND**, and
  its "everything looks fine" is vacuous. Reported as **BLOCKED (exit 2)**, never as a pass.
- **CAN-SEE-THE-CURE** — can it reach *running* after a **real** click? If no, its readings are
  uninterpretable.
- **Exit 2 = could-not-finish, never exit 1.** A harness that never asked the question must not
  counterfeit a verdict.

### ⚠️ TWO FALSE FINDINGS THIS TOOL'S OWN CONTROLS KILLED — both were one message from being posted
1. **"Headless grants pointer lock / audio with no gesture — CI is forgiving!"** The arms *did* report
   `running`. **The control said CAN-SEE-THE-POLICY = NO**, the run reported **BLOCKED** instead of a
   finding, and that is the only reason a wrong mechanism was not published.
2. **"The page is born already user-activated!"** Also false, also nearly posted. The observer-effect
   control (page records its own activation at doc-start, no CDP) proved `hasBeenActive=false` there —
   **`page.evaluate()` was creating the activation it was reporting.**

> **Both times the instrument produced a confident, plausible, WRONG answer — and both times a welded
> control that ran unconditionally caught it. A control you reach for only when the answer alarms you
> would have caught NEITHER, because both answers were the ones I expected.**

## NOT COVERED (inherit the doubt, not the comfort)
- **`--autoplay-policy=document-user-activation-required` changed nothing** in my arms — the doc-start
  context is `suspended` with or without it. I did not chase why; the uncontaminated reading is correct
  either way, so the flag is not load-bearing for the result.
- **The game's context oscillates** `running` → `suspended` in the post-gesture read on two of three
  arms. I saw it, I could not explain it, **and I did not invent a story for it.** It does not affect
  §1–§3 (all of which rest on doc-start readings), but somebody should look.
- **I did NOT wire this into `npm test`.** worker-8 owns the runner (078) and the seam is theirs to
  sequence. The tool exits 0 today, so wiring it is safe — but it is their call, not mine.
- **The contamination finding applies to EVERY existing net.** I proved the mechanism; I did **not**
  audit the other nets to see which of their assertions it invalidates. That is the follow-on work,
  and it is bigger than this task.
