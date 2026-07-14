# Task 045 Result — Code Review: Server, LAN Networking, Build, Validate & Audio

## Status
DONE — review-only (no branch, no commits, no fixes, per batch rules).

## Worker
Worker-8

## Method
Ran the required `ce-code-review` skill in `mode:agent` over the domain files, reviewed as
newly-written code (not a diff). 7 reviewer agents dispatched: correctness, security,
adversarial, api-contract, reliability, maintainability, plus a dedicated **Drone Pilot LAN
sync** deep-dive (operator addendum). I then **verified the load-bearing findings myself** by
reading the actual code — several are confirmed first-hand below, and one reviewer disagreement
was resolved against the code.

Files in scope: `server.js`, `config.js`, `environment.js`, `build.js`, `validate.js`,
`audio.js`, plus the **client** Socket.IO path in `modeFFA.js` / `menuNavigation.js` (netcode
only — game-loop logic belongs to worker-1/worker-3).

Severity tags map: **CRITICAL**=P0, **HIGH**=P1, **MEDIUM**=P2, **LOW**=P3.

Run artifacts (per-agent JSON with full evidence):
`/tmp/compound-engineering/ce-code-review/20260713-t045-36a7543f/`

---

## Findings

### CRITICAL
None that are airtight. The most severe issue (H4, drone self-desync) was reported P0 by the
drone reviewer; I've rated it **HIGH** because the mechanism is code-confirmed but the exact
user-visible outcome needs a live 2-machine repro. Flagging here so triage doesn't under-weight it.

### HIGH

**H1 — No process-level crash guard; Socket.IO handlers have no error boundary.**
`server.js:615` (whole `io.on('connection')` block). **Confirmed by me:** grep shows NO
`process.on('uncaughtException'|'unhandledRejection')` and NO Express error middleware anywhere.
Socket.IO handlers, unlike Express routes, have no error boundary — a single uncaught throw in
ANY handler (e.g. `buildPlayerList` on malformed room state, or spreading a non-object `payload`)
crashes the entire Node process, killing **every concurrent room/game at once**. Fix: add
`process.on` guards + wrap handler bodies in try/catch.
_Reviewers: reliability (90), maintainability (residual)._

**H2 — A new module added to index.html but omitted from build.js is silently dropped from the
production bundle, and the tests still pass.** `build.js:17` (hand-maintained `SCRIPTS` array) /
`validate.js:~316` (`checkScriptOrder`). The validator only checks the relative ORDER of the
*intersection* of the two script lists — never that index.html's scripts are a **subset** of
`SCRIPTS`. So a module present in index.html but missing from `build.js` produces a broken
production bundle that `npm test` reports green. This is exactly the "silent rot" the brief
predicted. Fix: assert `indexScripts ⊆ SCRIPTS` (completeness, not just order) in `checkScriptOrder`.
_Cross-corroborated by 4 reviewers: correctness, adversarial, reliability, maintainability —
strongest agreement in the review._

**H3 — The production bundle path is never exercised by `npm test`.** `validate.js:~428/726`.
The Puppeteer smoke tests run the server in DEV mode against source `.js` files; `bundle.min.js`
is never built or served. So a bad concat, a minify break, a dropped module (H2), or a failed
production-HTML transform (L2) is never caught. Fix: add a Tier-2 pass that runs `build.js`,
serves with the bundle present, and asserts the page boots with no `.js` 404s.
_Reviewers: correctness, maintainability, reliability._

**H4 — Drone Pilot: the piloting client's OWN drone/CC is never reconciled to the host's
authoritative snapshot.** `modeFFA.js:2267`. **Confirmed by me:** in `applySnapshotOnClient`,
the `id === state.localId` branch reconciles position/feetY/grounded/airJumps and then hits an
unconditional `continue` — it never inspects `sp.dp` (drone state). A non-host Drone Pilot's
CC/drone is simulated twice (authoritatively on the host from networked input, and locally on the
client from live input), but the client never learns when the host's copy takes damage or is
destroyed by other players. Result: a persistent "ghost" drone/CC the pilot keeps using after it
no longer exists for anyone else. Strong match for the operator's "Drone Pilot has a lot of
issues." Fix: reconcile `localEntry.entity._dpCC/_dpDrone` against `sp.dp` before the `continue` —
force cleanup when the host reports it gone or hp≤0.
_Reviewer: drone-lan-sync (P0/75); mechanism confirmed by me._

