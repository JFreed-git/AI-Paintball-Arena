# Task 038 Result — Code Review: Core Game Loop & Game Modes

## Status
DONE — review-only. No branch, no commits, no fixes (per batch rules).

## Worker
Worker-1

## Scope
Whole-file review (files treated as newly-written code, not a diff):
`game.js` (243), `modeFFA.js` (3360), `modeTraining.js` (281), `roundFlow.js` (103),
`ffaScoreboard.js` (234), `test-modes.js` (289).

**Reviewed against a DIRTY TREE** (as flagged by the Leader): `modeTraining.js` is gutted
(-764 lines, now a thin adapter delegating to `modeFFA.startLocalFFA()`) and `modeFFA.js`
gains ~294 lines absorbing training. Several findings below are *regressions introduced by
that uncommitted WIP* and are tagged **[WIP]**.

## Method
`ce-code-review` skill, `mode:agent`, 9 reviewers dispatched in parallel: correctness,
adversarial, reliability, performance, maintainability, api-contract, testing,
project-standards, ce-learnings-researcher. Findings merged, deduped, cross-reviewer
agreement promoted. **Every CRITICAL below I re-verified myself against the source** — I
also dropped one reviewer-adjacent false positive (see Verified Clean).
Artifacts: `/tmp/compound-engineering/ce-code-review/038-9e88910-w1/`

## Severity Counts
| CRITICAL | HIGH | MEDIUM | LOW |
|---|---|---|---|
| 6 | 10 | 12 | 9 |

> ### CORRECTION (post-report — I got this backwards the first time)
> My original **H5** called the uncommitted 3D-health-bar WIP "a regression that reverts a
> settled decision, half-wired." **That was wrong.** worker-4 caught it; I re-verified at HEAD
> myself rather than take it on trust, and they are right:
> - `player.js` @ `9e88910` contains **zero** occurrences of `update3DHealthBar` — the method
>   does not exist on the committed branch.
> - `modeFFA.js` @ `9e88910` **calls** it at **1645** and **1867**, behind a bare `.alive` guard
>   with **no `typeof` check**.
> - `modeTraining.js` @ `9e88910` calls the 2D path at **5 sites** — so
>   `sharedShowEnemyHealth`/`sharedTickEnemyHealth` were **never dead code**.
>
> The real design is **2D bar = Training Range, 3D bar = FFA**, split by mode — and HEAD is
> missing the 3D half. **The WIP is the fix, not the regression.** This adds **C6**, corrects
> **H5**, and re-scopes **H1** (its trigger is confirmed, not hypothetical) and **H2** (a
> committed bug, not WIP-introduced). Corrected in place so nobody reads this file backwards.

---

## CRITICAL

