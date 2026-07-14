/**
 * tools/probe-ffa-round.js — does an FFA round actually START, and how long does it really take?
 *
 * 🔴 READ THIS BEFORE YOU CHANGE THE WAIT. I got this WRONG TWICE and it cost the crew a task.
 *
 * The FFA host path (modeFFA.js:3150) opens a PRE-ROUND HERO-SELECT MODAL:
 *
 *     window.showPreRoundHeroSelect({ seconds: 15, onSelected: ..., onLockIn: ... })
 *
 * Nobody clicks it in headless — but IT AUTO-LOCKS-IN AFTER 15 SECONDS, and only THEN does
 * startRoundCountdown() run and match.roundActive go true. So:
 *
 *     waited  1500ms  ->  roundActive false      "a second product-side gate!"   WRONG
 *     waited    12s   ->  roundActive false      "CONFIRMED still false"          WRONG AGAIN
 *     waited    40s   ->  roundActive TRUE       the round starts BY ITSELF       <-- the truth
 *
 * I asked "could my own setup have caused this?", extended the wait to 12s, and declared the
 * doubt discharged. "Long enough for any countdown" was a bound I NEVER READ. The modal is 15s.
 *
 *   ASKING "COULD MY SETUP HAVE CAUSED THIS?" ONCE IS NOT THE SAME AS ASKING IT UNTIL THE
 *   ANSWER IS NO. A doubt resolved by asserting a bound you did not read is not a control —
 *   it is the original guess wearing a bigger number, and it FEELS rigorous, which is what
 *   makes it dangerous.
 *
 * ── AND DO NOT "FIX" THIS BY CALLING startFFARound() ──────────────────────────────────────
 * `window.startFFARound` (modeFFA.js:3353) is a DEAD EXPORT: `git grep` finds its definition
 * and NOTHING ELSE. Zero callers, repo-wide (task-038 flagged it as dead). A harness that calls
 * it starts a round BY A ROUTE NO PLAYER CAN TAKE — an instrument that reaches the state through
 * a door the product does not use is measuring itself, not the product (Standard 54).
 *
 * The two legitimate doors are: WAIT past the modal (what this probe does — it is what a player
 * experiences), or DRIVE THE HERO-SELECT (click it, like a player does).
 *
 * Also measured here, and it matters: `ffaActive` GOES TRUE ON A DEAD LOOP — room created, 2
 * players, tick at zero. It is a terrible liveness signal. `lastTs` ADVANCING is the only thing
 * that means the game is alive.
 *
 * Usage:
 *   PORT=<p> USE_CHROME=1 node tools/probe-ffa-round.js    # real compositor (the loop runs)
 *   PORT=<p>              node tools/probe-ffa-round.js    # bundled Chromium (the loop is dead)
 *
 * Exit: 0 = round started. 1 = it did not (a real finding). 2 = could not finish.
 */
const puppeteer = require('./require-puppeteer');
const PORT = process.env.PORT || 3142;
const T = 120000;
const USE_CHROME = process.env.USE_CHROME === '1';

(async () => {
  const browser = await puppeteer.launch(Object.assign({
    headless: 'new', timeout: T, protocolTimeout: T,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader']
  }, USE_CHROME ? { channel: 'chrome' } : {}));
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push((e.message || String(e)).slice(0, 90)));

  await page.goto('http://localhost:' + PORT, { waitUntil: 'networkidle2', timeout: T });
  await page.waitForFunction('typeof window.startFFAHost === "function"', { timeout: T, polling: 100 });
  await page.waitForFunction('!!(window.HEROES||[]).length', { timeout: T, polling: 100 });

  const booted = await page.evaluate(() => {
    window.startFFAHost('PROBE_FFA', { aiConfigs: [{ hero: 'marksman', difficulty: 'Easy', team: 0 }] });
    return true;
  });

  // ffaActive — explicit polling (NOT rAF: that is the thing under test)
  let ffaActive = false;
  try {
    await page.waitForFunction('window.ffaActive === true', { timeout: 20000, polling: 100 });
    ffaActive = true;
  } catch (e) { ffaActive = false; }

  const r = await page.evaluate(async () => {
    const st = () => (window.getFFAState ? window.getFFAState() : null);
    const s0 = st();
    const before = s0 ? s0.lastTs : null;
    const roundBefore = !!(s0 && s0.match && s0.match.roundActive);
    await new Promise(res => setTimeout(res, 40000));
    const s1 = st();
    const after = s1 ? s1.lastTs : null;
    const roundAfter = !!(s1 && s1.match && s1.match.roundActive);
    return {
      before, after, tickAdvanced: (before != null && after != null && after !== before),
      roundBefore, roundAfter,
      playerCount: s1 && s1.players ? Object.keys(s1.players).length : 0
    };
  });

  await browser.close();
  console.log('\n  ── FFA host, ' + (USE_CHROME ? "channel:'chrome'" : "headless 'new' (no channel)") + ', flag ON, NO shim ──');
  console.log('    ffaActive         : ' + (ffaActive ? '✅ true' : '🔴 false (createRoom ack never fired)'));
  console.log('    players in state  : ' + r.playerCount);
  console.log('    lastTs            : ' + r.before + '  ->  ' + r.after + '   (40000ms)');
  console.log('    HOST TICK         : ' + (r.tickAdvanced ? '✅ RUNNING' : '🔴 DEAD'));
  console.log('    match.roundActive : ' + r.roundBefore + '  ->  ' + r.roundAfter +
    (r.roundAfter ? '   ✅ ROUND STARTED' : '   🔴 STILL FALSE — a SECOND, product-side gate'));
  if (errs.length) console.log('    page errors       : ' + errs.slice(0, 2).join(' | '));
  process.exit(r.roundAfter ? 0 : 1);
})().catch(e => { console.error('  probe could not finish: ' + e.message); process.exit(2); });
