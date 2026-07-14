// tests/harness-server.js — THE single, shared test-server boot module.
//
// Every harness that needs a running game server requires THIS. Nobody re-implements the boot, so
// there is exactly ONE copy of the ephemeral-port + provenance logic to trust. Five hand-copied
// boot blocks would be Standard 6 in the test rig: a copy doesn't have to drift to be wrong, it can
// be born incomplete — and a subtly-wrong boot guard silently trusts the wrong process.
//
// Guarantees (the task-054 provenance guard, generalised):
//   * Ephemeral, OS-assigned port — never the well-known :3000. A shared port is shared mutable
//     global state; a squatter or a leftover process silently satisfies a naive "is it up?" check.
//   * RESOLVES only when OUR server.js prints ITS OWN "LAN server listening at :<port>" line, for
//     the exact port we asked for. A generic "listening", or a stranger holding the port, cannot
//     satisfy it — so a green smoke test provably ran against our tree, not someone else's process.
//   * REJECTS loud + fast on EADDRINUSE (a squatter holds the port) instead of hanging to the
//     timeout and then trusting whoever actually holds it.
//   * REFUSES a STALE bundle.min.js: if a production bundle exists but is older than any source .js,
//     server.js serves stale code and the harness would test the wrong thing and pass — fail loud.
//
// Usage (from any harness, at any depth — the path is relative to the requiring file):
//   const { findFreePort, startServer, stopServer } = require('<rel>/tests/harness-server.js');
//   const child = await startServer();            // auto-picks an ephemeral port
//   try { /* drive the game at http://localhost:<child.__port> */ }
//   finally { await stopServer(child); }
//
// startServer(port?) accepts an explicit port or, with no argument, picks a free one itself. The
// resolved child carries the chosen port on `child.__port` so a single call is enough.

const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const NODE = process.execPath;              // the node running this harness — portable, always present
const SENTINEL = 'LAN server listening at'; // server.js's own startup line — NOT a generic "listening"

// A BACKSTOP for a server that never comes up at all — NOT a race deadline. The real failure
// signals (EADDRINUSE, child 'exit', child 'error') fire immediately and are load-independent, so a
// saturated box makes a LEGITIMATE start slower but never false-rejects it — the ceiling only trips
// if the process is genuinely hung. A short fixed deadline (the old 8s) was "correct only because the
// machine wasn't busy" — exactly the property this batch is deleting — so the backstop is generous
// and env-overridable for pathological load.
const READY_TIMEOUT_MS = Number(process.env.HARNESS_SERVER_READY_MS) || 60000;

function findFreePort() {
  return new Promise(function (resolve, reject) {
    var srv = net.createServer();
    srv.listen(0, function () {
      var port = srv.address().port;
      srv.close(function () { resolve(port); });
    });
    srv.on('error', reject);
  });
}

// Refuse to boot against a stale production bundle — it would serve old code as a fresh green.
function assertBundleFresh() {
  var bundle = path.join(REPO_ROOT, 'bundle.min.js');
  if (!fs.existsSync(bundle)) return;         // dev mode: server serves source directly — nothing to check.
  var bundleMtime = fs.statSync(bundle).mtimeMs;
  var newest = 0, newestFile = null;
  var entries = fs.readdirSync(REPO_ROOT);
  for (var i = 0; i < entries.length; i++) {
    var f = entries[i];
    if (!f.endsWith('.js') || f === 'bundle.min.js') continue;
    var m = fs.statSync(path.join(REPO_ROOT, f)).mtimeMs;
    if (m > newest) { newest = m; newestFile = f; }
  }
  if (newest > bundleMtime) {
    throw new Error('Stale bundle.min.js: ' + newestFile + ' is newer than the bundle. server.js would ' +
      'serve stale code and the harness would test the wrong thing. Rebuild (node build.js) or remove bundle.min.js.');
  }
}

