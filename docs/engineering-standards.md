# Engineering Standards

These rules were not written from theory. Every one of them was paid for by a bug that shipped,
in this codebase, and each says what to *do*, not what to believe.

The origin: `npm test` printed green while the game threw an exception on the first frame. The
suite was not broken. **It was measuring something other than what its green implied** — and every
layer we built to catch that turned out to have the same defect, one level up.

---

## The ten rules

**1. A green means only what it measured. Ask what question your green actually answers.**
`npm test` was green on a game that crashed on frame one, because nothing in it ever booted FFA.
A pass is a statement about the checks that ran, not about the code.

**2. A helper is not a fix until something CALLS it.** Grep for callers.
A dash-tunnelling guard was reviewed, approved and staged — and the call site lived in another
file, so nothing ever invoked it. Zero callers means the fix does not exist, however good the diff.
When you change a contract, grep for callers of the *old* one too.

**3. Never write the past tense of a check you have not run.**
"I verified X" and "X is true" are different claims, and the gap between them is a tense. The
sentence is easy to write before the command is easy to run, and that asymmetry is the bug.

**4. A missing or unrunnable test is a HARD FAILURE. `exit 2` (BLOCKED) is the loudest result, never a skip.**
Exit 0 = pass. Exit 1 = RED, the code is wrong. Exit 2 = BLOCKED, the harness could not run — fix
the box, do not touch the code. **BLOCKED still fails the run.** The moment it becomes tolerable,
every catastrophic bug acquires a hiding place, because the bugs that stop the app booting are
exactly the ones that break preconditions and land in exit 2.

**5. No fixed sleeps and no inherited library defaults — poll the post-condition. A clock may never reach a verdict.**
A timer is a proxy for readiness that is not even correlated with readiness, only with the wall
clock. `puppeteer.launch()` with no `timeout` carries a silent 30-second deadline nobody typed.
Deadlines are backstops; only assertions may decide.

**6. Prove non-vacuity by showing the RED.** A check that has never failed is one you know nothing about.
A test written for a bug must fail on that bug. If it cannot fail — because it asserts something
satisfiable by its own input, or by nothing happening at all — it is not a test. Sabotage the code
and watch it go red before you trust it green.

**7. State your NOT COVERED.** A green with no inventory is a green you cannot audit.
Not a disclaimer — a watch list. Say which modes, heroes, maps and roles you exercised, and name
the ones you did not. An honest empty list is more informative than a flattering one.

**8. Call the engine; never copy its constants.**
A copy does not have to drift to be wrong — it can be born incomplete. A map validator modelling
the player as a 0.3-radius box, while the engine used 0.5, authored spawn points that the engine
then rejected. Stop maintaining agreement; make disagreement impossible.

**9. "Untestable" is a claim. It needs evidence like any other.**
So does "that can't happen", "it's covered", and "the box was just busy". Go and look. Every
instrument in this repo lied at least once: the suite, the validator, the verifier, the port, the
environment, and the people writing the reports.

**10. A clean merge is not a correct merge.**
Two correct branches touching different files can merge with zero conflicts and still break the
game — the defect lives in the space between them, where no per-branch review can see it. A stale
branch does not merely lack the fix; it will silently *delete* someone else's, with no conflict.

**11. A declaration must be EMITTED BY THE RUN, never typed by the author.**
A hand-written coverage line is a copy of a fact, kept true by diligence — and it stays
true-*looking* forever after the run stops doing it. `HEROES=[a,b,c,d]` typed in a header survives
a hero whose start silently fails: the suite goes green, the header still claims four, and one was
never instantiated. **Only a derived number can go DOWN.** A number that can only be corrected by a
human is not a measurement, it is a hope. The author of this rule typed a coverage line into a chat
message, told another agent it was in the file, and it was never in the file at all.

---

## Building an instrument? It needs two controls.

Any check — a test, a grep, an audit, an oracle — can fail in two directions, and you must
disprove both:

- **Positive control:** feed it something you know is TRUE. If it cannot see that, it is **blind**,
  and its silence about anything else means nothing.
- **Negative control:** feed it something you know is FALSE. If it reports that, it is
  **over-sensitive**, and it will hand you a confident, detailed, wrong answer.

A blind oracle is silent and you notice. An over-sensitive one is loud and you believe it.

Prefer a source that is **partitioned by owner by construction** (a git ref) over one you must
filter down to yourself (an author field, a commit message, a shared history file) — every filter
we tried was over-broad, and an over-broad filter does not fail loudly.

---

## The evidence

The full record — 46 standards, each with the bug that produced it, the false result it would have
prevented, and who found it — lives in `.agent-hub/pinned.md`.

Read it when a rule here seems excessive. Every one of them looked excessive until it happened.
