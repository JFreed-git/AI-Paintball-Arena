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
// The ONE shared harness: ephemeral boot, the rAF shim, and the corpse gate. This net used to launch a
// bare headless Chromium and drive the game on a loop that NEVER TICKED (measured: 0 rAF callbacks,
// lastTs +0ms/1000ms, while window.ffaActive read `true` — Standard 62, a flag a corpse can set).
const {
  findFreePort, startServer, launchGameBrowser, newGamePage, assertGameLoopAlive,
} = require('./tests/harness-server');

const RESULTS = [];
let SERVER_URL = null;
let serverChild = null;

// Kill any server we booted on EVERY exit path, or it lingers and becomes the next run's
// contaminating server — the shared-port bug, self-inflicted.
process.on('exit', () => { if (serverChild) { try { serverChild.kill('SIGKILL'); } catch (e) {} } });

function log(msg) { console.log(`[${new Date().toISOString().slice(11, 23)}] ${msg}`); }
function pass(t, d) { RESULTS.push({ t, ok: true }); log(`  PASS: ${t}${d ? ' — ' + d : ''}`); }
function fail(t, d) { RESULTS.push({ t, ok: false }); log(`  FAIL: ${t}${d ? ' — ' + d : ''}`); }
function check(cond, t, d) { cond ? pass(t, d) : fail(t, d); }

// The socket events modeFFA registers. If teardown is broken these accumulate.
const TRACKED = ['snapshot', 'shot', 'ffaKill', 'melee', 'startRound', 'roundResult', 'matchOver', 'input'];

let BROWSER = null;
let NEEDS_SHIM = false;

async function reload(page) {
  await page.goto(SERVER_URL, { waitUntil: 'networkidle2', timeout: 60000 });
  // polling: explicit — puppeteer's default 'raf' polling never re-evaluates on a dead game loop.
  await page.waitForFunction(() => typeof window.startFFAHost === 'function' && typeof window.io === 'function',
    { polling: 100, timeout: 60000 });
}

// A fresh, TICKING page. Each section runs on its own page (on the pre-fix build the rematch section
// wedges the page, and a contaminated page made a later check report a FALSE PASS — it "aborted" only
// because the session had never started).
async function freshPage() {
  const { page } = await newGamePage(BROWSER, PORT_NUM, { shim: NEEDS_SHIM });
  page.on('pageerror', () => {});
  await reload(page);
  // THE CORPSE GATE: every verdict below depends on the host tick. Refuse to grade a game we cannot
  // watch run — BLOCKED (exit 2), never a red against code that was never allowed to execute.
  await assertGameLoopAlive(page, { needsGameLoop: true });
  return page;
}

let PORT_NUM = null;

