// DOES THE GAME ACTUALLY *HONOUR* A SPAWN'S `facing`?
//
// ── WHY THIS FILE EXISTS, AND WHY THE OTHER GATE CANNOT ANSWER IT ───────────────────────
// `tools/verify-spawn-facing.js` reads the MAP JSON and raycasts. It proves the DATA is
// sane. It NEVER BOOTS THE GAME — so it cannot see whether modeFFA reads `facing` at all.
//
//   Author 33 facings, build NO rail, and the other gate goes GREEN
//   while every player still spawns at yaw 0, staring at the same wall.
//
// That is this repo's founding disease — a green that answers a different question than the
// one asked (Standard 5) — and it would have been MY gate certifying MY bug. So: this net
// boots a real FFA host, deals real spawns, and asks the PRODUCT which way the bodies point.
//
// ── WHAT IT ASSERTS ─────────────────────────────────────────────────────────────────────
//   1. every player's entity yaw  ==  the `facing` of the spawn they were actually dealt
//   2. the LOCAL player's CAMERA yaw == their spawn's facing   <- the operator's actual bug
//      (for the local player the look direction IS the camera; the mesh is hidden)
//
// It matches each player to their spawn BY POSITION — asserting on DATA, never on a label
// (Standard 10). Nothing here is told which spawn a player got; it reads where they stand.
//
// ── THE SCENARIO IS CHOSEN, NOT HOPED FOR ───────────────────────────────────────────────
// Quadrants/ffa has exactly 8 spawn points and 6 of them carry a non-zero `facing`. Eight
// players deal WITHOUT REPLACEMENT, so all 8 spawns — and therefore all 6 authored facings —
// are dealt every single run. The discriminating cases cannot fail to occur by luck of a
// random deal. If a future map edit breaks that, the PRECONDITION below goes loud (exit 2),
// it does not quietly pass an easier scenario (Standard 15/16).
//
// ── IT CANNOT HIDE BEHIND exit 2 (Standard 29) ──────────────────────────────────────────
// The readiness poll waits for "8 players exist with positions" — something the BROKEN build
// satisfies perfectly well (it creates and places players; it simply never TURNS them). So a
// missing rail produces a RED, not a timeout.
//
// Usage:  node tools/verify-spawn-facing-rail.js
// Exit:   0 = green | 1 = a real RED | 2 = COULD NOT FINISH (no verdict reached)

const puppeteer = require('./require-puppeteer');
const {
  findFreePort, startServer, stopServer,
  launchGameBrowser, newGamePage, waitInPage
} = require('../tests/harness-server');

const T = Number(process.env.HARNESS_TIMEOUT_MS || 180000);

const DRIVEN_MAP = 'Quadrants';   // 8 ffa spawns, 6 of them authored with a facing
const DRIVEN_HERO = 'marksman';
const BOTS = 7;                   // + 1 local human = 8 players = 8 spawns, dealt exactly
const EPS = 1e-3;

let failures = 0;
const covered = [];
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
function pass(n, d) { covered.push(slug(n)); console.log('  \x1b[32mPASS\x1b[0m ' + n + (d ? '  — ' + d : '')); }
function fail(n, d) { failures++;            console.log('  \x1b[31mFAIL\x1b[0m ' + n + (d ? '  — ' + d : '')); }

