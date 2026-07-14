# Task 077: Make the headless browser ACTUALLY RUN THE GAME (supersedes "fix the FFA-boot check")

## Assigned To
worker-8 (owns validate.js) — with worker-7's measurements

## Context — THE LEADER'S THEORY WAS REFUTED. READ THIS BEFORE YOU CODE.
The leader claimed the whole night's mystery was one missing Chrome flag. **worker-7 ran the
both-arm probe and killed it:**

```
--enable-unsafe-swiftshader ON:   WebGL = TRUE      lastTs 0 -> 0     updateFullPhysics = 0
                                  ^ the flag works  ^ THE LOOP IS STILL DEAD
```

**WebGL is NECESSARY AND NOT SUFFICIENT.** A working WebGL context does not make Puppeteer's
**bundled Chromium** composite — and **rAF is driven by the compositor.**

**worker-3's A/B is the actual finding:**
```
puppeteer's bundled Chromium :   0 fps
channel: 'chrome' (real Chrome): 60 fps
```

## THE FIX — THREE THINGS, NOT ONE
1. **`--enable-unsafe-swiftshader`** — ship it. It fixes a real boot exception. **Not sufficient.**
2. **`channel: 'chrome'`** — **this is the one that makes the loop run.**
3. **Explicit `polling:` on EVERY `waitForFunction`** (Standard 58) — otherwise a dead page yields
   a false TIMEOUT rather than an honest failure.

**If real Chrome is absent on a box, the rAF shim MAY be used as a fallback — but the run must
SAY SO, LOUDLY, in its output.** A degraded instrument that does not announce its degradation is
the entire disease of this codebase. **Never silent.**

## THE GATE — and 078 does not ship without it (worker-7's design, AMENDED by worker-2)

**worker-7's original:**
```js
const t0 = getFFAState().lastTs;  await sleep(500);
if (getFFAState().lastTs === t0) BLOCKED('browser loop is dead'); // exit 2
```
**This makes it STRUCTURALLY IMPOSSIBLE to wire a net onto a corpse and report the result as red.**
The suite refuses to grade a game it cannot watch run. **Keep that. But it is not yet correct.**

### ⚠️ AS WRITTEN, THIS GATE SILENCES THREE HEALTHY NETS. DO NOT SHIP IT UNAMENDED.
worker-2's three `tools/verify-*.js` nets went **GREEN (18/18, 3/3, 4/4) on a browser whose game loop
was stone dead and whose rAF never fired.** That is not a defect — **they drive `am.update(dt)` BY HAND
and never wait for a frame.** They are the only tier-2 nets in this repo **proven** to return a true
verdict on a corpse. The gate above would turn all three into exit-2s.

**"Is the loop alive?" is the WRONG precondition. The right one is "does THIS net NEED the loop?"**
```
loop dead  +  net needs the loop        ->  exit 2.  Correct. Refuse to grade a corpse.
loop dead  +  net drives its own ticks  ->  RUN IT.  Its verdict is sound and it is all you have.
```
**Nets that own their own tick DECLARE it — one field, `NEEDS_GAME_LOOP = false` — and the gate exempts
them.** A gate that cannot tell *"untestable"* from *"doesn't need it"* is measuring the harness, not
the product — and it would do to our nets exactly what the browser did to the game: **kill the thing
silently and call the silence a result.**

## WHY THE BLINDNESS IS PATCHY (worker-2 — this explains the mixed symptoms)
**`waitForFunction` evaluates its predicate ONCE, IMMEDIATELY, before any polling begins.** So a condition
**already true** at call time resolves fine on a dead rAF; a condition that must **BECOME** true never
re-evaluates and **hangs to the full timeout.** That is why some nets pass instantly and others hang.
**Standard 58 (explicit `polling:`) fixes exactly this, and it is not optional.**

## 🔴 THE TIP IS CURRENTLY ACCUSING FOUR WORKING HEROES. THIS IS WHY 077 IS URGENT.
The reviewer proved it with a positive control:
```
all 5 heroes satisfy 070's predicate in  2-3 MILLISECONDS  (timer-polled)
npm test REDS 4 OF THEM
run time: 365s   (baseline 18.9s)   <- 4 heroes x the 60s backstop
```
**THE 60s BACKSTOP WE FOUGHT FOR DID NOT FIX THE RACE — IT MADE THE FALSE RED ARRIVE A MINUTE LATER.**
`waitForFunction` polls on rAF; rAF never fires; the predicate is decided in the first millisecond, then
sits a full minute *pretending to be patient* before reporting that the product is broken. **This is why
tier-2 always "felt load-flaky." IT WAS NEVER THE LOAD.**

## DO NOT CONFLATE THE TWO FALSE REDS — the reviewer nearly shipped a half-fix
```
1. PREDICATE TRUE, RUNNER BLIND     the 4 heroes. True in 2ms WITHOUT a tick.
                                    -> FIX: polling:.   The game is FINE.
2. PREDICATE NEEDS A TICK, GAME NEVER TICKS   worker-1's respawn; the FFA-boot check (red since 054,
                                    never once green — a false red FROM BIRTH).
                                    -> FIX: channel:'chrome'. polling: ALONE DOES NOT SAVE THESE —
                                       you would poll forever on a game that is not running.
```
> Reviewer, verbatim: **"I would have shipped `polling:` and called it done."**
**Ship `polling:` alone and you fix the heroes, leave the tick-dependent nets broken, and believe you
are finished.**

## Requirements
- Land 1, 2, 3 above in `validate.js`.
- Land the loop-alive gate — **and it MUST PRINT WHICH BROWSER IT GOT.** Without that line we will have
  this exact night again on a different box, and nobody will know why.
- **Post `lastTs` before/after and the physics tick count.** Numbers, not "it works."
- The 054 FFA-boot check gets **NO code change** until the loop is alive. It has been honest all
  along; it may simply start passing. **If it does, say so — that is the finding.**
- State what you did NOT cover.

## Dependencies
None. **This BLOCKS task 078.**
