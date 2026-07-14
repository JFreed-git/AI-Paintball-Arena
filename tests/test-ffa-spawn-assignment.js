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
const PLAYERS = 8;            // case A: a full lobby
const OVERFLOW_PLAYERS = 9;   // case B: one more player than the map can seat
const MIN_SEPARATION = 2.0;   // closer than this and players are inside one another

let failures = 0;
let infraFailure = false;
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
async function runMatch(page, mapName, total) {
  return page.evaluate(async (mapName, total) => {
    const mapData = await window.fetchMapData(mapName);

    window.ffaClearAISlots();
    const heroes = ['marksman', 'brawler', 'mage', 'slicer'];
    const aiConfigs = [];
    for (let i = 0; i < total - 1; i++) {
      window.ffaAddAISlot(heroes[i % heroes.length], 'Medium', 0);
      aiConfigs.push({ hero: heroes[i % heroes.length], difficulty: 'Medium', team: 0 });
    }

    window.startFFAHost('spawn-assignment-test', {
      mapName: mapName, mapData: mapData, mode: 'ffa',
      maxPlayers: total, aiConfigs: aiConfigs, killLimit: 99, rounds: 1
    });

    // WAIT FOR THE PLAYERS, NOT FOR A CLOCK.
    //
    // This used to be `setTimeout(6000)` — "six seconds is surely enough for everyone
    // to spawn." That is a TIMER STANDING IN FOR THE THING WE NEED, which is the exact
    // defect worker-2 root-caused inside validate.js (it waited on `trainingRangeActive`,
    // a flag that goes true BEFORE the player entity exists, and lost the race ~half the
    // time). A fixed sleep is the same mistake with a worse excuse: it is a proxy that is
    // not even correlated with readiness, only with the wall clock.
    //
    // It matters here for a reason I measured rather than guessed: this crew runs ~10
    // agents on a 10-core box and I have seen load average 37. Under that starvation a
    // 6s sleep is not generous, it is a coin — and a spawn test that false-REDs under
    // load would teach whoever runs it to re-run until green, which is precisely the
    // habit that lets a real red get shrugged off.
    //
    // So: poll for the actual post-condition — every expected player exists AND has a
    // position — and only give up after a deadline generous enough to survive a busy
    // machine. Timing out is a HARD failure with a real cause, never a silent pass.
    const DEADLINE = 30000;
    const t0 = Date.now();
    let st = null;
    for (;;) {
      st = window.getFFAState();
      const placed = (st && st.players)
        ? Object.keys(st.players).filter(k => {
            const e = st.players[k];
            const p = (e && (e.entity || e.player)) || e;
            return p && p.position;
          }).length
        : 0;
      if (placed >= total) break;
      if (Date.now() - t0 > DEADLINE) {
        return { timedOut: true, placed: placed, expected: total };
      }
      await new Promise(r => setTimeout(r, 100));
    }
    const out = [];
    if (st && st.players) {
      Object.keys(st.players).forEach(k => {
        const e = st.players[k];
        const p = (e && (e.entity || e.player)) || e;
        if (p && p.position) {
          out.push({ id: e.name || k, x: +p.position.x.toFixed(3), z: +p.position.z.toFixed(3) });
        }
      });
    }
    // The AUTHORED spawn points, straight from the map data — so we can tell a player
    // standing on a designed spawn from one the allocator improvised.
    const authored = ((mapData.spawns && mapData.spawns.ffa) || []).map(s => ({
      x: +s.position[0].toFixed(3), z: +s.position[2].toFixed(3)
    }));

    return {
      players: out,
      spawnPoints: authored,
      spawnCount: (st && st.spawnsFFA) ? st.spawnsFFA.length : -1,
      mapSpawnCount: authored.length
    };
  }, mapName, total);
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

    await page.goto('http://127.0.0.1:' + started.port, { waitUntil: 'networkidle2' });
    await page.waitForFunction(() => typeof window.startFFAHost === 'function', { timeout: 20000 });

    // ── CASE A — enough spawns: nobody shares a point ────────────────────────────
    console.log('CASE A — ' + PLAYERS + ' players on ' + MAP + ' (needs >= ' + PLAYERS + ' spawns; task 060)');
    loud.length = 0;
    const a = await runMatch(page, MAP, PLAYERS);
    if (a.timedOut) {
      throw new Error('only ' + a.placed + ' of ' + a.expected + ' players were placed within 30s. ' +
        'Either the match never started, or the box is too loaded to seat them — check the load average ' +
        'before believing this is a game bug. This is a HARD failure: the test refuses to report on a ' +
        'match that never fully started.');
    }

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
    const b = await runMatch(page, MAP, OVERFLOW_PLAYERS);
    if (b.timedOut) {
      // Case B EXPECTS the engine to struggle to seat everyone — but "could not seat
      // them" must still mean "the allocator refused", not "the box was too slow".
      // Refusing to distinguish those would make this the flaky net I just warned
      // the crew about.
      throw new Error('only ' + b.placed + ' of ' + b.expected + ' players were placed within 30s in the ' +
        'overflow case. That is not the same as the allocator refusing to seat them — it is the harness ' +
        'failing to observe. Check machine load before reading this as a game bug.');
    }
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
