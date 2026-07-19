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

      // ── STAGE 3: does a "stuck round" STATE freeze the turret? ──
      // The operator's freeze is "in that same stuck round". Test whether the round-lifecycle flags a
      // stuck/limbo round would carry — roundActive=false + _roundTransition=true (endRound limbo, before
      // the next round resets), and inputEnabled=false (countdown) — freeze the turret while it stays in
      // turret mode with the CC alive. Fire the turret under each state via the REAL input path.
      const fireProbe = async (label) => {
        player._dpLastBulletFireTime = 0;
        const kb = player._dpLastBulletFireTime || 0;
        window.__testInput.fireDown = true;
        await sleep(700);
        window.__testInput.fireDown = false;
        await sleep(50);
        const ka = player._dpLastBulletFireTime || 0;
        return { label, fired: ka > kb, dpMode: player._dpMode, hasCC: !!(player._dpCC && player._dpCC.entity) };
      };
      res.stage3 = {};
      // A) endRound limbo: roundActive false, _roundTransition true, CC still present.
      const st3 = window.getFFAState();
      st3.match.roundActive = false; window._roundTransition = true;
      res.stage3.roundLimbo = await fireProbe('roundActive=false,_roundTransition=true');
      // B) countdown: inputEnabled false (applyLocalInput zeroes ALL input — body would freeze too here).
      st3.match.roundActive = true; window._roundTransition = false;
      st3.inputEnabled = false;
      res.stage3.inputDisabled = await fireProbe('inputEnabled=false');
      // C) control: restore live-round state, confirm it fires again (proves the probe is non-vacuous).
      st3.inputEnabled = true;
      res.stage3.restored = await fireProbe('restored-live');

      // ── STAGE 4: the DRONE path + the death→rebuild→re-toggle cycle (the operator: "drone can't move") ──
      res.stage4 = {};
      // Toggle turret→drone (needs _dpDrone.alive), move it, fire it — all via the REAL input path.
      const toggled1 = am.activate('dpToggleDroneTurret');
      await sleep(60);
      const droneMoveProbe = async (label) => {
        const dr = player._dpDrone;
        const p0 = (dr && dr.entity) ? dr.entity.position.clone() : null;
        window.__testInput.moveX = 1; window.__testInput.moveZ = -1; window.__testInput.jumpHeld = true;
        await sleep(600);
        window.__testInput.moveX = 0; window.__testInput.moveZ = 0; window.__testInput.jumpHeld = false;
        await sleep(40);
        const p1 = (dr && dr.entity) ? dr.entity.position.clone() : null;
        return { label, dpMode: player._dpMode, droneAlive: !!(dr && dr.alive), rebuilding: !!(dr && dr.rebuilding),
          moved: (p0 && p1) ? +p0.distanceTo(p1).toFixed(3) : null };
      };
      res.stage4.toggledToDrone = { activated: toggled1, dpMode: player._dpMode };
      res.stage4.droneMove = await droneMoveProbe('drone-move-fresh');
      // Drone fire via real input.
      player._dpLastBulletFireTime = 0;
      const dkb = player._dpLastBulletFireTime || 0;
      window.__testInput.fireDown = true; await sleep(400); window.__testInput.fireDown = false; await sleep(40);
      res.stage4.droneFire = { fired: (player._dpLastBulletFireTime || 0) > dkb, dpMode: player._dpMode };
      // Kill the drone (simulate enemy fire): the death path (abilities.js:3696) should flip mode→turret and
      // start an 8s rebuild. Then confirm the TURRET fires during rebuild, and re-toggle after rebuild.
      if (player._dpDrone && player._dpDrone.entity) {
        player._dpDrone.entity.alive = false;
        player._dpDrone.entity.health = 0;
      }
      await sleep(120); // let the death path run
      res.stage4.afterDroneDeath = { dpMode: player._dpMode, droneAlive: !!(player._dpDrone && player._dpDrone.alive),
        rebuilding: !!(player._dpDrone && player._dpDrone.rebuilding),
        rebuildTimer: player._dpDrone && player._dpDrone.rebuildTimer };
      res.stage4.turretFireDuringRebuild = await fireProbe('turret-during-rebuild');
      // Try to toggle to drone while it's dead/rebuilding — should FAIL (returns false), mode stays turret.
      const toggleDead = am.activate('dpToggleDroneTurret');
      await sleep(40);
      res.stage4.toggleWhileDead = { activated: toggleDead, dpMode: player._dpMode };

      // ── STAGE 5: THE FREEZE MECHANISM — entity.alive=false while the wrapper entry.alive=true ──
      // abilityManager.update early-returns when this._player.alive===false (abilities.js:259), so the
      // deployable onTick never runs → turret/drone FREEZE. Meanwhile the BODY input/physics phase gates
      // on the WRAPPER entry.alive (modeFFA.js:1828), so the body keeps working. The death-sweep that
      // syncs entry.alive ← entity.alive is gated on state.match.roundActive (modeFFA.js:1970), so in a
      // STUCK round (roundActive=false) the two flags diverge and the freeze is permanent. Prove it:
      res.stage5 = {};
      const st5 = window.getFFAState();
      const entry5 = st5.players[st5.localId];
      // Baseline: both alive, live round → turret fires (control-before).
      st5.match.roundActive = true; player.alive = true; entry5.alive = true;
      res.stage5.bothAlive = await fireProbe('both-alive (control)');
      // FREEZE: entity dead, wrapper alive, round stuck — the exact operator state.
      st5.match.roundActive = false;      // stuck round: death-sweep won't run
      player.alive = false;               // entity took lethal damage
      entry5.alive = true;                // wrapper never updated (sweep skipped) → body still "works"
      res.stage5.freeze = await fireProbe('entity-dead+wrapper-alive+stuck-round (FREEZE expected)');
      res.stage5.wrapperStillAlive = entry5.alive === true; // body path would still run
      // RECOVER: restore entity.alive → deployable tick runs again (non-vacuous).
      player.alive = true; st5.match.roundActive = true;
      res.stage5.recovered = await fireProbe('entity-alive-again (recover)');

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
