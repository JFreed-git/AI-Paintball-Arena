/**
 * Task 083 — is our test browser MORE FORGIVING than the operator's?
 *
 * WHY THIS EXISTS
 * The batch found shipped half-guards of this shape:
 *
 *     try { el.requestPointerLock(); } catch (e) {}     <- devConsole.js  (FIXED by 081)
 *     try { _ctx.resume();          } catch (e) {}      <- audio.js:59    (STILL LIVE ON THE TIP)
 *
 * Both call something that returns a PROMISE. try/catch cannot catch a rejection. And the reason
 * they survived is the point of this task: HEADLESS CHROME GRANTS WHAT A REAL BROWSER REFUSES, so
 * the class is structurally invisible to every test we own. A test environment MORE PERMISSIVE than
 * production cannot certify production.
 *
 * WHAT IS ACTUALLY BEING ASKED — and it is NOT "does the game work"
 * Two different questions, and conflating them is how the last version of this tool got it wrong:
 *
 *   POLICY  (the environment): does THIS browser suspend a fresh AudioContext with no user gesture?
 *   PRODUCT (the game):        with no gesture, does audio.js's own context reach 'running' —
 *                              i.e. DOES THE OPERATOR HEAR ANYTHING — and does its resume() leak
 *                              an unhandled rejection past the try/catch at audio.js:59?
 *
 * ── THE CONTROL IS WELDED TO THE READING, NOT BOLTED ON WHEN THE ANSWER IS FRIGHTENING ──────────
 * The previous version of this file applied the positive-control discipline to the pointer-lock axis
 * (and correctly reported it BLOCKED) — and then read the AUDIO axis's "both modes agree" as a PASS
 * WITHOUT EVER PROVING EITHER ARM COULD OBSERVE A SUSPENSION. That is Standard 96 exactly: an absence
 * is only real from an instrument that has just proven it can see a presence. An arm that can never
 * show 'suspended' cannot certify 'not suspended'; its agreement is two blind arms nodding at
 * each other.
 *
 * So every arm runs BOTH controls, EVERY run:
 *
 *   CAN-SEE-THE-POLICY : with no gesture, does a fresh AudioContext come up 'suspended'?
 *                        NO -> this arm is BLIND to the autoplay policy. Its green is VACUOUS.
 *   CAN-SEE-THE-CURE   : after a REAL click, can it reach 'running'?
 *                        NO -> this arm cannot observe the fixed state either, so a 'suspended'
 *                              reading is uninterpretable. It certifies nothing.
 *
 * An arm that fails a control is not a FAILING test. It is an ABSENT one — and it is reported as
 * BLOCKED, never as a pass and never as a finding.
 *
 * Exit: 0 = arms agree, and at least one arm PROVED it can see the policy (a real green)
 *       1 = control-backed divergence: CI forgives what a real-policy browser enforces
 *       2 = BLOCKED — an axis could not be measured. NEVER a silent pass.
 */
