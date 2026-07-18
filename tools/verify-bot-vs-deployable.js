// tools/verify-bot-vs-deployable.js — Task 108 red-first proof of Finding C.
//
// FINDING C: a bot's fire could never damage a deployable (Command Center / drone). The AI damage
// callback (modeFFA `onPlayerHit`, the block around the old line :749) resolved its victim by scanning
// state.players and EARLY-RETURNED on any entity that wasn't a player — and deployables live OUTSIDE
// state.players. So every bot shot that struck an enemy CC was silently dropped: bots could not destroy
// deployables, which the operator explicitly wanted ("Yes bots need to be able to destroy deployables").
//
// THE FIX (task 108): that callback now routes through the ONE central seam `window.applyCombatHit`,
// which handles a non-player (deployable) victim by applying takeDamage + tagging the attacker.
//
// WHAT THIS NET PROVES, deterministically:
//   1. ACQUISITION — an enemy bot's hit-candidate list (getAllHitCandidates, the same list the AI aims
//      from via buildAITargetList) CONTAINS the pilot's CC. So a bot CAN target it. BASE: also true —
//      acquisition was never the bug; the DROP was. This guards the "does a bot ever aim at it" gap.
//   2. APPLICATION — invoking the bot's REAL `onPlayerHit` callback (captured live from the running
//      modeFFA loop, not re-implemented) with the CC entity APPLIES the damage: cc.health drops and the
//      CC carries `_lastDamagedByEntity === the bot's entity` (attribution reaches the deployable).
//      BASE modeFFA.js: the callback early-returns on the CC → health UNCHANGED, no attribution → RED.
//
// Why capture-and-invoke instead of a live bot aiming a rifle: the bug is in the CALLBACK, not in the
// aim. Driving real projectile flight would add wall-clock/aim flakiness (the exact thing Standard 24
// bans) while testing aiOpponent, not Finding C. Capturing the real closure the loop builds and feeding
// it a real deployable victim isolates the bug site and is load-immune. The acquisition check (1) closes
// the "could a bot ever reach this callback with a CC?" question structurally.
//
// Self-boots on an ephemeral port; bundled Chrome-for-Testing (no channel:'chrome'), never the
// operator's Chrome. Polls post-conditions, no fixed sleeps. Exit 0 = pass; 1 = a real fail (the RED
// we want against base); 2 = BLOCKED (could not set the scenario up — never a green, never a red).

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
    // PAUSABLE timer-backed rAF shim (headless Chromium never composites, so rAF never fires and the
    // modeFFA loop is dead). Deploy with the loop PAUSED (camera stays where we aim it); UNPAUSE to let
    // the real simulateHostTick run tickAIPlayers — which is where the real onPlayerHit closure is built.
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
        while (performance.now() < dl) { try { if (pred()) return true; } catch (e) {} await sleep(16); }
        return false;
      }
      const R = {}; const log = (m) => console.log('DBG ' + m);

      window.startLocalFFA({ _heroId: 'dronePilot' });
      if (!await pollFor(() => { const st = window.getFFAState && window.getFFAState(); const e = st && st.players && st.players[st.localId]; return e && e.entity && e.entity.abilityManager; }, 15000))
        return { error: 'local pilot never appeared' };

      const st = window.getFFAState();
      const localId = st.localId;
      const pilotEntry = st.players[localId];
      const pilot = pilotEntry.entity;
      const am = pilot.abilityManager;
      pilot.input = pilot.input || {};

      // ── DEPLOY the CC (loop PAUSED — drive am.update by hand so the aim camera holds) ──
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
      if (!pilot._dpCC) return { error: 'CC never built', diag: { building: !!pilot._dpBuilding, placeValid: pilot._dpPlaceValid } };
      const cc = pilot._dpCC;
      if (!cc.entity || typeof cc.entity.health !== 'number' || typeof cc.entity.takeDamage !== 'function')
        return { error: 'CC has no damageable entity', diag: { hasEntity: !!cc.entity } };
      log('CC built, health=' + cc.entity.health);

      // ── Inject an ENEMY BOT into state.players. Real Player entity, isAI, alive. Its aiInstance is a
      // capture stub: setTargets is a no-op and update() just grabs the ctx the loop hands it — so the
      // bot never fires on its own (deterministic) but we obtain the REAL onPlayerHit closure the loop
      // constructs in tickAIPlayers. Place it a few units from the CC so it's a normal live entity. ──
      const ccPos = cc.entity.position;
      const botPos = new THREE.Vector3(ccPos.x + 4, cc.entity.feetY, ccPos.z);
      const botEntity = new window.Player({ position: botPos, feetY: cc.entity.feetY, maxHealth: 100, color: 0x00ff00 });
      botEntity.position.copy(botPos);
      botEntity.feetY = cc.entity.feetY;
      botEntity._hitboxYaw = 0;
      // Enemy team: in FFA everyone is team 0 and areHostile(0,0,'ffa') is TRUE (FFA has no teams), so a
      // team-0 bot is already hostile to the team-0 CC — which is exactly the operator's FFA scenario.
      const botId = 'bot_test';
      const botAi = {
        weapon: { modelType: 'gun', damage: 25 },
        setTargets: function () {},
        update: function (dt, ctx) { this._ctx = ctx; }
      };
      st.players[botId] = { entity: botEntity, heroId: 'brawler', alive: true, isAI: true, aiInstance: botAi, respawnAt: 0, team: 0 };

      // ── UNPAUSE briefly: simulateHostTick runs tickAIPlayers (needs roundActive) → builds the real
      // onPlayerHit closure and calls botAi.update(dt, ctx). Also stamps _team/_dpOwnerId. Then RE-PAUSE. ──
      window.__loopPaused = false;
      const captured = await pollFor(() =>
        st.match && st.match.roundActive &&
        botAi._ctx && typeof botAi._ctx.onPlayerHit === 'function' &&
        typeof pilot._team !== 'undefined' && typeof pilot._dpOwnerId !== 'undefined', 6000);
      window.__loopPaused = true;
      if (!captured) return { error: 'never captured the AI onPlayerHit closure (roundActive=' + !!(st.match && st.match.roundActive) + ', gotCtx=' + !!botAi._ctx + ')' };
      log('captured onPlayerHit; roundActive');

      // CHECK 1 — ACQUISITION: the enemy bot's hit-candidate list contains the pilot's CC. This is the
      // same list buildAITargetList feeds the AI, so a bot CAN aim at the enemy CC.
      const botCands = window.getAllHitCandidates(botEntity, botEntity._team || 0) || [];
      R.acquire_ccInBotTargets = botCands.some(c => c.entity === cc.entity);
      R.acquire_detail = { candidateIds: botCands.map(c => c.id) };

      // CHECK 2 — APPLICATION: invoke the REAL captured callback with the CC entity. Fix → damage lands.
      const healthBefore = cc.entity.health;
      cc.entity._lastDamagedByEntity = null; // clear so we prove THIS hit set it
      botAi._ctx.onPlayerHit(25, cc.entity);
      const healthAfter = cc.entity.health;
      R.apply_healthDropped = (healthAfter < healthBefore);
      R.apply_droppedBy = healthBefore - healthAfter;
      R.apply_attributedToBot = (cc.entity._lastDamagedByEntity === botEntity);
      R.apply_detail = { healthBefore, healthAfter, lastDamagedBy: cc.entity._lastDamagedByEntity === botEntity ? 'bot' : (cc.entity._lastDamagedByEntity ? 'other' : 'none') };

      return R;
    });

    if (out.error) blocked(out.error + (out.diag ? ' | ' + JSON.stringify(out.diag) : '') + (errs.length ? ' | errs ' + JSON.stringify(errs.slice(0, 4)) : ''));

    const checks = [
      ['1: an enemy bot CAN target the pilot\'s CC (it is in the bot\'s hit-candidate list)', out.acquire_ccInBotTargets],
      ['2a: the bot\'s real onPlayerHit callback APPLIES damage to the CC (cc.health drops)', out.apply_healthDropped],
      ['2b: the CC is attributed to the bot entity (_lastDamagedByEntity)', out.apply_attributedToBot]
    ];
    console.log('=== Task 108 — Finding C: bots can damage deployables ===');
    checks.forEach(([label, ok]) => console.log('  ' + (ok ? 'PASS' : 'FAIL') + '  ' + label));
    console.log('  detail acquire: ' + JSON.stringify(out.acquire_detail));
    console.log('  detail apply:   ' + JSON.stringify(out.apply_detail));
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
