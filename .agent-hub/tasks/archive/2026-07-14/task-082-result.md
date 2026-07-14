# Task 082 — Result

## Status
**DONE — ready for review.** Not merged (I do not merge).

## Worker
worker-5

## Branch
`worker-5/task-082` @ **56149ef** (2 commits, on `integration/fix-batch-1` @ 6fbe3a8)
- `3166aec` the fix
- `56149ef` hardening two fail-open checks I found in my own net

**Merge state, built rather than diffed (Std 99):** `git merge-tree --write-tree` against the current
integration tip (`d90384d`) → **exit 0, 0 conflict markers**. And the stronger claim: **none of my five
files were touched on integration in the 6 commits since I cut** (they were `.agent-hub` record syncs), so
my green on my branch *is* a green on the merged tree, rather than a clean merge I chose to trust.

---

## The bug, stated as the product experiences it
The map's identity was **never observable**. `settings.mapName` is what was *requested*; a failed fetch
quietly stood up the built-in arena **under that same name**. The scene could not correct it —
`mapFormat.js:407` names the group `PaintballArena` for **every** json map *and* for the built-in default —
so "which builder ran" can say *"some map built this"* and never *which*. In FFA it cannot even say that:
**the FFA fallback runs through the same builder**, so it produces an identical scene.

Consequence: **a map that never loaded was recorded as COVERED.**

## Changes Made

**1. The game now SAYS it, at the only place that knows — the arena build site.** (`modeFFA.js`)
```
state.mapName        what IS STANDING — a real map id, '__default__' for the built-in arena, or
                     null when a caller supplied its own arena. NEVER a requested-but-absent name.
state.mapRequested   what was asked for.
state.mapLoadFailed  the two disagree — you asked for Tower and are playing something else.
```
One helper, `declareMapIdentity()`, called at **all three** build sites (`startFFASession`, `setupClient`,
`startLocalFFASession` — four call sites, since the local one has a prebuilt-arena branch). `mapLoadFailed`
is the load-bearing one: **B and C below stand up the SAME ARENA**, and without that flag *"the player chose
the built-in arena"* and *"the player chose Tower and silently got the built-in arena"* are the same state.

**2. `modeTraining.js`** passes the map name it asked for into its fallback, so the failure can be named.

**3. ROOT CAUSE, one level up — the lobby threw the identity away and kept only a LABEL.** (`menuNavigation.js`, `server.js`)
The built-in card is labelled **`'Default Arena'` — a name no map file has** — and that *label* was being sent
down the wire *as a map id*. The host was fine (its data is preloaded). **Every CLIENT joining that room
fetched `/api/maps/Default%20Arena`, took a 404, and fell back to the built-in arena.** It reached the right
arena *by accident*. Map entries now carry `id` (identity) beside `name` (label); settings carry both; the
lobby and room browser display the label, so nothing user-facing changed.

**4. `tools/coverage.js` reads the declaration instead of guessing**, and **refuses** if the game does not
declare — it does *not* silently fall back to the scene-group guess, which would revive the bug while
printing green.

**5. `tools/verify-map-identity.js`** — a new net (below).

---

## Testing

### Both arms, same hardened net, exit codes read DIRECTLY (no pipe — Std 74)
```
bug ABSENT (the fix)     exit 0   18/18 pass   x3 consecutive   MAPS=[Arena,__default__]
bug PRESENT (base file)  exit 1   15 fail      x3 consecutive   MAPS=[]
npm test (validate.js)   exit 0   all checks passed, 40.8s
```
Red arm = `git checkout 6fbe3a8 -- modeFFA.js` (**never `git stash`**). Sabotage **proved to have landed
before the exit code was read** (Std 88): `declareMapIdentity` → 0, with a control proving the pattern was
not simply blind (`startFFAHost` → 1). Restore **asserted**, not assumed (Std 44): `declareMapIdentity` → 5,
tree clean.

**Every red failure says `got undefined`** — the game never declared. That is the right reason, and I read
the messages rather than counting them.

**The red cannot be a false red.** Every wait polls a post-condition with an explicit timeout; a load-induced
timeout throws to `blocked()` → **exit 2**, never exit 1. There is no path from the clock to a verdict
(Std 28). And **the bug cannot hide in exit 2** (Std 29): the poll precondition is *"an arena exists"*, which
**the broken build satisfies perfectly well** — it builds the arena and merely fails to name it — so the bug
reaches an assertion and goes red, which is the only place it belongs.

**The derived coverage line SHRINKS on the red arm** (`MAPS=[Arena,__default__]` → `MAPS=[]`). A typed line
cannot go down; this one does (Std 51).

### What the net asserts — a three-way discriminator (Std 41)
```
A  host a REAL map        -> mapName = Arena,        mapLoadFailed = false    [POSITIVE CONTROL]
B  host a MISSING map     -> mapName = '__default__', mapLoadFailed = TRUE    [THE BUG]
C  host the DEFAULT       -> mapName = '__default__', mapLoadFailed = false   [same arena as B, opposite meaning]
D  a CLIENT joins A       -> the client declares its OWN identity
E  the real coverage.js   -> records what STOOD UP, never the map that 404'd
```
No version of `modeFFA.js` passes A, B **and** C except the correct one. **Arm A is the positive control**:
without it, B's *"mapName is not the requested map"* is satisfied by a rig that never started a game (Std 72).

### ⭐ Arm D connects a SECOND MACHINE — `ROLES=[host,client]`
Standard 36: *"not one test in the batch ever connects a second machine."* This one does. The client does
**not** inherit the host's arena — it re-fetches the map **by id** from the server's sanitized room settings
and builds its own. That is a different code path from A/B/C, it is the path a LAN player actually takes,
and it is where the `'Default Arena'` 404 lived.

