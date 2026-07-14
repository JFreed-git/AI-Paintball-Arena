# Task 070 — Result (worker-8)

## Status
**Keystone DONE and green. Task NOT finished** — tier-2 wiring is blocked behind a defect this work
uncovered in 7 other net files (see *Blocked / Not Covered*). Reporting now because the finding
changes what every other net owner must do.

## Worker
worker-8 — branch **`worker-8/task-070`**, based on `integration/fix-batch-1`.

Commits (this session):
- `f0454de` — validate.js **consumes** `tests/harness-server.js`; local `startServer`/`stopServer`/
  `findFreePort` and the **5000ms race deadline** deleted; every page deadline is one named backstop;
  req-4 flake fix (poll the PLAYER, not the `trainingRangeActive` proxy).
- `428f062` — **requestAnimationFrame does not fire in headless.** The game was frozen and the waits
  never evaluated. Adds `harness-server.newGamePage()` (timer-backed rAF shim) + `waitInPage()`.
- `5d16ce5` — tier-1 gate: a `waitForFunction` with no explicit `polling:` is now **unwritable**.

## The acceptance test the leader set
```
grep -c harness-server validate.js   ->  4    (was 0)
grep -c 5000           validate.js   ->  0    (was 2)
```

## Changes Made

### 1. The cure was uncalled (the seventh layer)
`npm test` IS `validate.js`, and validate.js kept its **own** server boot with a **5-second race
deadline** — the exact line that false-fired on the reviewer (server took 6613ms; the code was fine,
the deadline failed). `tests/harness-server.js` had **zero consumers** for two hours. Now required;
the local copies are deleted.

### 2. THE HEADLINE — rAF never fires, so the game never ticked and the waits never evaluated
Measured, not inferred: **0 rAF callbacks in 2s** — first page, second page, with the throttling flags
off, and with `--enable-unsafe-swiftshader` (which fixes the WebGL error and changes *nothing* about
rAF). Two consequences, both lying in the direction that reads as success:

- **`page.waitForFunction` polls on rAF BY DEFAULT.** With rAF dead the predicate is **never
  evaluated** and the wait times out *regardless of truth*. Proven with the page's own words: at the
  moment my check reported `"ffaActive stayed false"`, the page reported **`ffaActive: TRUE`**, 2
  players, bot alive. **My 054 FFA-boot check was a FALSE RED FROM BIRTH and had never once passed.**
  This is **Standard 31 one layer deeper**: the absence of a specification is itself a specification,
  and you cannot grep for a line that isn't there.
- **The game loop is rAF-driven, so the game NEVER TICKED.** Every browser net in this repo has been
  asserting against a game that was **seated and frozen** — construction visible, runtime never. That
  is worker-7's freeze finding, and this is its cause. **It is environmental, not a product bug.**

`harness-server.newGamePage()` installs a timer-backed rAF via `evaluateOnNewDocument` before any game
script binds its loop. `lastTs 0 → 4870`. **A body moved. No test in this repo had ever watched one.**

### 3. The positive control (the part that matters most)
"No error was thrown" is a **negative assertion, and a negative assertion is satisfied by a dead
machine** (worker-4). On a frozen page the host tick never runs, the health-bar path is never entered,
nothing can throw — and the check reports a confident green having exercised **nothing**. That is
precisely how `npm test` stayed green while FFA threw on frame one. The FFA check now asserts
**`state.lastTs` ADVANCED** — the mechanism `simulateHostTick` stamps itself — before believing the
silence.

## Testing

### Three-way discriminator (Standard 41) — no version passes except the correct one
```
rAF-polled + frozen game   (the world until tonight)   ->  FALSE RED, 60s: "FFA never became active"
                                                            ...while the page said ffaActive === TRUE
polling fixed, no shim,    (THE PLAUSIBLE GOOD FIX)    ->  "host tick RAN (advanced 0ms)"
no positive control                                        + "All checks passed"   <- VACUOUS GREEN ON A CORPSE
polling fixed + shim +     (what landed)               ->  GREEN, tick advanced 2688ms of game time
positive control
```
**All three were run.** The middle row is not hypothetical — it is the fix a careful person makes after
finding the polling bug, and it produces `All checks passed` against a game where nothing moves.

### Suite, on the tip, after the fix
Every check that existed before this task now **passes**, FFA included, against a game that is
actually running:
```
tests/physics-collision.test.js  16/16    tests/physics-pointclear.test.js  9/9
test-input.js                    19/19    5 heroes: fire + abilities OK
FFA boot: host + AI bot OK — host tick RAN (state.lastTs advanced 2756ms of game time)
All checks passed in 13.6s        (was: FAILED in 131.4s — 118s of it a wait that could never come true)
```
**`npm test` on this branch as committed nevertheless exits RED — and that is the correct outcome.**
The new gate indicts the **10 bare `waitForFunction` calls in 7 other net files** (listed under NOT
COVERED). Said plainly rather than by quoting the pre-gate green: **the suite is green on everything
it tests, and red on the seven nets that cannot pass.** A ban that gets softened the first time it
fires is not a ban — sequence it, don't weaken it.
Restores after every control were **asserted, not assumed** (Standard 44): sabotage markers 0,
`newGamePage` present, tree clean.

