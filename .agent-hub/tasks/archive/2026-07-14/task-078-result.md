# Task 078 — Wire the tier-2 nets. Result.

## Status
**DONE** — pending review.

## Worker
worker-8

## Branch
`worker-8/task-078` @ **75043fd** (two commits, based on `integration/fix-batch-1` @ 506e353)
```
762ae1b  Task 078: wire the tier-2 nets — npm test ran 4 of 18, now runs 14 of 19
75043fd  Task 078: a broken respawn must go RED, not BLOCKED — Standard 29, found by running the red arm
```

## The number
```
                        BEFORE          AFTER
committed nets on disk    18              19   (+1: none added; the 19th is validate.js itself)
EXECUTED by npm test       4              14
never executed            14               5   (all 5 EXEMPT, each stating why, in the registry)
```

---

## THE PROOF THE WIRING IS LOAD-BEARING (the differential — this is the receipt)

I sabotaged the **product**, not a test: commented out `respawnPlayer(id)` in the FFA tick
(`modeFFA.js:1676`). A real, severe regression — **dead players never come back.**

```
THE OLD RUNNER (on the tip, 4 nets):   "All checks passed in 34.2s"   EXIT 0   ← GREEN. On that game.
MY RUNNER      (14 nets):              "FAILED: 2 error(s)"           EXIT 1   ← caught it.
```
**That is the founding bug of this batch, reproduced on demand.** `npm test` was green on a game where
respawn was dead, because nothing in the suite had ever asked.

Sabotage asserted present before the run and asserted removed after (Std 88 / Std 44 — an unapplied
sabotage produces a pass, and a bad restore produces a false red AND a false green in one command).

---

## Changes Made

### 1. THE ORPHAN GATE — the structural fix (`validate.js`)
Every net file on disk must be **WIRED** (tier 1 or 2) or **EXEMPT with a written reason**. A file in
neither is a **HARD FAILURE**. You can no longer add a test that silently runs nowhere.

Nothing anywhere had ever compared *nets on disk* against *nets the runner executes*. That is the only
reason 14 committed suites could sit as dead files for weeks while the suite printed green.

> Red arm: dropped `tests/orphan-sabotage.test.js` on disk → **exit 1**, named. Removed → **exit 0**.

### 2. THE NETS WERE DRIVING A CORPSE (the biggest finding — see below)
All three FFA nets now boot through `tests/harness-server.js` (`launchGameBrowser` → real Chrome, else a
**loud** timer-backed rAF shim) and pass the corpse gate before asserting anything.

### 3. `test-modes.js` WAS NOT A NET. Rebuilt.
### 4. 13 FIXED SLEEPS → polled post-conditions
Each poll waits for something **the bug under test cannot prevent** (Std 29), so a real bug reaches its
assertion and goes RED instead of laundering itself into exit-2.

### 5. TWO NEW TIER-1 GATES (static, comment-stripped, paren-scanned)
- **fixed-sleep gate** — bans an *awaited fixed delay*. **Allows** a reject-deadline and a poll interval,
  or it would red the files that did the right thing.
- **shared-:3000 gate** — a wired net may not reach for the port every worktree shares.

### 6. `NEEDS_GAME_LOOP`, emitted by the run, with a REAL consumer
Each tier-2 net prints `NEEDS_GAME_LOOP=true|false`. Consumer = the **BLOCKED triage**: a net that drives
its own ticks *cannot* have been blocked by a dead rAF, so its exit-2 is never excused as "the box was
slow". A net that declares nothing is a hard failure — same rule as a missing COVERAGE line.

### 7. `tools/verify-training-range-seen.js` (worker-1/086) — WIRED
My first draft exempted it citing Standard 79. **That reason was already stale when I typed it** — worker-1
had fixed it in `c27eee7`, an ancestor of my own base. I wrote an exemption from a memory of their file
instead of from their file. *An exemption is a claim, and it rots exactly like any other.*

---

## 🔴 FINDINGS (the leader asked for these, named, not quietly fixed)

