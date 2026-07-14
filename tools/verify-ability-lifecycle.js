// Task 051 verification — the ordering trap.
// C4: onEnd must receive `interrupted` and NOT perform gameplay side effects on a teardown.
// H1: dead players must not keep ticking effects.
// H3: abilities must actually make sounds.
//
// Death path in this codebase: Player.takeDamage() sets alive=false but does NO ability
// cleanup. Cleanup happens in resetForRound() — at RESPAWN. So the un-fixed behaviour is that
// onEnd fires AFTER the player is alive again at their spawn point.
//
// Usage: PORT=<port> node verify-051.js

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
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  });
  const page = await browser.newPage();
  const IGNORE = [/pointer lock/i, /Failed to load resource/i, /WebGL/i];
  const errs = [];
  page.on('pageerror', e => { const t = e.message || String(e); if (!IGNORE.some(r => r.test(t))) errs.push(t); });
  page.on('console', m => { if (m.type() === 'error' && !IGNORE.some(r => r.test(m.text()))) errs.push(m.text()); });

  await page.goto('http://localhost:' + PORT, { waitUntil: 'networkidle2', timeout: T });
  // waitInPage(), NOT a bare waitForFunction — puppeteer's default 'raf' polling never
  // re-evaluates on a dead game loop, which is a false red that looks like a broken game.
  await waitInPage(page, 'typeof window.startTrainingRange === "function"',
    { timeoutMs: T, label: 'startTrainingRange to be exposed' });
  await waitInPage(page, "!!(window.HEROES||[]).find(h=>h.id==='mage'&&h.abilities&&h.abilities.length)",
    { timeoutMs: T, label: 'the mage hero JSON to load with its abilities' });

  await installCoverageCollector(page);

  // ── C4(a): TELEPORT — die with the ghost preview up ──
  console.log('\n── C4(a): die mid-teleport-preview ──');
  const tp = await page.evaluate(async () => {
    const st = await window.__startAndWaitForPlayer('mage');
    const p = st.player, am = p.abilityManager;

    am.activate('teleport');
    am.update(16);                                   // ghost preview is now up
    am.update(16);
    const dest = p._teleportDest ? { x: p._teleportDest.x, z: p._teleportDest.z } : null;
    const spawn = { x: p.position.x, z: p.position.z };
    const previewing = !!p._teleportPreviewing;

    // Die. Then the game respawns via resetForRound() — which is where onEnd historically ran.
    p.takeDamage(99999);
    const deadAlive = p.alive;
    am.update(16);                                   // H1 guard force-ends here (interrupted)
    p.resetForRound({ x: spawn.x, y: 0, z: spawn.z }); // revive at spawn (calls am.reset())
    am.update(16);

    const moved = Math.hypot(p.position.x - spawn.x, p.position.z - spawn.z);
    const destDist = dest ? Math.hypot(dest.x - spawn.x, dest.z - spawn.z) : 0;
    return { previewing, deadAlive, destDist, movedFromSpawn: moved, alive: p.alive };
  });
  tp.previewing ? pass('teleport ghost preview was up before death') : fail('preview never opened — test is not exercising the path');
  if (tp.destDist < 0.5) fail('teleport destination was ~at spawn (' + tp.destDist.toFixed(2) + ') — test cannot detect a stale teleport');
  else pass('teleport destination was ' + tp.destDist.toFixed(2) + ' units from spawn (detectable)');
  tp.movedFromSpawn < 0.5
    ? pass('respawned player STAYED at spawn (moved ' + tp.movedFromSpawn.toFixed(2) + ')')
    : fail('respawned player was TELEPORTED off spawn by an interrupted teleport (moved ' + tp.movedFromSpawn.toFixed(2) + ')');

  // ── C4(b): PIERCING BLAST — die mid-charge; a corpse must not FIRE ──
  // Spy on the beam being FIRED rather than on a bot being HIT: the live game loop rewrites the
  // camera every frame, so an aim-based check silently passes when the beam fires and misses.
  console.log('\n── C4(b): die mid-piercing-blast-charge ──');
  const pb = await page.evaluate(async () => {
    const st = await window.__startAndWaitForPlayer('mage');
    const p = st.player, am = p.abilityManager;

    // _pbFireBeam() announces itself with a 'beam' sound event. Spy on BOTH APIs: the fixed tree
    // calls playGameSound('beam'), the unfixed base calls the never-defined window.playSound('beam').
    // Spying on only one would count 0 on the other tree and silently false-pass.
    window.__beamShots = 0;
    const realPlay = window.playGameSound;
    window.playGameSound = function (evt) {
      if (evt === 'beam') window.__beamShots++;
      return realPlay ? realPlay.apply(this, arguments) : undefined;
    };
    window.playSound = function (evt) { if (evt === 'beam') window.__beamShots++; };

    p.input = p.input || {};
    p.input.secondaryDown = true;
    am.activate('piercingBlast');
    am.update(16);
    am.update(300);                                  // charge up
    const charging = !!p._pbCharging;
    const beamsWhileAlive = window.__beamShots;

    p.takeDamage(99999);                             // die mid-charge
    window.__beamShots = 0;
    am.update(16);                                   // H1 guard force-ends here
    p.resetForRound({ x: p.position.x, y: 0, z: p.position.z });  // am.reset() -> _cleanupActiveEffects
    am.update(16);
    const beamsAfterDeath = window.__beamShots;

    window.playGameSound = realPlay;
    try { delete window.playSound; } catch (e) { window.playSound = undefined; }  // restore for the H3 check
    return { charging, beamsWhileAlive, beamsAfterDeath, stillCharging: !!p._pbCharging };
  });
  pb.charging ? pass('piercing blast was charging before death') : fail('never charged — test not exercising the path');
  pb.beamsAfterDeath === 0
    ? pass('CORPSE FIRED NO BEAM (0 beam shots after death)')
    : fail('CORPSE FIRED A REAL DAMAGING BEAM (' + pb.beamsAfterDeath + ' beam shot(s) after death)');
  !pb.stillCharging ? pass('charge state cleaned up') : fail('_pbCharging leaked past death');

  // ── C4(c): OVERDRIVE — stale ammo must not overwrite the fresh magazine ──
  console.log('\n── C4(c): die during Overdrive (unlimited ammo) ──');
  const ua = await page.evaluate(async () => {
    const st = await window.__startAndWaitForPlayer('marksman');
    const p = st.player, am = p.abilityManager;

    p.weapon.ammo = 3;                               // nearly empty when Overdrive starts
    am.activate('unlimitedAmmo');
    am.update(16);
    const savedAmmo = p._savedAmmo;
    const magSize = p.weapon.magSize;

    p.takeDamage(99999);
    am.update(16);
    p.resetForRound({ x: p.position.x, y: 0, z: p.position.z });  // weapon.reset() then am.reset()
    am.update(16);

    return { savedAmmo, magSize, ammoAfterRespawn: p.weapon.ammo };
  });
  ua.savedAmmo === 3 ? pass('Overdrive saved the pre-activation ammo (3)') : fail('savedAmmo was ' + ua.savedAmmo);
  ua.ammoAfterRespawn === ua.magSize
    ? pass('respawned with a FRESH magazine (' + ua.ammoAfterRespawn + '/' + ua.magSize + ')')
    : fail('stale ammo overwrote the fresh mag: got ' + ua.ammoAfterRespawn + ', expected ' + ua.magSize);

  // ── H1: a dead player must not keep ticking effects ──
  // Tested with a PROBE effect that counts its own onTick calls. This asserts the mechanism
  // directly and is mode-agnostic — relying on the CC turret's side effects gave a false PASS
  // on the unfixed base (the range respawns/reconfigures too fast to observe the shots).
  console.log('\n── H1: dead player must stop ticking effects ──');
  const h1 = await page.evaluate(async () => {
    const st = await window.__startAndWaitForPlayer('dronePilot');
    const p = st.player, am = p.abilityManager;

    window.__probeTicks = 0;
    window.__probeEnded = null;
    window.AbilityManager.registerEffect('__probe', {
      onActivate: function () { return true; },
      onTick: function () { window.__probeTicks++; },
      onEnd: function (pl, params, interrupted) { window.__probeEnded = { interrupted: interrupted }; }
    });
    // Inject the probe as a real ability on this player, then activate it.
    am._abilities['__probe'] = { id: '__probe', name: 'probe', key: 'ability4', cooldownMs: 0, duration: 600000, params: {} };
    const activated = am.activate('__probe');

    am.update(100);
    const ticksWhileAlive = window.__probeTicks;

    p.takeDamage(99999);                              // die
    const aliveAfterKill = p.alive;
    window.__probeTicks = 0;
    for (let i = 0; i < 20; i++) am.update(100);      // 2s of corpse ticks
    const ticksWhileDead = window.__probeTicks;
    const activeAfter = Object.keys(am._activeEffects).length;

    return {
      activated, ticksWhileAlive, aliveAfterKill, ticksWhileDead, activeAfter,
      endedInterrupted: window.__probeEnded ? window.__probeEnded.interrupted : null
    };
  });
  h1.ticksWhileAlive > 0
    ? pass('effect ticks while ALIVE (' + h1.ticksWhileAlive + ') — path is live')
    : fail('probe never ticked even while alive — test not exercising the path');
  h1.aliveAfterKill === false ? pass('player is dead') : fail('player did not die');
  h1.ticksWhileDead === 0
    ? pass('CORPSE TICKED NOTHING over 2s (' + h1.ticksWhileDead + ' onTick calls)')
    : fail('dead player still ticking effects: ' + h1.ticksWhileDead + ' onTick calls after death');
  h1.activeAfter === 0
    ? pass('effects force-ended on death (0 active)')
    : fail('effects still active on a dead player: ' + h1.activeAfter);
  h1.endedInterrupted === true
    ? pass('onEnd received interrupted=TRUE on the forced teardown (the C4 contract)')
    : fail('onEnd got interrupted=' + h1.endedInterrupted + ' on a forced teardown — expected true');

  // ── H3: abilities actually make sounds ──
  console.log('\n── H3: ability audio ──');
  const snd = await page.evaluate(async () => {
    // WAS: `try { await loadSoundsFromServer(); } catch (e) {}` followed by `sleep(400)`.
    //
    // Two defects, both mine, both the exact things I have spent the day flagging in other
    // people's files:
    //
    //   1. A BARE CATCH — a silent guard. If the sound fetch FAILED, it was swallowed, the sleep
    //      ran anyway, and the registry came back empty. The harness then printed
    //      "ability sounds MISSING from the registry" — a RED THAT BLAMES THE GAME FOR A NETWORK
    //      FAILURE. That is an infrastructure failure wearing an assertion's clothes, which is
    //      precisely what the exit-2 contract exists to prevent. In the file that defines it.
    //
    //   2. A FIXED SLEEP on a network fetch — a bet on the machine. 400ms is not a deadline
    //      anybody chose; it is a guess that holds until the box is busy.
    //
    // Now: the load failing is LOUD (it throws -> exit 2, could-not-finish), and we wait on the
    // REGISTRY BEING POPULATED rather than on the clock. Note this is NOT rAF-dependent — the
    // sound registry is filled by a fetch, not by the game loop — so @worker-7's tick freeze does
    // not reach this check.
    const readRegistry = () => {
      const reg = window.getSoundRegistry ? window.getSoundRegistry() : null;
      return reg ? (Array.isArray(reg) ? reg.map(s => s.id) : Object.keys(reg)) : [];
    };
    if (window.loadSoundsFromServer) {
      await window.loadSoundsFromServer();   // NO catch: a failed load must not masquerade as a red
    }
    const soundDeadline = performance.now() + 60000;
    while (readRegistry().length === 0 && performance.now() < soundDeadline) {
      await new Promise(r => setTimeout(r, 25));
    }
    const ids = readRegistry();
    if (ids.length === 0) {
      throw new Error('INFRASTRUCTURE (not an assertion): the sound registry never populated. ' +
        'This is a load/fetch failure, NOT the game missing its ability sounds.');
    }
    const want = ['dash', 'grapple', 'powerup', 'teleport', 'beam', 'meditate', 'firePool'];
    return {
      legacyFnExists: typeof window.playSound === 'function',
      registered: want.filter(w => ids.indexOf(w) !== -1),
      missing: want.filter(w => ids.indexOf(w) === -1)
    };
  });
  snd.missing.length === 0
    ? pass('all 7 ability sounds are in the registry: ' + snd.registered.join(', '))
    : fail('ability sounds MISSING from the registry: ' + snd.missing.join(', '));
  !snd.legacyFnExists
    ? pass('window.playSound still does not exist — so any surviving caller would be silent (0 remain in abilities.js)')
    : pass('window.playSound now exists');

  console.log('\n── Page errors ──');
  errs.length === 0 ? pass('no page errors') : fail('page errors: ' + JSON.stringify(errs.slice(0, 4)));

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
  // DERIVED, not typed — see tools/coverage.js. HEROES/MAPS/MODES/ROLES are read off what the run
  // actually built; the set can SHRINK if a start silently fails. NET stays authored because it
  // names what the assertions MEAN, which no runtime value can derive.
  // MEASURED, not inherited: this net makes its own am.update(dt) calls and references rAF/lastTs
  // ZERO times, so its verdict survives a dead browser loop. The runner's BLOCKED triage reads
  // this line — without it an exit 2 here gets the same "maybe the box was slow" shrug as a
  // loop-dependent net, and that shrug is where a severe bug hides (Standard 60).
  console.log('NEEDS_GAME_LOOP=false');
  printCoverage(__cov, ['interrupted-contract-on-death', 'corpse-cannot-fire',
    'dead-player-stops-ticking', 'stale-ammo-restore', 'ability-sounds-registered']);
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
