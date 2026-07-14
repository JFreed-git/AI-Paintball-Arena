#!/usr/bin/env node
/**
 * tools/verify-map-identity.js — task 082.
 *
 * THE BUG THIS PINS
 * The game knew which map it had been ASKED for and never said which one it actually STOOD UP.
 * A failed map fetch quietly substituted the built-in arena under the requested name, so:
 *
 *   - `settings.mapName` said "Tower" while you were playing the built-in arena, and
 *   - the scene could not correct it: mapFormat.js:407 names the group 'PaintballArena' for every
 *     json map AND for the built-in default, so "which builder ran" cannot name a map. In FFA the
 *     fallback runs through that SAME builder, so it cannot even detect the failure.
 *
 * Consequence, and it is the reason this net exists: a map that NEVER LOADED was recorded as
 * COVERED. A coverage line that is most confident precisely when the thing it names is absent.
 *
 * WHAT IT ASSERTS — the game must SAY it, and the three cases must be distinguishable:
 *
 *   A  host a REAL map            -> mapName = that map,      mapLoadFailed = false
 *   B  host a MISSING map         -> mapName = '__default__', mapLoadFailed = TRUE   <- the bug
 *   C  host the DEFAULT on purpose-> mapName = '__default__', mapLoadFailed = false
 *   D  a CLIENT joins A's room    -> the client declares it too (its own fetch, its own arena)
 *   E  the coverage collector records what STOOD UP and never the map that 404'd
 *
 * B and C stand up the SAME ARENA. Only `mapLoadFailed` separates "the player chose the built-in
 * arena" from "the player chose Tower and silently got the built-in arena". A net that checked
 * only the arena, or only mapName, would pass on a build that cannot tell those apart — so both
 * arms are load-bearing, and this is a THREE-WAY discriminator (Standard 41): no version of
 * modeFFA passes A, B and C except the correct one.
 *
 * D IS THE ONE NOBODY HAS DONE (Standard 36: "not one test in the batch ever connects a second
 * machine"). The client does not inherit the host's arena — it re-fetches the map BY ID from the
 * server's sanitized room settings and builds its own. That is a different code path from the one
 * A/B/C exercise, and it is the path a LAN player actually takes.
 *
 * EPISTEMICS
 * - Exit 0 pass · 1 an assertion failed (the code is wrong) · 2 could not run (infrastructure).
 * - EVERY wait polls a post-condition with an explicit timeout. No fixed sleeps: a sleep is a bet
 *   on the machine, and this box runs three agent crews.
 * - The poll precondition (an arena exists) is SATISFIABLE BY THE BROKEN CODE — the pre-082 game
 *   builds an arena perfectly well, it just never says which. So the bug under test CANNOT
 *   disguise itself as a timeout and land in exit 2 (Standard 29). It reaches an assertion and
 *   goes RED, which is the only place it belongs.
 * - PROVENANCE: the served modeFFA.js is compared BYTE-FOR-BYTE against this worktree's copy. Not
 *   against a symbol from the fix — that would exit-2 the red arm and hide the bug it exists to
 *   catch. Comparing bytes is version-agnostic: it proves "this server is serving MY tree",
 *   whichever version of the tree that is.
 * - The COVERAGE line below is DERIVED from what the run observed, never typed. If an arm dies,
 *   the line SHRINKS (Standard 51: a typed number cannot go down; a derived one can).
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const puppeteer = require('./require-puppeteer.js');
const H = require('../tests/harness-server.js');
const { installCoverageCollector } = require('./coverage.js');

const MISSING_MAP = 'ThisMapDoesNotExist_082';   // must 404: the whole point of arm B
const REAL_MAP = 'Arena';
const DEFAULT_ID = '__default__';
const PAGE_TIMEOUT = 60000;                      // a BACKSTOP, not a race deadline

const failures = [];
const observed = { modes: new Set(), roles: new Set(), maps: new Set(), net: [] };

function check(name, ok, detail) {
  if (ok) { console.log('  ✅ ' + name); return true; }
  failures.push(name + ' — ' + detail);
  console.log('  ❌ ' + name + '\n       ' + detail);
  return false;
}

/**
 * A BLOCKED condition — infrastructure, not a verdict about the code.
 *
 * It THROWS rather than exiting. It used to call process.exit(2) on the spot, and so did the
 * pass/fail paths — which meant `process.exit()` fired while the spawned server and browser were
 * still alive, and **`finally` does not run after process.exit()**. The cleanup block at the
 * bottom of this file was dead code on EVERY exit path, and each run of this net orphaned a
 * `node server.js`. Twelve runs, twelve strays, and I reported "done" while they were still up.
 *
 * That is this repo's own disease in my own tooling: a cleanup that LOOKS present, sits right
 * where you would expect it, and is never reached. Wired into `npm test`, it would have leaked a
 * server on every CI run, forever.
 *
 * So: nothing in this file exits directly. Every path throws or returns, the finally cleans up,
 * and the exit code is set ONCE, at the very end, after the world has actually been tidied.
 */