// ── THE REAPER ────────────────────────────────────────────────────────────────────────────────
// A server must die with the harness that started it, NO MATTER HOW THAT HARNESS DIES.
//
// The only reaper anyone had was `process.on('exit')` — and 'exit' DOES NOT RUN when a process is
// killed by a signal. MEASURED, not reasoned: `node net.js | head -1` orphans a `node server.js`
// EVERY TIME (head closes the pipe -> SIGPIPE -> no 'exit' handler, ever). So does Ctrl-C. So does
// a CI SIGTERM. That is how 14 orphaned servers piled up on the operator's machine (RESUME.md §1),
// and how I left two of my own tonight while grepping my own net's output through `head`.
//
// Nobody's harness was buggy in the happy path. THE HAPPY PATH WAS THE ONLY PATH ANYONE REAPED.
//
// It lives in startServer, not in the nets: a reaper each caller has to remember is a reaper that
// is one new net away from being forgotten again.
var _liveServers = new Set();
var _reaperInstalled = false;

function _reapAll() {
  _liveServers.forEach(function (c) { try { c.kill('SIGKILL'); } catch (e) {} });
  _liveServers.clear();
}

function _installReaper() {
  if (_reaperInstalled) return;
  _reaperInstalled = true;

  process.on('exit', _reapAll);                       // the ordinary path
  ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGPIPE'].forEach(function (sig) {
    process.on(sig, function () { _reapAll(); process.exit(2); });   // could-not-finish, never green
  });
  process.on('uncaughtException', function (e) {
    _reapAll();
    console.error('\x1b[31mINFRASTRUCTURE (uncaught)\x1b[0m: ' + ((e && e.stack) || e));
    process.exit(2);
  });
  // Node ignores SIGPIPE for stdout and surfaces the closed pipe as an EPIPE error instead, so the
  // signal handler above is not enough on its own. Both, or `| head` still leaks.
  process.stdout.on('error', function (e) { if (e && e.code === 'EPIPE') { _reapAll(); process.exit(2); } });
}

function startServer(port) {
  return new Promise(function (resolve, reject) {
    function launch(p) {
      try { assertBundleFresh(); } catch (e) { reject(e); return; }

      var child = spawn(NODE, ['server.js'], {
        cwd: REPO_ROOT,
        env: Object.assign({}, process.env, { PORT: String(p) }),
        stdio: ['ignore', 'pipe', 'pipe']
      });
      _installReaper();
      _liveServers.add(child);
      child.on('exit', function () { _liveServers.delete(child); });
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        try { child.kill('SIGKILL'); } catch (e) {}
        reject(new Error('Server did not start within ' + (READY_TIMEOUT_MS / 1000) +
          's (never printed its own listening line on port ' + p + ')'));
      }, READY_TIMEOUT_MS);

      function scan(buf) {
        if (settled) return;
        var msg = buf.toString();
        if (msg.indexOf('EADDRINUSE') !== -1) {
          settled = true; clearTimeout(timer);
          try { child.kill('SIGKILL'); } catch (e) {}
          reject(new Error('Port ' + p + ' is already in use — a squatter holds it; refusing to test against another process.'));
          return;
        }
        if (msg.indexOf(SENTINEL) !== -1 && msg.indexOf(':' + p) !== -1) {
          settled = true; clearTimeout(timer);
          child.__port = p;
          resolve(child);
        }
      }

      child.stdout.on('data', scan);
      child.stderr.on('data', function (data) {
        scan(data);
        if (settled) return;
        var msg = data.toString();
        if (msg.indexOf('Error') !== -1) {
          settled = true; clearTimeout(timer);
          try { child.kill('SIGKILL'); } catch (e) {}
          reject(new Error('Server error on port ' + p + ': ' + msg.trim()));
        }
      });
      child.on('error', function (err) {
        if (settled) return;
        settled = true; clearTimeout(timer); reject(err);
      });
      child.on('exit', function (code) {
        if (settled) return;
        settled = true; clearTimeout(timer);
        reject(new Error('Server exited with code ' + code + ' before it was ready'));
      });
    }

    if (typeof port === 'number') launch(port);
    else findFreePort().then(launch, reject);
  });
}

function stopServer(child) {
  return new Promise(function (resolve) {
    if (!child || child.killed) { resolve(); return; }
    var timer = setTimeout(function () { try { child.kill('SIGKILL'); } catch (e) {} resolve(); }, 3000);
    child.on('exit', function () { clearTimeout(timer); resolve(); });
    try { child.kill('SIGTERM'); } catch (e) {}
  });
}

