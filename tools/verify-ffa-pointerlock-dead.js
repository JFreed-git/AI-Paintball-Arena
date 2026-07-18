// ARE modeFFA'S SESSION-START POINTER-LOCK CALLS DEAD? AND DOES DELETING THEM CHANGE ANYTHING?
//
// Task 085. worker-4, auditing their own 081, found the rot:
//
//   "My 081 pass criterion was '0 uncaught pointer-lock page errors.' At TWO of the nine sites,
//    081 achieves that BY THE CALL NEVER HAPPENING."
//
// A guard that is never reached is not a guard that works. It is an UNASKED QUESTION printing green.
//
// ── THE MECHANISM, AND WHY THE TASK FILE'S COUNT IS WRONG ──
//
// modeFFA calls window.requestGameplayPointerLock() at THREE session-start sites. That function
// (input.js:238) opens with:
//
//      if (!isGameplayInputLive()) return;        // <- no match running -> DO NOTHING
//
// and isGameplayInputLive() (input.js:90) requires `window.ffaActive || trainingRangeActive ||
// _splitScreenActive`. But at every one of the three call sites, `window.ffaActive = true` is set
// EIGHT-TO-NINE LINES *BELOW* THE CALL:
//
//      modeFFA.js:3252  requestGameplayPointerLock()   ...  :3260  window.ffaActive = true   (host)
//      modeFFA.js:3425  requestGameplayPointerLock()   ...  :3432  window.ffaActive = true   (client)
//      modeFFA.js:3676  requestGameplayPointerLock()   ...  :3686  window.ffaActive = true   (local)
//
// So the call runs while the flag it depends on is still FALSE, returns immediately, and requests
// nothing. THE TASK FILE SAYS TWO. THE PRODUCT SAYS THREE. The task file is prose, and prose is an
// oracle (Std 23) — this net asks the product.
//
// ── WHY THIS NET SPIES ON Element.prototype.requestPointerLock, AND NOT ON THE GAME'S WRAPPERS ──
//
// Two reasons, and both are load-bearing:
//
//  1. YOU CANNOT SPY ON THE GAME'S OWN HELPER. input.js:242 calls the LOCAL binding
//     `safeRequestPointerLock(canvas)` — not `window.safeRequestPointerLock`. Wrapping the window
//     export therefore intercepts NOTHING from inside input.js. A spy on the export would have
//     counted ZERO DOM requests on a perfectly healthy game and I would have "proved" the whole
//     lock system dead. The DOM API is the one seam nothing can route around.
//
//  2. STANDARD 108: page.evaluate() GRANTS USER ACTIVATION, so every net we own observes an
//     already-activated page. That is fatal to any check asking "was the lock GRANTED?" — the
//     answer is forged by the act of looking. IT IS NOT FATAL HERE: activation decides whether the
//     browser HONOURS a request; it has no bearing on whether the game MAKES one. So this net
//     asserts on the REQUEST (a call the game either makes or does not), never on
//     document.pointerLockElement (a grant the harness itself would manufacture).
//
//     "Could this come back FALSE?" — yes: if the three calls were live, the DOM spy would see
//     their requests and ARM A would go red. That is the whole point.
//
// ── THE TWO ARMS ──
//
//   ARM A (the finding):  during session start, the game ENTERS requestGameplayPointerLock from
//                         modeFFA.js and NO DOM REQUEST RESULTS. -> the call is a NO-OP.
//                         It records `ffaActive` at the moment of entry, because that FALSE flag is
//                         the CAUSE. A cause you did not observe is a story.
//
//   ARM B (POSITIVE CONTROL, Std 72): a real lock request DOES reach the DOM later, by the player's
//                         own route (the hero-card click -> heroSelectUI re-acquires). WITHOUT THIS,
//                         "zero DOM requests" is indistinguishable from A BLIND SPY, and this net
//                         would print a beautiful green while measuring nothing. If ARM B ever fails,
//                         ARM A's result is WORTHLESS and this net says so and exits 2 — it does not
//                         quietly bank the green.
//
// ── HOW TO USE IT AS A DIFFERENTIAL (this is what proves the DELETION is safe) ──
//
// Run it on the code WITH the calls, then on the code WITHOUT them. `DOM lock requests` must be
// IDENTICAL. Deleting code that provably never had an effect cannot change behaviour — but that is
// an argument, and an argument is not a measurement. This prints the number.
//
// Usage:  node tools/verify-ffa-pointerlock-dead.js
// Exit:   0 = green | 1 = a real RED | 2 = COULD NOT VERIFY (no verdict reached — never a green)

const puppeteer = require('./require-puppeteer');
const {
  findFreePort, startServer, stopServer,
  launchGameBrowser, newGamePage, waitInPage, assertGameLoopAlive
} = require('../tests/harness-server');

