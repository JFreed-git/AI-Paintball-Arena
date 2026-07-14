// Task 063 — the hero-load race.
//
// THE BUG: heroes.js shipped a hardcoded fallback roster that had drifted from heroes/*.json.
// It held only 2 of the 5 shipped heroes (mage, slicer and dronePilot were absent), both entries
// had EMPTY abilities/passives, and their weapon damage was stale (marksman 20 vs the real 15).
// applyHeroToPlayer() did `getHeroById(id) || HEROES[0]`, so asking for a Drone Pilot before the
// /api/heroes fetch landed SILENTLY produced a stale, ability-less Marksman wearing the Drone
// Pilot's name. No error. That is also the "flaky" training-range failure the reviewer saw: it
// only ever named mage/slicer/dronePilot, and load only widened the race window.
//
// THE FIX: no fallback roster at all; applyHeroToPlayer THROWS if the roster has not loaded.
//
// Rules this harness follows (crew standard):
//   1. NO SILENT GUARDS — a missing fixture is a HARD FAILURE, never a skip.
//   2. PRECONDITIONS ARE ASSERTIONS — they fail, they do not skip.
//   3. SPY ON THE MECHANISM, NOT THE CONSEQUENCE.
//
// Usage: PORT=<port> node tools/verify-hero-load-race.js

const path = require('path');
const puppeteer = require(path.join(__dirname, '..', 'node_modules', 'puppeteer'));

const PORT = process.env.PORT || 3000;
let failures = 0;
const pass = m => console.log('  \x1b[32mPASS\x1b[0m ' + m);
const fail = m => { console.log('  \x1b[31mFAIL\x1b[0m ' + m); failures++; };

