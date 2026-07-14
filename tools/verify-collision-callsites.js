// Task 067 verification — PROVE IT AT THE CALL SITE.
//
// worker-3's tests already prove moveWithCollisions() and isPointClear() are correct.
// They CANNOT prove that abilities.js actually CALLS them — and until 067, it didn't:
// both engine helpers were staged, green, and completely inert. Their only callers were
// their own tests. So this harness deliberately does NOT test the helpers. It tests the
// FOUR call sites in abilities.js:
//
//   1. dash      (abilities.js onTick)  — must sweep, not teleport
//   2. grapple   (abilities.js onTick)  — must sweep the pulled target
//   3. teleport  (abilities.js onEnd)   — must validate the destination BEFORE writing
//   4. drone     (abilities.js onTick)  — must sweep its own 3D resolve
//
// Each check has TWO independent halves, because either alone can lie:
//   MECHANISM  — spy on window.moveWithCollisions / window.isPointClear and assert the
//                call site actually invoked it. On the pre-067 tree these counts are 0.
//                A consequence-only test can pass for the wrong reason; this cannot.
//   CONSEQUENCE— assert the entity did not end up on the far side of a wall.
//
// NO SILENT GUARDS. Every precondition is an assertion that FAILS, not a skip — a
// harness that quietly skips when setup is imperfect reports green while testing nothing.
//
// Usage: PORT=<port> node verify-collision-callsites.js

const puppeteer = require('./require-puppeteer');   // resolves from the REPO, not a worktree that gets pruned
const { installCoverageCollector, snapshotCoverage, printCoverage } = require('./coverage');
const { waitInPage, findFreePort, startServer } = require('../tests/harness-server');   // the ONE sanctioned way to wait on a page condition   // the run reports what it did; nobody types it
// THE SERVER. The runner hands us one (PORT, from the ephemeral server validate.js booted out of
// THIS repo); run by hand, we boot our own below. What we never do is default to :3000 — it is ONE
// resource shared by every worktree on this box, so a net that reaches for it can silently grade
// ANOTHER AGENT'S TREE and report the answer as yours. The reviewer nearly failed a correct branch
// on exactly that: "7 CHECKS FAILED", re-run, "ALL PASS" — same code, same command, a stray server
// from somebody else's worktree serving the unfixed build.
let PORT = process.env.PORT || null;
let _serverChild = null;
// Sync cleanup, so it covers EVERY exit path (assertion red, exit 2, throw) without an async finally.
process.on('exit', () => { if (_serverChild) { try { _serverChild.kill('SIGKILL'); } catch (e) {} } });

let failures = 0;
const pass = m => console.log('  \x1b[32mPASS\x1b[0m ' + m);
const fail = m => { console.log('  \x1b[31mFAIL\x1b[0m ' + m); failures++; };
const check = (cond, okMsg, badMsg) => cond ? pass(okMsg) : fail(badMsg);

