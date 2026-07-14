/**
 * test-ai-nav.js — integration test for the task-062 AI nav-graph traversability fix.
 *
 * Boots the real game headless and checks AIOpponent's waypoint graph against the
 * operator's complaint ("bots run in circles below elevated players"):
 *   - REAL Arena.json: false cliff-edges are removed, ramps stay traversable, the
 *     walkable floor stays fully connected, and only genuine sheer perches are
 *     unreachable on foot (no ramp false-negatives).
 *   - Synthetic cliff (elevated target, bot below, no ramp): the up-edge is refused,
 *     A* is empty, and the bot repositions to a vantage instead of beelining under it.
 *
 * Run: node test-ai-nav.js   (needs node_modules present, like validate.js tier2)
 * Exits 0 on all-pass, 1 on any failure (loud red — no silent skips).
 */
const { spawn } = require('child_process');
const net = require('net');
const path = require('path');
const REPO = __dirname;
const NODE = process.execPath;
// One env-overridable BACKSTOP for every wall-clock deadline (server-start, launch,
// protocol, navigation, waitForFunction). Generous by design: a loaded box must DELAY a
// legitimate start, never fail it. A breach is infrastructure (exit 2), never a red (exit 1).
const T = Number(process.env.HARNESS_TIMEOUT_MS || 180000);

function findFreePort() {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
}
function startServer(port) {
  return new Promise((res, rej) => {
    const child = spawn(NODE, ['server.js'], { cwd: REPO, env: Object.assign({}, process.env, { PORT: String(port) }) });
    let settled = false;
    child.stdout.on('data', (d) => { if (!settled && d.toString().indexOf('listening') !== -1) { settled = true; res(child); } });
    child.stderr.on('data', (d) => process.stderr.write('[srv] ' + d));
    setTimeout(() => { if (!settled) rej(new Error('server start timeout')); }, T);
  });
}
function loadPuppeteer() {
  try { return require('puppeteer'); }
  catch (e) { return require(path.join(REPO, 'node_modules', 'puppeteer')); }
}

