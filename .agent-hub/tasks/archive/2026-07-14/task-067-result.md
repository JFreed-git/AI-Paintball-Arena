# Task 067 — result (worker-2)

**Branch:** `worker-2/task-067` @ `cbaa296` (cut from `integration/fix-batch-1` @ `d6ffe44`)
**Files:** `abilities.js` (+272/-151), `tools/verify-collision-callsites.js` (new)

---

## The finding, stated plainly

**Two engine exports were staged, tested, green — and INERT.** Before this branch,
`abilities.js` contained **zero** references to `moveWithCollisions` and **zero** to
`isPointClear`. I proved that from the bytes the server actually served, not from a grep of
my own tree:

```
$ curl -s http://localhost:4067/abilities.js | grep -c 'moveWithCollisions'   ->  0
$ curl -s http://localhost:4067/abilities.js | grep -c 'isPointClear'         ->  0
```

Task 052 shipped as "dash tunnelling guard". Task 066 shipped `isPointClear()`. Both helpers
were correct. Both had exactly one caller: **their own test.** Slicer's dash went through
walls the entire time. This task is the missing call site for both.

---

## The four movers

All four wrote position directly and left push-out to sort it out. Push-out only ever sees the
**end** point of a frame — so once a step clears the collision band, the mover lands on the far
side and push-out truthfully reports no overlap. That is the tunnel.

| site | severity | evidence |
|---|---|---|
| **dash** (`onTick`) | **LIVE P0** | No resolve at all. speed **50** × MAX_DT **0.05** = **2.5 units/tick** against a **2.25-unit** band. **2 of the 52 blocks in `maps/Arena.json` are thin enough to tunnel at the game's own dt clamp.** Not a synthetic worst case — shipped map geometry. |
| **teleport** (`onEnd`) | **LIVE** | No dt dependence whatsoever. The raycast lands on a **surface**, and a `PLAYER_RADIUS` capsule centred on a wall face does not fit. It wrote that point and prayed. This is the operator's original "teleports me a bit into the wall". |
| grapple (`onTick`) | latent | Discrete move + a *single* `resolveCollisions3D`. At pullSpeed 10 / MAX_DT that is 0.5 units/tick — it does **not** tunnel at the FFA clamp. It needs a long frame. Stating that rather than inflating it to a P0. |
| drone (`onTick`) | latent | Discrete move + 3D push-out. 0.9 units/tick at the clamp; tunnels at ~250ms frames — and **the Training Range applies no dt clamp at all**, so an alt-tab or a GC pause produces exactly that. |

## What changed

**dash** — `player.position.x/z += …` → `window.moveWithCollisions(player, dx, dz, _getActiveArena())`.

**grapple** — discrete move + one `resolveCollisions3D` → `moveWithCollisions(target, …)`.

**teleport** — now asks `isPointClear()` **before the write**, in two places:
- `_calcTeleportDest()` clamps the destination so the **ghost preview shows a spot you can
  actually stand on** (it walks back along the aim line until the engine says the point is legal).
- `onEnd` re-validates **immediately before the position assignment**. This is the guard that
  matters: nothing that can populate `_teleportDest` — a stale preview from a frame where the
  world had moved, a future caller, a network path — can put a player inside geometry.
  *My first fix only clamped at calc time; my own harness caught that the write was still
  unguarded.*

**drone** — sweeps its **own** 3D resolve (extracted to `_resolveDroneCollisions`). It
deliberately does **not** use `moveWithCollisions`: that helper is horizontal-only and ends with
`position.y = feetY + EYE_HEIGHT`. Applied to a flyer, it drags the drone to standing height
every frame. The drone needed the *technique* (substep, resolve each step), not the *helper*.

## Two bugs found while wiring, fixed here rather than shipped

1. **Grapple could yank a Command Center.** Its target loop had **no type filter**, so
   `getAllHitCandidates` offered it `DeployableEntity` (my own CC and drone) alongside players.
   A deployable does **not** hold the player y-invariant that `moveWithCollisions` restores —
   so wiring grapple naively would have **levitated the CC to eye height and slammed the drone
   out of the air**: a brand-new bug, shipped inside the fix for an old one. Deployables are now
   excluded from grapple acquisition.

2. **Teleport charged mana before reading the destination.** A confirm with no usable
   destination billed 30 mana *and* the cooldown for a teleport that never happened. A null
   destination is now a normal, reachable outcome, so that mis-ordering would fire in real play.
   Order corrected: validate, then charge.

Also collapsed the **five** duplicated FFA-then-Training arena lookups onto one
`_getActiveArena()` (my own task-039 M10 finding). The engine helpers need the arena **object**,
not a colliders array — hand them an array and they silently skip the bounds clamp.

## Proof — at the CALL SITE, not the helper

`tools/verify-collision-callsites.js` deliberately does **not** test the helpers; worker-3
already proved those. Each check has two independent halves:

- **MECHANISM** — spies on `window.moveWithCollisions` / `window.isPointClear` and asserts the
  call site *actually invoked* them. No position assertion can answer that question.
- **CONSEQUENCE** — asserts the entity did not end up on the far side of a wall.

Run **differentially** against the pre-067 integration tip `d6ffe44`:

| | pre-067 base (`d6ffe44`) | this branch (`cbaa296`) |
|---|---|---|
| dash | **0** calls, x −3.00 → **+7.00** *(through the wall)* | 4 calls, stops at **−1.13** |
| grapple | **0** calls, target +4.00 → **−5.00** *(dragged through)* | 6 calls, stops at **+1.13** |
| teleport | **0** calls, lands **inside** the wall, embedded | 3 calls, **refuses**, final position legal |
| drone | −4.00 → **+7.51** *(through the wall)* | stops at **−1.13**, altitude held |
| **result** | **8 CHECKS FAILED (exit 1)** | **18/18 PASSED (exit 0)** |

The stop positions are physically exact: −1.13 is the wall face (−0.625) minus `PLAYER_RADIUS`
(0.5).

**Regression:** `npm test` green; my 050 and 051 harnesses re-run and pass; worker-3's
`physics-collision` and `physics-pointclear` tests pass.

## A false pass I shipped into my own harness, and how it was caught

The first differential run reported **"teleport CALLED isPointClear (1x) — PASS"** *against the
unfixed base* — where `abilities.js` provably contains zero references to it. The spy was
counting **the test's own** `isPointClear()` call, made inside the spy window to verify its
setup. **A spy that can see the test is measuring the test.**

It was caught only because the harness was run against the broken tree first. Had I only ever
run it against my own fix, it would have been green, permanent, and worthless. The spy now
exposes the unwrapped originals (`s.rawClear`/`s.rawMove`) and the harness asserts with those.

This is the fourth time a check of mine has passed for the wrong reason. The differential run is
the only thing that has ever caught it.
