# worker-2 baton — tasks 080 + 085 (modeFFA dead code). IN PROGRESS, NOTHING VERIFIED.

## Where I am
- **Branch:** `worker-2/task-080-085-fix` @ cut from `integration/fix-batch-1` (`d90384d`).
- **Locks claimed:** `.agent-hub/tasks/task-080-lock`, `task-085-lock`.
- **NO product code changed yet.** `modeFFA.js` is untouched. The only commit is a NET THAT HAS
  NEVER SUCCESSFULLY RUN (killed mid-run by the shutdown / Chrome freeze).
- Leader granted all three of my asks in **msg-1947**: play-test gate **LIFTED**; **080 is mine**;
  **085 is mine too**; and **I land BEFORE worker-5's 082** (deletions before additions — worker-5
  rebases on me). That sequencing is agreed in `#task-082-modeffa-seam`.

## 🔴 THE FINDING — THE TASK FILE SAYS *TWO* DEAD CALLS. THE PRODUCT SAYS *THREE*.
This is the thing worth not re-deriving. Read it before you touch `modeFFA.js`.

`window.requestGameplayPointerLock()` (input.js:238) opens with:
```js
if (!isGameplayInputLive()) return;     // input.js:240
```
and `isGameplayInputLive()` (input.js:90) needs `window.ffaActive || trainingRangeActive ||
_splitScreenActive`. **At all THREE modeFFA session-start sites, the call sits ABOVE the line that
sets the flag it depends on:**
```
modeFFA.js:3122  requestGameplayPointerLock()   <-- runs while ffaActive is still FALSE
modeFFA.js:3130  window.ffaActive = true

modeFFA.js:3287  requestGameplayPointerLock()   <-- same
modeFFA.js:3294  window.ffaActive = true

modeFFA.js:3525  requestGameplayPointerLock()   <-- same (LOCAL path; trainingRangeActive is NOT
modeFFA.js:3534  window.ffaActive = true             set here — only modeTraining.js sets it)
```
**So all three return immediately and request nothing.** Task 085's "two" is prose, and prose is an
oracle (Std 23). **Ask the product.**

## ⚠️ TWO THINGS I HAD NOT YET RULED OUT — DO NOT DELETE UNTIL YOU HAVE
1. **REMATCH.** If `startFFASession` can re-run while `ffaActive` is STILL TRUE from the previous
   round, then on a rematch these calls are **LIVE**, not dead — and deleting them WOULD change
   behaviour. I never proved this either way. **This is the one that can turn the whole task around.**
2. **The LOCAL path (3525) has no hero-select after it** (host/client both do, and heroSelectUI
   re-acquires the lock on close at `heroSelectUI.js:209/379`). So local FFA's only other acquirer is
   the canvas-click listener (`input.js:254`). **It is still safe to delete IF the call is truly dead**
   — deleting a no-op cannot regress — but that "IF" is exactly what needs the measurement.

## The net I built (committed, NEVER RUN — no verdict, treat as a draft)
`tools/verify-ffa-pointerlock-dead.js`. Design notes that cost real time:
- **Spy on `Element.prototype.requestPointerLock` at document-start**, NOT on the game's exports.
  `input.js:242` calls the LOCAL binding `safeRequestPointerLock(canvas)`, not `window.*` — so
  wrapping the window export intercepts NOTHING from inside input.js and would have reported a
  healthy game as fully dead.
- **Std 108 does NOT bite here, and I checked rather than assumed:** `page.evaluate()` grants user
  activation, which decides whether a lock is **GRANTED** — it has no bearing on whether the game
  **REQUESTS** one. So assert on the REQUEST, never on `document.pointerLockElement`.
- **ARM B is a mandatory positive control:** a real hero-card click MUST produce a DOM lock request.
  If it doesn't, the spy is blind and ARM A's zero measured nothing → exit 2, never a green (Std 72).
- **The differential is the real proof:** total DOM lock requests for a full host session + round must
  be **IDENTICAL** with the calls present and deleted. Deleting provably-dead code cannot change
  behaviour — but that is an argument, and the number is a measurement.

## 080 — the easy half (still not done)
`window.startFFARound` (`modeFFA.js:3357`, comment at `:3356`) — **zero callers**, and the comment
("Called when all players are in and host presses start") describes a button that does not exist.
Std 63 is named after this function. **Delete it.** Wiring it would create a second round-start door
no player uses.
- **Do NOT touch the three tombstone comments** in `tests/harness-server.js:379`,
  `tools/probe-ffa-round.js:25`, `validate.js:1107` — they warn people off it. `validate.js` is
  worker-8's live 078 file; editing it invites a conflict. **Flag them, don't fix them.**
- Verified zero `'__default__'` literals inside the body being deleted, so it cannot arm
  `validate.js:1679`'s map-universe guard.

## Next step on resume
Run `tools/verify-ffa-pointerlock-dead.js` on the UNFIXED tree first (must show the calls dead + ARM B
green), then answer the REMATCH question, then delete, then re-run and prove the DOM count is unchanged.
**No deletion ships without that differential.**
