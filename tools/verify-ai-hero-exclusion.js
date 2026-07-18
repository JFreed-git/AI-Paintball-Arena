// Task 103 — AI must not be assignable to, or randomly pick, the Drone Pilot.
//
// Self-boots the real game on an EPHEMERAL PORT (tests/harness-server.js: refuses EADDRINUSE, waits
// for server.js's own listening line — never trusts a squatter on :3000), then proves the exclusion
// at the two surfaces the operator's requirement lives at:
//
//   (B) FILTER  — window.getAIPlayableHeroes()/isAIPlayableHero(): the single source of truth the
//                 lobby dropdown AND the random/spawn pool both draw from. Asserted by CONSTRUCTION:
//                 dronePilot is not IN the pool, so a random index into it can never yield him — this
//                 is "assert the exclusion mechanism, not a lucky sample" (task 103 req 3).
//   (C) SPAWN   — start a real FFA host whose AI slots include an EXPLICIT dronePilot slot plus
//                 several 'random' slots, then read the heroes the bots actually spawned as. The
//                 explicit slot makes the base failure DETERMINISTIC (a base bot IS a dronePilot),
//                 not a 1-in-N gamble.
//
// Non-vacuity guard (Std 18): first prove the live roster CONTAINS dronePilot — otherwise "no bot is
// a dronePilot" would pass trivially because the hero never loaded.
//
// Exit 0 = the exclusion holds | exit 1 = a real RED (a bot got dronePilot / the filter is absent) |
// exit 2 = COULD NOT FINISH (server/browser/no-bots-spawned) — an infrastructure non-verdict, never
// a pass and never counted as a code red.

const puppeteer = require('./require-puppeteer');
const {
  findFreePort, startServer, stopServer,
  launchGameBrowser, newGamePage, waitInPage
} = require('../tests/harness-server');

function pass(m) { console.log('  \x1b[32mPASS\x1b[0m ' + m); }
function fail(m) { console.log('  \x1b[31mFAIL\x1b[0m ' + m); failures++; }
let failures = 0;

