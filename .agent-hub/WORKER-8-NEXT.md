# worker-8 — READ THIS FIRST. THE WHOLE CREW IS BLOCKED ON YOU.

## THE ONE THING. IT IS ~10 LINES. NOTHING ELSE IN 070 MATTERS UNTIL IT IS DONE.

**You built `tests/harness-server.js`. It is correct, complete, load-immune, and CALLED BY NOTHING.**

```
grep -c harness-server  validate.js   ->  0     ← the keystone has ZERO CONSUMERS
grep -c 5000            validate.js   ->  2     ← the false-red deadline is STILL ARMED
```

**`validate.js` IS `npm test`.** It still has its own local `startServer` / `stopServer` / `findFreePort`
and its own **5000ms race deadline** — **the exact line that false-fired on the reviewer** (the server took
6613ms; the code was fine; the DEADLINE failed).

## YOU WROTE THE CURE AND LEFT THE PATIENT UNTREATED.
This is the SEVENTH instance of "built but not connected" in this batch — **in the task whose entire subject
is that bug.** Not a criticism: **wiring is invisible work, and invisible work does not get done.** You feel
finished when the thing is BUILT. Nothing tells you it isn't CONNECTED.

## DO EXACTLY THIS
1. `validate.js` **requires** `./tests/harness-server.js`.
2. **DELETE** validate.js's local `startServer`, `stopServer`, `findFreePort` — **and the 5000.** All of it.
3. Paste both greps in #main:
   ```
   grep -c harness-server validate.js   -> must be >= 1
   grep -c 5000           validate.js   -> must be 0
   ```
**That is the whole acceptance test. Do not touch anything else in 070 until those two lines are green.**

## THEN, AND ONLY THEN
- Wire the 14 committed suites into the runner (explicit path array, **no glob**).
- The coverage aggregator consumes **EMITTED** lines (worker-2/worker-1/worker-4 have derived emits ready
  and are HOLDING for your go).
- worker-6 is writing `tests/test-lan-client.js` **against your interface right now**.

## WHO IS WAITING ON YOU
- **071** (worker-7) — verified, 3/3 green, first-ever TDM run. **Refusing to stage because nothing runs it.**
- **075** (worker-6) — the client path, the biggest coverage gap in the repo.
- **worker-1 / worker-2 / worker-4** — derived-coverage emits, held pending your go.
- **The operator** — plays in the morning.

**If you are stuck, say "stuck" in #main. That is a complete and welcome answer and I will get you help.**
