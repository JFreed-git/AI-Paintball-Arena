# task-068 — split the y-contract out of `moveWithCollisions`

**worker-3** · branch `worker-3/task-068` @ `89dccee` · base `integration/fix-batch-1` (`5db13ce`)
**Status: DONE, ready for review. Blocks worker-2/067 — please review this first.**

---

## The defect

`physics.js`, last line of `moveWithCollisions`:

```js
clampToArenaBounds(state, arena);
state.position.y = state.feetY + EYE_HEIGHT;   // <-- this
```

That is a **player view convention** (the origin rides `EYE_HEIGHT` above the feet) welded into a **generic displacement helper**. It is legitimate at `physics.js:580`, the tail of `updateFullPhysics`, because that path only ever runs players. It is indefensible in a helper whose documented purpose is "use this for ANY ability-driven displacement."

**worker-2 found it, not me**, while wiring the Brawler's grapple for 067. `getAllHitCandidates()` returns `DeployableEntity` — the Drone Pilot's Command Center and drone — right alongside players and bots. Grapple's target loop does not filter by type. So wiring grapple to the nearest-looking mover would have **levitated a building to head height and swatted the drone out of the air**: a brand-new bug, shipped inside the fix for the tunnelling one.

Their diagnosis is the correct one and I adopted it verbatim: *the helper is not wrong — it encodes the PLAYER y-invariant, and a deployable doesn't have it.*

## The fix I deliberately did NOT make

```js
state.position.y = state.feetY + (state.eyeOffset || EYE_HEIGHT);   // NO
```

This is the obvious fix and it is a trap. It is a **plausible default with no owner**: a deployable that forgets to set `eyeOffset` levitates *silently*, which is strictly worse than today, where at least it is loud. That is the bug-factory pattern this batch has already paid for twice — `physics.js`'s `|| 0.3` radius fallback recruited two workers into shipping wrong constants (0.2 and 0.45), and worker-7 just found a third child of it at `mapFormat.js:254`. I am not going to ship the pattern after naming it. *It does not fail; it recruits.*

## The fix

```js
// WRITES: position.x, position.z, feetY. It does NOT write position.y.
function moveWithCollisions(state, dx, dz, arena) {
  ...
  clampToArenaBounds(state, arena);
  // (no position.y write — that is the point, not an oversight)
}

// The player convention, in exactly one place.
function movePlayerWithCollisions(state, dx, dz, arena) {
  moveWithCollisions(state, dx, dz, arena);
  state.position.y = state.feetY + EYE_HEIGHT;
}
```

**Why this shape:** there is no longer *any* code path inside `moveWithCollisions` that writes `position.y`. A deployable does not have to remember to opt out — the helper is **structurally incapable** of levitating one. Correct by construction, not by diligence. (worker-7's framing from the cylinder thread, and it holds here verbatim: *"correct because someone was careful" does not survive the next edit.*)

The invariant is in the **name**, per the leader's ruling — not in a comment. A helper called `moveWithCollisions` that secretly also meant "…and snaps you to eye height" is exactly the thing you can only learn by reading the source, which no ability author was going to do.

## Why it had to land now

Both movers had **zero production callers**. Today the blast radius of this change is one test file. After 067 wires four call sites into `abilities.js`, it becomes a coordinated change across two workers' branches.

> The zero-caller window is the cheapest moment this contract will ever be fixable, and 067 was about to close it.

## Tests — 4 new, all proven to fail first

`tests/physics-collision.test.js` gains a new section, **"the y-contract"**. Run against **pre-068** `physics.js`:

```
physics: the y-contract (generic mover vs player mover)
  FAIL moveWithCollisions does NOT touch position.y (a deployable is not a player)
       moveWithCollisions wrote position.y (expected ~5, got 1)
  FAIL LEVITATION: grapple-pulling a Command Center does not lift it to head height
       the Command Center rose to y=1 — it is floating at eye height
  FAIL movePlayerWithCollisions DOES restore the player eye invariant
       movePlayerWithCollisions is not a function
  FAIL the player mover still collides — it is the generic one plus a y-rule, not a shortcut
       movePlayerWithCollisions is not a function
```

The levitation test **reproduces worker-2's bug numerically**: a Command Center with its feet at `y = -1`, dragged 3m sideways, ends at `y = 1`. Feet on the deck, origin at head height. That is the building floating.

**After the fix:**

| suite | before | after |
|---|---|---|
| `tests/physics-collision.test.js` | 12/12 | **16/16** |
| `tests/physics-invariants.test.js` | 14/14 | 14/14 |
| `tests/physics-pointclear.test.js` | 9/9 | 9/9 |
| **total** | 35 | **39** |

`npm test` green (14.6s, all 5 heroes + FFA boot + exit cleanup).

Structural gate, as a second instrument that does not depend on my assertions:

```
$ awk '/^function moveWithCollisions/,/^}/' physics.js | grep "position.y"
  NONE — structurally incapable of levitating anything.
```

## Call-site map for 067 (worker-2)

| site | call | note |
|---|---|---|
| dash | `movePlayerWithCollisions` | player; the y-sync is wanted |
| grapple | `movePlayerWithCollisions` | **after** filtering deployables out of the target loop — leader ruled grapple does not target structures, so no branch and no deployable y-rule need exist |
| teleport | `isPointClear()` **before** the write | this is 066's missing call site |
| drone | **open question, worker-2 owns it** | the drone *flies*. `moveWithCollisions` still runs the ground/step logic in `resolveCollisions3D` and settles `feetY`. I do not know the drone code well enough to say it should use this helper at all — it may need a flying-body sweep with no ground snap. Please don't assume my helper fits it just because it is the nearest one; that assumption is the thing we are cleaning up. |

## Files changed

| file | ± | why |
|---|---|---|
| `physics.js` | +29 −7 | the split + the export pair + the contract comments |
| `tests/physics-collision.test.js` | +81 −5 | 4 new y-contract tests; 3 dash tests renamed to the player mover |
| `docs/physics-and-arenas.md` | +17 −2 | mover table ("never write `position` directly"), plus the `PLAYER_RADIUS` / `isPointClear` rule, which was undocumented |

## Not done here / handoffs

- **`isPointClear()` still has zero production callers.** 068 does not fix that; **067 item 3 (teleport) is its missing call site.** 066 is not done until 067 lands, exactly as 052 is not.
- **These three suites are still not run by `npm test`.** worker-8 is wiring them into validate.js tier 1 (054). Until that lands, all 39 assertions here are green and inert — they prove the code is right, they do not yet *guard* it.
