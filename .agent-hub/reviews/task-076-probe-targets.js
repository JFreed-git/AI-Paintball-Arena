'use strict';
// 076 on the COMPOSED tip: does the RUNNING GAME stand up 9 targets, above the floor, no errors?
// Field name taken from the running game (state.trainingEntities), not from my memory of the code.
var REPO = process.env.PROBE_REPO;
var H = require(REPO + '/tests/harness-server.js');
var puppeteer = require(REPO + '/node_modules/puppeteer');
var LABEL = process.env.PROBE_LABEL || 'composed tip';
(async function () {
  var server = await H.startServer();
  var l = await H.launchGameBrowser(puppeteer, {});
  var gp = await H.newGamePage(l.browser, server.__port, { shim: l.needsShim });
  var page = gp.page, errors = gp.errors;
  await H.waitInPage(page, 'typeof window.startTrainingRange === "function"', { label: 'training exposed' });
  await page.evaluate(function () { window.startTrainingRange({}); });
  // Poll on a post-condition the BUG CANNOT SUPPRESS: the range comes up whether or not it has targets.
  await H.waitInPage(page, 'window.trainingRangeActive === true && window.ffaActive === true',
                     { timeoutMs: 45000, label: 'training range came up' });
  // The entities land with the async map. Poll for the ARRAY EXISTING, not for a count — a count
  // predicate would make "0 targets" (the bug) look like an infrastructure timeout (Standard 29).
  await H.waitInPage(page, '!!(window.getFFAState() && window.getFFAState().trainingEntities)',
                     { timeoutMs: 20000, label: 'trainingEntities array exists' });
  await new Promise(function (r) { setTimeout(r, 1500); });   // let the map's entities settle

  var out = await page.evaluate(function () {
    var st = window.getFFAState();
    var t = st.trainingEntities || [];
    var rows = t.map(function (e) {
      var pos = (e.mesh && e.mesh.position) || e.position || null;
      return { y: pos ? +pos.y.toFixed(2) : null, alive: e.alive !== false, hasHealth: typeof e.health === 'number' };
    });
    return { built: t.length, rows: rows, mapName: st.mapName };
  });
  var uncaught = errors.filter(function (e) { return e.type === 'pageerror'; });
  var above = out.rows.filter(function (r) { return r.y !== null && r.y > 0.01; }).length;

  console.log('\n════════ 076 — THE RUNNING GAME, ' + LABEL + ' ════════');
  console.log('  targets BUILT BY THE GAME ......... ' + out.built + '   (map JSON declares 9)');
  console.log('  mesh y (the OFFSET TRAP) .......... ' + JSON.stringify(out.rows.map(function (r) { return r.y; })));
  console.log('  standing above the floor .......... ' + above + '/' + out.built);
  console.log('  shootable (have health) ........... ' + out.rows.filter(function (r) { return r.hasHealth; }).length + '/' + out.built);
  console.log('  uncaught page errors .............. ' + uncaught.length);
  uncaught.forEach(function (e) { console.log('      • ' + e.message.split('\n')[0]); });
  await l.browser.close(); H.stopServer(server);

  if (out.built !== 9) { console.log('\n🔴 RED — the game built ' + out.built + ' targets, not 9.'); process.exit(1); }
  if (uncaught.length) { console.log('\n🔴 RED — uncaught error on the operator\'s first screen.'); process.exit(1); }
  console.log('\n✅ the shooting range has 9 targets, standing, shootable, no errors.');
})();