### C1 — Melee cheat: host trusts client-supplied melee origin/direction
`modeFFA.js:1069-1077` (host), sent from `modeFFA.js:1977-1980` (client)
The host uses `pending.meleeOrigin` / `pending.meleeDir` **verbatim, unvalidated**:
```js
if (pending && pending.meleeOrigin) {
  origin = new THREE.Vector3(pending.meleeOrigin[0], pending.meleeOrigin[1], pending.meleeOrigin[2]);
} else { origin = getPlayerOrigin(id); }
```
A modified client emits `input` with any `meleeOrigin` and melee-kills **any player anywhere
on the map**, through walls, from spawn. This was added deliberately (commit `d54091f`, "precise
melee aim") to fix a real desync — the fix traded correctness for a trust hole.
**Fix:** reject `meleeOrigin` unless within ~1 tick of movement of the host's own
`entry.entity.position` for that player; validate `meleeDir` is a finite unit triple; fall
back to `getPlayerOrigin`/`getPlayerDirection` on rejection.

### C2 — Identity spoof: a client can puppeteer any other player
`server.js:673` (**cross-seam — worker-8/task-045 owns server.js**) + `modeFFA.js:2448-2465` (host)
```js
io.to(room.hostId).emit('input', { clientId: socket.id, ...payload });   // server.js:673
```
The spread is **after** `clientId`, so a payload carrying its own `clientId` **overrides
`socket.id`**. The host's `input` handler then trusts `payload.clientId` with no membership
check. A client emits `input` with the victim's socket id → host applies that movement, fire,
melee and ability activation to the victim. Full remote control of another player.
**Fix (two layers):** server → `{ ...payload, clientId: socket.id }` (one-line, correct
spread order). Host → drop input whose `clientId` is not a known non-AI remote player, or is
the host's own id.

### C3 — Duplicate socket handlers on every rematch (double damage, double kills)
`modeFFA.js:2419-2421` (attach), `modeFFA.js:3356-3357` (teardown)
`stopFFAInternal` does `socket = null; _handlersAttached = false;` and **never calls
`socket.off()` / `removeAllListeners()`**. The socket object outlives it — `window._lobbySocket`
is a persistent singleton (`menuNavigation.js:543` returns the cached one) passed back in as
`existingSocket`. So match #2 from the same lobby re-registers **all ~15 handlers on a socket
that still carries the first set**. Handlers close over module-scope `state` (reassigned, not
stale), so they genuinely double-process against the *new* match: two projectiles per `shot`,
two `recordKill`s per `ffaKill`, `applySnapshotOnClient` applied twice, `startRound`/`matchOver`
fired twice. Third match triples it.
Flagged independently by correctness + reliability; verified by me.
**Fix:** add `detachSocketHandlers()` called from `stopFFAInternal`; also `.off()` the
`_initHeroHandler` (2905) and `_brHeroHandler` (924) leaks.

### C4 — [WIP] Training bots die permanently on first kill — Training Range is broken
`modeFFA.js:3203`
```js
state.players[botId] = { entity: bot.player, /* … */ trainingBot: bot, isTrainingBot: true };
```
`entity` is registered as the **raw `Player`**, not the `TrainingBot` wrapper. I traced the
whole chain:
1. Combat calls `entry.entity.takeDamage` → `Player.takeDamage` → `player.alive = false`.
2. `TrainingBot.takeDamage` (`trainingBot.js:141-146`) — **the only place** that sets
   `this.alive = false` and arms `_respawnTimer` — is never called.
3. So `TrainingBot.alive` stays `true` forever → `_respawnTimer` never armed →
   `TrainingBot.respawn()` never runs → `player.alive` stays `false`.
4. `tickTrainingBots` (`modeFFA.js:1451`) writes that stale `true` back over `entry.alive`.
5. `respawnPlayer` early-returns for training bots (`modeFFA.js:650`).

Net: **a training bot killed once becomes a permanently dead, unhittable ghost that never
respawns** — in the mode whose entire purpose is shooting bots. Introduced by the uncommitted
consolidation.
**Fix:** register `entity: bot` (TrainingBot already proxies `position`/`feetY`/`grounded`/
`radius`/`getHitSegments`/`takeDamage`/`_syncMeshPosition`), or route death through
`entry.trainingBot`.

### C5 — "First to N rounds" is actually "N rounds played, last winner takes the match"
`modeFFA.js:837-845`
```js
var teamKey = winningTeam || 0;          // FFA has no teams → winningTeam is falsy → ALWAYS 0
state.match.roundWins[teamKey]++;
var roundsWon = state.match.roundWins[teamKey];
var isMatchOver = roundsWon >= state.match.roundsToWin;
```
In FFA every round win — **regardless of who won it** — increments the same `roundWins[0]`
counter. With `roundsToWin: 3`: A wins round 1, B wins round 2, C wins round 3 → counter hits
3 → match ends and **C is crowned**, having won one round. The match win condition is broken
for the mode's default configuration.
**Fix:** key `roundWins` by `winnerId` when `winningTeam` is falsy; skip the increment for the
`endRound(null, null)` draw path.

### C6 — FFA IS DEAD ON ARRIVAL ON THE COMMITTED BRANCH (missing method + no error boundary)
`modeFFA.js:1645` + `:1867` @ HEAD (`9e88910`) — the *trigger* is `player.js` (**cross-seam:
worker-3 / task-040**); the *amplifier* is mine (H1).

This is the single worst thing in my domain, and it only became visible when three workers'
findings were put together. Verified by me at HEAD:

1. Commit `32ea506` removed the 3D health bars — it deleted `update3DHealthBar` **from
   `player.js`**.
2. HEAD (`9e88910`, "Drone Pilot LAN networking") **added the calls back into `modeFFA.js`**
   without restoring the method:
   ```js
   // modeFFA.js:1644-1646 @ HEAD — Phase 5, runs every frame
   if (entry && entry.entity && entry.entity.alive) {
     entry.entity.update3DHealthBar(camera.position, state.arena.solids, { checkLOS: true });
   }
   ```
   The guard is a bare `.alive` — **no `typeof` check**.
3. So the host tick throws `TypeError: entry.entity.update3DHealthBar is not a function` on the
   **first frame any AI bot or remote player is alive**.
4. And per **H1**, `tick()` re-arms `requestAnimationFrame` on its **last line** with no
   `try/catch` — so that TypeError means the loop is **never re-scheduled**.

**Net: on `testing-new-ai-hub`, starting an FFA match with a bot or another player permanently
freezes the game loop on frame one — while `game.js` keeps rendering, so the player sees a
frozen-but-rendering world with no error.** FFA is broken on the committed branch.

**Why it shipped:** exactly my **H9** — `validate.js` has *zero* FFA coverage, and the one
harness that would have caught it (`test-modes.js`, which does start an FFA host with bots) is
**orphaned and never runs** (my L1). A test that isn't wired up cannot catch a regression.

**Fix:** restore `update3DHealthBar` on `player.js` (the uncommitted WIP already does this —
**do NOT unwind it**), and independently add the `try/catch` from H1 so a single missing method
can never again take the whole loop down.

---

## HIGH

- **H1 — One exception anywhere in the tick permanently freezes the game.** `modeFFA.js:2348-2367`.
  **[TRIGGER CONFIRMED — see C6. This is no longer hypothetical: HEAD ships a live TypeError that
  this amplifies into a total freeze.]** Worth fixing as its own defect regardless of C6 — it is
  what converts *any* null-deref in a 3360-line file into an unrecoverable freeze.
  `tick()` re-arms `requestAnimationFrame(tick)` on its **last line** with no `try/catch`. Any throw
  inside `simulateHostTick`/`simulateClientTick` skips it and the loop is dead forever — while
  `game.js`'s render loop keeps drawing, so the player sees a **frozen-but-rendering world with no
  error**. This is the amplifier that turns every other null-deref in this file into a total freeze;
  it likely explains "the game just froze" reports. *(Reliability rated P0; I rate HIGH because it
  requires a trigger — but the triggers exist.)* **Fix:** wrap the body in try/catch, re-arm rAF in
  a `finally`.
- **H2 — Drone Pilot shot queue never drains without a socket.** *(Corrected: this is a
  **committed** bug, present at HEAD as `modeFFA.js:1626` — NOT introduced by the WIP as I first
  tagged it.)* `modeFFA.js:1691` (dirty tree):
  `if (window._dpPendingShots && window._dpPendingShots.length && socket)`. In Training Range
  (`socket === null`) the queue grows unbounded and is **never cleared by `stopFFAInternal`** — then
  every stale shot flushes into the next LAN match. **Fix:** drain unconditionally, emit only when
  `socket` is set; clear it in `stopFFAInternal`.
- **H3 — Late join spawns an uncontrolled ghost into a live round.** `modeFFA.js:2467-2473`. The
  `clientJoined` handler calls `addRemotePlayer` with no `roundActive` / session-started gate — anyone
  who types the room code mid-match gets a body in the arena that nobody is driving.
- **H4 — A disconnect never re-checks the win condition → round can hang forever.** `modeFFA.js:2475`,
  `2715`. `checkEliminationWin` is called **only** from `recordKill` (813). `removePlayer` drops an
  alive player without re-checking, so in a 1v1 elimination round the opponent disconnecting leaves
  `roundActive = true` permanently. Flagged by correctness + adversarial.
- **H5 — [CORRECTED — I had this backwards] The WIP decapitates the *Training Range's* 2D health
  bar.** *(My original claim — "the WIP reverts a settled decision and strands dead code" — was
  **wrong**. See the CORRECTION at the top and C6. The 2D path is **not** dead at HEAD:
  `modeTraining.js` @ `9e88910` calls it at 5 sites. The design is 2D = Training, 3D = FFA.)*
  What is *actually* true, and is a genuine WIP gap: the gutted `modeTraining.js` in the working
  tree drops the **show/tick** calls and keeps only **hide** (`modeTraining.js:252,271`), because
  the consolidation deleted the old training tick that called them and `modeFFA.js` never gained
  them. So **in the WIP, the Training Range loses its enemy-health readout.** That is a
  *finish-the-refactor* item, **not** a reason to unwind it — unwinding leaves FFA crashing (C6).
  **Fix:** wire `sharedShowEnemyHealth`/`sharedTickEnemyHealth` into `modeFFA`'s training path so
  the training bar survives the consolidation.
- **H6 — No `disconnect` handler: connection loss hangs silently forever.** `modeFFA.js:2419`.
  `attachSocketHandlers` never binds `socket.on('disconnect')`. Lose the network mid-match and the
  client sits in a frozen world with no message and no way back.
- **H7 — Round-transition `setTimeout`s are untracked and survive teardown.** `modeFFA.js:882`, `891`,
  `2656`. Unlike `bannerTimerRef`/`countdownTimerRef` (correctly cleared), these are never tracked or
  cancelled by `stopFFAInternal`, and guard only on `!state` — which becomes non-null again on a new
  session. Quit + restart within ~2s and a dead match's callbacks mutate the live one. *(This exact bug
  class was fixed twice before — commits `2ca9834`, `647d3d5`.)*
