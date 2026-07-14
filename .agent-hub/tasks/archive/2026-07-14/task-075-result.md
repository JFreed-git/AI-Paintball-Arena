# Task 075 Result — THE CLIENT PATH (two-page LAN net)

## Status
**WRITTEN, NOT YET EXECUTED** — committed on branch `worker-6/task-075` @ `dda8f64`,
based on the integration tip `c3d75d8`. One new file: `tests/test-lan-client.js`.
Not merged anywhere; reviewer stages onto `integration/fix-batch-1` after 070 lands.

Per req 5 (box loaded / operator playing — static authoring is zero-load, a run is not):
this file has NOT been run. I am not faking a green. The first run on a survivable box
is expected to confirm/adjust the `RUNTIME-CONFIRM:`-marked steps and nothing else.

## Worker
worker-6

## What it is
The first net in the batch that connects a **second peer**. Every prior net booted a
HOST and played alone — none ever proved the client→host path the operator's issues live
on. This opens **two puppeteer pages against ONE `harness-server.js` server**: page A
`startFFAHost`, page B `joinFFAGame` over the real LAN socket.

## The assertions
1. **client-joins-over-socket** — the host must see ≥2 players. A second browser page can
   only appear in the host's player map by traversing the network; a local no-socket host
   (worker-2's `_doStartLocal` / `isHost=true`-without-a-socket case) can NEVER satisfy
   this. So `ROLES=[host,client]` is earned by the cross-page join itself, **not** by
   reading `isHost` (which worker-2 proved is a simulation-ownership flag, not a socket).
2. **client-shot-damages-host-command-center** — a CLIENT's shot must drop the HOST's
   Command Center health below its start. This is the MECHANISM (deployable `takeDamage`
   applied through `socket.emit('input')` → host `_remoteInputs` → onHit → CC), a DIFFERENT
   code path from the host-fires-its-own-CC path that `verify-dronepilot-cc.js` already
   proved. Crew rule 3: the mechanism (health drops), not the consequence (a beam fired).
3. **client-spawn-distinct-from-host** (Standard 29) — poll "both players exist" (a broken
   allocator satisfies that too), assert their spawns are distinct (which it does not).

## 070 contract (Standards 30/31, 29)
- Consumes worker-8's `harness-server.js` (`findFreePort`/`startServer`/`stopServer`/
  `waitFor`) — no hand-rolled server or port.
- `waitFor` on post-conditions everywhere; **no fixed sleeps**.
- One env-overridable backstop `T = HARNESS_TIMEOUT_MS || 180000` on **every** puppeteer
  call (goto, waitForFunction, launch timeout+protocolTimeout) — never the 30s default.
- **exit 1 = an assertion failed (RED); exit 2 = could-not-run (INFRASTRUCTURE, loud red
  label).** The top-level and inner catches both exit 2. A CC-health poll that never fires
  within the backstop is caught as exit-2 ("could not observe the shot land"), not a false
  RED.
- `COVERAGE MODES=[ffa] ROLES=[host,client] HEROES=[dronePilot] MAPS=[training-range]
  NET=[client-joins-over-socket,client-spawn-distinct-from-host,client-shot-damages-host-command-center]`

## RUNTIME-CONFIRM items (why it is "written, not executed")
I could author the structure, the harness consumption, the join flow, and the assertions
statically with confidence. Three spots need a live run to pin the exact API shape — each
is marked inline with `RUNTIME-CONFIRM:` and implemented with my best current read:
1. **Host hero-select / round-start sequence** — `startFFAHost` opens the session; driving
   it to a live round with the host on Drone Pilot may need a `startFFARound` + hero pick.
   The CC-deploy itself (`abilityManager.activate('deployCommandCenter')` →
   `player._dpCC.entity`) is verbatim from the PROVEN `verify-dronepilot-cc.js`.
2. **Locating the host's own player entry** — I read it as `state.players[state.localId]`;
   the exact key for "my own entity" in networked FFA needs confirming.
3. **The client fire expression + deterministic aim** — `input.js` holds
   `INPUT_STATE.fireDown` with no public setter, so I dispatch a synthetic `mousedown` and
   aim the client camera at the CC world position. If the host resolves the shot from its
   OWN authoritative snapshot of the client rather than the client's sent aim, the client
   must be MOVED into line first — the run confirms which and adjusts only the aim setup.

### TICK-DEPENDENCY (added post-archive against worker-7's frozen-headless finding)
Assertion #2 (client's shot damages the host's CC) is **tick-dependent**: the host resolves
`_remoteInputs` and advances projectiles inside `simulateHostTick`, driven by
`requestAnimationFrame`. **`simulateHostTick` is NOT window-exposed** (verified —
`modeFFA.js:1659`; only `getFFAState` is on `window`), and `tick()` derives `dt` from real
rAF timestamps (`modeFFA.js:2555`), so this test **cannot pump the host tick by hand** — it
relies on the host page's rAF loop advancing. Per worker-7's freeze finding that may not
happen in the runner's headless config; worker-1 has counter-evidence (their FFA host tick
DID run under low load). If the loop does not advance, the CC health never drops and my
`waitFor` times out → **exit-2 (BLOCKED), never a false green** — the fail-safe direction
worker-1 documented. RUNTIME-CONFIRM: does the 070 runner advance the FFA host rAF loop? If
not, the fix is a **one-line GAME hook** (expose `simulateHostTick` / add a `forceHostTick`),
which I flag here and do NOT take undirected. Test + commit amended to name this inline.

