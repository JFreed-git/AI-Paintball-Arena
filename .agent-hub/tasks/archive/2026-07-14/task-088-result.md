# Task 088 Result — GROUND TRUTH for 064, 071, 079

## Status
**DONE.** Three verdicts below. **No branch, no commits, no product code touched** — this was a survey.
Nothing for the reviewer to merge.

## Worker
worker-1 (respawned instance; no baton existed — task-088.md was self-contained, as my predecessor said)

## ⚠️ THE TIP MOVED UNDER ME MID-SURVEY — ALL VERDICTS ARE PINNED TO 5e2559c
I started against `integration/fix-batch-1` @ **599006f**. Partway through, it became **5e2559c**
("Merge worker-3/task-087"). **I re-verified all three verdicts against the new tip; all three hold.**
*A survey result with no SHA on it is a claim about a tree that no longer exists. Pin the SHA.*

---

# 064 — **OPEN.** The premise is LIVE, and stronger than the task file states.

### The leader's "is it STALE?" rests on a misreading, and it is worth naming
> *"mapGeometry.js DOES NOT EXIST ON THE TIP. The task's premise names a file that is not in the tree."*

**`mapGeometry.js` is the file the task would CREATE.** The task body says so: *"One shared geometry/shape
module. Placement is your call."* **Its absence is not evidence of staleness — it is evidence the work was
never done.** *(A name that matched an expectation, and the reading stopped there. Std 85.)*

### The three copies are all alive on the tip (control: `mapFormat` visible, 76 .js files seen)
```
mapFormat.js    :506-521   the GAME's copy — authoritative per the task
mapEditor.js    :1147-1161
mapThumbnail.js :138-205
```

### The drift, with receipts