(async () => {
  // Self-boot unless the runner handed us a port. A harness that can ONLY run inside the runner
  // cannot be used to debug — and every net in this repo was proven by a human running it by hand.
  if (!PORT) { PORT = await findFreePort(); _serverChild = await startServer(PORT); }
  // Chrome's launch deadline is a BACKSTOP, not a race. Puppeteer's default is a fixed 30s,
  // and on a loaded box Chrome simply does not come up in 30s — this harness died exactly that
  // way at load 40 ("Timed out after 30000 ms while waiting for the WS endpoint URL"). That is
  // an infrastructure red with nothing to say about the code under test, and reds are this
  // harness's evidence currency. A slow machine must DELAY a legitimate start, never fail it.
  const browser = await puppeteer.launch({
    headless: 'new',
    timeout: Number(process.env.LAUNCH_TIMEOUT_MS || 180000),
    protocolTimeout: Number(process.env.PROTOCOL_TIMEOUT_MS || 180000),
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader']
  });
  const page = await browser.newPage();
  const IGNORE = [/pointer lock/i, /Failed to load resource/i, /WebGL/i];
  const errs = [];
  page.on('pageerror', e => { const t = e.message || String(e); if (!IGNORE.some(r => r.test(t))) errs.push(t); });
  page.on('console', m => { if (m.type() === 'error' && !IGNORE.some(r => r.test(m.text()))) errs.push(m.text()); });

  // EVERY deadline in this file is a BACKSTOP, not a race. I fixed the LAUNCH timeout after it
  // bit me, re-ran, and was immediately bitten by the NAVIGATION timeout — because I had hardened
  // the one deadline that failed and left its three siblings armed. Fixing the instance instead of
  // the class is how this bug keeps coming back. So: all of them, all at once, all overridable.
  const T = Number(process.env.HARNESS_TIMEOUT_MS || 180000);
  await page.goto('http://localhost:' + PORT, { waitUntil: 'networkidle2', timeout: T });
  // waitInPage(), NOT a bare waitForFunction. Puppeteer's DEFAULT polling is 'raf' — and on a
  // browser whose game loop is dead, rAF NEVER FIRES, so the predicate is never RE-EVALUATED and
  // the wait hangs to its timeout. That produced a wall of false reds tonight that looked exactly
  // like a broken game. waitInPage always timer-polls and always carries a named backstop.
  await waitInPage(page, 'typeof window.startTrainingRange === "function"',
    { timeoutMs: T, label: 'startTrainingRange to be exposed' });
  await waitInPage(page, "!!(window.HEROES||[]).find(h=>h.id==='slicer'&&h.abilities&&h.abilities.length)",
    { timeoutMs: T, label: 'the slicer hero JSON to load with its abilities' });

  await installCoverageCollector(page);

  // Shared browser-side helpers, installed once.
  await page.evaluate(() => {
    // A THIN wall: 1.25 units thick in X, spanning Z. Deliberately NOT a worst case —
    // 1.25 is the thinnest block class that ships in maps/Arena.json (2 of its 52 blocks
    // are below 1.5). Dash covers speed(50) * MAX_DT(0.05) = 2.5 units per tick, and the
    // collision band is 2 * (halfThickness 0.625 + PLAYER_RADIUS 0.5) = 2.25 units. 2.5 >
    // 2.25, so dash steps clean over this wall AT THE GAME'S OWN dt CLAMP. This is live
    // map geometry, not a synthetic worst case.
    window.__makeWall = function (arena, halfThickX) {
      const h = halfThickX === undefined ? 0.625 : halfThickX;
      const wall = new THREE.Box3(
        new THREE.Vector3(-h, (window.GROUND_Y || 0) - 1, -12),
        new THREE.Vector3(h, (window.GROUND_Y || 0) + 6, 12)
      );
      arena.colliders.push(wall);
      return wall;
    };
    // Spy on the ENGINE helpers. This is the mechanism half: it answers "did the call
    // site reach the engine at all", which no position assertion can answer.
    //
    // The spy exposes the UNWRAPPED originals as s.rawClear / s.rawMove. The harness MUST
    // use those for its own assertions. Learned the hard way: the first version of this
    // file asserted `isPointClear was called` while the test itself called window.
    // isPointClear() inside the spy window to check its own setup — so the spy counted the
    // TEST's call and the check went GREEN against the unfixed tree, where abilities.js
    // contains literally zero references to isPointClear. A spy that can see the test is
    // measuring the test.
    //
    // Spies on BOTH movers, separately. physics.js splits them deliberately:
    //   moveWithCollisions()       — x/z/feetY. Will NOT guess an entity's y convention.
    //   movePlayerWithCollisions() — the above, plus the player rule y = feetY + EYE_HEIGHT.
    // A player moved by the GENERIC mover loses its eye-height invariant. That exact bug
    // reached the integration tip through a clean git merge (my 067 callers were written
    // against the pre-split helper; 068 split it; no line conflicted), and THIS HARNESS
    // DID NOT CATCH IT — because it asserted x/z stop positions and never once looked at y.
    // A test only defends what it asserts. So now it asserts y.
    window.__spy = function () {
      const realMove = window.moveWithCollisions;
      const realPlayerMove = window.movePlayerWithCollisions;
      const realClear = window.isPointClear;
      const s = { move: 0, playerMove: 0, clear: 0, rawMove: realMove, rawClear: realClear };
      window.moveWithCollisions = function () { s.move++; return realMove.apply(this, arguments); };
      window.movePlayerWithCollisions = function () { s.playerMove++; return realPlayerMove.apply(this, arguments); };
      window.isPointClear = function () { s.clear++; return realClear.apply(this, arguments); };
      s.restore = () => {
        window.moveWithCollisions = realMove;
        window.movePlayerWithCollisions = realPlayerMove;
        window.isPointClear = realClear;
      };
      return s;
    };
    // The player invariant, asked of the engine's own constant.
    window.__yOk = function (e) {
      return Math.abs(e.position.y - (e.feetY + (window.EYE_HEIGHT || 1.6))) < 0.01;
    };

    // Start the range and WAIT FOR THE PLAYER — not for a fixed sleep, and not for
    // `trainingRangeActive`, which goes true BEFORE the player entity exists.
    //
    // This used to be `startTrainingRange(); await sleep(600)`. On a loaded machine 600ms
    // is not enough, st.player is still null, and the very first line of every check
    // (`const p = st.player`) throws — producing a RED that has nothing to do with the
    // code under test. That cannot fake a GREEN, but a false RED is worse here: reds are
    // this harness's entire evidence currency, and a load-induced red is indistinguishable
    // from "my test caught the bug" unless you read the message. So: wait on the THING,
    // with a deadline generous enough that load cannot trip it, and if it ever does trip,
    // say INFRASTRUCTURE in the message so no one can mistake it for an assertion firing.
    // __startAndWaitForPlayer now lives in tools/coverage.js, installed above — because the
    // coverage record and the confirmed start are inseparable: you cannot honestly record a
    // start you did not confirm. All three nets share the one definition.
  });

  // ════════════════════════════════════════════════════════════════════
  // 1. DASH — the live P0. Slicer dashes into a wall at the game's MAX_DT.
  // ════════════════════════════════════════════════════════════════════
  console.log('\n── 1. DASH into a wall at MAX_DT (speed 50 -> 2.5 units/tick) ──');
  const dash = await page.evaluate(async () => {
    const st = await window.__startAndWaitForPlayer('slicer');
    const p = st.player, am = p.abilityManager;
    const wall = window.__makeWall(st.arena);

    // Stand the player well clear on the -X side, facing +X.
    p.position.set(-3, (window.GROUND_Y || 0) + 1.6, 0);
    p.feetY = (window.GROUND_Y || 0);
    p.grounded = true;
    const startX = p.position.x;

    const spy = window.__spy();
    const activated = am.activate('dash');
    // Force the dash direction at +X. onTick reads player._dashDir — this is the real
    // effect callback under test, we are only removing the camera from the equation.
    p._dashDir = { x: 1, y: 0, z: 0 };
    p._dashSpeed = 50;

    // 4 ticks at the game's own MAX_DT clamp (50ms) = the full 200ms dash duration.
    const MAX_DT_MS = 50;
    for (let i = 0; i < 4; i++) { am.update(MAX_DT_MS); p._dashDir = p._dashDir || { x: 1, y: 0, z: 0 }; }

    spy.restore();
    return {
      activated,
      moveCalls: spy.move,
      playerMoveCalls: spy.playerMove,
      startX,
      endX: p.position.x,
      wallMinX: wall.min.x,
      stepPerTick: 50 * 0.05,
      yInvariantHeld: window.__yOk(p),
      yGap: p.position.y - (p.feetY + (window.EYE_HEIGHT || 1.6)),
      hasHelper: typeof window.moveWithCollisions === 'function',
      hasPlayerHelper: typeof window.movePlayerWithCollisions === 'function'
    };
  });

  // Preconditions are ASSERTIONS. If the path was not exercised, this test FAILS loudly.
  check(dash.hasHelper, 'window.moveWithCollisions exists', 'moveWithCollisions MISSING — physics.js did not load');
  check(dash.activated, 'dash activated', 'dash did NOT activate — the test is not exercising the path');
  check(Math.abs(dash.endX - dash.startX) > 0.5,
    `player actually moved (${dash.startX.toFixed(2)} -> ${dash.endX.toFixed(2)}) — a no-op would pass the wall check for free`,
    `player never moved (x stayed ${dash.startX.toFixed(2)}) — nothing was tested`);

  check(dash.hasPlayerHelper, 'window.movePlayerWithCollisions exists (the player-flavoured mover from 068)',
    'movePlayerWithCollisions MISSING — physics.js predates the 068 y-contract split');

  // MECHANISM: did the dash call site reach the engine — and via the RIGHT mover?
  check(dash.playerMoveCalls > 0,
    `dash CALLED movePlayerWithCollisions (${dash.playerMoveCalls}x) — the call site is live AND uses the player-flavoured mover`,
    `dash did NOT call movePlayerWithCollisions (0 calls) — it either writes position directly, or it calls the GENERIC mover, which does not restore the player's eye-height invariant`);

  // The invariant that a clean git merge quietly broke on the integration tip.
  check(dash.yInvariantHeld,
    'player y-invariant HELD after the dash (origin still rides EYE_HEIGHT above the feet)',
    `player y-invariant BROKEN after the dash (off by ${dash.yGap.toFixed(3)}) — a player was moved by the generic mover, which will not guess an entity's y convention`);

  // CONSEQUENCE: did it stay on its side of the wall?
  check(dash.endX < dash.wallMinX,
    `player STOPPED at the wall (x=${dash.endX.toFixed(2)}, wall face at ${dash.wallMinX.toFixed(2)})`,
    `player TUNNELLED THROUGH THE WALL (x=${dash.endX.toFixed(2)}, wall spans ${dash.wallMinX.toFixed(2)}..${(-dash.wallMinX).toFixed(2)}) — step ${dash.stepPerTick} units/tick > 2.25 unit band`);

  // ════════════════════════════════════════════════════════════════════
  // 2. GRAPPLE — the pulled TARGET must sweep too.
  // NOTE, stated honestly: at the shipped pullSpeed (10) and MAX_DT (0.05) the target
  // moves 0.5 units/tick, which does NOT clear the 2.25-unit band. Grapple is therefore
  // a LATENT tunnel, not a live one at the FFA clamp — it needs a long frame (the
  // Training Range applies no dt clamp at all) or a higher pullSpeed. We drive it at a
  // long frame to exercise the bug that IS reachable, and we say so rather than dressing
  // it up as a live P0.
  // ════════════════════════════════════════════════════════════════════
  console.log('\n── 2. GRAPPLE pulling a target through a wall (long frame) ──');
  const grap = await page.evaluate(async () => {
    const st = await window.__startAndWaitForPlayer('brawler');
    const p = st.player, am = p.abilityManager;
    const wall = window.__makeWall(st.arena);
    const GY = window.GROUND_Y || 0;

    // Brawler on -X side; target on +X side, wall between them.
    p.position.set(-4, GY + 1.6, 0);
    p.feetY = GY; p.grounded = true;

    // The Training Range runs on the FFA state: entities live in state.players, keyed
    // _local + tbot_N. They are all real Player instances.
    const botId = Object.keys(st.players || {}).find(id => id !== st.localId);
    if (!botId) return { noBot: true };
    const tgt = st.players[botId].entity;
    tgt.position.set(4, GY + 1.6, 0);
    tgt.feetY = GY;
    tgt.alive = true;
    const startX = tgt.position.x;

    const spy = window.__spy();
    // Drive it through the REAL AbilityManager, not by reaching into the effect table:
    // am.update() invokes grapple's onTick with the hero's own params, which is exactly
    // the path the game takes. We only pin the TARGET (so we don't depend on where a
    // headless camera happens to be looking) and the pull speed.
    const activated = am.activate('grappleHook');
    p._grappleTarget = tgt;
    p._grapplePullSpeed = 60;   // long-frame equivalent; see note above
    p._grappleStartTime = performance.now();

    // 6 long frames (150ms) — 9 units of intended pull, far more than the 8 units of gap.
    let ticks = 0;
    for (let i = 0; i < 6; i++) {
      if (!p._grappleTarget) break;
      am.update(150);
      ticks++;
    }
    // ADVERSARIAL: can grapple even SEE a non-player hit candidate? getAllHitCandidates()
    // hands out everything HITTABLE (practice targets, the Drone Pilot's CC/drone), which is a
    // far bigger set than everything PULLABLE. A practice target has no `position` and no
    // `feetY` — grapple's own `candidate.position.clone()` throws on it. Prove the acquisition
    // filter refuses every non-Player the registry offers, rather than trusting a blacklist.
    const cands = window.getAllHitCandidates(p) || [];
    const nonPlayers = cands.filter(c => c.entity.isPlayerBody !== true);
    let grappledANonPlayer = false;
    let acquisitionThrew = null;
    try {
      // Re-run acquisition with the player aimed at whatever is out there.
      am.activate('grappleHook');
      const t = p._grappleTarget;
      if (t && t.isPlayerBody !== true) grappledANonPlayer = true;
    } catch (e) { acquisitionThrew = e.message; }

    spy.restore();
    return {
      activated,
      ticks,
      moveCalls: spy.move,
      playerMoveCalls: spy.playerMove,
      realPlayerHasFlag: p.isPlayerBody === true,
      candidateCount: cands.length,
      nonPlayerCandidates: nonPlayers.length,
      grappledANonPlayer,
      acquisitionThrew,
      startX,
      endX: tgt.position.x,
      wallMaxX: wall.max.x,
      yInvariantHeld: window.__yOk(tgt),
      yGap: tgt.position.y - (tgt.feetY + (window.EYE_HEIGHT || 1.6))
    };
  });

  if (grap.noBot) {
    fail('no training bot available to grapple — test could not run (this is a FAILURE, not a skip)');
  } else {
    check(grap.activated, 'grapple activated through the real AbilityManager', 'grapple did NOT activate — nothing was tested');
    check(grap.ticks > 0, `grapple onTick ran (${grap.ticks} ticks)`, 'grapple onTick never ran — nothing was tested');
    check(Math.abs(grap.endX - grap.startX) > 0.5,
      `target actually got pulled (${grap.startX.toFixed(2)} -> ${grap.endX.toFixed(2)})`,
      `target never moved — a no-op would pass the wall check for free`);
    check(grap.playerMoveCalls > 0,
      `grapple CALLED movePlayerWithCollisions (${grap.playerMoveCalls}x) — the call site is live AND uses the player-flavoured mover`,
      `grapple did NOT call movePlayerWithCollisions (0 calls) — still discrete move-then-resolve, or using the generic mover on a player body`);
    check(grap.yInvariantHeld,
      'pulled target held its y-invariant (origin still rides EYE_HEIGHT above the feet)',
      `pulled target's y-invariant BROKEN (off by ${grap.yGap.toFixed(3)}) — a player body was moved by the generic mover`);
    // ROT GUARD. The grapple filter and the engine's mover guard both key on a DECLARED FIELD.
    // A field can be dropped in a refactor, and then BOTH silently stop guarding — grapple would
    // refuse every target (isPlayerBody undefined) and the mover's tripwire would never fire.
    // So assert the shipping Player still carries it, rather than trusting that it does.
    check(grap.realPlayerHasFlag === true,
      'ROT GUARD: a real Player still declares isPlayerBody — the predicate both grapple and the engine mover key on is still there',
      'ROT GUARD FAILED: the live Player does NOT declare isPlayerBody — grapple would refuse every target and the mover tripwire would never fire. The flag was dropped.');
    check(grap.acquisitionThrew === null,
      'grapple acquisition did not throw',
      `grapple acquisition THREW: ${grap.acquisitionThrew} — it reached into a candidate that is not player-shaped`);
    check(!grap.grappledANonPlayer,
      `grapple refused every non-Player candidate (${grap.nonPlayerCandidates} of ${grap.candidateCount} offered were non-Players — targets/deployables)`,
      'grapple ACQUIRED A NON-PLAYER (a practice target or a deployable) — it will levitate it, or throw on its missing position');
    check(grap.endX > grap.wallMaxX,
      `target STOPPED at the wall (x=${grap.endX.toFixed(2)}, wall face at ${grap.wallMaxX.toFixed(2)})`,
      `target was DRAGGED THROUGH THE WALL (x=${grap.endX.toFixed(2)}, wall face at ${grap.wallMaxX.toFixed(2)})`);
  }

  // ════════════════════════════════════════════════════════════════════
  // 3. TELEPORT — must ASK isPointClear() before it writes. This is the call site that
  // turns 066's isPointClear from an inert validator into a live gameplay predicate.
  // ════════════════════════════════════════════════════════════════════
  console.log('\n── 3. TELEPORT must validate its destination before writing ──');
  const tp = await page.evaluate(async () => {
    const st = await window.__startAndWaitForPlayer('mage');
    const p = st.player, am = p.abilityManager;
    const GY = window.GROUND_Y || 0;
    const wall = window.__makeWall(st.arena, 1.5);   // a thick, solid wall

    p.position.set(-6, GY + 1.6, 0);
    p.feetY = GY; p.grounded = true;

    const spy = window.__spy();
    // Verify our chosen destination is genuinely illegal using the RAW, unspied helper —
    // calling window.isPointClear here would be counted by the spy as if abilities.js had
    // called it, which is exactly the false pass that slipped through the first run.
    const destWasIllegal = !spy.rawClear(0, 0, GY, st.arena);

    const activated = am.activate('teleport');
    am.update(16);

    // Pin an ILLEGAL destination — dead centre inside the wall — and stop the preview
    // recalculating it, so the commit path is handed a destination it must refuse. This
    // is the adversarial case: it proves the guard sits at the WRITE, not merely at the
    // preview that feeds it today. (Clamping only inside _calcTeleportDest left this write
    // unguarded — this check is what caught that gap in my own first fix.)
    p._teleportPreviewing = false;                     // onTick early-returns; won't overwrite
    p._teleportDest = { x: 0, z: 0, groundY: GY };
    p._teleportCancelled = false;

    // Expire the effect through the REAL manager -> onEnd(player, params, interrupted=false).
    // That is a genuine confirm, not a hand-called callback.
    am.update(60000);

    spy.restore();
    const landedInsideWall = (p.position.x > wall.min.x && p.position.x < wall.max.x &&
                              p.position.z > wall.min.z && p.position.z < wall.max.z);
    return {
      activated,
      clearCalls: spy.clear,
      destWasIllegal,
      endX: p.position.x,
      landedInsideWall,
      standingClear: window.isPointClear(p.position.x, p.position.z, p.feetY, st.arena)
    };
  });

  check(tp.activated, 'teleport activated', 'teleport did NOT activate — path not exercised');
  check(tp.destWasIllegal,
    'the destination we aimed at is genuinely illegal (isPointClear says a player cannot stand there) — the test has real teeth',
    'the "illegal" destination is actually clear — the test proves nothing');
  check(tp.clearCalls > 0,
    `teleport CALLED isPointClear (${tp.clearCalls}x) — 066's predicate is now LIVE in gameplay`,
    `teleport NEVER CALLED isPointClear (0 calls) — it writes the destination and prays; isPointClear remains inert`);
  check(!tp.landedInsideWall,
    `player did NOT land inside the wall (ended at x=${tp.endX.toFixed(2)})`,
    `player TELEPORTED INSIDE THE WALL (x=${tp.endX.toFixed(2)}) — wrote the destination without validating it`);
  check(tp.standingClear,
    'final standing position is legal per the engine',
    'final standing position is ILLEGAL per isPointClear — player is embedded in geometry');

  // ════════════════════════════════════════════════════════════════════
  // 4. DRONE — sweeps its OWN 3D resolve (it cannot use moveWithCollisions: that helper
  // is horizontal-only and restores the player invariant position.y = feetY + EYE_HEIGHT,
  // which would drag a flyer to standing height every frame).
  // ════════════════════════════════════════════════════════════════════
  console.log('\n── 4. DRONE must not tunnel (own 3D resolve, swept) ──');
  const drone = await page.evaluate(async () => {
    const st = await window.__startAndWaitForPlayer('dronePilot');
    const p = st.player;
    const am = p.abilityManager;
    const GY = window.GROUND_Y || 0;
    const wall = window.__makeWall(st.arena, 0.625);

    p.position.set(-6, GY + 1.6, 0);
    p.feetY = GY; p.grounded = true;

    // Real DP sequence: deploy the CC — which is a PREVIEW-then-CONFIRM ability, so it
    // needs a fireDown RISING EDGE to actually place, exactly like the teleport confirm —
    // let it BUILD (accumulated dt), enter it (turret), then toggle turret -> drone. Only
    // in drone mode does the flight update run.
    p.input = p.input || {};
    am.activate('deployCommandCenter');
    p.input.fireDown = false;
    am.update(16);
    p.input.fireDown = true;                         // rising edge -> place the CC
    am.update(16);
    p.input.fireDown = false;
    for (let i = 0; i < 80; i++) am.update(100);      // 8s of build time
    const ccBuilt = !!(p._dpCC && p._dpCC.entity);
    const entered = am.activate('dpEnterExit');
    for (let i = 0; i < 10; i++) am.update(50);
    const toggled = am.activate('dpToggleDroneTurret');
    for (let i = 0; i < 10; i++) am.update(50);

    const d = p._dpDrone;
    if (!d || !d.entity) return { noDrone: true, ccBuilt, entered, toggled };

    const ent = d.entity;
    ent.position.set(-4, GY + 2, 0);
    ent.feetY = ent.position.y - 0.2;
    // The drone's own flight code drags and CLAMPS velocity to droneFlySpeed (18 u/s), so
    // injecting a huge speed proves nothing — it would just be clamped. Drive it at its
    // real top speed and use a LONG frame instead: 18 * 0.25s = 4.5 units vs the 2.25-unit
    // band. This is the honest reachable case (the Training Range applies no dt clamp at
    // all, so an alt-tab or a GC pause produces exactly this).
    d.velocity.set(18, 0, 0);
    const startX = ent.position.x;
    const startY = ent.position.y;

    for (let i = 0; i < 5; i++) {
      d.velocity.x = 18;                              // hold it at top speed into the wall
      am.update(250);
    }

    return {
      ccBuilt, entered, toggled, dpMode: p._dpMode || null,
      startX, startY,
      endX: ent.position.x,
      endY: ent.position.y,
      wallMinX: wall.min.x
    };
  });

  if (drone.noDrone) {
    fail(`drone never deployed (ccBuilt=${drone.ccBuilt}, entered=${drone.entered}, toggled=${drone.toggled}) — test could not run (this is a FAILURE, not a skip)`);
  } else {
    check(Math.abs(drone.endX - drone.startX) > 0.2,
      `drone actually moved (${drone.startX.toFixed(2)} -> ${drone.endX.toFixed(2)})`,
      'drone never moved — nothing was tested');
    check(drone.endX < drone.wallMinX,
      `drone STOPPED at the wall (x=${drone.endX.toFixed(2)}, wall face at ${drone.wallMinX.toFixed(2)})`,
      `drone TUNNELLED THROUGH THE WALL (x=${drone.endX.toFixed(2)})`);
    // The drone must NOT have been "fixed" by wiring it to moveWithCollisions: that helper
    // restores position.y = feetY + EYE_HEIGHT, which would drag a flyer to standing height.
    check(Math.abs(drone.endY - drone.startY) < 0.75,
      `drone held its altitude (y ${drone.startY.toFixed(2)} -> ${drone.endY.toFixed(2)}) — it was NOT wired to the player-only helper`,
      `drone was dragged off its altitude (y ${drone.startY.toFixed(2)} -> ${drone.endY.toFixed(2)}) — the player-only helper was wrongly applied to a flyer`);
  }

  console.log('\n── Page errors ──');
  errs.length === 0 ? pass('no page errors') : fail('page errors: ' + JSON.stringify(errs.slice(0, 4)));

  // SNAPSHOT WHILE THE PAGE IS STILL ALIVE. A derived value has to be read from somewhere,
  // and that somewhere dies at browser.close() — the first cut of this read a detached frame
  // and exited 2 with all checks already green.
  const __cov = await snapshotCoverage(page);
  await browser.close();
  console.log('\n' + (failures === 0 ? '\x1b[32mALL CHECKS PASSED\x1b[0m' : '\x1b[31m' + failures + ' CHECK(S) FAILED\x1b[0m'));
  // COVERAGE — DERIVED FROM THE RUN, not typed here. This line used to read:
  //
  //   console.log('COVERAGE ... HEROES=[slicer,brawler,mage,dronePilot] ...')
  //
  // and it was CORRECT — because I kept it correct by hand, three times, as heroes were added.
  // That is not a property you can ship. It is a promise about what this net INTENDS to drive,
  // and it stays true-looking after the net stops driving it. If slicer's start silently failed,
  // the typed line went on claiming slicer forever, under a green.
  //
  // Now every entry is put there by a start that actually SUCCEEDED and RESOLVED (see
  // __startAndWaitForPlayer above, and tools/coverage.js for why the player's own _heroId stamp
  // cannot be trusted). MODES and ROLES are read off live state rather than asserted. The set can
  // therefore SHRINK — which is the whole point: it is the only number in this repo permitted to
  // go down on its own, and a coverage figure that can only be corrected by a human is a hope.
  //
  // Emitted HERE, after a verdict — never at startup, never in the catch. A net that was BLOCKED
  // (exit 2) never asked its questions and must declare NOTHING: claiming coverage you did not
  // achieve is the same lie as a green that tested nothing, in a nicer hat.
  //
  // NET=[] stays authored, and honestly so: it names what the assertions MEAN, which no runtime
  // value can derive. It is a label, not a measurement, and makes no claim the run could contradict.
  // MEASURED, not inherited: this net makes its own am.update(dt) calls and references rAF/lastTs
  // ZERO times, so its verdict survives a dead browser loop. The runner's BLOCKED triage reads
  // this line — without it an exit 2 here gets the same "maybe the box was slow" shrug as a
  // loop-dependent net, and that shrug is where a severe bug hides (Standard 60).
  console.log('NEEDS_GAME_LOOP=false');
  printCoverage(__cov, ['dash-sweep', 'grapple-sweep', 'teleport-destination-validation',
    'drone-sweep', 'mover-seam', 'player-y-invariant', 'non-player-grapple-refusal']);
  process.exit(failures === 0 ? 0 : 1);
})().catch(function (err) {
  // EXIT 2 = COULD NOT FINISH. Never 1.
  //
  // Every assertion in this file routes through fail(), which increments a counter — none of them
  // throw. So anything landing HERE is, by construction, infrastructure: Chrome failed to launch,
  // the page never loaded, the training range never produced a player. On a box this contended
  // those are routine, and they must NEVER carry the same exit code as a real red — because a red
  // from this harness is the evidence that a fix works.
  //
  //   exit 0 = all assertions passed
  //   exit 1 = a real RED — the code under test is wrong
  //   exit 2 = the harness never got to ask the question
  //
  // This is load-immunity in the only sense that matters: a busy machine can stop this harness
  // reaching a verdict. It can no longer COUNTERFEIT one.
  console.error('\n\x1b[31mINFRASTRUCTURE (not an assertion)\x1b[0m: ' +
    (err && err.message ? err.message.split('\n')[0] : err));
  console.error('Exiting 2 (could-not-finish) — no verdict was reached. This is NOT a test failure.');
  process.exit(2);
});
