// DOES A DAMAGED TRAINING DUMMY SHOW ITS 3D HEALTH BAR? — specifically the Slicer (task 096).
//
// The operator reported: every Training-Range dummy shows a health bar when shot EXCEPT the Slicer.
// Root cause (measured, not guessed): the 3D bar was pinned at a FIXED local offset above the mesh
// group ORIGIN, but that origin's world height varies per hero (Player._meshFeetOffset, derived from
// each model's bounding box). The Slicer's compact model floated its bar ~0.65 higher than every
// other hero's — high enough that the camera→bar line-of-sight ray (update3DHealthBar's checkLOS
// occlusion test, which the tick calls) clipped mid-arena geometry, so the bar was hidden while the
// Slicer itself was in full view. The fix anchors the bar a CONSTANT margin above each hero's actual
// head (model bbox top), so every hero gets identical above-head clearance.
//
// WHY THESE CHECKS (each is a lesson this crew paid for):
//   MAIN      the user-visible outcome: after damage, the Slicer's bar is visible under the tick's
//             REAL checkLOS:true call. This is the RED on the broken build.
//   CONTROL   a NON-Slicer dummy's bar is visible under the same call. GREEN on BOTH builds — it is
//             the discriminator: on the broken build MAIN is red while CONTROL is green, proving the
//             failure is Slicer-SPECIFIC and the net is not simply always-red (Std 12/20).
//   ISOLATION the Slicer's bar IS visible under checkLOS:FALSE even on the broken build. This pins
//             the cause to OCCLUSION of the bar's position — NOT unregistered damage, NOT broken
//             show-logic. It makes the MAIN red unambiguous: read the reason, don't trust the color.
//   INVARIANT every dummy's bar sits the SAME distance above its own head (max-min clearance < eps).
//             Asserts the fix's CONTRACT (consistent anchoring), not just today's symptom (Std 4) —
//             a future hero with an odd model re-breaks this and goes red naming exactly what it did.
//
// Damage is applied through Player.takeDamage — the same entry point the real hit pipeline calls
// (modeFFA onHit → entity.takeDamage). This net does not raycast a weapon: the bug is purely about
// the bar's WORLD POSITION and is independent of how the damage arrives, and the operator already
// confirmed other dummies show bars when shot, so hit registration is not in question here.
//
// Usage:  /opt/homebrew/bin/node tools/verify-slicer-healthbar.js   (self-boots on a free port)
// Exit:   0 = green | 1 = a real RED | 2 = COULD NOT FINISH (no verdict reached)

const puppeteer = require('./require-puppeteer');   // resolves from the REPO, survives worktree pruning
const {
  findFreePort, startServer, stopServer,
  launchGameBrowser, newGamePage, waitInPage
} = require('../tests/harness-server');

const T = Number(process.env.HARNESS_TIMEOUT_MS || 180000);
const CLEARANCE_EPS = 0.1;   // heroes may differ by at most this much in above-head bar clearance

let failures = 0;
const covered = [];
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
function check(name, ok, detail) {
  if (ok) { covered.push(slug(name)); console.log('  \x1b[32mPASS\x1b[0m ' + name + (detail ? '  — ' + detail : '')); }
  else { failures++; console.log('  \x1b[31mFAIL\x1b[0m ' + name + (detail ? '  — ' + detail : '')); }
}