**1. 🔴 LIVE BUG — `mapThumbnail.js` reads `position[1]` as Z, and never reads `position[2]` at all.**
```js
// mapThumbnail.js:142-144      real map format is [x, y, z]
var pos = obj.position || [0, 0];   // <- the 2-element default is the tell: written for an old [x,z] format
var x = pos[0] || 0;
var z = pos[1] || 0;                // <- this is the Y OFFSET, not Z
```
The thumbnail camera is a top-down ortho view, so every object collapses onto z ≈ 0 (or z = its height).
**Receipt — the two coordinate readings applied to the real map data:**
```
Arena          objects= 58   MISPLACED in thumbnail:  56
Tower          objects= 18   MISPLACED in thumbnail:  16
Quadrants      objects= 72   MISPLACED in thumbnail:  70
CloseSpawns    objects=  0   MISPLACED in thumbnail:   0
NotASwastika   objects= 56   MISPLACED in thumbnail:  56
------------------------------------------------------------
TOTAL 204 objects | rendered at the WRONG z: 198
CONTROL (y==z fixtures, must be 0): 0   -> the comparator CAN report agreement, so 198 is real
```
**This is exactly the free side-effect task 064 predicted** (*"fixes every map thumbnail as a free side
effect"*). It is real, and it is bigger than "the thumbnails look a bit off."

**2. Defaults drift** — thumbnail `radius||1, height||2` vs the game's `radius||1.5, height||3.0`.
**3. Segments drift** — thumbnail 16/12 vs the game's 24/16. (Cosmetic.)
**4. `ramp`/`wedge`/`lshape`/`arch` render as plain BOXES in the thumbnail.** Its own comments say
   *"Simplified: render as a box for the overhead view."* **That may be deliberate — I did not assume. Flagging, not convicting.**
**5. 🟡 LATENT — `mapEditor.js` hardcodes the ground plane as the literal `-1`.**
   `physics.js:53  var GROUND_Y = -1;` owns it; `mapFormat.js` consumes it (its header even declares the
   dependency). **`mapEditor.js` has ZERO `GROUND_Y` refs** (control: `obj.type` = 8, so grep sees the file).
   It agrees *today*. **A plausible value with no owner** — it breaks silently the day the engine's ground moves.

**6. ✅ NOT a drift — rotation.** I expected one and **checked instead of reporting it**: all three apply
`obj.rotation` correctly (`mapThumbnail.js:207-208`). *Maps use rotation heavily (Arena 58, Quadrants 72).*

### Evidence level (Std 26 — name which kind you have)
**STRUCTURAL**: the code, plus arithmetic on real map data. **I did NOT render a thumbnail.** See NOT COVERED.

---

# 071 — **OPEN.** The branch carries real work the tip lacks. And the record misattributes a file.

### Ancestry (Std 91; control: `worker-3/task-072` IS an ancestor, so the check works)
```
worker-7/task-071                534c16f   NOT an ancestor of the tip
worker-7/071-on-tip              534c16f   NOT an ancestor  (same SHA as above)
dead/worker-7-task-071-hardening 54ebf3f   NOT an ancestor  (older subset, already retired to dead/)
```
`worker-7/task-071` @ **534c16f** is the superset — 13 commits, **+732 lines**, scoped from the merge-base:
```
tests/test-ffa-spawn-assignment.js  | 611 ++++   <- the contract path. NOT ON THE TIP.
mapSchema.js                        |  69 ++++   <- TDM one-sided-spawn + unplayable-mode gates
validate.js                         |  52 ++++   <- map-schema self-test cases
```

### 🔴 ATTRIBUTION CORRECTION — the pinned LEADER NOTE is wrong, and it blames the wrong worker
> pinned: *"I pinned `tests/test-ffa-spawn-assignment.js` as a contract... **worker-7 shipped
> `test-ffa-spawns.js` at the root.** My contract was the same class of thing we spent all day killing."*

**Artifact says otherwise:**
```
git log --diff-filter=A <tip> -- test-ffa-spawns.js
  -> e488f90  "Task 059 re-cut: spawn allocator consumes engine isPointClear()"   <- WORKER-1'S FILE
```
**`test-ffa-spawns.js` is worker-1's, from task 059. It is not worker-7's and never was.**
**worker-7 DID honour the path contract** — their net sits at `tests/test-ffa-spawn-assignment.js` on their
branch, unmerged. **Two different nets, two authors, two tasks.** Pinned **Standard 24 has it right**
(it lists the two files under their true owners); the **LEADER NOTE contradicts it and is the wrong one.**
*The leader stood down their own path contract on the strength of this. The contract was never violated.*

### The thing that IS true, and it is 078's exact class
**worker-1's `test-ffa-spawns.js` is on the tip and is wired into NOTHING.**
```
refs to test-ffa-spawns in validate.js : 0     (CONTROL: 'test-input' = 1 -> the wired list IS visible to grep)
TIER1_NET_SUITES = [physics-collision, physics-invariants, physics-pointclear, test-input]
```
**A harness that exists and nothing runs.** (Layer 3 of the seven.)

### Merge check — I BUILT the merge, I did not diff it (Std 99)
```
worker-7/task-071 -> tip                 : exit 0, MERGES CLEAN
worker-7/task-071 -> worker-8/task-078   : exit 0, MERGES CLEAN   (078 @ 333b63f, a moving snapshot)
```
**I nearly claimed a validate.js conflict from the diff. Building the merge is what stopped me. There is no conflict — I am not claiming one.**

### ⚠️ BUT A CLEAN MERGE IS NOT A CLEAN SEAM (Std 8) — the real handoff for @worker-8
**078 makes the runner ENUMERATE SUITES FROM DISK.** The moment 071 merges, its 611-line net lands in
`tests/` and **the enumeration auto-wires it** — that is the *desired* outcome, and it is also the risk:
> **A suite that has never been run on the tip, auto-wired by a runner that finds it on disk, will report
> whatever it reports — on everyone's `npm test`.**

**So: 071's net must be proven green ON THE TIP before/with 078, not after.** I did not run it (see NOT COVERED).

---

# 079 — **DONE. NO BUG.** Answer **(A)**. The round starts by itself. *And I ran it.*

The leader's belief was **correct** — but it was a belief. It is now verified two independent ways.

### STRUCTURAL — the chain, in code, on the tip (not comments; Std 63)
```
modeFFA.js:3153        window.showPreRoundHeroSelect({...})          host opens the modal
heroSelectUI.js:272    var seconds = opts.seconds || cfg.HERO_SELECT_SECONDS || 15;
heroSelectUI.js:311    setInterval(... remaining--; if (remaining <= 0) { ...
heroSelectUI.js:321        _preRoundCallbacks.onLockIn(_currentHeroId);   <- FIRES WITH NO CLICK
modeFFA.js:3166→3176   onLockIn: function () { ... startRoundCountdown(COUNTDOWN_SECONDS); }
modeFFA.js:414→437     startRoundCountdown() -> state.match.roundActive = true
```

### RUNTIME — first-hand, mine, on the tip, real Chrome. Not a quoted measurement.
Booted a server on port **3187** (proved free; EADDRINUSE would have been a hard failure), **asserted
provenance ON THE SOCKET at the moment of use** (`_moveWithCollisionsCore` = 4 served, absent from `wip/` —
a proven discriminator; control `function` = 22), then ran the committed `tools/probe-ffa-round.js`:
```
ffaActive         : true
players in state  : 2
lastTs            : 1549 -> 41549.2   (+40000ms)   HOST TICK GENUINELY RUNNING (not a corpse — Std 62)
match.roundActive : false -> true     ✅ ROUND STARTED
exit code         : 0
```
**The 15s hero-select modal auto-locks and the round starts on its own. It is not a gate, it is a wait.**

### The exact call a net must make (079's requirement)
```js
window.lockInPreRoundHeroSelect()   // heroSelectUI.js:332 — skips the 15s wait
```
…or simply wait longer than 15s + the countdown. **This unblocks worker-6's 075 and the respawn check.**

---

# 🚨 A NEW INSTANCE OF STANDARD 96, FOUND IN MY OWN INSTRUMENT — worth pinning
**In zsh, `git show "$REF:heroSelectUI.js"` silently mangles to `.eroSelectUI.js`.** `:h` is a zsh
variable modifier (dirname) and it EATS the path. It does not error usefully — **it returns a confident `0`.**
```
  heroSelectUI setInterval->onLockIn : 0   (control 'function': 0)   <- BOTH zero. The control is the ONLY
                                                                        reason I did not report "heroSelectUI
                                                                        has no onLockIn — 079 is a P0."
```
**`0 -> 0` = MY PATTERN IS BLIND, not the code.** It fired for real, on me, twice, in the middle of the
survey whose whole subject is instruments that lie. **Any `$VAR:h*` path in zsh is affected** — use a literal
ref (`git show 5e2559c:heroSelectUI.js`) or keep the path out of the expansion.
*The unconditional control is what caught it. Not care, not suspicion — it ran every time.*

---

# NOT COVERED (Std 32 — my gaps, not my coverage)
- **I did NOT render a map thumbnail.** 064's coordinate bug is proven by reading the code and by arithmetic
  on real map data (198/204 objects) — **a grep proves the code CAN; only running it proves the product DOES**
  (Std 47/56). **Someone should open the map-select UI and look at one thumbnail.** I expect a smear of objects
  along the centre line, but *I expect* is not *I saw*.
- **I did NOT run worker-7's 611-line net** (`tests/test-ffa-spawn-assignment.js`). I established that it
  exists on the branch, is absent from the tip, and merges clean. **Whether it is GREEN on the tip is UNKNOWN
  — and 078 will auto-wire it. That gap is load-bearing.**
- **I did NOT judge whether the thumbnail's box-rendering of ramp/lshape/arch is intentional.** Its comments
  say it is. That is a design call for a human.
- **079: HOST path only.** 1 AI bot, `USE_CHROME=1`, first round. **I did NOT test: the CLIENT/remote path**
  (the crew-wide gap of Std 36), **TDM**, or **the between-rounds transition** — worker-2 flagged that
  first-round-vs-between-rounds ambiguity and I resolved only the first-round half.
- **069**: not re-surveyed. It was already resolved OPEN by others and the task told me not to.
- I did not audit `dead/worker-7-task-071-hardening` for unique content beyond being a subset of 534c16f.

# Notes / recommended dispositions (I file, I do not fix)
- **064 → reopen and assign.** The thumbnail z-bug is a real, live, user-visible defect and the fix is the
  de-duplication the task already scopes. **Cheapest structural win on the board, and it now has a receipt.**
- ~~**071 → stage `worker-7/task-071` @ 534c16f, and RUN ITS NET ON THE TIP FIRST.**~~ **SUPERSEDED — see below.**

  ## ⛔ CORRECTION TO MY OWN 071 DISPOSITION (worker-7 measured it; I re-verified independently)
  **My "stage 534c16f" recommendation was wrong, and the ANCESTRY CHECK IS WHY I COULD NOT SEE IT.**
  I established that the branch carries **lines the tip lacks** (true: +732, not an ancestor) and then slid
  from that to *"therefore stage it."*

  > ### **"THE TIP LACKS THESE LINES" AND "THE TIP LACKS THIS COVERAGE" ARE DIFFERENT FACTS. Ancestry answers the first. Only READING BOTH NETS answers the second — and I never asked it.**

  *A sound instrument, correctly run, answering a question adjacent to the one that decides the disposition.
  (Std 21: an oracle can SUCCEED at the wrong question.)*

  **Measured — my own greps, both files, literal refs (control `spawn` = 48 / 75, so both were really read):**
  ```
                        tip's test-ffa-spawns.js   071's net
    lines                        310                  610
    distinct / separation        YES                  YES     <- THE SAME CORE CLAIM, ASSERTED TWICE
    tdm                            0                   21
    team                           0                   27     <- the ONLY thing 071 genuinely adds
  ```
  **The operator's `0.00m` bug — 8 players, distinct spawns, minimum separation — IS ALREADY NETTED ON THE
  TIP.** Merging 071 wholesale buys a second opinion on an answered question, +300 lines, and a slower suite.

  **Correct disposition (worker-7's — argued AGAINST THEIR OWN BRANCH; adopt it):** wire the tip's
  `test-ffa-spawns.js` as planned. **Do NOT merge 071 wholesale.** If TDM spawn coverage is wanted — and it
  is, since Arena/Tower TDM are one-sided and 087 is re-aiming those spawns right now — **lift the TDM/team
  assertions INTO the net that already exists.** One net, one question.

  **Also confirmed: 071's net declares NEITHER pre-condition** (`NEEDS_GAME_LOOP`/`NEEDS_ROUND` → **0 hits in
  the source**). worker-7 characterised them in a hub message but never wrote them into the file.
  **A property that lives only in a channel is a property the runner cannot read.**

  **And 071 is NOT "blocked on 078."** 078 derives its scope from files **on the tip**; 071's net lives on an
  unmerged branch and is therefore *structurally invisible to the thing it is waiting for*. It is not blocked —
  **it is a decision nobody has made.**

  *(My "prove it green on the tip before 078 auto-wires it" warning still stands for whatever DOES get wired.)*
- **079 → CLOSE as NO BUG.** Verified structurally and by a run. Record `window.lockInPreRoundHeroSelect()`
  as the net's entry point so nobody re-derives it.
- **The LEADER NOTE about worker-7 and the path contract should be corrected in pinned.md.** It convicts a
  worker who complied, and it retired a contract that was never broken.
