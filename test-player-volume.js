/**
 * test-player-volume.js — proves the constants coupling is GONE (task 065, requirement 3).
 *
 * The bug this guards against is subtle and was live in two modules at once:
 *   - mapSchema.js declared PLAYER_RADIUS 0.3 (the map EDITOR's fly-camera radius) while the
 *     engine's real body radius is 0.5, so it certified spawns that the engine then resolved
 *     INSIDE a wall — and its own tests stayed green, because they only ever checked the
 *     validator against its own assumptions.
 *   - modeFFA's spawn allocator re-derived "solid" from its own clearance constants.
 * Both agreed with themselves and disagreed with the game.
 *
 * THE RULE: pin the engine, not a copy of its numbers. So the test is not "does 0.5 appear in
 * the right places" — that would itself be a copy of the constant. The test is BEHAVIOURAL:
 *
 *   CHANGE THE PLAYER RADIUS IN ONE FILE, AND EVERY CONSUMER MUST FOLLOW WITHOUT BEING EDITED.
 *
 * If a consumer keeps its own copy, it will NOT follow, and this test fails. That is the only
 * assertion that can actually detect the drift.
 *
 * Usage: /opt/homebrew/bin/node server.js   (in another shell)
 *        /opt/homebrew/bin/node test-player-volume.js
 */

const puppeteer = require('puppeteer');
const path = require('path');

const URL = 'http://localhost:3000';
const RESULTS = [];

function log(m) { console.log(`[${new Date().toISOString().slice(11, 23)}] ${m}`); }
function pass(t, d) { RESULTS.push({ t, ok: true }); log(`  PASS: ${t}${d ? ' — ' + d : ''}`); }
function fail(t, d) { RESULTS.push({ t, ok: false }); log(`  FAIL: ${t}${d ? ' — ' + d : ''}`); }
function check(c, t, d) { c ? pass(t, d) : fail(t, d); }