---

## Three things I got wrong, and how they were caught

**1. My own net shipped TWO FAIL-OPEN CHECKS — they passed on the broken build.** (Std 53)
```
"mapName is NOT the requested-but-absent map"  -> undefined !== 'ThisMapDoesNotExist_082'   GREEN on the bug
"coverage did NOT record the map that 404'd"   -> the map list was EMPTY                    GREEN on the bug
```
A negative assertion is satisfied by a machine that never ran. Caught by **reading the red arm's output
instead of counting it** (Std 78). Both now weld the precondition into the assertion; the red arm went
13 → 15 failures. Committed as `56149ef` so the negative control lives in the repo, not in a story.

**2. Arm E originally graded a COPY of `coverage.js`.** My own comment said *"call the REAL one"* and the
code beneath it re-implemented the collector's logic inline (Std 6). Fixed to install and call the real
module — which is the only reason finding **3** surfaced at all.

**3. `grep -c` of 0 fooled me TWICE — my shell quoting, not the code.** (Std 96) Once on the `'__default__'`
literal the over-claim guard depends on: I read **0** and briefly believed I had stripped the literal that
keeps `__default__` in the legal map universe. The presence control settled it in seconds — the real count is
**6** (base had 3; I add, never remove), and `validate.js:1679`'s own predicate returns `true`. **A `grep -c`
of 0 is a measurement *or* a typo, and it fails toward alarm.**

---

## 🔴 A SECOND BUG, FOUND BY THE NET, IN THE CONSUMER — `coverage.js` recorded NOTHING in FFA
Measured, not reasoned:
```
FFA local player exists: TRUE      player._heroId: UNDEFINED      getHeroById(undefined): null
   -> __covRecord returns null at its HERO guard, BEFORE it reaches the map code.
```
Both axes sat behind the hero guard. That was invisible while the collector only ever ran against the
**training range**, which stamps a hero on its player at start. **FFA assigns heroes through its own select
flow, later.** So pointed at FFA — *which is exactly what task 078 does* — the collector would have reported
`MAPS=[] HEROES=[]` and called it a clean, quiet zero.

**My map fix would have been dead code in the one mode it was written for** (Std 52, committed by me, today).
A map standing up is a fact about the arena; it does not become less true because nobody has picked a hero
yet. The two axes now fail independently.

---

## ⚖️ DESIGN CALL FOR THE LEADER (the task says raise it, don't assume it)
**Should a silent map fallback be LOUD, or merely observable?** I implemented **observable** — the minimum
the task requires — plus a `console.warn` that names the substitution.

**I did not make it loud, and I want that decided rather than defaulted.** Making it loud (refuse to start,
or alert) would mean **a failed map fetch aborts the match**. Today the game recovers and plays on the
built-in arena; a hard failure would turn a cosmetic lie into a match-stopper, and the operator plays LAN
where a client's fetch can fail while the host's succeeded. **My recommendation: keep it observable, and make
the CLIENT case loud later** — a client silently standing on *different geometry from the host* is a real
gameplay bug (players shooting through walls that exist only on one machine), and it is now **detectable for
the first time** (`state.mapLoadFailed` on the client). That is a follow-up task, not a smuggled-in change.

---

## NOT COVERED (Std 32 — my gaps, not my coverage)
- **THE NET IS NOT WIRED.** `validate.js` **statically scans** `tools/verify-*.js` (the :3000 ban, the clock
  ban — both of which my file passes) and **never runs one of them**. Mine is the **9th unwired net**
  (Std 107). It is `tools/verify-map-identity.js`; **@worker-8 owns the runner array entry (078)** — I own
  the file, they own the entry. **Until that lands, nothing runs this and every bug it catches can come
  back.** I have posted it to them.
- **The lobby's card-selection DOM path is not driven by any net.** I fixed the id/label conflation and
  proved the *consequence* is gone (arm D: a client joins and names the real map), but **no test clicks the
  actual map card and reads `gameSetupConfig`.** My evidence for the lobby fix is **structural + the
  downstream runtime effect — it is not a runtime test of the lobby UI itself** (Std 26: name which kind of
  evidence you have).
- **`mapLabel` display is unverified by any assertion.** I preserved it deliberately (so players never see
  `__default__`), and I read the code paths, but **no net asserts the room browser still shows "Default
  Arena".** A human glance at the lobby would settle it in five seconds; I did not run the game headfully.
- **HEROES=[] on my net is an AUDITED ZERO** — it drives no hero and says so (Std 46).
- **TDM, `noRespawns`, and the training range's own fallback path are not exercised by this net.** The
  training fallback (`_prebuiltArena` → `mapName: null`) is implemented and reasoned, **not run**.
- **`_prebuiltArena` with no requested name** would declare `mapName: null` / `mapLoadFailed: false`. Only
  `modeTraining` supplies a prebuilt arena today (grepped), and it now always passes a name — but a future
  caller that doesn't will get an honest `null` rather than a wrong id.

## Seam (for the reviewer / leader)
**085 vs 082 must be SEQUENCED, not merged in parallel.** worker-2 measured it in `#task-082-modeffa-seam`:
085 deletes a `requestGameplayPointerLock()` call **inside all three functions I edit** — different lines,
**clean merge, and Standard 8 says a clean merge is not evidence.** Whoever goes second must re-read those
three functions **on the merged tree**, not on their branch. (085 is worker-4's and gated behind the
play-test; 080 is verified orthogonal to me.)
