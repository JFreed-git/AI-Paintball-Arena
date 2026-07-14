/**
 * test-ffa-spawns.js — regression tests for FFA spawn assignment (task 059).
 *
 * The operator reported this from live play: "in FFA players could spawn in the same
 * spawn as each other off of start."
 *
 * Root cause (task-044 C2): spawns were handed out round-robin —
 * `spawnsFFA[index % spawnsFFA.length]` — with NO occupancy check. Shipped maps have at
 * most FOUR spawn points, so the moment player count exceeded spawn count the modulo
 * wrapped and two players were handed the SAME point. The respawn path used the same
 * rotating index and never looked at where the LIVING players were standing.
 *
 * These checks assert the INVARIANT, not the implementation:
 *   - no two players occupy the same point at round start
 *   - no two players are inside each other (min pairwise separation)
 *   - nobody is spawned inside world geometry
 *   - a respawning player is not dropped on top of a living one
 *
 * And two checks PIN THE FIX to the engine (task 066), so it can't quietly regress:
 *   - CONSUMPTION: the allocator actually CALLS window.isPointClear() while placing
 *     players. The task-059 re-cut deleted its own SPAWN_CLEARANCE/SPAWN_BODY_HEIGHT copy
 *     and delegates to the engine. On the pre-fix build (1dc4ed2) the allocator never calls
 *     the engine at all, so the call spy stays at zero and this check fails.
 *   - PARITY: every final player position is one a REAL resolveCollisions3D pass (via
 *     window.isPointClear — the same probe the game runs on tick 1) considers clear. This
 *     is the engine as ground-truth oracle: no hand-rolled AABB with a copied radius, and
 *     it sees every collider shape the engine sees (AABB, OBB, cylinder). The old test's
 *     own R=0.3 box test was blind to cylinder colliders (Tower.json) and re-copied a
 *     radius — the exact defect this task removed from the allocator.
 *
 * Every check FAILS on the pre-fix build. That is the point of it.
 * (Crew standard: a weak assertion is worse than no assertion — it certifies the bug
 * as fixed. So these measure real distances against the engine, not "did it return something".)
 *
 * PORTABLE BY CONSTRUCTION (so task 070 can wire it as `node <file>`): this harness SPAWNS
 * its own server on a free ephemeral port from THIS directory's server.js and kills it on
 * exit — it does not depend on an external :3000 server, which was the stale-tree false-green
 * hazard. It trusts the child only once the child prints its OWN sentinel line naming the
 * port we asked for (the same signal worker-8/054 hardened startServer around), so a squatter
 * or a foreign process can't be mistaken for our server. If the runner would rather provide a
 * server, set TEST_URL and no child is spawned. Exit code is the contract: non-zero = failure.
 *
 * Usage: /opt/homebrew/bin/node test-ffa-spawns.js        (self-boots a server)
 *        TEST_URL=http://localhost:3000 node test-ffa-spawns.js   (use a running server)
 */

const puppeteer = require('puppeteer');
// The ONE shared harness. Nobody re-implements the boot, the shim, or the corpse gate — five
// hand-copied boot blocks is exactly the "correct because someone was careful" disease that put a
// dead game loop under this net for its whole life.
const { launchGameBrowser, newGamePage, assertGameLoopAlive } = require('./tests/harness-server');
const { spawn } = require('child_process');
const net = require('net');
const path = require('path');

const RESULTS = [];
let SERVER_URL = null;    // set in main(): either TEST_URL or our self-booted ephemeral server
let serverChild = null;   // the spawned server, killed on exit

// Two players closer than this at spawn are, for practical purposes, inside each other.
const MIN_SEPARATION = 2.0;

function log(m) { console.log(`[${new Date().toISOString().slice(11, 23)}] ${m}`); }
function pass(t, d) { RESULTS.push({ t, ok: true }); log(`  PASS: ${t}${d ? ' — ' + d : ''}`); }
function fail(t, d) { RESULTS.push({ t, ok: false }); log(`  FAIL: ${t}${d ? ' — ' + d : ''}`); }
function check(c, t, d) { c ? pass(t, d) : fail(t, d); }