class Blocked extends Error {}
function blocked(msg) {
  throw new Blocked(msg);
}

function get(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.setTimeout(15000, () => { req.destroy(new Error('provenance fetch timed out')); });
  });
}

/** Drive the real product: host a room, wait for the arena to exist, report what the game says. */
async function hostAndRead(browser, port, roomId, settings) {
  const page = (await H.newGamePage(browser, port, { shim: true })).page;
  await H.waitInPage(page, 'typeof window.startFFAHost === "function" && typeof window.getFFAState === "function"',
    { timeoutMs: PAGE_TIMEOUT, label: 'modeFFA loaded' });

  await page.evaluate((rid, s) => { window.startFFAHost(rid, s, null); }, roomId, settings);

  // POST-CONDITION, not a clock: an arena is standing. The BROKEN build satisfies this too — it
  // builds the arena and merely fails to name it — so the bug reaches an assertion instead of a
  // timeout. That is deliberate (Standard 29).
  await H.waitInPage(page,
    '!!(window.getFFAState && window.getFFAState() && window.getFFAState().arena)',
    { timeoutMs: PAGE_TIMEOUT, label: 'FFA arena built for ' + roomId });

  return { page, read: await readIdentity(page) };
}

async function readIdentity(page) {
  return page.evaluate(() => {
    const st = window.getFFAState && window.getFFAState();
    return {
      hasState: !!st,
      hasArena: !!(st && st.arena),
      // hasOwnProperty, NOT truthiness: `null` is a legitimate declared value (no map file is
      // standing) and must not read as "the game never declared anything".
      declared: !!(st && Object.prototype.hasOwnProperty.call(st, 'mapName')),
      mapName: st ? st.mapName : undefined,
      mapRequested: st ? st.mapRequested : undefined,
      mapLoadFailed: st ? st.mapLoadFailed : undefined
    };
  });
}