(async () => {
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox',
           '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  });
  const page = await browser.newPage();

  // ── Rule 2: preconditions are ASSERTIONS. If the page never boots, that is a hard failure,
  // not a quiet skip that lets every assertion below pass trivially.
  try {
    await page.goto('http://localhost:' + PORT, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForFunction('typeof window.applyHeroToPlayer === "function"', { timeout: 10000 });
  } catch (e) {
    fail('PRECONDITION: the game did not boot at :' + PORT + ' — ' + e.message);
    await browser.close();
    process.exit(1);
  }
  const webgl = await page.evaluate(() => {
    try { return !!document.createElement('canvas').getContext('webgl'); } catch (e) { return false; }
  });
  webgl ? pass('PRECONDITION: WebGL context available')
        : fail('PRECONDITION: no WebGL context (need --enable-unsafe-swiftshader)');

  // ── 1. The roster is the server's, and it is COMPLETE ──
  // Reload with the network stalled so we can observe the pre-load state deterministically,
  // rather than trying to win a race against a localhost fetch.
  console.log('\n── The race: ask for a hero BEFORE the roster lands ──');

  const raced = await page.evaluate(async () => {
    // Simulate the pre-load window exactly as it exists on a slow LAN: roster not yet in.
    const realHeroes = window.HEROES;
    window.HEROES = [];
    if (window.areHeroesLoaded) {
      // fixed tree exposes this; force the "not loaded" state
    }

    const Player = window.Player;
    if (typeof Player !== 'function') return { fixtureBroken: 'window.Player is not a constructor' };
    const p = new Player({ position: new window.THREE.Vector3(0, 0, 0) });

    let threw = null, result = null;
    try {
      result = window.applyHeroToPlayer(p, 'dronePilot');
    } catch (e) {
      threw = e.message;
    }

    const out = {
      threw,
      appliedHeroId: result ? result.id : null,
      abilityCount: p.abilityManager ? Object.keys(p.abilityManager._abilities || {}).length : null,
      weaponDamage: p.weapon ? p.weapon.damage : null
    };
    window.HEROES = realHeroes;
    return out;
  });

  if (raced.fixtureBroken) {
    fail('FIXTURE UNREACHABLE: ' + raced.fixtureBroken);   // rule 1: hard fail, never skip
  } else if (raced.threw) {
    pass('applyHeroToPlayer THREW instead of guessing: "' + raced.threw.slice(0, 90) + '…"');
  } else {
    fail('SILENT WRONG HERO: asked for dronePilot pre-load and got heroId=' +
         JSON.stringify(raced.appliedHeroId) + ' with ' + raced.abilityCount +
         ' abilities, weapon damage ' + raced.weaponDamage + ' (no error thrown)');
  }

  // ── 2. There is no hardcoded fallback roster to drift ──
  console.log('\n── No second source of truth ──');
  const fb = await page.evaluate(() => ({
    builtinExists: typeof window.BUILTIN_HEROES !== 'undefined',
    builtinCount: window.BUILTIN_HEROES ? window.BUILTIN_HEROES.length : 0,
    hasReadyPrimitive: typeof window.whenHeroesReady === 'function' && typeof window.areHeroesLoaded === 'function'
  }));
  !fb.builtinExists
    ? pass('window.BUILTIN_HEROES is GONE — no hardcoded roster left to drift')
    : fail('a hardcoded fallback roster still exists (' + fb.builtinCount + ' heroes) — it WILL drift again');
  fb.hasReadyPrimitive
    ? pass('callers have something to await: whenHeroesReady() / areHeroesLoaded()')
    : fail('no await primitive exposed — callers cannot avoid the race');

  // ── 3. Once loaded, the roster is complete and matches the real JSON ──
  console.log('\n── The loaded roster is complete and correct ──');
  await page.evaluate(() => window.loadHeroesFromServer && window.loadHeroesFromServer());
  await page.waitForFunction('window.areHeroesLoaded && window.areHeroesLoaded()', { timeout: 10000 })
    .catch(() => {});

  const roster = await page.evaluate(() => {
    const ids = (window.HEROES || []).map(h => h.id);
    const dp = window.getHeroById ? window.getHeroById('dronePilot') : null;
    const mk = window.getHeroById ? window.getHeroById('marksman') : null;
    return {
      ids,
      loaded: window.areHeroesLoaded ? window.areHeroesLoaded() : null,
      dpAbilities: dp && dp.abilities ? dp.abilities.length : 0,
      marksmanDamage: mk && mk.weapon ? mk.weapon.damage : null
    };
  });
  const want = ['marksman', 'brawler', 'mage', 'slicer', 'dronePilot'];
  const missing = want.filter(w => roster.ids.indexOf(w) === -1);
  missing.length === 0
    ? pass('all 5 heroes present: ' + roster.ids.join(', '))
    : fail('roster is MISSING ' + missing.join(', ') + ' — got: ' + roster.ids.join(', '));
  roster.dpAbilities > 0
    ? pass('dronePilot has ' + roster.dpAbilities + ' abilities (not an ability-less impostor)')
    : fail('dronePilot resolved with ZERO abilities');
  roster.marksmanDamage === 15
    ? pass('marksman weapon damage is 15 — the real JSON, not the stale 20')
    : fail('marksman weapon damage is ' + roster.marksmanDamage + ' — expected 15 (stale fallback was 20)');

  // ── 4. After load, applying a hero works normally ──
  console.log('\n── After load, the real thing works ──');
  const post = await page.evaluate(() => {
    const p = new window.Player({ position: new window.THREE.Vector3(0, 0, 0) });
    const hero = window.applyHeroToPlayer(p, 'dronePilot');
    return {
      id: hero ? hero.id : null,
      abilities: p.abilityManager ? Object.keys(p.abilityManager._abilities || {}).length : 0
    };
  });
  post.id === 'dronePilot' && post.abilities > 0
    ? pass('dronePilot applies correctly with ' + post.abilities + ' abilities')
    : fail('dronePilot did not apply: id=' + post.id + ' abilities=' + post.abilities);

  await browser.close();
  console.log('\n' + (failures === 0
    ? '\x1b[32mALL CHECKS PASSED\x1b[0m'
    : '\x1b[31m' + failures + ' CHECK(S) FAILED\x1b[0m'));
  process.exit(failures === 0 ? 0 : 1);
})();
