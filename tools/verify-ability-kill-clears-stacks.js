// tools/verify-ability-kill-clears-stacks.js — Task 130 (F6): the RUNTIME mechanism proof that an
// ability/deployable kill clears the victim's weapon-modifier (lifesteal) stacks.
//
// THE BUG (F6): modeFFA.js cleared the victim's lifesteal stacks on a gun/melee kill (inside
// applyCombatHit) but the Phase-1d ability/deployable death-sweep did NOT — so a kill by an ability or
// deployable left a stale lifesteal stack alive. THE FIX unifies both paths through one `applyKill`
// primitive that clears stacks unconditionally.
//
// This net drives the REAL host loop (simulateHostTick via the rAF shim) and asserts the CLEAR
// MECHANISM, not a consequence (Std 10 rule 3 / Std 12): it installs a spy over
// window.clearWeaponModifierStacksForPlayer that records the victimIds it is called with, then triggers
// two real kills and checks WHO the death path cleared. The test NEVER calls clear itself — the only
// caller is the death path in modeFFA.js — so a recorded victimId proves that path invoked it.
//
//   Scenario A — COMBAT kill (positive control, Std 18/19 "prove the source can see the thing"):
//     a lethal applyCombatHit on a bot must fire the clear for that bot. This path cleared on the BASE
//     code too, so A PASSES on both base and fix — its job is to prove the spy CAN observe a real clear,
//     so a silent spy in B means "the clear didn't fire", not "the spy is blind".
//   Scenario B — ABILITY kill via the death-sweep (THE BUG): a victim whose ENTITY is dead but whose
//     wrapper is still alive (the divergence an ability/deployable death produces) is processed by the
//     sweep. On the FIX the sweep routes through applyKill and clears the victim's stacks → spy fires.
//     On the BASE the sweep never clears → spy SILENT → RED. B's precondition (the sweep actually ran,
//     i.e. the wrapper synced to dead) is asserted explicitly so a green can't come from a scenario that
//     never happened (Std 16).
//
// Self-boots on an ephemeral port via harness-server (054 provenance + Std-24 polled post-conditions).
// Exit: 0 = fix verified | 1 = an ability kill did NOT clear stacks (the bug — expected RED on base) |
// 2 = could-not-run (infra).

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
    await waitInPage(page, '!!(window.HEROES && window.HEROES.length)', { timeoutMs: T, label: 'hero roster loaded' });

    // Host a normal (respawns ON) FFA with one bot so a kill can't trigger an elimination round-end that
    // would interfere with scenario B. RESPAWN_DELAY_MS is 3s, far longer than the ~1s sweep poll below.
    await page.evaluate(() => window.startFFAHost('KILLCLEAR',
      { mapName: '__default__', noRespawns: false, aiConfigs: [{ hero: 'marksman', difficulty: 'Easy', team: 0 }] }));
    await waitInPage(page, 'window._heroSelectOpen === true', { timeoutMs: T, label: 'pre-round hero-select open' });
    const picked = await page.evaluate(() => {
      const card = document.querySelector('.hero-card[data-hero-id="marksman"]') || document.querySelector('.hero-card');
      if (!card) return false;
      card.click();
      return true;
    });
    if (!picked) { console.error('  could not find a hero card to pick'); process.exitCode = 2; throw new Error('no hero card'); }
    await waitInPage(page,
      '!!(window.getFFAState && window.getFFAState() && window.getFFAState().match && window.getFFAState().match.roundActive)',
      { timeoutMs: T, label: 'FFA round went live' });

    const out = await page.evaluate(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      // Poll a post-condition (Std 24): returns as soon as it holds; on the buggy build (where the sweep
      // still SYNCS the wrapper but does not CLEAR) the wrapper-sync predicate still holds — so B's RED
      // comes from the clear assertion, a clean red, not an infra timeout (Std 20).
      const waitUntil = async (pred, maxTicks) => {
        for (let k = 0; k < (maxTicks || 60); k++) { if (pred()) return true; await sleep(16); }
        return pred();
      };

      // ── Mechanism spy: record every victimId the death path clears. We NEVER call clear ourselves,
      // so a recorded id proves modeFFA's death path invoked it. modeFFA reads window.* fresh per call,
      // so wrapping the window property intercepts BOTH kill paths. ──
      const cleared = [];
      const origClear = window.clearWeaponModifierStacksForPlayer;
      window.clearWeaponModifierStacksForPlayer = function (pid) {
        cleared.push(pid);
        if (typeof origClear === 'function') return origClear.apply(this, arguments);
      };

      const st = window.getFFAState();
      const ids = Object.keys(st.players);
      const localId = st.localId;
      const botId = ids.find(id => id !== localId && st.players[id] && st.players[id].isAI);
      const res = { localId, botId, players: ids.length, spyInstalled: typeof window.clearWeaponModifierStacksForPlayer === 'function' };
      if (!botId) return Object.assign(res, { error: 'no bot player found' });

      const localE = st.players[localId].entity;
      const botE = st.players[botId].entity;

      const reviveAll = () => {
        for (const id of ids) {
          const e = st.players[id];
          if (!e || !e.entity) continue;
          e.alive = true; e.entity.alive = true;
          if (typeof e.entity.maxHealth === 'number') e.entity.health = e.entity.maxHealth;
          e.respawnAt = 0;
        }
      };
      // Seed a REAL lifesteal stack local→bot so the clear operates on live state (not a no-op). Force a
      // lifesteal config onto the shooter's weapon so seeding is hero-independent; applyWeaponModifierEffects
      // populates the module-private _stacks[localId][botId]. (That state has no public getter — hence the
      // mechanism spy above is how we observe the clear.)
      const seedStack = () => {
        localE.weapon = localE.weapon || {};
        localE.weapon.lifestealStacks = { maxStacks: 3, percentPerStack: 10, timeoutMs: 8000 };
        if (typeof window.applyWeaponModifierEffects === 'function') {
          window.applyWeaponModifierEffects(localE, localId, botE, botId, 20);
        }
      };

      // ── Scenario A — COMBAT kill (positive control): lethal applyCombatHit on the bot. ──
      reviveAll(); cleared.length = 0; seedStack();
      let aErr = null, aResult = null;
      try {
        aResult = window.applyCombatHit({
          shooterEntity: localE, shooterId: localId,
          victimEntity: botE, damage: 1e9, weaponType: 'gun'
        });
      } catch (e) { aErr = String(e && e.message || e); }
      res.scenarioA = {
        error: aErr,
        killed: !!(aResult && aResult.killed),
        clearedVictim: cleared.indexOf(botId) !== -1,
        clearedList: cleared.slice()
      };

      // ── Scenario B — ABILITY death-sweep (the bug): entity dead, wrapper alive, tagged with its killer. ──
      reviveAll(); cleared.length = 0; seedStack();
      botE._lastDamagedByEntity = localE;   // "the ability/deployable that killed the bot"
      botE.alive = false;                   // takeDamage() would have done this…
      botE.health = 0;
      st.players[botId].alive = true;       // …but the wrapper is still alive — the divergence the sweep fixes
      const bSweptFirst = await waitUntil(() => st.players[botId].alive === false, 60); // sweep ran?
      res.scenarioB = {
        swept: bSweptFirst && st.players[botId].alive === false,   // precondition: the death-sweep processed it
        clearedVictim: cleared.indexOf(botId) !== -1,              // THE assertion: stacks cleared on the ability path
        clearedList: cleared.slice()
      };

      // Restore the real clear so teardown/other overlays behave.
      window.clearWeaponModifierStacksForPlayer = origClear;
      return res;
    });

    console.log('\n── Ability/deployable kill clears lifesteal stacks (real host loop) ──');
    console.log(JSON.stringify(out, null, 2));

    if (out.error) { console.error('  setup error: ' + out.error); process.exitCode = 2; }
    else if (out.scenarioA && out.scenarioA.error) { console.error('  scenario A threw: ' + out.scenarioA.error); process.exitCode = 2; }
    else {
      // Positive control — the spy can observe a real clear (else B's silence would be meaningless).
      out.scenarioA.killed
        ? pass('A: the combat kill registered (applyCombatHit.killed === true)')
        : fail('A: the combat hit did not register a kill — cannot use it as a positive control');
      out.scenarioA.clearedVictim
        ? pass('A: the COMBAT kill path cleared the victim\'s stacks — the spy observes a real clear (positive control good)')
        : fail('A: the combat kill did NOT clear stacks — the spy is blind or the combat path regressed');
      // Precondition — the sweep actually processed the ability death (Std 16: a green can\'t come from a
      // scenario that never ran).
      out.scenarioB.swept
        ? pass('B: the death-sweep processed the ability kill (wrapper synced to dead) — the scenario ran')
        : fail('B: the death-sweep never synced the wrapper — the ability-kill scenario did not occur');
      // THE assertion — RED on base (sweep never clears), GREEN on fix (sweep → applyKill → clear).
      out.scenarioB.clearedVictim
        ? pass('B: the ABILITY kill path cleared the victim\'s stacks — F6 fixed (was RED on base)')
        : fail('B: the ability kill LEFT the victim\'s stacks uncleared — F6 present (expected RED on base code)');
    }

    console.log('\n── Page errors ──');
    pageErrors.length === 0 ? pass('no page errors') : fail('page errors: ' + JSON.stringify(pageErrors.slice(0, 5)));

    // COVERAGE — emitted FROM THE RUN: the modes/heroes/maps actually driven, and the checks that ran.
    const mode = 'ffa';
    console.log('COVERAGE MODES=[' + mode + '] ROLES=[host] HEROES=[marksman] MAPS=[__default__] NET=[combat-kill clears stacks (control), ability-death-sweep clears stacks (F6)]');

    process.exitCode = process.exitCode || (failures ? 1 : 0);
    if (process.exitCode === 0) console.log('\n\x1b[32mFIX VERIFIED: every kill path (combat + ability sweep) clears the victim\'s lifesteal stacks.\x1b[0m');
    else if (process.exitCode === 1) console.log('\n\x1b[31mBUG PRESENT: an ability kill left lifesteal stacks uncleared (expected RED on base code).\x1b[0m');
  } catch (err) {
    console.error('\n\x1b[31mINFRASTRUCTURE (not an assertion)\x1b[0m: ' + ((err && err.message) ? err.message.split('\n')[0] : err));
    process.exitCode = process.exitCode || 2;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) stopServer(server);
  }
})();
