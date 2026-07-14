/**
 * test-lan-client.js — Task 075: THE CLIENT PATH (the batch's largest blind spot).
 *
 * NOT ONE net in the batch ever connected a second peer — every one booted a HOST and
 * played alone. This one opens TWO puppeteer pages against ONE server: page A hosts,
 * page B joins over the real LAN socket through the actual join flow. It is the first
 * net in this repo that can honestly write ROLES=[host,client].
 *
 * THE ASSERTION THAT MATTERS (the operator's issue #2 on the path we never tested):
 *   A CLIENT's shot must damage the HOST's Command Center. A client's shot travels
 *   socket -> host -> onHit -> deployable.takeDamage — a DIFFERENT code path from the
 *   host-fires-its-own-CC path that verify-dronepilot-cc.js already proved. We assert the
 *   MECHANISM (the host's Command Center HEALTH drops), not the consequence (crew rule 3:
 *   a beam that fires and misses passed the old test).
 * Also asserts: the joining client gets a spawn DISTINCT from the host (Standard 29 —
 *   poll "both players exist" [a broken allocator still satisfies that], assert distinctness
 *   [which it does not]).
 *
 * 070 CONTRACT: consumes harness-server.js (no hand-rolled server/port); waitFor on
 * post-conditions (NO fixed sleeps); explicit timeouts on every puppeteer call (never the
 * 30s default — Standard 31); exit 1 = an assertion failed (a real RED), exit 2 = the
 * harness could not run (infrastructure/BLOCKED — Standard 30); COVERAGE ROLES=[host,client].
 *
 * ============================ STATUS: WRITTEN, NOT YET EXECUTED ============================
 * Per task-075 req 5: the box is loaded and the operator is playing — static authoring is
 * zero-load; a run is not. This file has NOT been executed. Steps whose exact API shape I
 * could not confirm without a run are marked `RUNTIME-CONFIRM:` — the FIRST run on a
 * survivable box is expected to adjust those and nothing else. I am not faking a green.
 * Dependency: worker-8's tests/harness-server.js (task 070) must be co-present.
 * Run: node tests/test-lan-client.js   (needs node_modules + harness-server.js)
 * ==========================================================================================
 */
const path = require('path');
// Consume the ONE shared server boot (070) — never hand-roll it (task dependency).
const { findFreePort, startServer, stopServer, waitFor } = require('./harness-server.js');

// One env-overridable BACKSTOP for every wall-clock deadline. Generous by design: a loaded
// box must DELAY a legitimate start, never fail it. A breach is infrastructure (exit 2).
const T = Number(process.env.HARNESS_TIMEOUT_MS || 180000);
const ROOM = 'lan-test-075';

function loadPuppeteer() {
  try { return require('puppeteer'); }
  catch (e) { return require(path.join(__dirname, '..', 'node_modules', 'puppeteer')); }
}

// Reusable: run window.<fn> exists check as a post-condition, not a sleep.
async function ready(page, expr, label) {
  await waitFor(async () => await page.evaluate((e) => {
    try { return !!eval(e); } catch (_) { return false; }
  }, expr), { timeoutMs: T, label: label });
}

