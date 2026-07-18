// tools/measure-lobby-start.js — Task 094 measurement + proof harness.
//
// THE QUESTION (leader's refocus): after the host clicks "Start" in the lobby, the player sits on the
// LOBBY SCREEN with no visual indicator while the match boots. This harness measures that transition —
// click-to-game-view — and, critically, whether ANY progress feedback is shown during it.
//
// It drives the REAL lobby Start button (#lobbyStartBtn, bound at init by bindLobbyUI). The transition
// it measures (startFFASession sets window.ffaActive=true + hides the lobby menu) is SYNCHRONOUS DOM +
// a trivial socket round-trip — it does NOT depend on the rAF game loop — so this runs on puppeteer's
// bundled "Chrome for Testing" (headless), never the operator's real Chrome (no channel:'chrome').
//
// SELF-BOOT, EPHEMERAL PORT, PROVENANCE: server via tests/harness-server.js (Standard 25 / task 054).
// LOAD-IMMUNE: we POLL the post-condition (ffaActive / feedback element), never a fixed sleep (Std 24).
//
// Exit: 0 = ran and printed a verdict; 2 = BLOCKED (could not run — never a red, never a green).

'use strict';
const path = require('path');
const puppeteer = require('puppeteer');
const H = require('./../tests/harness-server.js');

// How many AI bots the host launches with — a realistic solo-vs-bots match (what the operator plays).
const BOT_COUNT = Number(process.env.MEASURE_BOTS || 3);
const MAP_NAME = process.env.MEASURE_MAP || '__default__';
const POLL_MS = 8;
const TRANSITION_CEILING_MS = 30000;

function blocked(msg) {
  console.error('BLOCKED (exit 2): ' + msg);
  process.exit(2);
}

