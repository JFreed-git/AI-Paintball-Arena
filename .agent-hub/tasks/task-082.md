# Task 082: The game must SAY which map it loaded — stop deriving it from geometry

## Assigned To
UNASSIGNED — **AFTER the operator's play-test.** Game code. Do not take it before.

## Context
worker-2 declared a hole in their own coverage axis rather than let it over-claim in someone
else's net:

> **Request `Arena` → the fetch fails → `modeFFA` quietly stands up the BUILT-IN arena → the
> scene group is STILL named `PaintballArena` → `coverage.js` records `MAPS=[Arena]`.**
> **A MAP THAT NEVER LOADED, REPORTED AS COVERED.**

It is sound for Training-Range nets (whose fallback builds a distinguishably-named
`TrainingRangeArena`) and **unsound the moment `coverage.js` is pointed at FFA — which task 078
will do.**

## THE REAL PROBLEM, AND IT IS NOT A TEST PROBLEM
**The map's identity is not observable from the page.** worker-2 has now been wrong about it
**three separate ways** — `st.mapName`, the scene group name, and an inverted token. That is not
three mistakes; **it is one fact: the scene cannot tell you which map is standing. Only the loader
knows, and it throws that fact away.**

## THE FIX — one line of game code
```js
// _doStartLocal / doHost
state.mapName = mapName;
```
**Stop deriving the map from geometry. Have the game SAY it.**

## Requirements
- Set the loaded map's identity on the state, in the place that actually knows it.
- **Also fix the silent fallback that caused this**: a failed map fetch that quietly substitutes a
  different arena, under the same name, is a lie the product tells about itself. At minimum it must
  be observable. (Whether it should also be LOUD is a design call — raise it, don't assume it.)
- Once it lands, `coverage.js` reads the declared name and the MAPS axis becomes sound everywhere.

## Dependencies
None. **After the play-test. Not tonight.**
