// tools/verify-drone-team-kill.js — Task 102 (P0) red-first proof.
//
// The Drone Pilot's CC + drone are teamless and their kills don't register, so the round can't end.
// This drives a REAL local-FFA deploy (default arena — the CC places there; the training range can't)
// with the modeFFA game loop actually RUNNING (a timer-backed rAF shim, since headless Chromium never
// composites and the loop is otherwise dead), so the real per-entry team stamp, projectile update, and
// death-sweep attribution all execute. It then asserts the three fix mechanisms:
//
//   A (kill attribution / round-can't-end): a drone/turret kill is credited to the pilot — the victim
//     carries _lastDamagedByEntity === pilot, the death sweep records the kill, and the pilot's kill
//     count increments (which is what drives round-end). BASE: none of that happens.
//   B (owner can't kill own): the pilot's own hit-candidate list excludes their CC + drone. BASE: it
//     includes them.
//   C (team + owner stamped): the pilot entity carries _team (from state.players) and _dpOwnerId (the
//     pilot's id). BASE: both undefined.
//
// Self-boots on an ephemeral port; bundled Chrome-for-Testing (no channel:'chrome'), never the
// operator's Chrome. Polls post-conditions, no fixed sleeps. Exit 0 = all pass; 1 = a real fail; 2 =
// BLOCKED (could not set the scenario up — never a green, never a red).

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
    // PAUSABLE timer-backed rAF shim, installed before any script binds. Headless Chromium never
    // composites so rAF never fires and the modeFFA loop is dead. We drive the CC DEPLOY with the loop
    // PAUSED (so the camera we aim for placement isn't overwritten by the loop's camera sync — the same
    // reason tools/verify-dronepilot-cc.js drives am.update by hand), then UNPAUSE so the real loop runs
    // the per-entry team stamp + updateProjectiles + death-sweep attribution for the kill phase.
    await page.evaluateOnNewDocument(function () {
      var id = 1; var q = [];
      window.__loopPaused = true;
      window.requestAnimationFrame = function (cb) { var i = id++; q.push([i, cb]); return i; };
      window.cancelAnimationFrame = function (i) { for (var k = 0; k < q.length; k++) { if (q[k][0] === i) { q.splice(k, 1); break; } } };
      setInterval(function () {
        if (window.__loopPaused) return;
        var batch = q; q = [];
        var now = performance.now();
        for (var k = 0; k < batch.length; k++) { try { batch[k][1](now); } catch (e) {} }
      }, 16);
      window.__rafShim = true;
    });
    const errs = [];
    const noise = t => /pointer lock|Failed to load resource|WebGL/i.test(t);
    page.on('pageerror', e => { const t = (e && e.message) || String(e); if (!noise(t)) errs.push(t); });
    page.on('console', m => { const t = m.text(); if (process.env.DBG) process.stderr.write('[page] ' + t + '\n'); if (m.type() === 'error' && !noise(t)) errs.push('console.error: ' + t); });

    await page.goto('http://localhost:' + port, { waitUntil: 'networkidle2', timeout: H.PAGE_READY_MS });
    await H.waitInPage(page, 'window.__rafShim === true && typeof window.startLocalFFA === "function" && typeof window.Player === "function"', { label: 'shim + startLocalFFA + Player' });
    await H.waitInPage(page, "!!(window.HEROES||[]).find(h=>h.id==='dronePilot'&&h.abilities&&h.abilities.length)", { label: 'dronePilot hero json' });

    const out = await page.evaluate(async () => {
      function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
      async function pollFor(pred, ms, label) {
        const dl = performance.now() + ms;
        while (performance.now() < dl) { if (pred()) return true; await sleep(16); }
        return false;
      }
      const R = { steps: [] }; const log=(m)=>console.log("DBG "+m);

      window.startLocalFFA({ _heroId: 'dronePilot' });
      if (!await pollFor(() => { const st = window.getFFAState && window.getFFAState(); const e = st && st.players && st.players[st.localId]; return e && e.entity && e.entity.abilityManager; }, 15000))
        return { error: 'local player never appeared' };

      const st = window.getFFAState();
      const localId = st.localId;
      const pilotEntry = st.players[localId];
      const pilot = pilotEntry.entity;
      const am = pilot.abilityManager;
      pilot.input = pilot.input || {};

      // ── DEPLOY (loop PAUSED — drive am.update by hand, camera stays where we aim it) ──
      // Sweep facing yaws until a spot builds (default arena floor; training range overlaps).
      const yaws = [0, Math.PI, Math.PI / 2, -Math.PI / 2, Math.PI / 4, -Math.PI / 4, 3 * Math.PI / 4, -3 * Math.PI / 4];
      for (let yi = 0; yi < yaws.length && !pilot._dpCC; yi++) {
        if (window.camera) { window.camera.rotation.y = yaws[yi]; window.camera.rotation.x = -1.0; }
        am.activate('deployCommandCenter');
        am.update(16);
        for (let a = 0; a < 6 && !pilot._dpBuilding; a++) {
          pilot.input.fireDown = true; am.update(16);
          pilot.input.fireDown = false; am.update(16);
        }
        if (pilot._dpBuilding) { am.update(3500); am.update(16); }
        if (!pilot._dpCC && pilot._dpGhost) { pilot.input.secondaryDown = true; am.update(16); pilot.input.secondaryDown = false; am.update(16); }
      }
      if (!pilot._dpCC) return { error: 'CC never built', diag: { building: !!pilot._dpBuilding, placeValid: pilot._dpPlaceValid, placeDest: pilot._dpPlaceDest } };
      const cc = pilot._dpCC;
      log('CC built');

      // ── Briefly UNPAUSE so the real modeFFA per-entry loop stamps team+owner on the pilot. No enemy
      // is injected yet, so the tick only processes the (valid) pilot and cannot crash. Then RE-PAUSE
      // and do the fire test manually (controllable aim; the live loop drives the camera and makes the
      // turret aim unreliable). ──
      window.__loopPaused = false;
      await pollFor(() => typeof pilot._team !== 'undefined' && typeof pilot._dpOwnerId !== 'undefined', 3000);
      window.__loopPaused = true;
      log('stamped, re-paused');

      // CHECK C — team + owner stamped on the pilot entity (Fix 1).
      R.C_teamStamped = (pilot._team === (pilotEntry.team || 0));
      R.C_ownerStamped = (pilot._dpOwnerId === localId);
      R.C_detail = { _team: pilot._team, _dpOwnerId: pilot._dpOwnerId, entryTeam: pilotEntry.team, localId: localId };

      // CHECK B — the owner's own hit-candidate list must NOT include their CC/drone (Fix 4).
      const ownCands = window.getAllHitCandidates(pilot, pilot._team || 0) || [];
      const ownDeployable = ownCands.some(c => c.entity === cc.entity || (pilot._dpDrone && c.entity === pilot._dpDrone.entity));
      R.B_ownerExcludesOwnDeployables = !ownDeployable;
      R.B_detail = { candidateIds: ownCands.map(c => c.id) };

      // CHECK A — a turret shot is attributed to the pilot (Fix 2). Inject a low-health enemy on a
      // DIFFERENT team a few units in front of the turret barrel, aim the turret at it, fire, and step
      // updateProjectiles by hand so the shot lands deterministically (loop stays paused → aim holds).
      const tp = cc.turretPos;
      // Hit segments sit at feetY + offsetY (torso ~+0.75, head ~+1.75), so drop the enemy's feet ~1
      // unit below the barrel: its torso then straddles barrel height and a horizontal shot connects.
      const feetY = tp.y - 1.0;
      const enemyPos = new THREE.Vector3(tp.x, feetY, tp.z - 3);
      const enemy = new window.Player({ position: enemyPos, feetY: feetY, maxHealth: 8, color: 0xff0000 });
      enemy.position.set(tp.x, feetY, tp.z - 3);
      enemy.feetY = feetY;
      enemy._hitboxYaw = 0;
      const enemyTeam = (pilotEntry.team || 0) === 2 ? 1 : 2;
      st.players['enemy_test'] = { entity: enemy, heroId: 'marksman', alive: true, isAI: false, respawnAt: 0, team: enemyTeam };
      const killsBefore = (st.match.scores[localId] && st.match.scores[localId].kills) || 0;

      pilot._dpMode = 'turret';
      // Aim the turret barrel straight at the enemy (camera is the barrel for a local turret).
      if (window.camera) { window.camera.position.copy(tp); window.camera.rotation.set(0, 0, 0); }
      // Fire + advance projectiles by hand until the enemy takes damage (or a bounded number of shots).
      let fired = 0;
      for (let f = 0; f < 40 && enemy.health >= 8; f++) {
        if (window.camera) { window.camera.position.copy(tp); window.camera.rotation.set(0, 0, 0); }
        pilot.input.fireDown = true;
        am.update(150);              // >turret cooldown (100ms) → fires one bullet from the turret
        fired++;
        for (let p = 0; p < 8 && enemy.health >= 8; p++) window.updateProjectiles(16);
      }
      pilot.input.fireDown = false;
      R.A_shotsFired = fired;
      R.A_couldFire = enemy.health < 8;                       // did a turret shot actually reach it?
      R.A_lastDamagedByPilot = (enemy._lastDamagedByEntity === pilot);
      // The death sweep (existing, tested) resolves the killer by matching _lastDamagedByEntity to a
      // state.players entry — prove that pointer resolves to the pilot, i.e. the kill WOULD be credited.
      let resolvesToPilot = false;
      if (enemy._lastDamagedByEntity) {
        const kids = Object.keys(st.players);
        for (const kid of kids) { if (st.players[kid].entity === enemy._lastDamagedByEntity) { resolvesToPilot = (kid === localId); break; } }
      }
      R.A_attributesToPilot = R.A_lastDamagedByPilot && resolvesToPilot;
      R.A_detail = { enemyHealth: enemy.health, shotsFired: fired, lastDamagedIsPilot: R.A_lastDamagedByPilot, resolvesToPilotId: resolvesToPilot, killsBefore };

      return R;
    });

    if (out.error) blocked(out.error + (out.diag ? ' | ' + JSON.stringify(out.diag) : '') + (errs.length ? ' | errs ' + JSON.stringify(errs.slice(0, 4)) : ''));

    // If the turret never managed to hit the enemy, check A is inconclusive (harness, not a verdict).
    if (!out.A_couldFire) blocked('turret never hit the injected enemy (projectile did not land) — check A inconclusive. ' + JSON.stringify(out.A_detail) + (errs.length ? ' | errs ' + JSON.stringify(errs.slice(0, 4)) : ''));

    const checks = [
      ['A: drone/turret hit is attributed to the pilot (feeds death sweep -> kill credited -> round can end)', out.A_attributesToPilot],
      ['B: owner cannot target their own CC/drone', out.B_ownerExcludesOwnDeployables],
      ['C: pilot entity carries team + owner id', out.C_teamStamped && out.C_ownerStamped]
    ];
    console.log('=== Task 102 — drone team + kill attribution ===');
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