(async () => {
  let server, browser;
  try {
    server = await H.startServer();               // ephemeral port + provenance guard
  } catch (e) {
    blocked('server did not boot: ' + (e && e.message || e));
  }
  const port = server.__port;
  const errors = [];
  try {
    browser = await puppeteer.launch({ headless: 'new', args: H.CHROME_ARGS });
    const page = await browser.newPage();
    page.on('pageerror', (err) => errors.push('pageerror: ' + ((err && err.message) || err)));
    page.on('console', (m) => { if (m.type() === 'error') {
      const t = m.text();
      if (t.indexOf('Failed to load resource') === -1) errors.push('console.error: ' + t);
    }});
    page.on('dialog', (d) => { errors.push('DIALOG: ' + d.message()); d.dismiss().catch(() => {}); });

    await page.goto('http://localhost:' + port, { waitUntil: 'networkidle2', timeout: H.PAGE_READY_MS });
    await H.waitInPage(page,
      'typeof window.startFFAHost === "function" && typeof window.io === "function" && !!document.getElementById("lobbyStartBtn")',
      { label: 'game scripts + io + lobby Start button present' });

    // Set up lobby-as-host minimal-but-faithful state, and CREATE THE ROOM on our own server so the
    // real Start handler's emit('startGame') acks ok. Same socket creates the room and is set as the
    // lobby socket, so the server's host check (socket.id === room.hostId) passes.
    const setup = await page.evaluate(async (opts) => {
      return await new Promise((resolve) => {
        const roomId = 'MEASURE1';
        const settings = { killLimit: 10, maxPlayers: 8, mapName: opts.mapName, rounds: 3, mode: 'ffa', playerName: 'Player 1' };
        const sock = window.io();
        window._lobbySocket = sock;
        const done = (v) => resolve(v);
        sock.on('connect_error', (e) => done({ ok: false, error: 'connect_error: ' + (e && e.message) }));
        sock.on('connect', () => {
          sock.emit('createRoom', roomId, settings, (res) => {
            if (!res || !res.ok) { done({ ok: false, error: 'createRoom: ' + (res && res.error) }); return; }
            const rid = res.roomId || roomId;
            const aiSlots = {};
            for (let i = 1; i <= opts.bots; i++) aiSlots[i] = { hero: 'marksman', difficulty: 'Medium', team: 0 };
            window._lobbyState = {
              roomId: rid, isHost: true, ready: true, playerList: [],
              aiSlots: aiSlots, teamAssignments: {}, maxPlayers: 8, joinedFrom: 'gameSetupMenu'
            };
            window.gameSetupConfig = {
              mapName: opts.mapName, mapData: null, mode: 'ffa',
              rounds: 3, killLimit: 10, maxPlayers: 8, noRespawns: false
            };
            done({ ok: true, roomId: rid, socketId: sock.id });
          });
        });
      });
    }, { bots: BOT_COUNT, mapName: MAP_NAME });

    if (!setup.ok) blocked('lobby host setup failed: ' + setup.error);

    // Instrument the transition. Wrap window.startFFAHost to stamp when the client-side boot begins
    // (so we can split server-ack latency from client build time). Everything else is polled.
    await page.evaluate(() => {
      window.__marks = {};
      const orig = window.startFFAHost;
      window.startFFAHost = function () { window.__marks.hostEntry = performance.now(); return orig.apply(this, arguments); };
    });

    // Drive the REAL Start button and poll for the game view. Each poll iteration also samples whether
    // a "starting match" feedback indicator is visible — this is the load-bearing observation for the
    // fix (before: never seen; after: seen for the whole window).
    const r = await page.evaluate(async (cfg) => {
      const btn = document.getElementById('lobbyStartBtn');
      if (!btn) return { ok: false, error: 'no lobbyStartBtn at click time' };
      const lobbyMenu = document.getElementById('lobbyMenu');

      // Feedback probe: is a "starting/loading the match" overlay VISIBLE right now? Uses computed
      // style, NOT offsetParent — a position:fixed overlay has offsetParent === null even when fully
      // visible, so an offsetParent check would report "invisible" for exactly this element and hand
      // back a false GREEN-is-RED. The generic .hidden class sets display:none, so this catches it.
      function feedbackVisible() {
        const el = document.getElementById('matchLoadingOverlay') || document.getElementById('matchStartingOverlay');
        if (!el) return false;
        const cs = getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0;
      }

      const t0 = performance.now();
      window.__marks.click = t0;
      let feedbackSeen = false;
      let feedbackFirstSeenMs = null;

      btn.click();

      const started = await new Promise((resolve) => {
        const deadline = t0 + cfg.ceiling;
        (function poll() {
          if (feedbackVisible()) {
            if (!feedbackSeen) feedbackFirstSeenMs = performance.now() - t0;
            feedbackSeen = true;
          }
          if (window.ffaActive === true) { resolve(true); return; }
          if (performance.now() > deadline) { resolve(false); return; }
          setTimeout(poll, cfg.pollMs);
        })();
      });

      const t1 = performance.now();
      const hostEntry = window.__marks.hostEntry;
      return {
        ok: started,
        clickToGameViewMs: t1 - t0,
        serverAckLatencyMs: (typeof hostEntry === 'number') ? (hostEntry - t0) : null,   // click -> startFFAHost entry
        clientBuildMs: (typeof hostEntry === 'number') ? (t1 - hostEntry) : null,        // startFFAHost entry -> ffaActive
        feedbackSeen: feedbackSeen,
        feedbackFirstSeenMs: feedbackFirstSeenMs,
        lobbyMenuHiddenAtEnd: lobbyMenu ? lobbyMenu.classList.contains('hidden') : null
      };
    }, { pollMs: POLL_MS, ceiling: TRANSITION_CEILING_MS });

    if (!r.ok) blocked('game view never appeared (ffaActive stayed false ' + TRANSITION_CEILING_MS + 'ms after Start): ' + JSON.stringify(r) + ' | errors: ' + JSON.stringify(errors));

    console.log('=== Task 094 — lobby Start -> game-view transition ===');
    console.log('  map: ' + MAP_NAME + '   bots: ' + BOT_COUNT);
    console.log('  click -> game view visible : ' + r.clickToGameViewMs.toFixed(1) + ' ms');
    console.log('    server ack latency        : ' + (r.serverAckLatencyMs == null ? 'n/a' : r.serverAckLatencyMs.toFixed(1) + ' ms'));
    console.log('    client build (arena+bots) : ' + (r.clientBuildMs == null ? 'n/a' : r.clientBuildMs.toFixed(1) + ' ms'));
    console.log('  progress feedback shown during the wait : ' + (r.feedbackSeen ? ('YES (first at +' + r.feedbackFirstSeenMs.toFixed(0) + ' ms)') : 'NO — lobby sat frozen with no indicator'));
    console.log('  lobby menu hidden at end : ' + r.lobbyMenuHiddenAtEnd);
    if (errors.length) console.log('  page errors: ' + JSON.stringify(errors, null, 2));
    console.log('VERDICT: ' + (r.feedbackSeen ? 'FEEDBACK PRESENT' : 'NO FEEDBACK (bug present)'));

    // --assert-feedback turns this from a measurement into a pass/fail gate: the transition MUST show
    // progress feedback. It goes RED (exit 1) on the unfixed tree (no overlay) and GREEN on the fix —
    // the differential that proves the check is non-vacuous (run it both ways; see the result file).
    if (process.argv.indexOf('--assert-feedback') !== -1) {
      if (!r.feedbackSeen) {
        console.error('FAIL (exit 1): no progress feedback was visible at any point during the lobby->game-view transition.');
        process.exit(1);
      }
      console.log('PASS: progress feedback was visible during the transition.');
    }
    process.exit(0);
  } catch (e) {
    blocked('unexpected: ' + (e && e.stack || e) + ' | errors: ' + JSON.stringify(errors));
  } finally {
    try { if (browser) await browser.close(); } catch (e) {}
    try { if (server) await H.stopServer(server); } catch (e) {}
  }
})();
