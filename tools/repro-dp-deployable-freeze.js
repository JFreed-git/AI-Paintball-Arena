// Task 101 — REPRODUCE the Drone Pilot deployable freeze (turret + drone stop; pilot's body still works).
//
// STAGE 1 (this file, for now): the BASELINE + instrumentation. Drive a DP in the Training Range, deploy
// the CC, enter turret mode and try to FIRE, toggle to drone mode and try to MOVE — and record the state
// the whole time (_dpMode, ammo pool/private buffers, _suppressFireUntilRelease, drone alive/rebuilding).
//
// WHY a baseline first: the operator's freeze is intermittent ("that same stuck round" — trigger unknown).
// Before hunting the trigger I must know whether the deployables even work in the CLEAN case. If they do,
// the freeze is upstream (the input-WRITE path applyLocalInput, or a state that gets stuck over a round/
// respawn) — NOT the deployable tick itself. If they DON'T, the freeze is right here. Either way this
// narrows the search and gives a red-first anchor.
//
// This drives am.update(dt) BY HAND (like verify-dronepilot-cc.js) so it is load-immune and needs no game
// loop. NOTE: driving am.update directly means player.input is set HERE — this stage exercises the
// DEPLOYABLE TICK's response to known input + mode, NOT the real-loop input-write path (applyLocalInput).
// Stage 2 (a follow-up) will drive the REAL simulateHostTick via driveToLiveRound to exercise that path.
//
// Self-boots on an ephemeral port via harness-server (no :3000). Exit: 0 = deployables worked in the clean
// case (baseline established) | 1 = a deployable is frozen in the clean case (freeze found here) |
// 2 = could-not-run (infra).

const puppeteer = require('./require-puppeteer');
const {
  findFreePort, startServer, stopServer,
  launchGameBrowser, newGamePage, waitInPage
} = require('../tests/harness-server');
const { installCoverageCollector } = require('./coverage');   // provides window.__startAndWaitForPlayer

const T = Number(process.env.HARNESS_TIMEOUT_MS || 180000);

function pass(m) { console.log('  \x1b[32mPASS\x1b[0m ' + m); }
function fail(m) { console.log('  \x1b[31mFAIL\x1b[0m ' + m); failures++; }
let failures = 0;

