// DOES A DAMAGED TRAINING DUMMY SHOW ITS 3D HEALTH BAR, AT THE RIGHT HEIGHT? — the Slicer (096+105).
//
// TASK 096 — the operator reported: every Training-Range dummy shows a health bar when shot EXCEPT
// the Slicer. Root cause (measured): the 3D bar was pinned at a FIXED local offset above the mesh
// group ORIGIN, whose world height varies per hero (Player._meshFeetOffset). The Slicer's compact
// model floated its bar high enough that the camera→bar LOS ray (update3DHealthBar's checkLOS test,
// which the tick calls) clipped geometry and hid the bar while the Slicer was in full view.
//
// TASK 105 — the 096 fix anchored the bar above the whole-model BBOX top. But the bbox includes the
// WEAPON: the Slicer's sword sits above its head, so the bar floated over the blade — "slightly too
// high". The bar is now anchored a constant margin above the HEAD-hitbox segment (the isHead segment
// every hero has), which no weapon or raised arm can push up. That is the "standard height above each
// character model" the operator asked for.
//
// WHY THESE CHECKS (each is a lesson this crew paid for):
//   MAIN      the 096 outcome: after damage, the Slicer's bar is visible under the tick's REAL
//             checkLOS:true call. Guards against the occlusion bug ever returning.
//   CONTROL   a NON-Slicer dummy's bar is visible under the same call. GREEN on both builds — the
//             discriminator that proves the net is not simply always-red (Std 12/20).
//   ISOLATION the Slicer's bar IS visible under checkLOS:FALSE. Pins any hide to OCCLUSION, not
//             unregistered damage or broken show-logic.
//   INVARIANT (task 105, the RED-first for this branch) every dummy's bar sits the SAME distance
//             above its HEAD (not its bbox/weapon). RED on the 096 behaviour — the Slicer sat ~0.8
//             above its head (0.5 above its sword) while others sat ~0.5. Asserts the CONTRACT
//             (clearances AGREE), implementation-agnostic — does not hardcode the margin value.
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

      // The reference the bar's clearance is measured against is the HEAD-hitbox segment top (task
      // 105), NOT the whole-model bbox top (task 096). The whole-model bbox includes the WEAPON —
      // the Slicer's sword sits above its head — so a bar anchored to the bbox floats over the blade
      // "slightly too high". The head segment is what a player calls "the head", and no weapon or
      // raised arm can push it up. wholeModelTopWorldY is measured too, only to log the gap.
      function headTopWorldY(p) {
        const hs = p._headSegment;
        if (!hs || !hs.center) return null;
        const half = (hs.shape === 'sphere') ? (hs.radius || 0)
          : (hs.shape === 'cylinder' || hs.shape === 'capsule') ? (hs.halfHeight || 0)
          : (hs.halfH || 0); // box
        return hs.center.y + half;
      }
      function wholeModelTopWorldY(p) {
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

        // checkLOS:TRUE — exactly what the tick calls; this is where the Slicer bar was hidden (096)
        p.update3DHealthBar(cam.position, solids, { checkLOS: true });
        const visibleLOS = !!(p._healthBarGroup && p._healthBarGroup.visible);

        const barW = new THREE.Vector3(); p._healthBarGroup.getWorldPosition(barW);
        const headTop = headTopWorldY(p);
        const wholeTop = wholeModelTopWorldY(p);
        const aboveHead = (headTop == null) ? null : barW.y - headTop;

        return {
          id, heroId: p._heroId, maxHealth: p.maxHealth,
          damaged, visibleNoLOS, visibleLOS,
          barWorldY: +barW.y.toFixed(3),
          headTopY: headTop == null ? null : +headTop.toFixed(3),
          wholeModelTopY: +wholeTop.toFixed(3),
          aboveHead: aboveHead == null ? null : +aboveHead.toFixed(3)
        };
      });
      return { camY: +cam.position.y.toFixed(2), solids: solids.length, bots };
    });

    console.log('\n  camera y=' + R.camY + '   arena solids=' + R.solids);
    for (const b of R.bots) {
      console.log('    ' + b.id + '  hero=' + b.heroId + '  bar@y=' + b.barWorldY +
        '  headTop=' + b.headTopY + '  modelTop=' + b.wholeModelTopY +
        '  aboveHEAD=' + b.aboveHead +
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

    // Every dummy resolves a HEAD reference — otherwise the clearance below is silently measuring the
    // whole-model bbox fallback, and the invariant would not be testing the head anchor at all.
    check('every dummy has a head reference to anchor against', R.bots.every(b => b.headTopY != null),
      R.bots.filter(b => b.headTopY == null).map(b => b.heroId).join(',') || 'all heroes have a head segment');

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

    // INVARIANT (task 105) — every hero's bar sits the SAME distance above its HEAD (not its model
    // bbox top). This is the "standard height above each character model" the operator asked for.
    // RED on the 096 behaviour: the Slicer's bar was anchored to its bbox top (above its sword), so
    // it sat ~0.8 above its head while every other hero sat ~0.5. Implementation-agnostic: asserts
    // the clearances AGREE, not that any equals a hardcoded margin.
    const clearances = R.bots.map(b => b.aboveHead);
    const spread = Math.max(...clearances) - Math.min(...clearances);
    check('INVARIANT: every dummy\'s bar sits the same distance above its HEAD (not its weapon/bbox)',
      spread < CLEARANCE_EPS,
      'above-HEAD clearance spread ' + spread.toFixed(3) + ' (< ' + CLEARANCE_EPS + ' required); ' +
      'per-hero ' + R.bots.map(b => b.heroId + '=' + b.aboveHead).join(' '));

    // And the operator's exact complaint, stated directly: the Slicer must not sit HIGHER above its
    // head than the other dummies. RED on 096 (Slicer ~0.8 vs others ~0.5).
    const maxOther = Math.max(...others.map(b => b.aboveHead));
    check('the Slicer\'s bar is not higher above its head than the other dummies',
      slicer.aboveHead <= maxOther + CLEARANCE_EPS,
      'Slicer above-head ' + slicer.aboveHead + ' vs max other ' + maxOther.toFixed(3));

  } finally {
    await browser.close();
    await stopServer(server);
  }

  console.log('\n' + (failures === 0
    ? '\x1b[32mALL CHECKS PASSED\x1b[0m — every training dummy, Slicer included, shows a health bar when ' +
      'shot, the same distance above its HEAD'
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