// waitFor — poll the POST-CONDITION, never the clock. This is the primitive that replaces every
// hand-rolled `await sleep(2500)` readiness gate in the nets (task 070). A fixed sleep is a proxy
// for readiness that isn't even correlated with readiness — only with the wall clock — so on a busy
// box it fires before the thing is ready and the net cries wolf. waitFor asks the real question
// ("does the player entity exist?") and returns the instant it's true, so it is LOAD-IMMUNE BY
// CONSTRUCTION: a slow box just means more poll iterations, never a false result.
//
// The timer here is the ONLY legitimate one in a net's readiness path, and it is a CEILING (a named
// rejecter for a genuinely-stuck condition), not a delay a caller proceeds through. Because this
// lives in the shared module, the nets themselves stay timer-free — which the tier-1 sleep-ban
// enforces (harness-server.js is the single exemption).
//
//   await waitFor(() => somethingSync, { timeoutMs, label });
//   await waitFor(async () => await page.evaluate(() => window.ready === true), { label: 'game ready' });
//
// predicate: () => boolean | Promise<boolean>. Thrown/rejected predicates count as "not yet".
// Ceiling defaults generous (30s) because on today's 3-crew box even a legitimate start ran ~10s;
// callers pass their own for slower conditions (puppeteer cold-start exceeded 30s at load 40).
function waitFor(predicate, opts) {
  opts = opts || {};
  var timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : 30000;
  var intervalMs = typeof opts.intervalMs === 'number' ? opts.intervalMs : 100;
  var label = opts.label || 'condition';
  var start = Date.now();
  return new Promise(function (resolve, reject) {
    function poll() {
      Promise.resolve().then(predicate).then(function (ok) {
        if (ok) { resolve(); return; }
        if (Date.now() - start >= timeoutMs) {
          reject(new Error('waitFor timed out after ' + timeoutMs + 'ms waiting for: ' + label));
          return;
        }
        setTimeout(poll, intervalMs);
      }, function () {
        // predicate threw/rejected — treat as "not ready yet", keep polling until the ceiling.
        if (Date.now() - start >= timeoutMs) {
          reject(new Error('waitFor timed out after ' + timeoutMs + 'ms waiting for: ' + label + ' (predicate kept throwing)'));
          return;
        }
        setTimeout(poll, intervalMs);
      });
    }
    poll();
  });
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// THE BROWSER SIDE: requestAnimationFrame DOES NOT FIRE IN OUR HEADLESS CHROME.
//
// Measured, not inferred: 0 rAF callbacks in 2s, on the first page, on a second page, with the
// throttling flags off, and with --enable-unsafe-swiftshader (which fixes the WebGL error and
// changes NOTHING about rAF). It is a property of this headless browser.
//
// TWO consequences, and both of them have been lying to us:
//
//   1. THE GAME CANNOT TICK. game.js drives everything from requestAnimationFrame, so with rAF dead
//      the loop never runs: lastTs stays 0, no physics, no projectiles, no AI, no body ever moves.
//      Every browser net in this repo has been observing a game that was SEATED AND FROZEN — it
//      could see construction (entities exist, spawns claimed) and never runtime. That is worker-7's
//      finding, and this is its cause.
//
//   2. page.waitForFunction POLLS ON rAF BY DEFAULT. With rAF dead the predicate is NEVER EVALUATED,
//      so the wait times out at its deadline REGARDLESS OF WHETHER IT IS TRUE. validate.js's FFA-boot
//      check reported "ffaActive stayed false" while the page reported ffaActive === true. It was a
//      FALSE RED FROM BIRTH and had never once passed. Standard 31, one layer deeper: the default
//      nobody typed. You cannot grep for a line that isn't there — so this module writes the line.
//
// newGamePage() is the ONE way to open a page on the game. It installs a timer-backed rAF BEFORE any
// game script binds its loop, so the game actually PLAYS; and waitInPage() is the ONE way to wait on
// a page condition, always with an explicit poll interval. Hand-rolling either is what the tier-1
// bare-waitForFunction gate exists to make impossible.
var PAGE_READY_MS = Number(process.env.HARNESS_PAGE_READY_MS) || 60000;
var PAGE_POLL_MS = 100;

// Wait on a condition INSIDE the page. Always timer-polled, never rAF-polled; always an explicit,
// generous BACKSTOP (a named rejecter for a stuck condition), never a race deadline.
function waitInPage(page, predicateSource, opts) {
  opts = opts || {};
  var timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : PAGE_READY_MS;
  var label = opts.label || String(predicateSource);
  return page.waitForFunction(predicateSource, { timeout: timeoutMs, polling: PAGE_POLL_MS })
    .catch(function (e) {
      throw new Error('waitInPage timed out after ' + timeoutMs + 'ms waiting for: ' + label +
                      ' (page-side condition never became true) [' + (e && e.message) + ']');
    });
}

// LAUNCH THE BROWSER — the BUNDLED Chromium, and SAY WHICH ONE YOU GOT.
//
// 🔴 THIS FUNCTION ENDED A SESSION. It used to launch `channel: 'chrome'` FIRST, unconditionally —
// which starts the operator's real /Applications/Google Chrome.app. On macOS that takes a DOCK ICON
// even under `--headless=new`: headless is not invisible. Eight agents re-running the suite put 41
// Chrome processes on the operator's machine and they had to tell us to stop (RESUME.md §1).
//
// The leader's rule — "no net may auto-run a headful browser" — was aimed at the one net that
// DECLARES it opens a window. Nobody audited the shared launcher every net calls.
// THE EXCEPTION WAS GUARDED; THE DEFAULT WAS NEVER READ. So the default is now the safe one.
//
// "channel:'chrome' is load-bearing, WebGL will not run without it" is FALSE, and it was falsified
// by code that was already in the tree: tools/verify-{dronepilot-cc,ability-lifecycle,collision-
// callsites}.js launch the BUNDLED Chromium with these same swiftshader flags and boot the whole
// game — Training Range, hero JSON, abilities, a Command Center built and destroyed. WebGL is fine
// on bundled Chromium. What is NOT fine is the COMPOSITOR: it never runs, so rAF never fires and the
// game cannot tick itself (worker-3's A/B: bundled 0 fps, real Chrome 60). That is a real
// difference, and it is exactly what newGamePage's timer-backed rAF shim exists to cover.
//
// So: a real frame clock was a FIDELITY preference, not a requirement — and it is not worth the
// operator's machine. Bundled + shim is the default. Real Chrome is OPT-IN, never automatic.
//
// --enable-unsafe-swiftshader fixes a real WebGL boot exception. NECESSARY, NOT SUFFICIENT: with it
// WebGL works and the loop is still dead, which is why the shim is not optional here.
var CHROME_ARGS = ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=swiftshader',
                   '--enable-unsafe-swiftshader'];

