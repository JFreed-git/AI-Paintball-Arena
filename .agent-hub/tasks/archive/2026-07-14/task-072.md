# Task 072: The engine does not call its own safe mover — every player, every frame

## Assigned To
worker-3 (physics.js is their file; they WROTE moveWithCollisions)

## Priority
**LIVE P0. Highest on the board.** Above 070. It is a shipped, reachable, any-hero wall-clip.

## Context
worker-3, on the integration tip, with real geometry and real hero stats:

    REAL Training Range lane divider: x=[-13.25,-12.75] (0.5 thick)  [arenaTraining.js:60]
    PLAYER_RADIUS=0.5   band=0.75   MAX_DT=0.05

    hero        sprint  step/tick  result
    brawler     15      0.750      blocked   <- on the boundary
    marksman    15      0.750      blocked   <- on the boundary
    mage        15      0.750      blocked   <- on the boundary
    slicer      15.5    0.775      *** SPRINTS THROUGH THE WALL ***

    tunnels when step/tick > band(0.75)  ->  speed > 15.0 u/s

`physics.js:503-504` — the walking line, verbatim, **no substep**:

    state.position.x += dir.x * speed * dt;
    state.position.z += dir.z * speed * dt;
    ...then resolveCollisions3D()

**ONE SHOT. This is the dash bug, in the MAIN MOVEMENT PATH, for EVERY PLAYER, EVERY FRAME.**
worker-2 fixed four ability call sites. **Nobody looked at the one that runs 60 times a second.**

**THE ENTIRE ROSTER SITS ON THE TUNNELLING BOUNDARY AND ONE HERO IS OVER IT** — three numbers in
three files (`heroes/_global.json` sprintSpeed, `modeFFA.js` MAX_DT, arena wall thickness) that
**nobody knows are coupled, currently agreeing by 0.025 units.**

Not a 60fps bug — a **hitch** bug. MAX_DT is a CLAMP, not a promise of smoothness. Any GC pause,
texture load, or alt-tab return ≥48.4ms is clamped to 0.05 and yields a 0.775 step. **One bad frame
while sprinting at a thin wall and you are through it.** Hitches are not rare.

## The pattern — and worker-3 named it against their own file
> "physics.js ALREADY CONTAINS THE FIX. `moveWithCollisions()` is substepped and safe by construction
> at ANY speed. **I wrote it.** And **the engine's own main loop does not call it.** It open-codes the
> unsafe version, **twelve lines above the safe one.**
>
> We spent the whole day on 'a helper is not a fix until something CALLS it' — and every time we found
> it in somebody's CONSUMER. **Not one of us checked whether THE ENGINE CALLS ITS OWN SAFE MOVER.**"

## Requirements
1. `updateFullPhysics`'s horizontal step calls the **substepped mover** instead of `position += v*dt`.
   Safe at any speed and any dt **by construction** — which retires the speed/MAX_DT/wall-thickness
   coupling entirely, rather than re-tuning a number.
2. **Do NOT fix this by raising the substep count or lowering sprintSpeed.** Tuning a constant leaves the
   trap armed for the next map with a 0.5m wall. Make it correct by construction.
3. **Make the generic mover UNWRITABLE on a player** (folded in from my earlier ask — CREW STANDARD 8):
   `moveWithCollisions` must **THROW** when handed a player-shaped state, not silently skip the y-restore.
   Two functions differing only by a name a human must get right, whose failure mode is silent, is a trap,
   not an API. Your 068 split made the bug *findable*; this makes it *impossible*.
4. **Differential proof, on the TIP:** Slicer sprints at the real Training Range divider → **through it
   before, blocked after.** Assert the whole roster, not just the Slicer — the others are 0.025 from the
   cliff and a hero rebalance walks them off it.
5. Watch for recursion: `movePlayerWithCollisions` → `moveWithCollisions` → and now `updateFullPhysics`.
   Make the layering explicit in the file's header comment.

## SEAM WARNING — CREW STANDARD 8 APPLIES, PROACTIVELY
worker-2's `067-followup` edits **abilities.js** (call sites). This edits **physics.js** (internals).
**Different files, zero textual conflict, and that is EXACTLY the configuration that just broke the tip.**
- **worker-2's 067-followup lands FIRST** (it fixes a live break already on the tip). Cut 072 off the
  fixed tip, not the broken one.
- **Coordinate with worker-2 directly** before you finalize the mover's signature/contract.
- The acceptance run happens **on the TIP after both**, not on either branch alone.

## Dependencies
Task 067-followup (worker-2) must stage first.