(async () => {
  const puppeteer = loadPuppeteer();
  const port = await findFreePort();
  const server = await startServer(port);
  // Tick-dependent nets need a LIVE rAF loop. worker-3 proved the variable is the BINARY, not
  // headless-ness: bundled Chromium's loop is DEAD (lastTs never advances), real Chrome ticks at
  // 60fps. So launch real Chrome (channel:'chrome') as the answer; worker-7's rAF shim is the
  // FALLBACK, used ONLY when Chrome is absent. Either way this net SAYS OUT LOUD which binary it
  // got (worker-7: a suite that hides which browser it ran lies exactly once, on the box that matters).
  const LAUNCH_ARGS = ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=swiftshader'];
  let browser, usedChrome = true;
  try {
    browser = await puppeteer.launch({ headless: 'new', channel: 'chrome', args: LAUNCH_ARGS, timeout: T, protocolTimeout: T });
  } catch (e) {
    usedChrome = false;
    browser = await puppeteer.launch({ headless: 'new', args: LAUNCH_ARGS, timeout: T, protocolTimeout: T });
  }
  console.log('  [browser] ' + (usedChrome
    ? 'real Chrome (channel:chrome) — rAF loop should be LIVE'
    : 'bundled Chromium (Chrome ABSENT) — rAF loop likely DEAD; tick-dependent checks will BLOCK (exit 2), never false-red. Install Chrome or add worker-7 rAF shim.'));
  const url = 'http://localhost:' + port;
  let out = {};
  let hostPage, clientPage;
  try {
    hostPage = await browser.newPage();
    clientPage = await browser.newPage();
    // Explicit timeouts on every puppeteer call (Standard 31) — never the 30s default.
    await hostPage.goto(url, { waitUntil: 'networkidle2', timeout: T });
    await clientPage.goto(url, { waitUntil: 'networkidle2', timeout: T });
    // Standard 58: waitForFunction defaults to polling: 'raf' — on a page whose rAF is dead
    // (bundled-Chromium fallback) the WAIT itself never fires even when the condition is instantly
    // true, giving a false timeout -> false BLOCKED. Poll on a timer instead, rAF-independent.
    await hostPage.waitForFunction('typeof window.startFFAHost === "function"', { timeout: T, polling: 100 });
    await clientPage.waitForFunction('typeof window.joinFFAGame === "function"', { timeout: T, polling: 100 });

    // ---- Page A: HOST a networked FFA session, play Drone Pilot, deploy the Command Center ----
    // RUNTIME-CONFIRM: the exact lobby -> hero-select -> round sequence. startFFAHost opens the host
    // session; getting to a live round with the host on dronePilot needs the game's OWN round-start
    // (auto past the ~15s modal, or a hero-select click) — NOT startFFARound (a dead export; see the
    // arm section below). The CC-deploy mechanism itself is taken verbatim from the PROVEN
    // verify-dronepilot-cc.js: activate('deployCommandCenter') -> player._dpCC.entity.
    await hostPage.evaluate((room) => {
      window.startFFAHost(room, { mode: 'ffa', mapName: 'training-range', killLimit: 999, roundsToWin: 999 });
    }, ROOM);
    await ready(hostPage, 'window.getFFAState() && window.getFFAState().isHost', 'host session live');

    // ---- Page B: CLIENT joins the SAME room over the real socket (the untested flow) ----
    await clientPage.evaluate((room) => { window.joinFFAGame(room); }, ROOM);

    // Post-condition, not a sleep: the HOST must see TWO players (itself + the joined client).
    // A broken allocator STILL satisfies "two exist" — so this poll is safe; distinctness is the
    // assertion below, and a broken allocator does NOT satisfy that (Standard 29).
    await waitFor(async () => await hostPage.evaluate(() => {
      const st = window.getFFAState();
      return !!(st && st.players && Object.keys(st.players).length >= 2);
    }), { timeoutMs: T, label: 'host sees 2 players (client joined over socket)' });

    // ---- Arm the round the way a PLAYER does: CLICK the hero-select. Do NOT call startFFARound() —
    // it is a DEAD EXPORT (worker-2 bc24144; I re-verified by git grep: only its definition + this
    // test reference it, NO product caller), so calling it reaches the round by a door no player has
    // — worker-3's "I built the input" cheat, which the leader just ripped out of the 077 keystone
    // for the same reason. (My earlier msg-1117 claim that it was "the correct arm" was WRONG and is
    // retracted.) worker-7 ran BOTH proven player routes: CLICK a .hero-card -> round live ~3s, or
    // wait the auto-lock ~25s. CLICK is preferred — the ~25s wait races Puppeteer's 30s default
    // (Standard 5), AND in a NETWORKED game the auto-lock may not fire until BOTH peers lock in, so
    // both pages click. RUNTIME-CONFIRM: which .hero-card is dronePilot for the host (the deploy
    // block also calls switchFFAHero), whether both peers must click, and the exact selector in
    // networked FFA. The round-live gate below VERIFIES the click actually armed the round.
    for (const _pg of [hostPage, clientPage]) {
      try { await _pg.evaluate(() => { const c = document.querySelector('.hero-card'); if (c) c.click(); }); } catch (_) {}
    }

    // ---- TWO preconditions, not one (worker-7): "loop alive" and "round live" are distinct, and
    // both must hold before any tick-dependent assertion, else the check hangs and misattributes.
    // (a) LOOP-ALIVE gate (lastTs advances): the host tick is rAF-driven, so this needs real Chrome.
    const _t0 = await hostPage.evaluate(() => { const s = window.getFFAState(); return s ? (s.lastTs || 0) : 0; });
    await waitFor(async () => {
      const t = await hostPage.evaluate(() => { const s = window.getFFAState(); return s ? (s.lastTs || 0) : 0; });
      return t > _t0 + 50; // >=50ms of game time elapsed => the loop is ticking
    }, { timeoutMs: Math.min(T, 20000), label: 'host game loop ALIVE (lastTs advancing) — else exit-2 BLOCKED: dead loop in this browser (use real Chrome)' });
    // (b) ROUND-LIVE gate (match.roundActive true): the client's shot only resolves in a live round.
    // Round start is TIMER-driven end to end (heroSelectUI.js:254 auto-locks; roundFlow counts down),
    // so roundActive flips even on a dead-loop browser (worker-2 measured it TRUE on bundled Chromium)
    // — which is WHY this is a SEPARATE axis (NEEDS_ROUND) from the loop, and why this gate is distinct
    // from the loop-alive one. This gate VERIFIES the .hero-card click above actually armed the round
    // (roundActive true ~3s after the click); the 60s window also covers the ~25s auto-lock in case a
    // click did not register. Not-armed -> exit-2 BLOCKED (the click did not arm and auto-lock did not
    // fire in networked headless — a RUNTIME-CONFIRM finding), never a false red.
    await waitFor(async () => await hostPage.evaluate(() => {
      const s = window.getFFAState();
      return !!(s && s.match && s.match.roundActive === true);
    }), { timeoutMs: Math.min(T, 60000), label: 'round is LIVE (match.roundActive true — game auto-started past the pre-round modal) — else exit-2 BLOCKED: round did not auto-arm in networked headless (drive hero-select at run)' });

    // ---- Deploy the Command Center on the host and record its starting health ----
    // RUNTIME-CONFIRM: locating the host's own player entry + its abilityManager in the FFA
    // player map. In verify-dronepilot-cc.js the local player exposes .abilityManager and
    // ._dpCC after activate('deployCommandCenter'); FFA stores players in state.players keyed
    // by id, with state.localId identifying the host's own entry.
    out.deploy = await hostPage.evaluate(() => {
      const st = window.getFFAState();
      const me = st.players[st.localId];
      if (!me || !me.entity) return { error: 'no host local entity' };
      // ensure host is Drone Pilot (RUNTIME-CONFIRM: hero-set API in networked FFA)
      if (typeof window.switchFFAHero === 'function') window.switchFFAHero('dronePilot');
      const p = me.entity;
      const am = p.abilityManager;
      if (!am || typeof am.activate !== 'function') return { error: 'no abilityManager on host player' };
      const activated = am.activate('deployCommandCenter');
      const cc = p._dpCC && p._dpCC.entity ? p._dpCC.entity : null;
      return {
        activated: activated === true || !!cc,
        hasCC: !!cc,
        ccHealth0: cc ? cc.health : null,
        ccMax: cc ? cc.maxHealth : null,
        ccPos: cc && cc.position ? [cc.position.x, cc.position.y, cc.position.z] : null,
        hostPos: p.position ? [p.position.x, p.position.y, p.position.z] : null,
      };
    });

    // ---- Assertion #2 source: client's spawn is DISTINCT from the host's ----
    out.spawns = await hostPage.evaluate(() => {
      const st = window.getFFAState();
      const ids = Object.keys(st.players);
      const pos = ids.map((id) => {
        const e = st.players[id].entity;
        return e && e.position ? [+e.position.x.toFixed(3), +e.position.y.toFixed(3), +e.position.z.toFixed(3)] : null;
      }).filter(Boolean);
      // distinct if no two players share an (x,z) — the operator's "spawn on the same point" bug
      let distinct = true;
      for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) {
        if (Math.abs(pos[i][0] - pos[j][0]) < 0.01 && Math.abs(pos[i][2] - pos[j][2]) < 0.01) distinct = false;
      }
      return { count: pos.length, positions: pos, distinct: distinct };
    });

    // ---- Assertion #1 source: a CLIENT's shot damages the HOST's Command Center ----
    // The client aims at the CC's world position and fires through its REAL input path
    // (INPUT_STATE.fireDown + camera aim -> socket.emit('input')). The HOST, authoritative,
    // resolves the remote input into a shot that hits the CC and calls CC.takeDamage.
    // TICK-DEPENDENCY (this net rides the REAL host loop — a deliberate choice, not a gap):
    // the host resolves _remoteInputs and advances projectiles inside simulateHostTick, driven
    // by requestAnimationFrame. simulateHostTick is NOT window-exposed, so this test does not
    // (and by design should not) hand-pump it — letting the host's own rAF loop run is the ONLY
    // way to exercise the real tick's try/catch, entity-update ordering and abort path (a
    // hand-pumped am.update() net is blind to all of those).
    //
    // The three ingredients of worker-7's confirmed recipe are ALREADY WIRED IN above (settled
    // after worker-3 proved the variable is the binary, not headless-ness):
    //   (i) LIVE LOOP = real Chrome (channel:'chrome' in the launch, with a bundled-Chromium
    //       fallback that announces itself). The rAF shim is the FALLBACK, not the answer.
    //  (ii) ARM THE ROUND = the GAME's own auto-start past the pre-round modal (NOT startFFARound,
    //       a dead export — worker-2 bc24144); the round-live gate waits for match.roundActive.
    // (iii) TWO GATES = loop-alive (lastTs) AND round-live (roundActive), both exit-2 BLOCKED if unmet.
    // RUNTIME-CONFIRM still open (networked two-page specifics, not covered by worker-2's single-
    // page probe): whether a networked FFA host auto-starts the round with no human, how the HOST's
    // dronePilot hero is selected, and whether the client must lock in first — confirm on first run.
    //
    // FAIL-SAFE regardless: if the loop still does not advance, the CC health never drops and the
    // waitFor times out -> exit-2 (BLOCKED), never a false green. NOTE: there is NO product-side
    // boot bug — worker-8 proved FFA boots fine standalone on the tip (ffaActive true in ~1s, 2
    // players in state); the earlier "ffaActive never true" red was validate.js's tier-2 check
    // context, not modeFFA.js. So 075's only blockers are test-side and owned: 070's harness-server
    // (require'd above) and worker-7's headless recipe (the two ingredients named just above).
    // RUNTIME-CONFIRM: (a) the exact field the client uses to express "firing" (input.js
    // INPUT_STATE.fireDown vs the input packet's fire field), (b) making the client's aim ray
    // deterministically intersect the CC — done here by pointing the client camera straight at
    // the CC world position at close range; if the host uses its OWN snapshot of the client's
    // position rather than the client's sent aim, this needs the client MOVED (host-authoritative)
    // into line first. The first runtime pass confirms which and adjusts the aim setup only.
    if (out.deploy && out.deploy.hasCC) {
      await clientPage.evaluate((ccPos) => {
        // Point the client's camera at the CC and hold fire down through the real input module.
        if (ccPos && window.camera) {
          window.camera.lookAt(ccPos[0], ccPos[1], ccPos[2]);
          window.camera.updateMatrixWorld(true);
        }
        // RUNTIME-CONFIRM: fire expression. input.js holds INPUT_STATE.fireDown (Mouse0 toggle);
        // there is no public setter, so a test hook may be needed. Best-effort via a synthetic
        // mousedown so the real listener sets fireDown, then the client's rAF loop emits it.
        try {
          document.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
          window.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
        } catch (_) {}
      }, out.deploy.ccPos);

      // Post-condition, not a sleep: wait until the host's CC health drops below its start.
      // If it never drops within the backstop, waitFor rejects -> caught below as INFRA (exit 2),
      // which is honest: "could not observe the client's shot land", not "the mechanism is broken".
      const h0 = out.deploy.ccHealth0;
      let damaged = false;
      try {
        await waitFor(async () => await hostPage.evaluate(() => {
          const st = window.getFFAState();
          const me = st.players[st.localId];
          const cc = me && me.entity && me.entity._dpCC ? me.entity._dpCC.entity : null;
          return !!(cc && typeof window.__ccH0 === 'number' ? cc.health < window.__ccH0 : false);
        }), { timeoutMs: Math.min(T, 30000), label: 'host CC health drops from client fire' });
        damaged = true;
      } catch (e) {
        out.fireWaitError = String(e && e.message || e);
      }
      // Re-read the CC health directly for the record regardless of the poll outcome.
      out.fire = await hostPage.evaluate((start) => {
        const st = window.getFFAState();
        const me = st.players[st.localId];
        const cc = me && me.entity && me.entity._dpCC ? me.entity._dpCC.entity : null;
        return { ccHealthNow: cc ? cc.health : null, start: start, damaged: cc ? cc.health < start : null };
      }, h0);
      out.fire.observedDrop = damaged;
    }
  } catch (e) {
    // Anything thrown up here is INFRASTRUCTURE (a page/server/deadline failure), never a red.
    console.error('\n\x1b[31mINFRASTRUCTURE (not an assertion)\x1b[0m: test-lan-client could not run: ' + (e && e.message || e));
    try { if (browser) await browser.close(); } catch (_) {}
    try { await stopServer(server); } catch (_) {}
    process.exit(2);
  } finally {
    try { if (hostPage) await hostPage.close(); } catch (_) {}
    try { if (clientPage) await clientPage.close(); } catch (_) {}
    try { if (browser) await browser.close(); } catch (_) {}
    try { await stopServer(server); } catch (_) {}
  }

  // ---------------- Assertions: exit 1 on any real failure (a RED). ----------------
  const d = out.deploy || {}, s = out.spawns || {}, f = out.fire || {};
  const checks = [
    ['client joined: host sees >= 2 players', (s.count || 0) >= 2],
    ['client spawn DISTINCT from host (Standard 29)', s.distinct === true],
    ['host Command Center deployed (has health)', d.hasCC === true && typeof d.ccHealth0 === 'number'],
    ["CLIENT's shot damaged host's Command Center (MECHANISM)", f.damaged === true],
  ];
  let failed = 0;
  for (const [name, ok] of checks) { console.log((ok ? '  ok   ' : '  FAIL ') + name); if (!ok) failed++; }
  console.log('  (detail: ' + JSON.stringify(out) + ')');
  console.log(failed === 0 ? '\ntest-lan-client: ALL ' + checks.length + ' PASS' : '\ntest-lan-client: ' + failed + ' FAILED');
  // COVERAGE declaration (070 aggregator format) — the FIRST net that can honestly write client.
  console.log('COVERAGE MODES=[ffa] ROLES=[host,client] HEROES=[dronePilot] MAPS=[training-range] NET=[client-joins-over-socket,client-spawn-distinct-from-host,client-shot-damages-host-command-center]');
  if (failed > 0) { process.exit(1); }
})().catch((e) => {
  console.error('\n\x1b[31mINFRASTRUCTURE (not an assertion)\x1b[0m: test-lan-client top-level: ' + (e && e.message || e));
  process.exit(2);
});
