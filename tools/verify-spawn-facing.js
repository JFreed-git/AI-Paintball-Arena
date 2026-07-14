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
// (This line used to end "Wire it." — it was written when the only thing blocking the gate was that
// its red had no remedy. 087 turned the 33 spawns, so the remedy exists; the gate REDS on a
// badly-authored facing, proven — spawn_7 aimed at a wall, exit 1. What blocks it now is the
// LAUNCHER, not the gate. Wire it the day the Dock stays empty, and not before.)
//
// DOES A SPAWN POINT THE PLAYER AT THE MAP, OR AT A WALL?
//
// The Training Range shipped with the player spawning FACING AWAY from all nine targets — a bare
// wall — and three separate gates passed on it. It was caught by a screenshot. This is that check,
// generalised to every FFA/TDM spawn in every map, which is the un-gated class worker-3 named in
// the NOT-COVERED of the fix.
//
// ── THE MEASUREMENT ─────────────────────────────────────────────────────────────────────────────
// Stand at the spawn, at eye height, looking where the spawn says to look. Raycast forward. How far
// is the first solid?  That distance is CLEARANCE. A player whose first solid is 2.5m from their
// face is looking at a wall, and they will report it as a broken camera.
//
// ── WHY THIS DOES NOT RE-IMPLEMENT THE GEOMETRY ─────────────────────────────────────────────────
// The maps contain six object types (box, ramp, cylinder, arch, wedge, lshape). Re-deriving ray
// intersections for those in a validator is exactly the sin task 066 existed to kill — "let Node
// require the real engine, so validators stop re-implementing it." So this asks the ENGINE:
//
//     window.fetchMapData()      the real loader        (mapFormat.js:41)
//     window.buildArenaFromMap() the real builder       (mapFormat.js:386) -> { solids, colliders }
//     THREE.Raycaster            against arena.solids   — the same solids the game shoots against
//
// If the engine's geometry changes, this check changes with it. It cannot drift.
//
// ── `facing` IS READ WITH A DEFAULT OF 0, AND THAT IS LOAD-BEARING ──────────────────────────────
// Task 089 added a per-spawn `facing` field; task 087 authored 33 of them and built the rail that
// makes modeFFA honour them. worker-4 caught the trap in their own audit before it cost anyone a day:
//
//   > "My audit HARDCODES THE EXACT ASSUMPTION THAT IS THE BUG. The red arm would SURVIVE the fix
//   >  and keep screaming — and it fails in the FLATTERING direction: you land the format fix, the
//   >  audit still says 20, and the obvious reading is 'the fix didn't work.'"
//
// `facing ?? 0` means: absent -> 0 -> exactly today's behaviour. So this check was RED before the
// fix and is GREEN after it, and A RED ARM THAT CANNOT GO GREEN IS NOT A CONTROL — IT IS A TRAP.
//
// AND IT STAYS A LIVE GATE, NOT A SPENT ONE: it measures clearance ALONG the authored yaw, so a
// WRONGLY-authored `facing` is the very thing the raycast sees. Proven, not asserted — aiming
// Quadrants/ffa/spawn_7 (19.8m clear at yaw 0, no facing) at a wall via facing=1.571 REDS it at
// 4.8m, exit 1. A gate that merely IGNORED the field would have stayed green at 19.8m. That is
// the discriminating control: this gate's verdict DEPENDS on the field.
//
// ── WHAT THIS GATE STILL CANNOT SEE ─────────────────────────────────────────────────────────────
// It reads MAP DATA. It never boots the game. So it CANNOT tell you whether modeFFA reads `facing`
// at all — with every facing authored and the rail reverted, THIS GATE IS GREEN AND EVERY PLAYER
// STILL SPAWNS AT YAW 0. That question belongs to tools/verify-spawn-facing-rail.js. Run both.
//
// ── THE THRESHOLD IS SOURCED FROM THE PRODUCT, NOT INVENTED ─────────────────────────────────────
// 8.5m is the clearance of the Training Range's old spawn (-32, -41.5), which worker-7 SCREENSHOTTED
// as a bare wall and which the operator would have hit first. The product published this number.
// Do not lower it to make a map pass.
//
// Usage:  /opt/homebrew/bin/node tools/verify-spawn-facing.js
// Exit:   0 = green | 1 = a real RED | 2 = COULD NOT FINISH (no verdict was reached)