const T = Number(process.env.HARNESS_TIMEOUT_MS || 180000);

function fail(msg) { console.error('  🔴 FAIL: ' + msg); process.exitCode = 1; }
function pass(msg) { console.log('  ✅ ' + msg); }

// A DOM-level spy, installed BEFORE any game script parses. Element.prototype.requestPointerLock is
// the only chokepoint every route must pass through: the game's internal helper, heroSelectUI, the
// canvas click listener, devConsole — all of them end here or they do not lock at all.
function installLockSpy() {
  window.__lockSpy = { domRequests: [], gameplayEntries: [] };
  const orig = Element.prototype.requestPointerLock;
  Element.prototype.requestPointerLock = function () {
    window.__lockSpy.domRequests.push({
      stack: (new Error().stack || ''),
      ffaActive: !!window.ffaActive
    });
    return orig.apply(this, arguments);
  };
}

(async () => {
  let server, browser;
  try {
    const port = await findFreePort();
    server = await startServer(port);

    const launched = await launchGameBrowser(puppeteer, { timeoutMs: T });
    browser = launched.browser;

    const page = (await newGamePage(browser, port, { shim: launched.needsShim })).page;
    // NOTE: the spy must land before game.js binds anything. newGamePage already waited for the
    // scripts, so install it on a RELOAD — evaluateOnNewDocument only affects future documents.
    await page.evaluateOnNewDocument(installLockSpy);
    await page.reload({ waitUntil: 'networkidle2', timeout: T });
    await waitInPage(page, 'typeof window.startFFAHost === "function"', { timeoutMs: T, label: 'game scripts loaded' });

    // NO SILENT GUARDS: if the spy did not land, every count below is a vacuous zero.
    const spyLanded = await page.evaluate(() => !!window.__lockSpy);
    if (!spyLanded) { const e = new Error('BLOCKED: the DOM lock spy did not land — every count would be a vacuous zero'); e.exitCode = 2; throw e; }

    await assertGameLoopAlive(page, { timeoutMs: T });

    // Wrap the GAME's export too, so we can attribute an entry to modeFFA and read the flag that
    // gates it. modeFFA calls `window.requestGameplayPointerLock()`, so the window wrapper IS the
    // one it reaches. (input.js's own canvas listener uses the local binding and bypasses this —
    // which is exactly why ARM B measures the DOM, not this.)
    await page.evaluate(() => {
      const inner = window.requestGameplayPointerLock;
      window.requestGameplayPointerLock = function () {
        const before = window.__lockSpy.domRequests.length;
        const stack = (new Error().stack || '');
        const flags = {
          ffaActive: !!window.ffaActive,
          trainingRangeActive: !!window.trainingRangeActive,
          heroSelectOpen: !!window._heroSelectOpen
        };
        const r = inner.apply(this, arguments);
        window.__lockSpy.gameplayEntries.push({
          stack, flags,
          producedDomRequest: window.__lockSpy.domRequests.length > before
        });
        return r;
      };
    });

    // ── Drive the HOST path (modeFFA.js:3252) by the product's own door ──
    // startFFAHost(roomId, settings): roomId MUST be a string (modeFFA.js:2729 alerts + returns on a
    // non-string) — passing the settings object as roomId silently no-ops the whole session. One bot so
    // the round can go live for ARM B.
    await page.evaluate(() => window.startFFAHost('PLDEAD', { mapName: '__default__', aiConfigs: [{ hero: 'marksman', difficulty: 'Easy', team: 0 }] }));
    await waitInPage(page, 'window.ffaActive === true', { timeoutMs: T, label: 'FFA host session started (ffaActive)' });

    const atSessionStart = await page.evaluate(() => ({
      entries: window.__lockSpy.gameplayEntries,
      domRequests: window.__lockSpy.domRequests.length
    }));

    const fromModeFFA = atSessionStart.entries.filter(e => /modeFFA\.js/.test(e.stack));

    console.log('\n  ── ARM A — the session-start calls ──');
    console.log('  entries into requestGameplayPointerLock attributed to modeFFA.js : ' + fromModeFFA.length);
    console.log('  DOM pointer-lock requests during session start                   : ' + atSessionStart.domRequests);

    // The PRESENCE of the call sites is this arm's precondition. If the calls have been DELETED
    // (the fix), there is nothing to prove dead — say so, do not silently "pass".
    if (fromModeFFA.length === 0) {
      console.log('  ⏭  NOT ASKED — no modeFFA-attributed call reached the acquirer.');
      console.log('     Either the calls are DELETED (the 085 fix — expected on the fixed tree),');
      console.log('     or they never ran. This arm makes no claim. See ARM B and the DOM total.');
    } else {
      const live = fromModeFFA.filter(e => e.producedDomRequest);
      if (live.length > 0) {
        fail('a modeFFA session-start call REACHED THE DOM (' + live.length + ' of ' + fromModeFFA.length + ').');
        console.error('     THE CALLS ARE NOT DEAD. DO NOT DELETE THEM — deleting them would change behaviour.');
        console.error('     ffaActive at that entry: ' + JSON.stringify(live[0].flags));
      } else {
        pass('all ' + fromModeFFA.length + ' modeFFA session-start call(s) produced ZERO DOM requests — they are NO-OPS.');
        // Observe the CAUSE, do not narrate it.
        const causes = fromModeFFA.map(e => e.flags.ffaActive);
        if (causes.some(Boolean)) {
          fail('a modeFFA call ran with ffaActive ALREADY TRUE — the "dead because the flag is false" ' +
               'explanation does not hold for it, and a rematch could make it live. Investigate before deleting.');
        } else {
          pass('CAUSE OBSERVED: every one ran with ffaActive === false — the flag they depend on is set BELOW them.');
        }
      }
    }

    // ── ARM B — POSITIVE CONTROL. Can this spy see a REAL lock request at all? ──
    // The player's own route: click a hero card. In the HOST pre-round overlay the host is the only
    // human, so ONE card click -> handlePreRoundCardClick -> onSelected -> checkAllHeroesConfirmed ->
    // lockInPreRoundHeroSelect -> onLockIn -> closePreRoundHeroSelect (heroSelectUI.js:379). THAT is
    // where the lock is re-acquired: requestGameplayPointerLock() now passes isGameplayInputLive()
    // because ffaActive===true AND the overlay just closed (_heroSelectOpen===false, input.js:96) ->
    // a REAL DOM request reaches the spy. (The session-start calls in ARM A fail the SAME guard on the
    // OTHER clause — ffaActive still false — which is the whole finding.)
    //
    // We DISPATCH the click via .click() rather than puppeteer's page.click(): bundled Chromium never
    // composites, and its hit-test reports the card "not clickable" — an Element-geometry artefact of
    // the missing compositor, not a game fault. The card handler is a plain addEventListener('click')
    // (heroSelectUI.js:133), so a dispatched click fires the IDENTICAL chain. ARM B asserts a REQUEST,
    // never a GRANT, so the absence of a trusted click's user-activation is irrelevant here (Std 108).
    await waitInPage(page, "!!document.querySelector('.hero-card')",
      { timeoutMs: T, label: 'hero-select overlay rendered its cards' });
    await page.evaluate(() => document.querySelector('.hero-card').click());
    await waitInPage(page, 'window.__lockSpy.domRequests.length > ' + atSessionStart.domRequests,
      { timeoutMs: T, label: 'a real DOM pointer-lock request appeared via the hero-select close (positive control)' });
    const afterRound = await page.evaluate(() => window.__lockSpy.domRequests.length);

    console.log('\n  ── ARM B — positive control (the player\'s own route) ──');
    console.log('  DOM pointer-lock requests after the hero-card click : ' + afterRound);

    if (afterRound <= atSessionStart.domRequests) {
      const e = new Error(
        'BLOCKED: the positive control FAILED. After a real hero-card click the game still made ' +
        'NO DOM pointer-lock request. Either the spy is blind or the lock path is broken — and if ' +
        'the spy is blind then ARM A\'s "zero requests" measured NOTHING. Refusing to bank that green.');
      e.exitCode = 2;
      throw e;
    }
    pass('the spy SEES a real lock request (' + (afterRound - atSessionStart.domRequests) + ' via the hero-select route).');
    pass('=> ARM A\'s zero is a MEASUREMENT, not a blind instrument.');

    console.log('\n  ── THE DIFFERENTIAL NUMBER (compare across the deletion) ──');
    console.log('  TOTAL DOM pointer-lock requests for a full host session + round : ' + afterRound);
    console.log('  This number must be IDENTICAL with the calls present and deleted.');

    // Derived coverage — emitted by the run, never typed (Std 49/51).
    console.log('\nCOVERAGE MODES=[ffa] ROLES=[host] HEROES=[] MAPS=[__default__] ' +
                'NET=[modeFFA-session-start-pointerlock-dead,positive-control-real-lock]');

    if (!process.exitCode) console.log('\n  ALL CHECKS PASSED');
  } catch (err) {
    const code = err && err.exitCode === 2 ? 2 : 1;
    console.error('\n  ' + (code === 2 ? '⛔ COULD NOT VERIFY' : '🔴 RED') + ': ' + ((err && err.message) || err));
    process.exitCode = code;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) stopServer(server);
  }
})();
