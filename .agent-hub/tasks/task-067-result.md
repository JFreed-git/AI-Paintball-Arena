
---

# FOLLOW-UP — `worker-2/task-067-followup` @ `e9417ad`

**067 was staged onto the tip (`0b9d749`) on top of 068. Both branches were correct. The merge
was clean. The result was broken.**

068 split the y-contract out of the mover:

| function | writes |
|---|---|
| `moveWithCollisions()` | `position.x`, `position.z`, `feetY`. **Not `position.y`** — it will not guess an entity's y convention. |
| `movePlayerWithCollisions()` | the above, then restores the player rule: origin rides `EYE_HEIGHT` above the feet. |

067's call sites were written against the **pre-split** helper, which *did* restore that
invariant. After the merge, dash and grapple passed a **player** to the **generic** mover.
Measured on the tip: **the player's eye sits 0.400 units below where it belongs after a dash.**

**Fix:** dash and grapple call `movePlayerWithCollisions`. The drone keeps its own 3D push-out
and uses neither mover — but its comment had justified that by the y-behaviour 068 removed, so
the comment had become a lie and is corrected.

## Why every instrument said yes

- **git merge** — clean. Different files. Nothing to conflict *on*.
- **npm test** — green. Physics re-derives `position.y` next frame, so the bug **self-heals** one
  frame later and the smoke test never sees it.
- **the caller-grep gate** — green. `moveWithCollisions` *has* a caller now. The **wrong** one.
  The gate asks "is it called?", never "is it called **correctly**?"
- **worker-3's y-contract test** — green, correctly. It tests `physics.js`. The bug isn't there.
- **my own 067 harness** — **green.** It asserted x/z stop positions and never looked at y. It
  still passes *"player STOPPED at the wall"* on the broken tip.

Not one of those checks is broken. Every one checked a proxy. The thing none of them could check
is whether **the caller and the callee still agree** — a fact about a **seam**. A seam lives in no
single file, so it lives in no single file's test, and `git merge` only guards seams that collide
on a *line*.

Every other trap this batch was one file lying about another. **This was two files each telling
the truth.**

## The third clause for the gate

1. A fix nobody calls is a fix that doesn't exist. *(leader)*
2. Grep proves a name is present, not that it's consumed. *(worker-3)*
3. **When you change a shared contract, the callers you must re-check are the ones that DIDN'T
   conflict.** A clean merge across two branches that touched the same *contract* in different
   *files* is not evidence of agreement — it is the **absence** of evidence, and it looks
   identical to success.

Cheap and concrete: `git log <base>..<tip> -S'moveWithCollisions'` across **every in-flight
branch**, not just the ones that conflicted.

## Verification

The harness now spies **both** movers separately and asserts the player y-invariant after dash and
after a grapple pull — *the thing that actually broke*.

| | broken tip `0b9d749` | `e9417ad` |
|---|---|---|
| dash | wrong mover; **y off by −0.400** | `movePlayerWithCollisions` ×4; invariant held |
| grapple | wrong mover; **y off by −0.400** | `movePlayerWithCollisions` ×6; invariant held |
| old x/z assertions | **still PASS** ← how it got in | pass |
| **result** | **4 CHECKS FAILED** | **20/20 PASSED** |

`npm test` green. 050 + 051 harnesses and worker-3's physics tests re-run as regression: all pass.

---

# NOT COVERED — worker-2, stated rather than left silent

Per the leader's third lane: `exit 1` = RED (loud), `exit 2` = BLOCKED (loud), **NOT COVERED = silent,
and prints green.** No exit code exists for a question nobody asked. So here is what my work does
**not** ask.

## The big one: NONE of my three nets ever drives FFA

```
                                  startFFAHost/joinFFA    startTrainingRange
verify-collision-callsites.js              0                     8
verify-ability-lifecycle.js                0                     5
verify-dronepilot-cc.js                    0                     2
```

**All three are Training Range only.** The ability system runs in FFA as well (`modeFFA.js` ticks
`entry.entity.abilityManager`), so every fix I shipped — the dash/grapple/teleport/drone call sites,
the interrupted-flag lifecycle, the killable Command Center — is **exercised by my nets in exactly one
of the two modes the game has.** And FFA is the mode the operator's game was actually broken in.

This is not a claim that they are broken in FFA. It is a statement that **my green says nothing about
FFA**, and until now it did not say so out loud.

## The rest, by area

| Area | Covered | NOT covered |
|---|---|---|
| dash / grapple / teleport / drone (067) | Training Range, local player, fixed-dt ticks | **FFA. Remote/networked players. The host-authoritative sync path.** Real look-direction (I force `_dashDir` to remove the camera from the equation). |
| grapple whitelist (`instanceof Player`) | nothing — **zero runtime verification.** Three attempts, all exit 2 (Chrome could not launch at load 35–63). | **Everything.** The argument is structural only: a whitelist cannot be outrun by a new candidate type; a blacklist always can. That is an argument about the artifact, not a proof. |
| ability lifecycle (051) | death → `resetForRound()` → respawn | **hero swap. round end. disconnect. `clearAbilities()`.** `onEnd`'s `interrupted` contract is proven on ONE of its four teardown paths. |
| Drone Pilot CC (050) | local CC takes damage and dies | **LAN / remote CC damage.** The host-authoritative path where a *client's* shot damages the host's CC is untested. |
| heroes roster (063) | `index.html` boot, all 5 heroes | **`dev.html` / the Electron workbench** — never booted by any net. |
| all three nets | assertions are load-immune (fixed-dt, in-page, deterministic) | they need a **browser**, so on this hardware they can be *blocked* (exit 2) even when the code is fine. |

## Why I am writing this down

The batch's founding fact was *"npm test green on a game that threw on frame one."* That was never a
misclassified failure — **there was no test to misclassify.** The green was honest; it just meant
"the part we test is fine", and nobody had counted the part.

A green with no inventory is a green you cannot audit. Mine now has one.
