// Acceptance test for validate.js tier-2 server-start — the port-squat negative control
// (worker-7's finding, generalized). Drives the REAL startServer() from validate.js:
//   POSITIVE control — a free port → our server.js binds, prints its own line → trusted (green).
//   NEGATIVE control — squat the port first → startServer must fail LOUD, not resolve against
//     the squatter (which would let the smoke test silently pass on someone else's process).
// A green tier-2 is only trustworthy if this negative control can go red — run it to prove it can.
//
// Usage (from a checkout that has node_modules — same requirement as `npm test`):
//   /opt/homebrew/bin/node tools/verify-tier2-controls.js
const net = require('net');
const { startServer, stopServer, findFreePort } = require('../validate.js');

function squat(port) {
  return new Promise(function (resolve) {
    var s = net.createServer(function (sock) { sock.end(); });
    s.listen(port, '0.0.0.0', function () { resolve(s); });
  });
}

(async () => {
  var fails = 0;

  // ── POSITIVE control: a free port → our server.js binds and prints its own line → resolves.
  var portA = await findFreePort();
  try {
    var child = await startServer(portA);
    console.log('PASS — positive control: our server started on a free port (' + portA + ') and was trusted');
    await stopServer(child);
  } catch (e) {
    fails++;
    console.log('FAIL — positive control: startServer rejected a legitimate start: ' + e.message);
  }

  // ── NEGATIVE control: squat the port, THEN start server.js on it → must reject LOUD, not
  //    resolve (which would mean the smoke test proceeds and talks to the squatter).
  var portB = await findFreePort();
  var squatter = await squat(portB);
  var t0 = Date.now();
  try {
    var child2 = await startServer(portB);
    fails++;
    console.log('FAIL — negative control: startServer RESOLVED against a squatted port ' + portB + ' — it would test the squatter, not our tree');
    await stopServer(child2);
  } catch (e) {
    console.log('PASS — negative control: squatted port ' + portB + ' produced a LOUD failure in ' + (Date.now() - t0) + 'ms: "' + e.message + '"');
  }
  squatter.close();

  console.log('\n' + (fails === 0 ? 'BOTH CONTROLS PASS' : fails + ' control(s) FAILED'));
  process.exit(fails ? 1 : 0);
})().catch(function (e) { console.error('HARNESS ERROR', e); process.exit(2); });
