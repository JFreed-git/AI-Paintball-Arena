// tests/test-ffa-respawn.js — Task 114 respawn-check net.
//
// Proves, in a REAL FFA host session driven to a live round, that:
//   R1  a player who DIES gets respawned by the game tick — entry.alive returns to true, the entity is
//       reset (alive, health back to maxHealth), and respawnAt is cleared. The trigger under test is
//       modeFFA.js:1793 (`!alive && respawnAt>0 && now>=respawnAt -> respawnPlayer`).
//   R2  on respawn the LOCAL player can SWITCH heroes — respawn installs the game's own
//       window._ffaRespawnHeroCallback (the switch-on-respawn entry), and calling it with 'mage'
//       actually LOADS the mage weapon (asserted against getHeroById('mage').weapon — the ASK, not a
//       hardcoded copy — and shown to differ from the marksman weapon it replaced).
//
// This net DOGFOODS the shared driveToLiveRound helper (harness-server.js) — the capture of worker-1's
// task-079 by-hand finding that FFA round start is gated on the self-releasing hero-select overlay.
//
// SELF-BOOT, ephemeral port, provenance-guarded (H.startServer resolves ONLY on our server.js printing
// its own listening line for the exact port; EADDRINUSE is a hard fail). NEEDS the game loop: respawn
// fires from the tick, so this is NOT needsGameLoop:false — assertGameLoopAlive gates it, and the
// default bundled-Chromium path installs the timer-backed rAF shim so the tick actually runs.
//
// Post-conditions are POLLED (H.waitInPage), never slept on (Std 24) — load-immune by construction.
// Exit 0 = all pass; 1 = a real fail; 2 = BLOCKED (could not run — never a red, never a green).
//
// RED-FIRST / NON-VACUITY (Std 12/20): break the respawn trigger (modeFFA.js:1793, e.g. `if (false &&
// ...)`) and this net goes RED — R1a/R1b fail (host stays dead) and R2a fails (no respawn -> the prompt
// is never offered -> window._ffaRespawnHeroCallback stays null, a HARD FAIL, not a skip). Restore with
// `git checkout HEAD -- modeFFA.js` and it goes GREEN. See task-114-result.md for the n>=3 evidence.
//
// NOT COVERED (task 079 already flagged the same gaps): the remote LAN CLIENT respawn path
// (initClientSession / client snapshot apply — this is host-side only); TDM / elimination (No-Respawns)
// modes; a real projectile kill (death is staged via the entity's own takeDamage + the two on-death
// entry fields the game sets at modeFFA.js:776-777, because there is no exposed window.killPlayer —
// the SUBJECT under test is respawn, not the damage/hit path, which other nets own).

'use strict';
const puppeteer = require('puppeteer');
const H = require('./harness-server.js');

function blocked(m) { console.error('BLOCKED (exit 2): ' + m); process.exit(2); }

