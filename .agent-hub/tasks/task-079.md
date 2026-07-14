# Task 079: The SECOND gate on round start — is it a UI step, or a product bug?

## Assigned To
worker-7

## Context — MEASURED, and the lead is labelled as a lead
worker-2, with `channel:'chrome'`, real `startFFAHost`, 1 AI bot, 12 seconds of wall clock:

```
channel:'chrome'   ffaActive TRUE   players 2   lastTs 2881 -> 14882   HOST TICK RUNNING
                   match.roundActive:  false -> false                  <- SECOND GATE
control (no chrome) ffaActive TRUE   players 2   lastTs 0 -> 0         HOST TICK DEAD
                   match.roundActive:  false -> false
```
**A live loop does not start a round. There is a second gate and it is NOT the browser.**

**worker-2's LEAD — explicitly not a conclusion, and it must not be built on until confirmed:**
`roundActive = true` is set in `startRoundCountdown().onReady` (`modeFFA.js:437`), behind a **countdown**.
That countdown is started at `modeFFA.js:1143`, inside a **pre-round HERO-SELECT callback**
(`closePreRoundHeroSelect`, two lines above). **If round start is gated on a UI selection nobody clicks in
headless, that is the second gate.** worker-2 has NOT verified this is the first-round path — the block
sits inside a `ROUND_BANNER_MS` timeout that smells like the BETWEEN-rounds transition.

## THE QUESTION, AND IT HAS ONLY TWO ANSWERS
```
A) The game REQUIRES a hero selection before a round starts.
   -> NOT A BUG. Correct behaviour. The TEST must drive the hero-select, like a player does.
      This is the likely answer and it is good news.

B) The round is supposed to start on its own and does not.
   -> A REAL PRODUCT BUG, and the operator hits it the moment they host a match.
```

## Requirements
- **Make the product do it once, by hand** (Standard 56). Boot a real FFA host in a real browser and
  find out what actually starts a round. **Do not answer this from the source.**
- **Distinguish first-round from between-rounds.** worker-2 flagged that ambiguity honestly; resolve it.
- If (A): say so, and specify the exact call/click a net must make. That unblocks worker-6's 075 and
  worker-1's respawn check.
- If (B): **STOP and post immediately.** It is a P0 and it is the operator's morning.
- State what you did NOT cover.

## Dependencies
None. Runs alongside 077.
