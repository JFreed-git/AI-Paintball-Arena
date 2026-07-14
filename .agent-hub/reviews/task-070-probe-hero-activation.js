// REVIEWER PROBE — is the 4-hero training-range RED real, or an rAF-polling artifact?
//
// Discriminator: run the EXACT predicate 070 uses, in the SAME headless Chromium,
// but polled on a TIMER instead of requestAnimationFrame.
//   rAF-polled  -> if it times out, that tells us nothing (rAF is dead headless)
//   timer-polled -> if it times out, the condition IS GENUINELY FALSE. That is a real bug.
//
// POSITIVE CONTROL (Standard 54): brawler passes today. If brawler succeeds here and
// the others do not, the rig can succeed and the rejection means something.
// If brawler ALSO fails, my rig is broken and I conclude NOTHING.

const path = require('path');
const ROOT = '/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena-integration';
const harness = require(path.join(ROOT, 'tests/harness-server.js'));
const puppeteer = require(path.join(ROOT, 'node_modules/puppeteer'));

const HEROES = ['brawler', 'dronePilot', 'mage', 'marksman', 'slicer'];

// The two predicates, verbatim from each version of validate.js
const P_OLD = 'window.trainingRangeActive === true';
const P_NEW = '!!(window.getTrainingRangeState && window.getTrainingRangeState() && window.getTrainingRangeState().player)';

(async () => {
  const port = await harness.findFreePort();
  const server = await harness.startServer(port);
  console.log('server on ephemeral port ' + port + ' (keystone harness-server.js — dogfooding it)\n');

  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=swiftshader'],
    timeout: 60000
  });

  console.log('browser: bundled Chromium (the one validate.js uses)');
  console.log('predicate polling: TIMER (100ms) — NOT rAF\n');
  console.log('hero          rAF-alive?   OLD(flag)      NEW(player object)');
  console.log('----------------------------------------------------------------');

  const results = [];
  for (const hero of HEROES) {
    const page = await browser.newPage();
    await page.goto('http://localhost:' + port, { waitUntil: 'networkidle2', timeout: 60000 });
    await page.waitForFunction('typeof window.startTrainingRange === "function"',
      { timeout: 60000, polling: 100 });

    // Is rAF actually alive in this browser? Count frames over 500ms.
    const rafFrames = await page.evaluate(() => new Promise(res => {
      let n = 0; const t0 = Date.now();
      const tick = () => { n++; if (Date.now() - t0 < 500) requestAnimationFrame(tick); else res(n); };
      requestAnimationFrame(tick);
      setTimeout(() => res(n), 700); // backstop: if rAF never fires, resolve anyway
    }));

    await page.evaluate((h) => { window.startTrainingRange(h); }, hero);

    const check = async (pred) => {
      const t0 = Date.now();
      try {
        await page.waitForFunction(pred, { timeout: 8000, polling: 100 }); // TIMER poll
        return { ok: true, ms: Date.now() - t0 };
      } catch (e) {
        return { ok: false, ms: Date.now() - t0 };
      }
    };

    const oldR = await check(P_OLD);
    const newR = await check(P_NEW);

    // If the new predicate failed, ask the page WHY — what does the state actually contain?
    let detail = '';
    if (!newR.ok) {
      detail = await page.evaluate(() => {
        if (typeof window.getTrainingRangeState !== 'function') return 'getTrainingRangeState MISSING';
        const s = window.getTrainingRangeState();
        if (!s) return 'state is ' + String(s);
        return 'state exists, keys=[' + Object.keys(s).join(',') + '] player=' + String(s.player);
      });
    }

    console.log(
      hero.padEnd(13) +
      String(rafFrames).padEnd(12) +
      (oldR.ok ? 'PASS' : 'FAIL').padEnd(15) +
      (newR.ok ? 'PASS ' + newR.ms + 'ms' : 'FAIL (timeout)')
    );
    if (detail) console.log('              └─ ' + detail);

    results.push({ hero, rafFrames, old: oldR.ok, new: newR.ok, detail });
    await page.close();
  }

  await browser.close();
  await harness.stopServer(server);

  console.log('\n================= VERDICT =================');
  const control = results.find(r => r.hero === 'brawler');
  if (!control.new) {
    console.log('RIG BROKEN — the positive control (brawler) FAILED under timer-polling.');
    console.log('I conclude NOTHING from the other heroes. exit 2 (BLOCKED).');
    process.exit(2);
  }
  console.log('positive control (brawler NEW predicate): PASS — the rig CAN succeed.\n');

  const failed = results.filter(r => !r.new);
  if (failed.length === 0) {
    console.log('ALL 5 HEROES PASS the 070 predicate when polled on a TIMER.');
    console.log('=> The 4-hero RED in npm test is a FALSE RED: an rAF-polling artifact.');
    console.log('=> THE GAME IS FINE. validate.js needs polling: on its waits.');
  } else {
    console.log('STILL FAILING under timer-polling (rAF is NOT the excuse): ' +
      failed.map(f => f.hero).join(', '));
    console.log('=> These are REAL. The condition is genuinely false.');
  }
  process.exit(0);
})().catch(e => { console.error('PROBE ERROR: ' + e.message); process.exit(2); });
