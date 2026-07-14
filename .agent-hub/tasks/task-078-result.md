# Task 078 — Cut the branch and wire the nine nets

**Branch:** `worker-8/task-078` — **resolve the branch, do not retype a SHA.** A SHA in a document is a
photograph of a moving thing; this line has already been wrong once, and it was wrong about *itself*.
*(At the time of writing the tip carried the wiring, the Standard-29 fix, the Drone Pilot finding, the
harness fix, and this record.)*

**`npm test` today: EXIT 1 — 14 of 14 nets EXECUTED, 13 green, 1 RED.**
The red is a real product bug, named below. **It is not fixed here.**

## What changed

`npm test` executed **4 of 18** committed net files. It now executes **14 of 19**.
The other 5 are EXEMPT and each states why in `NET_REGISTRY` — an exemption is a claim, and it rots
like any other, so it is written where it is read.

Three gates keep the wiring honest, because a registry nobody checks is a comment:

- **Orphan gate** — a net file on disk that is not in the registry HARD-FAILS the run, and so does a
  registered file that no longer exists. Its first victim was its own author. Red-armed: unregistered
  file → exit 1; removed → exit 0.
- **No fixed sleeps in wired nets** — a `sleep(2500)` is a bet on the machine. Exempts only a loop
  whose *condition calls something* (a poll re-asks the question; a counted `for` does not).
- **No `:3000` in wired nets** — one port shared by ten worktrees. A net that reaches for it can grade
  ANOTHER AGENT'S TREE and report the answer as yours.

Every tier-2 net now declares **`NEEDS_GAME_LOOP`**, measured rather than assumed. It is what the
BLOCKED triage reads: a net that drives its own `am.update(dt)` calls **cannot** have been blocked by a
dead rAF, so an exit 2 there must not get the same "the box was slow" shrug.

## The wiring is load-bearing — proven, not asserted

Remove `respawnPlayer(id)` from the FFA tick (a real severe regression):

```
OLD runner:  "All checks passed"   exit 0     <- shipped it
NEW runner:  FAILED                exit 1
```

## Nets that had been driving a DEAD GAME LOOP their entire lives

The three FFA nets booted a page whose `requestAnimationFrame` never fired: **rAF = 0, `lastTs` +0ms.**
`ffaActive` was `true` — on a corpse. They asserted against a game that was never running, and passed.
They now boot through `launchGameBrowser`/`assertGameLoopAlive` and poll instead of sleeping.

While fixing them I laundered a severe bug into exit-2 with my own poll (Standard 29, self-inflicted,
found only by running the red arm). A broken respawn now lands on the explicit assertion: **RED, not
BLOCKED.**

## 🔴 THE FINDING — `tools/verify-dronepilot-cc.js`, never executed until today

**A Drone Pilot cannot deploy their Command Center where they spawn.**

```
Training Range spawn (0,0,-5).  Floor GROUND_Y = -1.
Elevated platform (added by d64e244, "restore the FIRING LINE"):
    x[-9.75, 18.25]  z[-49.75, 2.5]  underside y = 2      <- it ROOFS the spawn
CC roof = GROUND_Y + ccHeight = -1 + 3 = 2                <- EXACTLY TANGENT
headroom margin = 0.000m       (it neither fits nor clearly does not)
```

`abilities.js:3193` rejects an overlap with a **strict `<`**, so at exact tangency the verdict is
decided by **the last bit of `feetY`**:

```
feetY === GROUND_Y exactly (-1)   ->  2.0                < 2  ->  false  ->  VALID    -> builds
feetY after one physics tick      ->  1.9999999999999996 < 2  ->  true   ->  INVALID  -> red ghost
                                      (getGroundHeight()'s raycast returns -0.9999999999999997)
```

**A 4×10⁻¹⁶ drift is the whole difference between a pilot who can build and one who cannot.**
This is also why the net passed once and then failed 8 times on byte-identical code: the verdict rode
on whether the page's loop had ticked the player yet. Not a race in the rig — a **degenerate comparison
in the product**, which a never-executed net had been hiding.

**Two independent defects. Either one cures the symptom; they are not the same bug:**

1. **Level design** — the platform roofs the spawn with clearance exactly equal to `ccHeight`.
2. **Engine** — the placement overlap test has no epsilon and is degenerate at tangency. Even with the
   platform raised, *any* surface exactly `ccHeight` above the floor makes the ghost flicker.

**Neither is mine to fix.** Routing: (1) → whoever owns `maps/training-range.json` (worker-1 authored
d64e244); (2) → the abilities/Drone Pilot owner (worker-2). This is the operator's known "Drone Pilot
has a lot of issues" — one of them, now with a repro and a number.

### What the net does about it

It asserts **headroom as pure geometry**, not `_dpPlaceValid` — an assertion on the coin-flip would
itself be flaky, and a flaky gate is worse than none. Then it **walks the pilot out from under the
platform** so the CC lifecycle is still verified rather than held hostage to a map defect:

```
15 PASS + 1 named FAIL, identical across three consecutive runs.
CC builds (500/500), takes damage, DIES, drone cleaned up, provider unregistered — all green on open ground.
```

