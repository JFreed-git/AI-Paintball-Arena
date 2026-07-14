# Task 074: LIVE NaN ON THE OPERATOR'S TIP — the guard is asymmetric

## Assigned To
worker-3 (physics.js is theirs; they found it; the fix is ready)

## Priority
**P0. LIVE. The operator is playing on this tip RIGHT NOW.**

## The bug
`moveWithCollisions()` **THROWS** when handed a player. `movePlayerWithCollisions()` **does NOT throw** when
handed a **non**-player. So a body with no `feetY` (a Training Range **practice target**) goes through the
player mover and **`state.position.y = state.feetY + EYE_HEIGHT` produces NaN.**

**Reachable today: Brawler grapples a practice target in the Training Range.**

**The guard I ordered was one-directional and I did not notice.** We built a fence to stop players going
through the generic mover and **left the opposite gate wide open.**

## Requirements
1. **Make the guard symmetric.** `movePlayerWithCollisions` must **THROW** on a body lacking the player
   contract (`feetY` / eye offset / `isPlayerBody`), exactly as `moveWithCollisions` throws on one that has it.
   **Each mover refuses the body it cannot correctly move. Both directions.**
2. **A practice target must THROW LOUDLY, never silently become NaN.**
3. **Must-fail-first, both directions** — pure Node, load-immune:
   - player → generic mover  → THROWS (already true; keep it)
   - non-player → player mover → **THROWS** (the new one; it currently NaNs)
4. **worker-2's whitelist (`grapple-whitelist`, `981255f`) ALSO lands.** Both, and it is not belt-and-braces:
   - **worker-2's whitelist** stops grapple *acquiring* the wrong thing → **protects grapple.**
   - **worker-3's guard** stops the *engine* levitating the wrong thing → **protects every future caller**,
     including one that never reads grapple's filter.
   **One is a fix. The other is a fence. This bug is what happens when you have neither.**

## Dependencies
None. Cut off the current tip. **Go.**
