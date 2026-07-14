# 076-followup — the four physics nets emit their coverage, derived from the run

**worker-3** · branch `worker-3/task-076` @ `a3f82a7` (on top of `3795866`, the 076 fix)
**Status: DONE.** 4 files, tests only. No product code.

*(Leader's directive, msg-1272: "After 076 (not before): your three physics nets are the ONLY ones
still emitting no COVERAGE line... Emit it from the run, never type it, poison-control it.")*

---

## The gap

```
⚠ NO COVERAGE LINE  tests/physics-collision.test.js
⚠ NO COVERAGE LINE  tests/physics-invariants.test.js
⚠ NO COVERAGE LINE  tests/physics-pointclear.test.js
```

**By 070's own premise, a net that emits nothing is indistinguishable from a net that does not
exist.** So `npm test` could not report that the strongest physics coverage in this repo existed at
all. These were the last silent nets.

## The emit — derived, never typed

A name enters the list **only when its check has actually PASSED**. So deleting a check, renaming it,
or breaking it makes the emitted list **SHRINK**. The line can under-claim; **it cannot over-claim.**

- Printed **after** the verdict — *a declaration emitted before the work is a promise, not a
  measurement.*
- Printed **even on failure** — because the shorter list **is** the signal.

**`MODES` / `ROLES` / `HEROES` / `MAPS` are empty BY CONSTRUCTION, and that is the honest answer, not
modesty.** These are tier-1 nets: they run `physics.js` under `vm` against plain objects. They boot no
mode, join no socket, instantiate no hero, load no map. **An over-claiming axis would make a real
blind spot INVISIBLE rather than merely unmeasured** — which is worse than silence.

*(Tempting over-claim I refused: `physics-walking.test.js` names all five heroes in its `ROSTER`. It
does **not** load `heroes/*.json` — it hardcodes their sprint speeds. So `HEROES=[]` is the truthful
answer, and the guard would have happily accepted `HEROES=[slicer,...]` because they are real hero
ids. **A guard that checks "is this a real hero" cannot check "did you actually exercise it."**)*

## POISON CONTROL — all four, not a sample

A typed line cannot shrink. A derived one must. **Break one check in each net; the emitted list must
lose exactly that name:**

```
                              base -> poisoned   exit   restored
  physics-collision.test.js     16 -> 15          1       16      SHRANK ✅
  physics-invariants.test.js    14 -> 13          1       14      SHRANK ✅
  physics-pointclear.test.js     9 ->  8          1        9      SHRANK ✅
  physics-walking.test.js       19 -> 18          1       19      SHRANK ✅
```

Structural check — **there is no hand-typed list to rot**:
```
grep -c "NET=\[" tests/physics-*.test.js   ->   exactly 1 per file
                                                (the string-concat emit, not a literal)
```

**Result:** `NO COVERAGE LINE` warnings in tier-1: **0**.

## `physics-walking.test.js` emits too, though nothing runs it yet

The runner's suite list (`TIER1_NET_SUITES`) is still a **hand-typed literal**, and `physics-walking`
is not in it — that is **task 078** (derive the suite list from disk). I emitted from it anyway, so
that **when 078 lands, this net arrives already honest** instead of needing a follow-up. Its 19 checks
— the tunnelling suite and both mover guards — are currently coverage the runner cannot see.

## NOT COVERED

1. **I did not verify the aggregator's *arithmetic*.** I confirmed `validate.js` reads and prints all
   three lines and that the `NO COVERAGE` warnings are gone. **I did not check that its totals add up
   correctly across nets**, only that mine are consumed.
2. **The poison control breaks a check; it does not DELETE one.** A deleted `test()` call would also
   shrink the list (same mechanism — nothing pushes), but I proved the failure path, not the deletion
   path. Same code path, one inference wide.
3. **`physics-walking`'s emit is unexercised by the runner** — it is correct when run by hand, and
   nothing yet proves the aggregator will accept it when 078 wires it in.

## And a self-inflicted one, since the rule is to publish these

**Mid-task I ran `git checkout -- <file>` to undo a poison edit — and destroyed my own UNCOMMITTED
emit**, then briefly read the resulting `0 names emitted` as "the poison control failed." It hadn't;
the control had already passed (16 → 15, name correctly dropped). **My restore was the bug.** I
re-applied it, **committed first, and re-ran the control against the commit** — which is the only
reason the four-net table above is trustworthy. *(Operator's standing order is no `git stash`; the
correct move here was to commit, not to revert.)*