(async () => {
  let server = null;
  let browser = null;
  let exitCode = 2;   // "could not verify" until proven otherwise — never default to success
  try {
    const port = await H.findFreePort();
    try {
      server = await H.startServer(port);
    } catch (e) {
      blocked('server would not start on the ephemeral port: ' + e.message);
    }

    // ── PROVENANCE: am I talking to MY OWN build? ────────────────────────────────────────────
    // `ps` proves a process exists. Only the SOCKET proves who is serving the bytes I am about to
    // grade. Compare served bytes to disk bytes.
    const served = await get('http://127.0.0.1:' + port + '/modeFFA.js');
    if (served.status !== 200) blocked('served modeFFA.js returned HTTP ' + served.status);
    const onDisk = fs.readFileSync(path.join(H.REPO_ROOT, 'modeFFA.js'), 'utf8');
    if (served.body !== onDisk) {
      blocked('the server is NOT serving this worktree: /modeFFA.js differs from ' +
              path.join(H.REPO_ROOT, 'modeFFA.js') + ' (served ' + served.body.length +
              ' bytes, on disk ' + onDisk.length + '). Refusing to grade another tree.');
    }
    console.log('provenance: server on :' + port + ' is serving THIS worktree (modeFFA.js byte-identical)\n');

    // The missing map must actually 404 — otherwise arm B proves nothing. A control on the
    // FIXTURE, not on the code (Standard 88: prove the sabotage landed before trusting the arm).
    const probe = await get('http://127.0.0.1:' + port + '/api/maps/' + MISSING_MAP);
    if (probe.status === 200) {
      blocked('fixture invalid: /api/maps/' + MISSING_MAP + ' returned 200. Arm B needs it ABSENT ' +
              'or it silently tests nothing.');
    }
    const realProbe = await get('http://127.0.0.1:' + port + '/api/maps/' + REAL_MAP);
    if (realProbe.status !== 200) {
      blocked('fixture invalid: /api/maps/' + REAL_MAP + ' returned ' + realProbe.status +
              '. Arm A needs a map that REALLY loads — without it, "not the requested map" would ' +
              'pass for the wrong reason.');
    }
    console.log('fixture: ' + REAL_MAP + ' -> 200, ' + MISSING_MAP + ' -> ' + probe.status + ' (both as required)\n');

    const launched = await H.launchGameBrowser(puppeteer, { timeoutMs: PAGE_TIMEOUT });
    browser = launched.browser || launched;

    // ── ARM A — a real map. THE POSITIVE CONTROL. ───────────────────────────────────────────
    // Without this, arm B's "mapName is not the requested map" is satisfied by a rig that never
    // started a game at all (Standard 72: a negative result is not evidence until the same rig
    // has produced a positive one).
    console.log('ARM A — host a REAL map (' + REAL_MAP + '): the game must NAME it');
    {
      const { page, read } = await hostAndRead(browser, port, 'MAPID_A', { mapName: REAL_MAP, killLimit: 5 });
      observed.modes.add('ffa'); observed.roles.add('host'); observed.net.push('host-real-map');
      check('the game DECLARES a map identity at all',
        read.declared,
        'state has no mapName field. The build site never said which arena it stood up — this is ' +
        'the pre-082 game: it knows what was REQUESTED and never records what it BUILT.');
      check('mapName is the map that actually stood up',
        read.mapName === REAL_MAP,
        'expected "' + REAL_MAP + '", got ' + JSON.stringify(read.mapName));
      check('mapLoadFailed is false when the map really loaded',
        read.mapLoadFailed === false,
        'expected false, got ' + JSON.stringify(read.mapLoadFailed));
      if (read.mapName) observed.maps.add(read.mapName);
      await page.close();
    }

    // ── ARM B — THE BUG. A map that does not exist. ─────────────────────────────────────────
    console.log('\nARM B — host a MISSING map (' + MISSING_MAP + '): the game must NOT claim it');
    {
      const { page, read } = await hostAndRead(browser, port, 'MAPID_B', { mapName: MISSING_MAP, killLimit: 5 });
      observed.net.push('host-missing-map-fallback');
      check('an arena still stood up (the game recovered — we are grading a LIVE session)',
        read.hasArena,
        'no arena: the session never started, so nothing below would mean anything.');
      // FAIL-SAFE, NOT FAIL-OPEN (Standard 53). "mapName is not the missing map" is a NEGATIVE
      // assertion, and a negative assertion is satisfied by a machine that never ran: on the
      // pre-082 build mapName is `undefined`, which is dutifully !== the missing map, and this
      // check PASSED GREEN against the very bug it exists to catch. I watched it do it. So the
      // precondition is welded into the assertion — the game must have DECLARED something, and
      // that something must not be the map that 404'd.
      check('THE LIE IS DEAD: the game declared an identity, and it is NOT the requested-but-absent map',
        read.declared && read.mapName !== MISSING_MAP,
        !read.declared
          ? 'the game declared NOTHING (mapName absent), so it cannot be said to have avoided the lie — ' +
            'it simply has no answer. A missing declaration is a FAILURE here, never a pass.'
          : 'the game reports it is standing on "' + read.mapName + '" — a map that 404\'d and never ' +
            'built anything. THIS IS THE BUG: a map that never loaded, reported as the one you are playing.');
      check('mapName names what IS standing (the built-in arena)',
        read.mapName === DEFAULT_ID,
        'expected "' + DEFAULT_ID + '", got ' + JSON.stringify(read.mapName));
      check('mapLoadFailed is TRUE — the substitution is observable',
        read.mapLoadFailed === true,
        'expected true, got ' + JSON.stringify(read.mapLoadFailed) + '. Without this flag the ' +
        'fallback is indistinguishable from choosing the default on purpose.');
      check('mapRequested still remembers what was asked for',
        read.mapRequested === MISSING_MAP,
        'expected "' + MISSING_MAP + '", got ' + JSON.stringify(read.mapRequested));
      if (read.mapName) observed.maps.add(read.mapName);
      await page.close();
    }

    // ── ARM C — THE DISCRIMINATOR. Same arena as B, opposite meaning. ───────────────────────
    console.log('\nARM C — host the DEFAULT deliberately: same arena as B, and it must NOT read as a failure');
    {
      const { page, read } = await hostAndRead(browser, port, 'MAPID_C', { mapName: DEFAULT_ID, killLimit: 5 });
      observed.net.push('host-default-on-purpose');
      check('mapName is the built-in arena',
        read.mapName === DEFAULT_ID,
        'expected "' + DEFAULT_ID + '", got ' + JSON.stringify(read.mapName));
      check('mapLoadFailed is FALSE — choosing the default is not a failure',
        read.mapLoadFailed === false,
        'expected false, got ' + JSON.stringify(read.mapLoadFailed) + '. B and C build the SAME ' +
        'arena; if this flag cannot tell them apart, the game cannot report a silent substitution.');
      if (read.mapName) observed.maps.add(read.mapName);
      await page.close();
    }

    // ── ARM D — THE CLIENT. The second machine nobody has ever connected. ───────────────────
    console.log('\nARM D — a CLIENT joins the host\'s room: it builds its OWN arena, so it must declare its OWN identity');
    {
      const hostPage = (await H.newGamePage(browser, port, { shim: true })).page;
      await H.waitInPage(hostPage, 'typeof window.startFFAHost === "function"',
        { timeoutMs: PAGE_TIMEOUT, label: 'host page modeFFA loaded' });
      await hostPage.evaluate((m) => { window.startFFAHost('MAPID_D', { mapName: m, killLimit: 5, maxPlayers: 8 }, null); }, REAL_MAP);
      await H.waitInPage(hostPage, '!!(window.getFFAState && window.getFFAState() && window.getFFAState().arena)',
        { timeoutMs: PAGE_TIMEOUT, label: 'host arena built' });

      const clientPage = (await H.newGamePage(browser, port, { shim: true })).page;
      await H.waitInPage(clientPage, 'typeof window.joinFFAGame === "function"',
        { timeoutMs: PAGE_TIMEOUT, label: 'client page modeFFA loaded' });
      await clientPage.evaluate(() => { window.joinFFAGame('MAPID_D', null, null); });
      await H.waitInPage(clientPage, '!!(window.getFFAState && window.getFFAState() && window.getFFAState().arena)',
        { timeoutMs: PAGE_TIMEOUT, label: 'CLIENT arena built' });

      const read = await readIdentity(clientPage);
      observed.roles.add('client'); observed.net.push('client-join-declares-identity');
      check('the CLIENT declares a map identity too',
        read.declared,
        'the client state has no mapName field. setupClient builds its own arena and must name it: ' +
        'a client whose fetch fails is standing on DIFFERENT GEOMETRY from the host, and nothing ' +
        'anywhere would say so.');
      check('the client names the room\'s real map',
        read.mapName === REAL_MAP,
        'expected "' + REAL_MAP + '", got ' + JSON.stringify(read.mapName) + '. The client re-fetches ' +
        'the map BY ID from the server\'s room settings — if that id is not fetchable the client ' +
        'silently falls back to the built-in arena while the host plays the real map.');
      check('the client did not silently fall back',
        read.mapLoadFailed === false,
        'expected false, got ' + JSON.stringify(read.mapLoadFailed));
      if (read.mapName) observed.maps.add(read.mapName);
      await clientPage.close();
      await hostPage.close();
    }

    // ── ARM E — THE CONSUMER. coverage.js must not record a map that never loaded. ──────────
    console.log('\nARM E — the coverage collector: it must record what STOOD UP, never what was asked for');
    {
      const page = (await H.newGamePage(browser, port, { shim: true })).page;
      await H.waitInPage(page, 'typeof window.startFFAHost === "function"',
        { timeoutMs: PAGE_TIMEOUT, label: 'modeFFA loaded' });
      await H.waitInPage(page, 'typeof window.getHeroById === "function"',
        { timeoutMs: PAGE_TIMEOUT, label: 'heroes loaded' });

      await page.evaluate((m) => { window.startFFAHost('MAPID_E', { mapName: m, killLimit: 5, aiCount: 1 }, null); }, MISSING_MAP);
      await H.waitInPage(page,
        '!!(window.getFFAState && window.getFFAState() && window.getFFAState().arena && ' +
        ' window.getFFAState().players && window.getFFAState().localId && ' +
        ' window.getFFAState().players[window.getFFAState().localId])',
        { timeoutMs: PAGE_TIMEOUT, label: 'local player exists (the collector needs one)' });

      // Install and call the REAL collector from tools/coverage.js. An earlier draft of this arm
      // re-implemented the collector's logic inline and asserted against that — which would have
      // graded a COPY of coverage.js while reporting on coverage.js (Standard 6). The subject of
      // this arm is that module, so this arm must execute that module.
      await installCoverageCollector(page);
      const cov = await page.evaluate((requested) => {
        const recorded = window.__covRecord(requested);   // the real one
        return {
          heroRecorded: recorded,                          // null in FFA — no hero is picked yet
          maps: window.__cov.maps,
          mapLoadFailed: window.__cov.mapLoadFailed,
          mapDeclarationMissing: window.__cov.mapDeclarationMissing
        };
      }, MISSING_MAP);

      // POSITIVE CONTROL, and it is the whole reason the next check means anything. "The collector
      // did not record the bad map" is ALSO what you get from a collector that recorded NOTHING —
      // and that is not hypothetical: before this run, __covRecord returned null in FFA at its
      // HERO guard (the FFA local player has no _heroId until the select flow runs), so it exited
      // before reaching the map code and reported a clean, quiet, empty zero. That empty green is
      // what this check exists to make impossible.
      check('the collector actually OBSERVED the session (it saw the declaration)',
        cov.mapDeclarationMissing === false,
        'the collector reports it found no map declaration — it either never ran, or the game ' +
        'never declared. Either way every check below is vacuous.');
      check('the collector marks the run as a FAILED map load',
        cov.mapLoadFailed === true,
        'expected true, got ' + JSON.stringify(cov.mapLoadFailed) + ' — the collector must refuse ' +
        'to grade assertions made against an arena the caller did not select.');
      observed.net.push('coverage-records-what-stood-up');
      // Same fail-open trap as arm B, same fix: "the bad map is absent from the list" is ALSO true
      // of an EMPTY list, and an empty list is what a collector that never ran produces. It must
      // have recorded something before its silence about the bad map means anything.
      check('coverage recorded SOMETHING, and the map that 404\'d is not in it',
        cov.maps.length > 0 && cov.maps.indexOf(MISSING_MAP) === -1,
        cov.maps.length === 0
          ? 'coverage recorded NO maps at all. "It did not record the bad map" is then vacuously ' +
            'true and proves nothing — this is the empty green, not a pass.'
          : 'coverage recorded "' + MISSING_MAP + '" as COVERED. It never loaded. This is the exact ' +
            'over-claim 082 exists to delete: a map reported as tested that the game never stood up.');
      check('coverage records the arena that actually stood up',
        cov.maps.indexOf(DEFAULT_ID) !== -1,
        'expected the built-in arena to be recorded as what ran; got ' + JSON.stringify(cov.maps));
      await page.close();
    }

    // ── DERIVED coverage line — emitted by the run, never typed (Standard 49). ──────────────
    const line = 'COVERAGE MODES=[' + [...observed.modes].join(',') + ']' +
                 ' ROLES=[' + [...observed.roles].join(',') + ']' +
                 ' MAPS=[' + [...observed.maps].join(',') + ']' +
                 ' HEROES=[]' +
                 ' NET=[' + observed.net.join(',') + ']';
    console.log('\n' + line);
    console.log('HEROES=[] is an AUDITED ZERO: this net drives no hero and says so, rather than ' +
                'inheriting a list it did not exercise.');

    if (failures.length) {
      console.error('\n🔴 ' + failures.length + ' CHECK(S) FAILED — the code is wrong:');
      failures.forEach((f) => console.error('   - ' + f));
      exitCode = 1;
    } else {
      console.log('\n✅ ALL CHECKS PASSED — the game says which map it loaded, and says when it did not.');
      exitCode = 0;
    }
  } catch (e) {
    // Infrastructure, never a verdict: it must never be reported as "your code is broken", and
    // never as green either.
    const msg = e instanceof Blocked ? e.message : ((e && e.stack) || String(e));
    console.error('\n🚧 BLOCKED (could not verify — this is NOT a green and NOT a red):\n   ' + msg);
    exitCode = 2;
  } finally {
    // REACHED ON EVERY PATH NOW, because nothing above calls process.exit(). See `Blocked`.
    try { if (browser) await browser.close(); } catch (e) {}
    try { if (server) H.stopServer(server); } catch (e) {}
  }
  // The world is tidy; NOW set the verdict.
  process.exit(exitCode);
})();