(async () => {
  let server, browser;
  try {
    const port = await findFreePort();
    server = await startServer(port);
    const launched = await launchGameBrowser(puppeteer, { timeoutMs: T });
    browser = launched.browser;
    const page = (await newGamePage(browser, port, { shim: launched.needsShim })).page;

    const pageErrors = [];
    const IGNORE = [/pointer lock/i, /Failed to load resource/i, /WebGL/i];
    const noise = t => IGNORE.some(r => r.test(t));
    page.on('pageerror', e => { const t = (e && e.message) || String(e); if (!noise(t)) pageErrors.push(t); });
    page.on('console', m => { if (m.type() === 'error' && !noise(m.text())) pageErrors.push('console.error: ' + m.text()); });

    await waitInPage(page, 'typeof window.startTrainingRange === "function"',
      { timeoutMs: T, label: 'startTrainingRange exposed' });
    // The HEROES fallback omits dronePilot; wait for the real hero JSON with its abilities (task-039 M8).
    await waitInPage(page,
      "!!(window.HEROES || []).find(h => h.id === 'dronePilot' && h.abilities && h.abilities.length)",
      { timeoutMs: T, label: 'dronePilot hero JSON loaded with abilities' });
    // Installs window.__startAndWaitForPlayer (waits on the player, not a fixed sleep) + the coverage recorder.
    await installCoverageCollector(page);

    const out = await page.evaluate(async () => {
      const st = await window.__startAndWaitForPlayer('dronePilot');
      const player = st && st.player;
      if (!player) return { error: 'no local player' };
      const am = player.abilityManager;
      if (!am) return { error: 'no abilityManager' };
      player.input = player.input || {};

      const res = {};

      // ── Deploy the Command Center ──
      am.activate('deployCommandCenter');
      am.update(16);
      player.input.fireDown = true; am.update(16); player.input.fireDown = false;  // confirm placement
      am.update(3500); am.update(16);                                              // build completes (3000ms)
      const cc = player._dpCC;
      res.deploy = {
        hasCC: !!(cc && cc.entity), hasDrone: !!(player._dpDrone && player._dpDrone.entity),
        mode: player._dpMode
      };
      if (!cc || !cc.entity) return Object.assign(res, { error: 'CC not built' });

      // ── Enter turret mode (place pilot at the door first — dpEnterExit needs dist<=2.5) ──
      player.position.set(cc.doorCenter.x, cc.position.y + 1, cc.doorCenter.z);
      player.feetY = cc.position.y;
      const enteredTurret = am.activate('dpEnterExit');
      am.update(16);
      res.enterTurret = { activated: enteredTurret, mode: player._dpMode };

      // ── TURRET FIRE baseline: hold fire ~2s of ticks, watch ammo drain ──
      // Clear _suppressFireUntilRelease first: the CC-deploy confirm (fireDown) sets it, and the ONLY code
      // that clears it is applyLocalInput (modeFFA.js:1687) on fire-release — which this hand-driven net
      // bypasses. In the real loop applyLocalInput runs every frame and clears it. Deleting it here
      // simulates that release so we test the turret-fire TICK, not the net's own bypassed suppress.
      delete player._suppressFireUntilRelease;
      player._dpLastBulletFireTime = 0;   // reset the cooldown key so a fresh shot is unambiguous
      const tBefore = { pad: cc.padBullets, turret: cc.turretBullets, fireKey: player._dpLastBulletFireTime || 0 };
      player.input.fireDown = true;
      for (let k = 0; k < 40; k++) am.update(50);   // ~2s of dt
      player.input.fireDown = false;
      const tAfter = { pad: cc.padBullets, turret: cc.turretBullets, fireKey: player._dpLastBulletFireTime || 0 };
      // The fire signal is _dpLastBulletFireTime advancing, NOT total ammo drop: _dpFireBullet's cooldown
      // is performance.now()-based (abilities.js:2909), so a tight hand-driven loop fires ONCE then
      // cooldown-gates (real wall-clock barely moves), and ammo regen can mask the single decrement.
      res.turretFire = {
        before: tBefore, after: tAfter, mode: player._dpMode,
        fired: tAfter.fireKey > tBefore.fireKey
      };

      // ── Toggle to drone mode ──
      const toggled = am.activate('dpToggleDroneTurret');
      am.update(16);
      const drone = player._dpDrone;
      res.toggleDrone = {
        activated: toggled, mode: player._dpMode,
        droneAlive: !!(drone && drone.alive), rebuilding: !!(drone && drone.rebuilding)
      };

      // ── DRONE MOVE baseline: hold a move direction ~2s, watch position change ──
      const p0 = (drone && drone.entity) ? drone.entity.position.clone() : null;
      player.input.moveX = 1; player.input.moveZ = -1; player.input.jumpHeld = true;
      for (let k = 0; k < 40; k++) am.update(50);
      player.input.moveX = 0; player.input.moveZ = 0; player.input.jumpHeld = false;
      const p1 = (drone && drone.entity) ? drone.entity.position.clone() : null;
      res.droneMove = {
        before: p0 ? { x: p0.x, y: p0.y, z: p0.z } : null,
        after: p1 ? { x: p1.x, y: p1.y, z: p1.z } : null,
        mode: player._dpMode,
        moved: (p0 && p1) ? (p0.distanceTo(p1) > 0.1) : false
      };

      return res;
    });

    console.log('\n── DP deployable baseline (clean training-range case) ──');
    console.log(JSON.stringify(out, null, 2));

    if (out.error) { console.error('  setup error: ' + out.error); process.exitCode = 2; }
    else {
      out.deploy.hasCC ? pass('CC + drone built') : fail('CC not built');
      out.enterTurret.mode === 'turret' ? pass('entered turret mode') : fail('did not enter turret mode: ' + out.enterTurret.mode);
      out.turretFire.fired ? pass('TURRET FIRES in the clean case (_dpLastBulletFireTime advanced; ' +
        'wall-clock cooldown limits a tight loop to one shot)')
        : fail('TURRET FROZEN in the clean case — _dpFireBullet never fired');
      out.toggleDrone.mode === 'drone' ? pass('toggled to drone mode') : fail('did not toggle to drone: ' + out.toggleDrone.mode);
      out.droneMove.moved ? pass('DRONE MOVES in the clean case')
        : fail('DRONE FROZEN in the clean case — position unchanged');
    }

    console.log('\n── Page errors ──');
    pageErrors.length === 0 ? pass('no page errors') : fail('page errors: ' + JSON.stringify(pageErrors.slice(0, 5)));

    if (!process.exitCode) console.log('\n\x1b[32mBASELINE: deployables work in the clean case (freeze needs a trigger — Stage 2)\x1b[0m');
    else if (process.exitCode === 1) console.log('\n\x1b[31mFREEZE REPRODUCED in the clean case\x1b[0m');
    process.exitCode = process.exitCode || (failures ? 1 : 0);
  } catch (err) {
    console.error('\n\x1b[31mINFRASTRUCTURE (not an assertion)\x1b[0m: ' + ((err && err.message) ? err.message.split('\n')[0] : err));
    process.exitCode = 2;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) stopServer(server);
  }
})();