- **H8 — Host migration turns AI bots into frozen dummies that block the win condition.**
  `modeFFA.js:2429`. `hostTransfer` sets `state.isHost = true`, but snapshot-derived bot entries
  (2276-2277) have `isAI: false` and no `aiInstance`, so `tickAIPlayers` skips them and Phase 1 drives
  them from an empty `_remoteInputs`. They stand still for the rest of the match — and in elimination
  they're alive, so the round can never end. Flagged by correctness + adversarial.
- **H9 — `npm test` never exercises FFA at all.** `validate.js` Tier 2 smoke-tests only the Training
  Range. **All 3360 lines of `modeFFA.js` — the entire multiplayer path — have zero automated
  coverage.** Not one test calls `startFFAHost`/`joinFFAGame`/`getFFAState`. Every CRITICAL above is
  invisible to CI.
- **H10 — Key Rule violation: AI bots fire before their own physics run.** `modeFFA.js:486` calls
  `ai.update(dt)`; inside `aiOpponent.js`, **every** `_tryShoot()` call site (980, 1041, 1072, 1137)
  runs **before** `_applyMovement()` (1164), which is what calls `updateFullPhysics` +
  `_syncMeshPosition` (680-686). So AI shots resolve from a one-frame-stale muzzle position, contrary
  to CLAUDE.md's Key Rule. **Cross-seam: fix site is `aiOpponent.js` (worker-3 / task-040).**

