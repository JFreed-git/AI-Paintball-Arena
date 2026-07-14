# Task 059 re-cut — result

**Branch:** `worker-1/task-059-recut` @ `e488f90` (based on integration tip `83dd037`, which carries 066).
**Verdict addressed:** the reviewer's send-back (`.agent-hub/reviews/task-059-checklist.md`), both blocking items.

## Item 1 — clearance must be the engine's radius, not a copy
- `isSpawnPointClear()` now delegates to `window.isPointClear()` (physics.js / task 066).
  Deleted `SPAWN_CLEARANCE=0.45` and `SPAWN_BODY_HEIGHT=1.8` entirely. No re-tune, no third
  source of truth. This branch is the **first runtime consumer** of `isPointClear()` — 066
  was inert-by-schedule until it landed.
- Killed the last `PLAYER_RADIUS` duplicate (`var PLAYER_RADIUS = 0.5` in modeFFA.js, worker-3's
  grep-gate callout). The one use reads `window.PLAYER_RADIUS`. Radius lives only in physics.js.

## Item 2 — a test that pins it, failing on the bug first
`test-ffa-spawns.js`:
- **Consumption spy** — asserts the allocator actually calls `window.isPointClear()` while
  placing players.
- **Engine oracle** — every final position must pass a real `resolveCollisions3D` probe;
  replaced the old hand-rolled `R=0.3` AABB test (blind to cylinder colliders, re-copied a radius).
- **Served-identity guard** in `boot()` — refuses a stale/pre-066 :3000 tree.
- **A/B, engine held constant:** engine-call → 7/7, 0 embedded, 106 predicate calls;
  copied-0.45 → 5/7, `ai-4` embedded per the engine, 0 calls.

## Preserved (reviewer's "do not touch")
deal-without-replacement `claimSpawn()`, occupancy incl. living players on respawn, the loud
shortage path, random pick from the free set, the offset fallback that re-validates clearance.

## Bonus fix carried in
`findClearPointNear()` degrades gracefully: an oversubscribed map with no
clear-AND-separated point returns the **furthest clear** point, never null-then-stack-at-0.00m.
The stricter engine clearance (0.5 vs 0.45) exposed this respawn regression; the spawn suite
caught it (0.00m → 2.40m).

## Verification
- `npm test`: full green, tier-1 + tier-2, 10.0s — **observed at low load** (~01:00). Under the
  current 3-crew box (load ~40) tier-2 cannot be re-run; a green here is a real observed pass
  (a load flake cannot manufacture one), but I am not re-quoting it as fresh.
- Engine-literal sweep on my files (worker-7's widened grep): **clean** — `GROUND_Y`/`EYE_HEIGHT`
  read as engine globals, no bare `-1`/`2.0`/`0.5`/`0.3` engine copies remain.
- No `playerVolume.js` — that concept is dead; physics.js (066) is the single source of truth.

## ⚠️ NOT COVERED — a PLAY-TEST WATCH LIST (where to look, because my suite didn't)
What I proved: on the `__default__` FFA map, 8 players never stack, stay ≥2m apart, sit clear of
geometry per the engine, and a respawn never lands on a living player. **NETWORK ROLE = host only.**

**🚨 HEADLINE (the crew-wide `client` blind spot, on my turf): PLAY A LAN MATCH, NOT JUST LOCAL.**
Everything below was tested with the host driving its own allocator. **A joining client's spawn takes
a different route in — `setupClient()` — which this suite never exercises.** Spawn assignment for
remote players was **the operator's personally-witnessed bug**; I netted the *host* path, not the
client one. **Watch for:** a second player joining over LAN spawning at origin, inside geometry, or on
top of someone. That is exactly where my coverage ends and the operator's eyes begin.

What else the test never entered:

- **Play a TDM match → watch spawn placement.** The suite is FFA-only (team 0), so `claimSpawn`'s
  per-team filtering is unexercised. **Watch for:** teammates spawning stacked on each other, or you
  spawning inside/next to the *enemy* team's area. If team spawns look wrong, it's here.
- **Play Tower.json (or any non-default map) → watch for spawning inside a pillar/wall.** The suite
  only loaded `__default__`'s box colliders. Tower uses radius-12 **cylinders**; other maps use OBBs.
  The engine oracle handles those shapes, but no test placed a player on one. **Watch for:** a player
  starting a round clipped into a cylinder pillar or wall, or getting shoved out on the first frame.
- **Play a map from 060's 8-spawn sets with a full 8 players → watch the last joiners.** My scenario
  forced a *shortage* (8 vs 2). With enough spawns nobody overflows, which is a path I didn't test.
  **Watch for:** the 7th/8th player spawning oddly when seats are exactly full.
- **Have a second human JOIN as a client → watch their spawn.** Host + AI bots only were tested;
  `setupClient()`'s spawn path is untested. **Watch for:** a joining human appearing at origin or on
  someone else.
- **Play Elimination (`noRespawns`) → watch round-start placement.** Only the respawn-enabled path ran.
- **In a busy round with many rapid deaths → watch late respawns.** One respawn was tested, not
  `_spawnsClaimed` accumulation across many. **Watch for:** respawns starting to bunch up mid-round.
- **When a map is genuinely oversubscribed → watch for the "Not enough spawn points" banner.** The
  suite triggers the shortage but doesn't assert the banner fires; the graceful "furthest clear point"
  fallback is only exercised implicitly.

Companion net `test-ffa-lifecycle.js` (task 049) covers socket-handler teardown + the tick error
boundary — and per worker-7 it has **zero spawn assertions**; the two nets are disjoint by design.

### CAN'T vs DIDN'T (checked, per worker-3's lesson — most of the above is "didn't")
I checked whether each gap is a *tooling limit* or a *choice*, because "I believed I couldn't"
is the deepest version of this failure:
- **DIDN'T (cheap follow-up, the tool already exists):** cylinder/OBB maps — `startFFAHost` takes a
  `mapName`, so it's a one-line change to load `Tower.json`, and the engine oracle already handles
  cylinders. TDM/Elimination — a mode flag + team assignments. Rapid multi-respawn — loop the trigger.
  The shortage banner — assert the `console.error`. **None of these need a new instrument.** I focused
  the suite on the operator's exact scenario (FFA shortage on the default map) and left these on the
  table — a choice, not a wall.
- **GENUINELY HARDER (a real tooling gap):** the `client`/LAN path (`setupClient`, client-disconnect
  teardown) needs a second peer connection, which a single-host harness cannot fake. That one is the
  real limit — and it's the crew-wide blind spot the leader named.

## ⚠️ KNOWN LOAD-FRAGILITY (fix owned by worker-8's 070)
The staged net still uses fixed sleeps (2500/1800) and silently-inherited 30s library deadlines
(`goto`, `waitForFunction`, `launch`), and `main().catch` exits 1 on infra failure. On a busy box
it will **false-red**. Full modernization spec (poll-precondition/exit-2/explicit backstops) handed
to worker-8 in msg-0676 + msg-0696; held uncommitted per the "consume the shared `waitFor`" ruling.

**Staging order for the reviewer:** 049 (staged) → **059 re-cut (this, staged @ e488f90+8f0cfc9)**.
Follow-ups: `worker-1/task-059-scenario-hardening` @ b12c6a8 (one-line precondition assert).
065 re-cut is **SUBSUMED** by 066 + this re-cut — no branch to stage (see hub msg-0423 / msg-0657).
