'use strict';
/**
 * test-map-editor.js — the first test that has ever EXECUTED mapEditor.js.
 *
 * ~3,500 lines of the operator's authoring tool were verified by READING, twice (tasks
 * 090 and 091), because nothing could run them. This runs them.
 *
 * WHAT MAKES THIS DIFFERENT FROM A UNIT TEST OF THE MATHS
 * ---------------------------------------------------------------------------
 * Task 089 shipped a spawn-rotation handle and reported, honestly, that "nobody has
 * grabbed that handle with a mouse". The maths, the hit-test wiring and the persistence
 * were all proven in Node — and none of that would catch a handle you cannot click.
 *
 * So this test does NOT call the editor's functions. It dispatches REAL mouse events at
 * REAL screen coordinates and lets them travel through the real onMouseDown/Move/Up
 * handlers, the real raycaster, and the real hit-test. `window.__editorProbe` is
 * read-only: it says WHERE the handle is, and never touches it. If the probe could move
 * a spawn, a green here would mean nothing.
 *
 * ── THE ASSERTION THAT WAS WRONG, AND WHY THE REPLACEMENT IS CAMERA-INDEPENDENT ──
 *
 * The first draft of this file asserted: "drag 200px LEFT => yaw ~270", and it went RED
 * against a CORRECT editor. `270` was smuggled in from an assumption about the camera:
 * that screen-left is world -X. It isn't — the editor's overhead camera views the map
 * with screen-left as world +X, so the correct answer was 90. **The instrument disagreed
 * with the product, and the instrument was wrong** (Std 56).
 *
 * A hardcoded compass bearing is a fact about the CAMERA POSE wearing the costume of a
 * fact about the EDITOR. Re-tuning 270 -> 90 would have "fixed" it and left the same
 * landmine armed for whoever next moves the default camera.
 *
 * So the check now asserts the property the OPERATOR actually cares about, in the space
 * they actually see:
 *
 *        THE ARROW ON SCREEN POINTS AT THE CURSOR.
 *
 * The ring centre and the arrow tip both sit at world y=-0.94; the ground plane the
 * product raycasts to is y=-1 (mapEditor.js:2774). Near-coplanar — and perspective maps
 * world lines to screen lines — so if the editor is right, (tip - ring) and (cursor -
 * ring) are the SAME screen direction, from ANY camera pose. Measured on the shipped
 * editor: 0.0deg.
 *
 * DECLARED:
 *   NEEDS_GAME_LOOP = true   — the editor renders on rAF; the raycast needs a drawn frame.
 *   NEEDS_ROUND     = false  — no match, no round, no bots.
 *
 * EXIT CODES (the crew's contract):
 *   0 = pass · 1 = RED (the editor is broken) · 2 = BLOCKED (could not ask the question)
 * exit 2 still FAILS the run. "Could not run" is never "passed".
 */