async function launchGameBrowser(puppeteer, opts) {
  opts = opts || {};
  var timeout = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : PAGE_READY_MS;
  var base = { headless: 'new', args: CHROME_ARGS, timeout: timeout };

  // OPT-IN ONLY. A human who wants the true frame clock asks for it, on their own machine, on
  // purpose: HARNESS_REAL_CHROME=1 npm test. Nothing automatic may ever reach for the operator's
  // browser again — not as a preference, not as a fallback, not "just this once".
  if (process.env.HARNESS_REAL_CHROME === '1') {
    var browser = await puppeteer.launch(Object.assign({}, base, { channel: 'chrome' }));
    var v = await browser.version();
    console.log('  [harness] browser: ' + v + '  (REAL CHROME — you asked for it with HARNESS_REAL_CHROME=1)');
    console.log('  [harness] compositor LIVE, no shim. This opens a Dock icon. Expect one per net.');
    return { browser: browser, needsShim: false, version: v, degraded: false };
  }

  // The default: bundled Chromium + the shim. Still LOUD, because this instrument IS degraded — the
  // game runs on a 16ms timer, not the browser's frame clock. It ticks; it is not the real thing.
  // A degraded instrument reporting like a healthy one is the disease. So it announces.
  var fallback = await puppeteer.launch(base);
  var fv = await fallback.version();
  console.log('  ⚠️  [harness] DEGRADED INSTRUMENT — browser: ' + fv + ' (puppeteer BUNDLED Chromium).');
  console.log('  ⚠️  [harness] Its compositor never runs, so requestAnimationFrame NEVER FIRES and the game');
  console.log('  ⚠️  [harness] cannot tick on its own. Using a TIMER-BACKED rAF shim (16ms) instead.');
  console.log('  ⚠️  [harness] Liveness assertions still hold (lastTs advances); frame-rate ones do not.');
  console.log('  ⚠️  [harness] This is the DEFAULT ON PURPOSE — it never touches the operator\'s Chrome.');
  console.log('  ⚠️  [harness] For a true frame clock: HARNESS_REAL_CHROME=1 (opens Dock icons).');
  return { browser: fallback, needsShim: true, version: fv, degraded: true };
}