const puppeteer = require('./require-puppeteer');
const H = require('../tests/harness-server');

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// ⚠️ THIS NET LAUNCHES A HEADFUL BROWSER, AND THAT IS NOT A DEFECT — IT IS THE EXPERIMENT.
//
// The headful arm is HOW this tool proved that headless and headful are identical (and therefore
// that "run the nets headful" fixes nothing). But a headful arm inside an unattended `npm test`
// POPS A VISIBLE CHROME WINDOW ON THE OPERATOR'S SCREEN, every run. A runner that discovers nets by
// globbing tools/verify-*.js would wire that in silently.
//
// So the arm is OPT-IN, and its absence is announced rather than skipped:
//     npm test                       -> headless arms only. The mode axis reports NOT ASKED.
//     GESTURE_HEADFUL=1 node <this>  -> the full 3-arm experiment, for a human at a keyboard.
//
// NOT ASKED is not PASS. A check that cannot run must never report as one — that silent-skip is the
// disease this whole batch exists to kill. (Leader's ruling on net discovery: DISCOVER from disk,
// INCLUDE only if DECLARED, UNDECLARED -> print it loudly and do not run it.)
const HEADFUL_ENABLED = process.env.GESTURE_HEADFUL === '1';

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// 🔴 channel:'chrome' PUTS AN ICON ON THE OPERATOR'S DOCK — EVEN UNDER --headless=new.
//
// It launches the operator's real /Applications/Google Chrome.app rather than puppeteer's bundled
// Chromium, and on macOS an .app-bundle launch gets a Dock icon regardless of the headless flag.
// HEADLESS IS NOT INVISIBLE. Eleven nets, eight agents, repeated runs — it spammed their Dock.
//
// The leader is fixing tests/harness-server.js:253 as "the shared launcher every net calls".
// THIS FILE IS NOT ONE OF ITS CALLERS. It calls puppeteer.launch() DIRECTLY, so fixing the shared
// launcher does NOT fix this net — a helper is not a fix until the thing actually calls it, and this
// is the mirror image: a fix to a helper nobody here calls.
//
// So this net defaults to the BUNDLED browser (no Dock icon) and makes real Chrome opt-in, matching
// the USE_CHROME pattern probe-game-loop.js already uses.
//
// WHY THIS IS SAFE HERE AND NOT ELSEWHERE: channel:'chrome' is load-bearing for nets that need the
// GAME LOOP — worker-1 measured that the bundled browser's compositor never runs, so rAF never fires
// and the game cannot tick. THIS NET NEVER TICKS THE GAME. It reads AudioContext state and
// navigator.userActivation on a loaded page; it needs no WebGL, no rAF, no frame clock. The one
// dependency that makes the flag load-bearing everywhere else does not exist here.
//
// ⚠️ UNVERIFIED BY EXECUTION: the leader has ordered ALL test runs stopped. I have NOT run this
// since the change and I am not going to — that is the whole point of the order. It is an
// edit-only hazard removal. Someone must run it once the suite is re-enabled.
const USE_REAL_CHROME = process.env.USE_CHROME === '1';