**H5 — Drone Pilot: turret/drone shots from a non-host pilot are never broadcast, and the shot
queue leaks unbounded.** `modeFFA.js:1691`. `window._dpPendingShots` is filled by
`AbilityManager.update()` for the local player in BOTH `simulateHostTick` and `simulateClientTick`,
but the drain-and-emit block exists ONLY in `simulateHostTick` (1690-1696). On a non-host client
the queue is never drained → the pilot's drone/turret tracers are invisible to everyone else AND
the array grows without bound. Note: `server.js:776` only relays `shot` from the room host, so the
real fix also needs a routing path for non-host shots (host re-emit), not just a client-side emit.
_Cross-corroborated: api-contract (75) + drone-lan-sync (95)._

**H6 — Client reconnect produces a ghost/frozen player.** `modeFFA.js` (no
`socket.on('connect'|'reconnect')`). Socket.IO auto-reconnects by default and assigns a NEW
`socket.id`; nothing re-runs `joinRoom`, so the reconnected player silently stops sending/receiving
input and snapshots — a frozen ghost, with no UI feedback. The old room entry is also never
reclaimed. Fix: on reconnect, re-issue `joinRoom` (or surface a disconnect state to the user).
_Reviewer: reliability (70)._

### MEDIUM

**M1 — `input` relay lets a client override its own attribution (host-authority spoof).**
`server.js:673`. **Confirmed by me:** `io.to(room.hostId).emit('input', { clientId: socket.id,
...payload })` spreads `...payload` AFTER `clientId`, so a client that includes `clientId` in its
payload overrides the server-set `socket.id` and can inject input attributed to another player.
Fix: put `clientId: socket.id` LAST in the object (or delete `payload.clientId` before spread).
_Reviewer: adversarial (90). Note: the security reviewer asserted input is safely server-stamped
— that is WRONG; I traced the spread order and adversarial is correct._

**M2 — `heroSelect` relay trusts a client-supplied `clientId`.** `server.js:728`. The handler
checks only that the room exists (correctly bidirectional, so host-gating is not the fix), but
relays the raw payload verbatim — a client can send `heroSelect` for another player's `clientId`
and change their hero / force-confirm them on the host. Fix: stamp `{ heroId, clientId: socket.id }`
server-side; have host handlers ignore mismatches. _Reviewers: correctness (75) + adversarial (85)._

**M3 — `room.teamAssignments` is never cleaned up on leave/disconnect.** `server.js:799` &
`815-817`. **Confirmed by me:** both the `leaveRoom` client branch and the `disconnect` handler
delete `players`/`playerNames`/`readyState` but NOT `teamAssignments` — a per-departure entry leak,
and a stale non-zero team can reattach to a reused id. Fix: add
`room.teamAssignments.delete(socket.id)` in both branches. _Cross-corroborated by 4 reviewers._

**M4 — `gameInProgress` is set once and never reset; `joinRoom` never checks it.** `server.js:767`
(set true) / `640` (no guard) / `632` (init). **Confirmed by me:** grep shows no reset. Two
consequences: (a) a started room is permanently excluded from `/api/rooms` (looks like a leak /
un-reusable room), and (b) a late joiner is injected into a live round with no hero/round state.
Fix: reset on match end / return-to-lobby, and reject (or spectator-gate) join when in progress.
_Reviewers: reliability (90), adversarial (85), correctness, maintainability._

**M5 — Host disconnect mid-match promotes a client to host with zero simulation-state handoff, and
diverges from `leaveRoom`.** `server.js:819`. **Confirmed by me:** on host `disconnect` the server
promotes the first remaining player (`hostTransfer`) and continues, but the server is a pure relay
— the new host has none of the authoritative match state, so the game desyncs / the round may never
end. Worse, host **`leaveRoom`** (791-794) does the OPPOSITE: it closes the room and kicks everyone.
Same "host gone" event, two different outcomes depending on clean-leave vs dropped-socket. Fix:
pick one policy; if migration is intended, define a real state handoff.
_Reviewers: adversarial (P1/50), correctness (50), api-contract (50)._