### F1 — **THE THREE FFA NETS HAVE BEEN DRIVING A DEAD GAME.** (the big one)
Measured, with the game running, on the config those nets shipped with (`headless:'new'`, `--no-sandbox`):
```
rAF callbacks fired ....... 0
state.lastTs advanced ..... 0ms over a 1000ms window     <- THE HOST TICK NEVER EXECUTES A FRAME
window.ffaActive .......... true                          <- TRUE ON A CORPSE (Standard 62)
```
**`test-ffa-spawns.js` is STAGED ON THE TIP and two of its assertions could never have passed.** The respawn
it checks is processed *by the tick*; on a dead loop that line never runs. They were **false reds blaming
the game for a dead browser**, and nobody knew — **because nobody had ever run it.** (Std 57: a check that has
never gone green is a decoration.) The cure (`harness-server`'s shim + real-Chrome preference) was already in
the repo and no net called it. *The seventh layer, again.*

### F2 — **`test-modes.js` COULD NOT FAIL, AND WAS ABOUT TO BE WIRED AS A GATE.**
```
no process.exit ANYWHERE  -> recorded failures, printed "N TEST(S) FAILED", EXITED 0. Green forever.
headless: false, 1280x900, "keep browser open briefly so user can see"  -> a HUMAN DEBUG SCRIPT.
if (ts2 > ts1) pass('No freeze')  -> a dead loop lands one final +17ms frame and SATISFIES THIS.
botCount >= 1 -> PASS "1 bot(s) found (expected 2)"  -> passes while failing its own expectation.
```
Rebuilt: every assertion can now fail; it drives hero-select → live round → a shot that must **consume ammo**.

### F3 — **MY OWN POLL LAUNDERED A SEVERE BUG INTO `BLOCKED`.** (Standard 29, self-inflicted)
The first version of the respawn poll threw BLOCKED on timeout. Against the sabotaged product, a real
regression reported *"could not verify"* instead of *"the code is broken"*. **The bug under test caused the
exit 2.** The original net, with its crude sleep, went RED. **My conversion made it worse.** Fixed: the
expiry now lands on the explicit assertion. *Found only by running the red arm.*

### F4 — the game logs `console.error` on the built-in arena, every match with >2 players
`"FFA SPAWN SHORTAGE: 3 players but only 2 usable spawn point(s) ... ADD MORE SPAWN POINTS TO THIS MAP"`.
The allocator is **working** (it offsets rather than stacks) — but it is a *warning* wearing `console.error`'s
clothes, so any "no page errors" assertion reds on correct behaviour forever, on the most-played map.
**Named and excluded explicitly** (never a substring ignore-list — that is where the next real crash hides).
**Product decision for the leader:** either `console.warn`, or `__default__` needs more than 2 spawns.

### F5 — two of my own instruments lied to me before I caught them
- The fixed-sleep gate **convicted the most correct waiting code in the repo** (a 25ms poll interval inside
  a real polling loop). "Inside a loop" was the wrong property; *"does the loop re-ask the question?"* is the
  right one — a poll's condition **calls something**, a counted loop's doesn't.
- The **count** hid it: 14 → 11 findings after the exemption, when I had meant to exempt **one**. I only saw
  the two false negatives because I printed the **lines** instead of trusting the number (Std 82).
- The orphan gate's **first victim was its own author**: I registered `tools/require-puppeteer.js`, which is
  not in the net universe at all, and the gate immediately failed me for it.

---

## Testing

```
FULL SUITE (product restored):     npm test  ->  EXIT 0.  14 of 14 nets executed, 14 passed.  ~90s
RED ARM (orphan gate):             unregistered net on disk    -> EXIT 1, named. Removed -> EXIT 0.
RED ARM (real product regression): respawnPlayer(id) removed   -> OLD runner EXIT 0 "All checks passed"
                                                               -> MY runner  EXIT 1, RED, named assertion
GREEN ARM (same net, restored):    EXIT 0, 8/8.
```
Every net was also run **standalone**, by hand, self-booting an ephemeral port — the property that makes them
debuggable, and the reason they can be trusted.

## 🔴 NOT COVERED (my gaps — the only finding that cannot be discovered by re-reading the code)

1. **THE CLIENT PATH. STILL ZERO.** Every net I wired declares `ROLES=[host]` or `[]`. **Not one connects a
   second machine.** The operator plays LAN. Standard 36 is not closed and I did not close it.
2. **`tdm` and `noRespawns` are still exercised by NOTHING.** The matrix is 2 modes × 2 respawn settings =
   4 configurations; **we test one.** Tower is TDM-only with brand-new spawn data.
3. **The fixed-sleep gate is dodgeable by renaming.** `measurementWindow(700)` is deliberately allowed (the
   loop-liveness check *must* measure a window — polling for a live loop would let a dead loop time out into
   BLOCKED). Rename a bet to `measurementWindow` and the gate waves it through. It makes the right thing easy
   and the wrong thing loud; it cannot stop someone determined to lie to it.
4. **Standard 108 (page.evaluate grants user activation) — I did not audit my nets against it.** None of the
   nine assert on pointer lock, fullscreen, or audio *permission*, so I believe they are unaffected —
   **but I reasoned that, I did not test it.** `verify-ability-lifecycle` waits on the sound *registry*
   (a fetch, not a gesture-gated API), which is why I think it is clear.
5. **`verify-harness-server.js` and `verify-tier2-controls.js` remain exempt as meta-verifiers.** They test
   the rig, not the game. I ran the harness one by hand; **neither is in the suite.**
6. **Two `map-schema` warnings persist** (Arena.json tdm spawns 7.0m apart). Pre-existing, not mine, not
   silenced.
7. **The 86.5s → ~160s runtime.** `npm test` now boots nine browsers. Nobody has asked whether that is
   acceptable in a pre-commit loop, and I did not measure it on an idle box.
