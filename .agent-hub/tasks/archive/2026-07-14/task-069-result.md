# Task 069 — result: the FOV control cannot disagree with the engine

**Branch:** `worker-2/task-069` @ `aa4b883` (based on tip `333b63f`). `npm test` exit 0.
**Status:** done, awaiting review.

## What shipped

`crosshair.js` already owned `camera.fov` (via `setDefaultFOV`, see the comment block at ~:374).
It now also owns the **bounds**, as an exported contract:

```
crosshair.js   FOV_MIN / FOV_MAX / FOV_FALLBACK   + clampFOV(n)   -> window.*
menuNavigation bindUI():  fovInput.min = window.FOV_MIN
                          fovInput.max = window.FOV_MAX      <- the slider's range comes FROM the engine
                          every clamp goes through window.clampFOV
```

`clampFOV` is the same function the engine uses internally (`readSavedFOV`, `setDefaultFOV`), so there
is one clamp implementation, not two sharing constants. Junk input returns `FOV_FALLBACK` rather than
`NaN`, so nothing can write `NaN` into `camera.fov`.

## It was FIVE sites, not two

The task named `crosshair.js:381` and `menuNavigation.js:81`. Enumerating the whole FOV path found
three more that nobody had listed:

| site | was |
|---|---|
| `crosshair.js:381` | `var FOV_MIN = 50, FOV_MAX = 110, FOV_FALLBACK = 75` — the owner, but a local `var` |
| `crosshair.js:240` | bare `: 75` in `spreadRadToPx` — **140 lines from the `FOV_FALLBACK` it should have been** |
| `menuNavigation.js:81` | `Math.min(110, Math.max(50, parsed))` |
| `menuNavigation.js:99` | a **second** hardcoded clamp in the `input` listener, plus a bare `|| 75` |
| `index.html:68` | `min="50" max="110" value="75"` |

`index.html`'s attributes are now a pre-paint placeholder only — `bindUI()` overwrites them.

**Do not "fix" this by exporting only the constants.** `menuNavigation` would then re-assemble its own
`Math.min/max` from them — still two clamp implementations, just sharing numbers. Export the *function*.

## Load order (checked, not assumed)

`crosshair.js` (index.html:271) loads before `menuNavigation.js` (:295), and the FOV block is inside
`bindUI()` which runs later still. So the exports are always present. If they are **not**,
`menuNavigation` **throws** — it does not fall back to a literal. A script-order regression must be
loud, not papered over by re-introducing the exact numbers this task removes.

## Verification — the test changes the ENGINE, not the numbers

A test that compares today's two values passes on the broken code the moment they happen to agree —
which they did, by luck of diligence, right until someone edited one. So the probe **widens the
engine's ceiling and asks whether the control follows.**

```
engine max 110, fixed code -> slider max 110   PASS
engine max 120, fixed code -> slider max 120   PASS   the control follows
engine max 120, OLD code   -> slider max 110   RED    the bug, reproduced
```

Probe: `scratchpad/probe-fov-contract.js` (not committed — reproduce by editing `FOV_MAX` and
reloading; the assertion is `fovInput.max === window.FOV_MAX`).

## Two mistakes of mine, recorded so the next reader doesn't repeat them

**1. My probe printed `PASS: clampFOV enforces the engine ceiling` against code that exports no
`clampFOV` at all.** `Number(null) === Number(null)` is `0 === 0`. Two vacuous passes on the red arm,
in the net written to catch vacuous passes. Guard every comparison on the value *existing*; the red
arm now fails 7 checks instead of 5.

**2. I destroyed my own uncommitted fix.** I did the red-first proof correctly
(`git checkout <base> -- <files>`, never `git stash`) — then "restored" my work with
`git checkout worker-2/task-069 -- <files>`. **I had not committed, so the branch's tree WAS the base:
I restored the bug over my own work.** `git checkout` printed nothing and exited 0.

> **The pinned red-first rule silently assumes your work is committed first. COMMIT BEFORE YOU
> CHECKOUT THE BASE OVER YOUR OWN FILES.** One file survived only on an unrelated backup; the other
> was retyped from scratch.

## Not covered

- No permanent net. The contract is now single-source, so a regression requires someone deliberately
  re-hardcoding a bound — but nothing in `npm test` would catch it if they did. A tier-1 assertion
  (*`fovInput.max` must equal `window.FOV_MAX` after `bindUI`*) is cheap and would fit under 078.
- `dev.html` has no FOV slider today. If one is added, it must use the same exports.
