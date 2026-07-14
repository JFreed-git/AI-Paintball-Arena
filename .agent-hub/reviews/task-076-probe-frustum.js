'use strict';
// THE HONEST GATE (worker-3's, and it is the one my own 076 probe should have had):
// boot the range, DO NOT TOUCH THE CAMERA, and ask the ENGINE how many targets are IN VIEW.
//
// A count of entities cannot fail on a wall. `grep -c id` reads 9 on the broken range and 9 on the
// fixed one. THE FRUSTUM CANNOT: it asks the question the player asks — "can I see anything?"
// Uses THREE's own Frustum against the real camera matrices — not my arithmetic.
var REPO = process.env.PROBE_REPO;
var H = require(REPO + '/tests/harness-server.js');
var puppeteer = require(REPO + '/node_modules/puppeteer');
var LABEL = process.env.PROBE_LABEL || 'tree';
(async function () {
  var server = await H.startServer();
  var l = await H.launchGameBrowser(puppeteer, {});
  var gp = await H.newGamePage(l.browser, server.__port, { shim: l.needsShim });
  var page = gp.page, errors = gp.errors;
  await H.waitInPage(page, 'typeof window.startTrainingRange === "function"', { label: 'training exposed' });
  await page.evaluate(function () { window.startTrainingRange({}); });
  await H.waitInPage(page, 'window.trainingRangeActive === true && window.ffaActive === true',
                     { timeoutMs: 45000, label: 'training range came up' });
  await H.waitInPage(page, '!!(window.getFFAState() && window.getFFAState().trainingEntities)',
                     { timeoutMs: 20000, label: 'trainingEntities exist' });
  await new Promise(function (r) { setTimeout(r, 1500); });

  var out = await page.evaluate(function () {
    var st = window.getFFAState();
    var t = st.trainingEntities || [];
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    var m = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    var frustum = new THREE.Frustum().setFromProjectionMatrix(m);
    var camPos = camera.position.clone();
    var fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();

    var visible = 0, nearest = null, rows = [];
    for (var i = 0; i < t.length; i++) {
      var g = t[i].group || t[i].mesh;
      if (!g) continue;
      var p = g.position.clone();
      var inView = frustum.containsPoint(p);
      var to = p.clone().sub(camPos);
      var dist = to.length();
      var deg = THREE.MathUtils.radToDeg(fwd.angleTo(to.clone().normalize()));
      if (inView) visible++;
      if (!nearest || dist < nearest.dist) nearest = { dist: dist, deg: deg };
      rows.push({ inView: inView, dist: +dist.toFixed(1), deg: +deg.toFixed(0) });
    }
    return { n: t.length, visible: visible, nearest: nearest, rows: rows,
             cam: [+camPos.x.toFixed(1), +camPos.y.toFixed(1), +camPos.z.toFixed(1)] };
  });

  console.log('\n════════ FRUSTUM — ' + LABEL + ' ════════');
  console.log('  camera at ......................... ' + JSON.stringify(out.cam));
  console.log('  targets built ..................... ' + out.n);
  console.log('  🎯 IN THE PLAYER\'S VIEW ........... ' + out.visible + ' of ' + out.n);
  if (out.nearest) console.log('  nearest target .................... ' + out.nearest.dist + 'm @ ' + out.nearest.deg.toFixed(0) + '° off-axis');
  console.log('  per-target (dist / off-axis) ...... ' +
    out.rows.map(function (r) { return (r.inView ? '✅' : '❌') + r.dist + 'm/' + r.deg + '°'; }).join('  '));
  var uncaught = errors.filter(function (e) { return e.type === 'pageerror'; });
  console.log('  uncaught page errors .............. ' + uncaught.length);
  await l.browser.close(); H.stopServer(server);
  if (out.visible === 0) { console.log('\n🔴 RED — the player spawns looking at NOTHING. Nine targets, zero on screen.'); process.exit(1); }
  console.log('\n✅ the player can see ' + out.visible + ' of ' + out.n + ' targets without moving.');
})();
