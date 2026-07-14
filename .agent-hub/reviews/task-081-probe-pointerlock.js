#!/usr/bin/env node
/**
 * REVIEW PROBE — task 081. Does the game still ASK for the pointer lock, by the routes a player takes?
 *
 * 081 replaced raw `el.requestPointerLock()` calls with `window.requestGameplayPointerLock()`, which
 * GATES on isGameplayInputLive(). This probe asks, at runtime, whether the lock is still requested
 * once the player is actually in a match.
 *
 * IT SPIES ON THE MECHANISM, NOT THE CONSEQUENCE. "Is the pointer locked?" is unusable here —
 * headless Chrome refuses the lock, and that refusal IS the bug 081 fixes. So we count calls to
 * Element.prototype.requestPointerLock and ATTRIBUTE them by stack: did the game ASK?
 *
 * A count of 0 is only meaningful from a rig that can see a 1, so each route carries a POSITIVE
 * CONTROL. Route A's control is the round itself (hero-select close re-acquires the lock); the
 * FINAL control calls the acquirer by hand with the gate provably open. If that never increments,
 * the spy is blind and the probe concludes NOTHING (exit 2) instead of reporting a false zero.
 *
 * POLL PRECONDITIONS are satisfiable by the broken code (Standard 29): we wait on ffaActive /
 * trainingRangeActive, which are assigned on the same paths regardless of whether the lock was
 * ever requested. A broken lock path cannot turn a red into a timeout.
 *
 * Exit: 0 = every player route asked for a lock · 1 = a route did not (RED) · 2 = could not run.
 */
'use strict';

var REPO = process.env.PROBE_REPO;
if (!REPO) { console.error('BLOCKED: set PROBE_REPO to the tree under test'); process.exit(2); }

var H = require(REPO + '/tests/harness-server.js');
var puppeteer = require(REPO + '/node_modules/puppeteer');
var LABEL = process.env.PROBE_LABEL || REPO;

function blocked(msg) { console.error('\n🟡 BLOCKED (exit 2) — ' + msg); process.exit(2); }

var SPY = function () {
  window.__plCalls = [];
  var orig = Element.prototype.requestPointerLock;
  Element.prototype.requestPointerLock = function () {
    window.__plCalls.push(new Error('pl').stack || '(no stack)');
    return orig.apply(this, arguments);
  };
  window.__plSpyInstalled = true;
};