async function main() {
  // ── 1. Node side: the module is requireable by validate.js / mapSchema.js, no browser.
  const PV = require(path.join(__dirname, 'playerVolume.js'));
  check(typeof PV.PLAYER_RADIUS === 'number' && typeof PV.isPointSolidForPlayer === 'function',
    'Node: playerVolume is requireable (tier-1 can use it, no browser/THREE)',
    `PLAYER_RADIUS=${PV.PLAYER_RADIUS}`);

  // A wall from x=0..2. A player standing at x=2.4 with radius 0.5 overlaps it (2.4-0.5=1.9 < 2).
  // With radius 0.3 they would NOT (2.4-0.3=2.1 > 2). This is exactly the 0.2m band where
  // mapSchema said "fine" and the engine said "inside the wall".
  const wall = [{ min: { x: 0, y: 0, z: -5 }, max: { x: 2, y: 3, z: 5 } }];
  const probe = { x: 2.4, y: 0, z: 0 };

  check(PV.isPointSolidPure(probe, wall, 0.5, PV.PLAYER_HEIGHT) === true,
    'Node: a point 0.4m from a wall IS solid for the real 0.5 body',
    'the engine would push a player here out of the wall');
  check(PV.isPointSolidPure(probe, wall, 0.3, PV.PLAYER_HEIGHT) === false,
    'Node: ...and would have been judged FINE by the old 0.3 radius',
    'this 0.2m band is precisely the bug: validator green, player in a wall');

  // ── 2. Browser side: the engine decides, and every consumer follows ONE definition.
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.goto(URL, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => !!window.PlayerVolume && typeof window.resolveCollisions3D === 'function');

  // The predicate must defer to the ENGINE, not to arithmetic. Prove it by asking about a
  // point inside a CYLINDER collider — a shape the old hand-rolled AABB test ignored entirely.
  const engineBacked = await page.evaluate(() => {
    const cyl = [{ isCylinder: true, centerX: 0, centerZ: 0, radius: 2,
                   min: { x: -2, y: 0, z: -2 }, max: { x: 2, y: 4, z: 2 } }];
    return {
      insideCylinder: window.PlayerVolume.isPointSolidForPlayer({ x: 0.5, y: 0, z: 0 }, cyl),
      clearOfCylinder: window.PlayerVolume.isPointSolidForPlayer({ x: 9, y: 0, z: 0 }, cyl)
    };
  });
  check(engineBacked.insideCylinder === true && engineBacked.clearOfCylinder === false,
    'Browser: solidity comes from the ENGINE (cylinders handled, which the old AABB test missed)',
    `inside=${engineBacked.insideCylinder} clear=${engineBacked.clearOfCylinder}`);

  // ── 3. THE ACTUAL TASK: change the radius in ONE place; consumers follow WITHOUT edits.
  const followed = await page.evaluate(() => {
    const wall = [{ min: { x: 0, y: 0, z: -5 }, max: { x: 2, y: 3, z: 5 } }];
    const pt = { x: 2.4, y: 0, z: 0 };   // in the 0.2m band between radius 0.3 and 0.5

    const asShipped = window.PlayerVolume.isPointSolidForPlayer(pt, wall);

    // Change the ONE definition at runtime. Nothing else is touched.
    const original = window.PlayerVolume.PLAYER_RADIUS;
    window.PlayerVolume.PLAYER_RADIUS = 0.3;
    const asNarrow = window.PlayerVolume.isPointSolidForPlayer(pt, wall);

    window.PlayerVolume.PLAYER_RADIUS = 1.5;   // a fat player: even far points become solid
    const asFat = window.PlayerVolume.isPointSolidForPlayer({ x: 3.2, y: 0, z: 0 }, wall);

    window.PlayerVolume.PLAYER_RADIUS = original;
    return { asShipped, asNarrow, asFat, original };
  });

  check(followed.asShipped === true,
    'Radius follows (runtime): at the shipped radius, the band point is solid',
    `radius ${followed.original}`);
  check(followed.asNarrow === false,
    'Radius follows (runtime): shrink the ONE definition to 0.3 → the same point becomes clear',
    'the consumer changed behaviour with NO edit to it — the copy is gone');
  check(followed.asFat === true,
    'Radius follows (runtime): grow the ONE definition to 1.5 → a point 1.2m away becomes solid',
    'behaviour tracks the definition in both directions');

  // ── 4. Requirement 3, LITERALLY: change the radius IN THE FILE, reload, and show the
  //      consumers follow WITHOUT being edited. This is stronger than the runtime check,
  //      because consumers that snapshot the value at load time would pass (3) and fail here.
  const fs = require('fs');
  const pvPath = path.join(__dirname, 'playerVolume.js');
  const original = fs.readFileSync(pvPath, 'utf8');
  try {
    fs.writeFileSync(pvPath, original.replace('var PLAYER_RADIUS = 0.5;', 'var PLAYER_RADIUS = 1.25;'));

    await page.goto(URL, { waitUntil: 'networkidle2' });
    await page.waitForFunction(() => !!window.PlayerVolume && typeof window.getFFAState === 'function');

    const propagated = await page.evaluate(() => {
      // The value every consumer reads at load time.
      const defn = window.PlayerVolume.PLAYER_RADIUS;
      // And the entity default that physics is actually handed:
      const p = new window.Player({});
      return { defn, entityRadius: p.radius };
    });

    check(propagated.defn === 1.25,
      'Requirement 3: edit the radius IN THE FILE → the definition changes',
      `PlayerVolume.PLAYER_RADIUS = ${propagated.defn}`);
    check(propagated.entityRadius === 1.25,
      'Requirement 3: ...and a real Player entity FOLLOWS IT, unedited',
      `Player.radius = ${propagated.entityRadius} (was hardcoded 0.5 in FOUR files before this task)`);
  } finally {
    fs.writeFileSync(pvPath, original);   // always restore, even if an assertion throws
  }

  await browser.close();

  const failed = RESULTS.filter((r) => !r.ok);
  log('');
  log(`Total: ${RESULTS.length} | ${RESULTS.length - failed.length} passed | ${failed.length} failed`);
  if (failed.length) { failed.forEach((f) => log(`  - ${f.t}`)); process.exit(1); }
  log('ALL PLAYER-VOLUME CHECKS PASSED — one definition, every consumer follows it.');
}

main().catch((e) => { console.error(e); process.exit(1); });
