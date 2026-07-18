// tools/repro-turret-loose-ammo.js — Task 097 REPRODUCTION (characterize current behavior).
//
// Operator: "The pilot's turret isn't pulling from the loose ammo and missiles like it's supposed to."
//
// This drives the REAL Drone Pilot CC in a headless game and advances time BY HAND (am.update(dt),
// deterministic — no fixed sleeps, load-immune) to observe how the turret's ammo (turretBullets /
// turretMissiles) does or does not replenish from the CC's loose pad stock (padBullets / padMissiles,
// shown in-HUD as "CC Stock"). Self-boots on an ephemeral port; uses bundled Chrome-for-Testing
// (headless, no channel:'chrome') so it never touches the operator's real Chrome.
//
// This is a CHARACTERIZATION tool, not a pass/fail gate — the intended mechanic is the operator's call.

'use strict';
const puppeteer = require('puppeteer');
const H = require('./../tests/harness-server.js');

(async () => {
  let server, browser;
  try { server = await H.startServer(); }
  catch (e) { console.error('BLOCKED: server boot: ' + (e && e.message || e)); process.exit(2); }
  const port = server.__port;
  try {
    // GL args match tools/verify-dronepilot-cc.js — the CC placement raycasts against the ground, and
    // angle+swiftshader is the backend that harness proved works for it. Still bundled Chrome-for-Testing.
    browser = await puppeteer.launch({ headless: 'new', args: [
      '--no-sandbox', '--disable-setuid-sandbox',
      '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'
    ] });
    const page = await browser.newPage();
    const errs = [];
    const noise = t => /pointer lock|Failed to load resource|WebGL/i.test(t);
    page.on('pageerror', e => { const t = (e && e.message) || String(e); if (!noise(t)) errs.push(t); });
    page.on('console', m => { if (m.type() === 'error' && !noise(m.text())) errs.push('console.error: ' + m.text()); });

    await page.goto('http://localhost:' + port, { waitUntil: 'networkidle2', timeout: H.PAGE_READY_MS });
    await H.waitInPage(page, 'typeof window.startTrainingRange === "function"', { label: 'startTrainingRange exposed' });
    await H.waitInPage(page,
      "!!(window.HEROES || []).find(h => h.id === 'dronePilot' && h.abilities && h.abilities.length)",
      { label: 'dronePilot hero JSON loaded with abilities' });

    const out = await page.evaluate(async () => {
      // Start a LOCAL FFA on the DEFAULT arena (open floor, no practice targets) as the Drone Pilot —
      // the CC deploys fine here, unlike the training range whose geometry overlaps the CC footprint.
      // No mapName -> startLocalFFA builds getDefaultMapData() directly (avoids a __default__ fetch).
      window.startLocalFFA({ _heroId: 'dronePilot' });
      const deadline = performance.now() + 30000;
      let player = null;
      while (performance.now() < deadline) {
        const st = window.getFFAState && window.getFFAState();
        const entry = st && st.players && st.players[st.localId];
        if (entry && entry.entity && entry.entity.abilityManager) { player = entry.entity; break; }
        await new Promise(r => setTimeout(r, 16));
      }
      if (!player) return { error: 'no local player' };
      const am = player.abilityManager;
      if (!am) return { error: 'no abilityManager' };

      // Deploy the CC. Headless placement is finicky: the ground-projected spot can overlap
      // training-range geometry and read invalid (this is why even the staged verify-dronepilot-cc.js
      // fails to build headless). So sweep several facing yaws with the camera aimed down until one
      // lands on clear ground and the build actually starts.
      player.input = player.input || {};
      let lastDiag = null;
      const yaws = [0, Math.PI, Math.PI / 2, -Math.PI / 2, Math.PI / 4, -Math.PI / 4, 3 * Math.PI / 4, -3 * Math.PI / 4];
      for (let yi = 0; yi < yaws.length && !player._dpCC; yi++) {
        if (window.camera) { window.camera.rotation.y = yaws[yi]; window.camera.rotation.x = -1.0; }
        am.activate('deployCommandCenter');
        am.update(16);
        for (let a = 0; a < 6 && !player._dpBuilding; a++) {
          player.input.fireDown = true;  am.update(16);
          player.input.fireDown = false; am.update(16);
        }
        if (player._dpBuilding) { am.update(3500); am.update(16); }  // build completes at buildTimeMs (3000)
        lastDiag = { yaw: yaws[yi], building: !!player._dpBuilding, placeValid: player._dpPlaceValid, placeDest: player._dpPlaceDest };
        if (!player._dpCC && player._dpGhost) {
          // cancel this attempt's placement before trying the next yaw
          try { player.input.secondaryDown = true; am.update(16); player.input.secondaryDown = false; am.update(16); } catch (e) {}
        }
      }

      const cc = player._dpCC;
      if (!cc) return { error: 'CC not built after sweeping placement yaws', diag: lastDiag };

      const params = (window.getHeroById && window.getHeroById('dronePilot').abilities
        .find(a => a.id === 'deployCommandCenter').params) || {};

      // Precondition: the turret has been fired down (bullets low, missiles empty). This is the state
      // the operator is in when they notice it "won't pull from the loose ammo". We observe whether the
      // game's OWN regen logic replenishes it from the pad.
      cc.turretBullets = 20;
      cc.turretMissiles = 0;

      const start = {
        turretMaxBullets: params.turretMaxBullets, turretMaxMissiles: params.turretMaxMissiles,
        droneMaxBullets: params.droneMaxBullets, droneMaxMissiles: params.droneMaxMissiles,
        padBulletRegenRate: params.padBulletRegenRate, padMissileRegenIntervalMs: params.padMissileRegenIntervalMs,
        padBullets: cc.padBullets, padMissiles: cc.padMissiles,
        turretBullets: cc.turretBullets, turretMissiles: cc.turretMissiles
      };

      // Advance 60s of game time in 1s steps (drone idle in current mode -> pad is not drained).
      const trace = [];
      let firstTurretBulletRefillSec = null, firstTurretMissileRefillSec = null;
      const startTB = cc.turretBullets, startTM = cc.turretMissiles;
      for (let s = 1; s <= 60; s++) {
        am.update(1000);
        if (firstTurretBulletRefillSec === null && cc.turretBullets > startTB) firstTurretBulletRefillSec = s;
        if (firstTurretMissileRefillSec === null && cc.turretMissiles > startTM) firstTurretMissileRefillSec = s;
        if (s % 5 === 0 || s === 1) trace.push({
          sec: s,
          padB: Math.round(cc.padBullets), padM: Math.round(cc.padMissiles * 10) / 10,
          turretB: Math.round(cc.turretBullets), turretM: cc.turretMissiles
        });
      }

      return {
        start: start,
        trace: trace,
        firstTurretBulletRefillSec: firstTurretBulletRefillSec,
        firstTurretMissileRefillSec: firstTurretMissileRefillSec,
        final: { padB: Math.round(cc.padBullets), padM: Math.round(cc.padMissiles), turretB: Math.round(cc.turretBullets), turretM: cc.turretMissiles }
      };
    });

    if (out.error) { console.error('BLOCKED: ' + out.error + (out.diag ? ' | diag: ' + JSON.stringify(out.diag) : '') + (errs.length ? ' | errs: ' + JSON.stringify(errs.slice(0,4)) : '')); process.exit(2); }

    console.log('=== Task 097 — turret vs loose (pad) ammo, current behavior ===');
    console.log('  params: turretMax ' + out.start.turretMaxBullets + 'b/' + out.start.turretMaxMissiles + 'm | droneMax ' +
      out.start.droneMaxBullets + 'b/' + out.start.droneMaxMissiles + 'm | padBulletRegen ' + out.start.padBulletRegenRate +
      '/s | padMissileRegen 1 per ' + out.start.padMissileRegenIntervalMs + 'ms');
    console.log('  precondition: turret fired down to ' + out.start.turretBullets + 'b/' + out.start.turretMissiles + 'm; pad starts ' +
      out.start.padBullets + 'b/' + out.start.padMissiles + 'm; drone IDLE (not draining pad)');
    console.log('  trajectory (drone idle, pad regenerating):');
    console.log('    t(s)  padBullets  padMissiles  turretBullets  turretMissiles');
    out.trace.forEach(r => console.log(
      '    ' + String(r.sec).padStart(3) + '   ' + String(r.padB).padStart(9) + '   ' +
      String(r.padM).padStart(10) + '   ' + String(r.turretB).padStart(12) + '   ' + String(r.turretM).padStart(13)));
    console.log('  first turret BULLET refill  : ' + (out.firstTurretBulletRefillSec == null ? 'NEVER in 60s' : 'at ' + out.firstTurretBulletRefillSec + 's'));
    console.log('  first turret MISSILE refill : ' + (out.firstTurretMissileRefillSec == null ? 'NEVER in 60s' : 'at ' + out.firstTurretMissileRefillSec + 's'));
    console.log('  final: pad ' + out.final.padB + 'b/' + out.final.padM + 'm, turret ' + out.final.turretB + 'b/' + out.final.turretM + 'm');
    if (errs.length) console.log('  page errors: ' + JSON.stringify(errs.slice(0, 4)));
    process.exit(0);
  } catch (e) {
    console.error('BLOCKED: ' + (e && e.stack || e));
    process.exit(2);
  } finally {
    try { if (browser) await browser.close(); } catch (e) {}
    try { if (server) await H.stopServer(server); } catch (e) {}
  }
})();