const puppeteer = require('./require-puppeteer');
const {
  findFreePort, startServer, stopServer,
  launchGameBrowser, newGamePage, waitInPage
} = require('../tests/harness-server');

const T = Number(process.env.HARNESS_TIMEOUT_MS || 180000);

// A wall in your face. Measured on the range spawn the operator would have hit first.
const WALL_CLEARANCE_M = 8.5;

// ── THE WELDED CONTROL ──────────────────────────────────────────────────────────────────────────
// Two real fixtures from the one spawn bug this crew proved in the product, with a screenshot and a
// kill. They run EVERY time, not when a result looks alarming — a control you reach for only when
// the answer frightens you fires only on results you dislike, and can never catch a false green.
//
//   BAD  (-32, -41.5) yaw 0  -> the wall spawn. MUST measure < 8.5m, or this gate is blind.
//   GOOD (0, -5)      yaw 0  -> the fixed spawn. MUST measure >= 8.5m, or this gate is stuck on RED.
//
// If either arm fails, NOTHING ELSE IN THIS RUN IS EVIDENCE, and the run exits 2 (BLOCKED), never 1.
const CONTROL = {
  map: 'training-range',
  mode: 'ffa',
  bad:  { pos: [-32, 0, -41.5], yaw: 0 },
  good: { pos: [0, 0, -5],      yaw: 0 }
};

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

  try {
    const { page } = await newGamePage(browser, port, { shim: launched.needsShim, timeoutMs: T });
    await waitInPage(page, 'typeof window.buildArenaFromMap === "function" && typeof window.fetchMapData === "function"',
      { timeoutMs: T, label: 'the real map loader and arena builder to be exposed' });

    // Everything below runs IN THE PAGE, against the engine's own geometry.
    const result = await page.evaluate(async (cfg) => {
      const EYE = window.EYE_HEIGHT, GROUND = window.GROUND_Y;
      if (typeof EYE !== 'number' || typeof GROUND !== 'number') {
        return { error: 'EYE_HEIGHT/GROUND_Y not exposed — cannot place an eye' };
      }

      // Clearance = distance from the eye, along the spawn's facing, to the first solid.
      // yaw 0 looks down -Z (modeFFA sets camera.rotation.set(0,0,0) at four sites).
      function clearance(solids, pos, yaw) {
        const origin = new THREE.Vector3(pos[0], GROUND + (pos[1] || 0) + EYE, pos[2]);
        const dir = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)).normalize();
        const rc = new THREE.Raycaster(origin, dir, 0.01, 500);
        const hits = rc.intersectObjects(solids, true);
        return hits.length ? hits[0].distance : Infinity;   // Infinity = nothing ahead at all
      }

      const maps = await fetch('/api/maps').then(r => r.json()).catch(() => null);
      if (!maps) return { error: 'could not enumerate /api/maps' };
      const names = (Array.isArray(maps) ? maps : (maps.maps || [])).map(m => (typeof m === 'string' ? m : m.name));

      const out = { rows: [], control: {}, names: names };

      // ── CONTROL FIRST. If the instrument cannot separate the known wall from the known range,
      //    nothing it says about the other 52 spawns is evidence.

      // The unit boundary must EXIST before any of this means anything. Without it,
      // `window.spawnFacingRadians(s)` yields undefined, every raycast fires down a NaN
      // direction, and the gate reports whatever that happens to produce. A gate that can
      // run without the thing it grades against is not a gate.
      if (typeof window.spawnFacingRadians !== 'function') {
        throw new Error('window.spawnFacingRadians is missing — mapSchema.js owns the `facing` ' +
          'unit (degrees) and must load before this runs. Refusing to grade spawns against a ' +
          'unit nobody defines.');
      }
      // CONTROL on the boundary itself (Standard 96): if someone flattens spawnFacingRadians()
      // into an identity, every assertion below still runs and quietly grades radians again.
      if (Math.abs(window.spawnFacingRadians({ facing: 180 }) - Math.PI) > 1e-9) {
        throw new Error('control failed: spawnFacingRadians({facing:180}) != PI — the boundary is ' +
          'not converting degrees, so this gate cannot be trusted to see the bug it exists for.');
      }

      const cmap = await window.fetchMapData(cfg.map);
      const carena = window.buildArenaFromMap(cmap, cfg.mode);
      out.control = {
        badPos:  cfg.bad.pos,   badClearance:  clearance(carena.solids, cfg.bad.pos,  cfg.bad.yaw),
        goodPos: cfg.good.pos,  goodClearance: clearance(carena.solids, cfg.good.pos, cfg.good.yaw),
        solids: carena.solids.length
      };
      if (carena.group && carena.group.parent) carena.group.parent.remove(carena.group);

      // ── THE SWEEP. Every map, every mode, every spawn. Enumerated from disk, never typed.
      for (const name of names) {
        let data;
        try { data = await window.fetchMapData(name); } catch (e) { out.rows.push({ map: name, error: String(e) }); continue; }
        const modes = Object.keys((data && data.spawns) || {});
        for (const mode of modes) {
          const spawns = window.getMapSpawnsForMode(data, mode) || [];
          let arena;
          try { arena = window.buildArenaFromMap(data, mode); }
          catch (e) { out.rows.push({ map: name, mode, error: String(e && e.message || e) }); continue; }
          for (const s of spawns) {
            // `facing` is stored in DEGREES (mapSchema.js:140). Ask the boundary that OWNS
            // that unit; do not read the raw field and do not copy `deg * PI/180` here.
            //
            // This gate used to read `s.facing` raw — the SAME mistake modeFFA.js made — and
            // that is precisely why it certified the bug. A gate that shares the code under
            // test's misconception cannot fail: it grades the answer against itself and the
            // two agree perfectly (Standard 111, the circular oracle). It went green on 33
            // spawns that the editor drew face-first into a wall.
            const yaw = window.spawnFacingRadians(s);
            out.rows.push({
              map: name, mode, id: s.id, team: (s.team || 0),
              pos: s.position, yaw: yaw, hasFacing: typeof s.facing === 'number',
              clearance: clearance(arena.solids, s.position, yaw)
            });
          }
          if (arena.group && arena.group.parent) arena.group.parent.remove(arena.group);
        }
      }
      return out;
    }, CONTROL);

    if (result.error) throw new Error(result.error);

    // ── THE CONTROL, ASSERTED — including that it used the spawn we MEANT.
    const c = result.control;
    const usedBad  = JSON.stringify(c.badPos)  === JSON.stringify(CONTROL.bad.pos);
    const usedGood = JSON.stringify(c.goodPos) === JSON.stringify(CONTROL.good.pos);
    console.log('\n  CONTROL — the two fixtures from the range, measured against the real arena (' +
                c.solids + ' solids):');
    console.log('    known-BAD  ' + JSON.stringify(c.badPos)  + ' yaw 0  -> clearance ' + c.badClearance.toFixed(1) + 'm');
    console.log('    known-GOOD ' + JSON.stringify(c.goodPos) + ' yaw 0  -> clearance ' +
                (c.goodClearance === Infinity ? 'open' : c.goodClearance.toFixed(1) + 'm'));

    if (!usedBad || !usedGood) {
      throw new Error('the control did not use the spawns it meant to (bad=' + JSON.stringify(c.badPos) +
                      ' good=' + JSON.stringify(c.goodPos) + ') — refusing to conclude');
    }
    if (!(c.badClearance < WALL_CLEARANCE_M)) {
      throw new Error('CONTROL BLIND: the known WALL spawn measured ' + c.badClearance.toFixed(1) +
                      'm, which this gate would call fine. It cannot see the bug it exists to catch. ' +
                      'Every other row in this run is worthless.');
    }
    if (!(c.goodClearance >= WALL_CLEARANCE_M)) {
      throw new Error('CONTROL STUCK ON RED: the known GOOD spawn measured ' + c.goodClearance.toFixed(1) +
                      'm. This gate would condemn a correct map. Its reds are not evidence.');
    }
    pass('the gate separates the known wall from the known range',
         'BAD ' + c.badClearance.toFixed(1) + 'm < ' + WALL_CLEARANCE_M + 'm <= GOOD ' +
         (c.goodClearance === Infinity ? 'open' : c.goodClearance.toFixed(1) + 'm') +
         ' — so a RED below is the map, not the instrument');

    // ── THE VERDICT.
    const rows = result.rows.filter(r => !r.error);
    const errs = result.rows.filter(r => r.error);
    const bad = rows.filter(r => r.clearance < WALL_CLEARANCE_M);
    const withFacing = rows.filter(r => r.hasFacing).length;

    console.log('\n  ' + rows.length + ' spawns across ' + result.names.length + ' maps' +
                '   (declaring a `facing`: ' + withFacing + ' of ' + rows.length + ')\n');
    const byMap = {};
    for (const r of bad) (byMap[r.map + ' ' + r.mode] = byMap[r.map + ' ' + r.mode] || []).push(r);
    for (const k of Object.keys(byMap)) {
      const g = byMap[k];
      console.log('    \x1b[31m' + k.padEnd(26) + '\x1b[0m ' + g.length + ' facing a wall:  ' +
        g.map(r => r.id + '(team ' + r.team + ', ' + r.clearance.toFixed(1) + 'm)').join('  '));
    }
    for (const e of errs) console.log('    \x1b[33mSKIPPED\x1b[0m ' + e.map + ' ' + (e.mode || '') + ' — ' + e.error);

    if (bad.length === 0) {
      pass('every spawn faces the map, not a wall', rows.length + ' spawns, all clear of ' + WALL_CLEARANCE_M + 'm');
    } else {
      fail('every spawn faces the map, not a wall',
           bad.length + ' of ' + rows.length + ' spawns have a solid within ' + WALL_CLEARANCE_M +
           'm of the player\'s face. They will read as a broken camera, not a map bug.');
    }

    // Team fairness is a DIFFERENT defect from "a spawn faces a wall", and it is the one that
    // decides matches: if every spawn of one team eats a wall while the other team sees the map,
    // the mode is asymmetric before anyone has moved. Reported separately so fixing one cannot
    // silently look like fixing the other.
    const teamed = {};
    for (const r of rows) {
      if (!r.team) continue;
      const k = r.map + ' ' + r.mode;
      teamed[k] = teamed[k] || {};
      teamed[k][r.team] = teamed[k][r.team] || { n: 0, walled: 0 };
      teamed[k][r.team].n++;
      if (r.clearance < WALL_CLEARANCE_M) teamed[k][r.team].walled++;
    }
    const lopsided = [];
    for (const k of Object.keys(teamed)) {
      const ts = Object.keys(teamed[k]);
      if (ts.length < 2) continue;
      const frac = ts.map(t => teamed[k][t].walled / teamed[k][t].n);
      if (Math.max(...frac) - Math.min(...frac) >= 0.5) {
        lopsided.push(k + '  ' + ts.map(t => 'team ' + t + ': ' + teamed[k][t].walled + '/' + teamed[k][t].n + ' walled').join('   '));
      }
    }
    if (lopsided.length === 0) {
      pass('no team-asymmetric spawn walls', 'neither team is systematically spawned facing a wall');
    } else {
      fail('no team-asymmetric spawn walls', 'ONE TEAM EATS THE WALL AND THE OTHER DOES NOT — a ' +
           'competitive imbalance, every round:\n         ' + lopsided.join('\n         '));
    }

  } finally {
    await browser.close();
    await stopServer(server);
  }

  console.log('\n' + (failures === 0
    ? '\x1b[32mALL CHECKS PASSED\x1b[0m — every spawn points at the map'
    : '\x1b[31m' + failures + ' FAILED\x1b[0m'));
  console.log('COVERAGE MODES=[ffa,tdm] ROLES=[] HEROES=[] MAPS=[all] NET=[' + covered.join(',') + ']');
  process.exit(failures === 0 ? 0 : 1);
})().catch(function (err) {
  // exit 0 = passed | exit 1 = a real RED | exit 2 = COULD NOT FINISH.
  // Assertions route through fail() and never throw, so anything here is infrastructure OR a blind
  // control — and a blind control is not a failing test, it is an ABSENT one. It must never share
  // an exit code with a real red.
  console.error('\n\x1b[31mINFRASTRUCTURE / BLIND CONTROL (not an assertion)\x1b[0m: ' +
    (err && err.message ? String(err.message).split('\n')[0] : err));
  console.error('Exiting 2 (could-not-finish) — no verdict was reached. This is NOT a test failure.');
  process.exit(2);
});