(async () => {
  const port = await findFreePort();
  const server = await startServer(port);
  const launched = await launchGameBrowser(puppeteer, { timeoutMs: T });
  const browser = launched.browser;
  let r;

  try {
    const { page } = await newGamePage(browser, port, { shim: launched.needsShim, timeoutMs: T });
    await waitInPage(page, 'typeof window.startFFAHost === "function"',
      { timeoutMs: T, label: 'startFFAHost to be exposed' });

    await page.evaluate((cfg) => {
      window.alert = function () {};
      const aiConfigs = [];
      for (let i = 0; i < cfg.bots; i++) {
        aiConfigs.push({ heroId: cfg.hero, difficulty: 'Medium', name: '[AI] Bot ' + (i + 1) });
      }
      window.startFFAHost('FACINGRAIL', { mapName: cfg.map, killLimit: 5, aiConfigs }, null);
    }, { map: DRIVEN_MAP, hero: DRIVEN_HERO, bots: BOTS });

    // POLL A POST-CONDITION, never a clock. And poll for something A BROKEN BUILD CAN STILL
    // SATISFY: players existing and placed. A build with no rail places them fine — it just
    // never turns them — so the bug reaches an ASSERTION instead of laundering into a timeout.
    await waitInPage(page, `(function () {
      var st = window.getFFAState && window.getFFAState();
      if (!st || !st.players || !st.spawnsFFA || !st.spawnsFFA.length) return false;
      var ids = Object.keys(st.players);
      if (ids.length < ${BOTS + 1}) return false;
      for (var i = 0; i < ids.length; i++) {
        var e = st.players[ids[i]].entity;
        if (!e || !e.position) return false;
      }
      return true;
    })()`, { timeoutMs: T, label: 'all ' + (BOTS + 1) + ' players to exist and be placed' });

    r = await page.evaluate(() => {
      const st = window.getFFAState();
      const spawns = st.spawnsFFA.map(s => ({
        x: s.position.x, z: s.position.z,
        facing: (typeof s.facing === 'number' ? s.facing : null)   // null = the field never arrived
      }));

      const players = Object.keys(st.players).map(id => {
        const e = st.players[id].entity;
        return {
          id,
          isLocal: id === st.localId,
          x: e.position.x, z: e.position.z,
          yaw: (typeof e.yaw === 'number' ? e.yaw : null)
        };
      });

      const cam = (typeof camera !== 'undefined' && camera) ? camera.rotation.y : null;
      return { spawns, players, cameraYaw: cam, mapName: st.mapName || null };
    });

  } finally {
    await browser.close();
    await stopServer(server);
  }

  // ── Match every player to the spawn they are STANDING ON. Data, not labels.
  const near = (a, b) => Math.abs(a - b) < 0.5;
  let matched = 0, discriminating = 0, yawWrong = [];
  let localRow = null;

  for (const p of r.players) {
    const sp = r.spawns.filter(s => near(s.x, p.x) && near(s.z, p.z))[0];
    if (!sp) continue;            // offset/fallback placement — not an exact spawn, skip it
    matched++;
    const want = sp.facing === null ? 0 : sp.facing;    // absent facing => 0 => today's behaviour
    if (Math.abs(want) > EPS) discriminating++;         // a case a rail-less build CANNOT pass
    if (p.yaw === null || Math.abs(p.yaw - want) > EPS) {
      yawWrong.push({ id: p.id, want, got: p.yaw });
    }
    if (p.isLocal) localRow = { want, camera: r.cameraYaw };
  }

  console.log('\n  map ' + DRIVEN_MAP + '   ' + r.players.length + ' players   ' +
              r.spawns.length + ' spawns   ' + matched + ' standing exactly on a spawn');
  console.log('  spawns carrying a `facing` that reached the game: ' +
              r.spawns.filter(s => s.facing !== null && Math.abs(s.facing) > EPS).length + '\n');

  // ── THE PRECONDITION, ASSERTED AND LOUD. A green must mean the hard path RAN.
  if (matched === 0) {
    throw new Error('no player is standing on an exact spawn — the deal changed and this ' +
                    'net is measuring nothing. Refusing to conclude.');
  }
  if (discriminating === 0) {
    throw new Error('NOT ASKED: every dealt spawn has facing 0, so a build with NO RAIL would ' +
                    'pass this run identically. The scenario this net exists for did not occur — ' +
                    'pick a map/mode whose spawns carry a facing. This is NOT a pass.');
  }
  pass('the scenario occurred', discriminating + ' of ' + matched +
       ' dealt spawns carry a NON-ZERO facing — a rail-less build cannot pass those');

  // ── 1. EVERY BODY POINTS WHERE ITS SPAWN SAYS.
  if (yawWrong.length === 0) {
    pass('every player faces the way their spawn points',
         matched + ' bodies, all matching their spawn\'s `facing`');
  } else {
    fail('every player faces the way their spawn points',
         yawWrong.length + ' of ' + matched + ' bodies ignore their spawn\'s facing:\n' +
         yawWrong.slice(0, 6).map(w => '           ' + w.id + ': spawn says ' + w.want.toFixed(3) +
                                       ' rad, body is at ' + (w.got === null ? 'NO yaw' : w.got.toFixed(3))).join('\n') +
         '\n         The spawn -> yaw rail is not carrying the field.');
  }

  // ── 2. THE OPERATOR'S ACTUAL BUG: the LOCAL player's CAMERA.
  if (!localRow) {
    console.log('  \x1b[33mNOT ASKED\x1b[0m the local player is not on an exact spawn this run — ' +
                'camera check skipped, and that is NOT a pass.');
  } else if (localRow.camera === null) {
    fail('the local camera faces the way the spawn points', 'no camera rotation could be read');
  } else if (Math.abs(localRow.camera - localRow.want) > EPS) {
    fail('the local camera faces the way the spawn points',
         'spawn says ' + localRow.want.toFixed(3) + ' rad, camera is at ' +
         localRow.camera.toFixed(3) + ' rad. THIS IS THE BUG THE OPERATOR SEES: you spawn ' +
         'looking somewhere the map did not ask for.');
  } else if (Math.abs(localRow.want) <= EPS) {
    console.log('  \x1b[33mNOT ASKED\x1b[0m the local player drew a spawn with facing 0 this run, ' +
                'so the camera check could not discriminate. Not counted as a pass.');
  } else {
    pass('the local camera faces the way the spawn points',
         'camera yaw ' + localRow.camera.toFixed(3) + ' rad == spawn facing ' +
         localRow.want.toFixed(3) + ' rad');
  }

  console.log('\n' + (failures === 0
    ? '\x1b[32mALL CHECKS PASSED\x1b[0m — the spawn -> yaw rail carries the field into the game'
    : '\x1b[31m' + failures + ' FAILED\x1b[0m'));
  console.log('COVERAGE MODES=[ffa] ROLES=[host] HEROES=[' + DRIVEN_HERO + '] MAPS=[' +
              DRIVEN_MAP + '] NET=[' + covered.join(',') + ']');
  process.exit(failures === 0 ? 0 : 1);
})().catch(err => {
  // exit 2 = COULD NOT FINISH. Never shares a code with a real red.
  console.error('\n\x1b[31mCOULD NOT VERIFY (not an assertion failure)\x1b[0m: ' +
    (err && err.message ? String(err.message).split('\n')[0] : err));
  process.exit(2);
});