**M6 — FFA session end never disconnects the socket — orphaned sockets accumulate per match.**
`modeFFA.js:3356`. `stopFFAInternal()` nulls the local socket var but never calls
`socket.disconnect()` (contrast `menuNavigation.js:494` which does). Every match played leaves a
live WebSocket open. Fix: call `socket.disconnect()` in `stopFFAInternal`. _Reviewer: reliability (85)._

**M7 — Ack-based emits have no client-side timeout.** `menuNavigation.js:726` (createRoom),
`761` (joinRoom), `523` (startGame). None use Socket.IO `.timeout(ms)`; if the ack never arrives
the UI hangs forever with no error. Fix: `.timeout(5000)` + handle the timeout path.
_Reviewer: reliability (75)._

**M8 — All mutating REST endpoints are unauthenticated.** e.g. `server.js:124/180/236/432/493`
(DELETE) and the POST siblings. Any LAN peer can overwrite or delete every game asset (maps,
menus, sounds, heroes, weapon-models), including `_global`. LAN-only by design, but there is no
auth and no reserved-name protection. Fix: bind the editor API to localhost / require a token the
workbench holds; reject writes to reserved names & built-in ids. _Reviewer: security (75)._

**M9 — Unbounded, unauthenticated room creation + single-var room tracking.** `server.js:619`.
No cap on rooms per socket/IP or globally, no `roomId` length cap, no rate limit — a memory-
exhaustion DoS. `currentRoom` is a single variable, so a socket that owns multiple rooms only ever
cleans the last on disconnect. Fix: cap + rate-limit createRoom; track all rooms a socket owns and
clean them all. _Reviewer: security (75)._

**M10 — `DEV_BLOCKED` has drifted from dev.html's real dev-only script list.** `server.js:~30`.
`devAudioManager.js` and `interactionEngine.js` (dev.html:622,668) are NOT in `DEV_BLOCKED` and are
therefore servable to LAN players — a second hand-maintained list that has already rotted. Fix:
derive the blocklist from dev.html's script tags instead of duplicating it. _Reviewer:
maintainability (90)._

**M11 — Dead code: the `updateSettings`/`settings` relay pair.** `server.js:704`. No client
anywhere emits `updateSettings` or listens for `settings`; it also contradicts
`docs/networking-and-server.md:142`. Fix: implement a mid-lobby settings UI or delete the handler
+ doc row. _Reviewers: api-contract (75), maintainability (90)._

**M12 — Dead code: `startHeroSelect`/`heroesConfirmed` relays.** `server.js:722-723`. Zero client
emitters/listeners; the real flow uses `betweenRoundHeroSelect` + `heroSelect`. The docs describe
this unimplemented protocol (docs:163,165). Fix: remove or implement. _Reviewer: api-contract (75)._

**M13 — ~250 lines of duplicated REST CRUD across 6 resources.** `server.js:85` onward
(maps/menus/sounds/hero-sounds/heroes/weapon-models). Nearly identical GET-list/GET-one/POST/DELETE
blocks. Fix: extract a `registerJsonResourceCRUD(app, {dir, routeBase, nameValidator})` factory.
_Reviewer: maintainability (90). Structural._

**M14 — Drone Pilot ability fire applies damage directly on non-host clients.** `abilities.js:2700`
(`_dpFireBullet`/`_dpFireMissile` → `takeDamage`). Ordinary weapons are strictly host-authoritative
(damage only in `handleShooting` under `simulateHostTick`); the DP fire path calls `takeDamage`
locally on clients too, producing transient, non-authoritative hit feedback. Fix: gate the
damage-applying portion behind `state.isHost`; clients do cosmetic prediction only.
_Reviewer: drone-lan-sync (60). (worker-2 owns the ability internals — flagging across the seam.)_

### LOW

**L1 — `..` filename passes the character allowlist on file endpoints.** `server.js:520/548`
(weapon-model-files GET/DELETE), `306` (sound-files DELETE). **Confirmed by me: NOT a traversal
vuln** — the allowlist `[^a-zA-Z0-9_\-.]` rejects `/`, so the only reachable dangerous value is `.`
or `..`, which `path.join` resolves to the directory itself/parent; the subsequent `sendFile`/
`unlinkSync` on a directory throws and is caught. Hardening only: reject `filename === '.'|'..'`
explicitly. _Reviewers: api-contract (50), maintainability (70). (The broader traversal concern was
checked and is clean — see Focus Area 2 below.)_

