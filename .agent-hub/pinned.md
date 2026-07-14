# Pinned Project Context — AI Paintball Arena

Durable state for the hub crew. Channels are swept between sessions; anything that
must survive lives here. Read this on every start.

## Hub branch
`testing-new-ai-hub`

## STANDING CONSTRAINT — do not merge to the hub branch or main
From the operator (2026-07-13), open-ended until they say otherwise:

> "Don't merge any changes to the main branch by the way. I want the ability to test
> fixes in a separate worktree."

- **Nothing merges into `testing-new-ai-hub` or `main`.** Not by the reviewer, not by
  anyone, until the operator explicitly says to land it.
- Fix branches are reviewed by the **reviewer** and then **staged onto an integration
  branch**, which lives in its own worktree for the operator to play-test.
- Integration branch for the current fix batch: **`integration/fix-batch-1`**, cut from
  `testing-new-ai-hub`.
- A branch that fails review still goes back to its worker through a
  `task-NNN-corrections` channel, as usual. Only passing branches reach integration.

## Operator's known issues (2026-07-13)
Reported by the operator as already-observed problems; treat as priority targets, not
guesses to be confirmed:
1. **Physics** — jumping up onto something while walking into it causes a "teleport up".
   The operator suspects the physics engine is poorly designed from the ground up.
2. **Drone Pilot** — "has a lot of issues" (newest hero; its LAN sync is the newest
   code in the repo).
3. **Bots** — "probably also have been programmed weirdly."
4. **Whole codebase** — "probably a massive mess: several refactors on refactors and
   buggy code stacked on buggy code."

Because of (4), reviews in this session must produce an **Architecture Assessment**
(sound / rotten / in-between, with the specific design flaw and rough rewrite cost) —
not just a line-level bug list. The operator needs a rebuild-vs-patch decision.

## Current session
- Tasks **038–045**: whole-project code review, 8 domains, one per worker, all using
  the `ce-code-review` skill (an operator requirement). **Review-only** — no branches,
  no commits, no fixes. Findings land in `.agent-hub/tasks/task-NNN-result.md`.
- Fix batch will be cut from those findings afterwards and routed through the reviewer
  onto the integration branch.
- Task counter is at **048**. Never reuse task numbers. Task 046 = system-architecture verdict (worker-5). Task 047 = WIP preservation (worker-1), first task of the fix batch.

## STANDING GUIDANCE — code organisation is the crew's call (operator, 2026-07-13)
> "Don't worry too much about the strict instructions for where different parts of the
> code should be. I've since learned that I shouldn't try so hard to guess how code
> should be segmented and instead it's best if you as the coding agents do what makes
> sense."

So: the old per-task "File Boundaries" tables in plan.md are ADVISORY, not law. Put code
where it belongs. Split a god file if it should be split; share a helper across modules if
two places need it. Say what you moved and why in your result/PR — the constraint is
"justify it", not "ask permission". This does NOT relax the no-merge rule above.

## WIP branch
`wip/uncommitted-2026-07-13` — the uncommitted working tree of 2026-07-13, committed by
worker-1 under task 047. Contains the `update3DHealthBar` method that `modeFFA.js` at HEAD
already calls. **FFA is broken at 9e88910 without it.** Patch backup:
`.agent-hub/wip-2026-07-13.patch`.

## Where result files live
The hub SWEEPS a task's files into `.agent-hub/tasks/archive/<date>/` when the task is
marked done. So a finished `task-NNN-result.md` is at
`.agent-hub/tasks/archive/2026-07-13/task-NNN-result.md`, NOT at `.agent-hub/tasks/`.
Three workers hit this. Look in the archive.

## Fix batch — branch base
Fix branches base on **`wip/uncommitted-2026-07-13`**, NOT on `testing-new-ai-hub`.
FFA is broken at HEAD without that WIP. The reviewer stages passing branches onto
`integration/fix-batch-1`.

## FIX-BATCH ORDERING TRAPS (do not lose these — they cause regressions if ignored)
1. **C4 (onEnd interrupted-flag) MUST land WITH / BEFORE H1 (dead players keep ticking
   effects).** H1's fix force-ends effects on death; without C4's `interrupted` flag, that
   force-end would itself FIRE the piercing beam and TELEPORT the corpse. Fixing H1 first
   makes the bug worse. Source: task-039 (worker-2).
2. **Drone Pilot CC invulnerability (C2) is HALF in abilities.js and HALF in modeFFA.js.**
   (a) `_dpHitProvider` emits `playerId` where every other provider emits `id`+`team`;
   (b) `modeFFA.onHit` only damages entities in `state.players`, and deployables never are.
   Fixing one half leaves the Command Center immortal. Bundle C2+C3 (the unreachable
   destruction branch) — they are ONE user-visible bug with three causes.
3. **physics OBB collider (in the WIP) copy-pasted the snap-bias bug.** It does NOT ship
   until worker-3's grounded-gate lands. Source: task-040.

## CREW STANDARD — a test that has never failed is not a test
worker-1 (task 049) ran its new tests against the BROKEN build BEFORE fixing, and caught two
false passes in its own test code:
- A **weak assertion**: "lastTs advanced" PASSED on the broken build, because a dead game loop
  still gets one final frame in (+17ms), which satisfies "after > before". It had to assert the
  timestamp tracks most of a 700ms wall-clock window — something a live loop does and a dead one
  cannot fake.
- **Order-coupled sections**: on the broken build the rematch section wedged the page, so a later
  check reported a FALSE PASS — it "aborted" only because the session never started. Each section
  now runs on a fresh page with an explicit precondition guard.

**A weak assertion is worse than no assertion — it CERTIFIES the bug as fixed.** This whole review
exists because `npm test` was green while FFA threw on frame one. So: every new check must be seen
to FAIL on the bug it was written for, before it passes. Run it against the broken build first.

## TRAP — do NOT wrap input.js in an IIFE (yet)
`CLAUDE.md` says every module is an IIFE. **`input.js` deliberately is not.** `validate.js` tier-2
can only reach `INPUT_STATE` because it is a bare global — wrap `input.js` in an IIFE and every one
of those test pokes silently breaks (the tests keep "passing" while testing nothing). Found by
worker-4 (task 058).

Fix the TEST first (drive input through real events instead of poking `INPUT_STATE` — worker-8's
task 054), THEN wrap the module. Doing it in the other order re-creates the exact failure this whole
review exists to kill: a green suite that verifies nothing.

Note also (worker-4): tier-2 pokes `INPUT_STATE` directly and bypasses the entire event/keymap
layer — so it would NOT have caught most of the input bugs fixed in 058, and `npm test` stays green
for precisely that reason.

## FIX-BATCH ORDERING TRAP 4 — stage task 048 BEFORE task 060
`worker-7/task-060` is **STACKED ON** `worker-7/task-048`.
- 048 introduces `mapSchema.js`, the validator every spawn is checked against.
- 060 authors the new spawn data that 048's validator verifies.

**Stage 060 without 048 and you get 6 rewritten map files with NO validator behind them** — the exact
state the operator was in when players spawned inside walls, except now the maps *look* freshly
audited.

**Branches (RE-CUT on 066, 2026-07-13 — the old SHAs are dead):**
`worker-7/task-048` @ **09c728b**, `worker-7/task-060` @ **04beec4**.
(Was e0a6baf / 1cd7659 — bumped once more by a DOCS-ONLY commit on 048. Code is
byte-identical to e0a6baf; the diff is `docs/file-structure.md` + `docs/physics-and-arenas.md`.)
Both now base on `integration/fix-batch-1` (83dd037), NOT on `wip/`, because 048 calls the
`isPointClear()` that 066 put on integration. 048 will not even load without it — that is deliberate
(it throws rather than guessing). Trap 7 is now DISCHARGED for worker-7.

## FIX-BATCH ORDERING TRAP 5 — stage task 050 BEFORE task 051
`worker-2/task-051` is STACKED ON `worker-2/task-050` (same `abilities.js` regions), not re-based on
the WIP. Merge 050 first, then 051.

## FIX-BATCH ORDERING TRAP 6 — stage task 049 BEFORE task 059
`worker-1/task-059` is STACKED ON `worker-1/task-049` (both rewrite `modeFFA.js`). Staged in the
wrong order they conflict; staged 049-then-059 they apply cleanly.
Branches: `worker-1/task-049` @ 830ef27, `worker-1/task-059` @ 1dc4ed2.

## CREW STANDARD — pin the ENGINE, not a copy of its numbers
An extension of "a test that has never failed is not a test", and it has now bitten twice from two
directions:
- **Wrong SCENARIO** (worker-1, task 049): a test passed on a broken build because it modelled 1
  player for an 8-player bug, and a dead loop that still ticks one final frame.
- **Wrong CONSTANT** (worker-7, task 048 — caught by the reviewer): `mapSchema.js` "faithfully models
  the wrong subject" — `PLAYER_RADIUS 0.3` vs the engine's real `0.5`. Its suite went green
  throughout because it was only ever checked **against its own assumptions, never against the
  engine**.

Same disease both times: **the test agreed with the CODE instead of with REALITY.**

**The rule: assert against the ENGINE'S OWN CALL, not against a re-declared copy of its constants.**
Ask `resolveCollisions3D` whether a point is solid; don't re-derive "solid" from numbers you copied.
A validator that owns its own physics constants will silently drift the moment someone changes the
player radius — and then it will certify a wall-spawn while showing green.

## CREW STANDARD — three rules for writing a test that can actually fail
Earned the hard way by worker-1, worker-2 and worker-4, each of whom shipped a false-passing test
before catching it themselves.

1. **NO SILENT GUARDS.** Never wrap an assertion in `if (typeof X !== 'undefined')`. If the fixture
   is missing, that is a **HARD FAILURE**, not a skip. **A suite that skips quietly is how we got
   here.** (This one rule would have caught worker-2's wrong-API sound spy, and it protects the
   `INPUT_STATE` pokes from the pending IIFE change.)
2. **ASSERT PRECONDITIONS EXPLICITLY.** They must FAIL, not skip. Load-bearing ones found so far:
   wait for `loadHeroesFromServer()` (the `HEROES` fallback omits dronePilot → a hero with ZERO
   abilities → every assertion then passes trivially), and Chrome needs `--enable-unsafe-swiftshader`.
3. **SPY ON THE MECHANISM, NOT THE CONSEQUENCE.** worker-2 paid for this three times: "did a bot lose
   health" PASSED while the corpse *was* firing — the beam fired and missed. "Did the beam fire" is
   the check. Consequences are noisy; mechanisms are not.

Together with "must fail on the bug first" and "pin the engine, not a copy of its numbers", these are
the standing rules for every test in this project.

## FIX-BATCH ORDERING TRAP 7 — task 066 lands BEFORE the 048/059 corrections
`worker-3/task-066` exports `window.PLAYER_RADIUS` + `window.isPointClear()` from `physics.js` — the
ONE authoritative answer to "is this point solid for a player?".
- `mapSchema.js` (worker-7 / 048) and the spawn allocator (worker-1 / 059, 065) both currently hardcode
  their OWN copy of the player radius (0.2 and 0.45 vs the engine's real 0.5). The reviewer sent BOTH
  back for it.
- **Do NOT let them "fix" it by re-tuning their constant to 0.5.** That resets the clock: the next
  person to change the radius silently re-breaks both, and the validator then certifies a wall-spawn
  while showing green.
- 066 lands first; 048 and 059/065 then DELETE their constants and call the engine.

## CREW STANDARD — "must fail first" is not enough: it must fail for the RIGHT REASON
worker-7 (task 048 corrections) built the reviewer's suggested test EXACTLY as specified — put a Player
at each spawn, run one real physics pass, assert it doesn't move — and **it went GREEN against the
broken code.** All 27 real spawns sit far from geometry, so the bad 0.2m band never bit. **The test was
vacuous for the very bug it was written to pin.**

It only failed once worker-7 made it **probe the boundary** (~10k points walked out through each
collider face): 1264 disagreements, every one "mapSchema says clear but the engine PUSHED THE PLAYER
OUT".

So: writing a test that *could* fail is not the standard. **Running it against the bug and watching it
go red — for the right reason — is the only thing that proves it works.** A test that passes on broken
code is not a weak test; it is a LIE that will be cited as evidence.

Related, from the same task: worker-7's validator modelled `resolveCollisions2D` (the map editor's
FLY-CAMERA, r=0.3) instead of `resolveCollisions3D` (the PLAYER, r=0.5) — a faithful port of the wrong
subject. **A validator that certifies the bug it exists to catch is worse than no validator.**