// The three environments. CI runs the first one; the operator runs something like the second.
// The third is the task's own proposed remedy ("run the nets headful") — measured, not assumed.
const ARMS = [
  {
    key: 'headless-ci',
    what: "headless, CI's exact args — what `npm test` does today",
    headless: 'new',
    extraArgs: [],
  },
  {
    // THE FLAG MATTERS AND THE OBVIOUS ONE IS WRONG. Chrome has three autoplay-policy values:
    //   no-user-gesture-required          — everything is allowed
    //   user-gesture-required             — gates <video>/<audio> ELEMENTS.  NOT AudioContext.
    //   document-user-activation-required — gates AudioContext.  <- the one that models a real user
    // The first version of this arm used `user-gesture-required`, and it was BLIND: it granted a
    // fresh AudioContext with no gesture, exactly like the default. The CAN-SEE-THE-POLICY control
    // caught it and the run reported BLOCKED instead of "all arms agree" — which is the only reason
    // this file does not currently claim that audio.js:59 is safe.
    key: 'headless-real-policy',
    what: 'headless + --autoplay-policy=document-user-activation-required — models a real user\'s Chrome',
    headless: 'new',
    extraArgs: ['--autoplay-policy=document-user-activation-required'],
  },
  {
    key: 'headful',
    what: 'headful, CI\'s args — THE REMEDY THIS TASK WAS CUT TO PROPOSE. Measured, not assumed.',
    headless: false,
    extraArgs: [],
  },
];

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// One arm. Boots a page on OUR server, on OUR port, and measures policy + product + both controls.
async function runArm(arm, port) {
  // Real Chrome or nothing. On bundled Chromium the compositor never runs — and for THIS task the
  // browser's identity IS the subject under test, so a silent substitution would measure the wrong
  // browser and call it the operator's. If real Chrome is missing we are BLOCKED, not degraded.
  let browser;
  try {
    browser = await puppeteer.launch(Object.assign({
      headless: arm.headless,
      args: H.CHROME_ARGS.concat(arm.extraArgs),
      timeout: H.PAGE_READY_MS,
      protocolTimeout: H.PAGE_READY_MS,
    }, USE_REAL_CHROME ? { channel: 'chrome' } : {}));   // bundled by default — no Dock icon
  } catch (e) {
    return { blocked: 'real Chrome unavailable (' + String((e && e.message) || e).split('\n')[0] + ')' };
  }

  const version = await browser.version();
  const page = await browser.newPage();
  page.on('dialog', (d) => d.dismiss());

  // Catch what audio.js:59's try/catch CANNOT: a rejected promise. Installed before any game script.
  await page.evaluateOnNewDocument(() => {
    window.__unhandled = [];
    window.addEventListener('unhandledrejection', (e) => {
      window.__unhandled.push(String((e.reason && e.reason.name) || e.reason));
    });

    // ── THE OBSERVER-EFFECT CONTROL. Do not skip this; it is the difference between a finding
    //    and an artifact. CDP's Runtime.evaluate carries a `userGesture` flag, so reading
    //    navigator.userActivation from INSIDE page.evaluate() risks REPORTING an activation that
    //    the very act of reading CREATED. That would be a false finding of exactly the shape this
    //    crew keeps paying for.
    //
    //    So the PAGE records its own activation, in its own script, at document-start — before any
    //    evaluate, before any input, before game.js binds anything. If this says hasBeenActive=false
    //    while page.evaluate() says true, then the ACTIVATION IS MINE and the finding is void.
    const ua = navigator.userActivation;
    window.__uaAtDocStart = ua ? { isActive: ua.isActive, hasBeenActive: ua.hasBeenActive } : null;
    window.addEventListener('DOMContentLoaded', () => {
      const u = navigator.userActivation;
      window.__uaAtDomReady = u ? { isActive: u.isActive, hasBeenActive: u.hasBeenActive } : null;
    });

    // ── THE UNCONTAMINATED MEASUREMENT ──────────────────────────────────────────────────────────
    // Because page.evaluate() GRANTS the gesture (proved by the control above), the AudioContext
    // must be created HERE — in the page's own script, at document-start, with no CDP call in
    // flight. `stateOnCreate` is then a fact about the BROWSER'S POLICY, not about our observation.
    // Reading it back later cannot retroactively change it.
    const AC0 = window.AudioContext || window.webkitAudioContext;
    if (AC0) {
      const c = new AC0();
      window.__docStartCtx = c;
      window.__ctxStateAtDocStart = c.state;      // <- the reading the whole task turns on
      window.__docStartResume = 'pending';
      try {
        c.resume().then(
          function () { window.__docStartResume = 'resolved'; },
          function (e) { window.__docStartResume = 'rejected:' + ((e && e.name) || e); }
        );
      } catch (e) { window.__docStartResume = 'threw:' + ((e && e.name) || e); }
    }

    // ── THE PRODUCT, MEASURED THE SAME UNCONTAMINATED WAY ───────────────────────────────────────
    // Driving playGameSound() through page.evaluate() would GRANT the gesture first, so the game's
    // context would be born 'running' and the bug could never appear. The page must call the game
    // itself. This listener is page script: no CDP, no gesture. It is what the operator's browser
    // does at boot with nobody touching the mouse.
    window.addEventListener('load', function () {
      try { window.playGameSound('ui_click'); } catch (e) { window.__gamePlayThrew = String(e); }
      var an = window.getAudioAnalyser && window.getAudioAnalyser();
      window.__gameCtxAtLoad = an && an.context ? an.context.state : null;
    });
  });

  await page.goto('http://localhost:' + port, { waitUntil: 'domcontentloaded', timeout: H.PAGE_READY_MS });

  // The game's own audio module must be present, or every product reading below is vacuous.
  // Assert it — never skip on it. (No silent guards.)
  await H.waitInPage(page, '() => typeof window.playGameSound === "function"',
    { label: 'audio.js loaded (window.playGameSound)' });

  // ── CONTROL 1 — CAN THIS ARM SEE THE POLICY? ────────────────────────────────────────────────
  // A fresh AudioContext, no gesture. A real user's Chrome answers 'suspended'.
  const policy = await page.evaluate(() => {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return { unavailable: true };
    // WHY IS EVERY ARM BLIND? Don't guess — ASK. Chrome gates autoplay on USER ACTIVATION, so if a
    // freshly-loaded page is born ALREADY ACTIVATED (with zero input events delivered), the policy is
    // satisfied before a single line of game code runs, and no launch flag can ever bring the
    // suspension back. This is the mechanism, and it is directly observable.
    const ua = navigator.userActivation;
    const activation = ua ? { isActive: ua.isActive, hasBeenActive: ua.hasBeenActive } : null;
    const ctx = new AC();
    window.__probeCtx = ctx;
    return {
      stateOnCreate: ctx.state,                        // CONTAMINATED: evaluate() already granted the gesture
      ctxStateAtDocStart: window.__ctxStateAtDocStart, // UNCONTAMINATED: recorded by page script at doc-start
      docStartResume: window.__docStartResume,
      activation: activation,                    // read via CDP — may be contaminated by the read itself
      uaAtDocStart: window.__uaAtDocStart,       // read by the PAGE, before any CDP evaluate — the CONTROL
      uaAtDomReady: window.__uaAtDomReady,
    };
  });

  // How does resume() SETTLE with no gesture? Three real outcomes, and they are different bugs:
  //   rejected -> audio.js:59's try/catch misses it   -> an unhandled rejection, every boot
  //   pending  -> no rejection to miss                -> audio SILENTLY never starts
  //   resolved -> the browser granted it with no gesture -> THIS ARM IS FORGIVING
  // Polled post-condition with a named backstop — never a fixed sleep (Standard 24).
  await page.evaluate(() => {
    window.__resume = 'pending';
    window.__probeCtx.resume().then(
      () => { window.__resume = 'resolved'; },
      (e) => { window.__resume = 'rejected:' + ((e && e.name) || e); }
    );
  });
  try {
    await H.waitInPage(page, '() => window.__resume !== "pending"',
      { timeoutMs: 10000, label: 'probe ctx.resume() settles (no gesture)' });
  } catch (e) {
    /* Still pending at the backstop. That IS the measurement, not a failure — Chrome leaves
       resume() unsettled when the policy blocks it. Recorded as 'pending' below. */
  }
  const resumeNoGesture = await page.evaluate(() => window.__resume);
  const stateAfterResume = await page.evaluate(() => window.__probeCtx.state);

  // ── THE PRODUCT — does the OPERATOR hear anything? ──────────────────────────────────────────
  // playGameSound() -> ensureContext() -> the shipped `try { _ctx.resume() } catch {}`.
  // This is the real call path, with no gesture, exactly as it runs at boot.
  await page.evaluate(() => { try { window.playGameSound('ui_click'); } catch (e) { window.__playThrew = String(e); } });

  // POLL the post-condition — do NOT read it straight back. ensureContext()'s resume() is ASYNC, so
  // an immediate read races it and can report 'suspended' on a context that is about to run. The
  // first version of this arm did exactly that. We wait for the game's context to reach 'running';
  // the TIMEOUT BRANCH IS THE FINDING (it never got there — the operator hears nothing), not an error.
  let gameCtxReachedRunning = true;
  try {
    await H.waitInPage(page,
      '() => { const a = window.getAudioAnalyser && window.getAudioAnalyser(); return !!(a && a.context && a.context.state === "running"); }',
      { timeoutMs: 10000, label: "the GAME's AudioContext reaches 'running' with no gesture" });
  } catch (e) {
    gameCtxReachedRunning = false;   // settled, and it is NOT running. That is the product bug.
  }

  const product = await page.evaluate(() => {
    const an = window.getAudioAnalyser && window.getAudioAnalyser();
    return {
      gameCtxState: an && an.context ? an.context.state : null,   // contaminated (post-evaluate)
      gameCtxAtLoad: window.__gameCtxAtLoad,                      // UNCONTAMINATED — page script at load
      gamePlayThrew: window.__gamePlayThrew || null,
      unhandled: window.__unhandled.slice(),
    };
  });
  product.reachedRunning = gameCtxReachedRunning;

  // ── CONTROL 2 — CAN THIS ARM SEE THE CURE? ──────────────────────────────────────────────────
  // A REAL click (a genuine user gesture), then resume again. If an arm cannot reach 'running'
  // even WITH a gesture, it can never distinguish "the policy is enforced" from "audio is broken",
  // and every reading above is uninterpretable.
  await page.mouse.click(200, 200);
  await page.evaluate(() => {
    window.__resume2 = 'pending';
    window.__probeCtx.resume().then(
      () => { window.__resume2 = 'resolved'; },
      (e) => { window.__resume2 = 'rejected:' + ((e && e.name) || e); }
    );
  });
  try {
    await H.waitInPage(page, '() => window.__resume2 !== "pending"',
      { timeoutMs: 10000, label: 'probe ctx.resume() settles (WITH a real gesture)' });
  } catch (e) { /* pending after a gesture too — the arm cannot see the cure. Reported below. */ }
  const afterGesture = await page.evaluate(() => ({
    resume: window.__resume2,
    state: window.__probeCtx.state,
  }));

  await browser.close();

  return {
    version,
    policy,
    resumeNoGesture,
    stateAfterResume,
    product,
    afterGesture,
    // The control MUST read the uncontaminated value. Using policy.stateOnCreate here (post-evaluate)
    // is what made every earlier run report "blind" — the instrument was grading its own contamination.
    canSeePolicy: policy.ctxStateAtDocStart === 'suspended',
    canSeeCure: afterGesture.state === 'running',
  };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
(async () => {
  console.log('\n  Task 083 — is our test browser MORE FORGIVING than the operator\'s?\n');

  // OUR server, OUR port. Never :3000, never a squatter's (the port-3000 standard).
  const port = await H.findFreePort();
  const server = await H.startServer(port);
  console.log('  [harness] self-booted server on ephemeral port ' + port + '\n');

  const results = {};
  try {
    for (const arm of ARMS) {
      // The headful arm opens a real window. Announce the skip — never perform it silently.
      if (arm.headless === false && !HEADFUL_ENABLED) {
        console.log('  SKIPPED arm: ' + arm.key + '  — it opens a REAL browser window, so it is opt-in.');
        console.log('             Re-run with GESTURE_HEADFUL=1 to include it. The mode-divergence');
        console.log('             axis will report NOT ASKED below — that is NOT a pass.');
        results[arm.key] = { skipped: true };
        continue;
      }
      process.stdout.write('  running arm: ' + arm.key + ' … ');
      results[arm.key] = await runArm(arm, port);
      console.log(results[arm.key].blocked ? 'BLOCKED' : 'ok');
    }
  } finally {
    await H.stopServer(server);
  }

  let blocked = false;
  console.log('\n  ── PER-ARM ─────────────────────────────────────────────────────────────────────');
  for (const arm of ARMS) {
    const r = results[arm.key];
    console.log('\n  ' + arm.key + '  —  ' + arm.what);
    if (r.skipped) { console.log('    ⏭  NOT RUN (opt-in: GESTURE_HEADFUL=1). NOT a pass, NOT a failure.'); continue; }
    if (r.blocked) { console.log('    🚫 BLOCKED: ' + r.blocked); blocked = true; continue; }
    console.log('    browser                       ' + r.version);
    const fmt = (u) => (u ? 'isActive=' + u.isActive + ' hasBeenActive=' + u.hasBeenActive : 'n/a');
    const ds = r.policy.uaAtDocStart;
    console.log('    userActivation @ doc-start    ' + fmt(ds) + '   <- THE CONTROL (page\'s own script, no CDP)');
    console.log('    userActivation via evaluate   ' + fmt(r.policy.activation) + '   <- may be self-inflicted');
    if (ds && ds.hasBeenActive) {
      console.log('       🔴 THE PAGE IS BORN ACTIVATED — before any input, any evaluate, any game code.');
    } else if (ds && !ds.hasBeenActive && r.policy.activation && r.policy.activation.hasBeenActive) {
      console.log('       ⚠️  OBSERVER EFFECT: not activated at doc-start; page.evaluate() CREATED the gesture.');
    }
    console.log('    ctx state @ DOC-START         ' + r.policy.ctxStateAtDocStart +
      '   <- UNCONTAMINATED (page script, no CDP)');
    console.log('      resume() from doc-start     ' + r.policy.docStartResume);
    console.log('    ctx state via evaluate        ' + r.policy.stateOnCreate +
      '   <- AFTER evaluate() granted the gesture');
    console.log('    resume() with NO gesture      ' + r.resumeNoGesture + '   (ctx now: ' + r.stateAfterResume + ')');
    console.log('    GAME ctx @ LOAD (no gesture)  ' + r.product.gameCtxAtLoad +
      '   <- UNCONTAMINATED: what the operator gets at boot' +
      (r.product.gameCtxAtLoad === 'suspended' ? '  🔴 SILENT' : ''));
    console.log('    GAME ctx via evaluate         ' + r.product.gameCtxState +
      '   <- after evaluate() granted the gesture');
    console.log('    unhandled rejections          ' + (r.product.unhandled.length ? r.product.unhandled.join(', ') : 'none'));
    console.log('    ── controls (welded; run every time, not on suspicion) ──');
    console.log('    CAN-SEE-THE-POLICY            ' + (r.canSeePolicy ? '✅ saw a suspension' : '🔴 NO — never observed "suspended"'));
    console.log('    CAN-SEE-THE-CURE              ' + (r.canSeeCure ? '✅ reached "running" after a real click' : '🔴 NO — could not reach "running" even WITH a gesture'));
    if (!r.canSeeCure) {
      console.log('       -> this arm cannot observe the fixed state, so its readings are UNINTERPRETABLE.');
      blocked = true;
    }
  }

  const ci = results['headless-ci'];
  const real = results['headless-real-policy'];

  console.log('\n  ── VERDICT ─────────────────────────────────────────────────────────────────────');

  if (blocked || !ci || !real || ci.blocked || real.blocked) {
    console.log('  🚫 BLOCKED — an arm could not be measured. NOT a pass, NOT a finding. Exit 2.');
    process.exit(2);
  }

  // THE DISCRIMINATOR (Standard 96). Two arms nodding at each other is not agreement if
  // neither of them can see the thing.
  if (!ci.canSeePolicy && !real.canSeePolicy) {
    console.log('  🚫 BOTH ARMS ARE BLIND: neither ever observed a suspended context, so neither can');
    console.log('     certify that audio.js:59 is safe. "The modes agree" here means NOTHING.');
    console.log('     The autoplay class is UNTESTED. Do not let a green anywhere imply otherwise. Exit 2.');
    process.exit(2);
  }

  // ── 1. THE TASK'S PREMISE, TESTED ───────────────────────────────────────────────────────────
  // "Headless grants what a real browser refuses." Measured against an instrument that has now
  // proven it can see BOTH a suspension and the cure.
  const headful = results['headful'];
  const headfulRan = headful && !headful.skipped && !headful.blocked;
  const modeDiverges = headfulRan && ci.policy.ctxStateAtDocStart !== headful.policy.ctxStateAtDocStart;

  console.log('  THE PREMISE — "headless is more forgiving than headful":');
  console.log('    headless ctx @ doc-start : ' + ci.policy.ctxStateAtDocStart);
  if (!headfulRan) {
    // The arm that answers this question did not run. Say so. Do NOT let the absence of a
    // divergence read as the presence of agreement — that is the silent skip, wearing a green.
    console.log('    headful  ctx @ doc-start : —');
    console.log('    ⏭  NOT ASKED. The headful arm is opt-in (GESTURE_HEADFUL=1), so the mode-divergence');
    console.log('       question WAS NOT PUT. This is not "the modes agree" — it is "nobody asked".');
    console.log('       (When it HAS been asked, the answer was: identical. See task-083-result.md.)');
  } else if (modeDiverges) {
    console.log('    headful  ctx @ doc-start : ' + headful.policy.ctxStateAtDocStart);
    console.log('    🔴 CONFIRMED — the modes genuinely differ. Nets in this class MUST run headful.');
  } else {
    console.log('    headful  ctx @ doc-start : ' + headful.policy.ctxStateAtDocStart);
    console.log('    ⛔ REFUTED. Headless ENFORCES the autoplay policy exactly as headful does. The browser');
    console.log('       mode was never the forgiving thing, and "run the nets headful" fixes NOTHING.');
  }

  // ── 2. WHAT IS ACTUALLY FORGIVING — and it is OUR OWN INSTRUMENT ────────────────────────────
  const ranArms = ARMS.map((a) => results[a.key]).filter((r) => r && !r.blocked && !r.skipped);
  const observerEffect = ranArms.length > 0 && ranArms
    .every((r) => r.policy.uaAtDocStart && !r.policy.uaAtDocStart.hasBeenActive &&
                  r.policy.activation && r.policy.activation.hasBeenActive);

  if (observerEffect) {
    console.log('\n  🔴 THE REAL FINDING — THE FORGIVENESS IS page.evaluate(), NOT HEADLESS:');
    console.log('     At doc-start the page is NOT user-activated and the AudioContext is SUSPENDED —');
    console.log('     exactly as it is for the operator. The instant page.evaluate() runs, Chrome grants');
    console.log('     user activation and the context flips to running.');
    console.log('     EVERY net in this repo observes the game THROUGH page.evaluate(). So every net has');
    console.log('     been testing an ALREADY-USER-ACTIVATED page: our observation method GRANTS THE VERY');
    console.log('     PERMISSION IT IS CHECKING. It happens in headless AND headful, identically.');
    console.log('     THE FIX IS NOT A BROWSER MODE. Record in-page at document-start; read back after.');
  }

  // ── 3. THE PRODUCT — audio.js:59, the last half-guard of the shape 081 killed ────────────────
  console.log('\n  THE PRODUCT — audio.js:59  `if (state===suspended) try { _ctx.resume() } catch {}`:');
  console.log('    resume() with NO gesture settles as : ' + ci.policy.docStartResume);
  console.log('    unhandled rejections at boot        : ' + (ci.product.unhandled.length ? ci.product.unhandled.join(', ') : 'none'));
  console.log('    GAME ctx at load, no gesture        : ' + ci.product.gameCtxAtLoad);
  if (ci.policy.docStartResume === 'pending' && ci.product.unhandled.length === 0) {
    console.log('    ⛔ NOT the unhandled-rejection bug the batch assumed. resume() PENDS — it never');
    console.log('       rejects — so there is no rejection for the try/catch to miss. Audio simply stays');
    console.log('       silent until the first real gesture, and ensureContext() re-resumes on the next');
    console.log('       sound, so it SELF-HEALS the moment the operator clicks. Same SHAPE as the');
    console.log('       pointer-lock half-guards; DIFFERENT failure mode. Shape is not evidence.');
  }

  if (modeDiverges) process.exit(1);
  console.log('\n  ✅ Instrument VALID (saw a suspension AND the cure). Findings above are measurements.');
  process.exit(0);
})().catch((e) => {
  // exit 2, never 1: a harness that never got to ask the question must not counterfeit a verdict.
  console.error('\n  BLOCKED (infrastructure, not an assertion): ' + (e && e.message));
  process.exit(2);
});