(async () => {
  const puppeteer = loadPuppeteer();
  const port = await findFreePort();
  const server = await startServer(port);
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=swiftshader'], timeout: T, protocolTimeout: T });
  let out;
  try {
    const page = await browser.newPage();
    await page.goto('http://localhost:' + port, { waitUntil: 'networkidle2', timeout: T });
    await page.waitForFunction('typeof window.AIOpponent === "function" && typeof window.getGroundHeight === "function" && typeof window.buildArenaFromMap === "function"', { timeout: T });

    out = await page.evaluate(async () => {
      const res = {};
      const V = (x, y, z) => new THREE.Vector3(x, y, z);

      // Scenario R — REAL Arena.json: ramps traversable, cliffs pruned, floor connected.
      try {
        const map = await fetch('/api/maps/Arena').then(r => r.json());
        const arena = window.buildArenaFromMap(map, 'ffa');
        const ai = new AIOpponent({ difficulty: 'Easy', arena, spawn: { x: 0, z: 0 } });
        const wps = ai.waypoints, g = ai._waypointGraph, n = wps.length;
        const edgeCount = g.reduce((a, r) => a + r.length, 0);
        const pathSolids = arena.solids.filter(m => { const o = m.userData && m.userData.mapObj; return !o || (o.type !== 'ramp' && o.type !== 'wedge'); });
        let baseEdges = 0;
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
          if (wps[i].distanceTo(wps[j]) > 40) continue;
          if (!hasBlockingBetween(V(wps[i].x, wps[i].y + 1, wps[i].z), V(wps[j].x, wps[j].y + 1, wps[j].z), pathSolids)) baseEdges += 2;
        }
        const startIdx = ai._findNearestWaypointIndex(V(0, GROUND_Y, 0));
        const reach = ai._reachableSet(startIdx);
        let reachCount = 0, groundUnreach = 0;
        for (let i = 0; i < n; i++) { if (reach[i]) reachCount++; else if (wps[i].y < GROUND_Y + 1) groundUnreach++; }
        let upRampEdges = 0;
        for (let i = 0; i < n; i++) for (const e of g[i]) if (wps[e.neighbor].y - wps[i].y > MAX_STEP_HEIGHT + 0.1) upRampEdges++;
        res.realArena = {
          waypointCount: n, edgeCount, baselineEdgeCount: baseEdges,
          removedByTraversability: baseEdges - edgeCount,
          reachableFraction: reachCount / n, upRampEdges, groundLevelUnreachable: groundUnreach,
        };
      } catch (e) { res.realArena = { error: String(e && e.message || e) }; }

      // Scenario B — sheer cliff: no false up-edge, bot repositions (no beeline).
      try {
        const GY = GROUND_Y, platTop = 6;
        const ground = new THREE.Mesh(new THREE.BoxGeometry(120, 2, 120), new THREE.MeshBasicMaterial());
        ground.position.set(0, GY - 1, 0); ground.updateMatrixWorld(true);
        const platform = new THREE.Mesh(new THREE.BoxGeometry(8, platTop, 8), new THREE.MeshBasicMaterial());
        platform.position.set(10, GY + platTop / 2, 0); platform.updateMatrixWorld(true);
        const ai = new AIOpponent({ difficulty: 'Easy', arena: { colliders: [], solids: [ground, platform], waypoints: [] }, spawn: { x: -10, z: 0 } });
        ai.waypoints = [V(4, GY, 0), V(6.5, GY + platTop, 0)];
        ai._waypointGraph = ai._buildWaypointGraph();
        const upEdge = ai._waypointGraph[0].some(e => e.neighbor === 1);
        const astarUp = ai._astar(0, 1);
        ai.player.position.set(4, GY, 0);
        ai._computePathToPosition(V(6.5, GY + platTop, 0));
        const p = ai._currentPath, lastY = p.length ? p[p.length - 1].y : null;
        res.cliff = {
          upEdgeRefused: upEdge === false,
          astarUpEmpty: astarUp.length === 0,
          didNotBeeline: p.length === 0 || Math.abs(lastY - (GY + platTop)) > 1.0,
        };
      } catch (e) { res.cliff = { error: String(e && e.message || e) }; }

      // Scenario C — flat map still fully connected (no regression).
      try {
        const ground = new THREE.Mesh(new THREE.BoxGeometry(120, 2, 120), new THREE.MeshBasicMaterial());
        ground.position.set(0, GROUND_Y - 1, 0); ground.updateMatrixWorld(true);
        const ai = new AIOpponent({ difficulty: 'Easy', arena: { colliders: [], solids: [ground], waypoints: [] }, spawn: { x: 0, z: 0 } });
        ai.waypoints = [V(-6, GROUND_Y, 0), V(0, GROUND_Y, 0), V(6, GROUND_Y, 0), V(0, GROUND_Y, 6)];
        ai._waypointGraph = ai._buildWaypointGraph();
        res.flat = { reachableAcross: ai._astar(0, 2).length > 0 };
      } catch (e) { res.flat = { error: String(e && e.message || e) }; }

      return res;
    });
  } finally {
    await browser.close();
    try { server.kill('SIGKILL'); } catch (e) {}
  }

  const r = out.realArena || {}, c = out.cliff || {}, f = out.flat || {};
  const checks = [
    ['realArena: false cliff-edges removed', r.removedByTraversability > 0],
    ['realArena: ramp climbs kept (up-ramp edges)', r.upRampEdges > 0],
    ['realArena: floor fully connected (0 ground stranded)', r.groundLevelUnreachable === 0],
    ['realArena: most waypoints reachable on foot (>=0.85)', r.reachableFraction >= 0.85],
    ['cliff: up-edge refused', c.upEdgeRefused === true],
    ['cliff: A* to elevated target empty', c.astarUpEmpty === true],
    ['cliff: bot repositions, no beeline', c.didNotBeeline === true],
    ['flat: still fully connected', f.reachableAcross === true],
  ];
  let failed = 0;
  for (const [name, ok] of checks) { console.log((ok ? '  ok   ' : '  FAIL ') + name); if (!ok) failed++; }
  console.log('  (realArena: ' + JSON.stringify(r) + ')');
  console.log(failed === 0 ? '\ntest-ai-nav: ALL ' + checks.length + ' PASS' : '\ntest-ai-nav: ' + failed + ' FAILED');
  // COVERAGE declaration (worker-8's 070 aggregator format). Printed after the verdict. Subject =
  // the nav GRAPH is right (structure/reachability vs Arena.json), NOT that the bot PLAYS right at
  // runtime. MODES=[none] (below the mode layer); MAPS=[Arena] real + synthetic cliff/flat.
  console.log('COVERAGE MODES=[none] ROLES=[host] HEROES=[none] MAPS=[Arena,synthetic-cliff,synthetic-flat] NET=[navgraph-prune-cliffs,navgraph-keep-ramps,floor-connected,reachability,cliff-no-upedge,cliff-astar-empty,cliff-no-beeline,flat-connected]');
  if (failed > 0) { console.log(JSON.stringify(out, null, 2)); process.exit(1); }
})().catch((e) => {
  // INFRASTRUCTURE failure (server/Chrome/page never came up, or a deadline breached) — the
  // harness could not ask the question. Exit 2, NEVER 1: a loaded box must not be able to
  // counterfeit a red. A real bug fails as an exit-1 assertion INSIDE page.evaluate, above.
  console.error('\n\x1b[31mINFRASTRUCTURE (not an assertion)\x1b[0m: test-ai-nav could not run: ' + (e && e.message || e));
  process.exit(2);
});
