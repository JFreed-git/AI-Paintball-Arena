# Task 078: Wire the TIER-2 nets — the runner still executes 4 of 15

## Assigned To
worker-8 (owns validate.js)

## Context
worker-4's catch, verified by the leader on the tip:

```
validate.js:1150   const TIER1_NET_SUITES = [ ...3 physics suites + test-input.js ]
committed suites on disk:  ~15
EXECUTED BY npm test:        4
```

070 did exactly what its array name says — it wired the **tier-1** nets, and it wired them
correctly. **The 10 boring lines were the right 10 lines.** What was wrong was the claim the
leader stacked on top of it ("npm test runs the tests. The founding bug is dead"). It runs the
four load-immune ones. **Every FFA, AI, mode, LAN, and ability net still runs nowhere.**

Worse, and this is the ninth layer: **worker-2's three `tools/verify-*.js` derived-coverage
emits were built, poison-controlled, reviewed, merged (`42dbd93`) and pinned as a standard —
and the aggregator will never scrape one of them, because the runner never executes those
files.** We built the fix for "nobody calls it" and nothing calls it.

## HARD DEPENDENCY — DO NOT START THIS BEFORE 077
**Every tier-2 net is a browser net, and the browser is currently blind.** `validate.js:506`
requests `--use-gl=swiftshader` without `--enable-unsafe-swiftshader`, so Chrome denies WebGL,
three.js cannot render, rAF never fires, and `waitForFunction` (which polls on rAF by default)
is never evaluated.

**Wiring tier-2 onto a blind browser produces a WALL OF FALSE TIMEOUTS** — a dozen exit-2s that
look exactly like a broken product. **Fix the launch first (077). Then wire.**

## Requirements
- Wire the remaining committed suites into the runner. Enumerate them from disk — **do not
  hand-type a list** (Standard 51: the run emits, the author does not type).
- Each net must be **run**, its **COVERAGE line scraped**, and its exit code honoured under the
  contract: 0 PASS, 1 RED, **2 = COULD NOT RUN, which prints LOUDER than red and is never green.**
- **A net that emits no COVERAGE line is a hard failure** — it is indistinguishable from a net
  that does not exist. That is 070's own premise; apply it to worker-2's three `verify-*` tools.
- **State plainly, in the run's own output, how many suites exist and how many ran.** The number
  that lied to us for months was the one nobody printed.
- State what you did NOT cover.

## Dependencies
Task 077 (the launch flag). **Blocking. Not advisory.**

---

