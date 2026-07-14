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

function startServer(port) {
  return new Promise(function (resolve, reject) {
    function launch(p) {
      try { assertBundleFresh(); } catch (e) { reject(e); return; }

      var child = spawn(NODE, ['server.js'], {
        cwd: REPO_ROOT,
        env: Object.assign({}, process.env, { PORT: String(p) }),
        stdio: ['ignore', 'pipe', 'pipe']
      });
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

// Open a page on the game with a LIVE TICK. Returns { page, errors, dialogs }.
// opts.tick === false opts out of the rAF shim (for a net that deliberately wants a frozen page).
async function newGamePage(browser, port, opts) {
  opts = opts || {};
  var page = await browser.newPage();
  var errors = [];
  var dialogs = [];

  if (opts.tick !== false) {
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

  if (opts.tick !== false) {
    // NO SILENT GUARDS: if the shim did not land, the game will sit frozen and every runtime
    // assertion above it becomes vacuous. That is a HARD FAILURE, never a quiet degrade.
    var shimmed = await page.evaluate(function () { return window.__harnessTickShim === true; });
    if (!shimmed) throw new Error('rAF tick shim did not land — the game would sit frozen and every runtime assertion would be vacuous');
  }

  return { page: page, errors: errors, dialogs: dialogs };
}

module.exports = {
  findFreePort: findFreePort,
  startServer: startServer,
  stopServer: stopServer,
  waitFor: waitFor,
  newGamePage: newGamePage,
  waitInPage: waitInPage,
  PAGE_READY_MS: PAGE_READY_MS,
  PAGE_POLL_MS: PAGE_POLL_MS,
  REPO_ROOT: REPO_ROOT
};
