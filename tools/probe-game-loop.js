/**
 * tools/probe-game-loop.js — IS THE BROWSER'S GAME LOOP ACTUALLY RUNNING?
 *
 * Built for 077 (leader msg-1056: "hand your probe to worker-8"). It answers, with numbers, the
 * question that a dozen greens and four confident inferences could not:
 *
 *     does state.lastTs ADVANCE, and does rAF FIRE, under a given puppeteer launch config?
 *
 * WHY IT EXISTS
 * The crew spent hours reasoning about this from config files and from harness greens. Both were
 * wrong, in both directions:
 *   - "the flag is the fix"          -> WRONG. The flag ships a renderer that EXISTS and a loop
 *                                       that NEVER RUNS. (My post. Refuted by run A below.)
 *   - "my nets pass, so the browser  -> WRONG. A green tells you about the thing that went green.
 *      is fine"                         It tells you nothing about the machine underneath UNLESS
 *                                       the check would have gone RED had that machine been dead.
 * So: stop inferring, and measure the loop directly.
 *
 * MEASURED ON THIS BOX (same server, minutes apart):
 *
 *   A)  headless:'new' + --enable-unsafe-swiftshader, NO channel
 *         lastTs   0 -> 0      rAF ticks/500ms: 0      🔴 LOOP DEAD, renderer exists
 *
 *   B)  channel:'chrome' + --enable-unsafe-swiftshader
 *         lastTs 1941 -> 2458  rAF ticks/500ms: 31     ✅ LOOP ALIVE (~62fps)
 *
 * `channel:'chrome'` is the load-bearing change. The flag alone is not sufficient.
 *
 * IT MEASURES TWO SEPARATE THINGS, and conflating them is what cost the crew the evening:
 *   rAF fires        — what puppeteer's waitForFunction (raf polling) needs in order to RE-evaluate
 *   lastTs advances  — what every assertion about GAMEPLAY needs
 * They are not the same. rAF is the compositor; the game's own loop dies independently if three.js
 * throws on a WebGL context it cannot get.
 *
 * NOTE FOR THE LOOP-ALIVE GATE (077/078): a dead loop does NOT mean a net is untestable. Nets that
 * drive `am.update(dt)` by hand (tools/verify-*.js) return TRUE VERDICTS on a corpse — proven, run
 * A, 18/18 + 3/3 + 4/4 green with rAF at zero. The gate must ask "does THIS net need the loop?",
 * not "is the loop alive?", or it silences the only instruments that still work.
 *
 * Usage:
 *   PORT=<port> node tools/probe-game-loop.js            # headless 'new'   (no channel)
 *   PORT=<port> USE_CHROME=1 node tools/probe-game-loop.js   # channel:'chrome'
 *
 * Exit: 0 = loop ALIVE. 1 = loop DEAD (a real finding, not an error). 2 = could not finish.
 */
const puppeteer = require('./require-puppeteer');
const PORT = process.env.PORT || 3000;
const T = Number(process.env.HARNESS_TIMEOUT_MS || 120000);
const USE_CHROME = process.env.USE_CHROME === '1';

(async () => {
  const browser = await puppeteer.launch(Object.assign({
    headless: 'new',
    timeout: T,
    protocolTimeout: T,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader']
  }, USE_CHROME ? { channel: 'chrome' } : {}));

  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push((e.message || String(e)).slice(0, 120)));

  await page.goto('http://localhost:' + PORT, { waitUntil: 'networkidle2', timeout: T });
  // polling:'raf' is the DEFAULT and it is a trap on a dead loop. Explicit 'mutation'/interval
  // polling is Standard 58 — a waitForFunction that can only re-evaluate on a frame cannot be used
  // to find out whether frames are happening.
  await page.waitForFunction('typeof window.startTrainingRange === "function"',
    { timeout: T, polling: 100 });
  await page.waitForFunction('!!(window.HEROES||[]).length', { timeout: T, polling: 100 });

  const r = await page.evaluate(async () => {
    window.startTrainingRange({ _heroId: 'slicer' });

    // Wait on the PLAYER, not the clock — and not on a frame, which is the thing under test.
    const dl = performance.now() + 60000;
    while (performance.now() < dl) {
      const s = window.getTrainingRangeState && window.getTrainingRangeState();
      if (s && s.player) break;
      await new Promise(res => setTimeout(res, 25));
    }

    const st = () => (window.getTrainingRangeState ? window.getTrainingRangeState() : null);

    // (a) does rAF itself fire? — what waitForFunction depends on
    let rafTicks = 0;
    const bump = () => { rafTicks++; requestAnimationFrame(bump); };
    requestAnimationFrame(bump);

    // (b) does the GAME's tick advance? — what every gameplay assertion depends on
    const s0 = st();
    const before = s0 ? s0.lastTs : null;
    await new Promise(res => setTimeout(res, 500));   // setTimeout, NOT rAF — see above
    const s1 = st();
    const after = s1 ? s1.lastTs : null;

    return {
      before, after,
      advanced: (before != null && after != null && after !== before),
      rafTicks,
      hasRenderer: !!window.renderer,
      playerExists: !!(s1 && s1.player)
    };
  });

  await browser.close();

  const mode = USE_CHROME ? "channel:'chrome'" : "headless 'new' (NO channel)";
  console.log('\n  ── ' + mode + ', --enable-unsafe-swiftshader ON, NO rAF SHIM ──');
  console.log('    player exists   : ' + r.playerExists);
  console.log('    renderer exists : ' + r.hasRenderer + '   <- note: TRUE even when the loop is dead');
  console.log('    lastTs before   : ' + r.before);
  console.log('    lastTs after    : ' + r.after + '   (500ms later)');
  console.log('    rAF ticks/500ms : ' + r.rafTicks);
  if (pageErrors.length) console.log('    page errors     : ' + pageErrors.slice(0, 3).join(' | '));
  console.log('\n    GAME LOOP: ' + (r.advanced ? '✅ ALIVE' : '🔴 DEAD — lastTs did not move'));
  console.log('    rAF      : ' + (r.rafTicks > 0 ? '✅ FIRING' : '🔴 NEVER FIRED — waitForFunction cannot re-evaluate'));

  process.exit(r.advanced ? 0 : 1);
})().catch(function (err) {
  // exit 2 = COULD NOT FINISH. Never 1 — 1 means "I measured, and the loop is dead", which is a
  // real finding. An infrastructure failure must never counterfeit a measurement.
  process.stderr.write('\nINFRASTRUCTURE (not a measurement): ' + (err && err.message) + '\n' +
    'Exiting 2 (could-not-finish) — the probe never got to read lastTs.\n');
  process.exit(2);
});