---

## MEDIUM

- **M1** Dead clients can still walk around. `modeFFA.js:1863` — host skips dead players (1487) but
  `simulateClientTick` calls `applyLocalInput` unconditionally, so a dead client moves for the whole
  3s respawn delay then gets snapped back.
- **M2** Key Rule violation on the client tick: ability update/activation (`modeFFA.js:1987-1990`) runs
  **after** `updateProjectiles` (1949) and `updateHitboxVisuals` (1950), inverting the host's order.
- **M3** Host can still shoot during the round transition (`endRound` clears `roundActive` but not
  `state.inputEnabled`), and kills there desync `entry.alive` from `entity.alive`. `modeFFA.js:828`.
- **M4** Match-end race: the host's `stopFFAInternal` emits `leaveRoom` (`modeFFA.js:3275`), closing the
  room and yanking every client off the post-match screen back to the main menu.
- **M5** Ghost hitboxes: `removePlayer` (`modeFFA.js:2719`) destroys the entity without setting
  `alive = false` first, so projectiles already in flight still collide with a disconnected player.
- **M6** `modeTraining.js:17` mutates modeFFA's live `state` object on every `getTrainingRangeState()`
  read (writes `.player`/`.currentHeroId` onto it) instead of returning a wrapper.
- **M7** Dead code: the lobby AI-slot API (`ffaAddAISlot`/`ffaRemoveAISlot`/`ffaClearAISlots`/
  `ffaGetAISlots`/`ffaRenderAIInLobby`/`buildHeroOptions`, `modeFFA.js:494-574`) is fully superseded by
  `menuNavigation.js`'s independent implementation.
