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
 * Every check FAILS on the pre-fix build. That is the point of it.
 * (Crew standard: a weak assertion is worse than no assertion — it certifies the bug
 * as fixed. So these measure real distances, not "did it return something".)
 *
 * Usage: /opt/homebrew/bin/node server.js   (in another shell)
 *        /opt/homebrew/bin/node test-ffa-spawns.js
 */

const puppeteer = require('puppeteer');

const URL = 'http://localhost:3000';
const RESULTS = [];

// Two players closer than this at spawn are, for practical purposes, inside each other.
const MIN_SEPARATION = 2.0;

function log(m) { console.log(`[${new Date().toISOString().slice(11, 23)}] ${m}`); }
function pass(t, d) { RESULTS.push({ t, ok: true }); log(`  PASS: ${t}${d ? ' — ' + d : ''}`); }
function fail(t, d) { RESULTS.push({ t, ok: false }); log(`  FAIL: ${t}${d ? ' — ' + d : ''}`); }
function check(c, t, d) { c ? pass(t, d) : fail(t, d); }

async function boot(page) {
  await page.goto(URL, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof window.startFFAHost === 'function');
}

async function main() {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  page.on('pageerror', (e) => log('  PAGE_ERROR: ' + e.message));
  await boot(page);
  log('Page loaded.');

  // 8 players (1 human + 7 bots) on the default map, which ships with few spawn points —
  // exactly the operator's scenario.
  const snap = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    window.alert = function () {};
    // 7 bots + the local human = 8 players. The default map ships with far fewer spawn
    // points than that, which is exactly the operator's scenario.
    const aiConfigs = [];
    for (let i = 0; i < 7; i++) {
      aiConfigs.push({ heroId: 'marksman', difficulty: 'Medium', name: '[AI] Bot ' + (i + 1) });
    }
    window.startFFAHost('SPAWNTEST', { mapName: '__default__', killLimit: 5, aiConfigs }, null);
    await sleep(2500);

    const st = window.getFFAState && window.getFFAState();
    if (!st) return { error: 'no FFA state' };

    const players = Object.keys(st.players).map((id) => {
      const e = st.players[id].entity;
      return { id, pos: e && e.position ? { x: e.position.x, y: e.position.y, z: e.position.z } : null };
    }).filter((p) => p.pos);

    // Arena colliders (THREE.Box3) — for the "inside geometry" check.
    const boxes = (st.arena && st.arena.colliders ? st.arena.colliders : []).map((b) => ({
      min: { x: b.min.x, y: b.min.y, z: b.min.z },
      max: { x: b.max.x, y: b.max.y, z: b.max.z }
    }));

    const spawnCount = (st.spawnsFFA || []).length;
    return { players, boxes, spawnCount };
  });

  if (snap.error) { fail('FFA state available', snap.error); process.exit(1); }

  log(`Players: ${snap.players.length}, spawn points on map: ${snap.spawnCount}, colliders: ${snap.boxes.length}`);
  check(snap.players.length >= 6, 'Scenario: enough players to exceed spawn count',
    `${snap.players.length} players vs ${snap.spawnCount} spawns` +
    (snap.players.length > snap.spawnCount ? '  <-- players EXCEED spawns, the failing case' : ''));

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

  // --- nobody inside world geometry
  const R = 0.3, H = 1.7;
  const inside = snap.players.filter((p) =>
    snap.boxes.some((b) =>
      p.pos.x > b.min.x - R && p.pos.x < b.max.x + R &&
      p.pos.z > b.min.z - R && p.pos.z < b.max.z + R &&
      p.pos.y < b.max.y && p.pos.y + H > b.min.y));
  check(inside.length === 0, 'Spawns: nobody spawned inside world geometry',
    inside.length ? `${inside.length} player(s) inside a collider: ${inside.map((p) => p.id).join(', ')}` : 'all clear');

  // --- respawn must not drop a player on top of a living one
  const rs = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const st = window.getFFAState();
    const ids = Object.keys(st.players);
    const victim = ids[1];                       // kill a bot and let it respawn
    const e = st.players[victim].entity;
    e.alive = false;
    st.players[victim].alive = false;
    st.players[victim].respawnAt = performance.now() + 50;
    await sleep(1800);                            // let the respawn fire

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
    const respawned = !!after.players[victim].alive;
    window.stopFFAInternal();
    return { respawned, nearest };
  });

  check(rs.respawned, 'Respawn: player actually respawned (guards a false pass)');
  check(rs.respawned && rs.nearest >= MIN_SEPARATION,
    'Respawn: not dropped on top of a living player',
    `nearest living player ${rs.nearest === Infinity ? 'n/a' : rs.nearest.toFixed(2) + 'm'} away; need >= ${MIN_SEPARATION}m`);

  await browser.close();

  const failed = RESULTS.filter((r) => !r.ok);
  log('');
  log(`Total: ${RESULTS.length} | ${RESULTS.length - failed.length} passed | ${failed.length} failed`);
  if (failed.length) { failed.forEach((f) => log(`  - ${f.t}`)); process.exit(1); }
  log('ALL SPAWN CHECKS PASSED');
}

main().catch((e) => { console.error(e); process.exit(1); });
