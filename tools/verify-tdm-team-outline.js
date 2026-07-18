/**
 * tools/verify-tdm-team-outline.js — in TDM, is EVERY player outlined in their team's color?
 *
 * Task 099. The operator: "Given that the spawns are colored in TDM, all players should be
 * outlined in the color of their team."
 *
 * WHAT IT OBSERVES (the mechanism, not a consequence — pinned Standard "spy on the mechanism"):
 *   For each player entity in a live TDM host match it reads the ACTUAL outline meshes that
 *   Player.setTeamOutline() builds as children of the entity's _meshGroup (userData.isOutline),
 *   and compares their material color to the team's color (getTeamColor). It does NOT ask "was
 *   setTeamOutline called" (that echoes the wiring); it asks "does a team-colored outline shell
 *   actually exist on the rendered mesh".
 *
 * WHY IT CAN GO RED: run against a tree where a player class is not wired, that player reports
 *   outlineCount:0 → RED. The FFA control proves the spy is not always-green: in FFA every player
 *   MUST have zero team outline, so a spy that reported outlines unconditionally would fail the
 *   control.
 *
 * Local player note: the local (host) player's _meshGroup is hidden (cameraAttached), so its
 * outline is never seen by the local operator — but it IS what remote clients render, so the
 * task requires it too. We assert the outline meshes EXIST on the entity regardless of local
 * visibility (a remote peer builds its own mesh from the snapshot; the host-local entity carrying
 * the outline is the source of truth for team identity).
 *
 * Usage:
 *   NODE_PATH=/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena/node_modules \
 *     node tools/verify-tdm-team-outline.js
 *   (NODE_PATH lets the spawned server.js resolve express from the main install; this worktree
 *    has no node_modules. puppeteer resolves via tools/require-puppeteer.js.)
 *
 * Exit: 0 = every TDM player outlined in team color AND no FFA outline (GREEN).
 *       1 = a real RED (a player class unoutlined, wrong color, or an FFA outline leaked).
 *       2 = could-not-finish (infrastructure — never a verdict).
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('./require-puppeteer');
const { startServer, stopServer } = require('../tests/harness-server.js');

const T = 120000;
const ARENA = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'maps', 'Arena.json'), 'utf8'));

// Bots: team:0 makes modeFFA's assignTeam() distribute them across the map's team spawns.
const AI_CONFIGS = [
  { hero: 'marksman', difficulty: 'Easy', team: 0 },
  { hero: 'slicer',   difficulty: 'Easy', team: 0 },
  { hero: 'brawler',  difficulty: 'Easy', team: 0 }
];

function log(s) { process.stdout.write(s + '\n'); }

// Read every player's outline reality out of the live game state.
async function readOutlines(page, mode) {
  return page.evaluate(function (mode) {
    var st = window.getFFAState && window.getFFAState();
    if (!st || !st.players) return { error: 'no FFA state / players' };
    // Expected color comes from the game's OWN owner (teamColors.js), not a hand-copied
    // mirror — a mirror would drift the moment the canonical direction changes and this
    // net would false-red (Task 110 / Std 6). window.getTeamColor returns null for teamless.
    if (typeof window.getTeamColor !== 'function') return { error: 'window.getTeamColor missing (teamColors.js not loaded)' };
    var out = [];
    var ids = Object.keys(st.players);
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var entry = st.players[id];
      var e = entry && entry.entity;
      if (!e || !e._meshGroup) continue;
      // Count the outline shell meshes and collect their colors from the real mesh graph.
      var outlineColors = [];
      var kids = e._meshGroup.children || [];
      for (var k = 0; k < kids.length; k++) {
        if (kids[k].userData && kids[k].userData.isOutline && kids[k].material && kids[k].material.color) {
          outlineColors.push(kids[k].material.color.getHex());
        }
      }
      var team = entry.team || 0;
      var expected = window.getTeamColor(team);
      var colorOK = outlineColors.length > 0 && outlineColors.every(function (c) { return c === expected; });
      out.push({
        id: id,
        isLocal: id === st.localId,
        isAI: !!entry.isAI,
        team: team,
        outlineCount: outlineColors.length,
        outlineColors: outlineColors.map(function (c) { return '0x' + c.toString(16); }),
        expectedColor: expected == null ? null : ('0x' + expected.toString(16)),
        colorMatchesTeam: colorOK
      });
    }
    return { mode: mode, localId: st.localId, players: out };
  }, mode);
}

async function bootMatch(page, settings) {
  await page.goto('http://localhost:' + page.__port, { waitUntil: 'networkidle2', timeout: T });
  await page.waitForFunction('typeof window.startFFAHost === "function"', { timeout: T, polling: 100 });
  await page.waitForFunction('!!(window.HEROES||[]).length', { timeout: T, polling: 100 });
  await page.evaluate(function (s) { window.startFFAHost('OUTLINE_' + s.mode.toUpperCase(), s); }, settings);
  // Players (host + bots) are created synchronously inside startFFASession after the createRoom
  // ack. Poll for the full roster (host + all bots) rather than a fixed sleep (Standard 24).
  var expected = 1 + AI_CONFIGS.length;
  await page.waitForFunction(
    'window.getFFAState && window.getFFAState() && window.getFFAState().players && ' +
    'Object.keys(window.getFFAState().players).length >= ' + expected,
    { timeout: 30000, polling: 100 });
}

(async () => {
  const server = await startServer();
  const port = server.__port;
  const browser = await puppeteer.launch({
    headless: 'new', timeout: T, protocolTimeout: T,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader']
  });
  let exitCode = 2;
  try {
    // ── TDM: every player must carry a team-colored outline ──
    const tdmPage = await browser.newPage();
    tdmPage.__port = port;
    const tErrs = [];
    tdmPage.on('pageerror', e => tErrs.push((e.message || String(e)).slice(0, 120)));
    await bootMatch(tdmPage, { mode: 'tdm', mapData: ARENA, aiConfigs: AI_CONFIGS });
    const tdm = await readOutlines(tdmPage, 'tdm');

    // ── Rebuild arm: a hero swap rebuilds the mesh (rebuildMesh disposes the outline shells).
    // The outline must SURVIVE — assert the mechanism, not just the initial spawn (requirement #3).
    const rebuilt = await tdmPage.evaluate(() => {
      var st = window.getFFAState && window.getFFAState();
      if (!st || !st.players) return { error: 'no state' };
      // Pick a teamed bot (has a mesh, is not camera-hidden) and swap its hero.
      var ids = Object.keys(st.players);
      var targetId = null;
      for (var i = 0; i < ids.length; i++) {
        if ((st.players[ids[i]].team || 0) > 0 && st.players[ids[i]].isAI) { targetId = ids[i]; break; }
      }
      if (!targetId) return { error: 'no teamed bot to rebuild' };
      var entry = st.players[targetId];
      var before = (entry.entity._outlineMeshes || []).length;
      var newHero = entry.heroId === 'brawler' ? 'marksman' : 'brawler';
      if (typeof window.applyHeroToPlayer !== 'function') return { error: 'applyHeroToPlayer missing' };
      window.applyHeroToPlayer(entry.entity, newHero);  // <- rebuilds the mesh
      var kids = entry.entity._meshGroup.children || [];
      var after = 0, colors = [];
      for (var k = 0; k < kids.length; k++) {
        if (kids[k].userData && kids[k].userData.isOutline && kids[k].material) {
          after++; colors.push('0x' + kids[k].material.color.getHex().toString(16));
        }
      }
      var expected = '0x' + window.getTeamColor(entry.team || 1).toString(16);
      return { targetId: targetId, team: entry.team, before: before, after: after,
               colors: colors, expected: expected,
               survived: after > 0 && colors.every(function (c) { return c === expected; }) };
    });

    // ── FFA control: NO player may carry a team outline ──
    const ffaPage = await browser.newPage();
    ffaPage.__port = port;
    await bootMatch(ffaPage, { mode: 'ffa', mapData: ARENA, aiConfigs: AI_CONFIGS });
    const ffa = await readOutlines(ffaPage, 'ffa');

    await browser.close();
    await stopServer(server);

    log('\n  ══ TDM — every player should be outlined in team color ══');
    if (tdm.error) { log('  🔴 ' + tdm.error); process.exit(1); }
    let tdmFail = 0;
    tdm.players.forEach(p => {
      const role = p.isLocal ? 'LOCAL' : (p.isAI ? 'bot' : 'remote');
      const ok = p.team > 0 ? (p.colorMatchesTeam ? '✅' : '🔴') : '—';
      if (p.team > 0 && !p.colorMatchesTeam) tdmFail++;
      log('    ' + ok + ' ' + role.padEnd(6) + ' ' + p.id.padEnd(22) +
          ' team=' + p.team + ' outlines=' + p.outlineCount +
          ' color=' + (p.outlineColors.join(',') || 'none') +
          ' expected=' + (p.expectedColor || 'n/a'));
    });
    if (tErrs.length) log('    page errors: ' + tErrs.slice(0, 3).join(' | '));

    log('\n  ══ FFA control — NO player may carry a team outline ══');
    let ffaLeak = 0;
    ffa.players.forEach(p => {
      const leaked = p.outlineCount > 0;
      if (leaked) ffaLeak++;
      log('    ' + (leaked ? '🔴' : '✅') + ' ' + (p.isLocal ? 'LOCAL' : (p.isAI ? 'bot' : 'remote')).padEnd(6) +
          ' ' + p.id.padEnd(22) + ' team=' + p.team + ' outlines=' + p.outlineCount);
    });

    log('\n  ══ Rebuild arm — outline must SURVIVE a hero/model rebuild ══');
    let rebuildFail = 0;
    if (rebuilt.error) {
      log('    🔴 ' + rebuilt.error); rebuildFail = 1;
    } else {
      log('    ' + (rebuilt.survived ? '✅' : '🔴') + ' bot ' + rebuilt.targetId +
          ' team=' + rebuilt.team + ' outlines ' + rebuilt.before + ' -> ' + rebuilt.after +
          ' color=' + (rebuilt.colors.join(',') || 'none') + ' expected=' + rebuilt.expected);
      if (!rebuilt.survived) rebuildFail = 1;
    }

    const tdmTeamed = tdm.players.filter(p => p.team > 0).length;
    log('\n  ── verdict ──');
    log('    TDM players with team>0 : ' + tdmTeamed + '/' + tdm.players.length);
    log('    TDM unoutlined/mismatch : ' + tdmFail);
    log('    outline survives rebuild: ' + (rebuildFail ? '🔴 NO' : '✅ yes'));
    log('    FFA team-outline leaks  : ' + ffaLeak);

    // Preconditions asserted explicitly (Standard 16): the TDM scenario must actually have teamed
    // players, or the green is vacuous.
    if (tdmTeamed < tdm.players.length) {
      log('    🔴 PRECONDITION: not every TDM player got a team — scenario is not exercising the bug.');
      exitCode = 1;
    } else if (tdmFail > 0 || ffaLeak > 0 || rebuildFail > 0) {
      exitCode = 1;
    } else {
      log('    ✅ every TDM player outlined in team color; survives rebuild; no FFA leak.');
      exitCode = 0;
    }
  } catch (e) {
    try { await browser.close(); } catch (_) {}
    try { await stopServer(server); } catch (_) {}
    log('  could not finish: ' + (e && e.message));
    exitCode = 2;
  }
  process.exit(exitCode);
})();