// Ask the OS for a free port by binding :0, then handing the number back. Small TOCTOU
// window before the server grabs it, but this runs alone and it beats guessing a port.
function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

// Spawn THIS directory's server.js on `port` and resolve only when the child prints its own
// sentinel line naming that exact port. A generic 'listening' or a squatter cannot satisfy
// it (worker-8/054's rule). Rejects loudly if the child exits early or never reports.
function startServer(port) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
      cwd: __dirname,
      env: Object.assign({}, process.env, { PORT: String(port) }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let settled = false;
    const onExit = (code) => {
      if (!settled) { settled = true; reject(new Error('server.js exited early (code ' + code + ') before it was listening')); }
    };
    child.on('exit', onExit);
    const timer = setTimeout(() => {
      if (!settled) { settled = true; try { child.kill('SIGKILL'); } catch (e) {} reject(new Error('server.js did not report listening on :' + port + ' within 8s')); }
    }, 8000);
    child.stdout.on('data', (d) => {
      const s = d.toString();
      if (!settled && s.includes('LAN server listening at') && s.includes(':' + port)) {
        settled = true; clearTimeout(timer); child.removeListener('exit', onExit); resolve(child);
      }
    });
  });
}

// Kill the child on EVERY exit path — including process.exit() below — or it lingers and
// becomes the next run's contaminating server.
process.on('exit', () => { if (serverChild) { try { serverChild.kill('SIGKILL'); } catch (e) {} } });

async function boot(page) {
  await page.goto(SERVER_URL, { waitUntil: 'networkidle2' });
  // polling: explicit — puppeteer's default 'raf' polling never re-evaluates on a dead game loop.
  await page.waitForFunction(() => typeof window.startFFAHost === 'function', { polling: 100 });
  // Served-identity guard: refuse to run against a tree that predates the engine predicate.
  // Self-boot already makes the tree ours by construction, but this still catches a build
  // that somehow lacks the engine predicate, loudly, instead of producing spawn numbers
  // from the wrong code.
  const hasEngine = await page.evaluate(() => typeof window.isPointClear === 'function');
  if (!hasEngine) {
    log('  FATAL: served page has no window.isPointClear — wrong/stale tree.');
    process.exit(2);
  }
}