// RUNNER: manual
// RUNNER-SKIP: this net calls `puppeteer.launch({ channel: 'chrome' })` directly, which starts the
//              operator's REAL /Applications/Google Chrome.app. On macOS that gets a DOCK ICON even
//              under --headless=new. It must not run every build until it is routed through the
//              shared launcher.
//
//   ☠️ THIS LINE SAID `RUNNER: auto` AND I "VERIFIED" IT. THE VERIFICATION WAS SOUND AND THE
//   QUESTION WAS WRONG.
//
//   I wrote: "`headless: false` appears 0 times, and `headless:` appears once ('new'), so the grep
//   reporting the absence has proven it can see the presence — this net opens NO window on the
//   operator's desktop." Every clause of that is TRUE except the conclusion. **HEADLESS IS NOT
//   INVISIBLE.** A Chrome launched from the .app bundle takes a Dock icon whatever the headless
//   flag says. I proved the absence of `headless: false` and then answered a question I had never
//   asked: *does this put a window on the operator's screen?* It does.
//
//   The operator had 41 Chrome processes on their machine. This net is one of the causes, and I
//   declared it safe to run every build, with a control attached to make the claim look measured.
//   A control validates the INSTRUMENT. Nothing in it validates the QUESTION.
//
//   THE REAL DEFECT IS ONE LAYER DOWN AND IT IS WORSE: this file HAND-ROLLS its own
//   `puppeteer.launch`. `tests/harness-server.js:246` already exports `launchGameBrowser()` — the
//   one shared boot the crew ruled nobody may re-implement. So when the launcher is fixed to use
//   the bundled Chromium, THIS NET WILL NOT INHERIT THE FIX. It is a hand-copied boot block, which
//   is Standard 6 with extra steps, and it is mine.
//
//   TO RE-ARM (do not flip this line on its own):
//     1. route the launch through `launchGameBrowser()` instead of calling puppeteer directly;
//     2. confirm the editor still ticks — it renders on rAF, and rAF is exactly what the bundled
//        Chromium does not run, which is WHY `channel: 'chrome'` is here. `launchGameBrowser`
//        already solves this (it falls back and reports `needsShim`). USE ITS SHIM. Do not
//        re-derive one.
//     3. re-run both arms. A declaration is not a measurement.
//
//   It lives in tools/verify-*.js — with its six siblings — rather than tests/, for one reason:
//   that is the set 078's runner ENUMERATES. A net the runner cannot see is Standard 107 ("a net
//   that nothing runs is a comment with a shebang"), which is the exact bug this task exists to
//   kill. It would be a poor joke to add an eighth inert net while closing the hole — so it stays
//   here, VISIBLE to the runner and honestly declared `manual`, rather than hidden where nobody
//   has to decide about it.

const path = require('path');
const puppeteer = require(path.join(__dirname, 'require-puppeteer.js'));
const { startEditorHarness } = require(path.join(__dirname, '..', 'tests', 'editor-harness.js'));

const NEEDS_GAME_LOOP = true;
const NEEDS_ROUND = false;

// How close the arrow must point to the cursor. The editor snaps facing to 5deg
// (SPAWN_FACING_SNAP), and the arrow tip sits 0.06 above the raycast plane, so a
// perfect editor still lands a shade off zero. 8deg is tight enough to catch an
// inverted arrow (180), a wrong axis (90), or a broken snap — and loose enough not to
// red on the geometry.
const ARROW_TOLERANCE_DEG = 8;

let failures = 0;
let checks = 0;
function ok(name, cond, detail) {
  checks++;
  if (cond) { console.log('  PASS  ' + name + (detail ? '   ' + detail : '')); }
  else { failures++; console.log('  FAIL  ' + name + (detail ? '   ' + detail : '')); }
}
function blocked(why) {
  console.log('\nBLOCKED: ' + why);
  console.log('The harness never got to ask the question. This is not a pass.');
  process.exit(2);
}

/** Screen-space angle between two 2-D vectors, in degrees. null if either is degenerate. */
function angleBetween(ax, ay, bx, by) {
  const da = Math.hypot(ax, ay), db = Math.hypot(bx, by);
  if (da < 1e-6 || db < 1e-6) return null;
  let c = (ax * bx + ay * by) / (da * db);
  c = Math.max(-1, Math.min(1, c));
  return Math.acos(c) * 180 / Math.PI;
}

/**
 * Poll a post-condition. NEVER sleep a number: a fixed sleep is a bet you do not know
 * you are placing, and this crew lost that bet four times in one night (Std 80). The
 * deadline is a BACKSTOP, not a race — and breaching it is BLOCKED, never RED.
 */
async function waitFor(label, predicate, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 10000);
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise(function (r) { setTimeout(r, 50); });
  }
  return false;
}