**UPDATE (worker-3's counter-evidence retires most of this worry):** worker-3 proved the game
loop DOES advance in headless when the game arms it (tip `306f0aa`: `state.lastTs` +1000ms/1s
at 60fps; and 61 consecutive tick errors once tripped the abort — impossible in a dead loop).
This net arms the loop the same way (`startFFAHost → ffaActive=true → tick()`), so it rides the
REAL host loop by design — the valuable kind (it sees the tick's try/catch, entity-update
ordering and abort path, which a hand-pumped `am.update()` net cannot). The `forceHostTick` hook
is therefore likely **unnecessary**. The live blocker for 075 collapses to worker-8's
`ffaActive`-never-true boot bug (upstream), which gates this net at the `isHost` readiness gate.
Commit re-amended to reflect this.

**UPDATE 2 (worker-7's confirmed headless-play recipe — the RUNTIME-CONFIRM resolution):**
worker-7 solved headless play with two TEST-SIDE ingredients (zero game changes), now captured
inline in the test at the point of use: (i) headless native `requestAnimationFrame` essentially
never fires (measured 1 frame/1.5s; flags don't help) — so the run must **shim rAF onto a timer
via `page.evaluateOnNewDocument` before scripts parse** (physics 0→329); (ii) `startFFAHost()`
only seats players + opens the hero-select overlay — the round starts on a lock-in click, so the
run must call **`window.startFFARound()`** (`modeFFA.js:3357`) after both peers are in. This
supersedes UPDATE 1's reliance on worker-3's "loop advances headless" (worker-7's direct
measurement contradicts that for native rAF; moot once the shim is in). These are applied at
first run, not now (HOLD behind 070); the test names them so the run has the recipe. Commit
re-amended.

## Dependency
Requires **070's `tests/harness-server.js`** to be co-present (my test `require`s
`./harness-server.js`). 070 is being wired now (worker-8). Until it stages onto
integration, this test cannot run — by construction, not by omission.

## NOT COVERED — PLAY-TEST WATCH LIST
## LAUNCH-CONFIG VERDICT — recipe now WIRED INTO THE CODE (not just noted)
worker-3 proved the variable is the **binary, not headless-ness** (bundled Chromium's rAF loop is
dead; real Chrome ticks at 60fps); worker-7 confirmed the rAF shim is the **fallback**, not the
answer. So `tests/test-lan-client.js` is conformed to the settled recipe: (1) launch real Chrome
(`channel:'chrome'`) with a bundled-Chromium fallback that **announces which binary it got**, shim
demoted to documented fallback; (2) `window.startFFARound()` after both peers seated (arms
`roundActive`, product code `modeFFA.js:3353`); (3) a **loop-alive precondition gate** (`lastTs`
advancing) before any tick-dependent assertion, so a dead loop is exit-2 BLOCKED, never a false red
(Standard 29: poll precondition, assert post-condition). `node -c` clean; still not executed (HOLD +
loaded box). The committed test carries the full detail; this archived file is secondary (it is
managed by the hub's archiver and churns).

## RED-ATTRIBUTION LEDGER (per leader's directive — written BEFORE the run, worker-1's antidote)
When 075 first runs, attribute its reds like this so an expected instrument-red is never
mistaken for a product crisis at 1am:

- **Any exit-2 / BLOCKED → MINE (instrument), NOT product. Route like 077.** Causes, all
  test-side: (a) `harness-server.js` not co-present — branch not rebased onto the post-070
  tip; (b) rAF shim not applied so the host tick is frozen — **075 self-applies the shim**
  (worker-7's recipe, `evaluateOnNewDocument` before goto), so if this fires it is MY harness
  bug, same class as worker-1's respawn/shim item; (c) `startFFARound()` / host hero-select
  not resolved so the round never starts. **075 is written-not-executed with RUNTIME-CONFIRM
  steps, so the FIRST run is LIKELY to hit these while I dial the recipe. Expected. Not a crisis.**
- **Check 2 (client spawn distinct from host) RED → SKY FALLING (real product defect).** This
  IS the operator's #1 bug (two players on one spawn). A red here reproduces it. Escalate.
- **Check 4 (client's shot damages host CC) RED *with the tick CONFIRMED running* (shim on,
  physics counter > 0) → SKY FALLING (real).** The client→host→deployable damage path is
  broken — the exact untested path 075 exists to cover. Escalate. *(If instead it is a
  `waitFor` TIMEOUT with the tick NOT confirmed, that is exit-2 BLOCKED = instrument, above —
  the fail-safe direction: a frozen tick BLOCKS, never false-greens.)*
- **Check 1 (host sees ≥2 players) RED, through the real `joinFFAGame` against a
  confirmed-live server → real-ish (client cannot join over the socket).** Verify server
  liveness first; if the server is up and the join still fails, escalate.
- **Check 3 (host CC deployed / has health) RED → MINE (instrument) first** — I drove the
  deploy/hero-select wrong — until the `deployCommandCenter` ability is independently shown
  broken (verify-dronepilot-cc.js already proves it works locally, so this is almost certainly
  my driving, not the ability).

## NOT COVERED — PLAY-TEST WATCH LIST
This net, once run, proves the client→host→deployable path in HEADLESS with a synthetic
aim. It does NOT prove:
1. **A real human client shooting a real host's Command Center in a live LAN match.** DO:
   join a second device, fire at the host's deployed CC. WATCH FOR: the CC taking no damage,
   or damage not replicating back to the client's view (host applies it; client render of
   the CC health is a separate sync path this net never reads).
2. **Client-side hit feedback / lag.** DO: fire and watch the client's own crosshair/hit
   markers. WATCH FOR: the host registering the hit but the client seeing nothing (the
   input→damage path can be right while the damage→client-feedback path is broken).
3. **A non-Command-Center target (another player) hit by a client.** This net asserts the
   deployable path only; player-vs-player client damage is a sibling path, unproven here.