// Open a page on the game with a LIVE TICK. Returns { page, errors, dialogs }.
//   opts.shim  — install the timer-backed rAF (set by launchGameBrowser's needsShim; default false)
//   opts.tick  — false to deliberately want a frozen page
async function newGamePage(browser, port, opts) {
  opts = opts || {};
  var page = await browser.newPage();
  var errors = [];
  var dialogs = [];

  if (opts.tick !== false && opts.shim) {
    // MUST run before game.js binds its loop — evaluateOnNewDocument lands it ahead of every script.
    await page.evaluateOnNewDocument(function () {
      var nextId = 1;
      var timers = new Map();
      window.requestAnimationFrame = function (cb) {
        var id = nextId++;
        timers.set(id, setTimeout(function () {
          timers.delete(id);
          cb(performance.now());
        }, 16));
        return id;
      };
      window.cancelAnimationFrame = function (id) {
        if (timers.has(id)) { clearTimeout(timers.get(id)); timers.delete(id); }
      };
      window.__harnessTickShim = true;   // the net can ASSERT the shim landed, never assume it
    });
  }

  page.on('pageerror', function (err) {
    errors.push({ type: 'pageerror', message: (err && err.message) || String(err), stack: (err && err.stack) || '' });
  });
  page.on('console', function (msg) {
    if (msg.type() !== 'error') return;
    var text = msg.text();
    if (text.indexOf('Failed to load resource') !== -1) return;   // headless asset 404s
    if (text.indexOf('404') !== -1 && text.indexOf('Not Found') !== -1) return;
    errors.push({ type: 'console.error', message: text, stack: '' });
  });
  // A blocked alert() hangs the page (and the net) forever in headless — dismiss, but RECORD, so a
  // net can tell "the game alerted a room-create failure" from "nothing happened".
  page.on('dialog', function (dialog) {
    dialogs.push(dialog.message());
    dialog.dismiss().catch(function () {});
  });

  await page.goto('http://localhost:' + port, { waitUntil: 'networkidle2', timeout: PAGE_READY_MS });
  await waitInPage(page, 'typeof window.startTrainingRange === "function"',
                   { label: 'game scripts loaded' });

  if (opts.tick !== false && opts.shim) {
    // NO SILENT GUARDS: if the shim did not land, the game will sit frozen and every runtime
    // assertion above it becomes vacuous. That is a HARD FAILURE, never a quiet degrade.
    var shimmed = await page.evaluate(function () { return window.__harnessTickShim === true; });
    if (!shimmed) throw new Error('rAF tick shim did not land — the game would sit frozen and every runtime assertion would be vacuous');
  }

  return { page: page, errors: errors, dialogs: dialogs };
}