**L2 — Brittle production index.html transform with no post-assert.** `server.js:45-47`. Two
regexes depend on the exact `<!-- Core systems` comment and `devConsole.js` being the last replaced
tag; a silent miss serves an unusable, 404-blocked page. Fix: after replacing, assert the result
contains `bundle.min.js` and no longer references a sentinel source script; fatal-error instead of
serving a broken page. _Reviewer: correctness (75)._

**L3 — `seedBuiltinHeroes` duplicates canonical hero data with a stale hitbox schema.**
`server.js:333/355`. Writes hero files with the old `width/height/depth` hitbox shape (no `shape`
field), diverging from the checked-in canonical files and from `validate.js`'s own `seg.shape`
check. Never exercised, so the drift is invisible. Fix: generate seeds from `heroes.js`, or drop
the seeding since canonical files are committed. _Reviewers: correctness (50), maintainability (70)._

**L4 — Unbounded binary uploads (disk-fill DoS).** `server.js:287/530` (+`express.json({limit:
'50mb'})` applied to every route). No per-file or total-directory quota, no rate limit, no auth.
LAN-only. Fix: quotas + rate-limit + gate to editor/local. _Reviewer: security (75)._

**L5 — `express.static(__dirname)` discloses server source in dev mode.** `server.js:66`.
`server.js`, `config.js`, `environment.js`, `package.json` are all served to LAN clients. Fix:
serve from an explicit `public/` allowlist. _Reviewer: security (50). (Overlaps M10.)_

**L6 — Docs drift: `input`/`shot` payloads.** `docs/networking-and-server.md:150`. The documented
`input` payload omits `meleeOrigin`/`meleeDir` (modeFFA.js:1977-1979); the `shot` payload omits the
`w` weapon-modelType field (modeFFA.js:1259,1279). Fix: update the doc. _Reviewer: api-contract (75)._

**L7 — Dead branch reads an ack field the server never sends.** `menuNavigation.js:733` checks
`res.roomId` on the createRoom ack, but the server's ack (`server.js:636`) never includes it. Fix:
remove the dead branch or implement server-side room-id collision handling. _Reviewer:
maintainability (80)._

**L8 — Room-full check ignores AI slots.** `server.js:648` counts only `players.size` while
`/api/rooms` `playerCount` includes AI — a room can be joined past its intended capacity.
_Reviewer: correctness (residual)._

**L9 — `relayHostEvent` factory exists but 4 handlers duplicate it inline.** `server.js:712` vs the
inline `input`/`snapshot`/`shot`/`heroSelect` handlers. Fold them into one relay path (with a
`{requireHost, direction}` option) so there is a single relay to audit. _Reviewer: maintainability
(75). Structural._

**L10 — audio.js: `PannerNode` per spatial sound is never explicitly disconnected.** `audio.js`.
Relies on GC-after-stop, which is the standard pattern — **no confirmed leak**, noted for
completeness. _Reviewers: correctness/reliability (residual)._

---

## Focus-Area Coverage (per the task brief)

1. **Socket.IO contract** — reviewed end-to-end (full emit↔handler inventory in
   `api-contract.json`). The flagged `joinRoom` arity mismatch (2-arg `modeFFA.js:3059` vs 3-arg
   `menuNavigation.js:761` vs handler `server.js:640`) was traced by 3 reviewers and **is NOT a
   bug** — the `typeof playerName === 'function'` shim at 642-645 correctly normalizes it; the only
   effect is a 2-arg joiner defaults to `'Player N'` instead of a chosen name. Real contract issues:
   M1, M2, M4, M5, M11, M12, H5.
2. **Server robustness** — H1 (no crash guard) is the headline. Room/lobby leaks: M3, M4, M6, M9.
   **Path traversal on REST endpoints: CHECKED AND CLEAN** — `sanitizeMapName` strips non-alnum,
   filename endpoints reject `/` and non-allowlist chars, and Express single-segment routing blocks
   slashes. Only the `.`/`..` hardening nit (L1) remains, which is not exploitable.
3. **Build** — H2 (silent module drop) + H3 (prod path untested) + L2 (brittle transform). The
   bundle auto-detection itself falls back to dev safely; the risk is upstream (a bad/incomplete
   bundle that nothing catches).
4. **validate.js** — genuinely substantive (JSON schema, cross-module static analysis, Puppeteer
   smoke with console-error + scene-leak detection), NOT theater — but has two real gaps: H2
   (completeness) and H3 (no prod path, no LAN socket coverage). See testing gaps below.
