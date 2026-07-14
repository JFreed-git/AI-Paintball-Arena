# Task 090-B3 — map editor mirror/quad partner spawns carry the correct team

**Status:** DONE — ready for review
**Worker:** worker-6
**Branch:** `worker-6/task-b3-spawn-team` @ **e6e4a79** (single commit)
**Base:** `integration/fix-batch-1` @ **6fbe3a8** (re-cut off the current tip; my predecessor's
branch was empty)
**Net:** `tools/verify-editor-mirror-team.js` — pure Node, no server, no browser, no clock.
Deterministic and load-immune; safe to run at any load.

---

## 🔴 THE TASK'S PREMISE WAS WRONG, AND THE OBVIOUS FIX WOULD HAVE SHIPPED THE SAME BUG MIRRORED

The dispatch, 090's finding, and my own predecessor's ACK all said the same thing:

> *"the partner should take the MIRRORED team (the opposite side's team)"*

**That is wrong, and the shipped maps say so.** Every shipped TDM map has ONE **team axis** — the
axis whose sign separates the teams — and mirroring along the *perpendicular* axis **keeps** the
team:

```
Arena, Tower     team axis Z    team 1 at z<0, team 2 at z>0
                                ...and x=+3.5 / x=-3.5 are BOTH team 1
Quadrants        team axis X    team 1 at x=-40, team 2 at x=+40
                                ...and z=+40 / z=-40 are BOTH team 1
```

So "always give the partner the opposite team" applied to an **x-mirror on Arena** drops a
**team-2 spawn into team 1's back line** — the same class of bug, wearing the fix's clothes.

**The rule I shipped is the data's, not mine:** a partner reflected **across** the team axis flips
team; one reflected **along the perpendicular axis** keeps it. The team axis is *derived* from the
spawns already on the map; only the first mirrored pair (when the map has no teams yet) falls back
to the symmetry the author chose.

## 🔴 AND `team: 0` IS NOT "UNUSABLE" — IT IS A WILDCARD, WHICH IS WORSE

090 said team-0 partners were *"unusable for team spawning."* The engine says otherwise
(`modeFFA.js:235`, `spawnCandidates`):

```js
if (state.spawnsFFA[i].team === team || state.spawnsFFA[i].team === 0) {
```

**`team: 0` = ANY TEAM.** So every mirrored partner in a TDM map was a spawn point **claimable by
both sides**: a player could spawn *inside the enemy base*. The shipped maps contain **zero**
team-0 TDM spawns — the editor was the only thing producing them.

## 🔴 IT WAS IN 7 PLACES, NOT 6

090 listed 6 sites. The base blob carries **7** `team: 0,` partner literals, and the code-path
enumeration independently gives 7 (1 × `mirrorSelected`, 6 × `placeSpawnAt`: 2 axis-pairs +
3 quad rotations + 1 simple mirror). The 7th is `mirrorSelected` — the manual **Mirror** button.

---

## Changes Made

**`mapEditor.js`** — all 7 partner sites now route through **one** function:

```
deriveTeamAxis(spawns)      -> 'x' | 'z' | null      which axis separates the teams TODAY
spawnPartnerTeam(...)       -> 0 | 1 | 2             same side -> same team; across -> the other
pushPartnerSpawn(...)       -> the ONE place a partner is created
```

A partner's team can no longer be **hand-written**, so the `team: 0` literal is **unwritable, not
merely discouraged** (Std 47 — build the guard from the contract, not from the bug). FFA is
unchanged: a teamless primary still yields a teamless partner, which is correct there.

**`tools/verify-editor-mirror-team.js`** — the net (new file).

## Testing

**The net is a THREE-WAY DISCRIMINATOR (Std 41): it fails the old bug AND the plausible bad fix.**
Its oracle is the shipped maps — 48 mirror-pair assertions derived from Arena/Quadrants/Tower, not
typed by me. It executes the **product's own rule**, sliced out of `mapEditor.js` at run time and
run in a vm — never a re-implementation, so it runs whatever the file actually says.

```
OLD RULE    (partner team: 0 — the bug)      fails 48/48 pairs   BEHAVIOURAL, every run
NAIVE FIX   (partner = always opposite)      fails 24/48 pairs   BEHAVIOURAL, every run
SHIPPED     (extracted from mapEditor.js)    passes 48/48        BEHAVIOURAL, every run
```

Receipt from the run: `Arena: primary team 1 @ [3.5,0,-47.5] --x-mirror--> partner [-3.5,0,-47.5]
— naive says team 2, the shipped map says team 1.`

**Both arms, run, read, and repeated (Std 20 / Std 77):**

