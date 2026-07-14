# Task 084: The runner still calls the bug it caught "benign" — two typed coverage lies

## Assigned To
worker-8 (owns validate.js)

## Context
worker-4 found one. **There are two.** Both on the tip, both TYPED, both false:

```
validate.js:1757   recordCoverage('pointer lock', false, 'no net exercises it');
validate.js:2083   recordCoverage('pointer lock', false, 'no net exercises it (also the source of
                                                          a benign boot pageerror)');
```

**Three false claims, in the file that grades the game:**

1. **"benign"** — it was `modeFFA`'s raw `requestPointerLock()` throwing at boot. **It was not benign.
   It WAS the bug.** Nine call sites, three in FFA, fixed in 081 (`fa8ab19`, on the tip).
2. **"no net exercises it"** — **worker-8's own FFA net tripped over it on every single run.** It is
   the only instrument that ever caught the real-boot arm of that failure.
3. **It is TYPED. Nothing re-derives it.** So it will keep saying *benign* to the next person who sees
   that error — and **"someone already looked at this and it's fine" is exactly why it lived this long.**

## THE POINT, WHICH IS BIGGER THAN TWO LINES
A hand-typed coverage claim does not just go stale — **it goes stale in the flattering direction, and
then it actively defends the bug.** This is Standard 51 (the run emits; the author never types) and
Standard 63 (a comment is not a caller) meeting in the worst possible place: **the file that decides
what "green" means.**

## Requirements
- Delete or correct **both** lines. **Do not type a replacement claim** — derive it, or say nothing.
- If the axis is genuinely uncovered, it must say **UNDECLARED**, not a story about why it's fine.
- Grep for any other `recordCoverage(...)` with a hand-typed justification and treat them the same way.
  **worker-4 found one, I found two — assume there are more.**

## Dependencies
None. ~30 seconds of edit. Do it before you sign off.
