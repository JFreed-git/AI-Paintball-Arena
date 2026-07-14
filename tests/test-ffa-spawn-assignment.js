/**
 * test-ffa-spawn-assignment.js — the operator's bug, in a net.
 *
 * THE BUG, in their words: "in FFA players could spawn in the same spawn as each
 * other off of start." modeFFA assigns spawns round-robin —
 * `state.spawnsFFA[index % state.spawnsFFA.length]` — so on a 4-spawn map an
 * 8-player lobby wraps and HALF THE PLAYERS MATERIALISE INSIDE THE OTHER HALF.
 * Reproduced numerically on the integration tip: Player 1 and Bot 4 both at
 * [-46.5, -46.5]. Zero metres apart.
 *
 * WHY THIS FILE EXISTS AND mapSchema DOESN'T COVER IT. mapSchema (tier-1) checks the
 * map DATA — that the spawn POINTS are far enough apart and numerous enough. It is
 * correct, it is green, and IT CANNOT SEE THIS BUG, because the data can be perfectly
 * valid while the code that hands the data out still puts two players on one point.
 * The validator answers "are the spawns good?"; the operator asked "do players spawn
 * on top of each other?". Those are different questions and only one of them was
 * being asked. This file asks the other one, of the REAL GAME.
 *
 * So it drives an actual FFA match — real host path, real lobby AI slots, real
 * spawn assignment — and reads back where every player physically ended up.
 *
 * TWO CASES, TWO OWNERS. Keep them separate: collapsing them lets one fix's green
 * hide the other's red.
 *   A) enough spawns  -> every player on a distinct point.   Needs the 8-spawn map
 *                                                            data (task 060).
 *   B) NOT enough spawns (overflow) -> must fail LOUDLY, never silently stack.
 *                                                            Needs the assignment
 *                                                            fix (task 059).
 * (B) is the one that actually recurs: no amount of spawn authoring survives a
 * lobby one player larger than the map.
 *
 * ── WHAT THIS NET DOES NOT ASK ────────────────────────────────────────────────
 * Declared, not implied. A net's silence is not coverage, and the reader of a green
 * deserves to know which questions were never put.
 *
 *   ROLES  = [host]                    ROLES NOT EXERCISED = [client]
 *   MODES  = [ffa]                     MODES NOT EXERCISED = [tdm, ctf]
 *   MAPS   = [Arena]                   MAPS NOT EXERCISED  = [NotASwastika, Quadrants,
 *                                                             Tower, CloseSpawns, training-range]
 *   PHASES = [round start]             PHASES NOT EXERCISED = [respawn]
 *   COUNTS = [8, 9]                    COUNTS NOT EXERCISED = [2..7]
 *
 * The two that are load-bearing, because someone WILL read a green here and assume more:
 *
 * 1. TDM IS NEVER STARTED. Not by this net, not by any net in the repo — `grep -rn "tdm"`
 *    across every harness and validate.js returns ZERO. Task 060 authored 8 TDM spawns
 *    each for Arena, Quadrants and Tower, and they are SHIPPED. Tower is TDM-ONLY, so it
 *    is never played by any test at all. modeFFA's team-filtered assignment
 *    (spawnsFFA[i].team === team || === 0) is a DIFFERENT code path from the FFA one
 *    below — and it is the path that TDM spawn data feeds.
 *
 * 2. NO CLIENT EVER CONNECTS. This drives startFFAHost + local AI bots. A joining human's
 *    spawn (setupClient) is never exercised, here or anywhere in the batch. This is a LAN
 *    game and not one test in it opens a second machine.
 *
 * Run: node tests/test-ffa-spawn-assignment.js
 * No arguments — nothing here takes a path, so a runner cannot silently redirect it at a
 * different tree.
 *
 * EXIT CODE IS THE CONTRACT, AND IT HAS THREE VALUES, NOT TWO:
 *   0  every assertion passed.
 *   1  an assertion FAILED — a real red, about the game.
 *   2  the harness COULD NOT COMPLETE (browser/server/timeout). Still a hard failure,
 *      never a skip — but it is NOT a claim about the game.
 *
 * The 1-vs-2 split is deliberate. Every assertion here is about WHERE PLAYERS LANDED,
 * which is deterministic; load cannot move a spawn point. But load CAN stop Chrome from
 * booting, and reporting THAT as "the spawn allocator is broken" is how a suite starts
 * crying wolf — which is how a real red eventually gets shrugged off.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');

const REPO = path.resolve(__dirname, '..');           // __dirname-relative: cwd-proof

// Resolve puppeteer from THIS repo, by a path derived from this FILE's location — never
// an absolute path into somebody's worktree. Three harnesses on the staged tip hardcode
// `/Users/.../AI-Paintball-Arena-worker-2/node_modules/puppeteer`, and `hub end-session`
// prunes worktrees: the moment the crew signs off, those crash on require() before a
// single assertion runs. __dirname-relative survives being moved, merged, or cloned.
//
// AND IT EXITS 2, NOT 1. A missing dependency is INFRASTRUCTURE, not a claim about the
// game — but this require() runs at module load, OUTSIDE the try/catch below, so an
// uncaught throw here would exit 1 and be read as "the spawn allocator is broken." That
// is my own exit contract lying on its very first line. Catch it and route it correctly.
let puppeteer;
try {
  puppeteer = require(path.join(REPO, 'node_modules', 'puppeteer'));
} catch (e) {
  console.error('HARNESS COULD NOT START (exit 2 — infrastructure, NOT an assertion failure).');
  console.error('  Cannot load puppeteer from ' + path.join(REPO, 'node_modules'));
  console.error('  A git worktree does not inherit node_modules. Symlink it:');
  console.error('      ln -s ../AI-Paintball-Arena/node_modules ' + REPO + '/node_modules');
  console.error('  This says nothing about the game.');
  process.exit(2);
}

const MAP = 'Arena';
const TDM_MAP = 'Tower';    // TDM-ONLY map. Zero test coverage in the entire repo before this.
const PLAYERS = 8;            // case A: a full lobby
const OVERFLOW_PLAYERS = 9;   // case B: one more player than the map can seat
const MIN_SEPARATION = 2.0;   // closer than this and players are inside one another

let failures = 0;
let infraFailure = false;

// A failure we have ALREADY recorded as a red must not be re-classified as infrastructure
// by the outer catch. Without this sentinel, throwing to unwind after fail() would land in
// the catch, set infraFailure, and exit 2 — laundering the very red we just recorded.
class AssertionAlreadyRecorded extends Error {
  constructor() { super('assertion already recorded as a red'); this.name = 'AssertionAlreadyRecorded'; }
}
function fail(msg) { failures++; console.log('  FAIL  ' + msg); }
function pass(msg) { console.log('  ok    ' + msg); }

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

/**
 * Start OUR server and PROVE the socket we are about to trust is serving OUR tree.
 *
 * Port 3000 is a single shared resource across ten worktrees. A verifier that
 * defaults to it can have its server die on EADDRINUSE and then cheerfully talk to
 * SOMEONE ELSE'S — testing their code and reporting the result as ours. That is not
 * hypothetical; it nearly failed a correct branch in this batch.
 *
 * "A process exists" and "the server on the port I am about to trust is mine" are
 * DIFFERENT FACTS. So: ephemeral port, wait for our own child's "listening", and
 * then assert on the SOCKET — pull modeFFA.js off the wire and require it to be
 * byte-identical to the one on disk. Anything else is a hard failure, never a
 * fallback, because silently using a stranger's server is the bug.
 */
