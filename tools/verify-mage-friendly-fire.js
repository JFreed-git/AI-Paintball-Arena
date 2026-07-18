// tools/verify-mage-friendly-fire.js — Task 107 red-first proof.
//
// Piercing Blast (_pbFireBeam) and Fire Pool (_tickActiveFirePools) called getAllHitCandidates WITHOUT the
// shooter's team, so in TDM they damaged teammates (the missing-team-arg half the drone had). The fix
// passes player._team so the FFA/TDM provider skips same-team candidates. This drives BOTH abilities in a
// real TDM session with a same-team ally AND a different-team enemy in the line/area, and asserts:
//   A (Piercing Blast): the beam SKIPS the closer same-team ally and hits the enemy behind it.
//   B (Fire Pool):      the DoT damages the enemy in the pool but NOT the same-team ally.
//   MECH: getAllHitCandidates(mage, mageTeam) in TDM excludes the ally, includes the enemy (the exact
//         call both abilities make) — asserting the mechanism, not just a number.
//
// Deterministic, loop-free (am.update by hand); bundled Chrome-for-Testing (104 default), ephemeral port,
// no fixed sleeps. Exit 0 = all pass; 1 = a real fail; 2 = BLOCKED.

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
    await H.waitInPage(page, 'typeof window.startLocalFFA === "function" && typeof window.Player === "function"', { label: 'startLocalFFA + Player' });
    await H.waitInPage(page, "!!(window.HEROES||[]).find(h=>h.id==='mage'&&h.abilities&&h.abilities.length)", { label: 'mage hero json' });

    const out = await page.evaluate(async () => {
      function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
      window.startLocalFFA({ _heroId: 'mage', mode: 'tdm' });
      const dl = performance.now() + 15000; let mage = null, st = null;
      while (performance.now() < dl) { st = window.getFFAState && window.getFFAState(); const e = st && st.players && st.players[st.localId]; if (e && e.entity && e.entity.abilityManager) { mage = e.entity; break; } await sleep(16); }
      if (!mage) return { error: 'no mage player' };
      const am = mage.abilityManager;
      const localId = st.localId;

      // Force TDM and give the mage team 1 (headless loop is dead so it never stamps _team; this is the
      // precondition the modeFFA per-entry loop sets — the test verifies the ability USES it).
      st.mode = 'tdm';
      st.players[localId].team = 1;
      mage._team = 1;
      mage.input = mage.input || {};

      // Aim the mage straight down -Z; place ally (team 1) and enemy (team 2) along the beam line.
      if (window.camera) { window.camera.position.copy(mage.position); window.camera.rotation.set(0, 0, 0); }
      function mkBody(zOff, team) {
        const p = new THREE.Vector3(mage.position.x, mage.position.y, mage.position.z + zOff);
        const b = new window.Player({ position: p, feetY: p.y, maxHealth: 100 });
        b.position.copy(p); b._hitboxYaw = 0;
        b.input = { moveX: 0, moveZ: 0, sprint: false, jump: false, fireDown: false, reloadPressed: false, meleeDown: false, secondaryDown: false, ability1: false, ability2: false, ability3: false, forward: new THREE.Vector3(0, 0, -1) };
        return { entity: b, team: team };
      }
      const ally = mkBody(-3, 1);   // closer, same team
      const enemy = mkBody(-6, 2);  // behind ally, enemy team
      st.players['ally_test'] = { entity: ally.entity, heroId: 'marksman', alive: true, isAI: false, respawnAt: 0, team: 1 };
      st.players['enemy_test'] = { entity: enemy.entity, heroId: 'marksman', alive: true, isAI: false, respawnAt: 0, team: 2 };
      const R = {};

      // MECH — the exact call both abilities make must skip the ally and keep the enemy.
      const cands = window.getAllHitCandidates(mage, mage._team || 0) || [];
      R.mech_allyExcluded = !cands.some(c => c.entity === ally.entity);
      R.mech_enemyIncluded = cands.some(c => c.entity === enemy.entity);
      R.mech_detail = { candidateIds: cands.map(c => c.id) };

      // CHECK A — Piercing Blast. Fire once (secondaryDown===false triggers the beam on the next tick).
      const allyHpA = ally.entity.health, enemyHpA = enemy.entity.health;
      am.activate('piercingBlast');
      mage.input.secondaryDown = false;
      am.update(16);
      R.A_allyUnharmed = (ally.entity.health === allyHpA);
      R.A_enemyHit = (enemy.entity.health < enemyHpA);
      R.A_detail = { allyHp: ally.entity.health, enemyHp: enemy.entity.health };

      // CHECK B — Fire Pool. Reset health, inject an active pool covering BOTH bodies, tick the DoT.
      ally.entity.health = 100; enemy.entity.health = 100;
      const poolCenter = new THREE.Vector3(mage.position.x, mage.position.y, mage.position.z - 4.5); // spans z-3..z-6
      mage._activeFirePools = mage._activeFirePools || [];
      mage._activeFirePools.push({ pos: poolCenter, radius: 6, dps: 200, height: 6, remainingMs: 999999 });
      am.update(200);   // one DoT tick
      R.B_allyUnharmed = (ally.entity.health === 100);
      R.B_enemyHit = (enemy.entity.health < 100);
      R.B_detail = { allyHp: ally.entity.health, enemyHp: enemy.entity.health };

      return R;
    });

    if (out.error) blocked(out.error + (errs.length ? ' | errs ' + JSON.stringify(errs.slice(0, 4)) : ''));

    const checks = [
      ['MECH: TDM candidate list excludes the same-team ally, includes the enemy', out.mech_allyExcluded && out.mech_enemyIncluded],
      ['A: Piercing Blast skips the same-team ally and hits the enemy behind it', out.A_allyUnharmed && out.A_enemyHit],
      ['B: Fire Pool damages the enemy in the pool but not the same-team ally', out.B_allyUnharmed && out.B_enemyHit]
    ];
    console.log('=== Task 107 — Mage abilities do not friendly-fire in TDM ===');
    checks.forEach(([label, ok]) => console.log('  ' + (ok ? 'PASS' : 'FAIL') + '  ' + label));
    console.log('  detail MECH: ' + JSON.stringify(out.mech_detail));
    console.log('  detail A: ' + JSON.stringify(out.A_detail));
    console.log('  detail B: ' + JSON.stringify(out.B_detail));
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
