// RUNNER: manual
// RUNNER-SKIP: THIS IS NOT A NET — IT IS AN AUTHORING TOOL, AND WITH --write IT MUTATES
//              maps/*.json. It must NEVER be executed by npm test. A runner that enumerates
//              tools/ and runs what it finds would hand a test suite write access to the
//              game data.
// AUTHOR THE `facing` FIELD FOR EVERY SPAWN THAT POINTS AT A WALL.
//
// Companion to tools/verify-spawn-facing.js (the gate). The gate says WHICH spawns are bad;
// this says WHICH WAY they should point, and writes it into the map JSON.
//
// ── WHY THIS DOES NOT AIM AT THE THRESHOLD ──────────────────────────────────────────────
// The gate fails a spawn whose first solid is < 8.5m away. It would be easy — and WRONG —
// to rotate each bad spawn just far enough to clear 8.5m: the gate would go green and the
// player would still be looking at a wall from nine metres. 8.5m is the FLOOR A SPAWN MUST
// NOT BE UNDER. It is not the target. (The spawns we have confirmed good measure 27m–86m.)
//
// So this asks the engine which way is actually OPEN, and prefers a direction that also
// looks INTO the play space:
//
//     score(yaw) = min(clearance(yaw), CLEAR_ENOUGH)          — how far can you see?
//                  + CENTRE_WEIGHT * cos(angle between yaw and the direction to the map's
//                                        centre of mass)      — are you looking at the game?
//
// Capping the clearance term at CLEAR_ENOUGH stops a spawn choosing a 90m sightline down a
// dead corridor over a 30m view of the arena it is supposed to be playing in.
//
// ── IT ONLY TOUCHES WHAT IS BROKEN ──────────────────────────────────────────────────────
// A spawn already clearing the threshold at its current facing is LEFT ALONE — absent
// `facing` means 0, which is exactly today's behaviour, and those spawns are fine today.
// Nothing here writes a `team`, an `id`, or a `position`. (The editor's mirror tool
// hardcodes team:0 — worker-6's B3 — which is why this authors by script and asserts the
// team fields are byte-identical afterwards.)
//
// Usage:  node tools/author-spawn-facing.js          — report only, writes nothing
//         node tools/author-spawn-facing.js --write  — write `facing` into maps/*.json
// Exit:   0 = ok | 2 = could not run (no verdict)

const fs = require('fs');
const path = require('path');
const puppeteer = require('./require-puppeteer');
const {
  findFreePort, startServer, stopServer,
  launchGameBrowser, newGamePage, waitInPage
} = require('../tests/harness-server');

const T = Number(process.env.HARNESS_TIMEOUT_MS || 180000);
const WRITE = process.argv.indexOf('--write') !== -1;
const MAPS_DIR = path.join(__dirname, '..', 'maps');

// Must match the gate. Sourced from the product: the range spawn worker-7 screenshotted.
const WALL_CLEARANCE_M = 8.5;