async function startProvenServer() {
  if (fs.existsSync(path.join(REPO, 'bundle.min.js'))) {
    throw new Error('bundle.min.js exists — server.js serves the BUNDLE in preference to source, ' +
      'so this would test a stale artifact instead of the code under test. Remove it.');
  }

  const port = await freePort();
  const server = spawn(process.execPath, ['server.js'], {
    cwd: REPO, env: Object.assign({}, process.env, { PORT: String(port) }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  server.stderr.on('data', d => { stderr += d; });

  await new Promise((resolve, reject) => {
    // 30s, not 10s: validate.js uses a 5s deadline here and I have watched it FAIL on a
    // box at load 37 ("Server did not start within 5s") — a red that says nothing about
    // the code. A generous deadline costs nothing on an idle machine and stops this net
    // from crying wolf on a busy one.
    const timer = setTimeout(() => reject(new Error(
      'our server never announced "listening" on ' + port + ' within 30s\n' + stderr)), 30000);
    server.stdout.on('data', d => {
      if (d.toString().includes('listening')) { clearTimeout(timer); resolve(); }
    });
    server.on('exit', code => reject(new Error(
      'our server exited (code ' + code + ') before listening on ' + port +
      ' — refusing to run against a server we did not start.\n' + stderr)));
  });

  const served = await new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:' + port + '/modeFFA.js', res => {
      if (res.statusCode !== 200) return reject(new Error('GET /modeFFA.js -> ' + res.statusCode));
      let b = ''; res.on('data', c => b += c); res.on('end', () => resolve(b));
    }).on('error', reject);
  });
  const onDisk = fs.readFileSync(path.join(REPO, 'modeFFA.js'), 'utf8');
  if (served.trim() !== onDisk.trim()) {
    throw new Error('the server on port ' + port + ' is NOT serving this checkout — ' +
      'modeFFA.js on the wire differs from modeFFA.js on disk. Refusing to report its answers as ours.');
  }

  return { port, server };
}