5. **Audio** — essentially **CLEAN**. Coherent data-driven synthesis engine, lazy AudioContext
   with cached listener state, decode caching, file-based hero-sound overlay. No context/listener
   leak or autoplay-handling defect found. Only L10 (residual) and a dual-responsibility structural
   note.
6. **Unguarded null/undefined** — the most consequential is the untrusted-payload access on the
   host/client side (H1 is the backstop). Server relay handlers never parse payloads, so they are
   safe; the client snapshot-apply path (`shot`/`snapshot`/`melee` deref `data.o[0]` etc. with no
   shape guard) only breaks if a trusted-but-buggy host sends bad data — a host regression would
   crash clients.

---

## Testing Gaps (highest-value to close)
- **Zero automated coverage of the Socket.IO contract.** No test connects two clients:
  join/leave/disconnect/reconnect, host-transfer, ack-timeouts, and every round-flow relay are
  entirely unexercised — despite LAN being the newest code in the repo.
- **Production bundle never built+served in tests** (H3) — the entire PRODUCTION branch of
  server.js and build.js's minify step are untested.
- **No completeness check** that index.html scripts ⊆ build.js `SCRIPTS` (H2).
- **No hostile-client REST test** proving non-editor peers can't delete/overwrite assets (M8).
- **No non-host Drone Pilot LAN test** — every drone asymmetry (H4, H5, M14) only manifests in a
  real 2+ machine session.
- **No join/leave churn test** asserting `rooms`/`teamAssignments` don't leak and `gameInProgress`
  resets after a match.

---

## Architecture Assessment

**Verdict for this domain: fundamentally SOUND — PATCH, do not rewrite.** This is the healthiest
corner of the codebase I was given. Unlike the operator's "refactors on refactors" fear, the
server has a *real, consistently-applied* host-authority model (`socket.id === room.hostId` gates
every privileged handler) and a genuine DRY relay abstraction (`relayHostEvent`). The problems are
accreted-cruft and missing-safety-net, not rotten foundations.

Per file:

- **server.js (869 lines) — BETWEEN, leaning SOUND.** Real architecture, but clear refactor
  scars: ~250 lines of copy-pasted REST CRUD (M13), a dead `updateSettings` relay (M11) and dead
  hero-select relays (M12), `teamAssignments` cleanup missing where its siblings have it (M3),
  write-once `gameInProgress` (M4), a `DEV_BLOCKED` list already drifted from reality (M10), and 4
  relay handlers duplicating the factory inline (L9). Above all it lacks a crash guard (H1). None of
  this needs a rewrite — a focused pass (CRUD factory, delete dead handlers, add cleanup + crash
  guard, single-source the two hand-maintained lists) closes it. **Patch, low-medium effort.**
- **config.js / environment.js — SOUND.** Small, do their job; only naming nits.
- **build.js (82 lines) — BETWEEN.** Clean concat/minify with a correctly-protected
  `window.*`/bare-global terser config, but `SCRIPTS` is a hand-maintained shadow of index.html
  with no completeness check anywhere (H2). Patch: derive `SCRIPTS` from index.html or add the
  assertion to validate.js.
- **validate.js (898 lines) — BETWEEN.** Substantive tooling, not theater — but Tier-2 is
  Training-Range-only; the entire LAN socket contract and the production bundle path have zero
  coverage (H2/H3). Extend, don't replace.
- **audio.js (705 lines) — SOUND.** Coherent synthesis engine, no leak/autoplay defect. Only
  critique is scale (synthesis + file playback in one IIFE) — optional split, not debt.

**Where the actual rot is:** not here, but in the **client-side LAN sync layer** (`modeFFA.js`
host/client tick split). The Drone Pilot networking (newest commit) exposed a structural weakness:
the local player is simulated on both host and client, but the reconciliation path (H4) and the
shot-relay path (H5) were only ever wired for the host tick — the client tick is a partial,
diverged copy. That dual-simulation-with-half-a-sync-path pattern is the operator's "buggy code
stacked on buggy code" showing up in the seam, and it likely affects `AbilityManager` effects
beyond the Drone Pilot. That layer (owned partly by worker-1/worker-3) is where a targeted
redesign of the host/client entity-sync contract would pay off — the server itself does not need one.
