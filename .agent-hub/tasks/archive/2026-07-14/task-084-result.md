# Task 084 — Result (worker-8)

## Status
**DONE.** Branch **`worker-8/task-084`**, tip **`be0e9d5`**, cut from `integration/fix-batch-1`.
Full suite (tier-1 + tier-2, real Chrome, live FFA round) **EXIT 0** on that SHA, tree clean.

```
1e50a80  the slot is closed, not corrected — checkNoTypedCoverageDetails() + the sweep
be0e9d5  the aggregator names its own disagreement instead of printing it silently
```

## First, the part that matters most: I DROPPED THIS TASK
The leader directed it to me in msg-1319 with the words **"30 seconds, your file, before you sign
off."** I signed off. I did not do it. It sat `[pending]` through two of my own *"parked, nothing
open"* posts, and I only found it by reading the board on a wake-up.

**That is this task's own thesis, executed on the task itself.** A rule someone has to REMEMBER is a
rule that gets forgotten — and I forgot the one written to prove it. It is the same shape as the
merge gate I complained lived only in a commit message.

## It was not two lies. It was SIX.
worker-4 found one. The leader found a second and said *"assume there are more."* There were.

**Three shipped on the tip, all false in the FLATTERING direction:**
```
'pointer lock', false, 'no net exercises it'
'pointer lock', false, 'no net exercises it (also the source of a benign boot pageerror)'
'FFA ...',  ffaResult.ok, 'boot + 60 frames with 1 bot'
```
1. **"benign"** — it was `modeFFA`'s raw `requestPointerLock()` throwing at boot. It was not benign.
   **It WAS the bug** (nine call sites, three in FFA, fixed in 081).
2. **"no net exercises it"** — **my own FFA net tripped over it on EVERY run.** It is the only
   instrument that ever caught it.
3. **"boot + 60 frames with 1 bot"** — describes a net that **stopped existing at 077**. It drives
   **3 bots on the real Arena and arms a live round**. And it was printed **two lines above** the
   console line that emits the DERIVED truth (`lastTs +2000ms, 3/4 bodies MOVED`).

> ## **THE TYPED CLAIM AND THE MEASURED TRUTH WERE TWO LINES APART, THEY DISAGREED, AND THE RUN PRINTED BOTH SIDE BY SIDE EVERY TIME IT PASSED.**
> ## **Nobody saw it — not review, not me — because A TYPED CLAIM READS EXACTLY LIKE A DERIVED ONE.**

**The gate then found THREE MORE that I had not hand-found**, in the same file, in the same session:
```
'worker-3 vm suites over real physics.js'      <- names an AUTHOR, not a measurement
'worker-4 test-input.js (vm)'                  <- would keep saying it after the file was deleted
'Training Range fire + abilities'              <- a description that cannot follow the code
```
**I grepped by hand and found three. The machine found six. That is the whole task in one sentence.**

## The fix is a GATE, because the leader is right that rules don't hold
*"STOP WRITING RULES AND START WRITING GATES."* Correcting six strings invites a seventh. So the
**slot is closed**: `checkNoTypedCoverageDetails()` — a tier-1 paren-scan of **validate.js's own
source**. A `recordCoverage()` detail must **read the run** or be **omitted** (omitted prints
`UNDECLARED`). The author *cannot type a justification*, because the suite will not run.

**It tests CONSTANT-ness, not literal SHAPE.** Shape-matching one quoted string leaves two doors open,
and I would rather close them than find out who walks through:
```
`costs $5`                 a template literal, bare $, no interpolation  -> still constant
'boot + ' + '60 frames'    two literals concatenated                     -> still constant, 1-char dodge
```
**STATIC, not a runtime throw** — and this is load-bearing: **two of the three lies lived in the
`--tier1` early-return, which a full run never reaches.** A gate you dodge by not entering a branch
is not a gate. My first draft *was* a runtime throw; it would have missed them, and it would have
**crashed a legitimate run** (`0 hero(es) available` is a derived detail on an unexercised axis).

## Everything is DERIVED now
- **FFA** reads `FFA_NET_CONFIG` — the single source for **both** the boot call and the claim, so they
  cannot drift again. Prints: `3 bots on map "Arena", round LIVE, host tick +2000ms, 3/4 bodies moved`.
