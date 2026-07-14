/**
 * test-ffa-lifecycle.js — regression tests for the FFA session lifecycle (task 049).
 *
 * Covers the two bugs from the task-038 review that `npm test` cannot see, because
 * validate.js has zero FFA coverage:
 *
 *   1. HAUNTED REMATCH — stopFFAInternal never detached the socket handlers it
 *      attached, and window._lobbySocket is a persistent singleton. A second match
 *      on the same socket re-registered all ~15 listeners on top of the first set,
 *      so every 'shot' spawned two projectiles and every 'ffaKill' counted twice.
 *      ASSERTS: listener counts do not grow across matches 2 and 3.
 *
 *   2. SILENT GAME-LOOP DEATH — tick() re-armed its requestAnimationFrame on its
 *      LAST line with no try/catch, so one throw anywhere in the tick permanently
 *      killed the loop while game.js kept rendering (frozen-but-rendering world).
 *      ASSERTS: the loop survives an injected throw, and a permanently-throwing
 *      tick aborts the match cleanly instead of spinning forever.
 *
 * Every check here FAILS on the pre-fix code — that is the point of it.
 *
 * Usage: /opt/homebrew/bin/node server.js   (in another shell)
 *        /opt/homebrew/bin/node test-ffa-lifecycle.js
 */

const puppeteer = require('puppeteer');

const URL = 'http://localhost:3000';
const RESULTS = [];

function log(msg) { console.log(`[${new Date().toISOString().slice(11, 23)}] ${msg}`); }
function pass(t, d) { RESULTS.push({ t, ok: true }); log(`  PASS: ${t}${d ? ' — ' + d : ''}`); }
function fail(t, d) { RESULTS.push({ t, ok: false }); log(`  FAIL: ${t}${d ? ' — ' + d : ''}`); }
function check(cond, t, d) { cond ? pass(t, d) : fail(t, d); }

// The socket events modeFFA registers. If teardown is broken these accumulate.
const TRACKED = ['snapshot', 'shot', 'ffaKill', 'melee', 'startRound', 'roundResult', 'matchOver', 'input'];

async function reload(page) {
  await page.goto(URL, { waitUntil: 'networkidle2' });
  // polling: explicit — puppeteer's default 'raf' polling never re-evaluates on a dead game loop.
  await page.waitForFunction(() => typeof window.startFFAHost === 'function' && typeof window.io === 'function',
    { polling: 100 });
}

async function main() {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await reload(page);
  log('Page loaded, FFA API ready.');

  // ---------------------------------------------------------------- rematch
  // Drive three matches over ONE socket, exactly as the lobby does (the lobby
  // socket is a singleton reused across matches via the `existingSocket` arg).
  const counts = await page.evaluate(async (TRACKED) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const sock = window.io();
    await new Promise((r) => (sock.connected ? r() : sock.on('connect', r)));

    const tally = () => {
      const t = {};
      for (const ev of TRACKED) t[ev] = sock.listeners(ev).length;
      return t;
    };

    const perMatch = [];
    for (let i = 0; i < 3; i++) {
      window.startFFAHost('LIFECYCLE' + i, { mapName: '__default__', killLimit: 5, aiCount: 1 }, sock);
      await sleep(1200);
      perMatch.push(tally());
      window.stopFFAInternal();
      await sleep(400);
    }
    const afterTeardown = tally();
    sock.disconnect();
    return { perMatch, afterTeardown };
  }, TRACKED);

  log('Listener counts per match: ' + JSON.stringify(counts.perMatch));

  // A correctly-torn-down session registers exactly one listener per event, every match.
  for (const ev of TRACKED) {
    const seq = counts.perMatch.map((m) => m[ev]);
    const grew = seq.some((n) => n > seq[0]);
    check(!grew && seq[0] <= 1,
      `Rematch: '${ev}' listener count stable`,
      `match1=${seq[0]} match2=${seq[1]} match3=${seq[2]}` + (grew ? '  <-- DUPLICATED' : ''));
  }

  // And teardown must leave the shared socket clean for whoever uses it next.
  const leaked = Object.entries(counts.afterTeardown).filter(([, n]) => n > 0);
  check(leaked.length === 0,
    'Teardown: no listeners left on the shared socket',
    leaked.length ? 'LEAKED: ' + JSON.stringify(counts.afterTeardown) : 'all detached');

  // ---------------------------------------------------- error boundary (transient)
  // Fresh page per section. The sections MUST be independent: on the pre-fix build the
  // rematch section leaves the page wedged, and a contaminated page made the abort check
  // below report a false PASS (it "aborted" only because the session never ran at all).
  await reload(page);

  const survived = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    window.startTrainingRange({});           // local session, no socket needed
    await sleep(800);

    // Inject ONE throw into the tick, via a function the tick calls every frame.
    const orig = window.updateProjectiles;
    let thrown = false;
    window.updateProjectiles = function () {
      if (!thrown) { thrown = true; throw new Error('INJECTED tick failure'); }
      return orig.apply(this, arguments);
    };

    const before = window.getFFAState() && window.getFFAState().lastTs;
    await sleep(700);
    const after = window.getFFAState() && window.getFFAState().lastTs;
    window.updateProjectiles = orig;
    const active = !!window.ffaActive;
    window.stopFFAInternal();
    return { thrown, before, after, active };
  });

  check(survived.thrown, 'Error boundary: throw was actually injected into the tick');
  // NOT `after > before`. A DEAD loop still gets one final frame in, which advances
  // lastTs by ~17ms and would pass that assertion on the broken code — a false green.
  // A live 60fps loop advances lastTs by ~the full wall-clock window; demand most of it.
  const advanced = survived.after - survived.before;
  check(advanced > 400 && survived.active,
    'Error boundary: loop SURVIVES a thrown frame',
    `lastTs advanced ${Math.round(advanced)}ms over a 700ms window ` +
    `(a live loop tracks wall-clock; a dead one stops at ~17ms)`);

  // ---------------------------------------------------- error boundary (persistent)
  // A tick that throws EVERY frame must abort the match, not spin at 60fps forever.
  await reload(page);

  const aborted = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    window.alert = function () {};            // don't block headless
    window.startTrainingRange({});
    await sleep(800);
    // Confirm the session is genuinely LIVE before we break it — otherwise "aborted"
    // is meaningless (a session that never started is trivially not active).
    const ranBefore = !!window.ffaActive && !!(window.getFFAState() && window.getFFAState().lastTs);
    const orig = window.updateProjectiles;
    window.updateProjectiles = function () { throw new Error('INJECTED permanent tick failure'); };
    await sleep(2500);                         // > 60 frames of failure
    const stillActive = !!window.ffaActive;
    window.updateProjectiles = orig;
    try { window.stopFFAInternal(); } catch (e) {}
    return { ranBefore, stillActive };
  });

  check(aborted.ranBefore, 'Error boundary: session was live before the permanent throw (guards a false pass)');
  check(aborted.ranBefore && !aborted.stillActive,
    'Error boundary: a permanently-throwing tick aborts the match cleanly',
    aborted.stillActive ? 'still active — it is spinning forever' : 'match torn down, player returned to menu');

  await browser.close();

  const failed = RESULTS.filter((r) => !r.ok);
  log('');
  log(`Total: ${RESULTS.length} | ${RESULTS.length - failed.length} passed | ${failed.length} failed`);
  if (failed.length) { failed.forEach((f) => log(`  - ${f.t}`)); process.exit(1); }
  log('ALL FFA LIFECYCLE CHECKS PASSED');
}

main().catch((e) => { console.error(e); process.exit(1); });