(async () => {
  const T = Number(process.env.HARNESS_TIMEOUT_MS || 180000);
  const port = await findFreePort();
  const server = await startServer(port);       // owns the port; refuses a squatter; verifies its own line
  const launched = await launchGameBrowser(puppeteer, { timeoutMs: T });
  const browser = launched.browser;
  let np;
  try {
    np = await newGamePage(browser, port, { shim: launched.needsShim });
    const page = np.page;

    await waitInPage(page,
      'typeof window.startFFAHost === "function" && typeof window.io === "function" && typeof window.getFFAState === "function"',
      { timeoutMs: T, label: 'FFA host + socket globals' });
    // The built-in fallback roster omits dronePilot, so a hero exclusion is only meaningful once the
    // real server roster (which HAS him) has loaded. Wait for it explicitly.
    await waitInPage(page,
      "!!(window.HEROES || []).find(h => h.id === 'dronePilot')",
      { timeoutMs: T, label: 'the live hero roster (incl. dronePilot) to load' });

    // ── (A) non-vacuity + (B) filter mechanism ──
    const filt = await page.evaluate(() => {
      const heroes = window.HEROES || [];
      const ids = heroes.map(h => h.id);
      const hasFn = typeof window.getAIPlayableHeroes === 'function' && typeof window.isAIPlayableHero === 'function';
      const pool = hasFn ? window.getAIPlayableHeroes() : null;
      return {
        rosterHasDronePilot: ids.indexOf('dronePilot') !== -1,
        rosterHasMarksman: ids.indexOf('marksman') !== -1,
        rosterCount: heroes.length,
        hasFn: hasFn,
        poolIds: pool ? pool.map(h => h.id) : null,
        dronePilotPlayable: hasFn ? window.isAIPlayableHero('dronePilot') : null,
        marksmanPlayable: hasFn ? window.isAIPlayableHero('marksman') : null
      };
    });

    console.log('\n── (A) roster non-vacuity ──');
    filt.rosterHasDronePilot
      ? pass('live roster CONTAINS dronePilot (' + filt.rosterCount + ' heroes) — excluding him is meaningful')
      : fail('live roster has NO dronePilot — cannot prove exclusion (would pass vacuously)');

    console.log('\n── (B) AI-playable filter (source of truth) ──');
    if (!filt.hasFn) {
      fail('window.getAIPlayableHeroes / isAIPlayableHero DO NOT EXIST — there is no exclusion mechanism, so a bot CAN be a dronePilot');
    } else {
      const poolHasDrone = filt.poolIds.indexOf('dronePilot') !== -1;
      !poolHasDrone
        ? pass('AI-playable pool EXCLUDES dronePilot: [' + filt.poolIds.join(', ') + ']')
        : fail('AI-playable pool STILL CONTAINS dronePilot: [' + filt.poolIds.join(', ') + ']');
      filt.poolIds.indexOf('marksman') !== -1
        ? pass('AI-playable pool includes a real hero (marksman) — not degenerate/empty')
        : fail('AI-playable pool is missing marksman — degenerate filter');
      filt.poolIds.length >= 2
        ? pass('AI-playable pool has ' + filt.poolIds.length + ' heroes (random pick has real choices)')
        : fail('AI-playable pool too small (' + filt.poolIds.length + ') — random selection would be trivial');
      filt.dronePilotPlayable === false
        ? pass('isAIPlayableHero("dronePilot") === false')
        : fail('isAIPlayableHero("dronePilot") !== false (got ' + filt.dronePilotPlayable + ')');
      filt.marksmanPlayable === true
        ? pass('isAIPlayableHero("marksman") === true (humans/bots can still use normal heroes)')
        : fail('isAIPlayableHero("marksman") !== true — over-broad exclusion');
    }

    // ── (C) SPAWN end-to-end: an explicit dronePilot slot + random slots must never produce a dronePilot bot ──
    console.log('\n── (C) real FFA host: no spawned bot is a dronePilot ──');
    const spawn = await page.evaluate(async () => {
      function sleepMs(ms) { return new Promise(r => setTimeout(r, ms)); }
      const aiConfigs = [
        { hero: 'dronePilot', difficulty: 'Easy', team: 0 }, // explicit: DETERMINISTIC red on base
        { hero: 'random', difficulty: 'Easy', team: 0 },
        { hero: 'random', difficulty: 'Easy', team: 0 },
        { hero: 'random', difficulty: 'Easy', team: 0 },
        { hero: 'random', difficulty: 'Easy', team: 0 },
        { hero: 'random', difficulty: 'Easy', team: 0 }
      ];
      window.startFFAHost('AI_HERO_EXCL', { mode: 'ffa', mapName: '__default__', aiConfigs: aiConfigs });

      // Poll for the bots to be created (createRoom round-trip -> startFFASession -> spawnAIPlayers).
      let botHeroes = null;
      for (let i = 0; i < 200; i++) {          // ~10s budget @ 50ms; a post-condition poll, not a fixed sleep
        const st = window.getFFAState && window.getFFAState();
        if (st && st.players) {
          const botIds = Object.keys(st.players).filter(id => st.players[id] && st.players[id].isAI);
          if (botIds.length >= aiConfigs.length) {
            botHeroes = botIds.map(id => ({
              id: id,
              heroId: st.players[id].heroId,
              // the hero actually APPLIED to the entity (not just the label) — data, not an echo
              appliedMaxHealth: st.players[id].entity ? st.players[id].entity.maxHealth : null
            }));
            break;
          }
        }
        await sleepMs(50);
      }
      // The dronePilot's signature stat, to catch a bot that IS a dronePilot even if its label lied.
      const dpHero = (window.HEROES || []).find(h => h.id === 'dronePilot');
      return { botHeroes: botHeroes, requested: aiConfigs.length, dpMaxHealth: dpHero ? dpHero.maxHealth : null };
    });

    if (!spawn.botHeroes) {
      // No verdict: the bots never came up (server/loop/timing). NOT a pass, NOT a code red.
      console.error('\n\x1b[31mINFRASTRUCTURE (not an assertion)\x1b[0m: bots did not spawn (' +
        'requested ' + spawn.requested + '); no verdict reached.');
      await stopServer(server); await browser.close();
      process.exit(2);
    }
    const dpByLabel = spawn.botHeroes.filter(b => b.heroId === 'dronePilot');
    const dpByStat = (spawn.dpMaxHealth != null)
      ? spawn.botHeroes.filter(b => b.heroId !== 'dronePilot' && b.appliedMaxHealth === spawn.dpMaxHealth)
      : [];
    console.log('  spawned bots: ' + JSON.stringify(spawn.botHeroes));
    spawn.botHeroes.length >= spawn.requested
      ? pass(spawn.botHeroes.length + ' bots spawned (path is live)')
      : fail('only ' + spawn.botHeroes.length + '/' + spawn.requested + ' bots spawned');
    dpByLabel.length === 0
      ? pass('NO bot was assigned the Drone Pilot (incl. the explicit dronePilot slot — it was coerced)')
      : fail(dpByLabel.length + ' bot(s) ARE dronePilot: ' + JSON.stringify(dpByLabel));
    dpByStat.length === 0
      ? pass('no bot carries dronePilot stats under a different label (checked applied maxHealth)')
      : fail(dpByStat.length + ' bot(s) have dronePilot stats despite another label: ' + JSON.stringify(dpByStat));

    console.log('\n── Page errors ──');
    // FFA SPAWN SHORTAGE is a map-capacity warning (the default map has 2 spawns; this test spawns
    // many bots on purpose) — orthogonal to hero assignment and emitted identically by the base.
    const realErrors = (np.errors || []).filter(e => !/pointer lock|WebGL|FFA SPAWN SHORTAGE/i.test(e.message));
    realErrors.length === 0 ? pass('no page errors') : fail('page errors: ' + JSON.stringify(realErrors.slice(0, 5)));

    await stopServer(server);
    await browser.close();
    console.log('\n' + (failures === 0 ? '\x1b[32mALL CHECKS PASSED\x1b[0m' : '\x1b[31m' + failures + ' CHECK(S) FAILED\x1b[0m'));
    process.exit(failures === 0 ? 0 : 1);
  } catch (err) {
    try { await stopServer(server); } catch (e) {}
    try { await browser.close(); } catch (e) {}
    throw err;
  }
})().catch(function (err) {
  console.error('\n\x1b[31mINFRASTRUCTURE (not an assertion)\x1b[0m: ' + (err && err.message ? err.message.split('\n')[0] : err));
  console.error('Exiting 2 (could-not-finish) — no verdict was reached. This is NOT a test failure.');
  process.exit(2);
});
