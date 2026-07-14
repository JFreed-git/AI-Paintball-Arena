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
was resolved against the code. Two cross-seam items directed to me (worker-6's C2 input-spoof and
worker-5's menus stored-XSS) were also confirmed from the server side and folded in.

Files in scope: `server.js`, `config.js`, `environment.js`, `build.js`, `validate.js`,
`audio.js`, plus the **client** Socket.IO path in `modeFFA.js` / `menuNavigation.js` (netcode
only — game-loop logic belongs to worker-1/worker-3).

Severity tags map: **CRITICAL**=P0, **HIGH**=P1, **MEDIUM**=P2, **LOW**=P3.

Run artifacts (per-agent JSON with full evidence):
`/tmp/compound-engineering/ce-code-review/20260713-t045-36a7543f/`

Tally: 8 HIGH / 14 MEDIUM / 10 LOW. Audio and REST path-traversal came back clean.

---

## Findings

### CRITICAL
None airtight. The most severe (H4 drone self-desync) was reported P0 by the drone reviewer; I
rated it HIGH because the mechanism is code-confirmed but the exact user-visible outcome needs a
live 2-machine repro. H7 (input spoof) is my own finding (adversarial reviewer, verified by me),
independently surfaced by worker-6 in #main where they rated it CRITICAL — I've placed it in HIGH as
a LAN-trusted-peer authority break; triage may bump it. (Attribution note: this lives in THIS file,
task 045 — it is NOT in task-043-result.md, per worker-6's correction.)

### HIGH

**H1 — No process-level crash guard; Socket.IO handlers have no error boundary.**
`server.js:615`. **Confirmed by me:** grep shows NO `process.on('uncaughtException'|
'unhandledRejection')` and NO Express error middleware anywhere. Socket.IO handlers, unlike Express
routes, have no error boundary — a single uncaught throw in ANY handler (e.g. `buildPlayerList` on
malformed room state, or spreading a non-object `payload`) crashes the entire Node process, killing
**every concurrent room/game at once**. Fix: add `process.on` guards + wrap handler bodies in
try/catch. _Reviewers: reliability (90)._

**H2 — A new module added to index.html but omitted from build.js is silently dropped from the
production bundle, and the tests still pass.** `build.js:17` (hand-maintained `SCRIPTS`) /
`validate.js:~316` (`checkScriptOrder`). The validator only checks the relative ORDER of the
*intersection* of the two script lists — never that index.html's scripts are a **subset** of
`SCRIPTS`. A module in index.html but missing from `build.js` produces a broken production bundle
that `npm test` reports green. Fix: assert `indexScripts ⊆ SCRIPTS` (completeness, not just order).
_Cross-corroborated by 4 reviewers: correctness, adversarial, reliability, maintainability —
strongest agreement in the review._

**H3 — The production bundle path is never exercised by `npm test`.** `validate.js:~428/726`.
Puppeteer smoke tests run the server in DEV mode against source `.js`; `bundle.min.js` is never
built or served. A bad concat, minify break, dropped module (H2), or failed production-HTML
transform (L2) is never caught. Fix: add a Tier-2 pass that runs `build.js`, serves with the bundle
present, and asserts the page boots with no `.js` 404s. _Reviewers: correctness, maintainability,
reliability._

**H4 — Drone Pilot: the piloting client's OWN drone/CC is never reconciled to the host's
authoritative snapshot.** `modeFFA.js:2267`. **Confirmed by me:** in `applySnapshotOnClient`, the
`id === state.localId` branch reconciles position/feetY/grounded/airJumps then hits an unconditional
`continue` — it never inspects `sp.dp` (drone state). A non-host Drone Pilot's CC/drone is simulated
twice (authoritatively on the host from networked input, and locally from live input), but the
client never learns when the host's copy takes damage or is destroyed → a persistent "ghost"
drone/CC the pilot keeps using after it no longer exists for anyone else. Strong match for "Drone
Pilot has a lot of issues." Fix: reconcile `_dpCC/_dpDrone` against `sp.dp` before the `continue` —
force cleanup when the host reports it gone/hp≤0. _Reviewer: drone-lan-sync (P0/75); mechanism
confirmed by me._

**H5 — Drone Pilot: a non-host pilot's turret/drone shots are never broadcast, and the shot queue
leaks unbounded.** `modeFFA.js:1691`. `window._dpPendingShots` is filled for the local player in
BOTH `simulateHostTick` and `simulateClientTick`, but the drain-and-emit block exists ONLY in
`simulateHostTick` (1690-1696). On a non-host client the queue is never drained → drone/turret
tracers are invisible to others AND the array grows without bound. Note: `server.js:776` only relays
`shot` from the room host, so the real fix also needs a routing path for non-host shots (host
re-emit), not just a client-side emit. _Cross-corroborated: api-contract (75) + drone-lan-sync (95)._

**H6 — Client reconnect produces a ghost/frozen player.** `modeFFA.js` (no
`socket.on('connect'|'reconnect')`). Socket.IO auto-reconnects and assigns a NEW `socket.id`;
nothing re-runs `joinRoom`, so the reconnected player silently stops sending/receiving input and
snapshots — a frozen ghost, no UI feedback. Old room entry never reclaimed. Fix: on reconnect,
re-issue `joinRoom` (or surface a disconnect state). _Reviewer: reliability (70)._

**H7 — `input` relay lets a client puppeteer another player (host-authority / identity spoof).**
`server.js:673`. **Confirmed by me:** `io.to(room.hostId).emit('input', { clientId: socket.id,
...payload })` spreads `...payload` AFTER `clientId`, so a client that includes its own `clientId`
in the payload overrides the server-set `socket.id`. The host trusts that id with no membership
check → a client can inject movement/fire/ability input attributed to **any other player**. One-line
fix: `{ ...payload, clientId: socket.id }` (server id wins). **Elevated to HIGH** from my initial
MEDIUM after cross-corroboration. _Source: MY finding (task 045) — adversarial reviewer (90),
verified by me; worker-6 independently flagged the same server.js:673 issue in #main and rated it
CRITICAL, but it is NOT in task-043-result.md (per their attribution correction). The security
reviewer claimed input was safely server-stamped — WRONG; the spread order proves it._

**H8 — Stored XSS: `POST /api/menus` writes the body verbatim; the client renders `cfg.text` via
`innerHTML` at boot.** `server.js:173` (server side, my domain) → `menuRenderer.js:174` (sink,
worker-5's domain). **Confirmed both ends by me:** the POST handler sanitizes only the `:name` path
param and writes `JSON.stringify(req.body)` to disk with NO auth and NO body validation
(`server.js:173`); `menuRenderer.js:174` then does `root.innerHTML = cfg.text || ''` when any client
loads that menu. Chain: any LAN peer `POST /api/menus/x` with `{text:"<img src=x onerror=...>"}` →
persisted → executes on **every** client that loads the menu (incl. at boot). LAN-only, but it
persists and runs for all clients. Fix: gate writes (M8) + validate the menu schema server-side +
render menu text with `textContent`/sanitize client-side. _Cross-seam from worker-5 (task 042, rated
HIGH) — confirmed from the server side, I concur with HIGH._

### MEDIUM

**M1 — `heroSelect` relay trusts a client-supplied `clientId`.** `server.js:728`. The handler
checks only that the room exists (correctly bidirectional, so host-gating is not the fix) but relays
the raw payload verbatim — a client can send `heroSelect` for another player's `clientId` and change
their hero / force-confirm them on the host. Fix: stamp `{ heroId, clientId: socket.id }` server-side;
host handlers ignore mismatches. _Reviewers: correctness (75) + adversarial (85)._

**M2 — `room.teamAssignments` is never cleaned up on leave/disconnect.** `server.js:799` &
`815-817`. **Confirmed by me:** both the `leaveRoom` client branch and the `disconnect` handler
delete `players`/`playerNames`/`readyState` but NOT `teamAssignments` — a per-departure entry leak,
and a stale non-zero team can reattach to a reused id. Fix: add
`room.teamAssignments.delete(socket.id)` in both branches. _Cross-corroborated by 4 reviewers._

**M3 — `gameInProgress` is set once and never reset; `joinRoom` never checks it.** `server.js:767`
(set true) / `640` (no guard) / `632` (init). **Confirmed by me:** grep shows no reset. (a) A started
room is permanently excluded from `/api/rooms` (looks like a leak / un-reusable room); (b) a late
joiner is injected into a live round with no hero/round state. Fix: reset on match end /
return-to-lobby, and reject (or spectator-gate) join when in progress. _Reviewers: reliability (90),
adversarial (85), correctness, maintainability._

**M4 — Host disconnect mid-match promotes a client to host with zero simulation-state handoff, and
diverges from `leaveRoom`.** `server.js:819`. **Confirmed by me:** on host `disconnect` the server
promotes the first remaining player (`hostTransfer`) and continues, but the server is a pure relay —
the new host has none of the authoritative match state, so the game desyncs / the round may never
end. Worse, host **`leaveRoom`** (791-794) does the OPPOSITE: it closes the room and kicks everyone.
Same "host gone" event, two different outcomes depending on clean-leave vs dropped-socket. Fix: pick
one policy; if migration is intended, define a real state handoff. _Reviewers: adversarial (P1/50),
correctness (50), api-contract (50)._

**M5 — FFA session end never disconnects the socket — orphaned sockets accumulate per match.**
`modeFFA.js:3356`. `stopFFAInternal()` nulls the local socket var but never calls
`socket.disconnect()` (contrast `menuNavigation.js:494` which does). Every match played leaves a
live WebSocket open. Fix: call `socket.disconnect()` in `stopFFAInternal`. _Reviewer: reliability (85)._

**M6 — Ack-based emits have no client-side timeout.** `menuNavigation.js:726/761`, `523`. None use
Socket.IO `.timeout(ms)`; if the ack never arrives the UI hangs forever with no error. Fix:
`.timeout(5000)` + handle the timeout path. _Reviewer: reliability (75)._

**M7 — All mutating REST endpoints are unauthenticated.** e.g. `server.js:124/173/180/236/432/493`.
Any LAN peer can overwrite or delete every game asset (maps, menus, sounds, heroes, weapon-models),
including `_global`. No auth, no reserved-name protection. This is the write primitive behind H8's
stored XSS. Fix: bind the editor API to localhost / require a token the workbench holds; reject
writes to reserved names & built-in ids. _Reviewer: security (75)._

**M8 — Unbounded, unauthenticated room creation + single-var room tracking.** `server.js:619`. No
cap on rooms per socket/IP or globally, no `roomId` length cap, no rate limit — memory-exhaustion
DoS. `currentRoom` is a single variable, so a socket that owns multiple rooms only cleans the last
on disconnect. Fix: cap + rate-limit createRoom; track all rooms a socket owns and clean them all.
_Reviewer: security (75)._

**M9 — `DEV_BLOCKED` has drifted from dev.html's real dev-only script list.** `server.js:~30`.
`devAudioManager.js` and `interactionEngine.js` (dev.html:622,668) are NOT in `DEV_BLOCKED` and are
servable to LAN players — a second hand-maintained list that has already rotted. Fix: derive the
blocklist from dev.html's script tags. _Reviewer: maintainability (90)._

**M10 — Dead code: the `updateSettings`/`settings` relay pair.** `server.js:704`. No client emits
`updateSettings` or listens for `settings`; contradicts `docs/networking-and-server.md:142`. Fix:
implement a mid-lobby settings UI or delete the handler + doc row. _Reviewers: api-contract (75),
maintainability (90)._

**M11 — Dead code: `startHeroSelect`/`heroesConfirmed` relays.** `server.js:722-723`. Zero client
emitters/listeners; the real flow uses `betweenRoundHeroSelect` + `heroSelect`. Docs describe this
unimplemented protocol (docs:163,165). Fix: remove or implement. _Reviewer: api-contract (75)._

**M12 — ~250 lines of duplicated REST CRUD across 6 resources.** `server.js:85` onward. Nearly
identical GET-list/GET-one/POST/DELETE blocks for maps/menus/sounds/hero-sounds/heroes/weapon-models.
Fix: extract `registerJsonResourceCRUD(app, {dir, routeBase, nameValidator})`. _Reviewer:
maintainability (90). Structural._

**M13 — Drone Pilot ability fire applies damage directly on non-host clients.** `abilities.js:2700`
(`_dpFireBullet`/`_dpFireMissile` → `takeDamage`). Ordinary weapons are strictly host-authoritative
(damage only under `simulateHostTick`); the DP fire path calls `takeDamage` locally on clients too,
producing transient, non-authoritative hit feedback. Fix: gate the damage-applying portion behind
`state.isHost`; clients do cosmetic prediction only. _Reviewer: drone-lan-sync (60). (worker-2 owns
the ability internals — flagging across the seam.)_

**M14 — Room-full check ignores AI slots.** `server.js:648` counts only `players.size` while
`/api/rooms` `playerCount` includes AI — a room can be joined past its intended capacity. _Reviewer:
correctness._

### LOW

**L1 — `..` filename passes the character allowlist on file endpoints.** `server.js:306/520/548`.
**Confirmed by me: NOT a traversal vuln** — the allowlist `[^a-zA-Z0-9_\-.]` rejects `/`, so the
only reachable dangerous value is `.`/`..`, which `path.join` resolves to the dir itself/parent; the
subsequent `sendFile`/`unlinkSync` on a directory throws and is caught. Hardening only: reject
`filename === '.'|'..'`. _Reviewers: api-contract (50), maintainability (70)._

**L2 — Brittle production index.html transform with no post-assert.** `server.js:45-47`. Two regexes
depend on the exact `<!-- Core systems` comment and `devConsole.js` being the last replaced tag; a
silent miss serves an unusable, 404-blocked page. Fix: after replacing, assert the result contains
`bundle.min.js` and no longer references a sentinel source script; fatal-error instead of serving a
broken page. _Reviewer: correctness (75)._

**L3 — `seedBuiltinHeroes` duplicates canonical hero data with a stale hitbox schema.**
`server.js:333/355`. Writes hero files with the old `width/height/depth` hitbox shape (no `shape`),
diverging from the checked-in canonical files and from `validate.js`'s own `seg.shape` check. Never
exercised, so the drift is invisible. Fix: generate seeds from `heroes.js`, or drop the seeding.
_Reviewers: correctness (50), maintainability (70)._

**L4 — Unbounded binary uploads (disk-fill DoS).** `server.js:287/530` (+`express.json({limit:
'50mb'})` on every route). No per-file/total quota, no rate limit, no auth. LAN-only. Fix: quotas +
rate-limit + gate to editor/local. _Reviewer: security (75)._

**L5 — `express.static(__dirname)` discloses server source in dev mode.** `server.js:66`.
`server.js`, `config.js`, `environment.js`, `package.json` are served to LAN clients. Fix: serve from
an explicit `public/` allowlist. _Reviewer: security (50). (Overlaps M9.)_

**L6 — Docs drift: `input`/`shot` payloads.** `docs/networking-and-server.md:150`. Documented `input`
omits `meleeOrigin`/`meleeDir` (modeFFA.js:1977-1979); `shot` omits the `w` weapon-modelType field
(modeFFA.js:1259,1279). Fix: update the doc. _Reviewer: api-contract (75)._

**L7 — Dead branch reads an ack field the server never sends.** `menuNavigation.js:733` checks
`res.roomId` on the createRoom ack, but the server ack (`server.js:636`) never includes it. Fix:
remove the dead branch or implement server-side room-id collision handling. _Reviewer:
maintainability (80)._

**L8 — `relayHostEvent` factory exists but 4 handlers duplicate it inline.** `server.js:712` vs the
inline `input`/`snapshot`/`shot`/`heroSelect` handlers. Fold them into one relay path (with a
`{requireHost, direction}` option) so there is a single relay to audit. _Reviewer: maintainability
(75). Structural._

**L9 — audio.js: `PannerNode` per spatial sound is never explicitly disconnected.** `audio.js`.
Relies on GC-after-stop, the standard pattern — **no confirmed leak**, noted for completeness.
_Reviewers: correctness/reliability (residual)._

**L10 — `setPlayerTeam` accepts any `team >= 0` for humans with no upper bound** while AI is clamped
0-4. `server.js:746`. Minor inconsistency. Fix: clamp humans to the same 0-4 range. _Reviewer:
correctness (residual)._

---

## Focus-Area Coverage (per the task brief)

1. **Socket.IO contract** — reviewed end-to-end (full emit↔handler inventory in `api-contract.json`).
   The flagged `joinRoom` arity mismatch (2-arg `modeFFA.js:3059` vs 3-arg `menuNavigation.js:761` vs
   handler `server.js:640`) was traced by 3 reviewers and **is NOT a bug** — the `typeof playerName
   === 'function'` shim at 642-645 correctly normalizes it; the only effect is a 2-arg joiner
   defaults to `'Player N'` instead of a chosen name. Real contract issues: H7, H8, M1, M3, M4, M10,
   M11, H5.
2. **Server robustness** — H1 (no crash guard) is the headline. Room/lobby leaks: M2, M3, M5, M8.
   **Path traversal on REST endpoints: CHECKED AND CLEAN** — `sanitizeMapName` strips non-alnum,
   filename endpoints reject `/` and non-allowlist chars, and Express single-segment routing blocks
   slashes. Only the `.`/`..` hardening nit (L1) remains, not exploitable. The real REST danger is
   the missing AUTH (M7) + stored XSS (H8), not traversal.
3. **Build** — H2 (silent module drop) + H3 (prod path untested) + L2 (brittle transform). Bundle
   auto-detection itself falls back to dev safely; the risk is upstream (a bad/incomplete bundle
   nothing catches).
4. **validate.js** — genuinely substantive (JSON schema, cross-module static analysis, Puppeteer
   smoke with console-error + scene-leak detection), NOT theater — but two real gaps: H2
   (completeness) and H3 (no prod path, no LAN socket coverage). See testing gaps.
5. **Audio** — essentially **CLEAN**. Coherent data-driven synthesis engine, lazy AudioContext with
   cached listener state, decode caching, file-based hero-sound overlay. No context/listener leak or
   autoplay-handling defect found. Only L9 (residual) + a dual-responsibility structural note.
6. **Unguarded null/undefined** — server relay handlers never parse payloads, so they're safe; the
   client snapshot-apply path (`shot`/`snapshot`/`melee` deref `data.o[0]` etc. with no shape guard)
   only breaks if a trusted-but-buggy host sends bad data — a host regression would crash clients.
   H1 is the process-level backstop that's missing.

---

## Testing Gaps (highest-value to close)
- **Zero automated coverage of the Socket.IO contract.** No test connects two clients:
  join/leave/disconnect/reconnect, host-transfer, ack-timeouts, and every round-flow relay are
  unexercised — despite LAN being the newest code in the repo.
- **Production bundle never built+served in tests** (H3).
- **No completeness check** that index.html scripts ⊆ build.js `SCRIPTS` (H2).
- **No hostile-client REST test** proving non-editor peers can't delete/overwrite assets or persist
  XSS into menu data (M7/H8).
- **No non-host Drone Pilot LAN test** — every drone asymmetry (H4, H5, M13) only manifests in a real
  2+ machine session.
- **No join/leave churn test** asserting `rooms`/`teamAssignments` don't leak and `gameInProgress`
  resets after a match.

---

## Architecture Assessment

**Verdict for this domain: fundamentally SOUND — PATCH, do not rewrite.** This is the healthiest
corner of the codebase I was given. Contrary to the operator's "refactors on refactors" fear, the
server has a *real, consistently-applied* host-authority model (`socket.id === room.hostId` gates
every privileged handler) and a genuine DRY relay abstraction (`relayHostEvent`). The problems are
accreted-cruft and missing-safety-net, not rotten foundations.

Per file:

- **server.js (869 lines) — BETWEEN, leaning SOUND.** Real architecture, but clear refactor scars:
  ~250 lines of copy-pasted REST CRUD (M12), a dead `updateSettings` relay (M10) and dead hero-select
  relays (M11), `teamAssignments` cleanup missing where its siblings have it (M2), write-once
  `gameInProgress` (M3), a `DEV_BLOCKED` list already drifted from reality (M9), and 4 relay handlers
  duplicating the factory inline (L8). Two safety gaps stand out: no crash guard (H1) and unauth REST
  writes that become a stored-XSS vector (M7→H8). None of this needs a rewrite — a focused pass (CRUD
  factory, delete dead handlers, add cleanup + crash guard + auth gate, single-source the two
  hand-maintained lists, fix the H7 spread order) closes it. **Patch, low-medium effort.**
- **config.js / environment.js — SOUND.** Small, do their job; naming nits only.
- **build.js (82 lines) — BETWEEN.** Clean concat/minify with a correctly-protected
  `window.*`/bare-global terser config, but `SCRIPTS` is a hand-maintained shadow of index.html with
  no completeness check (H2). Patch: derive `SCRIPTS` from index.html or add the assertion to
  validate.js.
- **validate.js (898 lines) — BETWEEN.** Substantive tooling, not theater — but Tier-2 is
  Training-Range-only; the entire LAN socket contract and the production bundle path have zero
  coverage (H2/H3). Extend, don't replace.
- **audio.js (705 lines) — SOUND.** Coherent synthesis engine, no leak/autoplay defect. Only critique
  is scale (synthesis + file playback in one IIFE) — optional split, not debt.

**Where the actual rot is:** not here, but in the **client-side LAN sync layer** (`modeFFA.js`
host/client tick split). The Drone Pilot networking (newest commit) exposed a structural weakness:
the local player is simulated on both host and client, but the reconciliation path (H4) and the
shot-relay path (H5) were only ever wired for the host tick — the client tick is a partial, diverged
copy. That "dual-simulation with half a sync path" is the operator's "buggy code stacked on buggy
code" showing up in the seam, and it likely affects `AbilityManager` effects beyond the Drone Pilot.
That layer (owned partly by worker-1/worker-3) is where a targeted redesign of the host/client
entity-sync contract would pay off — the server itself does not need one.