- **M8** Duplication (all `modeFFA.js`): damage-resolution + death-handling **triplicated** across
  `handleShooting` (1201), `handleMelee` (1087) and `tickAIPlayers` (447); arena/spawn bootstrap
  copy-pasted across **three** session starts (2737, 2915, 3111); hero-select lock-in duplicated
  **four** times (2866, 3013, 928, 2561); round-banner text built **three** times (846, 2616, 2644).
- **M9** Perf — per-frame allocation churn in the hot path: `tickAIPlayers` (429-491) allocates a fresh
  `onPlayerHit` closure + several `Vector3.clone()`s per bot per frame; remote-player physics
  (1528-1543) rebuilds 5-6 `THREE.Vector3`s per remote player per frame. Scales O(bots × players).
- **M10** `createRoom`/`joinRoom` acks have no timeout (`modeFFA.js:2403`) — a lost ack hangs the
  create/join UI forever.
- **M11** Ephemeral `heroSelect` listeners (`modeFFA.js:2895`, `924`) aren't always removed and
  dereference `state` with no null guard — a dangling listener on the persistent lobby socket.
- **M12** Doc drift (CLAUDE.md says docs must be kept current): `docs/game-modes.md` documents **wrong
  signatures** for `joinFFAGame` (doc: `(roomId, playerName)`; real: `(roomId, existingSocket,
  lobbySettings)`) and omits `startFFAHost`'s 3rd param — a doc-trusting caller passes a string where a
  socket is expected. Also: `docs/networking-and-server.md`'s `shot` table omits the `w` field;
  `game-modes.md:72` attributes `toggleSettingsOverlay`/`isSettingsOpen` to modeFFA (they're in
  `menuNavigation.js`); CLAUDE.md + `physics-and-arenas.md:31` reference `handlePlayerShooting()`, a
  function that **no longer exists** (it's `handleShooting()`).

## LOW

- **L1** `test-modes.js` is an **orphaned** Puppeteer harness — invoked by nothing (`npm test` runs
  `validate.js`, which never references it; not loaded in any HTML). Test code that never runs rots and
  gives false confidence. Fold into `validate.js` or delete.
- **L2** Dead exports, no callers repo-wide: `window.startFFARound` (`modeFFA.js:3066`), `getTeamKills`
  (`modeFFA.js:207`).
- **L3** `ffaScoreboard.js:197` — `_pollTimer` is never assigned, so its guard is permanently dead.
- **L4** FP melee swing (`game.js:148`): a hero switch mid-swing leaves `animateSwing` driving the *new*
  viewmodel with the *old* one's rest transform, then stamps the old offsets onto it (159-160).
- **L5** Training-range kills seed scoreboard rows for training bots (`modeFFA.js:788`), so "Player tbot"
  appears in the Tab scoreboard despite docs saying training has no scoring.
- **L6** `endRound(null, null)` draw path renders **"Unknown wins round N!"** (`getPlayerDisplayName(null)`).
- **L7** `roundFlow.js:42-50, 84-98`: the `timerRef.id` sentinel pattern is fragile — the interval
  callback early-returns when `id` is 0 but does **not** `clearInterval`, so any caller that zeroes the
  ref without clearing leaks a forever-running interval. *(This is the exact class fixed in `2ca9834`.)*
- **L8** `ffaScoreboard.js:217` swallows a `stopFFAInternal` failure in an empty `catch`, hiding partial
  teardown.
- **L9** `game.js:237` main render loop has no error boundary.
- **L10** `resetAllPlayersForRound` zeroes `state.match.scores` every round (`modeFFA.js:631`), so the
  post-match scoreboard shows only the **final round's** K/D, not match totals.

---

## Verified Clean (focus areas explicitly checked)

- **Tick ordering in `modeFFA.js` — COMPLIANT.** Both `simulateHostTick` and `simulateClientTick` obey
  CLAUDE.md's Key Rule for players: all entity physics + `_syncMeshPosition()` (Phase 1, 1560/1390) run
  **before** combat (Phase 2, 1670) and `updateProjectiles` (Phase 3, 1699), with
  `updateHitboxVisuals()` after (1703). Verified line-by-line by me and independently by
  project-standards. *(The two violations found are at the edges: AI bots — H10 — and client abilities
  — M2.)*
- **modeFFA ↔ modeTraining duplication — NOT a problem (anymore).** The uncommitted WIP makes
  `modeTraining.js` a genuine thin adapter over `startLocalFFA()`. The duplication that remains is
  *inside* `modeFFA.js` (M8), not between the two modes. The task's premise here is now stale.
- **The Socket.IO wire protocol is internally consistent.** api-contract cross-checked every
  `emit`/`on` pair against `server.js`: every event emitted on one side has a matching listener,
  `relayHostEvent`'s whitelist covers everything modeFFA emits, and snapshot payload fields match
  field-for-field between host build and client apply. **No protocol mismatch found.** The networking
  bugs are lifecycle and trust bugs, not schema bugs.
- **FALSE POSITIVE dropped:** `ffaScoreboard.js:108` captures `window.escapeHTML` at IIFE-execution
  time — looks like a load-order landmine, but `index.html` loads `modeFFA.js` (304) before
  `ffaScoreboard.js` (305), so it is always defined. Checked before reporting.
- `game.js` (243 lines) is clean and well-scoped; `roundFlow.js` and `ffaScoreboard.js` are small and
  sound apart from the items above.

---

## Architecture Assessment

**Verdict: SOMEWHERE BETWEEN — structurally rotten at the lifecycle seam, sound underneath.
Restructure `modeFFA.js`; do NOT rewrite the game.**

The operator's read ("refactors on refactors, buggy code stacked on buggy code") is **correct about
`modeFFA.js` specifically**, and I can name the layers:

**`modeFFA.js` became a god-module by absorption.** It started as FFA, absorbed AI mode, and is now
(uncommitted) absorbing Training Range. At 3360 lines it holds five responsibilities: host simulation,
client prediction/reconciliation, the socket protocol, round/match flow, and AI + training-bot
management. Each fold-in left sediment:
- **Dead layers from prior refactors:** the lobby AI-slot API (M7) superseded by `menuNavigation.js`;
  dead exports `startFFARound`/`getTeamKills` (L2); `_pollTimer` (L3); the orphaned `test-modes.js` (L1).
- **A half-finished refactor, live in the tree right now:** the 3D-vs-2D health bar (H5) — two systems
  coexisting with one decapitated — and the training consolidation, which shipped a broken entity
  registration (C4) and leaks training bots into the FFA scoreboard (L5).
- **Duplication that survived every fold-in:** damage resolution triplicated, arena bootstrap ×3,
  hero-select ×4, banner text ×3 (M8). `roundFlow.js`'s own header lists "centralize win tracking from
  mode files" as a TODO that was never done — which is *precisely* why the broken `roundWins` logic (C5)
  still lives inside `modeFFA.js`.

**The single root design flaw: there is no session object with a lifecycle.** A match's state is
scattered across a module-level `var state`, a module-level `socket`, the `_handlersAttached` /
`_usingLobbySocket` flags, and a spray of module-level prediction vars (`_predictedPos`, `_remoteInterp`,
`_remoteDP`, `_dpPendingShots`). Teardown is a 90-line `stopFFAInternal` that must *manually remember* to
undo every one of them — and it demonstrably forgets: it forgets `socket.off()` (C3), it forgets
`_dpPendingShots` (H2), it forgets the round-transition timeouts (H7). **Every "second match" bug in this
report traces to that one flaw.** Guarding callbacks on `!state` doesn't work either, because `state`
becomes non-null again on the next session — so stale callbacks land on the *live* match.

**The second flaw is a missing seam, not a bug: the host has no input-validation layer.** It trusts
client-supplied `clientId` (C2) and client-supplied melee coordinates (C1). "Host-authoritative" is
claimed in the docs but not actually enforced at the boundary — the host is a *relay* that believes its
clients.

**What is genuinely sound (evidence against a rewrite):** the wire protocol is coherent — an independent
contract check across every `emit`/`on` pair and `server.js`'s relay found **zero** schema mismatches.
The tick phase ordering is correct and deliberate. `game.js`, `roundFlow.js` and `ffaScoreboard.js` are
small, clean and fine. The physics/combat/hero/ability systems this module *calls* are someone else's
domain but the call sites are reasonable. This is not a codebase that needs to be thrown away; it's one
module that outgrew its structure.

**Recommended path (cheapest correct order):**
1. **Patch the 5 CRITICALs now.** They are individually small — C2 is a one-line spread-order fix in
   `server.js`; C4 is a one-word entity registration fix; C5 is a keying fix; C1 and C3 are each a small
   contained function. None require the restructure. **Highest value per line of change in this report.**
2. **Then restructure `modeFFA.js` around an explicit `Session` object** owning `{state, socket,
   handlers, timers, predictionState}` with **one** `session.destroy()` that cannot forget, because
   teardown iterates what setup registered. This is the fix that kills the whole "second match is
   haunted" bug class permanently, rather than the four instances of it listed above.
3. **Then split** along the seams the file already comments: `ffaHost.js` / `ffaClient.js` /
   `ffaNetworking.js` / `ffaCombat.js`, leaving `modeFFA.js` as a thin coordinator.
4. **Add a host-side validation layer** at the socket boundary (reject foreign `clientId`, clamp
   client-supplied coordinates).
5. **Add FFA to `validate.js`** (H9) — right now nothing in CI would catch any of this.

**Rough cost:** step 1 ≈ half a day. Steps 2-3 ≈ 2-3 focused days, mechanical rather than risky (the
protocol and tick order don't change). Step 5 ≈ half a day and pays for itself immediately.

**FINISH the uncommitted WIP — do NOT revert it.** *(Corrected: my first draft said "finish or
revert." The revert half is actively dangerous.)* The WIP restores `update3DHealthBar` to
`player.js`, which the **committed** `modeFFA.js` already calls — so **unwinding it leaves FFA
crashing on frame one (C6)**. What the WIP still owes: the training-bot entity registration (C4)
and the Training Range's 2D health bar (H5). Finish those two and the tree is *better* than HEAD,
not worse.

**A note on how this one was found, because it generalises.** C6 was invisible to every reviewer
looking at a single file: the *caller* is fine in isolation, the *missing method* is fine in
isolation, and the *missing error boundary* looks like a mere robustness nit in isolation. It only
resolves into "FFA is dead on arrival" when the three are put together — and it took worker-4
correcting my own inverted read to get there. The lesson for the fix batch: **this codebase's worst
bugs live in the seams between modules, not inside them**, which is exactly what you'd predict from
the "no session lifecycle" flaw above. Single-file review will keep missing them.

---

## Cross-Seam Findings (reported here, fix site is another worker's domain)
- **C2** → `server.js:673` — worker-8 / task-045 (the one-line spread-order fix).
- **H10** → `aiOpponent.js:980/1041/1072/1137` vs `1164` — worker-3 / task-040 (Key Rule violation).
- **H5** → `hud.js:312/339` dead + `player.js:713` — worker-4 / task-041 (corroborates worker-3's flag;
  my angle: `modeTraining.js` still calls the 2D path's *hide*, which is what proves it's unfinished).

## Testing
N/A — review-only task, no code changed. No tests run, nothing to verify.
Relevant finding: `npm test` (`validate.js`) provides **zero** coverage of `modeFFA.js` (H9).

## Notes
- Reviewed the working tree as-is (dirty), per the Leader's instruction.
- All 5 CRITICALs independently re-verified by me against source before reporting.
- One reviewer-adjacent false positive was caught and dropped (see Verified Clean).