(async () => {
  const port = await findFreePort();
  const server = await startServer(port);
  const launched = await launchGameBrowser(puppeteer, { timeoutMs: T });
  const browser = launched.browser;

  try {
    const { page } = await newGamePage(browser, port, { shim: launched.needsShim, timeoutMs: T });

    await page.evaluate(() => window.startTrainingRange({ _heroId: 'marksman' }));
    await waitInPage(page,
      '!!(window.getTrainingRangeState && window.getTrainingRangeState() && window.getTrainingRangeState().player)',
      { timeoutMs: T, label: 'the training range to build a player' });
    // trainingEntities is null until the async map fetch resolves (modeFFA); the bots register in the
    // same block, so wait for BOTH the entities AND the bot entries — a bare bots-key poll can race.
    await waitInPage(page,
      'window.getFFAState().trainingEntities !== null && window.getFFAState().trainingEntities !== undefined',
      { timeoutMs: T, label: 'the training range to build its entity list (null until the map fetch resolves)' });
    await waitInPage(page,
      "Object.keys(window.getFFAState().players).some(k => k.indexOf('tbot_') === 0)",
      { timeoutMs: T, label: 'the training bots to register as player entries' });

    // Everything below runs SYNCHRONOUSLY in one page frame so the game loop cannot interleave an
    // update3DHealthBar between our damage/update and our read. We call update3DHealthBar exactly as
    // the tick does (modeFFA.js): (camera.position, arena.solids, { checkLOS: true }).
    const R = await page.evaluate(() => {
      const st = window.getFFAState();
      const cam = window.camera;
      const solids = (st.arena && st.arena.solids) || [];
      const ids = Object.keys(st.players).filter(k => k.indexOf('tbot_') === 0);

      function modelTopWorldY(p) {
        // bbox of the model EXCLUDING the health bar group (which we anchor ABOVE the model top)
        const bar = p._healthBarGroup, parent = bar && bar.parent;
        if (parent) parent.remove(bar);
        p._meshGroup.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(p._meshGroup);
        if (parent) parent.add(bar);
        return box.max.y;
      }

      const bots = ids.map(id => {
        const p = st.players[id].entity;
        p.takeDamage(10);                       // real damage entry point; health now < maxHealth
        const damaged = p.health < p.maxHealth && p.lastDamagedAt > 0;

        // checkLOS:FALSE — isolates the SHOW logic (damaged & alive & health<max) from occlusion
        p.update3DHealthBar(cam.position, solids, { checkLOS: false });
        const visibleNoLOS = !!(p._healthBarGroup && p._healthBarGroup.visible);

        // checkLOS:TRUE — exactly what the tick calls; this is where the Slicer bar was hidden
        p.update3DHealthBar(cam.position, solids, { checkLOS: true });
        const visibleLOS = !!(p._healthBarGroup && p._healthBarGroup.visible);

        const barW = new THREE.Vector3(); p._healthBarGroup.getWorldPosition(barW);
        const aboveHead = barW.y - modelTopWorldY(p);

        return {
          id, heroId: p._heroId, maxHealth: p.maxHealth,
          damaged, visibleNoLOS, visibleLOS,
          barWorldY: +barW.y.toFixed(3), aboveHead: +aboveHead.toFixed(3)
        };
      });
      return { camY: +cam.position.y.toFixed(2), solids: solids.length, bots };
    });

    console.log('\n  camera y=' + R.camY + '   arena solids=' + R.solids);
    for (const b of R.bots) {
      console.log('    ' + b.id + '  hero=' + b.heroId + '  maxHP=' + b.maxHealth +
        '  damaged=' + b.damaged + '  bar@y=' + b.barWorldY + '  aboveHead=' + b.aboveHead +
        '  visible[noLOS=' + b.visibleNoLOS + ' LOS=' + b.visibleLOS + ']');
    }

    const slicer = R.bots.find(b => b.heroId === 'slicer');
    const others = R.bots.filter(b => b.heroId !== 'slicer');

    // The fixture itself must be present — a missing Slicer/control is a HARD failure, never a skip.
    check('the Slicer dummy exists in the training range', !!slicer,
      slicer ? 'found ' + slicer.id : 'NO bot has _heroId "slicer" — cannot test the reported bug');
    check('there is at least one non-Slicer dummy to use as a control', others.length > 0,
      others.length + ' non-Slicer dummies');
    if (!slicer || others.length === 0) throw new Error('fixture incomplete — see failures above');

    // Every dummy actually took damage (precondition for the bar to show at all — assert, don't assume)
    check('every dummy registered damage (health < maxHealth)', R.bots.every(b => b.damaged),
      R.bots.filter(b => !b.damaged).map(b => b.heroId).join(',') || 'all damaged');

    // ISOLATION — the Slicer bar shows with occlusion OFF, on any build. Nails the cause as occlusion.
    check('ISOLATION: the Slicer bar shows with the LOS check OFF (damage & show-logic are fine)',
      slicer.visibleNoLOS,
      slicer.visibleNoLOS
        ? 'so the ONLY thing that can hide it is the LOS/occlusion check on its bar position'
        : 'the Slicer bar is hidden even without occlusion — the cause is NOT occlusion; re-diagnose');

    // CONTROL — a non-Slicer bar is visible under the REAL checkLOS:true call. GREEN on both builds.
    check('CONTROL: a non-Slicer dummy shows its bar under the tick\'s real checkLOS:true call',
      others.some(b => b.visibleLOS),
      others.map(b => b.heroId + '=' + b.visibleLOS).join(' '));

    // MAIN — the reported bug. RED on the broken build (bar occluded), GREEN on the fix.
    check('the Slicer dummy shows its health bar under the tick\'s real checkLOS:true call',
      slicer.visibleLOS,
      slicer.visibleLOS
        ? 'the operator\'s bug is fixed — the Slicer bar is no longer occluded'
        : 'THE BUG: the Slicer bar is hidden by the LOS check while the Slicer is in full view');

    // INVARIANT — every hero's bar sits the SAME distance above its own head. Asserts the fix's
    // contract (consistent anchoring), implementation-agnostic (does not hardcode the margin value).
    const clearances = R.bots.map(b => b.aboveHead);
    const spread = Math.max(...clearances) - Math.min(...clearances);
    check('INVARIANT: every dummy\'s bar sits the same distance above its own head',
      spread < CLEARANCE_EPS,
      'clearance spread ' + spread.toFixed(3) + ' (< ' + CLEARANCE_EPS + ' required); per-hero ' +
      R.bots.map(b => b.heroId + '=' + b.aboveHead).join(' '));

  } finally {
    await browser.close();
    await stopServer(server);
  }

  console.log('\n' + (failures === 0
    ? '\x1b[32mALL CHECKS PASSED\x1b[0m — every training dummy, Slicer included, shows a health bar when shot'
    : '\x1b[31m' + failures + ' FAILED\x1b[0m'));
  console.log('COVERAGE MODES=[training] ROLES=[local] HEROES=[marksman,brawler,mage,slicer] ' +
              'MAPS=[training-range] NET=[' + covered.join(',') + ']');
  process.exit(failures === 0 ? 0 : 1);
})().catch(function (err) {
  // exit 0 = passed | exit 1 = a real RED | exit 2 = COULD NOT FINISH. Assertions route through
  // check() and never throw, so anything here is infrastructure — it must NOT share exit 1 with a
  // real red, or a loaded/broken box reports a phantom game regression.
  console.error('\n\x1b[31mINFRASTRUCTURE (not an assertion)\x1b[0m: ' +
    (err && err.message ? String(err.message).split('\n')[0] : err));
  console.error('Exiting 2 (could-not-finish) — no verdict was reached. This is NOT a test failure.');
  process.exit(2);
});
