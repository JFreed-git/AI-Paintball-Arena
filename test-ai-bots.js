/**
 * test-ai-bots.js — integration test for the task-061 AI/bot fixes.
 *
 * Boots the real game headless and exercises the actual TrainingBot / AIOpponent
 * classes (real THREE, Player, Weapon) to prove the four game-breaking bugs are fixed:
 *   C5 — training bots respawn after death
 *   H3 — a bot's shot collides against ALL living targets, damage attributed to the
 *        entity actually struck; a dead target is excluded; 1v1 fallback intact
 *   H5 — path takes the final leg (no oscillation) even when start & goal share a wp
 *   H4 — a wedged patrol bot strafes around the obstacle instead of grinding forever
 *
 * Run: node test-ai-bots.js   (needs node_modules present, like validate.js tier2)
 * Exits 0 on all-pass, 1 on any failure (loud red — no silent skips).
 */
const { spawn } = require('child_process');
const net = require('net');
const path = require('path');
const REPO = __dirname;
const NODE = process.execPath;

function findFreePort() {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
}
function startServer(port) {
  return new Promise((res, rej) => {
    const child = spawn(NODE, ['server.js'], { cwd: REPO, env: Object.assign({}, process.env, { PORT: String(port) }) });
    let settled = false;
    child.stdout.on('data', (d) => { if (!settled && d.toString().indexOf('listening') !== -1) { settled = true; res(child); } });
    child.stderr.on('data', (d) => process.stderr.write('[srv] ' + d));
    setTimeout(() => { if (!settled) rej(new Error('server start timeout')); }, 8000);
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
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=swiftshader'] });
  let results;
  try {
    const page = await browser.newPage();
    await page.goto('http://localhost:' + port, { waitUntil: 'networkidle2', timeout: 15000 });
    // polling: explicit. Puppeteer's DEFAULT is 'raf' — and on a browser whose game loop is dead
    // rAF never fires, so the predicate is never RE-EVALUATED and this hangs to its timeout,
    // producing a false red that looks exactly like a broken game.
    await page.waitForFunction('typeof window.TrainingBot === "function" && typeof window.AIOpponent === "function" && typeof window.Player === "function"', { timeout: 8000, polling: 100 });

    results = await page.evaluate(() => {
      const out = {};
      const V = (x, y, z) => new THREE.Vector3(x, y, z);

      // C5 — training bot respawns after its Player dies.
      try {
        const bot = new TrainingBot({ patrolPath: [V(-5, 0, 0), V(5, 0, 0)], arena: { colliders: [], solids: [], waypoints: [] }, heroId: 'marksman', maxHealth: 60 });
        bot.player.takeDamage(9999);
        const dead = !bot.player.alive;
        for (let i = 0; i < 5; i++) bot.update(1 / 60, V(0, 0, 0));
        const armed = bot.alive === false && bot._respawnTimer > 0;
        for (let i = 0; i < 220; i++) bot.update(1 / 60, V(0, 0, 0));
        out.c5 = { deadAfterDamage: dead, armedRespawn: armed, respawnedAlive: bot.alive === true, healthRestored: bot.player.health === bot.player.maxHealth };
        bot.destroy();
      } catch (e) { out.c5 = { error: String(e && e.message || e) }; }

      // H4 — wedged patrol bot rounds a wall on the patrol line.
      try {
        const box3 = new THREE.Box3(V(-1.5, -10, -1.5), V(1.5, 10, 1.5));
        const wall = new THREE.Mesh(new THREE.BoxGeometry(3, 20, 3), new THREE.MeshBasicMaterial());
        wall.position.set(0, 0, 0); wall.updateMatrixWorld(true);
        const bot = new TrainingBot({ patrolPath: [V(-6, 0, 0), V(6, 0, 0)], arena: { colliders: [box3], solids: [wall], waypoints: [] }, heroId: 'marksman' });
        bot.player.position.set(-2.2, bot.player.position.y, 0);
        let engaged = false;
        for (let i = 0; i < 240; i++) { bot.update(1 / 60, V(0, 0, 0)); if (bot._avoidTimer > 0) engaged = true; }
        const ex = bot.player.position.x, ez = bot.player.position.z;
        out.h4 = { engagedAvoid: engaged, escaped: (ex > 1.6) || (Math.abs(ez) > 1.6) };
        bot.destroy();
      } catch (e) { out.h4 = { error: String(e && e.message || e) }; }

      // H5 — path takes the final leg; no-graph heads to the target.
      try {
        const ai = new AIOpponent({ difficulty: 'Easy', arena: { colliders: [], solids: [], waypoints: [V(0, 0, 0), V(10, 0, 0)] }, spawn: { x: 0.3, z: 0.2 } });
        const target = V(1.0, 0, 0.5);
        ai._computePathToPosition(target);
        const p = ai._currentPath, last = p[p.length - 1];
        const ai2 = new AIOpponent({ difficulty: 'Easy', arena: { colliders: [], solids: [], waypoints: [] }, spawn: { x: 0, z: 0 } });
        ai2._computePathToPosition(V(7, 0, 7));
        out.h5 = { endsAtTarget: !!last && Math.abs(last.x - target.x) < 1e-6 && Math.abs(last.z - target.z) < 1e-6, nonEmpty: p.length >= 1, noGraphHeadsToTarget: ai2._currentPath.length === 1 && Math.abs(ai2._currentPath[0].x - 7) < 1e-6 };
      } catch (e) { out.h5 = { error: String(e && e.message || e) }; }

      // H3 — shot collides against all living targets + correct attribution.
      try {
        const ai = new AIOpponent({ difficulty: 'Hard', arena: { colliders: [], solids: [], waypoints: [V(0, 0, 0)] }, spawn: { x: 0, z: 0 } });
        const mk = (id) => ({ id, alive: true, getHitSegments: () => [{ id, kind: 'box' }] });
        const e1 = mk('a'), e2 = mk('b'), e3 = mk('c');
        ai.setTargets([{ position: V(5, 0, 0), entity: e1, alive: true }, { position: V(6, 0, 0), entity: e2, alive: true }, { position: V(7, 0, 0), entity: e3, alive: true }]);
        const ctx = { playerPos: V(5, 0, 0), playerSegments: e1.getHitSegments(), playerEntity: e1 };
        const hit = ai._buildHitTargets(ctx);
        e2.alive = false;
        ai.setTargets([]);
        out.h3 = {
          allThreeTargets: hit.entities.length === 3 && hit.entities.indexOf(e1) >= 0 && hit.entities.indexOf(e2) >= 0 && hit.entities.indexOf(e3) >= 0,
          carryEntity: hit.targets.every(t => !!t.entity),
          resolvesStruck: ai._resolveHitEntity({ entity: e3 }, ctx) === e3,
          deadExcluded: ai._buildHitTargets({ playerPos: V(5, 0, 0), playerSegments: e1.getHitSegments(), playerEntity: e1 }).targets.length === 1, // multi cleared → 1v1 fallback
        };
        // Re-set with a dead middle target to prove per-entity alive filtering.
        ai.setTargets([{ position: V(5, 0, 0), entity: e1, alive: true }, { position: V(6, 0, 0), entity: e2, alive: true }, { position: V(7, 0, 0), entity: e3, alive: true }]);
        out.h3.deadTargetFiltered = ai._buildHitTargets(ctx).entities.indexOf(e2) === -1;
      } catch (e) { out.h3 = { error: String(e && e.message || e) }; }

      return out;
    });
  } finally {
    await browser.close();
    try { server.kill('SIGKILL'); } catch (e) {}
  }

  // Assertions — every expected condition must hold, else loud red + exit 1.
  const checks = [
    ['C5 dead after damage', results.c5 && results.c5.deadAfterDamage === true],
    ['C5 armed respawn', results.c5 && results.c5.armedRespawn === true],
    ['C5 respawned alive', results.c5 && results.c5.respawnedAlive === true],
    ['C5 health restored', results.c5 && results.c5.healthRestored === true],
    ['H4 stuck-recovery engaged', results.h4 && results.h4.engagedAvoid === true],
    ['H4 escaped the wall', results.h4 && results.h4.escaped === true],
    ['H5 path ends at target', results.h5 && results.h5.endsAtTarget === true],
    ['H5 no-graph heads to target', results.h5 && results.h5.noGraphHeadsToTarget === true],
    ['H3 all three targets collided', results.h3 && results.h3.allThreeTargets === true],
    ['H3 targets carry entity', results.h3 && results.h3.carryEntity === true],
    ['H3 resolves struck entity', results.h3 && results.h3.resolvesStruck === true],
    ['H3 1v1 fallback', results.h3 && results.h3.deadExcluded === true],
    ['H3 dead target filtered', results.h3 && results.h3.deadTargetFiltered === true],
  ];
  let failed = 0;
  for (const [name, ok] of checks) { console.log((ok ? '  ok   ' : '  FAIL ') + name); if (!ok) failed++; }

  // ── Declarations, EMITTED FROM THE RUN (never typed) ───────────────────────────────────────────
  // NEEDS_GAME_LOOP=false is MEASURED, not assumed: this net constructs the AI/bot objects and steps
  // them with its OWN update(dt) calls. It references requestAnimationFrame/lastTs zero times, so its
  // verdict is true even on a browser whose rAF is stone dead — and the runner's BLOCKED triage needs
  // to know that, or it will blame the box for a precondition that genuinely failed (Standard 60).
// All four axes EMPTY, and the empty brackets ARE the finding (Standard 46): this net unit-drives the
// AI classes in-page — it exercises no game mode, no hero, no map, and no network role. An honest zero
// is louder than a flattering list, because it makes the aggregator report those axes as untouched.
  // NET is derived from the `checks` array itself: delete a check and this line SHRINKS. A typed list
  // would go on claiming coverage the run no longer has (Standard 51).
  const __slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  console.log('NEEDS_GAME_LOOP=false');
  console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + checks.map(([t]) => __slug(t)).join(',') + ']');
  console.log(failed === 0 ? '\ntest-ai-bots: ALL ' + checks.length + ' PASS' : '\ntest-ai-bots: ' + failed + ' FAILED');
  if (failed > 0) { console.log(JSON.stringify(results, null, 2)); process.exit(1); }
})().catch((e) => {
  // exit 2 = COULD NOT RUN (infrastructure), never exit 1 (an assertion failed). A harness that
  // reds on its own crash tells you the GAME is broken when the truth is that the HARNESS never
  // reached an assertion. exit 2 still FAILS the run — it is the loudest result, not a skip.
  console.error('test-ai-bots HARNESS ERROR (could not run):', e);
  process.exit(2);
});
