// Task 101 — STAGE 2: reproduce the DP deployable freeze in a LIVE host FFA round, driving the REAL loop.
//
// Stage 1 (repro-dp-deployable-freeze.js) proved the deployable TICK responds to input when driven by hand
// (am.update + player.input set directly). So the freeze is UPSTREAM — in the real input-delivery path
// (applyLocalInput, gated on state.inputEnabled) or a stuck _dpMode/_suppressFireUntilRelease across a round.
//
// This stage drives the REAL simulateHostTick (rAF-shim loop) with a real host FFA session + a Drone Pilot
// local player, and injects controllable input by OVERRIDING window.getInputState (the one source
// applyLocalInput reads, modeFFA.js:1684). It then, in a LIVE round (inputEnabled true, roundActive true):
//   - deploys the CC, enters turret mode, and checks the turret FIRES via the real input path
//   - snapshots state.inputEnabled / player._suppressFireUntilRelease / player._dpMode throughout
// If the turret fires in the live loop, the deployables work in a live round and the freeze needs a
// round-transition trigger (next stage). If it does NOT fire while the body's own gun WOULD, we've caught
// the input-delivery divergence the operator hit.
//
// Self-boots on an ephemeral port via harness-server. Exit: 0 = deployables respond in the live round |
// 1 = FROZEN in the live round (freeze reproduced) | 2 = could-not-run.