/** Start a real FFA match with `total` players (1 human + bots) and report where they landed. */
async function runMatch(page, mapName, total, mode, teams) {
  return page.evaluate(async (mapName, total, mode, teams) => {
    const mapData = await window.fetchMapData(mapName);

    window.ffaClearAISlots();
    const heroes = ['marksman', 'brawler', 'mage', 'slicer'];
    const aiConfigs = [];
    for (let i = 0; i < total - 1; i++) {
      const t = teams ? teams[i + 1] : 0;          // teams[0] is the human
      window.ffaAddAISlot(heroes[i % heroes.length], 'Medium', t);
      aiConfigs.push({ hero: heroes[i % heroes.length], difficulty: 'Medium', team: t });
    }

    window.startFFAHost('spawn-assignment-test', {
      mapName: mapName, mapData: mapData, mode: mode || 'ffa',
      maxPlayers: total, aiConfigs: aiConfigs, killLimit: 99, rounds: 1,
      team: teams ? teams[0] : 0
    });

    // POLL THE PRECONDITION. ASSERT THE POST-CONDITION. THEY ARE NOT THE SAME THING.
    //
    // This used to poll until every player HAD A POSITION — and that was a laundry for
    // real bugs, which worker-4 caught. If the allocator is broken and never places
    // anyone, that poll times out, and a timeout exits 2 (BLOCKED = "fix the box").
    // **A broken allocator would have been reported as a slow machine.** exit 2 must
    // tell you where to look; it must never make a real red invisible.
    //
    // So the gate is now a PRECONDITION that is TRUE REGARDLESS OF WHETHER SPAWNING IS
    // CORRECT: the round has started, and the lobby has created every entity. Both are
    // done by the match/lobby code, not by the spawn allocator — a completely stacked
    // lobby still satisfies both. Where the players ENDED UP is then a POST-CONDITION,
    // and every way it can be wrong is an ASSERTION (exit 1, red), never a timeout.
    //
    //    box too slow      -> round never starts / entities never appear -> BLOCKED (2)
    //    allocator stacks  -> round starts, entities exist, positions collide -> RED (1)
    //    allocator crashes -> entities exist with no position               -> RED (1)
    //
    // And if the precondition times out while the page has THROWN, that is the code
    // failing, not the box: the caller turns it red. A silent box and a crashing game
    // do not get to look alike.
    const DEADLINE = 30000;
    const t0 = Date.now();
    for (;;) {
      // THE PRECONDITION IS "THE LOBBY SEATED EVERYONE", NOT "THE ROUND IS LIVE".
      //
      // I first gated on state.match.roundActive, and it hung — so I wrote here that it
      // "never fires in headless." THAT WAS FALSE, and I only found out by playing the game
      // (task 079): the hero-select overlay AUTO-LOCKS on a timer and the round starts on
      // its own at ~25 SECONDS, with no click, on any browser — the chain is setTimeout end
      // to end, so it fires even when the render loop is stone dead.
      //
      // My gate had a 30s deadline. I measured nine seconds and wrote "never."
      // "It never happens" is a claim about a DURATION, and I did not state mine.
      //
      // Gating on it would still be WRONG, but for the honest reason: this net does not
      // need a round at all, and waiting ~25s for one would be 25s of nothing.
      //
      // The right gate is entity creation, and it is the right one on the merits, not just
      // because it works: claimSpawn() is called DURING creation (modeFFA.js:812,
      // `var spawnPos = claimSpawn(entry.team || 0, {})`). So the moment an entity exists,
      // its spawn has already been claimed — the thing under test has RUN. And the lobby
      // creates entities whether or not the allocator is correct, so this stays
      // spawn-INDEPENDENT: a completely stacked lobby still satisfies it, and every way
      // placement can be wrong is still an assertion below, never a timeout.
      const s0 = window.getFFAState();
      const roundStarted = !!(s0 && s0.match && s0.match.roundActive);   // reported, not gated on
      const entities = (s0 && s0.players) ? Object.keys(s0.players).length : 0;
      if (entities >= total) break;
      if (Date.now() - t0 > DEADLINE) {
        return { preconditionTimedOut: true, roundStarted: roundStarted, entities: entities, expected: total };
      }
      await new Promise(r => setTimeout(r, 100));
    }

    const st = window.getFFAState();
    const out = [];
    const missingPosition = [];
    Object.keys(st.players).forEach(k => {
      const e = st.players[k];
      const p = (e && (e.entity || e.player)) || e;
      const id = (e && e.name) || k;
      if (p && p.position) {
        out.push({
          id: id,
          x: +p.position.x.toFixed(3),
          z: +p.position.z.toFixed(3),
          team: (e && e.team != null) ? e.team : (p.team != null ? p.team : null)
        });
      } else {
        // An entity that exists but was never given a position is a REAL failure of the
        // spawn code. It is an assertion, not a timeout.
        missingPosition.push(id);
      }
    });

    // The AUTHORED spawn points, straight from the map data — so we can tell a player
    // standing on a designed spawn from one the allocator improvised.
    const modeKey = mode || 'ffa';
    const authored = ((mapData.spawns && mapData.spawns[modeKey]) || []).map(s => ({
      x: +s.position[0].toFixed(3), z: +s.position[2].toFixed(3), team: s.team
    }));

    return {
      players: out,
      missingPosition: missingPosition,
      spawnPoints: authored,
      spawnCount: (st && st.spawnsFFA) ? st.spawnsFFA.length : -1,
      mapSpawnCount: authored.length
    };
  }, mapName, total, mode, teams);
}

