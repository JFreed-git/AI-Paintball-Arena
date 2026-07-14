// Acceptance test for tests/harness-server.js — the ONE shared test-server boot module (task 070).
// A green here is only trustworthy if the negative control can go red, so this proves both:
//   POSITIVE — startServer() auto-picks a free port, boots OUR server.js, resolves with child.__port.
//   NEGATIVE — squat the port first → startServer(port) must reject LOUD + FAST (not resolve against
//              the squatter, which would let every harness silently test someone else's process).
//
// Usage (from a checkout with node_modules): /opt/homebrew/bin/node tools/verify-harness-server.js
const net = require('net');
const { findFreePort, startServer, stopServer } = require('../tests/harness-server.js');

function squat(port) {
  return new Promise(function (resolve) {
    var s = net.createServer(function (sock) { sock.end(); });
    s.listen(port, '0.0.0.0', function () { resolve(s); });
  });
}

(async () => {
  var fails = 0;

  // POSITIVE control — a free port → our server.js binds, prints its own line → resolves.
  try {
    var child = await startServer();
    if (!child.__port) throw new Error('resolved child carried no __port');
    console.log('PASS — positive: booted our server on ephemeral port ' + child.__port + ' (its own listening line, our port)');
    await stopServer(child);
  } catch (e) {
    fails++;
    console.log('FAIL — positive: startServer rejected a legitimate start: ' + e.message);
  }

  // NEGATIVE control — squat the port, THEN start on it → must reject loud, not resolve.
  var port = await findFreePort();
  var squatter = await squat(port);
  var t0 = Date.now();
  try {
    var child2 = await startServer(port);
    fails++;
    console.log('FAIL — negative: startServer RESOLVED against a squatted port ' + port + ' — it would test the squatter, not our tree');
    await stopServer(child2);
  } catch (e) {
    console.log('PASS — negative: squatted port ' + port + ' produced a LOUD failure in ' + (Date.now() - t0) + 'ms: "' + e.message + '"');
  }
  squatter.close();

  console.log('\n' + (fails === 0 ? 'harness-server: BOTH CONTROLS PASS' : fails + ' control(s) FAILED'));
  process.exit(fails ? 1 : 0);
})().catch(function (e) { console.error('HARNESS ERROR', e); process.exit(2); });