const puppeteer = require('./require-puppeteer');
const {
  findFreePort, startServer, stopServer,
  launchGameBrowser, newGamePage, waitInPage
} = require('../tests/harness-server');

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

    await waitInPage(page, 'typeof window.startFFAHost === "function"', { timeoutMs: T, label: 'startFFAHost exposed' });
    await waitInPage(page,
      "!!(window.HEROES || []).find(h => h.id === 'dronePilot' && h.abilities && h.abilities.length)",
      { timeoutMs: T, label: 'dronePilot hero JSON loaded with abilities' });

    // Override getInputState so applyLocalInput (modeFFA.js:1684) reads OUR controllable input in the real loop.
    await page.evaluate(() => {
      window.__testInput = {
        moveX: 0, moveZ: 0, sprint: false, jump: false, jumpHeld: false,
        fireDown: false, secondaryDown: false, meleePressed: false, reloadPressed: false,
        ability1: false, ability2: false, ability3: false,
        forward: [0, 0, -1]
      };
      window.getInputState = function () { return window.__testInput; };
    });

    // Host a 1-bot FFA and pick the Drone Pilot in the pre-round overlay (synthetic .click — bundled Chromium
    // reports the fixed overlay's cards "not clickable"; the handler is a plain addEventListener('click')).
    await page.evaluate(() => window.startFFAHost('DPFREEZE',
      { mapName: '__default__', aiConfigs: [{ hero: 'marksman', difficulty: 'Easy', team: 0 }] }));
    await waitInPage(page, 'window._heroSelectOpen === true', { timeoutMs: T, label: 'pre-round hero-select open' });
    const picked = await page.evaluate(() => {
      const card = document.querySelector('.hero-card[data-hero-id="dronePilot"]');
      if (!card) return false;
      card.click();
      return true;
    });
    if (!picked) { console.error('  could not find the dronePilot hero card'); process.exitCode = 2; throw new Error('no dronePilot card'); }
    // A single human host: one card click locks in and the round arms after the countdown.
    await waitInPage(page,
      '!!(window.getFFAState && window.getFFAState() && window.getFFAState().match && window.getFFAState().match.roundActive)',
      { timeoutMs: T, label: 'FFA round went live (roundActive) as dronePilot' });

    const out = await page.evaluate(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const st = window.getFFAState();
      const localId = st.localId;
      const entry = st.players[localId];
      const player = entry && entry.entity;
      if (!player) return { error: 'no local player entity' };
      const am = player.abilityManager;
      if (!am) return { error: 'no abilityManager' };
      const isDP = !!(am.getHUDState && am.getHUDState().some &&
        am.getHUDState().some(a => /deployCommandCenter|dpEnterExit|dpToggleDroneTurret/.test(a.id || '')));
      const res = { heroId: entry.heroId, isDP: isDP, snapshots: {} };

      const snap = (label) => {
        res.snapshots[label] = {
          inputEnabled: !!window.getFFAState().inputEnabled,
          roundActive: !!(window.getFFAState().match && window.getFFAState().match.roundActive),
          dpMode: player._dpMode,
          suppress: !!player._suppressFireUntilRelease,
          hasCC: !!(player._dpCC && player._dpCC.entity)
        };
      };
      snap('roundLive');

      // Deploy the CC through the ability manager (deploy itself is not the suspect); confirm placement with
      // fireDown via the REAL input path, let the real loop's am.update build it.
      //
      // CONFIRM TIMING (abilities.js:3251-3255): the confirm needs a RISING edge of fireDown that occurs
      // AFTER the activation frame clears — onTick sets player._dpPrevFire = inp.fireDown at the end of the
      // activation tick (abilities.js:3316), so if fireDown is already HIGH when _dpActivatedFrame clears,
      // _dpPrevFire latches HIGH and the rising edge is never seen → the CC never builds. So: activate,
      // hold fireDown LOW for a few frames (activation frame clears, _dpPrevFire settles false), THEN raise.
      // Also pitch the camera DOWN so the placement raycast (_getFullLookDir reads camera.rotation for the
      // local player, abilities.js:982) hits the ground and yields a valid dest.
      am.activate('deployCommandCenter');
      // The pilot spawned near arena geometry, so the placement overlap-check (abilities.js:3182) rejects
      // the dest. Search a ring of candidate stand-points around the spawn+origin, looking STRAIGHT DOWN
      // so the dest lands right under the pilot on open ground; hold at each until the live loop's onTick
      // recomputes _dpPlaceValid. Keep fireDown LOW throughout (so _dpPrevFire settles false → a clean
      // rising edge later). This is a repro-setup search, NOT part of the freeze under test.
      const spawn = { x: player.position.x, z: player.position.z };
      const cand = [];
      for (const r of [0, 4, 8, 12]) for (const a of [0, 1, 2, 3, 4, 5]) {
        const ang = a * Math.PI / 3;
        cand.push({ x: spawn.x + r * Math.cos(ang), z: spawn.z + r * Math.sin(ang) });
      }
      cand.push({ x: 0, z: 0 });
      let placed = false;
      for (const c of cand) {
        player.position.x = c.x; player.position.z = c.z;
        for (let k = 0; k < 6; k++) {
          if (window.camera) window.camera.rotation.x = -1.45; // ~straight down each frame (loop won't reset rotation)
          await sleep(28);
          if (player._dpPlaceValid) { placed = true; break; }
        }
        if (placed) break;
      }
      res.placeSearch = { placed, tried: cand.length, placeValid: !!player._dpPlaceValid, dest: player._dpPlaceDest };
      // Clean rising edge → confirm the (now valid) placement.
      window.__testInput.fireDown = true;  await sleep(120);
      window.__testInput.fireDown = false; await sleep(3400);  // build completes at buildTimeMs=3000 via the live loop
      snap('afterDeploy');
      const cc = player._dpCC;
      if (!cc || !cc.entity) return Object.assign(res, {
        error: 'CC not built in the live round',
        placeDebug: { placeValid: player._dpPlaceValid, previewing: !!player._dpPreviewing,
          building: !!player._dpBuilding, buildConfirmed: !!player._dpBuildConfirmed,
          buildTimer: player._dpBuildTimer, placeDest: player._dpPlaceDest }
      });

      // Enter turret mode (place pilot at the door first).
      player.position.set(cc.doorCenter.x, cc.position.y + 1, cc.doorCenter.z);
      player.feetY = cc.position.y;
      const enteredTurret = am.activate('dpEnterExit');
      await sleep(100);
      snap('afterEnterTurret');
      res.enteredTurret = enteredTurret;

      // LIVE-ROUND TURRET FIRE via the REAL input path: hold fire ~1.5s of real time and watch the fire key.
      player._dpLastBulletFireTime = 0;
      const fireKeyBefore = player._dpLastBulletFireTime || 0;
      const ammoBefore = cc.padBullets + cc.turretBullets;
      window.__testInput.fireDown = true;
      await sleep(1500);
      window.__testInput.fireDown = false;
      const fireKeyAfter = player._dpLastBulletFireTime || 0;
      const ammoAfter = cc.padBullets + cc.turretBullets;
      snap('afterTurretFire');
      res.turretFire = {
        fired: fireKeyAfter > fireKeyBefore,
        ammoBefore: ammoBefore, ammoAfter: ammoAfter, ammoDropped: ammoBefore - ammoAfter
      };

      return res;
    });

    console.log('\n── DP deployable in a LIVE host round (real input path) ──');
    console.log(JSON.stringify(out, null, 2));

    if (out.error) { console.error('  setup error: ' + out.error); process.exitCode = 2; }
    else {
      out.isDP ? pass('local player is the Drone Pilot') : fail('local player is NOT a DP (heroId=' + out.heroId + ')');
      out.snapshots.afterDeploy && out.snapshots.afterDeploy.hasCC ? pass('CC built in the live round') : fail('CC not built');
      out.enteredTurret && out.snapshots.afterEnterTurret.dpMode === 'turret' ? pass('entered turret mode') : fail('did not enter turret mode');
      // THE KEY CHECK: does the turret fire through the REAL input path in a live round?
      out.turretFire && out.turretFire.fired
        ? pass('TURRET FIRES in the live round via the real input path (deployables NOT frozen here)')
        : fail('TURRET FROZEN in the live round — fireDown did not reach the turret through applyLocalInput ' +
               '(suppress=' + (out.snapshots.afterTurretFire && out.snapshots.afterTurretFire.suppress) +
               ', inputEnabled=' + (out.snapshots.afterTurretFire && out.snapshots.afterTurretFire.inputEnabled) + ')');
    }

    console.log('\n── Page errors ──');
    pageErrors.length === 0 ? pass('no page errors') : fail('page errors: ' + JSON.stringify(pageErrors.slice(0, 5)));

    process.exitCode = process.exitCode || (failures ? 1 : 0);
    if (process.exitCode === 0) console.log('\n\x1b[32mLIVE ROUND: deployables respond via the real path — freeze needs a round-transition trigger (Stage 3)\x1b[0m');
    else if (process.exitCode === 1) console.log('\n\x1b[31mFREEZE REPRODUCED in the live round\x1b[0m');
  } catch (err) {
    console.error('\n\x1b[31mINFRASTRUCTURE (not an assertion)\x1b[0m: ' + ((err && err.message) ? err.message.split('\n')[0] : err));
    process.exitCode = process.exitCode || 2;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) stopServer(server);
  }
})();
