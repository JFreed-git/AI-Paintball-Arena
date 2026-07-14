// CAN THE PLAYER SEE A TARGET WHEN THE TRAINING RANGE OPENS?
//
// This net exists because the Training Range shipped broken TWICE, and BOTH times every gate we
// owned was green:
//
//   1. maps/training-range.json shipped `trainingTargets: []`. Nothing to shoot at.
//   2. It was "fixed" by adding nine targets — and the spawn point stood the player at
//      (-32, -41.5), FACING A WALL, with six of the nine targets BEHIND THEIR HEAD.
//
// Bug 2 was merged, and the batch was CLOSED, on this check:
//
//      git show HEAD:maps/training-range.json | grep -c '"id"'   ->  9   ✅
//
// Nine targets. True. Green. And a bare wall on screen. The gate counted the thing that was easy
// to count instead of asking the thing the player asks.
//
// TWO HALF-CHECKS THAT EACH LOOK LIKE THE WHOLE ONE — both were proposed, both are insufficient:
//
//   OCCLUSION ONLY ("line of sight"): raycast eye -> target, is anything in the way?
//       It read 9/9 CLEAR on the wall AND 9/9 CLEAR on the fix. CONSTANT ACROSS THE BUG.
//       A ray fired out the back of your skull is also unobstructed.
//
//   FRUSTUM ONLY: is the target in front of me?
//       Cannot see occlusion. This map has a raised platform over the middle lanes; a target
//       parked behind future geometry would pass while being invisible.
//
// So the predicate is BOTH, and neither half is allowed to stand alone:
//
//      SEEN  :=  IN THE FRUSTUM  ∧  NOT OCCLUDED
//
// THE NEGATIVE CONTROL IS NOT OPTIONAL. Arm B teleports the player back to the historical wall
// spawn and demands the gate reports ZERO. A detector that has never been shown to go red is not
// a detector — and this exact net, in its scratch form, produced a beautiful "0 of 9 rejected"
// green while it was in fact pointing at the sky. If Arm B ever passes, the instrument is blind
// and its Arm A green is worthless. That is a HARD FAILURE, louder than the bug it guards.
//
// Usage:  /opt/homebrew/bin/node tools/verify-training-range-seen.js
//         (starts its own server on a free port — nothing to set up)
//
// Exit:   0 = green | 1 = a real RED | 2 = COULD NOT FINISH (no verdict was reached)

const puppeteer = require('./require-puppeteer');   // resolves from the REPO, survives worktree pruning
const {
  findFreePort, startServer, stopServer,
  launchGameBrowser, newGamePage, waitInPage
} = require('../tests/harness-server');

const T = Number(process.env.HARNESS_TIMEOUT_MS || 180000);

// The spawn the map shipped with when the range was a wall. Kept as data, not as history: it is
// the negative control, and the day someone re-breaks the spawn this is what it will look like.
const WALL_SPAWN = { x: -32, z: -41.5 };

// A BUDGET, not a schedule: how long we keep ASKING before giving up. Nothing is measured when
// it expires — a poll that times out yields BLOCKED (exit 2), never a verdict. That is the whole
// difference between this and the sleep it replaced: a sleep produces a NUMBER when it is too
// short; a poll produces an ADMISSION.
const SETTLE_MS = Number(process.env.SETTLE_MS || 15000);

let failures = 0;
const covered = [];
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
function check(name, ok, detail) {
  if (ok) { covered.push(slug(name)); console.log('  \x1b[32mPASS\x1b[0m ' + name + (detail ? '  — ' + detail : '')); }
  else { failures++; console.log('  \x1b[31mFAIL\x1b[0m ' + name + (detail ? '  — ' + detail : '')); }
}