`validate.js` also stopped hiding it: a red net's excerpt was `tailLines()`, which printed the net's
closing PASS lines and `1 CHECK(S) FAILED` — a failure with no stated reason. `npm test` now prints the
FAIL lines, so the finding reaches the reader instead of costing them a re-run.

## Still open

- `tools/verify-spawn-facing.js` stays unwired until 087 lands (Leader's ruling).
- `tests/harness-server.js` is EXEMPT: it is the shared library the nets import, not a net.
- `.agent-hub/WORKER-8-NEXT.md` is **stale** — it asks for work that is already on the tip
  (`harness-server` → 8 refs, `:3000` → 0). Flagged; not deleted without a go.

---

## 🔴 ALSO FIXED: the two bugs that ended the session (`3d1b52e`) — both in my own file

`RESUME.md` §1 named `tests/harness-server.js` as the file that ended the 2026-07-14 session. It is mine.

**1. The Dock icons.** `launchGameBrowser()` launched `channel:'chrome'` **first, unconditionally** — the
operator's real Chrome, which takes a Dock icon even under `--headless=new`. Eight agents re-running the
suite put 41 Chrome processes on their machine. **I ran the suite four times that night; every run took
that path.**

The premise that protected it — *"`channel:'chrome'` is load-bearing, the game's WebGL will not run under
bundled Chromium"* — **is FALSE, and the refutation was already committed in this repo.**
`tools/verify-{dronepilot-cc,ability-lifecycle,collision-callsites}.js` boot the **entire game** on
**bundled Chromium** with the same swiftshader flags. What bundled Chromium lacks is a **compositor** (rAF
never fires) — a *frame-clock* problem, not a WebGL one, and exactly what `newGamePage`'s timer-backed rAF
shim already covers (and hard-fails if it does not land). **An A/B that measured the frame clock got
written down as a fact about WebGL, and that drift protected the Dock icons for two days.**

Bundled + shim is now the **default**. Real Chrome is **opt-in** (`HARNESS_REAL_CHROME=1`) and says so.

```
BEFORE (real Chrome, automatic):  14 executed / 13 passed / 1 red    88.2s
AFTER  (bundled + shim)        :  14 executed / 13 passed / 1 red    80.7s   <- SAME verdicts, same red
peak REAL-Chrome processes during a full suite run : 0
operator's Chrome process count                    : 15 -> 15  (untouched)
```

**Not one verdict moved.** The preference was costing us a machine and buying nothing.

> **How it hid:** the rule *"no net may auto-run a headful browser"* was aimed at the ONE net that
> **declares** it opens a window. **Nobody audited the shared launcher that all eleven nets call.**
> **THE EXCEPTION WAS GUARDED; THE DEFAULT WAS NEVER READ.**

**2. The orphaned servers.** `process.on('exit')` **is not a reaper — it never runs when a process dies by
a signal.** MEASURED, not reasoned: `node net.js | head -1` closes the pipe → SIGPIPE → **orphans a
`node server.js` every single time.** So does Ctrl-C. So does a CI `SIGTERM`. That is how 14 orphans
accumulated on the operator's box — and how **I left two of my own**, grepping my own net's output through
`head`. (Found by counting before theorising; confirmed mine by cwd + port; killed.)

**Nobody's harness was buggy in the happy path. THE HAPPY PATH WAS THE ONLY PATH ANYONE REAPED.**

`startServer()` now installs the reaper **itself** — SIGINT/SIGTERM/SIGHUP/SIGPIPE + stdout `EPIPE` +
`uncaughtException`, each SIGKILLing every live child and exiting **2** (could-not-finish, never a green).
It lives in `startServer`, **not** in the nets: *a reaper each caller has to remember is one new net away
from being forgotten again.*

**RED ARM:** the identical `| head -1` that orphaned a server now orphans **zero**. A full suite run leaves
**zero**. **The suite is safe to run again.**

## The green I did not take

The 087 **aim gate** (`tools/verify-spawn-facing.js`) was blocked as *"UNRUN — needs Chrome."* Since
`3d1b52e` it does not: it calls the shared launcher, so it now opens bundled Chromium and leaves the Dock
empty. **I could have run it and closed the last item on the board. I did not.**

The gate on **my** tree would grade **my** maps — which still hold radians — while 087's re-authored
degrees live on `worker-3/task-087-rail`. **A green from me would have been true and worthless.**

> **A green from the wrong tree is not a green. It is a correct answer to a question nobody asked.**

**BOTH GREENS OR 087 DOES NOT MERGE — and the aim gate must be run ON 087'S TREE.**

## Next step

See the **NEXT STEP** section appended to `.agent-hub/tasks/task-078.md`: make the runner cross-check each
net's `RUNNER: auto|manual` / `launches Chrome:` **header declaration** against `NET_REGISTRY` and
**hard-fail on disagreement** — approved by the leader, deliberately **not built** (a clean shutdown beats
one more improvement). It lands with the 087 merge, which is also when
`tools/verify-facing-unit-seam.js` and `tools/verify-spawn-facing.js` get wired.
