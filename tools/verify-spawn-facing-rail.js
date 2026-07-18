// RUNNER: manual
//
// ⚠️ THIS SAID `RUNNER: auto` AND THAT WAS A FALSE PROMISE. It is manual until the launcher is fixed.
//
// The declaration is a claim about THIS net (headless, ephemeral port, 0/1/2 exit contract) — every
// clause of which is true. But it says nothing about the LAUNCHER underneath it, and that is where the
// hazard lives: this net calls the shared launchGameBrowser(), which passes `channel: "chrome"`
// (tests/harness-server.js:253) and starts the operator's real Chrome.app. On macOS that gets a DOCK
// ICON even under --headless=new. Headless is not invisible. Eight agents x repeated suite runs put 41
// Chrome processes on the operator's machine and ended a session.
//
//   `auto` IS NOT A PROPERTY OF THE NET. IT IS A PROPERTY OF THE NET *PLUS THE LAUNCHER IT CALLS*.
//
// I knew this and I put it in a hub message. A message dies with the session, and the agents most likely
// to break a rule are the ones who respawned after it was announced — so the runner (078) would have
// read `auto` off this line and done exactly the thing that stopped us. Crew Std 118: a constraint that
// must survive a respawn is a FILE, not a message.
//
// TO RESTORE `auto` — AND READ THE CONDITION CAREFULLY, BECAUSE IT HAS ALREADY BEEN MISREAD ONCE:
//
//   FLIP THIS LINE IN THE SAME COMMIT THAT PUTS THE FIXED LAUNCHER ON *THIS* TREE.
//
// Not when someone has fixed the launcher SOMEWHERE. The condition is about the tree this file is
// standing on, because that is the launcher this net will actually call. 078 fixed
// tests/harness-server.js on `worker-8/task-078` — and while this file's branch still carried the
// UNCONDITIONAL `channel:'chrome'` at line 253, flipping to `auto` here would have re-armed the exact
// landmine, with the exact reasoning that planted it. "The fix reaches me for free" is true of the
// MERGE, not of the day the fix was written.
//
// Verify before flipping — one command, no browser:
//   grep -c "channel: *'chrome'" tests/harness-server.js     # must be OPT-IN only, not line 253
//
// No other edit is needed: this net calls the SHARED launcher, so the fix does reach it for free once
// it is actually here. That is the payoff for not hand-rolling the boot.
//
// (This line used to read: "Headless, self-boots on an ephemeral port, exit contract 0/1/2, both arms
// fired on the tip" — offered as the JUSTIFICATION for `auto`. Every clause of it is true. I checked
// each one. And not one of them asks whether the thing appears on the operator's SCREEN, which was the
// only question that mattered. I validated port hygiene and called it safety.)
//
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
    // ── THE LOCAL PLAYER'S SPAWN IS DEALT AT RANDOM, AND 2 OF THE 8 CARRY NO FACING.
    // So on ~25% of runs the local would draw a facing-0 spawn and the CAMERA assertion —
    // the operator's actual bug — could not discriminate: a rail-less build would produce
    // the same yaw 0 and "pass".
    //
    // The tempting shortcut is to lean on the body-yaw result and reason "the camera is set
    // by the same call, so it must be fine." THAT IS STANDARD 35, and it is exactly the
    // reasoning that produced the mover seam. So instead: RE-DEAL until the local actually
    // draws a spawn that can discriminate. Bounded — if it never happens, that is an
    // honest exit 2, never a green.
    const MAX_DEALS = 6;
    for (let attempt = 1; attempt <= MAX_DEALS; attempt++) {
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

      r = await page.evaluate(async (cfg) => {
        const st = window.getFFAState();

        // ── GROUND TRUTH COMES FROM THE MAP, NOT FROM THE GAME'S OWN SPAWN ARRAY. ─────────
        // The first version of this net read the expected facing out of `st.spawnsFFA` —
        // and that array is DOWNSTREAM of the rail under test. On a rail-less build the
        // rebuild drops `facing`, so every expectation read back as null, nothing could
        // discriminate, and THE BUG LAUNDERED ITSELF INTO exit 2 (Standard 29: "can the bug
        // under test cause a BLOCKED? If yes, your poll is wrong."). It did — three times.
        //
        // So the oracle now asks the LOADER, which sits upstream of modeFFA entirely and
        // cannot be silenced by the defect: fetchMapData + getMapSpawnsForMode are the same
        // calls the map gate uses. A missing rail now produces a RED, which is the point.
        //
        // And the unit comes from the boundary, not from this file. The first version of
        // this gate read `s.facing` raw, as radians — the same misconception modeFFA.js
        // had — so it agreed with the rail it was grading and could only ever confirm it.
        // Upstream is not enough: an oracle can sit upstream of the bug and still share it.
        if (typeof window.spawnFacingRadians !== 'function') {
          throw new Error('window.spawnFacingRadians is missing — mapSchema.js owns the `facing` ' +
            'unit (degrees). Refusing to assert a yaw against a unit nobody defines.');
        }
        if (Math.abs(window.spawnFacingRadians({ facing: 180 }) - Math.PI) > 1e-9) {
          throw new Error('control failed: spawnFacingRadians({facing:180}) != PI — the boundary ' +
            'is not converting degrees, so this gate cannot see the bug it exists for.');
        }
        const mapData = await window.fetchMapData(cfg.map);
        const spawns = (window.getMapSpawnsForMode(mapData, cfg.mode) || []).map(s => ({
          id: s.id,
          x: s.position[0], z: s.position[2],
          // `yaw`, not `facing`. The map stores DEGREES; the engine runs on RADIANS. Calling
          // this field `facing` while holding radians is exactly the confusion that put 33
          // spawns into a wall, and it is not getting a second run at it in the gate.
          yaw: window.spawnFacingRadians(s)   // degrees -> radians, at the owner's boundary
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
        return { spawns, players, cameraYaw: cam };
      }, { map: DRIVEN_MAP, mode: 'ffa' });
      r.attempt = attempt;

      // Did the local draw a spawn that can actually tell a railed build from a rail-less one?
      const loc = r.players.filter(p => p.isLocal)[0];
      const sp = loc && r.spawns.filter(s => Math.abs(s.x - loc.x) < 0.5 && Math.abs(s.z - loc.z) < 0.5)[0];
      const localCanDiscriminate = sp && Math.abs(sp.yaw) > EPS;

      await page.close();
      if (localCanDiscriminate) {
        console.log('  (deal ' + attempt + ': the local player drew a spawn with a non-zero facing — ' +
                    'the camera check can discriminate)');
        break;
      }
      if (attempt === MAX_DEALS) {
        throw new Error('after ' + MAX_DEALS + ' deals the local player never drew a spawn with a ' +
                        'non-zero facing, so the CAMERA assertion could never discriminate. ' +
                        'Refusing to report a green on the operator\'s own bug.');
      }
      console.log('  (deal ' + attempt + ': local drew a facing-0 spawn — re-dealing, a green ' +
                  'from this deal would prove nothing about the camera)');
    }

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
    const want = sp.yaw;   // from the MAP via the BOUNDARY — upstream of the rail, and in the rail's unit
    if (Math.abs(want) > EPS) discriminating++;         // a case a rail-less build CANNOT pass
    if (p.yaw === null || Math.abs(p.yaw - want) > EPS) {
      yawWrong.push({ id: p.id, want, got: p.yaw });
    }
    if (p.isLocal) localRow = { want, camera: r.cameraYaw };
  }

  console.log('\n  map ' + DRIVEN_MAP + '   ' + r.players.length + ' players   ' +
              r.spawns.length + ' spawns   ' + matched + ' standing exactly on a spawn');
  console.log('  spawns the MAP gives a non-zero `facing`: ' +
              r.spawns.filter(s => Math.abs(s.yaw) > EPS).length + '\n');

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