async function main() {
  // Bring our own server unless the runner handed us one via TEST_URL.
  let PORT = null;
  if (process.env.TEST_URL) {
    SERVER_URL = process.env.TEST_URL;
    PORT = Number(process.env.PORT) || Number((SERVER_URL.match(/:(\d+)/) || [])[1]);
    log('Using provided server: ' + SERVER_URL);
  } else {
    PORT = await getFreePort();
    serverChild = await startServer(PORT);
    SERVER_URL = 'http://localhost:' + PORT;
    log('Self-booted server on ' + SERVER_URL);
  }

  // ── THE GAME LOOP WAS DEAD, AND THIS NET NEVER KNEW ────────────────────────────────────────────
  //
  // This used to be `puppeteer.launch({headless:'new', args:['--no-sandbox']})` + a raw
  // `browser.newPage()`. MEASURED on that configuration, with the game running:
  //
  //     rAF callbacks fired ....... 0
  //     state.lastTs advanced ..... 0ms over a 1000ms window
  //     window.ffaActive .......... true      <- TRUE ON A CORPSE (Standard 62)
  //
  // Headless Chrome's compositor never runs, so requestAnimationFrame NEVER FIRES and the host tick
  // never executes a single frame. The consequence for THIS net is not subtle: the respawn it checks
  // is processed BY THE TICK (`modeFFA.js:1676` — `if (!entry.alive && entry.respawnAt > 0 && now >=
  // entry.respawnAt) respawnPlayer(id)`). On a dead loop that line never runs, so the killed bot can
  // never come back, so BOTH respawn assertions FAIL — 100% of the time, on correct code.
  //
  // This net is STAGED ON THE TIP and had never once been executed. Its two respawn checks have never
  // passed and never could: they are false reds, blaming the GAME for a dead BROWSER (Standard 57).
  //
  // The cure was already in the repo and this net simply did not call it (the seventh layer, again):
  // launchGameBrowser() runs the BUNDLED Chromium plus a timer-backed rAF shim, and says so LOUDLY.
  // (It used to reach for the operator's real Chrome first. That opened a Dock icon per net and ended
  // a session — RESUME.md §1. Real Chrome is opt-in now: HARNESS_REAL_CHROME=1.) newGamePage() lands
  // the shim before game.js binds its loop and HARD-FAILS if it did not, so no assertion here is vacuous.
  const { browser, needsShim } = await launchGameBrowser(puppeteer, { timeoutMs: 120000 });
  const { page } = await newGamePage(browser, PORT, { shim: needsShim });
  page.on('pageerror', (e) => log('  PAGE_ERROR: ' + e.message));

  // THE CORPSE GATE. This net's verdict DEPENDS on the tick (see above), so refuse to grade a game we
  // cannot watch run: BLOCKED (exit 2), never a red. A red here would be an accusation against code
  // that was never given a chance to execute.
  const loop = await assertGameLoopAlive(page, { needsGameLoop: true });
  log(`Game loop: ALIVE (${loop.frames} frames / 500ms)` + (needsShim ? '  [timer-backed shim — degraded, not the real frame clock]' : '  [real compositor]'));

  await boot(page);
  log('Page loaded.');

  // 8 players (1 human + 7 bots) on the default map, which ships with few spawn points —
  // exactly the operator's scenario.
  // Scenario inputs — ONE source, used both to DRIVE the run and to DERIVE the COVERAGE line
  // at exit, so the two cannot drift (Rule 11: a coverage line is emitted by the run, never
  // typed). MODES=[ffa]/ROLES=[host] are structural — this net only ever calls startFFAHost,
  // which IS an FFA host session — so they cannot drift either. Only MAPS/HEROES vary, and
  // those are read back off the actual run below.
  const DRIVEN_MAP = '__default__';
  const DRIVEN_HERO = 'marksman';

  const snap = await page.evaluate(async (DRIVEN) => {
    // POLL, NEVER SLEEP. This used to be `await sleep(2500)` after startFFAHost — a bet on the machine
    // that Standard 24 named by file and line, and that survived on the tip anyway. A fixed sleep is a
    // proxy for readiness correlated only with the WALL CLOCK: on a loaded box it false-reds, on a fast
    // one it passes while measuring nothing.
    //
    // THE PRECONDITION IS SATISFIABLE BY THE BROKEN CODE, which is the whole trick (Standard 29). We
    // poll for "8 players exist with an entity and a position" — and a TOTALLY BROKEN ALLOCATOR STILL
    // MAKES 8 ENTRIES, it just STACKS them on one point. So the bug under test cannot prevent this poll
    // from succeeding, and it therefore cannot launder itself into an exit-2 "the box was slow". The bug
    // reaches the assertions below and goes RED, which is the only place it is allowed to land.
    const pollIn = async (pred, label, timeoutMs) => {
      const deadline = performance.now() + (timeoutMs || 30000);
      while (!pred()) {
        if (performance.now() > deadline) throw new Error('BLOCKED: timed out waiting for ' + label);
        await new Promise((r) => setTimeout(r, 50));   // the interval BETWEEN questions, not a bet
      }
    };
    window.alert = function () {};

    // CONSUMPTION SPY — wrap the engine predicate BEFORE any spawn happens, so we can prove
    // the allocator actually asks the engine. It DELEGATES to the real one (we are measuring,
    // not changing behaviour). On the pre-fix build the allocator uses its own copied
    // constants and never touches this, so the count stays 0.
    const realIsPointClear = window.isPointClear;
    let engineCalls = 0;
    window.isPointClear = function () { engineCalls++; return realIsPointClear.apply(this, arguments); };

    // 7 bots + the local human = 8 players. The default map ships with far fewer spawn
    // points than that, which is exactly the operator's scenario.
    const aiConfigs = [];
    for (let i = 0; i < 7; i++) {
      aiConfigs.push({ heroId: DRIVEN.hero, difficulty: 'Medium', name: '[AI] Bot ' + (i + 1) });
    }
    window.startFFAHost('SPAWNTEST', { mapName: DRIVEN.map, killLimit: 5, aiConfigs }, null);

    // Wait for what the bug CANNOT prevent (8 placed entities); assert what the bug DOES (stacks them).
    const placed = () => {
      const s = window.getFFAState && window.getFFAState();
      if (!s || !s.players) return 0;
      return Object.keys(s.players)
        .filter((id) => s.players[id].entity && s.players[id].entity.position).length;
    };
    await pollIn(() => placed() >= 8, '8 players to be created and positioned', 60000);

    const st = window.getFFAState && window.getFFAState();
    if (!st) { window.isPointClear = realIsPointClear; return { error: 'no FFA state' }; }

    const players = Object.keys(st.players).map((id) => {
      const e = st.players[id].entity;
      return { id, pos: e && e.position ? { x: e.position.x, y: e.position.y, z: e.position.z } : null };
    }).filter((p) => p.pos);

    // ENGINE ORACLE — ask the REAL predicate (a full resolveCollisions3D probe) whether each
    // final position is clear. This is the ground truth the game itself runs on tick 1, and
    // it sees every collider shape (AABB, OBB, cylinder), so no hand-rolled box test here.
    const embedded = players
      .filter((p) => !realIsPointClear(p.pos.x, p.pos.z, p.pos.y, st.arena))
      .map((p) => p.id);

    const spawnCount = (st.spawnsFFA || []).length;

    // DERIVED COVERAGE capture — read what the game ACTUALLY ran, not what we typed: the heroes
    // it assigned to the player entities, and the map identity it loaded. If a future edit
    // changes DRIVEN above, both the run and these values move together; a hand-typed line
    // could not. (Rule 11.)
    const heroesDriven = Array.from(new Set(
      Object.keys(st.players).map((id) => st.players[id].heroId).filter(Boolean)
    ));
    const arenaName = (st.arena && (st.arena.name || st.arena.mapName)) || null;

    window.isPointClear = realIsPointClear;   // restore
    return { players, embedded, engineCalls, spawnCount, heroesDriven, arenaName };
  }, { map: DRIVEN_MAP, hero: DRIVEN_HERO });

  if (snap.error) { fail('FFA state available', snap.error); process.exit(1); }

  log(`Players: ${snap.players.length}, spawn points on map: ${snap.spawnCount}, engine predicate calls: ${snap.engineCalls}`);
  // PRECONDITION, asserted not assumed: the whole point of this suite is the SHORTAGE case —
  // more players than spawn points — because that is what drives the allocator through its
  // offset/fallback path (the respawn-not-on-a-living-player fix). `players >= 6` did NOT
  // assert that; it passed even if the map had a spawn for everyone, in which case the
  // fallback never runs and the green stops meaning what it claims. So require the shortage
  // outright: if a future map-data change gives __default__ enough spawns, this goes RED and
  // tells the author to pick a harder scenario, instead of silently passing an easier one.
  check(snap.players.length > snap.spawnCount, 'Scenario: players EXCEED spawns (the shortage the fix targets)',
    `${snap.players.length} players vs ${snap.spawnCount} spawns` +
    (snap.players.length > snap.spawnCount
      ? '  <-- shortage present; the offset/fallback path is exercised'
      : '  <-- NO shortage: every player got a spawn, so the fallback never ran. Reduce spawns or add bots.'));

  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  // --- no two players share a point, and none are inside each other
  let identical = 0, tooClose = 0, worst = Infinity, worstPair = '';
  for (let i = 0; i < snap.players.length; i++) {
    for (let j = i + 1; j < snap.players.length; j++) {
      const d = dist(snap.players[i].pos, snap.players[j].pos);
      if (d < 0.01) identical++;
      if (d < MIN_SEPARATION) tooClose++;
      if (d < worst) { worst = d; worstPair = `${snap.players[i].id} / ${snap.players[j].id}`; }
    }
  }

  check(identical === 0, 'Spawns: no two players on the SAME point',
    identical ? `${identical} pair(s) at an identical position — STACKED` : 'all distinct');

  check(tooClose === 0, 'Spawns: no two players inside each other',
    `closest pair ${worst.toFixed(2)}m apart (${worstPair}); need >= ${MIN_SEPARATION}m` +
    (tooClose ? `  <-- ${tooClose} pair(s) too close` : ''));

  // --- the allocator CONSULTED the engine (pins task 066 consumption; 0 on the pre-fix build)
  check(snap.engineCalls > 0, 'Pin: allocator calls window.isPointClear() while placing players',
    snap.engineCalls
      ? `engine predicate consulted ${snap.engineCalls}x`
      : 'ZERO calls — allocator is using its own copied constants, not the engine');

  // --- nobody inside world geometry, judged by the ENGINE (cylinder-aware, real radius)
  check(snap.embedded.length === 0, 'Spawns: nobody inside geometry (engine oracle)',
    snap.embedded.length
      ? `${snap.embedded.length} player(s) the engine treats as embedded: ${snap.embedded.join(', ')}`
      : 'all clear per resolveCollisions3D');

  // --- respawn must not drop a player on top of a living one
  const rs = await page.evaluate(async () => {
    // Was `await sleep(1800)  // let the respawn fire`. Same cure, same Standard-29 reasoning: the bug
    // under test is "respawn drops you ON TOP OF a living player" — a WRONG PLACE, not a failure to
    // respawn. A broken allocator still flips the victim back to alive; it just puts them somewhere
    // lethal. So polling on `alive` is satisfiable by the broken code, and the DISTANCE assertion below
    // still gets to go RED.
    //
    // And if the respawn never fires at all, that is a DIFFERENT bug, and this poll times out into
    // exit-2 BLOCKED — "I could not verify the placement, because the respawn never happened". That is
    // the honest classification, and BLOCKED still FAILS the run. It is never a skip and never a green.
    const pollIn = async (pred, label, timeoutMs) => {
      const deadline = performance.now() + (timeoutMs || 30000);
      while (!pred()) {
        if (performance.now() > deadline) throw new Error('BLOCKED: timed out waiting for ' + label);
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    const st = window.getFFAState();
    const ids = Object.keys(st.players);
    const victim = ids[1];                       // kill a bot and let it respawn
    const e = st.players[victim].entity;
    e.alive = false;
    st.players[victim].alive = false;
    st.players[victim].respawnAt = performance.now() + 50;

    // ⚠️ THE TIMEOUT HERE IS A **RED**, NOT A BLOCKED — AND I LEARNED THAT BY RUNNING THE RED ARM.
    //
    // My first version let this poll throw BLOCKED on timeout. Then I sabotaged the product (commented
    // out `respawnPlayer(id)` in the tick) and watched what the suite actually said:
    //
    //     test-ffa-spawns.js: 🛑 BLOCKED (exit 2 — could not verify)
    //     "timed out waiting for the killed bot to respawn"
    //
    // A REAL, SEVERE PRODUCT REGRESSION — dead players never come back — reported as "I could not
    // verify" instead of "the code is broken". THAT IS STANDARD 29, and I built it: *the poll
    // precondition must be satisfiable by the broken code; ask whether the bug under test can cause an
    // exit 2. If yes, your poll is wrong.* I reasoned only about the PLACEMENT bug (which cannot stop a
    // respawn) and never asked what a DIFFERENT respawn bug would do to my poll. The original net, with
    // its crude sleep, went RED here. My conversion made the classification WORSE.
    //
    // So the wait is bounded and its EXPIRY IS THE VERDICT: the explicit `respawned` assertion below
    // goes RED. exit 2 is reserved for "I never got to look" — never for "I looked, and it never
    // happened". 60s is ~200x the 3s respawn delay: a backstop, not a race.
    let respawnedInTime = true;
    try {
      await pollIn(() => {
        const s = window.getFFAState();
        return !!(s && s.players[victim] && s.players[victim].alive);
      }, 'the killed bot to respawn', 60000);
    } catch (e) {
      respawnedInTime = false;      // it never came back -> the assertion below REDs. Not an excuse.
    }

    const after = window.getFFAState();
    const vp = after.players[victim].entity.position;
    let nearest = Infinity;
    Object.keys(after.players).forEach((id) => {
      if (id === victim) return;
      const o = after.players[id];
      if (!o.alive || !o.entity) return;
      const d = Math.hypot(vp.x - o.entity.position.x, vp.y - o.entity.position.y, vp.z - o.entity.position.z);
      if (d < nearest) nearest = d;
    });
    // `respawnedInTime` carries the deadline verdict; `alive` carries the state. Both must hold, so a
    // respawn that never fired lands as a RED on THIS assertion — not as an infrastructure shrug.
    const respawned = respawnedInTime && !!after.players[victim].alive;
    window.stopFFAInternal();
    return { respawned, nearest };
  });

  check(rs.respawned, 'Respawn: player actually respawned (guards a false pass)');
  check(rs.respawned && rs.nearest >= MIN_SEPARATION,
    'Respawn: not dropped on top of a living player',
    `nearest living player ${rs.nearest === Infinity ? 'n/a' : rs.nearest.toFixed(2) + 'm'} away; need >= ${MIN_SEPARATION}m`);

  // POISON CONTROL for the COVERAGE line. The multi-scenario form ("rename a test, assert the
  // emitted list SHRINKS") does not map to a single-scenario net — there is one entry, not a
  // list. The equivalent negative control (approved as msg-0951): prove the emit DERIVES from
  // the run by reading the heroes back off the actual player entities and asserting they are the
  // ones we drove. If the emit were a hardcoded string, driving a different hero would leave this
  // RED while the string stayed green — a filter that manufactures the right answer from the
  // wrong run is the failure this catches.
  check(snap.heroesDriven.length > 0 && snap.heroesDriven.includes(DRIVEN_HERO),
    'Coverage derives from run: emitted HEROES read back off actual players',
    `drove '${DRIVEN_HERO}', player entities report [${snap.heroesDriven.join(',')}]`);

  await browser.close();
  if (serverChild) { try { serverChild.kill('SIGKILL'); } catch (e) {} serverChild = null; }

  // DERIVED COVERAGE — emitted by the run, never typed (Rule 11). The task-070 aggregator reads
  // this one line. MODES/ROLES are structural (this net only ever boots an FFA host); MAPS is the
  // arena the game actually loaded (falling back to the driven input when the arena is unnamed);
  // HEROES is read back off the players the game actually created. It cannot drift from the run
  // because nothing here is a standalone copy of a fact — each field is the fact.
  const covMap = snap.arenaName || DRIVEN_MAP;
  // MEASURED loop-dependency: the respawn this net drives is processed BY THE HOST TICK, so a dead rAF
  // means a dead verdict. Declared true — the runner's BLOCKED triage uses this to know that a timeout
  // here CAN legitimately be a blind browser (unlike worker-2's nets, which drive their own ticks).
  console.log('NEEDS_GAME_LOOP=true');
  console.log(`COVERAGE MODES=[ffa] ROLES=[host] MAPS=[${covMap}] HEROES=[${snap.heroesDriven.join(',')}]`);

  const failed = RESULTS.filter((r) => !r.ok);
  log('');
  log(`Total: ${RESULTS.length} | ${RESULTS.length - failed.length} passed | ${failed.length} failed`);
  if (failed.length) { failed.forEach((f) => log(`  - ${f.t}`)); process.exit(1); }
  log('ALL SPAWN CHECKS PASSED');
}

main().catch((e) => {
  // THE EXIT-CODE CONTRACT. A poll that hit its backstop means "I COULD NOT VERIFY" — the harness never
  // reached an assertion. That is exit 2 (BLOCKED), not exit 1 (RED). Reporting it as a red would say
  // "your code is broken" when the truth is "I never got to look at your code", and a false red costs the
  // whole crew a day (Standard 54). BLOCKED still FAILS the run — it is the LOUDEST result, never a skip.
  const msg = String((e && e.message) || e);
  const blocked = /^BLOCKED:|timed out waiting for/.test(msg);
  console.error(blocked ? 'BLOCKED (could not verify): ' + msg : e);
  process.exit(blocked ? 2 : 1);
});