function attribute(stacks) {
  return stacks.map(function (s) {
    var line = String(s).split('\n').filter(function (l) {
      return /modeFFA|heroSelectUI|input\.js|menuNavigation/.test(l);
    })[0];
    return line ? line.trim().replace(/^at\s+/, '').replace(/https?:\/\/localhost:\d+\//, '') : '(no game frame)';
  });
}

async function readCalls(page) {
  return await page.evaluate(function () {
    return { n: window.__plCalls.length, stacks: window.__plCalls.slice() };
  });
}
async function resetCalls(page) { await page.evaluate(function () { window.__plCalls = []; }); }

(async function main() {
  var server = null, browser = null;
  var results = {};

  try {
    server = await H.startServer();
    var port = server.__port;
    console.log('  [probe] serving ' + REPO + ' on ephemeral port ' + port);

    var launched = await H.launchGameBrowser(puppeteer, {});
    browser = launched.browser;

    // ══ ROUTE A — FFA MATCH (host). The lobby's route: menuNavigation.js:1467 -> startFFAHost. ══
    var gpA = await browser.newPage();
    await gpA.evaluateOnNewDocument(SPY);
    await gpA.close();

    var gp = await H.newGamePage(browser, port, { shim: launched.needsShim });
    var page = gp.page, errors = gp.errors;
    await page.evaluateOnNewDocument(SPY);
    await page.reload({ waitUntil: 'networkidle2', timeout: H.PAGE_READY_MS });
    await H.waitInPage(page, 'typeof window.startFFAHost === "function"', { label: 'game scripts loaded' });
    if (!(await page.evaluate(function () { return window.__plSpyInstalled === true; }))) {
      blocked('the pointer-lock spy did not land — every count below would be a vacuous zero');
    }

    var okA = await page.evaluate(function () {
      if (typeof window.startFFAHost !== 'function') return { ok: false, reason: 'startFFAHost not exposed' };
      window.startFFAHost('PROBE081', { mapName: 'Arena', aiConfigs: [{ hero: 'marksman', difficulty: 'Easy', team: 0 }] });
      return { ok: true };
    });
    if (!okA.ok) blocked('could not start the FFA host: ' + okA.reason);

    await H.waitInPage(page, 'window.ffaActive === true',
                       { timeoutMs: 45000, label: 'FFA session came up (ffaActive true)' });
    var ffaStart = await readCalls(page);
    var gateAtStart = await page.evaluate(function () {
      return { live: !!(window.isGameplayInputLive && window.isGameplayInputLive()),
               heroSelectOpen: !!window._heroSelectOpen, ffaActive: !!window.ffaActive };
    });

    // The round, by the player's own route: click a hero card. hero-select CLOSE is where
    // heroSelectUI.js:209/:379 re-acquires the lock — so this doubles as route A's control.
    await resetCalls(page);
    await H.armFFARound(page);
    var ffaRound = await readCalls(page);
    var gateInRound = await page.evaluate(function () {
      return { live: !!(window.isGameplayInputLive && window.isGameplayInputLive()) };
    });

    results.ffaStart = ffaStart;
    results.ffaRound = ffaRound;
    results.gateAtStart = gateAtStart;
    results.gateInRound = gateInRound;

    // FINAL CONTROL — SPY LIVENESS, and nothing else. It must be undefeatable by product logic.
    //
    // My first two attempts at this control called requestGameplayPointerLock(), and BOTH read
    // "SPY BLIND" on a rig that was working perfectly: the acquirer early-returns under an overlay
    // (isGameplayInputLive false), and again on `document.pointerLockElement === canvas` (already
    // locked). A control routed through the code under test inherits every guard in it. So the
    // control is now a RAW call — the one thing that must always reach Element.prototype.
    await resetCalls(page);
    var control = await page.evaluate(function () {
      var live = !!(window.isGameplayInputLive && window.isGameplayInputLive());
      try { document.body.requestPointerLock(); } catch (e) { /* refusal is fine — the CALL is the point */ }
      return { n: window.__plCalls.length, live: live };
    });
    results.control = control;
    await page.close();

    // ══ ROUTE B — TRAINING RANGE. The operator's first screen. modeTraining -> startLocalFFA. ══
    var gpB = await H.newGamePage(browser, port, { shim: launched.needsShim });
    var pageB = gpB.page;
    await pageB.evaluateOnNewDocument(SPY);
    await pageB.reload({ waitUntil: 'networkidle2', timeout: H.PAGE_READY_MS });
    await H.waitInPage(pageB, 'typeof window.startTrainingRange === "function"', { label: 'training range exposed' });

    await pageB.evaluate(function () { window.startTrainingRange({}); });
    await H.waitInPage(pageB, 'window.trainingRangeActive === true && window.ffaActive === true',
                       { timeoutMs: 45000, label: 'training range came up' });
    // The session stands up asynchronously (fetchMapData -> .then). Give the lock site its chance
    // to run: poll for a call, but a timeout here is NOT fatal — it IS the measurement.
    try {
      await H.waitInPage(pageB, 'window.__plCalls.length > 0',
                         { timeoutMs: 5000, label: 'training range asked for a pointer lock' });
    } catch (e) { /* no call — that is the finding, not an error */ }
    var trainCalls = await readCalls(pageB);
    var trainGate = await pageB.evaluate(function () {
      return { live: !!(window.isGameplayInputLive && window.isGameplayInputLive()),
               trainingRangeActive: !!window.trainingRangeActive, ffaActive: !!window.ffaActive };
    });
    results.train = trainCalls;
    results.trainGate = trainGate;
    await pageB.close();

    await browser.close(); browser = null;
    H.stopServer(server); server = null;

    // ── REPORT ──
    console.log('\n════════ ' + LABEL + ' ════════');
    console.log('  ROUTE A — FFA host (the lobby route)');
    console.log('    gate at match start .......... isGameplayInputLive=' + results.gateAtStart.live +
                '  (ffaActive=' + results.gateAtStart.ffaActive + ', heroSelectOpen=' + results.gateAtStart.heroSelectOpen + ')');
    console.log('    lock requests AT MATCH START . ' + results.ffaStart.n);
    attribute(results.ffaStart.stacks).forEach(function (a) { console.log('        • ' + a); });
    console.log('    lock requests DURING ROUND ... ' + results.ffaRound.n + '   (hero card clicked — the player\'s route)');
    attribute(results.ffaRound.stacks).forEach(function (a) { console.log('        • ' + a); });
    console.log('    gate once the round is live .. isGameplayInputLive=' + results.gateInRound.live);
    console.log('  ROUTE B — Training Range (the operator\'s first screen)');
    console.log('    gate after it comes up ....... isGameplayInputLive=' + results.trainGate.live +
                '  (trainingRangeActive=' + results.trainGate.trainingRangeActive + ')');
    console.log('    lock requests ................ ' + results.train.n);
    attribute(results.train.stacks).forEach(function (a) { console.log('        • ' + a); });
    console.log('  CONTROL — acquirer called by hand, gate open (' + results.control.live + ')');
    console.log('    counter moved ................ 0 -> ' + results.control.n +
                (results.control.n > 0 ? '   ✅ the spy CAN see a call' : '   🔴 SPY BLIND'));
    var uncaught = errors.filter(function (e) { return e.type === 'pageerror'; });
    console.log('  uncaught page errors (route A) . ' + uncaught.length);
    uncaught.forEach(function (e) { console.log('        • ' + e.message.split('\n')[0]); });

    if (results.control.n === 0) {
      blocked('the positive control did not increment — this rig cannot see a lock request, so its ' +
              'zeros are not evidence. Nothing is concluded about the code.');
    }

    var ffaEverLocked = results.ffaStart.n + results.ffaRound.n;
    var fail = [];
    if (ffaEverLocked === 0) fail.push('FFA: the player reached a LIVE ROUND and the game never asked for the pointer lock');
    if (results.train.n === 0) fail.push('TRAINING RANGE: came up and the game never asked for the pointer lock');

    if (fail.length) {
      console.log('\n🔴 RED (exit 1)');
      fail.forEach(function (f) { console.log('   • ' + f); });
      process.exit(1);
    }
    console.log('\n✅ PASS (exit 0) — every player route asked for the lock.');
    process.exit(0);

  } catch (e) {
    try { if (browser) await browser.close(); } catch (_) {}
    try { if (server) H.stopServer(server); } catch (_) {}
    if (e && e.exitCode === 2) blocked(e.message);
    blocked((e && e.message) || String(e));
  }
})();
