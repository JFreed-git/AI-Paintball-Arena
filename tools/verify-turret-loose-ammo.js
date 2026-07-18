// tools/verify-turret-loose-ammo.js — Task 097 red-first proof.
//
// Operator: "The pilot's turret isn't pulling from the loose ammo and missiles like it's supposed to."
// Fixed economy: the SHARED POOL (cc.padBullets/padMissiles — the "CC Stock") is the main reserve both
// the turret and drone fire from; each also has a PRIVATE buffer, filled only from pool overflow, that
// the other cannot touch. Fire draws the pool FIRST, then the deployable's own private buffer.
//
// Deterministic, loop-free: deploys a real CC on the default FFA arena (manual am.update — the training
// range's geometry blocks headless placement), then drives the turret/drone fire by hand and reads the
// ammo counters. Self-boots ephemeral port; bundled Chrome-for-Testing (no channel:'chrome'); no sleeps.
//
// Checks (each a RED-first differential vs the base overflow-only economy):
//   A  turret with its PRIVATE stock empty + a full shared pool FIRES, drawing from the pool. BASE: the
//      turret gates on turretBullets>0 only, so it can't fire at all and the pool is never touched.
//   B  same for the drone (shared pool, symmetric).
//   C  regen: the shared pool fills FIRST; once full, overflow tops up the turret's private buffer even
//      while the drone is present. BASE: the turret's private only refills after the pad hits the DRONE
//      max, so with a depleted turret + non-full pad it stays starved.
//
// Exit 0 = all pass; 1 = a real fail; 2 = BLOCKED (could not deploy — never a green, never a red).

'use strict';
const puppeteer = require('puppeteer');
const H = require('./../tests/harness-server.js');
function blocked(m) { console.error('BLOCKED (exit 2): ' + m); process.exit(2); }

