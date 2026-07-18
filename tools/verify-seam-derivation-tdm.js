// tools/verify-seam-derivation-tdm.js — Task 108 by-construction proof (the central-fix half of A/B).
//
// The user-visible Mage friendly-fire (106/Findings A + B) is already killed by task 107's explicit
// `getAllHitCandidates(player, player._team || 0)` arg (staged; see tools/verify-mage-friendly-fire.js).
// Task 108's DISTINCT contribution is to make that class impossible for ANY FUTURE source that FORGETS
// the arg — the exact 102/107/C pattern ("every damage source must independently remember to pass its
// team"). It does this by DERIVING the shooter's team inside getAllHitCandidates from `shooter._team`
// when the caller omits it (config.js). So a forgetful source can no longer friendly-fire by omission.
//
// The 107 net proves the real _ffaHitProvider skips a same-team ally when the arg is PRESENT. The ONE
// real-path cell it does not cover — and the cell that IS task 108 — is: real _ffaHitProvider, arg
// OMITTED. This net proves exactly that, red-first, in a real TDM session:
//   PRESENT  — getAllHitCandidates(mage, mage._team) excludes the same-team ally  (107 layer; control)
//   OMITTED  — getAllHitCandidates(mage)            excludes the same-team ally  (108 layer; the claim)
// RED-FIRST (revert config.js derivation): the OMITTED check goes RED (effTeam falls to 0 → areHostile
// treats them as hostile → ally is offered as a target), while PRESENT stays GREEN — isolating the
// derivation as the sole cause. The pure-Node tools/verify-damage-seam-team.js proves the same logic
// against a stub provider; this proves it end-to-end through the REAL registered provider + areHostile.
//
// Bundled Chrome-for-Testing (104 default), ephemeral port, polls post-conditions, no fixed sleeps.
// Exit 0 = all pass; 1 = a real fail; 2 = BLOCKED (scenario could not be set up).

'use strict';
const puppeteer = require('puppeteer');
const H = require('./../tests/harness-server.js');
function blocked(m) { console.error('BLOCKED (exit 2): ' + m); process.exit(2); }

(async () => {
  let server, browser;
  const errs = [];
  try { server = await H.startServer(); } catch (e) { blocked('server boot: ' + (e && e.message || e)); }
  const port = server.__port;
  try {
    browser = await puppeteer.launch({ headless: 'new', args: [
      '--no-sandbox', '--disable-setuid-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'
    ] });
    const page = await browser.newPage();
    const noise = t => /pointer lock|Failed to load resource|WebGL/i.test(t);
    page.on('pageerror', e => { const t = (e && e.message) || String(e); if (!noise(t)) errs.push(t); });
    page.on('console', m => { if (m.type() === 'error' && !noise(m.text())) errs.push('console.error: ' + m.text()); });

    await page.goto('http://localhost:' + port, { waitUntil: 'networkidle2', timeout: H.PAGE_READY_MS });
    await H.waitInPage(page, 'typeof window.startLocalFFA === "function" && typeof window.Player === "function" && typeof window.getAllHitCandidates === "function"', { label: 'startLocalFFA + Player + getAllHitCandidates' });
    await H.waitInPage(page, "!!(window.HEROES||[]).find(h=>h.id==='mage'&&h.abilities&&h.abilities.length)", { label: 'mage hero json' });

    const out = await page.evaluate(async () => {
      function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
      window.startLocalFFA({ _heroId: 'mage', mode: 'tdm' });
      const dl = performance.now() + 15000; let mage = null, st = null;
      while (performance.now() < dl) { st = window.getFFAState && window.getFFAState(); const e = st && st.players && st.players[st.localId]; if (e && e.entity && e.entity.abilityManager) { mage = e.entity; break; } await sleep(16); }
      if (!mage) return { error: 'no mage player' };
      const localId = st.localId;

      // TDM precondition (headless loop is dead, so it never stamps _team): the modeFFA per-entry loop
      // sets these each frame; the derivation READS mage._team. Set them as the loop would.
      st.mode = 'tdm';
      st.players[localId].team = 1;
      mage._team = 1;

      // Same-team ally (team 1) + enemy (team 2), both alive in state.players so the real _ffaHitProvider
      // enumerates them.
      function mkBody(zOff, team) {
        const p = new THREE.Vector3(mage.position.x, mage.position.y, mage.position.z + zOff);
        const b = new window.Player({ position: p, feetY: p.y, maxHealth: 100 });
        b.position.copy(p); b._hitboxYaw = 0;
        return b;
      }
      const ally = mkBody(-3, 1);
      const enemy = mkBody(-6, 2);
      st.players['ally_test'] = { entity: ally, heroId: 'marksman', alive: true, isAI: false, respawnAt: 0, team: 1 };
      st.players['enemy_test'] = { entity: enemy, heroId: 'marksman', alive: true, isAI: false, respawnAt: 0, team: 2 };

      const R = {};
      // PRESENT — arg supplied (107 layer). Control: proves the real provider CAN skip same-team.
      const withArg = window.getAllHitCandidates(mage, mage._team || 0) || [];
      R.present_allyExcluded = !withArg.some(c => c.entity === ally);
      R.present_enemyIncluded = withArg.some(c => c.entity === enemy);
      R.present_detail = { ids: withArg.map(c => c.id) };

      // OMITTED — no team arg (108 layer; THE claim). Derivation must recover mage._team=1 and skip ally.
      const noArg = window.getAllHitCandidates(mage) || [];
      R.derive_allyExcluded = !noArg.some(c => c.entity === ally);
      R.derive_enemyIncluded = noArg.some(c => c.entity === enemy);
      R.derive_detail = { ids: noArg.map(c => c.id) };

      return R;
    });

    if (out.error) blocked(out.error + (errs.length ? ' | errs ' + JSON.stringify(errs.slice(0, 4)) : ''));

    const checks = [
      ['PRESENT (107 control): real provider skips the same-team ally when the team arg is supplied', out.present_allyExcluded && out.present_enemyIncluded],
      ['OMITTED (108 claim): real provider STILL skips the same-team ally when the arg is forgotten (derivation)', out.derive_allyExcluded && out.derive_enemyIncluded]
    ];
    console.log('=== Task 108 — friendly-fire is impossible-by-construction (team derived when omitted) ===');
    checks.forEach(([label, ok]) => console.log('  ' + (ok ? 'PASS' : 'FAIL') + '  ' + label));
    console.log('  detail PRESENT: ' + JSON.stringify(out.present_detail));
    console.log('  detail OMITTED: ' + JSON.stringify(out.derive_detail));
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