(async () => {
  let server, browser;
  try { server = await H.startServer(); } catch (e) { blocked('server boot: ' + ((e && e.message) || e)); }
  const port = server.__port;
  let errors = [];
  try {
    // Real-Chrome-aware launch (opt-in HARNESS_REAL_CHROME=1); default bundled Chromium + rAF shim.
    // The shim is REQUIRED: respawn is tick-driven, so the loop must run.
    const kind = await H.launchGameBrowser(puppeteer);
    browser = kind.browser;
    const gp = await H.newGamePage(browser, port, { shim: kind.needsShim });
    const page = gp.page;
    errors = gp.errors;

    // Refuse to grade a game we cannot watch run — respawn NEEDS the loop (not exempt).
    await H.assertGameLoopAlive(page);

    // Precondition (NO SILENT GUARD, Std 2): the real hero roster must be loaded, or getHeroById('mage')
    // falls back and R2's weapon cross-check is vacuous.
    await H.waitInPage(page,
      "!!(window.getHeroById && window.getHeroById('mage') && window.getHeroById('mage').weapon && window.getHeroById('marksman'))",
      { label: 'hero roster loaded (mage + marksman)' });

    // A synthetic first gesture (matches validate.js's FFA-boot net).
    await page.mouse.click(10, 10);

    // Boot an FFA HOST by the operator's real path (socket createRoom -> startFFASession). ZERO bots
    // keeps it deterministic: nobody else can kill the host or reach a kill limit mid-test.
    const booted = await page.evaluate(() => {
      try {
        if (typeof window.startFFAHost !== 'function') return { ok: false, reason: 'startFFAHost not exposed' };
        window.startFFAHost('RESPAWN_NET', { mapName: 'Arena', killLimit: 999, aiConfigs: [] });
        return { ok: true };
      } catch (e) { return { ok: false, reason: (e && e.message) || String(e) }; }
    });
    if (!booted.ok) blocked('FFA host failed to start: ' + booted.reason);
    await H.waitInPage(page, 'window.ffaActive === true',
      { label: 'FFA match active (createRoom ack -> startFFASession)' });

    // DOGFOOD driveToLiveRound: drive past the self-releasing hero-select gate to roundActive===true.
    await H.driveToLiveRound(page);

    // ── R1: kill the host, then let the tick respawn it ──
    // Honest death: deplete health via the entity's OWN takeDamage (entity.alive -> false through the
    // real path), then set the two entry fields modeFFA.js sets on lethal damage (modeFFA.js:776-777).
    // respawnAt is short so the net is fast; the TRIGGER it exercises (modeFFA.js:1793) is identical.
    const killed = await page.evaluate(() => {
      const st = window.getFFAState && window.getFFAState();
      const e = st && st.players && st.players[st.localId];
      if (!e || !e.entity) return { ok: false, reason: 'no host entry in state.players' };
      if (e.heroId !== 'marksman') return { ok: false, reason: 'host hero is ' + e.heroId + ', expected marksman (default lock-in)' };
      e.entity.takeDamage(e.entity.health + 100);          // real depletion -> entity.alive = false
      e.alive = false;                                     // modeFFA.js:776 on-death bookkeeping
      e.respawnAt = performance.now() + 250;               // modeFFA.js:777 (short so the net is fast)
      return { ok: true, deadEntry: e.alive === false, deadEntity: e.entity.alive === false, maxHealth: e.entity.maxHealth };
    });
    if (!killed.ok) blocked('could not stage host death: ' + killed.reason);
    if (!killed.deadEntry || !killed.deadEntity) blocked('host did not actually die (entry.alive/entity.alive not false)');

    // Poll the REAL post-condition: the host is alive again. Only respawnPlayer (via the tick) flips it.
    let respawnTimedOut = false;
    try {
      // waitForFunction evaluates a STRING as an EXPRESSION, so this must be one expression, not a
      // statement sequence — an IIFE keeps it readable while staying a single expression.
      await H.waitInPage(page,
        "(function(){var s=window.getFFAState&&window.getFFAState();return !!(s&&s.players&&s.players[s.localId]&&s.players[s.localId].alive===true);})()",
        { timeoutMs: 15000, label: 'host respawned (entry.alive back to true via the tick)' });
    } catch (e) { respawnTimedOut = true; }

    const r1 = await page.evaluate(() => {
      const st = window.getFFAState && window.getFFAState();
      const e = st && st.players && st.players[st.localId];
      return {
        entryAlive: !!(e && e.alive === true),
        entityAlive: !!(e && e.entity && e.entity.alive === true),
        healthRestored: !!(e && e.entity && e.entity.health === e.entity.maxHealth),
        respawnAtCleared: !!(e && e.respawnAt === 0),
        health: e && e.entity ? e.entity.health : null,
        maxHealth: e && e.entity ? e.entity.maxHealth : null
      };
    });

    // ── R2: on respawn, switch heroes via the game's OWN entry ──
    // showRespawnHeroPrompt (host respawn) installs window._ffaRespawnHeroCallback. NO SILENT GUARD
    // (Std 1): if it is absent the respawn prompt was never offered -> HARD FAIL, not a skip.
    const r2 = await page.evaluate(() => {
      const st = window.getFFAState && window.getFFAState();
      const e = st && st.players && st.players[st.localId];
      const w0 = e && e.entity && e.entity.weapon;
      const out = {
        promptOffered: typeof window._ffaRespawnHeroCallback === 'function',
        beforeHeroId: e && e.heroId,
        before: w0 ? { cooldownMs: w0.cooldownMs, magSize: w0.magSize, maxRange: w0.maxRange, damage: w0.damage } : null
      };
      if (!out.promptOffered) return out;                  // caller fails loud on this
      window._ffaRespawnHeroCallback('mage');              // the game's own switch-on-respawn path
      const w1 = e && e.entity && e.entity.weapon;
      out.afterHeroId = e && e.heroId;
      out.after = w1 ? { cooldownMs: w1.cooldownMs, magSize: w1.magSize, maxRange: w1.maxRange, damage: w1.damage } : null;
      const mw = window.getHeroById('mage').weapon;        // the ASK — cross-check vs the def, don't hardcode (Std 4/6)
      out.expected = { cooldownMs: mw.cooldownMs, magSize: mw.magSize, maxRange: mw.maxRange, damage: mw.damage };
      return out;
    });

    // ── verdict ──
    const r2WeaponMatchesDef = !!(r2.after && r2.expected &&
      r2.after.cooldownMs === r2.expected.cooldownMs &&
      r2.after.magSize === r2.expected.magSize &&
      r2.after.maxRange === r2.expected.maxRange &&
      r2.after.damage === r2.expected.damage);
    const r2WeaponChanged = !!(r2.before && r2.after && JSON.stringify(r2.before) !== JSON.stringify(r2.after));

    const checks = [
      ['R1a: dead host respawns — entry.alive returns to true (tick -> respawnPlayer)', r1.entryAlive && !respawnTimedOut],
      ['R1b: respawn reset the entity — alive true, health back to maxHealth, respawnAt cleared', r1.entityAlive && r1.healthRestored && r1.respawnAtCleared],
      ['R2a: respawn offered the hero-switch prompt (window._ffaRespawnHeroCallback installed)', r2.promptOffered],
      ['R2b: switching to mage on respawn loaded the MAGE weapon (matches getHeroById(mage), differs from marksman)',
        r2WeaponMatchesDef && r2WeaponChanged && r2.beforeHeroId === 'marksman' && r2.afterHeroId === 'mage']
    ];

    // COVERAGE — EMITTED FROM THE RUN, never typed (Std: a green you cannot audit; over-claim guard).
    // MODES from state.mode, ROLES from state.isHost, HEROES from the heroIds the local player actually
    // held this run (marksman -> mage). MAPS is OMITTED on purpose: the run exposes no map name at
    // runtime (the arena group is always 'PaintballArena'), and the guard forbids typing 'Arena'.
    const cov = await page.evaluate(() => {
      const st = window.getFFAState && window.getFFAState();
      return { mode: (st && st.mode) || '', role: st && st.isHost ? 'host' : 'client' };
    });
    const heroesRun = [r2.beforeHeroId, r2.afterHeroId].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);
    console.log('COVERAGE MODES=[' + cov.mode + '] ROLES=[' + cov.role + '] HEROES=[' + heroesRun.join(',') + '] NET=[R1a,R1b,R2a,R2b]');

    console.log('=== Task 114 — FFA respawn + switch-hero-on-respawn ===');
    console.log('  [harness] browser: ' + kind.version + (kind.degraded ? ' (BUNDLED + rAF shim)' : ' (REAL Chrome)'));
    checks.forEach(function (c) { console.log('  ' + (c[1] ? 'PASS' : 'FAIL') + '  ' + c[0]); });
    console.log('  R1 detail: ' + JSON.stringify(r1) + ' respawnTimedOut=' + respawnTimedOut);
    console.log('  R2 detail: ' + JSON.stringify(r2));
    if (errors.length) console.log('  page errors: ' + JSON.stringify(errors.slice(0, 4)));
    const allPass = checks.every(function (c) { return c[1]; });
    console.log(allPass ? 'ALL PASS' : 'FAILED');
    process.exit(allPass ? 0 : 1);
  } catch (e) {
    blocked('unexpected: ' + ((e && e.stack) || e) + (errors && errors.length ? ' | errs ' + JSON.stringify(errors.slice(0, 4)) : ''));
  } finally {
    try { if (browser) await browser.close(); } catch (e) {}
    try { if (server) await H.stopServer(server); } catch (e) {}
  }
})();