(async function main() {
  let harness, browser;

  try {
    harness = await startEditorHarness();
  } catch (e) {
    blocked('could not start the editor harness: ' + e.message);
  }

  try {
    browser = await puppeteer.launch({
      headless: 'new',
      channel: 'chrome',        // the BUNDLED chromium never runs rAF (measured: 1 callback
      args: [                   // in 3 seconds). The editor renders on rAF, so a bundled
        '--enable-unsafe-swiftshader',   // browser would time out here and look like a bug.
        '--allow-file-access-from-files'
      ],
      timeout: 60000            // EXPLICIT. A library default is a decision someone else
    });                         // made for you, and it is invisible in your code (Std 31).
  } catch (e) {
    await harness.stop();
    blocked('real Chrome would not launch (channel:"chrome"): ' + e.message);
  }

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });

  const pageErrors = [];
  page.on('pageerror', function (e) { pageErrors.push(String(e && e.message || e)); });

  // onSave() can raise confirm()/alert(). An unhandled dialog WEDGES the page, and a
  // wedged page times out and reads exactly like a broken editor. Accept them — but
  // RECORD them, because a dialog nobody expected is a finding, not noise.
  const dialogs = [];
  page.on('dialog', async function (d) {
    dialogs.push(d.type() + ': ' + d.message().slice(0, 120));
    try { await d.accept(); } catch (e) { /* already handled */ }
  });

  try {
    await page.goto(harness.url, { waitUntil: 'load', timeout: 30000 });

    // Poll the PRECONDITION, and FAIL LOUD if it never holds. A missing fixture is a
    // hard failure, never a skip.
    await page.waitForFunction(
      function () { return typeof window.startMapEditor === 'function' && !!window.__editorProbe; },
      { timeout: 20000, polling: 100 }
    );

    // ── boot the editor on a real map ──
    await page.evaluate(function () { window.startMapEditor('Arena'); });

    await page.waitForFunction(
      function () { return window.__editorProbe.active() && window.__editorProbe.spawnCount() > 0; },
      { timeout: 20000, polling: 100 }
    );

    console.log('\n=== the editor BOOTS and builds real spawn markers ===');
    const spawnCount = await page.evaluate(function () { return window.__editorProbe.spawnCount(); });
    ok('editor active with spawn markers', spawnCount > 0, '(' + spawnCount + ' spawns on Arena)');

    // The map has to have come off the wire, not out of a fallback. The harness only
    // records a name it actually SERVED.
    if (harness.servedMaps().indexOf('Arena') === -1) {
      blocked('the editor never fetched Arena — it is authoring something else, and every ' +
        'assertion below would be about the wrong map');
    }

    // ── the question nobody could answer: can you GRAB the handle? ──
    console.log('\n=== turning a spawn with a REAL MOUSE — the thing 089 could not prove ===');

    const before = await page.evaluate(function () {
      return {
        data: window.__editorProbe.spawnData(0),
        handle: window.__editorProbe.spawnHandleScreenPos(0),
        ring: window.__editorProbe.spawnScreenPos(0),
        undo: window.__editorProbe.undoDepth()
      };
    });

    if (!before.handle) blocked('the rotate handle does not exist on the spawn marker at all');
    ok('the rotate handle is ON SCREEN and clickable', before.handle.onScreen,
      '(' + Math.round(before.handle.x) + ',' + Math.round(before.handle.y) + ')');
    if (!before.handle.onScreen) {
      // A handle that is off-screen cannot be grabbed, so every check below would be
      // measuring nothing. Say so rather than printing a confident 0.
      blocked('the handle projects off-screen; a mouse cannot reach it, so this test cannot ask its question');
    }

    // Drag the handle to a point 200px LEFT of the spawn ring. WHICH WAY THAT IS IN THE
    // WORLD IS NOT THIS TEST'S BUSINESS — that is the camera's affair, and hardcoding it
    // is what made the first draft of this file red on a correct editor.
    const dragTo = { x: before.ring.x - 200, y: before.ring.y };

    // ── THE CONTROL, AND IT RUNS EVERY TIME ──
    // "The arrow points at the cursor" is only evidence if the arrow was NOT already
    // pointing there. A control you reach for only when the answer alarms you is not a
    // control — it can never catch a false GREEN, and the false green is the expensive
    // one (Std 96). So this is welded to the reading, not bolted on when I get scared:
    // if the arrow ALREADY points at the drag target, the check below is vacuous and
    // this run is BLOCKED, not green.
    const angBefore = angleBetween(
      before.handle.x - before.ring.x, before.handle.y - before.ring.y,
      dragTo.x - before.ring.x, dragTo.y - before.ring.y);
    if (angBefore === null) {
      blocked('the arrow has no length on screen — the projection is degenerate and the ' +
        'direction check could not fail, so its green would mean nothing');
    }
    ok('CONTROL: the arrow does NOT already point at the drag target', angBefore > 30,
      '(' + angBefore.toFixed(1) + 'deg before the drag — the check below can go red)');
    if (angBefore <= 30) {
      blocked('the spawn already faces the drag target, so "it points at the cursor" would be ' +
        'green without the editor doing anything. Pick a different target.');
    }

    await page.mouse.move(before.handle.x, before.handle.y);
    await page.mouse.down();
    // Several small moves, like a hand: one giant jump can skip a handler that only
    // fires on movement.
    for (let i = 1; i <= 6; i++) {
      await page.mouse.move(before.ring.x - (200 * i / 6), before.ring.y);
    }
    await page.mouse.up();

    const after = await page.evaluate(function () {
      return {
        data: window.__editorProbe.spawnData(0),
        handle: window.__editorProbe.spawnHandleScreenPos(0),
        ring: window.__editorProbe.spawnScreenPos(0),
        meshYaw: window.__editorProbe.spawnMeshYawDeg(0),
        undo: window.__editorProbe.undoDepth()
      };
    });

    const beforeFacing = (before.data && typeof before.data.facing === 'number') ? before.data.facing : 0;
    const afterFacing = (after.data && typeof after.data.facing === 'number') ? after.data.facing : null;

    ok('dragging the handle CHANGED the spawn facing', afterFacing !== null && afterFacing !== beforeFacing,
      '(' + beforeFacing + ' -> ' + afterFacing + ')');

    // THE ASSERTION. Camera-pose independent, and it is what the operator sees.
    const angAfter = angleBetween(
      after.handle.x - after.ring.x, after.handle.y - after.ring.y,
      dragTo.x - after.ring.x, dragTo.y - after.ring.y);
    ok('the arrow POINTS AT THE CURSOR', angAfter !== null && angAfter < ARROW_TOLERANCE_DEG,
      '(' + (angAfter === null ? 'degenerate' : angAfter.toFixed(1) + 'deg off') +
      ', was ' + angBefore.toFixed(1) + 'deg — facing ' + afterFacing + ')');

    // The ARROW must agree with the NUMBER. A mesh that does not follow the data is a
    // spawn the operator will aim by eye and mis-author.
    ok('the rendered arrow agrees with the stored facing',
      after.meshYaw !== null && afterFacing !== null &&
        Math.abs(((after.meshYaw - afterFacing + 540) % 360) - 180) < 1,
      '(mesh ' + (after.meshYaw === null ? 'n/a' : after.meshYaw.toFixed(1)) + ' vs data ' + afterFacing + ')');

    // ── B1 (task 091): one turn is ONE undo entry ──
    console.log('\n=== undo (091 B1) — a drag must snapshot once, not per mousemove ===');
    ok('the turn pushed exactly one undo entry', after.undo === before.undo + 1,
      '(' + before.undo + ' -> ' + after.undo + ')');

    // ── the facing the operator turned must reach the MAP FILE ──
    // This is the whole chain the operator actually walks: mouse -> data -> mesh -> disk.
    // The harness CAPTURES the POST instead of writing maps/*.json — a test that can
    // overwrite the operator's maps is a test that eventually will.
    console.log('\n=== Ctrl+S (091) — does the turn reach the saved map? ===');
    const mapNameInBox = await page.evaluate(function () {
      const el = document.getElementById('esMapName');
      return el ? el.value : null;
    });
    if (!mapNameInBox) {
      blocked('the map-name box is empty, so onSave() alerts and returns without saving — ' +
        'the save path cannot be exercised and a green here would be a lie');
    }

    await page.keyboard.down('Control');
    await page.keyboard.press('KeyS');
    await page.keyboard.up('Control');

    const arrived = await waitFor('the save POST reaches the harness',
      async function () { return Object.keys(harness.savedMaps()).length > 0; }, 10000);

    ok('Ctrl+S POSTed the map to the server', arrived,
      arrived ? '(' + Object.keys(harness.savedMaps()).join(',') + ')' : '(nothing arrived in 10s)');

    if (arrived) {
      const savedDoc = harness.savedMaps()[mapNameInBox];
      // Find the spawn we turned by its POSITION — not by array index. An index is a
      // guess about the editor's internal ordering; the position is the spawn.
      const px = before.data.position[0], pz = before.data.position[2];
      let savedSpawn = null;
      const buckets = (savedDoc && savedDoc.spawns) || {};
      Object.keys(buckets).forEach(function (mode) {
        (buckets[mode] || []).forEach(function (s) {
          if (s.position && Math.abs(s.position[0] - px) < 0.01 && Math.abs(s.position[2] - pz) < 0.01) {
            savedSpawn = s;
          }
        });
      });

      ok('the turned spawn is IN the saved map', !!savedSpawn,
        savedSpawn ? '(at ' + px + ',' + pz + ')' : '(no spawn at ' + px + ',' + pz + ')');
      ok('the saved map carries the facing the operator turned',
        !!savedSpawn && savedSpawn.facing === afterFacing,
        '(saved facing ' + (savedSpawn ? savedSpawn.facing : 'n/a') + ', turned to ' + afterFacing + ')');
    }

    // ── and undo must actually restore the facing ──
    // AFTER the save check, because Ctrl+Z would undo the very thing we are saving.
    console.log('\n=== Ctrl+Z ===');
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyZ');
    await page.keyboard.up('Control');

    const undone = await page.evaluate(function () { return window.__editorProbe.spawnData(0); });
    const undoneFacing = (undone && typeof undone.facing === 'number') ? undone.facing : 0;
    ok('Ctrl+Z restores the previous facing', undoneFacing === beforeFacing,
      '(' + afterFacing + ' -> ' + undoneFacing + ', want ' + beforeFacing + ')');

    // ── B1's OTHER ARM: dragging the RING moves the spawn, and it has its OWN undo gate ──
    // Sabotaging the rotate gate (mapEditor.js:3211) left this one (…:3229) untouched and the
    // suite stayed green about it. Two verbs, two gates — and "I tested one, the other is the
    // same code, so I believe it's fine" is exactly the reasoning that produced the mover
    // seam (Std 35). So drive it rather than believe it.
    //
    // AIM: NOT the ring's centre. The ring is RingGeometry(1.0, 1.8) — its centre is a HOLE,
    // and a raycast there goes straight through to the ground. (Measured: aiming at the centre
    // moved nothing and pushed no undo entry — my first version of this check "found" a bug
    // that was my own aim.) The handle sits 4.0 world units along the facing, so 0.35 of that
    // screen vector is ~1.4 units — the middle of the ring band. Take it PERPENDICULAR to the
    // arrow so we land on the ring itself and not on the arrow shaft.
    console.log('\n=== moving a spawn — the OTHER drag verb, and the OTHER undo gate ===');
    const preMove = await page.evaluate(function () {
      return {
        data: window.__editorProbe.spawnData(0),
        ring: window.__editorProbe.spawnScreenPos(0),
        handle: window.__editorProbe.spawnHandleScreenPos(0),
        undo: window.__editorProbe.undoDepth()
      };
    });

    const armX = preMove.handle.x - preMove.ring.x;   // ring -> arrow tip == 4.0 world units
    const armY = preMove.handle.y - preMove.ring.y;
    const grabX = preMove.ring.x + (-armY) * 0.35;    // perpendicular, ~1.4 units out: the band
    const grabY = preMove.ring.y + (armX) * 0.35;

    await page.mouse.move(grabX, grabY);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) {
      await page.mouse.move(grabX + (120 * i / 6), grabY - (60 * i / 6));
    }
    await page.mouse.up();

    const postMove = await page.evaluate(function () {
      return {
        data: window.__editorProbe.spawnData(0),
        undo: window.__editorProbe.undoDepth()
      };
    });

    const movedX = Math.abs(postMove.data.position[0] - preMove.data.position[0]);
    const movedZ = Math.abs(postMove.data.position[2] - preMove.data.position[2]);
    const didMove = movedX > 0.01 || movedZ > 0.01;
    ok('dragging the ring MOVED the spawn', didMove,
      '(' + preMove.data.position[0].toFixed(1) + ',' + preMove.data.position[2].toFixed(1) + ' -> ' +
      postMove.data.position[0].toFixed(1) + ',' + postMove.data.position[2].toFixed(1) + ')');
    ok('the move pushed exactly one undo entry', postMove.undo === preMove.undo + 1,
      '(' + preMove.undo + ' -> ' + postMove.undo + ')');

    // "Ctrl+Z put it back" is satisfied by a spawn that NEVER MOVED — a negative assertion
    // is satisfied by a dead machine (Std 53). So it is only asked when the move actually
    // happened, and it says so out loud when it cannot be asked.
    if (didMove) {
      await page.keyboard.down('Control');
      await page.keyboard.press('KeyZ');
      await page.keyboard.up('Control');
      const restored = await page.evaluate(function () { return window.__editorProbe.spawnData(0); });
      ok('Ctrl+Z restores the spawn POSITION too',
        Math.abs(restored.position[0] - preMove.data.position[0]) < 0.01 &&
        Math.abs(restored.position[2] - preMove.data.position[2]) < 0.01,
        '(back to ' + restored.position[0].toFixed(1) + ',' + restored.position[2].toFixed(1) + ')');
    } else {
      console.log('  NOT ASKED  Ctrl+Z restores the spawn POSITION — the spawn never moved, so ' +
        '"it went back" would pass on a corpse. Not counted as a pass.');
    }

    console.log('\n=== page errors ===');
    ok('no uncaught errors in the editor', pageErrors.length === 0,
      pageErrors.length ? '(' + pageErrors[0].slice(0, 80) + ')' : '');
    if (dialogs.length) console.log('  note: dialogs raised during the run: ' + dialogs.join(' | '));

    // ── COVERAGE — DERIVED, never typed (Std 49). ──
    // The game axes are EMPTY and the empty brackets ARE the finding (Std 46): the map
    // editor drives no mode, no hero and no network role, so nothing this net does tells
    // you anything about the game. MAPS is read off what the harness actually SERVED —
    // a server-side fact, not a claim.
    console.log('\nCOVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[' + harness.servedMaps().join(',') + ']' +
      ' NET=[map-editor:boot,spawn-rotate-drag,undo,save]');

  } catch (e) {
    console.log('\nharness threw: ' + (e && e.message));
    await browser.close();
    await harness.stop();
    blocked('the driver could not complete: ' + (e && e.message));
  }

  await browser.close();
  await harness.stop();

  console.log('\n' + (failures ? 'RED' : 'GREEN') + ' — ' + (checks - failures) + '/' + checks + ' checks passed');
  console.log('NEEDS_GAME_LOOP=' + NEEDS_GAME_LOOP + ' NEEDS_ROUND=' + NEEDS_ROUND);
  process.exit(failures ? 1 : 0);
})();
