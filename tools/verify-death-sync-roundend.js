// Task 101 — VERIFY the operator-approved ROOT fix (variant 2b: ALWAYS SYNC).
//
// THE BUG (reproduced separately in repro-dp-freeze-live.js Stage 5): the wrapper flag entry.alive and
// the entity flag entry.entity.alive diverge. The body input/physics phase gates on the WRAPPER
// (modeFFA.js applyLocalInput / Phase 1), while abilityManager.update early-returns on the ENTITY
// (abilities.js:259). The two death-sync paths (applyCombatHit + the Phase-1d death sweep) and the
// last-player-standing check (checkEliminationWin) were all gated on state.match.roundActive. So when a
// death does not sync entry.alive (e.g. roundActive read false during active play), the wrapper stays
// alive → the Drone Pilot's deployables freeze AND the round-end check never sees the death → the round
// never ends. The operator's words: "everyone else was dead but because they didn't count as dead when
// killed by me, the round never ended."
//
// THE FIX removes the roundActive gate from death PROCESSING (checkEliminationWin, applyCombatHit's sync,
// the death sweep) and adds a _roundTransition re-entry guard to endRound. Invariant: entry.alive never
// diverges from entry.entity.alive.
//
// THIS NET drives the REAL host loop (simulateHostTick via the rAF shim), forces the operator's
// precondition (roundActive=false during active play, _roundTransition=false), kills an entity leaving
// the wrapper alive (the divergence a missed sync produces), and asserts the sweep RE-SYNCS the wrapper
// and the round ENDS. It must go RED against the base modeFFA.js (checkout the pre-fix file): the wrapper
// stays alive and the round never ends. It asserts the MECHANISM (entry.alive synced; endRound fired),
// not a consequence (Std 10/12/20).
//
// Self-boots on an ephemeral port via harness-server. Exit: 0 = fix verified | 1 = NOT synced / round
// did not end (the bug — expected RED on base code) | 2 = could-not-run (infra).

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
      { timeoutMs: T, label: 'dronePilot hero JSON loaded' });

    // Host a noRespawns (elimination) FFA with the local player as a DP + one bot, and pick the DP card.
    // Elimination mode is where "last player standing ends the round" applies — the operator's scenario.
    await page.evaluate(() => window.startFFAHost('DEATHSYNC',
      { mapName: '__default__', noRespawns: true, aiConfigs: [{ hero: 'marksman', difficulty: 'Easy', team: 0 }] }));
    await waitInPage(page, 'window._heroSelectOpen === true', { timeoutMs: T, label: 'pre-round hero-select open' });
    const picked = await page.evaluate(() => {
      const card = document.querySelector('.hero-card[data-hero-id="dronePilot"]');
      if (!card) return false;
      card.click();
      return true;
    });
    if (!picked) { console.error('  could not find the dronePilot hero card'); process.exitCode = 2; throw new Error('no dronePilot card'); }
    await waitInPage(page,
      '!!(window.getFFAState && window.getFFAState() && window.getFFAState().match && window.getFFAState().match.roundActive)',
      { timeoutMs: T, label: 'FFA elimination round went live' });

    const out = await page.evaluate(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      // Poll a post-condition instead of a fixed sleep (crew Std 24): returns as soon as it holds, and on
      // the BUGGY build (where it never holds) it exhausts the cap and returns false — a CLEAN assertion
      // RED, not an infra timeout (Std 20). The fix's effect lands in ONE host tick; the cap is generous.
      const waitUntil = async (pred, maxTicks) => {
        for (let k = 0; k < (maxTicks || 60); k++) { if (pred()) return true; await sleep(16); }
        return pred();
      };
      const st = window.getFFAState();
      const ids = Object.keys(st.players);
      const localId = st.localId;
      const botId = ids.find(id => id !== localId && st.players[id] && st.players[id].isAI);
      const res = { localId, botId, noRespawns: !!st.noRespawns, players: ids.length };
      if (!botId) return Object.assign(res, { error: 'no bot player found' });

      // Restore a clean live-ish baseline: everyone alive at both layers, and force the OPERATOR'S
      // PRECONDITION — roundActive false during active play, no transition in flight.
      const reviveAll = () => {
        for (const id of ids) {
          const e = st.players[id];
          if (!e || !e.entity) continue;
          e.alive = true; e.entity.alive = true;
          if (typeof e.entity.maxHealth === 'number') e.entity.health = e.entity.maxHealth;
          e.respawnAt = 0;
        }
      };

      // ── Scenario A: a NORMAL hero (the bot) takes a lethal hit that did not sync, in a stuck round. ──
      reviveAll();
      st.match.roundActive = false;          // the "stuck round": roundActive wrongly false during play
      window._roundTransition = false;       // no legit transition in flight
      // Simulate a DP deployable kill (the operator's path): the victim entity is dead and tagged with
      // its killer (as applyCombatHit/deployable damage does), but the wrapper is still alive because the
      // sync was skipped. The Phase-1d death sweep attributes the kill from _lastDamagedByEntity and calls
      // recordKill → checkEliminationWin, which is exactly the chain that was blocked while roundActive=false.
      st.players[botId].entity._lastDamagedByEntity = st.players[localId].entity; // the DP killed the bot
      st.players[botId].entity.alive = false;
      st.players[botId].entity.health = 0;
      st.players[botId].alive = true;        // <- the divergence
      const aBefore = { botWrapperAlive: st.players[botId].alive, roundTransition: !!window._roundTransition };
      // Post-condition: the death sweep re-syncs the wrapper and checkEliminationWin ends the round.
      await waitUntil(() => window._roundTransition === true, 60);
      const aAfter = {
        botWrapperAlive: st.players[botId].alive,     // FIX: sweep syncs this to false
        botEntityAlive: st.players[botId].entity.alive,
        roundEnded: !!window._roundTransition          // FIX: checkEliminationWin → endRound sets this true
      };
      res.scenarioA = { before: aBefore, after: aAfter,
        wrapperSynced: st.players[botId].alive === false,
        roundEnded: !!window._roundTransition };

      // ── Scenario B: the DRONE PILOT'S OWN entity dies in a stuck round (the freeze root). ──
      // The sweep is entity-agnostic, so the DP's own divergence must resolve identically — this is why
      // the pilot no longer sits in the frozen-but-wrapper-alive limbo that froze the deployables.
      reviveAll();
      st.match.roundActive = false;
      window._roundTransition = false;
      st.players[localId].entity.alive = false;
      st.players[localId].entity.health = 0;
      st.players[localId].alive = true;      // <- the divergence, on the DP itself
      // Post-condition: the sweep syncs the pilot's own wrapper to dead (no frozen-but-alive limbo).
      await waitUntil(() => st.players[localId].alive === false, 60);
      res.scenarioB = {
        dpWrapperAliveAfter: st.players[localId].alive,
        dpSynced: st.players[localId].alive === false
      };

      return res;
    });

    console.log('\n── Death-sync + round-end fix (real host loop, noRespawns) ──');
    console.log(JSON.stringify(out, null, 2));

    if (out.error) { console.error('  setup error: ' + out.error); process.exitCode = 2; }
    else {
      // Scenario A — the operator's actual symptom + normal-hero invariant.
      out.scenarioA.wrapperSynced
        ? pass('A: a normal hero\'s wrapper entry.alive RE-SYNCED to dead after the unsynced death (invariant restored)')
        : fail('A: normal hero left entity-dead / wrapper-alive — the divergence persists (bug)');
      out.scenarioA.roundEnded
        ? pass('A: the round ENDED (last-player-standing fired) — the operator\'s "round never ended" is fixed')
        : fail('A: the round did NOT end — checkEliminationWin never fired (bug)');
      // Scenario B — the DP freeze root: the pilot\'s own divergence resolves too.
      out.scenarioB.dpSynced
        ? pass('B: the Drone Pilot\'s OWN wrapper synced to dead — no frozen-but-alive limbo (freeze root fixed)')
        : fail('B: the Drone Pilot stayed entity-dead / wrapper-alive — the freeze root persists (bug)');
    }

    console.log('\n── Page errors ──');
    pageErrors.length === 0 ? pass('no page errors') : fail('page errors: ' + JSON.stringify(pageErrors.slice(0, 5)));

    process.exitCode = process.exitCode || (failures ? 1 : 0);
    if (process.exitCode === 0) console.log('\n\x1b[32mFIX VERIFIED: deaths sync entry.alive regardless of roundActive; the round can end.\x1b[0m');
    else if (process.exitCode === 1) console.log('\n\x1b[31mBUG PRESENT: unsynced death / round did not end (expected RED on base code).\x1b[0m');
  } catch (err) {
    console.error('\n\x1b[31mINFRASTRUCTURE (not an assertion)\x1b[0m: ' + ((err && err.message) ? err.message.split('\n')[0] : err));
    process.exitCode = process.exitCode || 2;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) stopServer(server);
  }
})();