(async () => {
  const port = await findFreePort();
  const server = await startServer(port);
  const launched = await launchGameBrowser(puppeteer, { timeoutMs: T });
  const browser = launched.browser;
  let plan;

  try {
    const { page } = await newGamePage(browser, port, { shim: launched.needsShim, timeoutMs: T });
    await waitInPage(page,
      'typeof window.buildArenaFromMap === "function" && typeof window.fetchMapData === "function"',
      { timeoutMs: T, label: 'the real map loader and arena builder to be exposed' });

    plan = await page.evaluate(async (cfg) => {
      const EYE = window.EYE_HEIGHT, GROUND = window.GROUND_Y;
      if (typeof EYE !== 'number' || typeof GROUND !== 'number') {
        return { error: 'EYE_HEIGHT/GROUND_Y not exposed — cannot place an eye' };
      }

      const GOOD_FRACTION = 0.7;  // a spawn must keep >=70% of the best sightline it HAS
      const CONFINED_M = 15;      // best-possible view under this => turning cannot save it
      const STEP = Math.PI / 90;  // sweep resolution: 2°

      // Identical to the gate's measurement — same engine, same solids the game shoots at.
      function clearance(solids, pos, yaw) {
        const origin = new THREE.Vector3(pos[0], GROUND + (pos[1] || 0) + EYE, pos[2]);
        const dir = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)).normalize();
        const rc = new THREE.Raycaster(origin, dir, 0.01, 500);
        const hits = rc.intersectObjects(solids, true);
        return hits.length ? hits[0].distance : Infinity;
      }

      const maps = await fetch('/api/maps').then(r => r.json()).catch(() => null);
      if (!maps) return { error: 'could not enumerate /api/maps' };
      const names = (Array.isArray(maps) ? maps : (maps.maps || [])).map(m => (typeof m === 'string' ? m : m.name));

      // This tool WRITES the `facing` field, so it must not guess the field's unit. If the
      // boundary is absent it stops: authoring 33 values against a unit nobody defines is
      // precisely what it did the first time, and the result looked green from every angle.
      if (typeof window.spawnFacingRadians !== 'function') {
        return { error: 'window.spawnFacingRadians is missing — mapSchema.js owns the `facing` ' +
          'unit (degrees). Refusing to author values against a unit nobody defines.' };
      }
      if (Math.abs(window.spawnFacingRadians({ facing: 180 }) - Math.PI) > 1e-9) {
        return { error: 'control failed: spawnFacingRadians({facing:180}) != PI — the boundary is ' +
          'not converting degrees, so every value this tool writes would be in the wrong unit.' };
      }

      const out = { fixes: [], kept: [], names };

      for (const name of names) {
        let data;
        try { data = await window.fetchMapData(name); } catch (e) { continue; }
        for (const mode of Object.keys((data && data.spawns) || {})) {
          const spawns = window.getMapSpawnsForMode(data, mode) || [];
          let arena;
          try { arena = window.buildArenaFromMap(data, mode); } catch (e) { continue; }

          // Where is the play space? Centre of mass of the spawns themselves — it is the
          // one landmark every map has, and it points into the game rather than at a wall.
          let cx = 0, cz = 0;
          for (const s of spawns) { cx += s.position[0]; cz += s.position[2]; }
          cx /= (spawns.length || 1); cz /= (spawns.length || 1);

          for (const s of spawns) {
            // The stored unit is DEGREES (mapSchema.js:140); the raycast runs on RADIANS.
            // Ask the boundary. Reading `s.facing` raw here would make this tool measure the
            // clearance of a direction the game does not actually face — which is how it came
            // to author 33 values in the wrong unit and then certify them as good.
            const cur = window.spawnFacingRadians(s);
            const curClear = clearance(arena.solids, s.position, cur);

            if (curClear >= cfg.WALL) {
              out.kept.push({ map: name, mode, id: s.id, clearance: curClear });
              continue;                       // already fine — do not touch it
            }

            // Which way is open, and which way is the game?
            //
            // CLEARANCE IS THE GATE. CENTRE-ALIGNMENT IS ONLY A TIE-BREAK.
            //
            // The first version of this scored `clearance + WEIGHT*alignment` as one sum, and
            // a strong enough centre term could BUY a barely-clear direction: four Arena
            // spawns came out at 8.7m against an 8.5m floor. That is authoring to the
            // threshold — the exact thing this tool's header forbids. A spawn must first be
            // pointed somewhere GENUINELY OPEN; only then does "and preferably at the game"
            // get a vote.
            const toCentre = Math.atan2(-(cx - s.position[0]), -(cz - s.position[2]));

            const sweep = [];
            for (let yaw = 0; yaw < Math.PI * 2; yaw += STEP) {
              sweep.push({ yaw, c: clearance(arena.solids, s.position, yaw) });
            }
            const finite = y => (y.c === Infinity ? 500 : y.c);
            const bestClear = Math.max.apply(null, sweep.map(finite));

            // Acceptable = clears the floor AND is within GOOD_FRACTION of the best sightline
            // this spawn actually HAS. A spawn in a genuinely tight spot keeps its honest
            // best; a spawn with a 40m view may not be aimed down an 9m one to face centre.
            const bar = Math.max(cfg.WALL, GOOD_FRACTION * bestClear);
            const acceptable = sweep.filter(y => finite(y) >= bar);

            if (!acceptable.length) {
              out.fixes.push({ map: name, mode, id: s.id, impossible: true, was: curClear });
              continue;
            }

            let best = null;
            for (const y of acceptable) {
              const align = Math.cos(y.yaw - toCentre);   // tie-break ONLY
              if (!best || align > best.align) best = { yaw: y.yaw, align, clearance: y.c };
            }

            // ── THE UNIT CROSSES HERE, AND IT IS THE ONLY PLACE IT DOES. ──────────────────
            // Everything above this line is RADIANS (raycasts, Math.cos, engine yaw).
            // Everything written to disk is DEGREES. mapSchema owns deg->rad and exports it;
            // nobody owns rad->deg, because until now nothing needed to WRITE a facing.
            //
            // So this is a hand-written inverse of a function I do not own — the exact shape
            // of thing that drifts silently. It does not get to be trusted: it is checked,
            // every value, against the real forward boundary. If the two ever disagree, this
            // tool stops rather than writing a number the game will read as something else.
            let deg = (best.yaw % (Math.PI * 2)) * 180 / Math.PI;
            if (deg < 0) deg += 360;
            deg = Math.round(deg * 1000) / 1000;

            const roundTrip = window.spawnFacingRadians({ facing: deg });
            let wanted = best.yaw % (Math.PI * 2);
            if (wanted < 0) wanted += Math.PI * 2;
            if (Math.abs(roundTrip - wanted) > 1e-3) {
              throw new Error('unit round-trip FAILED for ' + name + '/' + mode + '/' + s.id +
                ': wrote ' + deg + ' deg, but the boundary reads it back as ' + roundTrip +
                ' rad, not ' + wanted + '. Refusing to author a value the game will misread.');
            }

            out.fixes.push({
              map: name, mode, id: s.id,
              facing: deg,            // DEGREES — the unit the file stores
              yawRad: best.yaw,       // RADIANS — what the engine will actually do
              was: curClear,
              now: best.clearance,
              bestPossible: bestClear,
              // A spawn whose BEST possible view is still poky cannot be fixed by turning it.
              confined: bestClear < CONFINED_M
            });
          }
          if (arena.group && arena.group.parent) arena.group.parent.remove(arena.group);
        }
      }
      return out;
    }, { WALL: WALL_CLEARANCE_M });

  } finally {
    await browser.close();
    await stopServer(server);
  }

  if (plan.error) throw new Error(plan.error);

  const impossible = plan.fixes.filter(f => f.impossible);
  const fixes = plan.fixes.filter(f => !f.impossible);

  console.log('\n  ' + fixes.length + ' spawns to re-aim   ' + plan.kept.length + ' already clear   ' +
              impossible.length + ' with NO clear direction at all\n');

  const byMap = {};
  for (const f of fixes) (byMap[f.map] = byMap[f.map] || []).push(f);
  for (const m of Object.keys(byMap)) {
    console.log('  \x1b[36m' + m + '\x1b[0m');
    for (const f of byMap[m]) {
      console.log('    ' + (f.mode + ' ' + f.id).padEnd(20) +
                  'facing ' + String(f.facing).padStart(7) + ' deg   ' +
                  'clearance ' + f.was.toFixed(1) + 'm -> ' +
                  (f.now === null || f.now === Infinity ? 'open' : f.now.toFixed(1) + 'm'));
    }
  }
  for (const f of impossible) {
    console.log('  \x1b[31mNO CLEAR DIRECTION\x1b[0m ' + f.map + ' ' + f.mode + ' ' + f.id +
                ' — every yaw is under ' + WALL_CLEARANCE_M + 'm. This spawn is in a hole; ' +
                'it needs MOVING, not turning. Not writing a facing for it.');
  }

  // What did we actually buy? The point is not "over the threshold" — it is "looking at the map".
  const news = fixes.map(f => (f.now === Infinity ? 500 : f.now)).sort((a, b) => a - b);
  if (news.length) {
    console.log('\n  resulting clearance:  worst ' + news[0].toFixed(1) + 'm   median ' +
                news[Math.floor(news.length / 2)].toFixed(1) + 'm   best ' +
                news[news.length - 1].toFixed(1) + 'm');
    console.log('  (the threshold is ' + WALL_CLEARANCE_M + 'm — it is the FLOOR, not the target)');
  }

  // ── THE SPAWNS TURNING CANNOT SAVE. Say this loudly: a `facing` on one of these is a
  //    spawn that now points at the best wall available, which is not the same as a fix.
  const confined = fixes.filter(f => f.confined);
  if (confined.length) {
    console.log('\n  \x1b[33mCONFINED — turning cannot fix these ' + confined.length +
                ' spawn(s). They need MOVING, and that is a different task:\x1b[0m');
    for (const f of confined) {
      console.log('    ' + (f.map + ' ' + f.mode + ' ' + f.id).padEnd(30) +
                  'BEST possible view in ANY direction: ' + f.bestPossible.toFixed(1) + 'm');
    }
    console.log('  A facing IS still written for them — the best available direction beats the ' +
                'wall they\n  face today — but it is a mitigation, not a repair.');
  }

  if (!WRITE) {
    console.log('\n  report only. Re-run with --write to author these into maps/*.json.');
    return;
  }

  // ── WRITE. Only `facing`, only on the spawns named above.
  for (const m of Object.keys(byMap)) {
    const file = path.join(MAPS_DIR, m + '.json');
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    const teamsBefore = JSON.stringify(data.spawns);

    let touched = 0;
    for (const f of byMap[m]) {
      const arr = data.spawns[f.mode];
      if (!Array.isArray(arr)) throw new Error(file + ': no spawn array for mode ' + f.mode);
      const sp = arr.filter(s => s.id === f.id);
      if (sp.length !== 1) {
        throw new Error(file + ' ' + f.mode + ': expected exactly 1 spawn with id ' + f.id +
                        ', found ' + sp.length + ' — refusing to guess which one to turn');
      }
      sp[0].facing = f.facing;
      touched++;
    }

    // The ONLY field that may have changed is `facing`. Prove it, rather than trusting it:
    // strip every facing from both sides and require the rest to be byte-identical.
    const strip = o => JSON.stringify(o, (k, v) => (k === 'facing' ? undefined : v));
    if (strip(JSON.parse(teamsBefore)) !== strip(data.spawns)) {
      throw new Error(file + ': something OTHER than `facing` changed — refusing to write');
    }

    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
    console.log('  wrote ' + touched + ' facing(s) -> maps/' + m + '.json');
  }
})().catch(err => {
  console.error('\n\x1b[31mCOULD NOT RUN\x1b[0m: ' + (err && err.message ? err.message : err));
  process.exit(2);
});
