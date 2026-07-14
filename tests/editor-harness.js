'use strict';
/**
 * editor-harness.js — serve the dev workbench (dev.html + mapEditor.js) to a headless
 * browser so the map editor can actually be EXECUTED by a test.
 *
 * WHY THIS EXISTS AND WHY IT IS NOT server.js
 * ------------------------------------------------------------------------------
 * `mapEditor.js` is ~3,500 lines of the operator's authoring tool and NO test has ever
 * executed one of them. Two workers had to verify tasks 090 and 091 by *reading* the
 * code, because there was nothing to run. This is the missing runner.
 *
 * The game server refuses to serve it, ON PURPOSE:
 *
 *     server.js:29   // Block dev workbench files from being served to LAN players
 *     server.js:30   var DEV_BLOCKED = ['/dev.html', ... '/mapEditor.js', ...];
 *
 * That is a deliberate security posture — a LAN player must not be able to open the
 * workbench — and a test is not a reason to weaken it. So this harness serves the dev
 * files itself, and it does so ONLY on 127.0.0.1. It is not a second game server and it
 * must never grow into one.
 *
 * MAPS ARE READ-ONLY. The editor's Save path is answered, but writes are captured in
 * memory and handed back to the test instead of touching maps/*.json. A test that can
 * overwrite the operator's maps is a test that will eventually overwrite the operator's
 * maps. `savedMaps()` lets a test assert what WOULD have been written, which is the
 * question round-trip tests actually want to ask.
 *
 * Exit-code contract (the crew's, adopted here):
 *   0 = pass · 1 = RED, the code is broken · 2 = BLOCKED, the harness could not ask.
 * A harness that cannot start must exit 2, never 0 — "could not run" is not "passed".
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg'
};

/**
 * Start the harness on an OS-assigned free port, bound to loopback.
 *
 * The port is never hardcoded: a hardcoded port is a bet that nothing else on the box
 * holds it, and when that bet loses you do not get an error — you get a STRANGER's
 * server answering your requests, and a test that measures somebody else's product.
 * `tests/harness-server.js` learned this the hard way; the same rule applies here.
 */
function startEditorHarness() {
  const saved = Object.create(null);   // mapName -> the JSON the editor tried to save
  const served = [];                   // map names the editor actually FETCHED

  return new Promise(function (resolve, reject) {
    const server = http.createServer(function (req, res) {
      let url;
      try {
        url = decodeURIComponent(req.url.split('?')[0]);
      } catch (e) {
        res.writeHead(400).end();
        return;
      }

      // ── read-only maps API (the two endpoints the editor actually loads with) ──
      if (url === '/api/maps' && req.method === 'GET') {
        let names = [];
        try {
          names = fs.readdirSync(path.join(ROOT, 'maps'))
            .filter(function (f) { return f.endsWith('.json'); })
            .map(function (f) { return f.slice(0, -5); });
        } catch (e) { /* no maps dir -> empty list, and the test will say so */ }
        res.writeHead(200, { 'Content-Type': TYPES['.json'] });
        res.end(JSON.stringify(names));
        return;
      }

      const mapGet = url.match(/^\/api\/maps\/([A-Za-z0-9_\-]+)$/);
      if (mapGet && req.method === 'GET') {
        const file = path.join(ROOT, 'maps', mapGet[1] + '.json');
        if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
        // Record what we ACTUALLY SERVED. This is a server-side observation — the
        // request happened, on this socket, and we answered it. A net's coverage line
        // must be DERIVED from something that happened, never typed by its author
        // (Std 49): a hand-written `MAPS=[Arena]` stays true-looking forever, including
        // on the day the fetch 404s and the editor stands up an empty map instead.
        if (served.indexOf(mapGet[1]) === -1) served.push(mapGet[1]);
        res.writeHead(200, { 'Content-Type': TYPES['.json'] });
        res.end(fs.readFileSync(file, 'utf8'));
        return;
      }

      // ── SAVE: captured, never written. See the header. ──
      if (mapGet && (req.method === 'POST' || req.method === 'PUT')) {
        let body = '';
        req.on('data', function (c) { body += c; });
        req.on('end', function () {
          try {
            saved[mapGet[1]] = JSON.parse(body);
            res.writeHead(200, { 'Content-Type': TYPES['.json'] });
            res.end('{"ok":true,"captured":true}');
          } catch (e) {
            res.writeHead(400, { 'Content-Type': TYPES['.json'] });
            res.end('{"ok":false,"error":"unparseable JSON"}');
          }
        });
        return;
      }

      // ── static, INCLUDING the dev files server.js deliberately blocks ──
      let rel = url === '/' ? '/dev.html' : url;
      const file = path.normalize(path.join(ROOT, rel));
      // Never serve outside the repo, even if a test asks. A path-traversal in a test
      // harness is still a path-traversal.
      if (file.indexOf(ROOT) !== 0 || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });

    server.on('error', reject);

    // 127.0.0.1, not 0.0.0.0: this thing serves the workbench, and the workbench is
    // exactly what server.js refuses to expose to the network.
    server.listen(0, '127.0.0.1', function () {
      const port = server.address().port;
      resolve({
        port: port,
        url: 'http://127.0.0.1:' + port + '/dev.html',
        savedMaps: function () { return saved; },
        servedMaps: function () { return served.slice(); },
        stop: function () {
          return new Promise(function (r) { server.close(function () { r(); }); });
        }
      });
    });
  });
}

module.exports = { startEditorHarness: startEditorHarness };
