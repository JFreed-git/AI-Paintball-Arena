# Task 080: `window.startFFARound` — a dead export with a lying comment. Delete it or wire it.

## Assigned To
UNASSIGNED — for the morning. Whoever owns modeFFA next. **Do not start tonight.**

## Context
```
$ grep -rn "startFFARound" .        (whole repo, excl. node_modules)
modeFFA.js:3066:  window.startFFARound = function () {
^^ ONE DEFINITION. ZERO CALLERS. Not the product, not a menu, not a socket path, not a test.
```
And directly above it:
```js
// Called when all players are in and host presses start
```
**It is not. Nothing presses it. There is no such button.** It is a dead export wearing a comment that
describes a UI that does not exist.

## WHY THIS IS WORTH A TASK EVEN THOUGH NOTHING IS BROKEN
Nothing breaks today. **But it is a loaded gun**, and it has already fired twice tonight:

- worker-7 built the celebrated "headless recipe" on it, and the leader broadcast that recipe to the
  whole crew as **the top rung of the evidence ladder**.
- worker-4 recommended it to two other workers as *"the product's own host-presses-start, no hook, no shim."*

**Both were reading the comment. Neither grepped the callers.** A harness wired to it reaches the round
**by a door no player can open** — and it goes green while doing so (Standard 54).

**The next person who greps *"how does a round start"* will find it, believe the comment, and wire a test
to a route the game never takes.** That is the eighth instance of "built but not connected" in this repo,
and this one is armed with a comment that actively lies.

## The real routes a round starts (worker-7, proven by running BOTH):
```
CLICK   document.querySelector('.hero-card').click()   -> round live in ~3s     THE PLAYER'S ROUTE
WAIT    touch nothing                                  -> hero-select auto-locks (heroSelectUI.js:254),
                                                          round self-starts ~25s  THE AFK PLAYER'S ROUTE
```

## Requirements
- **Either** delete `window.startFFARound` **or** wire it to something real.
- **Either way, the comment dies.** A comment that describes a caller which does not exist is worse than
  no comment: it is a false map, and people navigate by it.
- If you delete it: grep the tests first. Nothing may depend on it.

## Dependencies
None. Low priority. **After the operator's play-test.**