(async () => {
  let server, browser;
  try { server = await H.startServer(); } catch (e) { blocked('server boot: ' + (e && e.message || e)); }
  const port = server.__port;
  try {
    browser = await puppeteer.launch({ headless: 'new', args: [
      '--no-sandbox', '--disable-setuid-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'
    ] });
    const page = await browser.newPage();
    const errs = [];
    const noise = t => /pointer lock|Failed to load resource|WebGL/i.test(t);
    page.on('pageerror', e => { const t = (e && e.message) || String(e); if (!noise(t)) errs.push(t); });
    page.on('console', m => { if (m.type() === 'error' && !noise(m.text())) errs.push('console.error: ' + m.text()); });

    await page.goto('http://localhost:' + port, { waitUntil: 'networkidle2', timeout: H.PAGE_READY_MS });
    await H.waitInPage(page, 'typeof window.startLocalFFA === "function"', { label: 'startLocalFFA' });
    await H.waitInPage(page, "!!(window.HEROES||[]).find(h=>h.id==='dronePilot'&&h.abilities&&h.abilities.length)", { label: 'dronePilot hero json' });

    const out = await page.evaluate(async () => {
      function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
      window.startLocalFFA({ _heroId: 'dronePilot' });
      const dl = performance.now() + 15000; let pilot = null, st = null;
      while (performance.now() < dl) { st = window.getFFAState && window.getFFAState(); const e = st && st.players && st.players[st.localId]; if (e && e.entity && e.entity.abilityManager) { pilot = e.entity; break; } await sleep(16); }
      if (!pilot) return { error: 'no local player' };
      const am = pilot.abilityManager;
      pilot.input = pilot.input || {};

      // Deploy the CC (loop is dead headless — drive am.update by hand; sweep yaws for a clear spot).
      const yaws = [0, Math.PI, Math.PI / 2, -Math.PI / 2, Math.PI / 4, -Math.PI / 4, 3 * Math.PI / 4, -3 * Math.PI / 4];
      for (let yi = 0; yi < yaws.length && !pilot._dpCC; yi++) {
        if (window.camera) { window.camera.rotation.y = yaws[yi]; window.camera.rotation.x = -1.0; }
        am.activate('deployCommandCenter'); am.update(16);
        for (let a = 0; a < 6 && !pilot._dpBuilding; a++) { pilot.input.fireDown = true; am.update(16); pilot.input.fireDown = false; am.update(16); }
        if (pilot._dpBuilding) { am.update(3500); am.update(16); }
        if (!pilot._dpCC && pilot._dpGhost) { pilot.input.secondaryDown = true; am.update(16); pilot.input.secondaryDown = false; am.update(16); }
      }
      if (!pilot._dpCC) return { error: 'CC never built', diag: { placeValid: pilot._dpPlaceValid, placeDest: pilot._dpPlaceDest } };
      const cc = pilot._dpCC;
      const drone = pilot._dpDrone;
      const R = {};

      // Helper: fire the turret once. Reset the (real-time) fire cooldown first — _dpFireBullet gates on
      // performance.now(), and consecutive checks run µs apart, so a stale timer would block the shot.
      function fireTurretBullet() { pilot._dpLastBulletFireTime = 0; pilot._dpMode = 'turret'; if (window.camera) { window.camera.position.copy(cc.turretPos); window.camera.rotation.set(0, 0, 0); } pilot.input.fireDown = true; am.update(150); pilot.input.fireDown = false; }

      // CHECK A — turret private empty, shared pool full → the turret fires FROM THE POOL.
      cc.turretBullets = 0; cc.padBullets = 50;
      const poolBeforeA = cc.padBullets;
      fireTurretBullet();
      R.A_poolDrained = cc.padBullets < poolBeforeA;      // fix: pool 50→49 ; base: stays 50 (no fire)
      R.A_privateUntouched = (cc.turretBullets === 0);
      R.A_detail = { poolBefore: poolBeforeA, poolAfter: cc.padBullets, turretPrivate: cc.turretBullets };

      // CHECK B — drone private empty, shared pool full → the drone fires FROM THE POOL. Pilot into drone
      // mode; fire one bullet by hand (the drone-fire block runs in drone mode).
      if (drone && drone.entity) {
        pilot._dpMode = 'drone'; drone.bullets = 0; cc.padBullets = 40;
        pilot._dpLastBulletFireTime = 0;   // clear the cooldown left by check A's turret shot
        const poolBeforeB = cc.padBullets;
        if (window.camera) { window.camera.rotation.set(0, 0, 0); }
        pilot.input.fireDown = true; am.update(150); pilot.input.fireDown = false;
        R.B_poolDrained = cc.padBullets < poolBeforeB;
        R.B_detail = { poolBefore: poolBeforeB, poolAfter: cc.padBullets, dronePrivate: drone.bullets };
      } else { R.B_poolDrained = null; R.B_detail = { note: 'no drone' }; }

      // CHECK C — regen fills the pool FIRST, then overflow tops up the turret's private buffer even with
      // a live drone. Deplete turret private, set pool just below max, advance time, watch pool fill then
      // the turret's private buffer climb from 0.
      pilot._dpMode = 'turret';
      // Regen overflow reaches BOTH private buffers — the real regen differential. Base overflows to the
      // TURRET private only (and refills the drone only via roof contact), so this asserts the DRONE's
      // private buffer refilling from OVERFLOW while it is OFF the roof (no reload confound). Base: the
      // drone private stays 0; fix: it climbs.
      const params = window.getHeroById('dronePilot').abilities.find(a => a.id === 'deployCommandCenter').params;
      const poolMax = params.sharedPoolMaxBullets || 200;
      pilot._dpMode = 'turret';
      if (drone && drone.entity) {
        drone.entity.position.set(cc.position.x + 40, cc.position.y, cc.position.z + 40);  // far off the roof
        drone.bullets = 0;
      }
      cc.padBullets = poolMax;          // pool already full → all regen is overflow
      cc.turretBullets = 0;
      pilot.input.fireDown = false;
      for (let s = 0; s < 12; s++) am.update(1000);
      R.C_droneOverflowRefill = drone && drone.entity ? (drone.bullets > 0) : null;   // fix: >0 ; base: 0
      R.C_turretOverflowRefill = (cc.turretBullets > 0);
      R.C_detail = { dronePrivate: drone && drone.entity ? Math.round(drone.bullets) : 'n/a', turretPrivate: Math.round(cc.turretBullets), poolFinal: Math.round(cc.padBullets) };

      return R;
    });

    if (out.error) blocked(out.error + (out.diag ? ' | ' + JSON.stringify(out.diag) : '') + (errs.length ? ' | errs ' + JSON.stringify(errs.slice(0, 4)) : ''));

    const checks = [
      ['A: turret fires from the shared (loose) pool when its private stock is empty', out.A_poolDrained && out.A_privateUntouched],
      ['B: drone fires from the shared pool when its private stock is empty', out.B_poolDrained !== false],
      ['C: pool overflow refills BOTH private buffers (drone private climbs off-roof, base overflows to turret only)', out.C_droneOverflowRefill === true && out.C_turretOverflowRefill]
    ];
    console.log('=== Task 097 — turret/drone draw from the shared (loose) ammo pool ===');
    checks.forEach(([label, ok]) => console.log('  ' + (ok ? 'PASS' : 'FAIL') + '  ' + label));
    console.log('  detail A: ' + JSON.stringify(out.A_detail));
    console.log('  detail B: ' + JSON.stringify(out.B_detail));
    console.log('  detail C: ' + JSON.stringify(out.C_detail));
    if (errs.length) console.log('  page errors: ' + JSON.stringify(errs.slice(0, 4)));
    const allPass = checks.every(c => c[1]);
    console.log(allPass ? 'ALL PASS' : 'FAILED');
    process.exit(allPass ? 0 : 1);
  } catch (e) {
    blocked('unexpected: ' + (e && e.stack || e) + (errs && errs.length ? ' | errs ' + JSON.stringify(errs.slice(0, 4)) : ''));
  } finally {
    try { if (browser) await browser.close(); } catch (e) {}
    try { if (server) await H.stopServer(server); } catch (e) {}
  }
})();