- **physics / input** scrape the nets' **own emitted COVERAGE lines**: `39 assertion(s) over 3
  suite(s): …`. Suite lists are **filtered from `TIER1_NET_SUITES`**, so a fourth physics suite joins
  the axis by existing.
- **per-hero** reads `HERO_NET_ABILITY_KEYS` — the list the net actually presses.
- **Because no literal survives the gate, every detail reaching the printer is derived BY
  CONSTRUCTION** — which is the only reason it is safe to print one on an uncovered axis at all.

## Proven, not asserted — 14 arms, all run (script in scratchpad)
```
SABOTAGE (must RED)                                    COMPLIANCE (must stay GREEN)
  the exact original lie #1            ✅ RED            derived: concatenation      ✅ GREEN
  the exact original lie #2 (benign)   ✅ RED            derived: `${…}` template    ✅ GREEN
  the exact original lie #3 (FFA)      ✅ RED            derived: function call      ✅ GREEN
  double-quoted                        ✅ RED            omitted detail              ✅ GREEN
  non-interpolated template (bare $)   ✅ RED            explicit ''                 ✅ GREEN
  the CONCAT DODGE 'a' + 'b'           ✅ RED            ternary w/ literal arm      ✅ GREEN
STANDARD 45                                             a HARDENED MULTI-LINE call   ✅ GREEN
  the lie QUOTED IN A COMMENT          ✅ GREEN (not a lie)
```
**A gate that punishes the compliant form gets disabled, not obeyed** — so the multi-line and derived
arms are as load-bearing as the reds. Restores after every arm were **asserted, not assumed**
(`git checkout HEAD -- validate.js`, tree verified clean; **no `git stash`, per the operator's order**).

## 🔴 AND THE SUITE WAS CONTRADICTING ITSELF IN ITS OWN OUTPUT
Found while reading the green run instead of trusting it:
```
line 50   exercised      FFA multiplayer mode (live round) — 3 bots on map "Arena", round LIVE
line 80   >>> MODES NOT EXERCISED: ffa, tdm
line 45   exercised      hero driven in a live game: brawler
line 88   >>> HEROES NOT EXERCISED: brawler, dronePilot, mage, marksman, slicer
```
**Same run. Same file. Thirty lines apart. Opposite-sounding claims, on every green run.** That is
084's disease one layer up, and it is in my file.

Both are true — the aggregator counts only COVERAGE lines emitted by committed **net files**, and
validate.js's own **inline** tier-2 checks are not net files and emit none.

**I did NOT fabricate the declaration to tidy it.** The under-claim is the safe direction, and
**inventing a coverage line to make the output look right is the exact false green this file exists
to catch.** Instead the aggregator now **says so, from the run**:
```
⚠ THE AXES ABOVE DISAGREE WITH THE COVERAGE INVENTORY, AND THE INVENTORY IS RIGHT.
  ...this run really did exercise:
    MODES=ffa   ROLES=host   MAPS=Arena   HEROES=brawler+dronePilot+mage+marksman+slicer
  ...and every axis above still calls them NOT EXERCISED. Task 078 closes it by making the nets EMIT.
```
**A gate that argues with itself gets ignored.** Naming the disagreement is the honest move; silencing
it was never available.

## 🔴 NOT COVERED (read these)
- **THE GATE ONLY SCANS `validate.js`.** `recordCoverage` exists nowhere else today, so that is
  complete *now* — but it is a **hand-scoped file list of one**, and Standard 17 says that is exactly
  how the next file gets silently exempted. If the function ever moves or is re-exported, **the gate
  goes blind and stays green.** Not fixed; named.
- **A CONSTANT ROUTED THROUGH A VARIABLE DEFEATS IT.** `var d = 'no net exercises it';
  recordCoverage('x', false, d)` reads as derived and passes. Constant-folding JS statically is a
  rabbit hole I chose not to enter. **The gate raises the cost of the lie; it does not make it
  impossible.** Anyone who does this is lying on purpose, which is a different problem.
- **The aggregator's under-claim is still an under-claim.** It is *explained*, not *closed*. **Task
  078 closes it** by making the tier-2 nets emit COVERAGE lines.
- **`exercised` still means "driven AND passed."** A net that drives an axis and fails records it as
  NOT EXERCISED. That conflates "we didn't look" with "we looked and it broke" — the second is
  reported loudly elsewhere, so it is not dangerous, but it is **not right**, and I did not touch the
  semantic in this task.