/** Closest pair of players, so a stack shows up as 0.00m rather than as a vibe. */
function closestPair(players) {
  let best = Infinity, who = '';
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const d = Math.hypot(players[i].x - players[j].x, players[i].z - players[j].z);
      if (d < best) { best = d; who = players[i].id + ' / ' + players[j].id; }
    }
  }
  return { dist: best, who: who };
}

/**
 * A precondition timeout means "we never got to ask the question". WHY we never got to
 * ask decides whether this is a RED or a BLOCKED, and getting that wrong in either
 * direction is fatal:
 *   - call it BLOCKED when the game crashed  -> a real bug is laundered as a slow box
 *   - call it RED when the box was saturated -> eight agents "fix" correct code
 * The discriminator is whether the PAGE THREW. A slow box is silent; a broken game is not.
 */
function classifyTimeout(r, pageErrors, label) {
  const detail = label + ': entities=' + r.entities + '/' + r.expected +
    ' after 30s (roundActive=' + r.roundStarted + ', reported only)';
  if (pageErrors.length) {
    fail('THE GAME THREW while starting the match — ' + detail +
      '. This is a RED, not a slow box: ' + pageErrors[0]);
    return 'red';
  }
  return 'blocked';
}

(async () => {
  let started = null, browser = null;
  try {
    started = await startProvenServer();
    console.log('FFA spawn assignment — server on ' + started.port + ', serving this checkout (modeFFA.js verified on the wire)\n');

    // 120s launch deadline. Puppeteer's default is 30s, and on a box running ten agents
    // I measured load average 45 on 10 cores — at which point CHROME CANNOT BOOT in 30s
    // and the harness dies with "Timed out waiting for the WS endpoint URL" before a
    // single assertion of mine runs. That red says nothing whatsoever about the game.
    // A launch deadline is not a correctness property; starving it just manufactures
    // noise that looks like a finding.
    browser = await puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
      timeout: 120000
    });
    const page = await browser.newPage();

    // Anything the game shouts is evidence. Case B turns on whether failing to seat
    // everyone is LOUD or SILENT, so we have to be listening before it happens.
    const loud = [];
    page.on('pageerror', e => loud.push(String(e)));
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') loud.push(m.text()); });

    // THE DEADLINE YOU DID NOT WRITE. A bare page.goto()/waitForFunction()/launch() silently
    // inherits puppeteer's 30s default — a race deadline nobody chose, that no grep for a
    // number will ever find, and that fires as a plain throw on a loaded box. The reviewer
    // proved this against THIS net. Every deadline here is now explicit and generous.
    await page.goto('http://127.0.0.1:' + started.port,
      { waitUntil: 'networkidle2', timeout: 60000 });

    // Booting is a PRECONDITION, not a verdict — but "the game never defined startFFAHost"
    // has two very different causes and they must not be conflated:
    //   a script THREW and the module never registered  -> the GAME is broken   -> RED (1)
    //   the box was too slow to finish loading          -> the BOX is broken    -> BLOCKED (2)
    // The discriminator is the same one as everywhere else in this file: a slow box is
    // SILENT; a broken game is not. Without this, a game that fails to boot — the exact
    // frame-one crash that started this whole batch — would be filed as "the machine was busy".
    //
    // `polling` IS NOT OPTIONAL, AND THE DEFAULT IS A TRAP.
    // waitForFunction polls on requestAnimationFrame by DEFAULT. The browser puppeteer bundles
    // renders exactly ONE FRAME and then starves — measured on this box: 1 rAF callback in 3
    // seconds, WITH the swiftshader flag and a working WebGL context. So the default policy
    // evaluates the predicate ONCE, on frame one, and NEVER AGAIN.
    //
    // This line passed only because `startFFAHost` is already defined when the script tag
    // parses — the predicate was true on the one frame we got. It was never checking anything.
    // Had the game been a beat slower to register it, this would not have been slow and would
    // not have been racy: the predicate would simply NEVER HAVE BEEN RE-EVALUATED, and a 60s
    // false timeout would have been filed against a game that booted fine.
    //
    // An interval poll needs no compositor, so it cannot be starved by a dead one.
    try {
      await page.waitForFunction(() => typeof window.startFFAHost === 'function',
        { timeout: 60000, polling: 100 });
    } catch (e) {
      const threw = loud.filter(m => /error|exception|throw/i.test(m));
      if (threw.length) {
        fail('THE GAME NEVER BOOTED: window.startFFAHost was never defined and the page THREW. ' +
          'This is a RED — the game is broken, not the box: ' + threw[0]);
        throw new AssertionAlreadyRecorded();
      }
      throw e;   // silent failure to boot -> genuinely BLOCKED (exit 2)
    }

    // ── CASE A — enough spawns: nobody shares a point ────────────────────────────
    console.log('CASE A — ' + PLAYERS + ' players on ' + MAP + ' (needs >= ' + PLAYERS + ' spawns; task 060)');
    loud.length = 0;
    const a = await runMatch(page, MAP, PLAYERS, 'ffa', null);
    if (a.preconditionTimedOut) {
      if (classifyTimeout(a, loud.filter(m => /error|exception|throw/i.test(m)), 'CASE A') === 'blocked') {
        throw new Error('the lobby never seated all players and the page threw nothing. CASE A: ' +
          'entities=' + a.entities + '/' + a.expected + ' after 30s. If the box is BUSY this is load. ' +
          'IF THE BOX IS IDLE, THIS IS NOT LOAD — it is the harness, and it must be fixed rather than ' +
          're-run. BLOCKED (exit 2).');
      }
    } else {
      // Entities exist but the spawn code never gave them a position: a REAL failure,
      // asserted as one. This can no longer hide inside a timeout.
      if (a.missingPosition && a.missingPosition.length) {
        fail(a.missingPosition.length + ' player(s) were created but NEVER GIVEN A POSITION by the ' +
          'spawn code: ' + a.missingPosition.join(', ') + '. The lobby seated them; the allocator did not place them.');
      }
    }
    if (!a.preconditionTimedOut)

    if (a.players.length !== PLAYERS) {
      fail('expected ' + PLAYERS + ' players in the match, got ' + a.players.length);
    } else {
      const cp = closestPair(a.players);
      a.players.forEach(p => console.log('          ' + String(p.id).padEnd(20) + ' [' + p.x + ', ' + p.z + ']'));

      // THE HARD INVARIANT — the operator's bug itself. Never negotiable.
      if (cp.dist < MIN_SEPARATION) {
        fail('TWO PLAYERS SHARE A SPAWN: ' + cp.who + ' are ' + cp.dist.toFixed(2) +
          'm apart. This is the operator\'s bug, live.');
      } else {
        pass('no two players share a point (closest pair ' + cp.dist.toFixed(2) + 'm)');
      }

      // SPAWN QUALITY — a different defect, with a different owner, and the reason
      // 059 alone is not the whole fix.
      //
      // 059's allocator will not stack players: when it runs out of authored spawn
      // points it IMPROVISES a nearby clear position. That is the right failure mode
      // and it genuinely kills the crash-shaped bug. But an improvised position is not
      // a DESIGNED one — with 4 authored spawns and 8 players, half the lobby lands on
      // points nobody chose, and the closest pair comes in around 2.6m. Legal (they are
      // not inside each other) and awful (in a paintball match that is point-blank).
      // mapSchema itself calls anything under 8m a poor spread.
      //
      // So: assert that every player is standing ON an authored spawn. That is what the
      // 8-spawn map data (task 060) delivers and what no allocator can invent.
      const authored = (a.spawnPoints || []);
      const improvised = a.players.filter(p =>
        !authored.some(s => Math.hypot(p.x - s.x, p.z - s.z) < 1.0));

      if (a.mapSpawnCount >= PLAYERS && !improvised.length) {
        pass('all ' + PLAYERS + ' players on AUTHORED spawn points (closest pair ' +
          cp.dist.toFixed(2) + 'm)');
      } else if (cp.dist < MIN_SEPARATION) {
        // Players are stacked, so the allocator is not relocating anyone — it is still
        // wrapping the modulo. Do NOT describe this as an improvisation/spread problem;
        // on this tree it is the stacking bug, and the check above already named it.
        fail(MAP + ' authors only ' + a.mapSpawnCount + ' ffa spawns for a ' + PLAYERS +
          '-player lobby AND the allocator is placing players on top of each other rather ' +
          'than relocating them. Both halves are missing here: the assignment fix (059) and ' +
          'the 8-spawn map data (060).');
      } else {
        fail(MAP + ' authors only ' + a.mapSpawnCount + ' ffa spawns for a ' + PLAYERS +
          '-player lobby, so the allocator improvised ' + improvised.length +
          ' position(s) that no designer chose (closest pair ' + cp.dist.toFixed(2) + 'm). ' +
          'Players are not stacked — the allocator (059) guarantees that — but they are not on ' +
          'designed spawns either, and landing 2-3m from an enemy at round start is its own ' +
          'defect. This is the map DATA half: task 060 authors 8 spawns, 46.5m apart.');
      }
    }

    // ── CASE B — overflow: more players than spawns must be LOUD, never silent ────
    // This is the case that survives any amount of spawn authoring. Whatever the map
    // seats, a lobby one player bigger will wrap the modulo — so the engine has to
    // SAY SO rather than quietly put two people in the same place.
    //
    // Deliberately NOT coupled to how 059 signals it (throw / console.error / refuse
    // to start). The contract is observable: it may not stack players AND stay quiet.
    console.log('\nCASE B — overflow: ' + OVERFLOW_PLAYERS + ' players, map seats ' + (a.mapSpawnCount) + ' (task 059)');
    loud.length = 0;
    const b = await runMatch(page, MAP, OVERFLOW_PLAYERS, 'ffa', null);
    if (b.preconditionTimedOut) {
      if (classifyTimeout(b, loud.filter(m => /error|exception|throw/i.test(m)), 'CASE B') === 'blocked') {
        throw new Error('the overflow lobby never seated all players and the page threw nothing. ' +
          'CASE B: entities=' + b.entities + '/' + b.expected + '. If the box is idle this is the ' +
          'harness, not load. BLOCKED (exit 2).');
      }
    }
    // If the precondition timed out AND classifyTimeout already made it red, b.players is
    // undefined. Reading it here would throw a TypeError, the outer catch would call that
    // "infrastructure", and the RED WOULD BE LAUNDERED INTO A BLOCKED — the exact trap
    // worker-4 named, re-created by my own carelessness one line further down. Guard it.
    if (b.preconditionTimedOut) {
      console.log('          (overflow match never started; classified above)');
    } else {
    const bcp = closestPair(b.players);
    const stacked = b.players.length > 1 && bcp.dist < MIN_SEPARATION;
    const complained = loud.some(m => /spawn/i.test(m));

    console.log('          players: ' + b.players.length + ', closest pair: ' +
      (bcp.dist === Infinity ? 'n/a' : bcp.dist.toFixed(2) + 'm (' + bcp.who + ')') +
      ', engine complained about spawns: ' + (complained ? 'YES' : 'no'));

    if (stacked && !complained) {
      fail('OVERFLOW IS SILENT: ' + bcp.who + ' are ' + bcp.dist.toFixed(2) + 'm apart and the engine ' +
        'said NOTHING. More players than spawns must fail LOUDLY — a silent modulo wrap is exactly ' +
        'how the operator ended up watching players materialise inside each other.');
    } else if (stacked && complained) {
      fail('players are stacked (' + bcp.who + ', ' + bcp.dist.toFixed(2) + 'm) even though the engine ' +
        'complained. Warning about the bug is not the same as not shipping it.');
    } else {
      pass('overflow handled: no two players share a point' + (complained ? ' and the engine said so loudly' : ''));
    }
    }


    // ── CASE C — TDM. THE MODE NO TEST IN THIS REPO HAS EVER STARTED. ────────────
    //
    // `grep -rn "tdm"` across every harness and validate.js returned ZERO. Meanwhile
    // task 060 SHIPPED 8 TDM spawns each for Arena, Quadrants and Tower — and Tower is
    // TDM-ONLY, so it was played by no test at all. I authored that data and then left
    // the mode that consumes it unnetted, which is the exact "declared a hole and walked
    // away" that worker-1 and worker-3 both refused to do with theirs.
    //
    // It was never a CAN'T. It was a DIDN'T: startFFAHost already takes `mode`, and
    // ffaAddAISlot already takes a `team`. The instrument existed; I had not pointed it.
    //
    // TDM runs a DIFFERENT ASSIGNMENT PATH from FFA — spawns are filtered by team
    // (`spawnsFFA[i].team === team || === 0`). So none of the FFA greens above say
    // anything about it. The assertion that matters is not "are they distinct" but
    // "IS EVERY PLAYER ON THEIR OWN TEAM'S SPAWN" — because the failure mode of a broken
    // team filter is a player materialising on the ENEMY'S BACK LINE, and my data is
    // laid out precisely so that is detectable: team 1 sits at z<0, team 2 at z>0.
    console.log('\nCASE C — TDM 4v4 on ' + TDM_MAP + ' (the mode ZERO nets have ever started)');
    loud.length = 0;
    const TEAMS = [1, 1, 1, 1, 2, 2, 2, 2];      // human + 7 bots = 4v4
    const c = await runMatch(page, TDM_MAP, 8, 'tdm', TEAMS);

    if (c.preconditionTimedOut) {
      if (classifyTimeout(c, loud.filter(m => /error|exception|throw/i.test(m)), 'CASE C') === 'blocked') {
        throw new Error('the TDM lobby never seated all players and the page threw nothing. CASE C: ' +
          'entities=' + c.entities + '/' + c.expected + '. If the box is idle this is the harness, ' +
          'not load. BLOCKED (exit 2).');
      }
    } else {
      const authoredTdm = c.spawnPoints || [];
      c.players.forEach(p => console.log('          ' + String(p.id).padEnd(20) +
        ' team ' + p.team + ' at [' + p.x + ', ' + p.z + ']'));

      const ccp = closestPair(c.players);
      if (ccp.dist < MIN_SEPARATION) {
        fail('TDM: two players share a point — ' + ccp.who + ' are ' + ccp.dist.toFixed(2) + 'm apart.');
      } else {
        pass('TDM: no two players share a point (closest pair ' + ccp.dist.toFixed(2) + 'm)');
      }

      // THE TEAM FILTER — the path this data actually feeds, netted for the first time.
      const wrongSide = [];
      c.players.forEach(p => {
        const spawn = authoredTdm.find(sp => Math.hypot(p.x - sp.x, p.z - sp.z) < 1.0);
        if (!spawn) { wrongSide.push(p.id + ' (team ' + p.team + ') is on NO authored TDM spawn'); return; }
        if (spawn.team !== 0 && p.team != null && spawn.team !== p.team) {
          wrongSide.push(p.id + ' is team ' + p.team + ' but spawned on a TEAM ' + spawn.team +
            ' spawn at [' + spawn.x + ', ' + spawn.z + ']');
        }
      });
      if (wrongSide.length) {
        fail('TDM TEAM FILTER IS BROKEN — ' + wrongSide.length + ' player(s) spawned on the wrong ' +
          'team\'s line: ' + wrongSide.join('; ') + '. A player materialising on the ENEMY back line ' +
          'is the failure mode this data was laid out to expose.');
      } else {
        pass('TDM: every player on their OWN team\'s authored spawn (team filter holds)');
      }
    }

    console.log('\n' + (failures === 0 ? 'PASS' : 'FAIL') + ' — ' + failures + ' failure(s)');
  } catch (err) {
    // COULD NOT FINISH is not the same fact as GOT THE WRONG ANSWER, and collapsing them
    // is what makes a suite cry wolf.
    //
    // Every assertion in this file is about WHERE PLAYERS ENDED UP — deterministic given
    // the game state. Load cannot move a spawn point. What load CAN do is stop the browser
    // booting or the server listening, and on this box I have watched exactly that: at load
    // 45, Chrome could not start in 30s and the harness died before a single assertion ran.
    //
    // If that exits 1, it is indistinguishable from "the game stacks players" — and a runner
    // that reports a saturated machine as a game regression teaches everyone to re-run until
    // green, which is the precise habit that lets a REAL red get shrugged off.
    //
    // So infrastructure failure exits 2. It is still a HARD failure — never a skip, never a
    // pass — but it is a DIFFERENT hard failure, and a runner can say "the box was too
    // loaded" instead of "the spawn allocator is broken."
    if (err instanceof AssertionAlreadyRecorded) {
      // Already counted as a red. Do NOT touch infraFailure — that would launder it to exit 2.
      console.error('\n(unwound after a recorded assertion failure — reporting as RED)');
      console.log('\n' + 'FAIL' + ' — ' + failures + ' failure(s)');
      if (browser) await browser.close();
      if (started && started.server) started.server.kill();
      process.exit(1);
    }
    infraFailure = true;
    console.error('\nHARNESS COULD NOT COMPLETE (exit 2 — infrastructure, NOT an assertion failure).');
    console.error('  ' + err.message);
    console.error('  This says nothing about the game. Check machine load, then re-run.');
  } finally {
    if (browser) await browser.close();
    if (started && started.server) started.server.kill();
  }
  // 0 = every assertion passed. 1 = an assertion FAILED (a real red about the game).
  // 2 = we never got to ask (browser/server/timeout). Distinct on purpose.
  if (infraFailure) process.exit(2);
  process.exit(failures === 0 ? 0 : 1);
})();