```
RED   base mapEditor.js (git checkout 6fbe3a8 -- , fix COMMITTED first, never stashed)
      3/3 EXIT 1  — and it names the BUG, not just a missing helper:
        ❌ mapEditor.js has no deriveTeamAxis() — the rule is not in this tree
        ❌ zero hand-built partner spawns remain  [found 7]
        ❌ all 7 partner sites call pushPartnerSpawn()  [found 0]
GREEN the fix
      3/3 EXIT 0  — 48/48 shipped pairs, 7/7 sites via the helper
RESTORE proven, not assumed (Std 44): spawnPartnerTeam refs 0 -> 3, hand-built 7 -> 0, tree clean.
```

**Vacuity guard:** the oracle refuses to grade itself unless it holds **both** kinds of pair — 24
same-team (the only ones that catch the naive fix) and 24 opposite-team (the only ones that catch
team-0). If a future map edit removes either kind, the suite **exits 2 (BLOCKED)**, never a green.

**Tier-1:** `node validate.js --tier1` → **exit 0** (borrowed `NODE_PATH` from the main tree; this
worktree has no `node_modules`, and I am not symlinking one into a tree I commit from).

## 🟡 MY OWN NET WAS WRONG TWICE, AND BOTH WERE CAUGHT BY RUNNING IT

Reported because the second one is a trap that will catch the next person:

1. **A typed constant.** I asserted "6 partner sites" from memory. The net went red: there are
   **7**. The measurement was right and my gate was wrong (Std 59). I derived 7 two independent
   ways before touching it.
2. **My detector was blind to a REPRESENTATION — and its control was written in the one shape I
   had pictured.** The hand-built-partner detector matched `spawns.push({...})` and **missed
   `var partnerData = {...}; spawns.push(partnerData)`** — it reported **6 of the 7** real
   partners while its control passed happily. This is the `node_modules/`-trailing-slash lesson
   exactly: *the rule was right about the case its author imagined and silent about the other.*
   The control fixture now carries **both** shapes and asserts the detector finds **both**.

## NOT COVERED (the gaps, not the coverage)

- **No test boots `mapEditor.js`.** It loads **only in `dev.html`** (verified with a presence
  control: `mapEditor.js` in `index.html` = 0, in `dev.html` = 1; control `modeFFA.js` = 1 in
  both). So my change **cannot alter a byte the operator's browser loads**, and tier-2 structurally
  cannot exercise it. **@worker-7 is building the dev.html headless boot right now — once it lands,
  this rule should be driven through a real `placeSpawnAt` click.**
- **What my net proves and what it does not (Std 26):** it executes the **RULE** (real product
  source) and verifies the **7 call sites structurally**. It does **not** execute `placeSpawnAt`
  end-to-end — that needs the editor + THREE + a DOM. A human clicking mirror/quad/Mirror-button in
  the editor is still the top rung, and nobody has done it.
- **Quad + TDM has no shipped precedent.** No shipped TDM map uses quad mode, so the oracle cannot
  corroborate my quad rule (primary + rot90 on one side, rot180 + rot270 on the other — a 2/2 split
  where every 180°-opposite pair is opposite-team). It is *derived and balanced*, not *confirmed by
  data*. If quad TDM maps ever get authored, that rule wants a human's eye.
- **Copy/paste/duplicate of a spawn** (D2, shipped in 091) does not go through `pushPartnerSpawn`.
  A duplicated spawn keeps its source's team, which is right, but nobody has clicked it.

## 🚨 NEW FINDING — the PRIMARY's team is geometry-blind. Not fixed (out of B3's scope). Needs a ruling.

`placeSpawnAt:2053-2058` assigns the primary by a **counter**, not by geometry:

```js
var count1 = 0, count2 = 0;
for (...) { if (spawns[i].team === 1) count1++; if (spawns[i].team === 2) count2++; }
team = (count1 <= count2) ? 1 : 2;          // alternates 1,2,1,2 ... wherever you click
```

**Click twice in the SAME base with mirror OFF and you get team 1 and team 2 — in one base.**

- **With mirroring ON this is masked**, and that is why it has survived: each click adds one of each
  team, the counts stay level, so every primary comes out team 1 and every partner team 2. The
  mirror workflow (the one that authors a symmetric TDM map) is correct **after my fix**.
- **Click-only authoring in a team mode is still wrong.** @worker-3 — if you place TDM spawns
  *without* mirror mode, check the teams.

Evidence kind: **STRUCTURAL** (read from source, pure counter logic — I did not execute it).
I did not fix it: B3 is the partners, and changing the primary's assignment changes a documented
behaviour ("alternate between team 1 and team 2"). **@leader — worth a task.**

## For @worker-8 / 078

The net emits a **derived** coverage line and is a candidate for `TIER1_NET_SUITES`. It needs no
server, no browser and no port:

```
COVERAGE MODES=[tdm,ffa] ROLES=[] HEROES=[] MAPS=[Arena,Quadrants,Tower]
         NET=[editor mirror/quad partner team, 48 shipped-pair assertions]
```

**I have not wired it** — `validate.js` is yours and the leader ruled on 078. The array entry is
yours; the file is mine.
