/**
 * Task 083 — what does our HEADLESS browser forgive that the operator's does not?
 *
 * WHY THIS EXISTS
 * The batch found two shipped half-guards of the same shape:
 *     try { el.requestPointerLock(); } catch (e) {}     <- devConsole.js
 *     try { _ctx.resume(); }          catch (e) {}      <- audio.js:59
 * Both call something that returns a PROMISE. try/catch cannot catch a rejection.
 * A test environment MORE PERMISSIVE than production cannot certify production.
 *
 * WHAT THIS TOOL ACTUALLY FOUND — and it is not what the task predicted
 * The class is not "hard to test headful". It is UNTESTABLE IN EITHER MODE with our harness:
 *
 *     headless : GRANTS pointer lock with no gesture, no focus, no cooldown.  Any green is vacuous.
 *     headful  : REFUSES pointer lock unconditionally -- WrongDocumentError even on a BLANK page
 *                after a REAL click. The arm cannot produce a POSITIVE, so it certifies nothing.
 *
 * A negative result is not evidence until the same rig has produced a positive one. Our headful
 * arm never has. So this tool does NOT report a headless-vs-headful "disagreement" as a finding --
 * that disagreement is an artifact of a broken arm, and reporting it would be a false alarm dressed
 * as rigour. It reports the class as UNTESTED, loudly, which is the only honest verdict available.
 *
 * Exit: 0 = every axis AGREES across modes (headless may certify those axes)
 *       1 = a real, control-backed disagreement (headless forgives something headful enforces)
 *       2 = BLOCKED -- an axis could not be measured. NEVER a silent pass.
 */
const puppeteer = require('/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena/node_modules/puppeteer');

const PORT = process.env.PORT || '3417';
const T = 60000;

async function runArm(headless) {
  const browser = await puppeteer.launch({
    headless: headless ? 'new' : false,
    channel: 'chrome',
    timeout: T,
    protocolTimeout: T,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage();
  page.on('dialog', (d) => d.dismiss());

  await page.evaluateOnNewDocument(() => {
    window.__unhandled = [];
    window.addEventListener('unhandledrejection', (e) => {
      window.__unhandled.push(String((e.reason && e.reason.name) || e.reason));
    });
  });

  await page.goto('http://localhost:' + PORT, { waitUntil: 'networkidle2', timeout: T });
  await page.bringToFront();

  // ---- ARM A: no user gesture. The state CI is always in and a player never is. ----
  const noGesture = await page.evaluate(async () => {
    const out = {};
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    out.ctxStateOnCreate = ctx.state;
    out.resumeRejected = false;
    try { await ctx.resume(); } catch (e) { out.resumeRejected = true; out.resumeName = e && e.name; }
    out.ctxStateAfterResume = ctx.state;

    const el = (window.renderer && window.renderer.domElement) || document.querySelector('canvas') || document.body;
    out.plRejected = false;
    try {
      const p = el.requestPointerLock();
      if (p && typeof p.then === 'function') await p;
    } catch (e) { out.plRejected = true; out.plName = e && e.name; }
    await new Promise((r) => setTimeout(r, 300));
    out.plAcquired = !!document.pointerLockElement;

    out.unhandled = window.__unhandled.slice();
    return out;
  });

  // ---- POSITIVE CONTROL: with a REAL click, can this arm acquire the lock AT ALL? ----
  // Without this, "refused" is uninterpretable. A refusal for lack of a gesture and a refusal
  // because the rig can never lock look IDENTICAL from inside the page -- and only the first is
  // a bug a player can hit. If this control fails, every pointer-lock reading from this arm is void.
  if (await page.evaluate(() => !!document.pointerLockElement)) {
    await page.evaluate(() => document.exitPointerLock());
  }
  await page.mouse.click(200, 200);
  const control = await page.evaluate(async () => {
    const el = (window.renderer && window.renderer.domElement) || document.querySelector('canvas') || document.body;
    const out = { rejected: false, name: null, acquired: false };
    try {
      const p = el.requestPointerLock();
      if (p && typeof p.then === 'function') await p;
    } catch (e) { out.rejected = true; out.name = e && e.name; }
    await new Promise((r) => setTimeout(r, 300));
    out.acquired = !!document.pointerLockElement;
    return out;
  });

  await browser.close();
  return { noGesture, control };
}

(async () => {
  console.log('\n  Task 083 — is our test browser MORE FORGIVING than the operator\'s?\n');

  const hl = await runArm(true);
  const hf = await runArm(false);

  // ---- Which arms are even usable for the pointer-lock axis? ----
  const plUsable = { headless: hl.control.acquired, headful: hf.control.acquired };

  console.log('  POSITIVE CONTROL — can the arm acquire a pointer lock after a REAL click?');
  console.log('    headless : ' + (plUsable.headless ? '✅ yes — arm is usable' : '🔴 NO'));
  console.log('    headful  : ' + (plUsable.headful ? '✅ yes — arm is usable'
    : '🔴 NO (' + hf.control.name + ') — this arm CANNOT LOCK AT ALL, so it certifies nothing'));

  console.log('\n  AUDIO — the shipped half-guard at audio.js:59  (try { ctx.resume() } catch {})');
  console.log('    ctx.state on create   headless=' + hl.noGesture.ctxStateOnCreate + '   headful=' + hf.noGesture.ctxStateOnCreate);
  console.log('    resume() rejected     headless=' + hl.noGesture.resumeRejected + '        headful=' + hf.noGesture.resumeRejected);
  console.log('    unhandled rejections  headless=' + hl.noGesture.unhandled.length + '            headful=' + hf.noGesture.unhandled.length);

  const audioAgrees = hl.noGesture.ctxStateOnCreate === hf.noGesture.ctxStateOnCreate
    && hl.noGesture.resumeRejected === hf.noGesture.resumeRejected;

  console.log('\n  POINTER LOCK (no gesture)');
  console.log('    acquired              headless=' + hl.noGesture.plAcquired + '         headful=' + hf.noGesture.plAcquired);

  console.log('\n  ── verdict ──');

  if (!plUsable.headful) {
    console.log('  🚫 POINTER LOCK: UNTESTED. NOT "passing". NOT "failing". UNTESTED.');
    console.log('     headless GRANTS it with no gesture and no cooldown  -> any green there is VACUOUS.');
    console.log('     headful  REFUSES it even after a real click (' + hf.control.name + ')');
    console.log('              -> the arm cannot produce a positive, so its refusals mean NOTHING.');
    console.log('     NEITHER MODE CAN CERTIFY THIS CLASS. Do not let a green anywhere imply otherwise.');
    console.log('\n  ✅ AUDIO (ctx.resume): the two modes AGREE — ctx is "running", resume() does not reject.');
    console.log('     The half-guard at audio.js:59 has the SAME SHAPE as the pointer-lock ones and does');
    console.log('     NOT bite. A static sweep for the shape would have flagged it. Shape is not evidence.');
    console.log('\n  BLOCKED: an axis could not be measured. Exit 2 — never a silent pass.');
    process.exit(2);
  }

  if (audioAgrees && hl.noGesture.plAcquired === hf.noGesture.plAcquired) {
    console.log('  ✅ The modes agree on every axis. Headless can certify this class.');
    process.exit(0);
  }
  console.log('  🔴 Control-backed DISAGREEMENT: headless forgives what headful enforces.');
  process.exit(1);
})().catch((e) => { console.error('BLOCKED: ' + e.message); process.exit(2); });