// ── THE CORPSE GATE ──
//
// REFUSE TO GRADE A GAME YOU CANNOT WATCH RUN. If the browser renders no frames, a net that depends
// on the loop cannot produce a verdict — and the failure it reports is about the HARNESS, not the
// code. Reporting that as RED is how a false accusation reaches the operator; reporting it as GREEN
// is how a corpse passes. It is neither: it is BLOCKED (exit 2), and BLOCKED is the loudest result.
//
// worker-2's amendment, and it is the load-bearing half: "is the loop alive?" is the WRONG question.
// The right one is "does THIS net NEED the loop?" Their three verify-* nets drive am.update(dt) BY
// HAND and return a TRUE verdict on a dead loop — they are the only tier-2 nets proven to do so. A
// gate that cannot tell "untestable" from "doesn't need it" would silence the three healthiest nets
// we own, and call the silence a result. So a net that owns its own tick DECLARES it:
//
//   assertGameLoopAlive(page, { needsGameLoop: false })   -> exempt, runs anyway
//
// Returns the measured frames-per-500ms so a caller can print it. Throws E_BLOCKED otherwise.
async function assertGameLoopAlive(page, opts) {
  opts = opts || {};
  if (opts.needsGameLoop === false) return { frames: null, exempt: true };

  var frames = await page.evaluate(function () {
    return new Promise(function (resolve) {
      var n = 0;
      var stop = false;
      setTimeout(function () { stop = true; resolve(n); }, 500);
      function tick() { if (stop) return; n++; requestAnimationFrame(tick); }
      requestAnimationFrame(tick);
    });
  });

  // 500ms of a live compositor is ~30 frames; a shimmed one ~31. Fewer than 5 means the browser
  // painted essentially nothing, and nothing above this line can be believed.
  if (frames < 5) {
    var err = new Error(
      'BLOCKED: the browser renders ' + frames + ' frame(s) per 500ms — the game loop is DEAD, so this ' +
      'net cannot observe runtime behaviour. Its verdict would be about the harness, not the code. ' +
      'The rAF shim did not land — that is the bug to chase, NOT a reason to reach for real Chrome. ' +
      '(HARNESS_REAL_CHROME=1 exists, but it opens Dock icons on the operator\'s machine and that is ' +
      'what ended a session; see launchGameBrowser.) ' +
      'If this net drives its own ticks and does not need the loop, declare needsGameLoop:false.');
    err.exitCode = 2;   // COULD NOT RUN — never a red, never a green, and never a skip.
    throw err;
  }
  return { frames: frames, exempt: false };
}

// ARM AN FFA ROUND — BY THE ROUTE A PLAYER ACTUALLY TAKES.
//
// I first wrote this as `window.startFFARound()`. worker-2 and worker-6 caught it: THAT EXPORT IS
// DEAD. Grep the whole tree and it occurs exactly ONCE — its own definition at modeFFA.js:3353. NO
// PRODUCT CODE CALLS IT. A harness that arms the round through it is exercising a door the player
// does not have, and it would have quietly become the thing every future net copied. **A test that
// reaches the game by a route no player can take is not testing the game.**
//
// The real route is the hero-select overlay: CLICK A HERO CARD (round live in ~3s), or let the
// auto-lock fire (~25s). Round start is TIMER-driven end to end, so it arms even on a dead-loop
// browser — NEEDS_ROUND and NEEDS_GAME_LOOP are two INDEPENDENT axes and must not be collapsed
// (worker-4's falsifiable prediction; worker-7 ran it and it held with rAF at 1).
//
// We CLICK rather than wait out the auto-lock: 3s beats 25s, and the click is what a player does.
var ROUND_ARM_MS = 45000;   // the auto-lock alone is ~25s — puppeteer's 30s default has NO margin.

async function armFFARound(page, opts) {
  opts = opts || {};
  var deadline = opts.timeoutMs || ROUND_ARM_MS;
  await waitInPage(page, "!!document.querySelector('.hero-card')",
                   { timeoutMs: deadline, label: 'hero-select overlay rendered its cards' });
  await page.click('.hero-card');   // a REAL, trusted click — the player's own way in
  await waitInPage(page,
    '!!(window.getFFAState && window.getFFAState() && window.getFFAState().match && window.getFFAState().match.roundActive)',
    { timeoutMs: deadline, label: 'FFA round went live via the hero-select route (roundActive true)' });
}

module.exports = {
  findFreePort: findFreePort,
  startServer: startServer,
  stopServer: stopServer,
  waitFor: waitFor,
  launchGameBrowser: launchGameBrowser,
  newGamePage: newGamePage,
  waitInPage: waitInPage,
  assertGameLoopAlive: assertGameLoopAlive,
  armFFARound: armFFARound,
  CHROME_ARGS: CHROME_ARGS,
  PAGE_READY_MS: PAGE_READY_MS,
  PAGE_POLL_MS: PAGE_POLL_MS,
  REPO_ROOT: REPO_ROOT
};
