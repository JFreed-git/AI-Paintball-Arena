// Task 050 verification — drive the real game and try to KILL a Command Center.
// Deliberately does NOT trust `npm test`: validate.js greps /window\.(\w+)\s*\(/ so it cannot
// see prototype methods, and tier 2 only boots the Training Range. We drive the actual entity.
//
// Usage: node verify-050.js            (expects a server on :3000 from the repo under test)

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

function pass(m) { console.log('  \x1b[32mPASS\x1b[0m ' + m); }
function fail(m) { console.log('  \x1b[31mFAIL\x1b[0m ' + m); failures++; }
let failures = 0;

(async () => {
  // Self-boot unless the runner handed us a port. A harness that can ONLY run inside the runner
  // cannot be used to debug — and every net in this repo was proven by a human running it by hand.
  if (!PORT) { PORT = await findFreePort(); _serverChild = await startServer(PORT); }
  // Every deadline here is a BACKSTOP, not a race (worker-4's inverted rule: a Puppeteer call
  // with NO explicit timeout is not "no deadline" — it is a SILENT 30 SECONDS nobody typed).
  const T = Number(process.env.HARNESS_TIMEOUT_MS || 180000);
  const browser = await puppeteer.launch({
    headless: 'new',
    timeout: T,
    protocolTimeout: T,
    args: [
      '--no-sandbox', '--disable-setuid-sandbox',
      '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'
    ]
  });
  const page = await browser.newPage();
  const pageErrors = [];
  // Headless-only noise, present identically on the unfixed base — not a signal.
  const IGNORE = [/pointer lock/i, /Failed to load resource/i, /WebGL/i];
  const noise = t => IGNORE.some(r => r.test(t));
  page.on('pageerror', e => { const t = e.message || String(e); if (!noise(t)) pageErrors.push(t); });
  page.on('console', m => {
    if (m.type() === 'error' && !noise(m.text())) pageErrors.push('console.error: ' + m.text());
  });

  await page.goto('http://localhost:' + PORT, { waitUntil: 'networkidle2', timeout: T });
  // waitInPage(), NOT a bare waitForFunction — puppeteer's default 'raf' polling never
  // re-evaluates on a dead game loop, which is a false red that looks like a broken game.
  await waitInPage(page, 'typeof window.startTrainingRange === "function"',
    { timeoutMs: T, label: 'startTrainingRange to be exposed' });

  // The built-in HEROES fallback omits dronePilot entirely (task-039 M8), so starting before
  // loadHeroesFromServer() resolves silently yields a hero with ZERO abilities registered.
  // Wait for the real hero JSON.
  await waitInPage(page,
    "!!(window.HEROES || []).find(h => h.id === 'dronePilot' && h.abilities && h.abilities.length)",
    { timeoutMs: T, label: 'the dronePilot hero JSON to load with its abilities' });

  await installCoverageCollector(page);

  // ── Boot the Training Range as the Drone Pilot and build a Command Center ──
  const build = await page.evaluate(async () => {
    // Confirmed start + coverage record in one call (tools/coverage.js). Was
    // `startTrainingRange(); await sleep(600)` — a fixed sleep is a bet on the machine, and on a
    // loaded box it loses: st.player is still null and the next line throws a red that has nothing
    // to say about the code under test.
    const st = await window.__startAndWaitForPlayer('dronePilot');
    const player = st && st.player;
    if (!player) return { error: 'no local player' };
    const am = player.abilityManager;
    if (!am) return { error: 'no abilityManager' };

    // Phase A: place. Activate, then confirm with LMB.
    const activated = am.activate('deployCommandCenter');
    am.update(16);
    player.input = player.input || {};
    player.input.fireDown = true;
    am.update(16);            // confirm placement -> _dpBuilding
    player.input.fireDown = false;

    // Phase B: build. _dpBuildTimer += dt, completes at buildTimeMs (3000) — one fat tick.
    am.update(3500);
    am.update(16);

    return {
      activated: activated,
      building: !!player._dpBuilding,
      hasCC: !!(player._dpCC && player._dpCC.entity),
      hasDrone: !!(player._dpDrone && player._dpDrone.entity),
      ccHealth: player._dpCC && player._dpCC.entity ? player._dpCC.entity.health : null,
      ccMax: player._dpCC && player._dpCC.entity ? player._dpCC.entity.maxHealth : null
    };
  });

  console.log('\n── Build the Command Center ──');
  if (build.error) { fail('build: ' + build.error); await browser.close(); process.exit(1); }
  build.hasCC ? pass('CC built (health ' + build.ccHealth + '/' + build.ccMax + ')') : fail('CC was not built: ' + JSON.stringify(build));
  build.hasDrone ? pass('drone spawned on CC roof') : fail('drone not spawned');
  if (!build.hasCC) { await browser.close(); process.exit(1); }

  // ── CAUSE 1: the hit-candidate payload contract ──
  console.log('\n── Cause 1: hit-candidate payload contract ──');
  const contract = await page.evaluate(() => {
    const cands = window.getAllHitCandidates(null, 0) || [];
    const deployables = cands.filter(c => c.id && (String(c.id).indexOf('cc_') === 0 || String(c.id).indexOf('drone_') === 0));
    return {
      total: cands.length,
      deployableCount: deployables.length,
      anyUndefinedId: cands.some(c => typeof c.id === 'undefined'),
      anyLegacyPlayerId: cands.some(c => typeof c.playerId !== 'undefined'),
      sample: cands.map(c => ({ id: c.id, team: c.team, hasEntity: !!c.entity }))
    };
  });
  contract.anyUndefinedId
    ? fail('a provider still emits an entry with undefined .id — ' + JSON.stringify(contract.sample))
    : pass('every candidate exposes .id (contract key)');
  contract.anyLegacyPlayerId
    ? fail('a provider still emits the legacy .playerId key')
    : pass('no provider emits the legacy .playerId key');
  contract.deployableCount >= 2
    ? pass('CC + drone are offered as hit candidates (' + contract.deployableCount + ')')
    : fail('CC/drone not both offered as candidates: ' + JSON.stringify(contract.sample));

  // ── CAUSE 2 + 3: can it TAKE damage, and can it actually DIE? ──
  console.log('\n── Cause 2+3: damage the CC, then kill it ──');
  const dmg = await page.evaluate(() => {
    const st = window.getTrainingRangeState();
    const player = st.player;
    const am = player.abilityManager;
    const cc = player._dpCC.entity;
    const before = cc.health;

    // Damage it the way a weapon does — through the entity's own takeDamage.
    cc.takeDamage(10);
    am.update(16);
    const afterPartial = player._dpCC ? player._dpCC.entity.health : null;
    const survivedPartial = !!player._dpCC;

    // Now kill it outright.
    const meshInSceneBefore = !!(player._dpCC && player._dpCC.meshGroup && player._dpCC.meshGroup.parent);
    player._dpCC.entity.takeDamage(99999);
    const aliveAfterLethal = player._dpCC.entity.alive;
    am.update(16);   // <- the destruction branch must fire on this tick

    return {
      before: before,
      afterPartial: afterPartial,
      survivedPartial: survivedPartial,
      aliveAfterLethal: aliveAfterLethal,
      meshInSceneBefore: meshInSceneBefore,
      ccCleared: player._dpCC === null || player._dpCC === undefined,
      droneCleared: player._dpDrone === null || player._dpDrone === undefined,
      providerUnregistered: !player._dpHitProvider,
      forcedToBody: player._dpMode === 'body' || player._dpMode === undefined,
      candidatesAfter: (window.getAllHitCandidates(null, 0) || [])
        .filter(c => c.id && String(c.id).indexOf('cc_') === 0).length
    };
  });

  dmg.afterPartial === dmg.before - 10
    ? pass('CC TAKES damage: ' + dmg.before + ' -> ' + dmg.afterPartial)
    : fail('CC did not take damage correctly: ' + dmg.before + ' -> ' + dmg.afterPartial);
  dmg.survivedPartial
    ? pass('CC survives a non-lethal hit (does not vanish early)')
    : fail('CC was destroyed by a non-lethal hit');
  !dmg.aliveAfterLethal
    ? pass('lethal damage sets alive=false')
    : fail('lethal damage did not clear alive');
  dmg.ccCleared
    ? pass('CC DIES: destruction branch fired, _dpCC cleared')
    : fail('CC is IMMORTAL: took lethal damage but _dpCC still set (destruction branch never ran)');
  dmg.droneCleared ? pass('drone destroyed with the CC') : fail('drone orphaned after CC death');
  dmg.providerUnregistered ? pass('hit-candidate provider unregistered') : fail('provider left registered after CC death');
  dmg.forcedToBody ? pass('pilot forced back to body mode') : fail('pilot left stranded in a dead CC (_dpMode not body)');
  dmg.candidatesAfter === 0 ? pass('dead CC no longer offered as a hit candidate') : fail('dead CC still a hit candidate');

  console.log('\n── Page errors ──');
  pageErrors.length === 0 ? pass('no page errors') : fail('page errors: ' + JSON.stringify(pageErrors.slice(0, 5), null, 2));

  // SNAPSHOT WHILE THE PAGE IS STILL ALIVE. A derived value has to be read from somewhere,
  // and that somewhere dies at browser.close() — the first cut of this read a detached frame
  // and exited 2 with all checks already green.
  const __cov = await snapshotCoverage(page);
  await browser.close();
  console.log('\n' + (failures === 0 ? '\x1b[32mALL CHECKS PASSED\x1b[0m' : '\x1b[31m' + failures + ' CHECK(S) FAILED\x1b[0m'));
  // COVERAGE declaration (worker-8's 070 aggregator format). Printed HERE — after a verdict was
  // actually reached — and deliberately NOT at startup and NOT in the catch below. A net that was
  // BLOCKED (exit 2) never asked its questions, so it must declare NOTHING: claiming coverage you
  // did not achieve is the same lie as a green that tested nothing, just wearing a nicer hat.
  // MODES=[ffa], not [training]. The Training Range is NOT a mode — it is a LOCAL FFA SESSION with
  // practice targets bolted on: startTrainingRange -> startLocalFFA -> startLocalFFASession, and
  // state.mode literally resolves to 'ffa' (modeFFA.js:768). getTrainingRangeState() RETURNS
  // getFFAState(). Declaring MODES=[training] would have made the aggregator print
  // "MODES NOT EXERCISED: ffa" under a green — a FALSE gap, sending someone hunting coverage that
  // already exists. A coverage gate that under-reports lies exactly as loudly as one that over-reports.
  //
  // ROLES=[] because these nets open NO SOCKET AT ALL. startLocalFFA has no networking; there is no
  // host to be. The networked path (startFFAHost + remote peers) is genuinely unexercised, and an
  // empty ROLES is what says so.
  // DERIVED, not typed — see tools/coverage.js. The set can SHRINK if a start silently fails.
  // MEASURED, not inherited: this net makes its own am.update(dt) calls and references rAF/lastTs
  // ZERO times, so its verdict survives a dead browser loop. The runner's BLOCKED triage reads
  // this line — without it an exit 2 here gets the same "maybe the box was slow" shrug as a
  // loop-dependent net, and that shrug is where a severe bug hides (Standard 60).
  console.log('NEEDS_GAME_LOOP=false');
  printCoverage(__cov, ['cc-takes-damage', 'cc-can-die', 'hit-candidate-contract',
    'drone-takes-damage']);
  process.exit(failures === 0 ? 0 : 1);
})().catch(function (err) {
  // exit 0 = passed | exit 1 = a real RED | exit 2 = COULD NOT FINISH.
  // Assertions here route through fail() and never throw, so anything landing here is
  // infrastructure. It must NOT share an exit code with a real failure: on a loaded box, or a
  // pruned worktree, that would report a game regression when no assertion ever ran.
  console.error('\n\x1b[31mINFRASTRUCTURE (not an assertion)\x1b[0m: ' +
    (err && err.message ? err.message.split('\n')[0] : err));
  console.error('Exiting 2 (could-not-finish) — no verdict was reached. This is NOT a test failure.');
  process.exit(2);
});