async function main() {
  if (process.env.TEST_URL) {
    SERVER_URL = process.env.TEST_URL;
    PORT_NUM = Number(process.env.PORT) || Number((SERVER_URL.match(/:(\d+)/) || [])[1]);
    log('Using provided server: ' + SERVER_URL);
  } else {
    PORT_NUM = await findFreePort();
    serverChild = await startServer(PORT_NUM);
    SERVER_URL = 'http://localhost:' + PORT_NUM;
    log('Self-booted server on ' + SERVER_URL);
  }

  const launched = await launchGameBrowser(puppeteer, { timeoutMs: 120000 });
  BROWSER = launched.browser;
  NEEDS_SHIM = launched.needsShim;

  const browser = BROWSER;
  let page = await freshPage();
  log('Page loaded, FFA API ready, game loop ALIVE.');

  // ---------------------------------------------------------------- rematch
  // Drive three matches over ONE socket, exactly as the lobby does (the lobby
  // socket is a singleton reused across matches via the `existingSocket` arg).
  const counts = await page.evaluate(async (TRACKED) => {
    // POLL, NEVER SLEEP — and poll for something THE BUG CANNOT PREVENT (Standard 29).
    //
    // These were `await sleep(1200)` (let the match start) and `await sleep(400)` (let teardown settle).
    // The bug under test is a LISTENER LEAK: teardown fails to detach, so handlers accumulate across
    // matches. Note what we must NOT poll on: "are the listeners detached?" is the ASSERTION. Poll on
    // that and the broken build never satisfies it, times out, and reports exit-2 BLOCKED — "the box was
    // slow" — laundering the exact bug this net exists to catch.
    //
    // So we poll on facts a LEAKING build still produces: the match goes live (players exist), and the
    // session flag clears (stopFFAInternal sets ffaActive=false whether or not it detached anything).
    // A broken teardown satisfies both — and then the listener tally below goes RED, which is where it
    // belongs.
    const pollIn = async (pred, label, timeoutMs) => {
      const deadline = performance.now() + (timeoutMs || 30000);
      while (!pred()) {
        if (performance.now() > deadline) throw new Error('BLOCKED: timed out waiting for ' + label);
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    const sock = window.io();
    await new Promise((r) => (sock.connected ? r() : sock.on('connect', r)));

    const tally = () => {
      const t = {};
      for (const ev of TRACKED) t[ev] = sock.listeners(ev).length;
      return t;
    };
    const playersPlaced = () => {
      const s = window.getFFAState && window.getFFAState();
      return !!(s && s.players && Object.keys(s.players).length > 0);
    };

    const perMatch = [];
    for (let i = 0; i < 3; i++) {
      window.startFFAHost('LIFECYCLE' + i, { mapName: '__default__', killLimit: 5, aiCount: 1 }, sock);
      await pollIn(playersPlaced, 'match ' + i + ' to go live (players exist)', 60000);
      perMatch.push(tally());
      window.stopFFAInternal();
      await pollIn(() => !window.ffaActive, 'match ' + i + ' session flag to clear', 60000);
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
  page = await freshPage();

  const survived = await page.evaluate(async () => {
    const pollIn = async (pred, label, timeoutMs) => {
      const deadline = performance.now() + (timeoutMs || 30000);
      while (!pred()) {
        if (performance.now() > deadline) throw new Error('BLOCKED: timed out waiting for ' + label);
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    // ⚠️ THE ONE PLACE A CLOCK LEGITIMATELY REACHES THE VERDICT — AND IT MUST.
    //
    // Standard 28 forbids a clock an assertion depends on. Standard 29 forbids polling on something the
    // BUG can prevent. This check is pinned between them, and only one answer survives both:
    //
    //   the bug under test IS A DEAD GAME LOOP.
    //   poll for "the loop is alive"  -> a REAL dead loop TIMES OUT -> exit 2 BLOCKED -> "the box was
    //                                    slow" -> retried and shrugged at. THE BUG WALKS.
    //   measure a window, then assert -> a REAL dead loop goes RED. Correct, and loud.
    //
    // It is load-immune regardless: lastTs is stamped from the wall clock EVERY FRAME, so a live loop
    // tracks the window at any framerate (5fps or 60fps — same lastTs delta) and a dead one stops at
    // ~one final frame. A busy box cannot turn one into the other. Named, not `sleep`, because its
    // author has to say out loud that the clock is part of the answer here.
    const measurementWindow = (ms) => new Promise((r) => setTimeout(r, ms));

    window.startTrainingRange({});           // local session, no socket needed
    await pollIn(() => {
      const s = window.getFFAState && window.getFFAState();
      return !!(s && s.lastTs > 0);          // the session is LIVE and ticking (pre-injection)
    }, 'the training session to start ticking', 60000);

    // Inject ONE throw into the tick, via a function the tick calls every frame.
    const orig = window.updateProjectiles;
    let thrown = false;
    window.updateProjectiles = function () {
      if (!thrown) { thrown = true; throw new Error('INJECTED tick failure'); }
      return orig.apply(this, arguments);
    };

    const before = window.getFFAState() && window.getFFAState().lastTs;
    await measurementWindow(700);            // <- the measurement IS the experiment. See above.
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
  page = await freshPage();

  const aborted = await page.evaluate(async () => {
    const pollIn = async (pred, label, timeoutMs) => {
      const deadline = performance.now() + (timeoutMs || 30000);
      while (!pred()) {
        if (performance.now() > deadline) throw new Error('BLOCKED: timed out waiting for ' + label);
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    window.alert = function () {};            // don't block headless
    window.startTrainingRange({});
    // Assert the precondition, don't assume it: a session that never started is trivially "not active",
    // which is what SUCCESS looks like here — the classic false pass this net was written to guard.
    await pollIn(() => {
      const s = window.getFFAState && window.getFFAState();
      return !!window.ffaActive && !!(s && s.lastTs > 0);
    }, 'the session to be genuinely live before we break it', 60000);
    const ranBefore = !!window.ffaActive && !!(window.getFFAState() && window.getFFAState().lastTs);

    const orig = window.updateProjectiles;
    window.updateProjectiles = function () { throw new Error('INJECTED permanent tick failure'); };

    // Was `await sleep(2500)  // > 60 frames of failure` — a bet that the abort would land inside a
    // window tuned on somebody's laptop. On a loaded box it false-reds; on a fast one it says nothing.
    //
    // ⚠️ AND THE TIMEOUT HERE MUST BE A **RED**, NOT A BLOCKED. The bug under test is "a permanently
    // throwing tick SPINS FOREVER instead of aborting the match". If a timeout were classified as
    // BLOCKED (exit 2 — "could not verify"), the bug would produce EXACTLY that timeout and be filed as
    // infrastructure. THE FAILURE MODE WOULD HIDE IN THE LANE BUILT TO EXCUSE IT (Standard 29). So the
    // wait is bounded, generously, and its EXPIRY IS THE VERDICT: still active after 30s of a throwing
    // tick means it never aborted. 30s is ~1800 frames — a backstop, not a race.
    let stillActive = true;
    try {
      await pollIn(() => !window.ffaActive, 'the match to abort', 30000);
      stillActive = false;
    } catch (e) {
      stillActive = !!window.ffaActive;      // deadline hit: it really is still spinning -> RED below
    }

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

  // ── Declarations, EMITTED FROM THE RUN ─────────────────────────────────────────────────────────
  // NEEDS_GAME_LOOP=true, and it is the whole story of this net: every verdict above rides on the host
  // tick actually executing. It spent its entire life driving a browser that never rendered a frame.
  console.log('NEEDS_GAME_LOOP=true');
  // NET is derived from the checks that ACTUALLY RAN (RESULTS is appended by pass()/fail()), so a
  // deleted check SHRINKS this line. A typed one would keep claiming coverage the run no longer has.
  // MODES=[ffa]/ROLES=[host] are structural: this net only ever calls startFFAHost, which IS an FFA
  // host session. MAPS=[__default__] is the map it drives — a REAL, PLAYABLE map with no .json file
  // (modeFFA branches on the '__default__' sentinel to build the arena in code); it is very likely the
  // most-played arena in the game. HEROES=[] is an audited zero: this net never selects a hero.
  const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  console.log('COVERAGE MODES=[ffa] ROLES=[host] HEROES=[] MAPS=[__default__] NET=[' +
    RESULTS.map((r) => slug(r.t)).join(',') + ']');

  if (failed.length) { failed.forEach((f) => log(`  - ${f.t}`)); process.exit(1); }
  log('ALL FFA LIFECYCLE CHECKS PASSED');
}

main().catch((e) => {
  // THE EXIT-CODE CONTRACT: a poll that hit its backstop, a dead game loop, or a boot failure means
  // "I COULD NOT VERIFY" — exit 2 (BLOCKED), never exit 1 (RED). A red says "your code is broken"; this
  // says "I never got to look at your code". BLOCKED still FAILS the run — it is the loudest result
  // here, not a skip, because a bug severe enough to stop the game booting lands in exactly this lane.
  const msg = String((e && e.message) || e);
  const blocked = /^BLOCKED:|timed out waiting for|game loop is DEAD|shim did not land/.test(msg);
  console.error(blocked ? 'BLOCKED (could not verify): ' + msg : e);
  process.exit(blocked ? 2 : 1);
});