// Runs IN THE PAGE. Optionally teleports the player first, then reports, for every practice
// target, whether it is in the camera frustum and whether the line to it is unobstructed.
async function measure(page, teleport, budgetMs) {
  return await page.evaluate(async (tp, budget) => {
    const st = window.getTrainingRangeState && window.getTrainingRangeState();
    if (!st || !st.player) return { error: 'no player' };

    // POLL A POSTCONDITION, NEVER SLEEP A BUDGET.
    //
    // This used to be `await sleep(250)` — "let the tick carry it into the camera". @worker-4
    // measured the same subsystem taking ~535ms on a COLD CACHE, on this laptop, at 7am. So the
    // sleep was already smaller than an observed delay, and on a slow box this net would have
    // measured the camera BEFORE it moved and printed a confident, wrong number — a false RED with
    // no symptom, in the file written to catch exactly that.
    //
    // A sleep answers "has enough time passed?", which is never the question. The question is
    // "HAS THE CAMERA ACTUALLY MOVED?" — so ask THAT, every 16ms, until it is true or we run out
    // of budget. Timing out here is BLOCKED (exit 2), not RED: the net never got to measure.
    async function until(predicate, label) {
      const deadline = performance.now() + budget;
      while (performance.now() < deadline) {
        if (predicate()) return true;
        await new Promise(r => requestAnimationFrame(() => r()));
      }
      return label;   // truthy string == the thing that never became true
    }

    if (tp) {
      // Move the PLAYER, not the camera: the local player is cameraAttached, so the tick drives
      // the camera from the entity. Teleporting the camera alone would be undone on the next frame
      // and the "control" would silently measure the un-teleported view.
      st.player.position.x = tp.x;
      st.player.position.z = tp.z;
      const near = () => Math.abs(window.camera.position.x - tp.x) < 0.05 &&
                         Math.abs(window.camera.position.z - tp.z) < 0.05;
      const failed = await until(near, 'the camera never followed the teleported player — the tick ' +
                                       'did not carry the entity position into the camera');
      if (failed !== true) return { error: failed };
    } else {
      // ARM A's settle, which was `sleep(1200)` — same disease, same cure. What we are actually
      // waiting for is: the game has TICKED at least once with this player, and the camera has
      // been driven to the player's spawn. Both are observable. Neither is a number of ms.
      const ts0 = window.getFFAState().lastTs;
      const ticked = () => window.getFFAState().lastTs !== ts0;
      const synced = () => Math.abs(window.camera.position.x - st.player.position.x) < 0.05 &&
                           Math.abs(window.camera.position.z - st.player.position.z) < 0.05;
      const failed = await until(() => ticked() && synced(),
        'the game never ticked with the camera synced to the player — a frozen loop, or the ' +
        'camera is not attached. Either way no verdict about what the PLAYER sees is possible');
      if (failed !== true) return { error: failed };
    }

    const cam = window.camera;
    cam.updateMatrixWorld(true);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));

    const ffa = window.getFFAState();
    const solids = (ffa.arena && ffa.arena.solids) || [];
    const targets = ffa.trainingEntities || [];
    const rc = new THREE.Raycaster();

    const rows = targets.map(t => {
      const pos = (t.mesh ? t.mesh.position : t.position).clone();
      const to = pos.clone().sub(cam.position);
      const dist = to.length();
      const inFrustum = t.mesh ? frustum.intersectsObject(t.mesh) : frustum.containsPoint(pos);
      rc.set(cam.position, to.clone().normalize());
      rc.far = dist - 0.4;   // stop short, or we hit the target itself
      const unoccluded = solids.length ? rc.intersectObjects(solids, true).length === 0 : true;
      return { dist: +dist.toFixed(1), inFrustum, unoccluded, seen: inFrustum && unoccluded };
    });

    return {
      camXZ: [+cam.position.x.toFixed(1), +cam.position.z.toFixed(1)],
      solids: solids.length,
      total: rows.length,
      seen: rows.filter(r => r.seen).length,
      unoccluded: rows.filter(r => r.unoccluded).length,
      inFrustum: rows.filter(r => r.inFrustum).length
    };
  }, teleport || null, budgetMs || SETTLE_MS);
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
    // WAIT FOR *BUILT*, NOT FOR *NON-EMPTY* — and the difference is the whole bug this net guards.
    //
    // `state.trainingEntities` starts as NULL (modeFFA:794) and is assigned at modeFFA:3487, which
    // lives inside `fetchMapData(mapName).then(...)` (modeFFA:3391). So it is null until an async
    // map fetch resolves, and a synchronous read is null 100% of the time, by construction.
    // (@worker-4 and @worker-2 measured this independently; it already cost one net its life.)
    //
    // The trap I had written here was:  ((...trainingEntities) || []).length > 0
    // That `|| []` LAUNDERS "the map has not loaded yet" INTO "the map loaded and is empty" — the
    // exact `|| true` failure the crew has been finding all night, in the file I wrote to catch it.
    // Its cost is precise and awful: on the ORIGINAL bug (`trainingTargets: []`), the predicate can
    // never be satisfied, so this net TIMES OUT and reports exit 2 (COULD NOT FINISH) — never
    // reaching the check below that exists to call that bug RED. The net would have gone BLOCKED on
    // the one defect it was written for, and BLOCKED is not RED.
    //
    //   null  -> not built yet          -> keep waiting; on timeout, exit 2 (BLOCKED). Honest.
    //   []    -> built, and it is EMPTY -> proceed, and let the assertion below call it RED.
    await waitInPage(page,
      'window.getFFAState().trainingEntities !== null && window.getFFAState().trainingEntities !== undefined',
      { timeoutMs: T, label: 'the training range to BUILD its target list (null until the map fetch resolves)' });

    // ── ARM A: the shipped spawn. DO NOT TOUCH THE CAMERA. This is what the operator sees.
    const a = await measure(page, null, SETTLE_MS);
    if (a.error) throw new Error('arm A: ' + a.error);
    console.log('\n  ARM A — the shipped spawn (' + a.camXZ.join(', ') + '), camera untouched:');
    console.log('    targets ' + a.total + '   in frustum ' + a.inFrustum +
                '   unoccluded ' + a.unoccluded + '   \x1b[1mSEEN ' + a.seen + '/' + a.total + '\x1b[0m');

    check('the range builds targets at all', a.total > 0,
          a.total + ' practice targets (this is the bug that shipped as `trainingTargets: []`)');
    check('the player can SEE a target the instant the range opens', a.seen > 0,
          a.seen + ' of ' + a.total + ' in view — a shooting range you must go looking for is a room');
    check('the arena has solids to occlude against', a.solids > 0,
          a.solids + ' solids (0 would make the occlusion half of SEEN vacuously true)');

    // ── ARM B: THE NEGATIVE CONTROL. Put the player back on the historical wall spawn.
    // If this does not go to ZERO, the instrument cannot see the bug and Arm A proves nothing.
    const b = await measure(page, WALL_SPAWN, SETTLE_MS);
    if (b.error) throw new Error('arm B: ' + b.error);
    console.log('\n  ARM B — negative control: teleported to the WALL spawn (' + b.camXZ.join(', ') + '):');
    console.log('    targets ' + b.total + '   in frustum ' + b.inFrustum +
                '   unoccluded ' + b.unoccluded + '   \x1b[1mSEEN ' + b.seen + '/' + b.total + '\x1b[0m');

    // THE CONTROL IS ITSELF VACUOUS ON AN EMPTY RANGE. `SEEN == 0 from the wall` is trivially true
    // when there are NO TARGETS AT ALL — it would report a confident PASS while detecting nothing,
    // which is the precise failure this net was written to make impossible. A control that greens
    // when there is nothing to detect is not a control; it is a decoration. So it may only be ASKED
    // when there is something to miss.
    if (a.total === 0) {
      console.log('\n  \x1b[33mNOT ASKED\x1b[0m NEGATIVE CONTROL — there are ZERO targets, so "sees ' +
                  'nothing from the wall" is trivially true and proves nothing about this gate. ' +
                  'The empty range is the finding; arm A already reported it.');
    } else {
      check('NEGATIVE CONTROL: the wall spawn sees nothing', b.seen === 0,
            b.seen === 0
              ? 'the gate goes RED on the bug it exists to catch — Arm A is therefore evidence'
              : 'THE GATE IS BLIND. It reports ' + b.seen + ' targets visible FROM THE WALL. ' +
                'Arm A\'s green is worthless and this net must not be trusted');
    }

    // And the sharpest one: prove the occlusion-only check CANNOT tell these two apart. This is a
    // live, self-demonstrating refutation of the "line of sight: 9/9 CLEAR ✅" that certified the
    // wall. If this ever fails, occlusion started discriminating and this comment needs rewriting.
    //
    // It can only be ASKED when the two arms are actually two different views. If the map's own
    // spawn IS the wall spawn, arm A and arm B are the same measurement and the comparison is
    // vacuous — so SAY THAT, and do not dress a degenerate comparison up as a second finding.
    // (Arm A has already failed loudly in that case; one bug should report as one failure.)
    const twoViews = a.camXZ[0] !== b.camXZ[0] || a.camXZ[1] !== b.camXZ[1];
    if (a.total === 0) {
      console.log('\n  \x1b[33mNOT ASKED\x1b[0m occlusion-vs-frustum discriminating power — ZERO targets. ' +
                  'Both halves read 0 on an empty room, which compares nothing to nothing.');
    } else if (!twoViews) {
      console.log('\n  \x1b[33mNOT ASKED\x1b[0m occlusion-vs-frustum discriminating power — the map\'s ' +
                  'spawn IS the wall spawn, so both arms measured the same point. Nothing to compare. ' +
                  '(That coincidence is itself the bug, and arm A already reported it.)');
    } else {
      check('occlusion ALONE cannot tell the range from the wall',
            a.unoccluded === b.unoccluded && a.seen !== b.seen,
            'unoccluded ' + a.unoccluded + ' vs ' + b.unoccluded + ' (IDENTICAL — zero discriminating ' +
            'power), while SEEN is ' + a.seen + ' vs ' + b.seen + '. THE FRUSTUM IS THE HALF THAT SEES IT.');
    }

  } finally {
    await browser.close();
    await stopServer(server);
  }

  console.log('\n' + (failures === 0
    ? '\x1b[32mALL CHECKS PASSED\x1b[0m — the Training Range opens with targets in view'
    : '\x1b[31m' + failures + ' FAILED\x1b[0m'));
  // NEEDS_GAME_LOOP declaration for the task-078 runner (added by worker-8; the net is worker-1's).
  // MEASURED, not assumed: this net reads state.lastTs and waits for `ticked()` before it measures
  // (lines ~110-111), so its verdict genuinely rides on the host tick. On a dead loop the runner must
  // exit-2 BLOCKED rather than call the range invisible — a corpse cannot be asked what the player sees.
  console.log('NEEDS_GAME_LOOP=true');
  console.log('COVERAGE MODES=[training] ROLES=[local] HEROES=[marksman] MAPS=[training-range] NET=[' +
              covered.join(',') + ']');
  process.exit(failures === 0 ? 0 : 1);
})().catch(function (err) {
  // exit 0 = passed | exit 1 = a real RED | exit 2 = COULD NOT FINISH.
  // Assertions route through check() and never throw, so anything landing here is infrastructure.
  // It must not share an exit code with a real red, or a loaded box reports a game regression.
  console.error('\n\x1b[31mINFRASTRUCTURE (not an assertion)\x1b[0m: ' +
    (err && err.message ? String(err.message).split('\n')[0] : err));
  console.error('Exiting 2 (could-not-finish) — no verdict was reached. This is NOT a test failure.');
  process.exit(2);
});