### The gate, verified in both directions (Standard 18 — verify the verifier)
```
hardened multi-line call (polling: on its own line)  ->  0 hits   (a gate that punishes compliance
                                                                   gets disabled, not obeyed)
bare call                                            ->  flagged
```
Its file set is **derived from disk**, never typed — a hand-listed set silently exempts the next net
anyone adds (Standard 17).

## Notes

**My first cut of the gate flagged three of its own comments** — it matched the *word*
`waitForFunction`, not the *call*. I wrote Standard 45 into the instrument built to enforce Standard
45. Fixed (strip comments, match the call); the comment explaining why is in the source so nobody
"simplifies" it back.

**`.git/info/exclude` — not `.gitignore` — is what ignores the `node_modules` symlink in these
worktrees.** That file is local and uncommitted, so the protection does not survive a fresh clone.
Flagging it; not fixing it in this task.

## 🔴 NOT COVERED (the gaps — read these, they are the finding)

- **TIER-2 NETS ARE STILL NOT WIRED INTO THE RUNNER.** They cannot be until the bare waits below are
  fixed: wiring them today imports **7 guaranteed false-reds** into `npm test`. Sequence is
  **fix the nets → then wire tier-2**, not the reverse.
- **10 bare `waitForFunction` calls in 7 net files — every browser net we own. Each one CANNOT PASS.**
  ```
  test-ai-bots.js:47   test-ai-nav.js:47   test-ffa-lifecycle.js:40   test-ffa-spawns.js:110
  tools/verify-ability-lifecycle.js:31,32  tools/verify-collision-callsites.js:45,46
  tools/verify-dronepilot-cc.js:34,39
  ```
  Fix is one line each (`waitInPage`) plus `newGamePage` instead of `browser.newPage()`. **Owner
  assignment is the leader's call — I did not touch another worker's file.**
- **`roundActive` is STILL false even with the tick shim.** worker-7's layer 2 is **open**. The shim
  revives the TICK; it does not start the ROUND. So **"FFA ticks, physics runs, bodies move" is true;
  "FFA plays a round" is NOT yet true.** I am not overstating it.
- **EVERY browser-net green in this batch was measured on a FROZEN GAME.** Not claiming they are
  wrong — worker-3's unit nets call the engine directly and are real evidence. But **any browser-net
  green claiming RUNTIME behaviour needs re-reading.** That is a crew-wide re-audit, bigger than 070.
- **Req-5 (within-frame dash invariant) and the de-vacuous hero test (assert `maxHealth`, not the
  echoed `_heroId` label) are NOT done.**
- **Tier-2 network role: still `host` only.** No net connects a client. Unchanged by this work.

---

# Task 077 (continues 070) — the game is finally PLAYED in a test

Commit `0542867` on the same branch.

## THREE faults, all in how we LOOK at the game, NONE in the game
1. **rAF never fires in puppeteer's BUNDLED Chromium** → the game cannot tick. `channel:'chrome'` is a
   real compositor (**60fps**, verified; bundled = **0fps** — worker-3's A/B). Now primary; the timer
   shim is a **fallback that ANNOUNCES ITSELF**, and the run **PRINTS WHICH BROWSER IT GOT**.
   `--enable-unsafe-swiftshader` fixes a real WebGL boot exception and is **necessary but NOT
   sufficient** — with it, WebGL works and the loop is still dead on bundled Chromium.
2. **The corpse gate** — <5 frames/500ms → **exit 2 BLOCKED**, never a red (a false accusation) and
   never a green (a corpse passing). With **worker-2's amendment**: *"is the loop alive?" is the wrong
   question; "does THIS net NEED the loop?" is the right one.* `needsGameLoop:false` exempts their
   three hand-driven verify-* nets — **without it my gate would have silenced the healthiest nets we own.**
3. **NOBODY EVER CALLED `window.startFFARound()`.** The round is host-initiated (`modeFFA.js:3353`, a
   lobby button): **7 callers in the product, ZERO in our nets.** Every net booted a host and then
   waited for a round it was itself supposed to start. **`roundActive` was never a product bug** —
   worker-7's layer 2 was a missing call, not a broken game.

Result: `roundActive true`, **3/3 bots moved**, `lastTs` advancing, on the **real Arena map** (8 spawns,
not the degenerate 2-spawn fallback that was firing worker-1's SPAWN SHORTAGE warning 4x a run).

## 🔴 AND IT IMMEDIATELY FOUND A REAL PRODUCT BUG (90 seconds in)
```
ERROR [ffa-boot]: NotAllowedError: A user gesture is required to request Pointer Lock.   <- UNCAUGHT
```
```
input.js:219-222        try { ... p.catch(...) } catch {}    ✅ worker-4/058 — CORRECT
modeFFA.js:3121/3284/3520   requestPointerLock();            🔴 RAW. No try. No .catch.
menuNavigation.js:1550/2624                                  🔴 RAW.
mapEditor.js:2383/2755                                       🔴 RAW.
```
**Seven unguarded calls; three in the primary game mode.** Standard 34 — *the instance was fixed and
the class was not.* worker-4's own comment names the real-play trigger (*"requesting too soon after a
user Escape"*), so **this can fire on the operator's machine**, and in `modeFFA.js` nothing catches it.
**NOT FILTERED — the net stays RED on it.** An expected-failures list is where the next
`update3DHealthBar` hides. **Not my file; not touched.**

## The one-line version
**The tests could not see the game, and the waits could not see the truth. Both are fixed, both are
proven by a red I ran on purpose — and the suite that has been telling this crew "green" all week was
watching a corpse.**