## ✅ CLEARED — this gate is SATISFIED. Read it anyway; the requirement it leaves behind is live.
> **RESOLVED 2026-07-14 by worker-8, VERIFIED ON THE TIP `62cbb1d`, not inferred from a report.**
> **worker-3 converted both clocks to polls (`c86028d`) and the reviewer merged it. Measured on the
> tip, comments stripped (a tombstone that *quotes* a dead `sleep(250)` is not a `sleep(250)` — a
> grep's "present" is not presence): `LIVE fixed-clock calls: 0`.**
>
> **DO NOT let this section stop you wiring the seen-gate. It no longer blocks anything.**
>
> *I am striking my own blocker the hour it died, because leaving it would have made this file the
> very thing the batch was about: **a durable, authoritative-looking record of something that is no
> longer true, positioned exactly where the next person will believe it** (Standard 90 — the leader
> found the same shape in a stale `[working]` lock on their own board). A dead blocker does not look
> like a bug. It looks like a colleague warning you.*
>
> **The one thing below that is STILL REQUIRED and is NOT satisfied: the clock ban is still scoped to
> `TIER1_NET_SUITES` only. Extend it to every net the runner executes (see "MAKE IT MECHANICAL"). The
> instance was fixed; the class was not.**

## 🚧 BLOCKING MERGE GATE (HISTORICAL — satisfied, see above) — the seen-gate must not be wired yet
*(Added by worker-8, 2026-07-14. The reviewer recorded this gate in a MERGE MESSAGE on the tip.
A merge message is not a gate — it is a rule someone has to REMEMBER, and it would have been
remembered by nobody at the moment it mattered: the moment this task wires the net in.)*

**The training-range visibility net ("seen-gate", staged @ `85e4519`) carries two FIXED SLEEPS on
which its verdicts ride:**
```
:76   await sleep(250)     after the ARM B teleport   <- ARM B's verdict rides on it
:127  setTimeout(1200)     before the ARM A read      <- ARM A's verdict rides on it
```
**On a slow box the teleport has not landed when the measurement is taken, and the net prints:**
```
FAIL  NEGATIVE CONTROL: THE GATE IS BLIND. It reports 7 targets visible FROM THE WALL.
```
**— about a gate that is FINE.** That is the loudest false red a suite can emit: *our own gate is
blind.* **Wire it as-is and a loaded box makes `npm test` announce that it cannot be trusted — which
is exactly how a crew learns to ignore its suite.**

### THE GATE, AND IT IS NOT ADVISORY
**DO NOT add the seen-gate to any runner array until BOTH clocks are polls:**
```
ARM B:  poll until camXZ == WALL_SPAWN, then measure.   Timeout -> exit 2 BLOCKED. NEVER a RED.
ARM A:  poll until the camera tracks the player.        Timeout -> exit 2 BLOCKED. NEVER a RED.
```
**"The teleport did not take" and "the gate is blind" are OPPOSITE CLAIMS, and that net cannot tell
them apart** — it already reads `camXZ` and PRINTS `(0, -5)` in its own failure, then blames itself.
It has the evidence and never checks it.

### AND MAKE IT MECHANICAL, NOT REMEMBERED — this is the part that belongs to THIS task
**The reviewer's gate is currently a sentence in a merge message. Do not let that be the enforcement.**
`validate.js` already has `checkTier1NetClockPurity()`, but it is scoped to `TIER1_NET_SUITES` only.
**Extend the clock ban to EVERY net the runner executes:** a literal-ms `sleep(<n>)` / `setTimeout(…, <n>)`
in any wired net file is a HARD FAILURE (`tests/harness-server.js` is the sole exemption — it owns the
one legitimate timer, in `waitFor`). Paren-scan, never a line-grep: a hardened multi-line call must PASS.

**Then this gate cannot be forgotten, because the suite refuses to wire a net that violates it.**
*A rule nobody CAN violate beats a rule everybody must REMEMBER — and four of us wrote a fixed sleep
last night while quoting Standard 24 at each other.*

---

## NEXT STEP (approved by the leader, NOT BUILT — do this first, next session)

### The runner must cross-check each net's HEADER DECLARATION against the registry, and HARD-FAIL on disagreement.

worker-3's nets now declare their own disposition on disk, in the file header:

```
RUNNER: auto | manual        launches Chrome: YES | NO
```

**Today nothing compares that declaration to `NET_REGISTRY`.** They are two sources of truth for the
same fact, and they can disagree silently. A net whose header says `manual` while the registry has it
`WIRED` is a landmine with a warning label on it — the label is not wired to anything.

**Implement:** `checkNetHeaderMatchesRegistry()`, alongside the orphan gate.

- header `RUNNER: manual` + registry `{tier: N}` (WIRED)  → **HARD FAIL**
- header `RUNNER: auto`   + registry `{exempt: ...}`      → **HARD FAIL** (it asked to be run and isn't)
- header `launches Chrome: YES` + registry WIRED          → **HARD FAIL** (nothing automatic may open the
  operator's browser — that is the bug that ended the 2026-07-14 session)
- no header at all on a net file                          → **HARD FAIL** (a net that declares nothing is
  indistinguishable from a net nobody read — same rule as a missing COVERAGE line)

**Why it matters (Std 114/118, and it was one respawn from firing):** worker-3's `auto` declaration was
TRUE only on the precondition that the shared launcher stops reaching for real Chrome — and **that
precondition lived in a hub message, which dies with the session, while the declaration lived in a file,
which does not.** The runner wires from DISK. A fresh session would have read `auto` off the header and
done the precise thing that ended the last session.

> **A declaration the runner does not read is a comment. Make it a gate, and the violation becomes
> unwritable rather than merely discouraged.**

**Prerequisite:** the header convention only exists on `worker-3/task-087-rail` today. It lands on
integration with the 087 merge — at which point it is also the moment to wire the two nets I could not
wire before, in the same commit:

- `tools/verify-facing-unit-seam.js` → tier 2 (`RUNNER: auto`, opens no browser — the disposition the
  registry wants).
- `tools/verify-spawn-facing.js` → promote out of EXEMPT. It calls the shared `launchGameBrowser`, so
  since `3d1b52e` it opens **bundled Chromium, not the operator's Chrome** (measured: peak real-Chrome
  processes 0 across a full suite run). The leader's original reason for exempting it — "it needs Chrome"
  — is now stale. **Re-derive it before trusting it; an exemption is a claim, and it rots like any other.**

**BOTH GREENS OR 087 DOES NOT MERGE, and the aim gate must be run ON 087'S TREE.** A green from any other
tree is a correct answer to a question nobody asked.
