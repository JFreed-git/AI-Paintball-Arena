# THE ARTIFACT-SIDE MERGE LEDGER — for task 088

Derived MECHANICALLY from `merge^2` — the SHA each merge actually brought in.
**This is an ARTIFACT, not a label.** It is immune to branch names (optional, inconsistent,
blind on 077) and to commit task-numbers (a REUSED namespace — 16 of 17 open task numbers
collide with the operator's own pre-batch commits).

It answers exactly ONE question, and answers it soundly: **which SHAs are on the tip, and what
did their author call them?** It does NOT answer "which task did this close" — that link was
never recorded, which is the entire finding. 088 must supply the task column BY HAND.

```
MERGE      ^2 (SHA)   THE AUTHOR'S OWN SUBJECT AT ^2
---------  ---------  ------------------------------
62cbb1d    be0e9d5    Task 084: the aggregator now names its own disagreement instead 
e25f75f    ac27e25    Task 077: a missing COVERAGE line now FAILS the run — a warnin
0364953    c86028d    verify-training-range-seen: both clocks are polls now — a slee
85e4519    cdc2947    verify-training-range-seen: a vacuous comparison must say so, no
ef0de0f    d64e244    076 follow-up: restore the FIRING LINE — the targets were only
df595d4    bece281    Task 077: the gate exempted its own keystone — remove the exem
4e43713    a3f82a7    076-followup: the four physics nets EMIT their coverage, derived
943d549    ac15d54    nets: explicit polling on the last four bare waits — the ban i
f87bce7    fa8ab19    fix(081): guard the pointer-lock CLASS — 9 unsafe call sites, 
b3aebec    17c733c    Task 077: __default__ is a REAL map with no file — my guard wo
e71c889    4afcd2b    Task 077: arm the round by the PLAYER'S route — startFFARound(
3c19e24    13bc142    test-ffa-spawns.js: emit derived COVERAGE line (Rule 11), poison
e67536b    b0a1a90    docs: CLAUDE.md — npm test runs 4 of 15 suites, not 0 of 14
a03aed4    91cb7cb    test(coverage): test-input.js EMITS its COVERAGE line — derive
1d19a4f    f0454de    Task 070: validate.js CONSUMES harness-server.js — the cure wa
42dbd93    ed5d170    verify-ability-lifecycle: kill a bare catch and a fixed sleep in
306f0aa    00b34bd    fix(073): a lock is not a record — untrack the three task lock
5a2e636    d8b015f    074: the mirror guard — the player mover must refuse a non-pla
6370011    44ecb9b    abilities: finish the arena-accessor dedup — collapse the 4 pa
a65883d    d21c82c    fix(input): review round 2 — ghost key on re-rebind, ESC guard
a8e4e72    a66de63    task-072 fix: substepping must REGROUND per step, or ramps becom
3d589b9    b12c6a8    test-ffa-spawns.js: assert the shortage precondition, don't assu
e1352b1    ad8e1e3    067-followup: harden the harness against load-induced FALSE REDS
ed7a180    7c41e52    Task 062: add test-ai-nav.js — committed nav-traversability ha
6c5adb2    04beec4    Task 060: author spawns for 6-8 player arenas (rebased on correc
1483db3    8f0cfc9    test-ffa-spawns.js: self-boot on an ephemeral port (wirable by t
0b9d749    cbaa296    Task 067: wire dash/grapple/teleport/drone to the engine's colli
490c908    89dccee    task-068: split the y-contract out of moveWithCollisions
3b4100a    09c728b    Task 048: document mapSchema — a validator nobody can find is 
d6ffe44    0b437de    Task 061: add test-ai-bots.js — committed integration harness 
5db13ce    f27d361    Task 054: harden tier-2 server-start with a port-squat negative 
83dd037    2101b23    Task 066: let Node require the real engine, so validators stop r
2c6b8da    bd5fb08    Task 053: make the resolver category-aware instead of rewriting 
fd67509    f740653    fix(abilities): stop a corpse firing — interrupted-flag + dead
ec1dcee    b6400c0    fix(dronePilot): make the Command Center killable (3 independent
e416283    967fce3    Task 052: fix the teleport-up, contain the arena, stop dash tunn
f771636    830ef27    fix(ffa): symmetric socket teardown + tick error boundary
d294032    5f9d955    Task 056: fix electron-preload path traversal in binary-file dev
```

## ⚠️ WHY YOU MUST NOT KEY ON THE MERGE MESSAGE EITHER
The reviewer's own merge `0364953` **says** `@ 9a512c6`. Its actual `^2` is `c86028d`.
**The merge subject is prose the merger typed; `^2` is what git did.** When they disagree,
`^2` is right. Every row above is taken from `^2`.