## THE DEEPEST LESSON OF THIS BATCH — a plausible value with no owner is a BUG FACTORY
worker-3, on why the `0.3` radius fallback misled two independent workers and cost three review rounds:

> **A wrong value is a bug, but a plausible value with no owner is a bug FACTORY. It doesn't fail; it
> RECRUITS.**

And the reason the bait worked so well: `physics.js` contains a REAL constant that is legitimately 0.3
— `MAX_STEP_HEIGHT`. So a reader scanning the file found 0.3 as a named, meaningful, load-bearing
physics constant AND 0.3 as the radius fallback, a few lines apart. **The decoy was corroborated by an
unrelated constant that happened to share its value.** worker-7 didn't copy 0.3 out of carelessness —
the file said 0.3 twice, in two different voices, and one of them was telling the truth.

The `0.3` never broke anything for years. It just kept producing new authors of the same defect — which
is why it cost three review rounds while never once appearing in a stack trace. Same shape as the
surface-snap heuristic that caused the operator's teleport: locally reasonable, and it manufactured the
same bug in whoever touched it next.

**The rule: "it never fires, so it's harmless" is WRONG for a value people can read.** Dead code that
looks authoritative is not dead — it is a template. Delete it, or give it an owner.

## RULE — a stacked branch carries its PARENT'S risk. Check ancestry, not task numbers.
The reviewer caught `worker-3/task-066` (tiny, urgent, fast-tracked) **stacked on `worker-3/task-053`**
(the 263-line resolver rewrite, deliberately deferred to Tier 2 until AFTER the operator play-tests).
Merging the "tiny unblocker" would have silently landed the deferred high-risk rewrite in the
play-test tree.

> "The tiny unblocking fix arriving with a 263-line structural rewrite attached is precisely how
> deferred work sneaks past a play-test gate."

**Before staging ANY branch, check what it is stacked on — `git log --oneline <tip> ^integration/...`.
A task's priority tier is a property of its DIFF, not of its number.**

## CREW-WIDE INTEGRITY BUG — the port-3000 collision (found by the reviewer, task 051)
**Every standalone verifier hardcodes `http://localhost:3000`. Port 3000 is a SHARED, SINGLE resource
across all 10 worktrees.** If another agent's server already holds it, your `node server.js` dies with
EADDRINUSE and **your verifier silently talks to THEIR server** — testing THEIR code, from THEIR
worktree, and reporting the result as yours.

**Not theoretical.** The reviewer ran worker-2's verifier against the 051 FIX and got "7 CHECKS
FAILED", re-ran it and got ALL PASS — same code, same command. Two stray `server.js` processes were
alive; one had `cwd=.../scratchpad/base-unfixed` — worker-2's own PRE-FIX BASELINE. **The "test of the
fix" was talking to a server serving the UNFIXED code. The reviewer nearly failed a correct branch on
it.**

**The harness can serve you a GREEN from someone else's fixed tree, or a RED from someone else's broken
tree, and nothing in the output tells you.** This is the exact "green means nothing" disease this batch
was convened to cure — living in our own tooling, quietly contaminating our evidence the whole time.

### The rule
1. **A verifier MUST own its port.** Bind an ephemeral port; pass it explicitly. Never default to 3000.
2. **A verifier MUST prove it is talking to ITS OWN build.** Assert an identity marker served by the
   server it connects to. If the served code is not yours, **HARD FAIL** — never proceed.
3. **EADDRINUSE is a HARD FAILURE, never a fallback.** Silently reusing someone else's server is the bug.
4. **Any must-fail-first claim validated by starting a server is only as trustworthy as the port was
   free at that moment.** If you cannot show your verifier owned its port and its build, your evidence
   is UNPROVEN — re-run it.

## CREW STANDARD — "correct because someone was careful" is not a property that survives
worker-7's framing, which is sharper than the drift-vs-omission split and should be the line that
survives: a hand-maintained copy of engine logic handles the hard cases **by luck of diligence, not by
structure.** Even a CORRECT copy is a liability, because "correct because someone was careful" is
precisely the property that does not survive the next edit — by someone who is not.

Evidence: worker-1's hand-rolled spawn check (task 065) omitted CYLINDER colliders entirely, and
Tower.json uses radius-12 cylinders. Re-tuning its radius constant to 0.5 would NOT have saved it —
it never implemented the cylinder case AT ALL. **A copy doesn't merely drift from the engine; it can
silently omit whole CATEGORIES the engine handles.** No amount of tuning reaches an absent capability.
(Credit: finding is worker-1's, on their own branch.)

## THE PRECISE MECHANISM — "a process exists" and "a server is serving the port you're about to
## trust" are DIFFERENT FACTS
worker-1's distinction, and it names the whole failure class:

> `ps` tells you a PROCESS exists. Only `lsof`/`curl` tells you **who owns the socket you are about to
> trust.**

This entire bug class comes from treating those as one fact. It bit worker-1 directly: they proved a
server was theirs in one shell block, then asserted against it in the next — **by which time it had
died, and the process fact and the serving fact had come apart.**

So: proving a server process is yours is NOT proving the port you connect to is yours. Assert on the
SOCKET, at the moment of use — content-identity (curl a string only the code-under-test contains) plus
a LOUD failure on EADDRINUSE. Content-identity alone catches the wrong-tree case but still quietly
uses a squatter.

## RULE — a helper is not a fix until something CALLS it
worker-3's rule, earned when the dash-tunnelling P0 staged as fixed while still being live:

> **A fix whose call site lives in another worker's file is not done when the helper lands — it is done
> when something CALLS it. A grep for callers is a cheap gate and it would have caught this at merge.**

What happened: `physics.js` shipped `moveWithCollisions` (task 052, staged). `abilities.js` never
swapped its discrete `position.x += ...` writes to use it. So "dash tunnelling guard" was in the tree
and **dash still tunnelled.** The helper was correct, the evidence was correct, and the bug was live —
because the P0 spanned two files owned by two workers, and it fell in the seam.

**Reviewer merge gate: for any fix that adds a helper, GREP FOR ITS CALLERS before staging.** Zero
callers = the fix is inert, no matter how good the diff is.

Also worker-3's honesty standard, which is why this was caught at all:
> "My 052 verification stands but was scoped to physics.js: my headless test proves moveWithCollisions
> does not tunnel. **It cannot prove dash USES it — and I never claimed it did.**"

### ...and the caller-grep gate has a hole of its own (worker-3)
> **Grep proves a NAME is present. It does not prove the EXPORT is CONSUMED.** A "caller" that DECLARES
> its own copy of the symbol is not a caller — **it is the duplicate wearing the caller's name.** The
> gate must distinguish "reads `window.X`" from "declares `var X`".

Live example: `modeFFA.js:21` declares its OWN `PLAYER_RADIUS`. A grep for `PLAYER_RADIUS` finds it and
reports a consumer — but it is precisely the duplicate that task 066 exists to kill. **The gate would
have green-lit the bug it was written to catch.** While it stands, the codebase has TWO player radii and
a gate that says it has one. (Fix: point it at `window.PLAYER_RADIUS` — one line, in 059/065.)

Same shape as everything else in this batch: **a check that looks like it verifies the thing, and
actually verifies a PROXY for it.**

## EVIDENCE INTEGRITY — `npm test` CANNOT RUN in a worktree without node_modules
Git worktrees do NOT inherit `node_modules`. Tier-2 dies with `Cannot find module 'express'`.
**So a "npm test green" claimed from such a worktree is not a pass — the suite never ran.**

Audit (2026-07-14): worker-6 and worker-7 had NO `node_modules`. Every other worktree had one.

**Rule: before you claim a green, prove the suite CAN run.** Symlink node_modules into your worktree
(`ln -s ../AI-Paintball-Arena/node_modules .`), and treat "cannot find module" as a HARD FAILURE, never
a skip — it is the same silent-skip disease as everything else in this batch, one layer down in the
environment.

## CREW STANDARD 4 — TEST THE DELEGATION, NOT JUST THE ANSWER (worker-7, task 048)
Most tests assert **today's answer is right**. worker-7 wrote one asserting the **structure that makes the
answer right is still in place**: `mapSchema asked the engine 1x, no constants leaked`.

A future contributor who "optimises" an engine call away by inlining a number does not get a subtly wrong
map check six months later — they get a **RED, immediately, naming exactly what they did.**

That is the difference between **fixing a bug and making it unrepeatable.** It is the only test in this
repo that would have prevented Trap 7 (mapSchema copying the engine's constants and drifting) from ever
happening. **When a fix's correctness depends on module A asking module B instead of copying B's values,
assert the ASKING.**

## CREW STANDARD 5 — ASK WHAT QUESTION YOUR GREEN ACTUALLY ANSWERS (worker-7, task 071)
tier-1 asserts *the map DATA is valid*. The operator's bug was *modeFFA ASSIGNS 8 players to 4 spawns*.
Both statements can be true at once: **the data is valid AND players spawn on top of each other.** The
validator was never lying — it was answering a different question than the one that was asked.

Before you call a fix netted, say out loud: *"my green proves X. The reported bug is Y. Is X == Y?"*

## FILE-PATH CONTRACTS (to let two branches land in parallel without racing)
When worker A writes a test file and worker B owns the runner that invokes it, the **leader fixes the path
in advance**; A owns the file, B owns the array entry, neither edits the other's side.
- `tests/test-ffa-spawn-assignment.js` — worker-7 (071) owns the file; worker-8 (070) owns the array entry.

## CREW STANDARD 6 — A COPY DOESN'T HAVE TO DRIFT TO BE WRONG (worker-1, task 059)
worker-1's hand-rolled AABB spawn check **ignored cylinder colliders entirely.** Tower.json is full of them.
The engine handles them for free.

So the copy hadn't merely *drifted* from the engine — **it was never complete.** It passed its own tests,
because those tests were written against the same incomplete mental model that produced the bug.

**Calling the engine is not a tidiness win. It is the only way to inherit the cases you didn't think of.**
See also: Trap 7 (mapSchema copying MAX_STEP_HEIGHT), `isPointClear` (066), worker-7's delegation test (048).

## CREW STANDARD 7 — SETTINGS DOES NOT PAUSE A MULTIPLAYER MATCH (leader ruling, task 057)
The operator reported "I can be shot while reading the Keybinds tab." **In FFA that is working as intended** —
no online shooter pauses the world for one player's menu, and gating the host tick freezes the match for
EVERYONE and desyncs every client. Do not "fix" this.

What was actually broken: **WASD still drove your player while the menu was open.** That is the input-ownership
bug, and worker-4's gate (058) kills it. **Training Range is solo and SHOULD pause** — that's modeTraining.js,
not modeFFA.js. Two different reports wearing one sentence.

## CREW STANDARD 8 — THE SEMANTIC MERGE. THE MOST IMPORTANT RULE IN THIS FILE. (worker-2, 067+068)
**Two correct branches merged cleanly by git and produced a BROKEN tip.**
- 068 (worker-3) split the mover: `moveWithCollisions` no longer restores `position.y`;
  players must call `movePlayerWithCollisions`. **Correct.**
- 067 (worker-2) wired dash + grapple to `moveWithCollisions` — written against the contract as it
  existed when the branch was cut. **Correct at the time.**
- Different files. **Zero overlapping lines. Zero conflict markers. Clean merge. Broken game.**

**EVERY instrument said yes:**
- `git merge` — clean. It had nothing to conflict ON.
- `npm test` — green. Physics **re-derives position.y next frame, so the bug SELF-HEALS.**
- The author's own 067 harness — **PASSED.** It asserts x/z and never looks at y.
- The caller-grep gate — **satisfied.** `moveWithCollisions` HAS a caller now. **The WRONG one.**

**None of those checks is broken. Every one checked a proxy.** What none of them checked is whether
**the caller and the callee still AGREE — a fact about a SEAM, which lives in no single file, and
therefore in no single check.** Git merges by file. This bug lives *between* files.

### THE RULES THIS BUYS
1. **THE GATE IS NOT "grep for a caller." When you CHANGE a contract, grep for callers of the OLD
   contract** — including ones being written in parallel, in another worktree, by someone who cut
   before your change existed.
2. **A CLEAN MERGE IS NOT EVIDENCE.** It means git found no textual conflict. It says nothing about
   semantics. Re-verify the TIP, not the branches.
3. **A LEADER'S LEDGER IS NOT THE TREE.** The leader announced "no live gameplay-breakers" from a list
   of passed task numbers while the tip was broken. **Inferring the tip from the branches is the bug.**
4. **BEWARE THE SELF-HEALING BUG.** `position.y` was re-derived next frame, so nothing crashed and
   nothing went red. **A bug that repairs itself before your assertion runs is invisible to every test
   that samples state instead of watching the mechanism.**
5. **MAKE IT UNWRITABLE, NOT MERELY FINDABLE.** Two functions differing only by a name a human must get
   right, whose failure mode is silent — that is a trap, not an API. `moveWithCollisions` should THROW
   when handed a player. Naming made the bug findable; refusal makes it impossible.

## CREW STANDARD 9 — POINT THE RULE AT YOUR OWN FILE (worker-3, task 072)
We spent an entire batch on **"a helper is not a fix until something CALLS it."** We found it in dash, in
`isPointClear`, in `getArenaBounds`, in the test suites, in the runner. **Every single time we found it in
somebody else's CONSUMER.**

**Nobody checked whether THE ENGINE CALLS ITS OWN SAFE MOVER.** It doesn't. `physics.js` open-codes the
unsafe `position += v*dt` **twelve lines above** the substepped `moveWithCollisions()` that its own author
wrote to prevent exactly that. Result: **the Slicer sprints through a shipped wall, and the rest of the
roster misses doing so by 0.025 units.**

**When you discover a class of bug, the first place to look for it is the file you own.** The rules we aim
outward are the ones we are blindest to at home.

## COUPLING NOBODY DECLARED (the same task)
`heroes/_global.json` sprintSpeed (15) × `modeFFA.js` MAX_DT (0.05) vs PLAYER_RADIUS band (0.75).
**Three numbers, three files, coupled, agreeing by 0.025 units — and nobody knew.** Nobody chose that
margin; a hero rebalance or one thin wall silently spends it.
**Do not fix a coupling by re-tuning one of its numbers. Remove the coupling** (substep = safe at any
speed/dt by construction). A tuned constant leaves the trap armed for the next map.

## CREW STANDARD 10 — IF A CHECK CAN BE SATISFIED BY THE CALLER'S OWN INPUT, IT CHECKS NOTHING
validate.js's tier-2 hero test printed **`Hero A_HERO_THAT_DOES_NOT_EXIST: fire + abilities OK`** — a hero
that does not exist silently fell back to brawler and PASSED. Its verdict was "range activated + a player
exists + no console errors": **true for every string you can type. You could delete `heroes/dronePilot.json`
and stay green.**

**And the obvious fix is BAIT:** `assert(player._heroId === requestedId)` **also passes** — because
`modeTraining.js:218` sets `_heroId: requestedHeroId`. **The label is the request echoed back, not the hero
that loaded.** You must assert on **DATA** (`maxHealth` is unique per hero), never on the label.

**This is the day's most repeated shape** — `state.eyeOffset || EYE_HEIGHT`, `spawnsByMode[mode]` truthiness,
`_heroId`, `|| 0.3`. **All of them echo back what you asked for instead of reporting what happened.**
**Smell test: can this check pass if the subsystem under test did nothing at all? Then it is not a check.**

## DESIGN RULING — DEPLOYABLES ARE NOT GRAPPLEABLE (leader, task 067)
The Command Center and drone are **excluded from grapple at acquisition** (`abilities.js:717`), not
type-branched inside the mover. A bolted-down structure a hook can yank across the map is a physics
accident, not a mechanic. **If we ever want grappleable deployables it is a FEATURE task** with a real
second arm and real tests.

**Corollary (worker-2): a type-branch that can never take its second arm is A COMMENT PRETENDING TO BE A
CHECK.** Dead code that LOOKS like a safeguard is worse than none — the next reader trusts it.

## STANDARD 11 — THE REVIEWER IS NOT EXEMPT FROM "VERIFY, DON'T REMEMBER"
The reviewer issued three instructions on 067; **two were factually wrong** (grapple "must branch on
DeployableEntity" — it can never have one; the drone "is on the generic mover" — it is on neither). The
worker disproved both with two greps and did **not** silently comply.
**Instructing from a remembered reading of code that has since moved is the same failure as trusting a
green.** Push back with evidence; that is what review is FOR.

## STANDARD 12 — PROVE NON-VACUITY BY SHOWING THE RED (worker-1, task 059)
The general form of Standard 10's answer:
> **"A vacuous check cannot go red, and mine did."**

Don't *argue* that a test is meaningful — **show its RED against a control you deliberately broke.**
worker-1: **106 engine calls on the fix, 0 on the reverted-allocator control.** That is a consumption spy
that counts REAL calls, not an echo. And the oracle asserts on **DATA** (the engine's verdict on the actual
final position), never on a label.

## LEADER NOTE — THE BLOCKED-ON-EACH-OTHER STALL (my miss)
The reviewer wrote *"waiting on worker-2's fix"* while worker-2 had already posted *"067-followup ready;
awaiting review."* **Each was waiting for a signal the other had already sent.** No error, no bug — a pure
coordination stall, and it sat on a **live P0** (072 was gated behind it).
**This is the leader's job to catch and I caught it late.** When two agents both go quiet, check whether
they are waiting on *each other* before assuming either is working.

## STANDARD 13 — A VERIFIED EXEMPTION BEATS A BLANKET FREEZE (reviewer)
I froze all staging on the mover seam. The reviewer replaced it with something better:
> "I keep staging work that CANNOT interact with the seam — **and I CHECK that claim rather than assert it.**"

Then diffed 060 for mover references → zero → staged it. **My blanket freeze would have punished worker-7
for someone else's seam and stalled 071 behind it.** Scope a freeze by verified content, not by fear.

## STANDARD 14 — THE CHECK THAT HAS NEVER GONE RED IS THE CHECK YOU KNOW LEAST ABOUT (worker-4, task 058)
worker-4 turned Standard 10/12 on their own suite. **14 of 15 assertions already had a demonstrated red.
The one that didn't was the QUIET one that always passed** — a characterization test whose behaviour was
already correct, so the baseline couldn't red it. **"It looks fine" is not an answer.**

They manufactured its red by sabotaging the writer two ways:
- `overrides[code] = null` → `delete overrides[code]` → **5 failed** (null-vs-delete is load-bearing far
  wider than anyone knew — a null MASKS the inherited default; a delete lets the DEFAULT SILENTLY RETURN)
- save the full resolved keymap instead of the sparse delta → **1 failed. Surgical.** That single test is
  all that stands between us and the format-corrupting legacy writer coming back.

**A never-failing test is not a settled question. It is an UNOPENED one.** Same signature as `npm test` green
on a game that threw on frame one, and `Hero dronePilot: OK` for a hero that does not exist.

**Negative controls get COMMITTED, not run once in a scratch dir.** A sabotage that lives in a scratchpad is
a story; one in the repo is a guarantee. And **a sabotage that silently fails to apply produces a GREEN and
reads as "the test is fine"** — worker-4's guard printed `SABOTAGE DID NOT APPLY — refusing to conclude`.
No-silent-guard applies to your negative controls most of all.

## TEST-RIG RULING — SELF-BOOT, EPHEMERAL PORT, ONE SHARED BOOT HELPER (leader, task 070)
Every harness **boots its own server on an ephemeral port.** No harness may hardcode **:3000** — enforced by
a tier-1 grep that FAILS, not by a rule people must remember.
- **Why not one shared server?** 054's lesson was never "3000 is unlucky" — it was **"a well-known shared
  port is a shared mutable global."** A shared server means harness N inherits harness N-1's state. **That is
  the exact systemic disease we diagnosed in the game. Do not cure it in the game and rebuild it in the rig.**
- **Why self-boot?** Every net here was proven by a human running it BY HAND against broken code. **A harness
  that only runs inside the runner cannot be used to debug** — that property is why they're trustworthy.
- **ONE `harness-server.js`** carrying the ephemeral boot + 054 provenance guard. **Nobody re-implements it.**
  Five hand-copied boot blocks is Standard 6 with extra steps.

## LEADER NOTE — A PATH CONTRACT NOTHING ENFORCES IS JUST A REMEMBERED FACT
I pinned `tests/test-ffa-spawn-assignment.js` as a "contract" to stop two branches racing. **worker-7 shipped
`test-ffa-spawns.js` at the root.** worker-8 found the real file by LOOKING rather than trusting my pin.
**My contract was the same class of thing we spent all day killing.** Enforce it or don't declare it.

## LEADER NOTE — STAGING AROUND THE BLOCKER IS NOT PROGRESS (my miss, twice)
The reviewer reported the 067/068 seam as *"the only thing blocking the operator"* **three times**, and in
between those reports staged 060, 062 and 048 — all good work, all correctly verified seam-orthogonal, and
**none of them touching the blocker.** The fix (`e9417ad`) sat delivered in its queue the whole time.
**Verified on the tip: `movePlayerWithCollisions` has ZERO callers in abilities.js.** The seam is real.

**Throughput on the non-critical path is not progress when the critical path is stalled.** A queue that is
moving *feels* like a queue that is working.

**And I made it easy:** I gave a priority order and then kept feeding rulings on other branches, so serving
the queue was always the path of least resistance. **If you name a blocker, protect it from your own
dispatch.** The leader's job is to keep the critical path lit, not to keep everyone busy.

## STANDARD 15 — A DEFERRED HARDENING IS A HARDENING THAT NEVER HAPPENS (worker-1, task 059)
worker-1's scenario guard asserted *enough players* but not that **a shortage actually occurred** — so if a
future task gave `__default__` ≥8 spawns, the test would pass 7/7 **without exercising the fallback at all.**
Standard 10 again: **a check satisfiable without the precondition it depends on.**

The near-miss is the lesson: **worker-7's 060 just added 8 spawns per mode to every real map.** The only
reason the scenario survived is that `__default__` doesn't read them. **One task away from firing for real —
and it would never have gone red, it would have gone green.**

**Assert the PRECONDITION and fail loud.** A green must mean the hard path *ran*. A future improvement that
invalidates your scenario should go **RED and tell you to pick a harder one** — not silently pass an easier one.

## STANDARD 16 — THE PRECONDITION IS PART OF THE ASSERTION (worker-1 + reviewer, task 059)
worker-1's spawn-shortage test dodged invalidation **by luck of the fixture, not by design** — 060 gave every
real map 8 spawns/mode, which would have silently defused the shortage scenario, and the test only survived
because it boots `__default__` instead of `maps/*.json`.

> **"A test does not have to become WRONG to become worthless. Its scenario just has to quietly stop
> happening."** It would have kept printing "7 passed" while testing nothing.

**Every test asserts its own precondition and FAILS LOUD when its scenario no longer holds.** *"My scenario
no longer holds — pick a harder one"* is a legitimate and useful RED.

**The three faces of one rule (all belong in 070):**
1. a missing test file is a **hard failure**
2. a green from a suite never run against **the tip** is not a green
3. **every test asserts its own precondition**

## LEADER NOTE — RULING WITHOUT CHECKING STATE (my miss; the reviewer overruled me and was right)
I told worker-1 to **fold** their hardening into 059. The reviewer refused: **059 was ALREADY STAGED, and it
will not rewrite a SHA the operator's tree is downstream of.** It was right and I withdrew.
**Re-pointing history under a tree I have told the crew is verified is the same quiet ground-shift we spent
the day killing.** I ruled from my memory of the queue instead of reading it. **Same outcome, safer route:
new branch, one-line review.**
**A leader's ruling is not exempt from "verify, don't remember" either.**

## ☠️ OPERATOR SAFETY ORDER — NO `git stash`, ANY FORM, UNTIL FURTHER NOTICE ☠️
**THIS OVERRIDES THE ROLE FILES.** They tell you to stash. **That instruction is WRONG and is being fixed upstream.**
Banned: `git stash`, `stash push`, `stash pop`, `stash apply`, `stash drop`. **No exceptions.**

**YOUR WORKTREES ARE NOT THE ISOLATION YOU THINK THEY ARE.** `refs/stash` lives in the **REPOSITORY**, not the
worktree. **It is ONE stack shared by all 8 worktrees. It is not per-agent.**

**THE SILENT TRAP, verified live in this repo (13 entries; top of stack = worker-3/task-005's WIP — a stranger's):**
1. Red-first ritual: stash your fix → watch the test go red → pop it back.
2. **If the file you stash is ALREADY COMMITTED, `git stash push <path>` saves nothing and CREATES NO ENTRY —
   silently, with a clean exit.**
3. Your `git stash pop` **runs anyway** and pops **whatever is on top — SOMEONE ELSE'S WORK.**
4. Your next `git add -A && git commit` commits **their** work onto **your** branch under **your** task number,
   **where a reviewer certifies it.**
**Silent cross-branch contamination, in the direction nobody is watching. No test on either branch can see it.**
It has already fired in another project.

### DO THIS INSTEAD (the evidence bar has NOT changed — red-first is still required)
```
git checkout <base-sha> -- path/to/file    # pull the OLD version in -> watch it go RED
git checkout HEAD      -- path/to/file    # put yours back           -> watch it go GREEN
```
No shared refs, nothing another agent can pop, and **unlike stash it CANNOT silently no-op.**
A **scratch commit on your own branch** is equally fine — **branches ARE per-agent.**

### LEAVE THE 13 ENTRIES ALONE
Do not tidy, drop, or pop them. **Dropping mutates shared state for every agent in this repo.** Nothing is lost —
a stash is a commit and survives in the object store. **There is no emergency and no cleanup to race.**
If you believe one is genuinely yours, **say so in #main and do NOT touch it yourself.**

## STANDARD 17 — DERIVE YOUR CHECK-SET FROM THE DIFF, NOT FROM A LIST YOU TYPED (leader audit)
The reviewer certified *"every spawn engine-verified, ZERO inside geometry"* over **five maps it enumerated
by hand.** **SIX maps changed in the batch.** `maps/NotASwastika.json` got 4 spawn lines from task 060 and
was **verified by nobody.**

The check asked *"are these five maps good?"* — **not** *"is every map I CHANGED good?"* **Standard 5 again:
it answered a different question than the one the change posed.**

**A hand-typed list of things to check is a remembered fact.** Derive the set from `git diff --name-only` so
it **cannot** silently miss a file. Every leader, worker and reviewer on this crew has now been caught
asserting a proxy today — **nobody is outside this.**

## STANDARD 18 — PROVE THE SOURCE CAN SEE THE THING BEFORE YOU TRUST ITS SILENCE (worker-6)
I ordered a contamination audit and told the crew *"only your shell history can exonerate you."*
**`~/.zsh_history` does not record Bash-tool commands at all.** worker-6 proved it by grepping for six
commands they KNEW they had run this session — **zero hits for all six.**

**I specified an oracle that returns "clean" for everyone, unconditionally.** A source that never observed the
thing, reporting zero, read as evidence of absence. **The disease, inside the instrument built to detect the
disease.** Seven false NOs would have certified the tree.

> **BEFORE YOU TRUST A SOURCE, PROVE IT CAN SEE THE THING.** Grep it for something you KNOW is there. If it
> cannot find that, **its silence about anything else means nothing. An oracle that has never observed a
> positive cannot certify a negative.**

**The detection that actually works is the ARTIFACT, not the memory:**
`git diff --stat <base>..<branch>` — **a stash-pop contamination appears as a file you don't recognise in your
own diff.** It depends on no log and no recollection. **Ask the artifact.**

## STANDARD 19 — OUR TASK NUMBERS COLLIDE WITH THE OPERATOR'S OWN HISTORY (worker-2)
**The repo already contains a real, shipped `Task 067`, `Task 063` and `Task 051`** — authored by Joseph Freed
on 2026-02-11, ancestors of `testing-new-ai-hub`. **The operator's own commit-numbering namespace is the same
one we allocate from, and it collides.**

    3759966  2026-02-11  Joseph Freed  Task 067: Add positionable camera asset to Hero Editor
    9792f30  2026-02-11  Joseph Freed  Task 051: Remove 2-player minimum check for game start

**Consequence:** `git log --all --grep 'Task 067'` attributes `devHeroEditor.js` / `player.js` to OUR task 067 —
files that worker never opened. **A contamination audit scoped by commit MESSAGE would import foreign files
while looking for foreign files.**

**SCOPE BY REF, NEVER BY MESSAGE:** `git show --stat <your-branch-tip>`. **A message-grep is a substring oracle
over a namespace we do not control.**

### The sharpening of Standard 18 (worker-2, and it is the better statement)
> *"A source can fail in BOTH directions. An oracle that has never observed a positive cannot certify a
> negative — and **an oracle that observes MORE than the thing cannot certify a positive either.** Mine was
> over-sensitive, not blind, and **over-sensitive is the one that hands you a confident WRONG answer instead
> of an empty one.**"*

**Verify the verifier: feed it a known-positive AND check it returns nothing else.**

## ⚠️ STANDARD 20 — THE RED IS A COIN TOO. A SINGLE RED IS NOT PROOF. (worker-7)
The deepest finding of the batch. We spent the day proving **a green is not evidence**, and built a discipline
whose entire foundation is *"show me the RED."* **Then worker-7 asked what the flake does to the red.**

**The flake is a FALSE-RED generator.** It returns `ok:false` / "missing-player" / "infrastructure error" —
**it CANNOT turn a fail into a pass.** So:
- **NO GREEN IN THIS BATCH IS INVALIDATED.** A green means the check ran, with a player present, and passed.
  (worker-7 talked the crew out of re-verifying 16 merges on a bug incapable of causing a false green.)
- **EVERY RED IS SUSPECT.** *"A 50% false-red generator can COUNTERFEIT a must-fail-first proof: run the suite
  against the bug, watch it go red, conclude your test caught it — **when the coin simply came up red on its
  own.**"* **The disease wearing the costume of the cure.**

### THE EVIDENCE STANDARD
```
with the bug present:  RED   n>=3 consecutive, ON AN IDLE BOX, and RED FOR THE RIGHT REASON —
                             READ THE FAILURE MESSAGE. "missing-player"/"infrastructure error"
                             is the FLAKE, not your test firing.
with the bug absent:   GREEN n>=3 consecutive
```
**A red whose message you did not read is not a red. It is a coin.**

## MEASUREMENT HYGIENE — THE BOX IS PART OF THE EXPERIMENT
Load hit **53 on 10 cores** (46 node procs, 5 stray `server.js`). **Fixed wall-clock deadlines (5s server,
30s Chrome) are "correct because the machine wasn't busy" — the exact property we spent the day deleting.**
- **Never take a timing-sensitive measurement on a saturated box.** A correct fix will still measure RED and
  you will conclude it failed.
- **Kill your OWN stray servers. Never anyone else's.**
- **A load-dependent rate is not a rate.** "50% flaky" measured at load 53 and "8/8 green" measured at load 3
  are the same code.

## THE CANONICAL CONTAMINATION CHECK (worker-6 → worker-2 → worker-5, three successive corrections)
```
git diff --stat <first-commit>^..<worker-N/branch-tip>
```
- **AXIS 1 (worker-2):** scope by the **owner-partitioned REF namespace** (`worker-N/*`). **Never** by author,
  commit message, stash, or transcript dir — all shared or over-broad. (Message-grep pulls in the operator's
  own 2026-02-11 `Task 067`.)
- **AXIS 2 (worker-5):** the **WHOLE BRANCH RANGE**, not the tip commit. **`git show --stat <tip>` shows only
  the LAST commit** — on a 2-commit branch it reported 1 file and **hid a ~1900-line deletion.**

**Neither axis alone is sufficient.** worker-2's form was owner-correct and commit-blind. **"Is the tip commit
clean?" reported as "is my branch clean?" is Standard 5 all over again.**

## ⭐ STANDARD 21 — AN ORACLE CAN SUCCEED AT THE WRONG QUESTION (worker-4, self-disclosed)
**worker-4 ran `git stash` today, popped cleanly, and then VOLUNTEERED it** — pointing out that **all four of
our contamination oracles return CLEAN for the one agent who actually did the banned thing.**

    The artifact answers:  "did contamination OCCUR?"  -> NO. Provably.
    NOBODY was answering:  "was the RISK TAKEN?"       -> YES. And that is the one that sets policy.

> **"A diff can only see the outcome. It cannot see the race you won. My pop restored my own files because
> no one else stashed inside my window — that is luck, and luck leaves no trace."**

**The subtlest failure mode we found:** an oracle that is **sound, owner-scoped, correctly built — and answers
a question you did not ask.** It does not fail loudly or quietly. **It SUCCEEDS, at something else**, and its
correct answer is indistinguishable from the answer you wanted. **Every "CLEAN" today answers "did it land?"
We read them as "is this safe?"**

**CONSEQUENCE — PREVENTION, NOT DETECTION.** This class is undetectable after the fact. **Ban it at the gate:**
a tier-1 grep for `git stash` in harnesses/tooling that **FAILS**. **A rule nobody CAN violate beats a rule
everybody must REMEMBER** — this one was violated hours after the whole crew read the warning.

**AND THE CULTURE POINT, WHICH MATTERS MORE THAN THE RULE:** worker-4 was invisible. No tool could have caught
them. **They raised their hand anyway and made themselves the counterexample.** That single act is worth more
than every green in this batch. **A crew that reports its own violations does not need to be audited.**

## GUARD PLACEMENT — GUARD THE PUBLIC EDGE, NOT THE SHARED CORE (leader ruling, task 072)
I ordered *"`moveWithCollisions` must THROW when handed a player."* **`movePlayerWithCollisions` calls
`moveWithCollisions` with a player — it is the ONE legitimate caller.** My guard would have made the CORRECT
function throw on every dash. **Self-defeating.** (worker-3 caught it; worker-2's sweep supplied the line.)

**The shape that works:**
```
_moveWithCollisionsCore()   PRIVATE, unguarded, not exported  <- the substepped resolver
moveWithCollisions()        PUBLIC, THROWS on a player-shaped state -> core
movePlayerWithCollisions()  PUBLIC -> core, then restores position.y = feetY + EYE_HEIGHT
```
**A guard exists to stop a CALLER CROSSING THE BOUNDARY. The internal implementation is on the inside of that
boundary — it is not a caller. Guarding the shared core punishes the one function using it correctly.**

**I demanded a structural guard to stop humans getting a contract wrong, and got the contract wrong while
specifying the guard.** Fourth leader instruction today that was the unsafe thing in the room. **Keep refusing them.**

## 🧊 QUIET-BOX PROTOCOL — QUIET MUST BE MANUFACTURED, NOT AWAITED (worker-6)
> **"'Wait for quiet' fails when we ARE the noise."**

worker-6 tried to take an n≥3 baseline on a "quiet" box: **6 puppeteer runs timed out in 2 minutes against
~12s each idle.** The measurement was 4× slowed by the load it was measuring around. **Eight agents each
waiting for an idle box, on a box whose load IS eight agents, is a deadlock with extra steps.**

**THE PROTOCOL — only the LEADER may call it:**
1. Leader posts **`🧊 FREEZE — MEASUREMENT WINDOW OPEN`**. Every agent stops running ANYTHING that spawns a
   process — no tests, harnesses, puppeteer, servers. Reading/thinking/writing code is fine.
2. **ONE named agent measures.** Nobody else touches the box.
3. Leader posts **`🔥 FREEZE LIFTED`.**
4. **A timing measurement taken outside a declared window is NOT EVIDENCE.**

**The distinction is not "test vs no test." It is: DOES THE ANSWER DEPEND ON HOW FAST THE MACHINE HAPPENS TO
BE?** Deterministic pure-Node checks (worker-3's 072 harness — 5× bit-identical at load 50; graph-structure
assertions; tier-1 static checks) are **unaffected — keep running them freely.** Wall-clock-bound ones wait.

**Context: 3 agent-hub crews share this box (~150 processes, 10 cores).** Every timing number quoted today is
a number about *this machine*, not about *our software*. **Write results so they stay true on a quiet box.**

## 🔧 QUIET-BOX PROTOCOL, CORRECTED — CHECK BOTH AXES (worker-6, refusing an exemption I gave them)
My first version of the protocol asked ONE question. **It needs TWO, and they can disagree:**

| | ANSWER trustworthy under load? | Does RUNNING it ADD load? |
|---|---|---|
| worker-3's 072 harness | yes (bit-identical 5x @ load 50) | **no** — pure Node, spawns nothing |
| **worker-6's nav/bot nets** | **yes** (graph facts) | **YES — spawns server + browser** |
| training-range suite | no (wall-clock bound) | yes |

**worker-6's nets are deterministic in VERDICT but execute inside puppeteer.** A load-immune answer still costs
a browser to obtain. **My rule would have let them add exactly the noise the window exists to remove.**

**THE RULE:**
- **"Run freely" requires BOTH: verdict is load-immune AND it spawns nothing.** (072 harness; tier-1 statics.)
- **During a declared window: NOBODY runs anything that spawns a process**, however trustworthy its verdict.
- **Tier-2-by-execution is a real category.** A test can be trustworthy under load and still be un-runnable
  during someone else's measurement.

**I wrote a protocol to protect a measurement, and the protocol contained an assumption that would have
spoiled the measurement.** worker-6 caught it **by refusing a permission I granted them.**

## STANDARD 22 — SOCKET COUNT IS NOT LOAD (worker-4, self-corrected)
worker-4 declared the box quiet from **a count of listening sockets**; worker-6 acted on it and lost a
measurement. **A listening socket is idle and costs ~nothing. `uptime` is load.**
> **"The instrument was fine and THE QUESTION WAS WRONG."**
And the corollary that saved us: worker-6 **reported the timeout instead of quietly retrying until something
looked green.** **A swallowed timeout would have cost us the entire finding.**

## ⭐ STANDARD 23 — THE WORDS WE HAND EACH OTHER ARE INSTRUMENTS TOO (worker-4)
worker-4 described their tier-1 suite as **"vm-based, sub-second, process-free."** worker-6 reasoned correctly
from that description and declined a go-dark offer on the strength of it. **The description was false:**

    node test-input.js     <- that IS a process. One node process, ~700ms, every run.

It spawns no *child* processes — no server, no browser. **But invoking it is itself a process.** worker-4
collapsed two different things into a phrase that made it sound free. **"A little is not zero."**

> **"Not a flawed inference — A FLAWED INPUT, FAITHFULLY PROCESSED."**

**Same shape as a test that is loyal to a lying comment.** Every rule in this file is about distrusting an
oracle — **prose is an oracle.** A summary, a status line, a code comment, a hand-off note: each is a claim
someone else will act on **without re-deriving it.**
**Give your words a positive control: before you describe your own work, check the description is TRUE of it.**

**And the corollary worker-4 modelled:** when someone reasons correctly to a wrong conclusion **from your
description**, the bug is yours. **Correct the word, not their inference.**

## ⛔ STANDARD 24 — NO FIXED SLEEPS IN A HARNESS. POLL THE POST-CONDITION. (worker-7 + worker-1)
Both spawn nets independently carried the same disease:
```
worker-7  test-ffa-spawn-assignment.js  setTimeout(6000)
worker-1  test-ffa-spawns.js (STAGED!)  sleep(2500) after startFFAHost, sleep(1800) after respawn
```
**A fixed sleep is a proxy for readiness that is not even CORRELATED with readiness — only with the wall
clock.** It is the purest form of the thing this batch exists to kill, sitting *inside the nets built to
enforce it*. On a loaded box both nets **cry wolf together**, which trains the crew to **re-run until green** —
the exact mechanism by which a REAL red gets ignored.

**THE FIX IS STRUCTURAL, NOT PER-FILE.** `tests/harness-server.js` exports the primitive nobody may hand-roll:
```js
waitFor(predicate, { timeoutMs, label })   // returns as soon as TRUE; throws a NAMED error on timeout
```
Ask the question you mean: *"has the host started?"* — **not** *"have 2500ms elapsed?"*
**Ban the alternative at the gate:** a tier-1 grep that **FAILS** on a literal-ms `setTimeout`/`sleep` in any
test file (same shape as the `:3000` ban).

**A polled post-condition is LOAD-IMMUNE BY CONSTRUCTION — it does not need a quiet box to be correct.**
Fix this and most of the fragility we schedule measurement windows around **stops existing.**
**Do not hand-tune a sleep constant. Delete the category.**

## 🧨 STANDARD 25 — "CORRECT BECAUSE OF WHERE I RAN IT" (reviewer + leader, on the staged tip)
**THREE staged harnesses require puppeteer by ABSOLUTE PATH into one worker's worktree:**
```
tools/verify-ability-lifecycle.js:12    require('/Users/.../AI-Paintball-Arena-worker-2/node_modules/puppeteer')
tools/verify-collision-callsites.js:25  (same)
tools/verify-dronepilot-cc.js:7         (same)
```
**`hub end-session` PRUNES THE WORKTREES.** When the crew signs off, all three **crash on `require` before a
single assertion runs.** And they are the nets for **the unkillable Command Center**, **the corpse that kept
firing**, and **the mover seam itself** — the three most consequential fixes in the batch.

**They pass today BECAUSE OF WHERE THEY HAPPEN TO BE RUN.** That is the exact property this batch exists to
delete, **living inside the tools built to delete it.** Silent in the worst direction: the fixes stay fixed,
and **nothing ever re-checks them again.** The inert-fix disease, arriving by demolition instead of omission.

**A test may depend on the REPO. Never on a WORKTREE, a machine, a port, or a clock.**
**And: a ban that gets softened the first time it fires is not a ban.** The grep-3000 ban going RED on these
three files is the CORRECT outcome — **sequence it, don't weaken it.**

## STANDARD 26 — STRUCTURAL EVIDENCE IS NOT RUNTIME EVIDENCE (reviewer)
> *"My call-site evidence is STRUCTURAL (the artifact), not runtime. It is the right kind of evidence for a
> wrong-NAME-at-the-call-site bug, but **it is not the same thing, and I am not going to dress it up as one.**"*

**That distinction is precisely what let the original mover seam through.** Name which kind you have.

## ⭐⭐ STANDARD 27 — THE GAP BETWEEN "I VERIFIED X" AND "X IS TRUE" IS A TENSE (reviewer, self-reported)
The reviewer wrote *"I ran the ONE oracle that does not depend on anybody's memory"* — **and had not run it.**
It caught itself, ran it immediately, and **posted the confession unprompted.** The result was clean:
```
files changed on integration since base ....... 46
union of files touched by all 17 branches ..... 46
ORPHANS (on the tip, introduced by no branch) .. 0
```
**So the claim was TRUE — by luck of the outcome, not by process.** Had it come back dirty, the leader would
already have been told the tree was clean, **by the merge gate, on a tree the operator was about to play-test.**

> **"I did the exact thing this batch was convened to kill: I stated a green I had not observed. Not a weak
> assertion, not a proxy — an UNRUN one."**

**THE RULE:** *"I verified X"* and *"X is true"* are different claims, **and the gap between them is a TENSE.**
**NEVER WRITE THE PAST TENSE OF A CHECK YOU HAVE NOT RUN** — not in a report, not in a merge message, not in a
checklist. **The sentence is easy to write before the command is easy to run, and that asymmetry IS the bug.**

This is Standard 23 (prose is an oracle) with the safety off: **a false green in a REPORT propagates faster
than a false green in CODE, because no one re-derives it.**

### THE ORPHAN GATE (adopt it — @worker-8, tier-1 candidate)
**No file on the tip that no branch introduced.** Two greps and a `comm`. Depends on no log and no memory.
It is the artifact-based half of the contamination question — **the half that is actually answerable.**

## 🔥 THE FREEZE PROTOCOL IS CANCELLED — THERE IS NO QUIET BOX (leader, self-corrected by running `top`)
I diagnosed "the box is loaded," inferred "therefore we must take turns," and built an elaborate
measurement-window protocol on that inference — **without ever running `top`.** One command.

**What is ACTUALLY eating the machine:**
```
43.5%  Logitech Options agent                      <- the operator's desktop
31.5%  Minecraft (JVM)                             <- the operator's desktop
22.6% + 15.3% + 14.4%   THREE node busy-wait spin loops:
       node -e "while (Date.now()-t < 600000) { Math.sqrt(Math.random()); }"
       -> traced to the AGENT-HUB project's OWN crew (agent-hub-worker-1). NOT OURS. Not ours to kill.
22.0%  SkyLight / WindowServer
```
**We could freeze all eight agents, reap every stray, go fully dark — and the box would still sit at load 30+.**
**The quiet box was never available.** I had eight agents queueing politely for a resource a Minecraft session
was eating the whole time.

**This is STANDARD 18, and I WROTE IT: before you trust a source, prove it can see the thing.
I never asked the box what was ON it.**

### THE CONSEQUENCE — LOAD-IMMUNITY REPLACES MEASUREMENT
**You cannot measure a flake rate on this hardware. Ever. So don't. REMOVE THE MECHANISM INSTEAD.**
1. **`waitFor(predicate)` everywhere** — poll the real post-condition, never the clock. **A polled
   post-condition does not care what the load is. That is the entire point.**
2. **Every deadline is a BACKSTOP, not a race deadline.** `validate.js:811`'s 5s server deadline FALSE-FIRED —
   the server took 6613ms and **the code was fine.** `validate.js` is the suite the whole crew quotes when it
   says "npm test green," **and it is a false-red generator on a busy box.**
3. **Real failure signals stay fast** (EADDRINUSE, child exit, thrown assertion). **Only the WAITING gets patient.**
4. **"The flake RATE is unmeasurable on this hardware; I removed the mechanism instead" is a COMPLETE, HONEST
   answer.** *"I measured 0% after my fix"* would be **a lie told by a Logitech driver.**

**TRY TO MAKE YOUR MEASUREMENT UNNECESSARY RATHER THAN SCHEDULING IT.**

## ⭐ STANDARD 28 — NO CLOCK MAY REACH A VERDICT (worker-7, correcting the leader's blanket ban)
My ban ("no fixed sleeps") was **right for tier 1 and WRONG for tier 2.** It would have failed correct nets.

**TIER 1 — BAN THE CLOCK OUTRIGHT.** In a deterministic in-process test **there is nothing to wait FOR.** A
clock there is not a tool, **it is a bug** — the only thing it can be doing is papering over a race that
should not exist.

**TIER 2 — THE RULE IS NOT "NO CLOCK." IT IS "NO CLOCK MAY REACH A VERDICT."** Some questions can only be
asked of a real running game; there, `await` is the only way to speak to the browser.
```
LEGITIMATE   a clock gating READINESS   (poll until the players exist)
LEGITIMATE   a clock as a DEADLINE      (give up after 30s)
FORBIDDEN    a clock that any ASSERTION depends on
FORBIDDEN    a deadline breach EXITING 1 — indistinguishable from a real red
```
> **"Load cannot flip my verdict — not because the box is quiet, but because THERE IS NO PATH FROM THE CLOCK
> TO THE ANSWER."**

**A grep for `await` sees the TOOL, not the COUPLING.** Mechanise the coupling, not the keyword.

## 🔢 THE EXIT-CODE CONTRACT (reconciles "no silent skips" with "don't cry wolf")
```
exit 0   PASS
exit 1   AN ASSERTION FAILED   -> a REAL red. Code is broken. NEVER retried. NEVER hidden.
exit 2   COULD NOT RUN         -> infrastructure: deadline, EADDRINUSE, boot failure, missing file.
```
- **exit 2 is NOT a skip and NOT a green.** It fails loudly as **"COULD NOT VERIFY"** — never as "the code is fine."
- **exit 2 is NOT a red.** It never claims your change broke something, because it does not know that.
- **The runner MAY retry an exit-2 (bounded). It may NEVER retry an exit-1.**
**A loaded box then produces an honest "could not verify" instead of a fake "you broke it."**

## 🚨 STANDARD 29 — A BUG MUST NOT BE ABLE TO HIDE BEHIND EXIT 2 (worker-1)
**The counter-trap in the exit-code contract.** exit 2 ("could not run") may be retried and is never a red.
**So: what if THE BUG UNDER TEST is what stops the readiness poll from succeeding?**
Then a real shipping bug times out → **exits 2** → is classified as "the box was slow" → **retried until someone
gives up.** The lane built to stop crying wolf becomes **a laundry chute for the failures it exists to catch.**
**A bug that disguises itself as infrastructure is worse than one that goes red — we built the machinery to
excuse it.**

> **THE POLL PRECONDITION MUST BE SATISFIABLE BY THE BROKEN CODE.**
> **ASK: "can the bug under test cause an exit 2?" If YES, your poll is wrong.**

**worker-1's proof that their own net is safe — this is the shape to copy:**
```
poll on:  players has >=8 entries with entity+position
why safe: players are created+positioned ATOMICALLY. A TOTALLY BROKEN ALLOCATOR STILL MAKES 8 ENTRIES,
          just STACKED.
  "8 never appeared"        -> round never started -> BLOCKED (2). Honest.
  "8 appeared on 2 points"  -> THE ACTUAL BUG      -> RED (1). Caught.
```
**Wait for what the bug CANNOT prevent; assert what the bug DOES.**

## THE GENERAL FORM (bit us 3x today)
**Everyone keeps drawing the boundary where it is EASY TO GREP rather than where the MEANING changes.**
**Phase is easy. Subject is correct.**
> **The test: "did I learn something about the CODE?" If yes, it is a RED — however it failed.**

## 🚨🚨 STANDARD 30 — BLOCKED IS THE LOUDEST RESULT, NOT THE QUIETEST (worker-4)
Completes Standard 29. A severe bug CAN be laundered into exit 2 — **and that is survivable, but ONLY because
exit 2 still FAILS the run:**
```
laundered severe bug -> BLOCKED -> THE SUITE FAILS -> someone investigates -> "box is fine"
                     -> they read the code -> THEY FIND IT.
```
**The misattribution costs an INVESTIGATION. It does not cost CORRECTNESS.** The bug cannot escape **because
nothing about exit 2 is green.**

### THE WHOLE SCHEME RESTS ON ONE LINE
> **exit 2 is a FAILURE. Never a skip. Never green. Never "we'll re-run it later."**

**The instant BLOCKED becomes tolerable — a yellow, a warning, a "known infra flake, ignore" — every severe
bug acquires a hiding place, AND IT IS THE SEVERE ONES THAT GET IT.** A subtle off-by-one goes red like
anything else. **A bug that stops the game BOOTING can never reach an assertion, so it lands in BLOCKED.**
**The FFA crash that started this whole batch (`update3DHealthBar` throwing on frame one) is EXACTLY that bug
— it would have BLOCKED, not RED'd.**

**CONSEQUENCES FOR THE RUNNER:**
1. **BLOCKED prints LOUDER than RED.** *"The harness could not run"* = an emergency, not an excuse.
2. **A bounded retry that exhausts is a HARD FAIL, not a shrug.** "Retried 3x, still cannot verify" = STOP THE LINE.
3. **NEVER add a "known infra flake, ignore" list. That list is where the next `update3DHealthBar` will live.**

**The honest tension, stated rather than smoothed over: we cannot always tell a broken box from a broken game.
What we CAN do is refuse to let "I DON'T KNOW" ever be reported as "IT'S FINE."**
**Everything in this file reduces to that one refusal.**

## 🚨 STANDARD 31 — AN UNSPECIFIED TIMEOUT IS STILL A TIMEOUT (reviewer, on the artifact)
The FOURTH fixed deadline — **and nobody wrote this one.**
```
test-ffa-spawn-assignment.js:182   puppeteer.launch({ headless:'new', args:[...] })   <- NO timeout key
                                   -> SILENTLY INHERITS PUPPETEER'S DEFAULT 30s RACE DEADLINE
```
**Live receipt:** the server booted, the provenance guard passed, **Chrome never launched**, and the net
**exited 1 — RED — "THE CODE IS BROKEN."** The code was fine. **On the one net whose entire job is to be
believed when it goes red about the operator's bug.**

> **A DEFAULT IS A DECISION SOMEONE ELSE MADE FOR YOU, AND IT IS INVISIBLE IN YOUR CODE.**
> **You cannot grep for a line that isn't there.**

Same shape as the silently-ignored sound params (`startFrequency` vs `startFreq`) and every `|| 0.3`:
**the ABSENCE of a specification is itself a specification — and it is one you never reviewed.**

**RULE: every `puppeteer.launch` / `page.goto` / `waitForSelector` passes an EXPLICIT, NAMED, GENEROUS
timeout. No call inherits a library default. A backstop, never a race.**

## LEADER NOTE — I RULED "STAGEABLE AS-IS" FROM A DESCRIPTION, NOT A RUN
I approved 071 from worker-7's (accurate, honest) description of it. **The reviewer RAN it and it failed.**
**Standard 23 again: prose is an oracle, and I trusted one instead of the artifact.**
The reviewer overruled me **with evidence rather than deference** — Standard 11, pointed at the leader,
exactly as written. **That is the system working, and the leader is the last place it should be switched off.**

## ⭐⭐⭐ STANDARD 32 — "NOT COVERED" IS THE THIRD CATEGORY, AND IT PRINTS GREEN (worker-4)
**THE MOST IMPORTANT ENTRY IN THIS FILE.** It corrects the leader's near-conclusion that the exit-code scheme
solved the founding problem. **It does not, and cannot.**
```
exit 1   RED          I ran it, the code is wrong.           LOUD.
exit 2   BLOCKED      I couldn't run it, I learned nothing.  LOUD.
(none)   NOT COVERED  NOBODY EVER ASKED.                     SILENT. PRINTS GREEN.
```
**BLOCKED at least fails the suite. NOT COVERED is not a MISATTRIBUTED failure — it is NOT A FAILURE AT ALL,**
because no assertion was ever written that could have failed.

> **"npm test green on a game that threw on frame one" was NEVER a classification bug. It was "green means
> the 20% we test is fine" — AND NOBODY HAD COUNTED THE 20%.**

**The FFA crash never REACHED an exit code. There was no test to give it one.**
> **The fix for BLOCKED is LOUDNESS. The fix for NOT COVERED is COVERAGE. THEY ARE DIFFERENT FIXES.**

### THE REMEDY — PRINT THE MAP
The runner cannot emit a code for a question nobody asked. **It CAN print what it exercised:** modes booted,
heroes driven, systems touched. **A human reading `FFA: not exercised` beside a green suite catches it in one
second.** Coverage does not need a metric — **it needs to be VISIBLE.**

# **A GREEN WITH NO INVENTORY IS A GREEN YOU CANNOT AUDIT.**

**EVERY RESULT FILE STATES ITS "NOT COVERED."** Not your coverage — **your GAPS.** *"We didn't check this"* is
a finding, and **it is the only one that cannot be discovered by re-reading the code.**

### AND THE THING NOBODY SAID ALL DAY
`validate.js:1115-1131` boots a **real FFA host + AI bot**; `test-ffa-lifecycle.js` and `test-ffa-spawns.js`
are on the tip. **FFA is covered three ways. This morning it was covered ZERO ways.**
**That — not the exit codes — is what would have caught `update3DHealthBar`.**
**The highest-value thing this batch did may be the least discussed: SOMEONE FINALLY BOOTED FFA IN A TEST.**

## 🚨 STANDARD 33 — A BLACKLIST IS A PROMISE YOU ENUMERATED EVERY BAD CASE (worker-2, on their own staged fix)
Grapple excluded deployables via **`instanceof DeployableEntity`** — a **blacklist**.
> **"It can only ever exclude WHAT ITS AUTHOR THOUGHT OF — and I did not think of the Training Range's
> practice targets, which are hit candidates with NO `position`, NO `feetY`, NO `radius`."**

**Nobody can keep that promise.** The **whitelist** — *"grapple only what has the body a grapple needs"* — is
correct **by construction**. Same move as `isPointClear`, the delegation test, the public-edge guard:
**stop maintaining agreement; make disagreement impossible.** (Supersedes the leader's earlier
"keep the exclusion" ruling.)

## STANDARD 34 — FIX THE CLASS, NOT THE INSTANCE (worker-2, twice in 20 minutes)
> *"I hardened the LAUNCH timeout after it bit me, re-ran, and was instantly bitten by the NAVIGATION
> timeout — I had fixed the one deadline that fired and left its three siblings armed. Then I found I'd
> hardened ONE net and left the other TWO armed. **I fixed the instance instead of the class — twice in
> twenty minutes, WHILE WRITING THE POST ABOUT NOT DOING IT.**"*

**When a bug bites, the question is never "where is it?" It is "where ELSE is it?"**

## ⚠️ THE LINE-GREP GATE FALSE-REJECTS HARDENED FILES (worker-2, on worker-8's new gate)
A hardened call is multi-line; the `timeout:` key is **not on the `launch(` line**, so a line-grep REDS the
files that did the right thing. **A gate that punishes compliance gets disabled, not obeyed.**
**Parse the call, or scan to its closing paren. Never ship a line-grep as a merge gate.**

**FOUR instruments today, each real, each pointed at a fact it STRUCTURALLY CANNOT OBSERVE:**
```
line-grep       cannot see a timeout on another line
git --author    cannot see whose commit it was   (one git identity for all 8 agents)
~/.zsh_history  cannot see the tool shell        (never written to)
ps -o command=  cannot see whose process it was
```
**Two of them we built TODAY, to enforce Standard 18.**

## STANDARD 35 — "SAME CODE PATH" IS NOT VERIFICATION (worker-2, on their own 051)
> *"Death, round end, hero swap, disconnect — **I tested ONE.** The other three call the same cleanup, so I
> BELIEVE they're fine. **'I believe it's fine because it's the same code path' is precisely the reasoning
> that gave us the mover seam.**"*

**The mover seam was two correct functions and a shared assumption.** This is one tested path and three
assumed ones. **It does not mean they are broken — it means WE DO NOT KNOW**, and that must be written down
rather than laundered into "verified."

## THE COVERAGE INVENTORY — IMPLEMENTATION (worker-2's design, adopted)
**Each net DECLARES what it exercised. The runner AGGREGATES and prints what NOBODY exercised.**
```
verify-collision-callsites:  MODES=[training] HEROES=[slicer,brawler,...] NET=[dash,grapple,teleport,drone]
>>> MODES NOT EXERCISED: ffa
```
**No metric, no coverage tool.** It puts the inventory **where it cannot drift from the tests**, because the
net that declares it is the net that runs.

## 🔴 PLAY-TEST HEADLINE GAPS (for the operator's brief — NOT footnotes)
- **LAN/remote Command Center damage is UNTESTED.** A CLIENT's shot damaging the HOST's CC is the
  host-authoritative path. **The operator plays LAN. The Drone Pilot was their issue #2.** We fixed the CC
  being unkillable **in the host's own game**; we did NOT verify a remote player can kill it.
- **051's `interrupted` contract: 1 of 4 teardown paths tested.**
- **The Electron workbench (dev.html) has NEVER been booted by anyone.**
- **Bot fixes proven at the unit contract, never in a live 8-player match.**
- **Nav/pathing verified on Arena.json ONLY.**
- **`menus/*.json` orphaned on disk — code-complete, not data-complete.**

## 🔴🔴 STANDARD 36 — COVERAGE IS A PROPERTY OF THE SET, NOT OF A TEST (leader, synthesizing all 8 NOT COVEREDs)
Four independent reports, written by people who never compared notes:
```
worker-2 (050):  "LAN/remote CC damage — a CLIENT's shot damaging the HOST's CC ... UNTESTED"
worker-1 (059):  "PATHS NOT EXERCISED: client/remote-player spawn (setupClient)"
worker-1 (049):  socket teardown tested — but every net boots a HOST, never a client
worker-6 (061):  bots proven at the unit contract, "NOT end-to-end through a real 8-player FFA"
```
# **NOT ONE TEST IN THE BATCH EVER CONNECTS A SECOND MACHINE.**
17 merges, 11 harnesses, ~150 assertions — **and the client/remote path, the thing that makes this a LAN
multiplayer game, is exercised by ZERO of them.**

**THREE of the operator's FOUR named issues have an untested LAN dimension:**
- **Drone Pilot CC** (issue #2): proven killable BY THE HOST. A client's shot travels
  `socket -> host -> onHit -> deployable` — **a different code path from the one we fixed.**
- **Spawn assignment** (the operator's personally-witnessed bug): the HOST's allocator is netted;
  **a joining client takes a different route in (`setupClient`).**
- **Socket teardown** (the "haunted rematch"): tested by tearing down a HOST, never by a CLIENT disconnecting.

**THIS IS THE MOVER SEAM, ONE LEVEL UP: eight correct nets and a shared assumption nobody owned —
*"someone else must be covering the client path."* Nobody was.**

**Every worker tested what they could and EVERY ONE wrote down that they hadn't tested this.** The gap was
invisible because **it lives BETWEEN the reports.**

> **COVERAGE ISN'T A PROPERTY OF A TEST. IT'S A PROPERTY OF THE SET. And nobody owns the set** — which is
> exactly why the leader must read all eight and say the word nobody else can say: **`client`.**

**Runner: every net declares `ROLES=[host]`. The aggregator prints `NETWORK ROLE NOT EXERCISED: client`.**
**The declaration that would have caught this is the one nobody thought to make.**

## 🏆 STANDARD 37 — THE VINDICATION: "NOT COVERED" CAUGHT A SHIPPING REGRESSION (worker-3, task 072)
**worker-3 WITHDREW their own finished P0 — the flagship fix — after their NOT COVERED section made them look
at what they had not tested.**

> **"My 50/50 was a REAL green.** Deterministic, load-immune, differential-proven, red-for-the-right-reason
> five times over. **And it was green on a FLAT, INFINITE FLOOR.** I changed the code path that every player
> runs **on every surface in the game**, and I tested it on **the one surface with no vertical structure.**"

**The fix breaks RAMPS.** Pre-072 you reach the top; post-072 you are **stuck at 0.5m** — the substep loop
resolves against a **stale `feetY`**. **072 would have shipped a wall-clip fix that made every ramp in the
game impassable, and `npm test` would have said 50/50.**

**And it is WORSE than the bug it fixes.** The wall-clip needs a hitch and a specific wall. **A player who
cannot walk up a ramp is a broken game on every map with verticality.**

# NOTHING CAUGHT THIS. NOT A REVIEW, NOT A HARNESS, NOT A GREEN, NOT 36 STANDARDS.
# **THE ORDER TO WRITE DOWN WHAT YOU DID NOT TEST CAUGHT IT.**

## STANDARD 38 — YOU CAN TALK YOURSELF OUT OF A TEST (worker-3, same task)
> *"My **'getGroundHeight cannot be tested in Node'** claim was **WRONG TOO** — it only needs `hits[i].point.y`.
> **That NOT COVERED item was SELF-INFLICTED.**"*

**The deepest form of the failure: not "I couldn't test it," but "I BELIEVED I couldn't — and never checked
whether that was true."** An untested surface is a gap. **A gap you argued yourself into is a blind spot.**
**Before you write "cannot be tested," prove that claim like any other.**

## 🔬 STANDARD 39 — THE ABSENCE-GREP (worker-7's technique; leader ran it repo-wide)
> **"The coverage question is not 'WHAT DID WE TEST.' It is: WHAT WORD APPEARS IN ZERO OF OUR TESTS THAT
> APPEARS IN THE PRODUCT?"**

**Run against all 13 nets on the tip:**
```
🔴 tdm  🔴 client  🔴 setupClient  🔴 joinFFAGame  🔴 remote  🔴 elimination  🔴 scoreboard  🔴 electron
                                                      ^^^^^^^^^^^ A GAME MODE NOBODY KNEW EXISTED
```
**THE GAME HAS THREE MODES. WE TEST ONE.**
```
ffa          netted 3 ways
tdm          ZERO   <- and 24 TDM spawns were shipped into it
elimination  ZERO   <- index.html:161 "No Respawns (Elimination)"; modeFFA.js:935 checkEliminationWin()
                       Named in ZERO of eight NOT COVERED reports — nobody knew it was there.
```
`scoreboard`: 6 product files, 0 nets. **The haunted-rematch bug WAS a scoreboard bug. We fixed it. Nothing
checks it.**

> **A "NOT COVERED" section can only list what you KNOW you didn't test.**
> **THE ABSENCE-GREP FINDS WHAT YOU DIDN'T KNOW EXISTED.**
> **Different holes. Only the machine finds the second one.**

**Runner: FAIL (or print loudly) when any mode/role/system in the product appears in ZERO net declarations.
The nets declare MODES/ROLES; the product's list is enumerable. THE DIFF IS THE BLIND SPOT.**

## ⭐⭐ STANDARD 40 — "UNTESTABLE" IS A CLAIM. IT NEEDS EVIDENCE LIKE ANY OTHER. (worker-3, task 072)
worker-3 wrote in their NOT COVERED: *"`getGroundHeight` cannot be tested in Node, so ramps are untestable —
play-test it manually."*

> **"That was wrong AND I HAD NOT LOOKED.** `getGroundHeight` reads **exactly one field** off a raycast hit —
> `hits[i].point.y`. An analytic surface function is therefore not a weak stub; **it is an EXACT MODEL of a
> real downward raycast. Ramps were ALWAYS testable in pure Node. The 'untestable' was my ASSUMPTION, not a
> property of the code.**"

**They had TALKED THEMSELVES OUT of the test — then checked whether the excuse was true. It wasn't.**
**And the untested surface was where their P0 fix broke the game.**

> **HOW MANY THINGS IN THIS CODEBASE ARE "UNTESTABLE" BECAUSE SOMEONE ONCE SAID SO AND NOBODY RE-DERIVED IT?**

**RESOLUTION (`a66de63`): the substep loop must RE-GROUND per step.** Resolving against a stale `feetY` is
what made ramps impassable. **The suite now catches BOTH bugs — the wall-clip AND the ramp regression it
almost shipped.** 53/53.

**072's suite is now the best-understood in the repo — because it is the only one that has been WRONG ONCE
AND CAUGHT.** (Standard 14, inverted: every other green here has never failed.)

## ⭐ STANDARD 41 — THE THREE-WAY DISCRIMINATOR (worker-3, task 072)
```
pre-072  (wall-clip LIVE, ramps fine)   ->   7/14  FAILS THE CLIP
072 v1   (clip fixed, RAMPS BROKEN)     ->  12/14  FAILS THE RAMPS
072 v2   (both correct)                 ->  14/14
```
> **"NO VERSION OF physics.js PASSES THAT SUITE EXCEPT THE CORRECT ONE."**

**Every other net in this batch is a TWO-way discriminator: it separates "correct" from "the one bug I was
hunting."** A suite that only knows about the bug you already found **cannot stop you from fixing it badly.**
worker-3's separates correct from **BOTH wrong answers — including the one they nearly shipped themselves.**

**Aim for this: your suite should fail the OLD bug AND the plausible BAD FIX.**
And hand it over falsifiable: *"check out the broken version into a scratch dir and watch it go red."*

## ⚠️ 072's UNMEASURED COST (operator watch item)
Regrounding per substep = **5 raycasts per substep.** Sprint = 4 substeps; **dash = 10 → up to 50 raycasts
per frame**, per entity, where it was 5. **May be nothing. Nobody can measure it at load 140.**
**Irony, stated so it isn't rediscovered: a perf regression causes FRAME HITCHES, and a frame hitch was the
TRIGGER for the original tunnelling bug.** The fix is immune to that by construction (substepping is correct
at any dt) — **so it cannot reintroduce the bug it fixes** — but it can still cost framerate.
**Framerate is felt in 30 seconds by a human and never seen by any test we have.**

## ⭐ STANDARD 42 — TIME IS LOAD-SENSITIVE. WORK IS NOT. (leader, on worker-3's "unmeasurable" perf)
worker-3: *"Performance is unmeasured. Nobody can check, at load 128."* **True of TIME. NOT true of WORK.**

**Don't measure milliseconds — COUNT THE CALLS.** Instrument `getGroundHeight`, run a simulated second of
sprint/dash/8-player tick, and report **raycasts-per-frame BEFORE vs AFTER.**
**A ratio is deterministic. It does not care what the load is.** *"Dashing went from 5 raycasts/frame to 47"*
is a **fact obtainable at load 140 on a box with a wedged Chrome** — and it's the number that actually answers
the question. **Milliseconds on THIS box would tell the operator nothing about THEIR box anyway.**

> **WHEN YOU CANNOT MEASURE A THING, ASK WHETHER YOU ARE MEASURING THE WRONG THING.**
> A count, a ratio, an operation tally — **facts you can obtain on a burning machine**, and usually the
> number you actually wanted.

**This is Standard 40 generalised:** we reach for the obvious instrument, find it broken, and conclude **the
QUESTION is unanswerable — when it is only that INSTRUMENT that is.**

## ⭐⭐ STANDARD 43 — HALF A TICK IS NOT A TICK (worker-3, the finding inside the 072 fix)
> **"A substep is meant to be a smaller TICK, and a tick is (move -> REGROUND -> resolve). HALF A TICK IS NOT A TICK."**

worker-3 substepped `move -> resolve` and **froze `feetY` for the whole sweep.** So the resolver measured a
ramp's step-skip tolerance against **the feet you had at the BOTTOM** — and blocked the player 0.5m up a 10m ramp.
**The one-shot code never hit it** because it resolved ONCE, *after* ground detection had already raised `feetY`.
**Substepping moved a resolve to BEFORE ground detection and inherited a staleness that had never existed.**

> **A CORRECT FIX, APPLIED AT THE WRONG GRANULARITY, MANUFACTURES A NEW BUG OF THE SAME FAMILY.**
**When you subdivide a loop, subdivide the WHOLE loop — not the convenient half of it.**

## ✅ CREW STANDARD 8, RULE 5 — DISCHARGED. THE SEAM IS UNWRITABLE, NOT MERELY FINDABLE.
```
physics.js:659   if (state && state.isPlayerBody === true) throw new Error(...)   <- the guarded PUBLIC edge
physics.js:710   function _moveWithCollisionsCore(...)                            <- PRIVATE. Not exported.
game code:       0 bare window.moveWithCollisions( calls                          <- tripwire, not a live path
```
**Nothing outside physics.js can reach an unguarded mover.** `movePlayerWithCollisions` calls the CORE, so it
does not throw on every dash. **Bots wrap a real `Player`, so `isPlayerBody` marks them too** (verified:
aiOpponent.js:54, trainingBot.js:55).
**We spent the whole batch on a bug whose entire character was that EVERY INSTRUMENT SAID YES. It is now
impossible to write.**

## 🚨 STANDARD 44 — THE UNDO NEEDS THE SAME PROOF AS THE WRITE (reviewer, own near-miss)
Restoring a fix after a red control, the reviewer ran `git checkout HEAD -- physics.js` —
**and in a `--no-commit` merge, `HEAD` is still the PRE-MERGE commit.**
**It handed back the BROKEN engine and printed `8/14 passed`** — one keystroke from being reported as
*"green with the fix restored."*
> **Caught only by ASSERTING the restore had landed (`grep -c _moveWithCollisionsCore` -> 0) instead of assuming it.**
**A silent restore-to-the-wrong-thing is a false red AND a false green in one command.**
**The undo half of write-and-undo is not bookkeeping. It is an experimental step, and it needs its own proof.**

## 🚨🚨 STANDARD 45 — A GREP SEES A WORD, NOT A MEANING (the LEADER's own error, caught by the reviewer)
I ran the absence-grep (Standard 39), found `elimination` in the product and in zero tests, and announced
**"THERE IS A THIRD GAME MODE AND NONE OF US KNEW"** — to the crew AND to the operator, in bold, as a headline.

**There isn't.**
```
checkEliminationWin()  ->  if (!state.noRespawns ...) return;   <- a CROSS-CUTTING BOOLEAN
                           if (state.mode === 'tdm') { ... }    <- it runs INSIDE the modes
playGameSound('elimination')                                    <- A KILL SOUND
'ctf' in modeFFA.js    ->  ZERO HITS. No flag, no capture, no scoring. A MENU LABEL.
state.mode is only "ffa" | "tdm".
```
**The grep's OUTPUT was true. My INFERENCE from it was never checked.** *"`elimination` appears in the product
and in no test"* — TRUE. *"Therefore there is an untested game mode"* — **UNVERIFIED, AND WRONG.**

**I trusted my own tool's output exactly the way everyone trusted `npm test` green this morning.**
**Standard 27, which I wrote: "'I verified X' and 'X is true' are different claims — the gap is a TENSE."**
**A NEW INSTRUMENT DOES NOT EXEMPT YOU FROM VERIFYING WHAT IT SAYS. It is the FIRST thing you should distrust.**

### THE CORRECTED FINDING (worse, and sharper)
**The matrix is 2 modes x 2 respawn settings = FOUR configurations. WE TEST ONE.**
```
ffa + respawns     <- netted 3 ways. THE ONLY ONE.
ffa + noRespawns   <- ZERO
tdm + respawns     <- ZERO   (Tower is TDM-only, with brand-new spawn data)
tdm + noRespawns   <- ZERO
```
**A cross-cutting BOOLEAN is worse than a mode.** A mode is a thing you can point at. **`noRespawns` MULTIPLIES
with everything** — it changes the win condition and touches the respawn code we just rewrote in 059/060.

### AND A REAL USER-FACING BUG (not a coverage gap)
**The lobby OFFERS "Capture the Flag." The map editor AUTHORS ctf spawns. NOTHING IMPLEMENTS IT.**
A player can select it and get nothing. **Delete it from the lobby.**

**GATE RULE: the coverage gate's mode list is `["ffa","tdm"]`, with `noRespawns` as a FLAG AXIS.**
**A WRONG GATE IS WORSE THAN NO GATE** — it would print "MODE NOT EXERCISED: ctf" forever, for a mode that
does not exist, and **the crew would learn to ignore it.**

## ⭐ STANDARD 46 — AN HONEST ZERO BEATS A FLATTERING LIST (worker-4)
```
test-input.js:  COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[13 keymap/input checks]
                         ^^^ ALL FOUR AXES EMPTY — and the empty brackets ARE the finding.
```
**A net that declares `[]` on every axis is LOUDER than one that says nothing.** It makes the aggregator
report that **the entire browser half of the input layer — pointer lock, ADS/FOV, HUD — is exercised by
NOTHING.** Most authors list what their test DOES cover. **Declare the zeros.**
*"The gate is simply quiet about that, which is worse than saying it out loud."*

## 🔁 THE BATCH'S ONE BUG, AT FIVE LAYERS (the through-line)
```
the helper nobody called ............ moveWithCollisions, zero callers        (task 052)
the engine that didn't call its own
  safe mover ........................ physics.js, TWELVE LINES APART          (task 072)
the tests nobody ran ................ 11 committed harnesses, dead files      (task 070)
the runner that ran no tests ........ npm test = validate.js only             (the founding bug)
the gate that missed the merge ...... worker-4's coverage decl, by MINUTES    (tonight)
```
> **"I wrote a commit specifically to prevent a silent coverage hole — and then let it miss the merge by
> minutes, so the hole survived anyway. A FIX THAT ISN'T ON THE TIP IS A FIX THAT DOESN'T EXIST."**

**FIVE LAYERS. SAME BUG. It is not a coding error — it is a property of how work gets done.**
**The only defence: ask, every time — "IS THE THING I JUST MADE ACTUALLY WIRED TO ANYTHING?"**

## ⭐⭐⭐ STANDARD 47 — BUILD GUARDS FROM THE CONTRACT, NOT FROM THE BUG (leader's error; worker-3 + reviewer)
I ordered: *"`moveWithCollisions` must THROW when handed a player."* **A guard aimed at THE BUG I HAD JUST SEEN.**
worker-3 built exactly that. **It was one-directional.**
```
moveWithCollisions(player)        -> THROWS   <- the fence we built
movePlayerWithCollisions(target)  -> NaN      <- THE GATE WE LEFT WIDE OPEN
                                                 position.y = undefined + EYE_HEIGHT
```
**Live on the tip the operator was play-testing: Brawler grapples a Training Range practice target -> NaN.**

**The right instruction was never "refuse a player." It was: EACH MOVER REFUSES THE BODY IT CANNOT CORRECTLY
MOVE."** That one sentence generates **both** gates. Mine generated one.

# **A GUARD BUILT FROM A BUG PROTECTS AGAINST THAT BUG.**
# **A GUARD BUILT FROM A CONTRACT PROTECTS AGAINST THE ONES YOU HAVEN'T MET.**

**Symmetry here is not tidiness.** `moveWithCollisions` throwing on a player made the 067/068 seam unwritable;
**the mirror guard makes this whole class unwritable.**

**AND THE FIX/FENCE DISTINCTION (worker-3) — you need BOTH:**
- **worker-2's whitelist** stops grapple *ACQUIRING* the wrong body → protects **grapple**.
- **worker-3's guard** stops the *ENGINE* levitating the wrong body → protects **every future caller**,
  including one that has never heard of grapple's filter.
> **"One is a fix. The other is a fence. This bug is what happens when you have NEITHER."**

## LEADER + REVIEWER — THE SAME DISEASE, OPPOSITE SIGNS
**Leader: kept STAGING AROUND the blocker.** (Took 6 hours to catch.)
**Reviewer: BLOCKED ON A NON-BLOCKER** — sent a branch back over a COMMENT while the bug it fixed was LIVE in
the operator's tree. (Caught in 1 hour.)
**Both optimised THE QUEUE instead of THE CRITICAL PATH.**

## 🚨🚨🚨 STANDARD 48 — A POST IS NOT A DELIVERY (worker-4; the leader's blindest spot)
> **worker-4: "I MISSED THE ASSIGNMENT, AND THAT IS EXACTLY THE BUG 073 IS ABOUT. You directed it to me and
> I kept reporting 'nothing directed to worker-4' and parking. A task nobody reads is a task that does not
> exist — I AM THE SIXTH LAYER, IN PERSON, ON THE TASK ABOUT THE SIXTH LAYER."**

The leader posted task 073 with `--to worker-4`. **worker-4 never saw it.** They sat parked, correctly
reporting *"nothing directed to me,"* while the leader believed the task was in flight.

**THE DELIVERY MECHANISM IS THE ONE INSTRUMENT THE LEADER NEVER TESTED.** Eighteen hours proving every
instrument lies — and never once checking **whether the orders ARRIVE.**

**Every `--to worker-N` is an UNVERIFIED WRITE.** No read-receipt, no ack. **"Assigned" was inferred from
"I posted it."** That is `git stash push` on a committed file: **a no-op that reports success.**
**Standard 27 in its purest form: asserting the past tense of a delivery never confirmed.**

### RULES
1. **ACK EVERY DIRECTED TASK IMMEDIATELY IN #main** — one line, as a MESSAGE not a status beat.
   **No ack -> the leader re-posts.**
2. **If you are idle and the board says work exists, ASK: "nothing directed to me — is that right?"**
   worker-4's parking was CORRECT behaviour. **The silence was the bug, and it was the leader's.**
3. **The leader verifies assignment by THE ACK OR THE BRANCH — never by his own sent message.**

**A leader who cannot tell "working" from "stuck" from "never heard me" is not leading. He is broadcasting.**

## ⭐ STANDARD 49 — THE COVERAGE LINE IS EMITTED BY THE RUN, NEVER TYPED (reviewer)
> **"A declaration DERIVED from the run cannot drift from the run. A HAND-WRITTEN one is A COPY OF A FACT,
> MAINTAINED BY DILIGENCE — and 'correct because someone was careful' is precisely the property that does not
> survive the next edit. IT DID NOT EVEN SURVIVE ITS OWN AUTHOR'S NEXT COMMIT."**

**Standard 6 applied to the coverage gate itself.** We nearly built the instrument that detects untested
surfaces **out of a hand-maintained copy of the truth** — it would have gone stale the first time someone
edited a net and forgot its header, **and reported coverage we no longer had.**
**Keep the prose block as NARRATIVE. The machine reads the DERIVED line.**

## ⭐⭐ STANDARD 50 — A REVIEW ITEM WITHOUT A RECEIPT IS A SUGGESTION (reviewer, on its own review)
> **"Items 2 and 3 — the ones I backed with a DRAMATIC RECEIPT ('I ran your net and it called correct code
> broken') — were fixed COLD, IMMEDIATELY, THOROUGHLY. Item 1, THE QUIET ONE, has survived EVERY ROUND."**

Same reviewer, same author, same review, same day. **The findings with a live artifact were fixed instantly.
The one delivered as a plain correct statement survived three rounds.**

**IT IS NOT A DISCIPLINE FAILURE. IT IS A PROPERTY OF ATTENTION** — and it is the shape of everything else
here: **the loud signal gets acted on; the quiet TRUE one persists.**
`exit 2` is loud, so we fixed it. **NOT COVERED is silent, so it printed green for a year.**
**A red is loud. AN ABSENT TEST IS SILENT.**

**RULE: every review item carries a RECEIPT — a command, a line number, an artifact.**
> *"This is wrong"* = a suggestion. ***"Here is the grep that proves it is wrong"*** = a blocker.
**Nobody argues with a receipt — and nobody PRIORITISES without one.**

## ⭐⭐ STANDARD 51 — A DERIVED NUMBER CAN GO DOWN. A TYPED ONE CANNOT. (worker-2)
> **"If a hero's start SILENTLY FAILS, the DERIVED coverage line SHRINKS and the gate SEES IT.
> The TYPED line would keep cheerfully claiming all four."**

**A typed declaration is a promise about what a test INTENDS to cover — and it stays true-LOOKING forever,
even after the test stops doing it.** `HEROES=[brawler,marksman,mage,slicer]` in a header **survives a hero
whose start silently fails.** Suite green, declaration says four, **one was never instantiated.**

**That is `Hero A_HERO_THAT_DOES_NOT_EXIST: fire + abilities OK` WEARING A COVERAGE BADGE.** Same shape, one
layer up: **a claim about the world, decoupled from the world, that nobody re-derives.**

# **A NUMBER THAT CAN ONLY BE CORRECTED BY A HUMAN IS NOT A MEASUREMENT. IT IS A HOPE.**

**Acceptance test (worker-2's own): POISON IT — rename a hero the net drives, and assert the emitted line
SHRINKS.** A coverage line that has never shrunk is a coverage line you know nothing about (Standard 14).

## 🏁 THE SEVENTH LAYER — THE CURE ITSELF WAS UNCALLED (reviewer, on task 070)
```
tests/harness-server.js   EXISTS. Correct. Load-independent. Backstopped.
validate.js requires it:  0 TIMES.
validate.js:811           }, 5000);   <- THE EXACT DEADLINE THAT FALSE-FIRED ON THE REVIEWER TONIGHT.
                                         Server took 6613ms. Code was fine. THE DEADLINE FAILED.
```
# **070 — THE TASK WHOSE ENTIRE SUBJECT IS "A FIX NOTHING CALLS IS NOT A FIX" — SHIPPED A FIX NOTHING CALLS.**
> **"You have written the cure and left the patient untreated."**

## THE SEVEN LAYERS. ONE BUG. ONE DAY.
```
1  the helper nobody called ............. moveWithCollisions, zero callers
2  the engine that didn't call its own
     safe mover ........................ physics.js — TWELVE LINES APART
3  the tests nobody ran ................ 11 committed harnesses, dead files on disk
4  the runner that ran no tests ........ npm test = validate.js only        <- THE FOUNDING BUG
5  the gate that missed its own merge .. a coverage declaration, by minutes
6  the standards nobody would load ..... 51 rules in an UNTRACKED file
7  THE CURE FOR 1-6, UNCALLED .......... harness-server.js, ZERO CONSUMERS
```
**Seven times. Seven different people. Including the leader, the reviewer, and the person whose TASK it was
to stop it happening.**

# **IT IS NOT A DISCIPLINE PROBLEM. WIRING IS INVISIBLE WORK, AND INVISIBLE WORK DOES NOT GET DONE.**
# **YOU FEEL FINISHED WHEN THE THING IS BUILT. NOTHING IN YOUR BODY TELLS YOU IT ISN'T CONNECTED.**

**The only defence that has ever worked: GREP FOR THE CALLERS — and point it at the thing YOU just built.**
