// tests/test-team-colors.js — TIER-1 net for Task 110 (team-color single source of truth).
//
// THE USER-VISIBLE BUG IT PINS: the color a team-T player wears (outline / lobby dot) must
// equal the color of the team-T spawn ring they stand on, for every team. Before 110 four
// separate tables disagreed — the "spawn family" made team 1 RED, the "player family" made
// team 1 BLUE — so a team-1 player wore a BLUE outline while standing on a RED ring.
//
// HOW IT ASSERTS (Std 10 — could this pass if nothing was fixed? No): it loads the ONE owner
// (teamColors.js) and, for each of the four consumer files, resolves "what color does team T
// get HERE" from the ACTUAL file text — if the file still declares its own team→color table
// (the pre-110 / drift state) it reads that table and compares it to the canonical; if the
// file has no table it must instead REFERENCE the owner (assert the consumption, not just the
// absence of a copy). A disagreement, or a table that neither matches nor delegates, is a RED
// naming the file + team + both colors.
//
// RED-FIRST PROOF: keep teamColors.js + this test, revert ONLY the four consumers to their
// pre-110 tables (git checkout <base> -- modeFFA.js mapFormat.js mapEditor.js menuNavigation.js)
// and run — team 1 resolves RED via the spawn family and BLUE via the player family, so this
// exits 1 naming the disagreement (RIGHT reason, not a missing file). GREEN once every consumer
// reads window.getTeamColor / window.getTeamColorCSS.
//
// Pure Node (fs / path / vm) — no clock API, no server, no browser. Load-immune tier-1: its
// verdict does not depend on how busy the box is, so it never needs a quiet window.
'use strict';
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ROOT = path.join(__dirname, '..');
var fails = [];
// COVERAGE is EMITTED FROM THE RUN (070 aggregator format, Std over-claim guard): every check
// group pushes its tag as it actually executes, and the NET=[…] line below is built from these —
// never hand-typed. This net is STATIC (it reads source, drives no match), so its MODES/ROLES/
// HEROES/MAPS axes are honestly empty — an audited zero, not an unaudited hole.
var covered = [];
function check(cond, msg) { if (!cond) fails.push(msg); }
function cover(tag) { if (covered.indexOf(tag) === -1) covered.push(tag); }
function readRepo(f) { return fs.readFileSync(path.join(ROOT, f), 'utf8'); }

// ── Load the canonical owner in a vm with a bare window stub ──
var sandbox = { window: {} };
vm.createContext(sandbox);
try {
  vm.runInContext(readRepo('teamColors.js'), sandbox, { filename: 'teamColors.js' });
} catch (e) {
  console.log('TEAM-COLOR NET: could not load teamColors.js — ' + e.message);
  process.exit(1);
}
var getTeamColor = sandbox.window.getTeamColor;
var getTeamColorCSS = sandbox.window.getTeamColorCSS;

if (typeof getTeamColor !== 'function' || typeof getTeamColorCSS !== 'function') {
  console.log('TEAM-COLOR NET: teamColors.js must export window.getTeamColor AND window.getTeamColorCSS');
  process.exit(1);
}

var TEAMS = [1, 2, 3, 4];

// ── A) the owner is well-formed ──
var canon = {};
TEAMS.forEach(function (t) { canon[t] = getTeamColor(t); });
TEAMS.forEach(function (t) {
  check(typeof canon[t] === 'number', 'getTeamColor(' + t + ') must return a hex int, got ' + canon[t]);
});
cover('owner:hex-ints');
check(new Set(TEAMS.map(function (t) { return canon[t]; })).size === TEAMS.length,
  'each team must have a DISTINCT color; got ' + TEAMS.map(function (t) { return '0x' + canon[t].toString(16); }).join(', '));
cover('owner:distinct-colors');
// CSS derives from the same hex
TEAMS.forEach(function (t) {
  var css = getTeamColorCSS(t);
  var expect = '#' + ('000000' + canon[t].toString(16)).slice(-6);
  check(css === expect, 'getTeamColorCSS(' + t + ')=' + css + ' must derive from getTeamColor(' + t + ')=' + expect);
});
cover('owner:css-derives-from-hex');
// teamless is the CALLER's fallback, not a shared default
check(getTeamColor(0) === null, 'getTeamColor(0) must be null (teamless is the caller\'s own fallback)');
check(getTeamColorCSS(0) === null, 'getTeamColorCSS(0) must be null');
cover('owner:teamless-null');

// ── B) every consumer agrees with the owner for every team ──
// Extractors return { team: hexInt, ... } for a file's OWN team→color table, or null if it
// has none (→ it must delegate to the owner).
function parseHexObjectTable(src, varName) {
  var m = src.match(new RegExp(varName + '\\s*=\\s*\\{([^}]*)\\}'));
  if (!m) return null;
  var out = {}, pairRe = /(\d+)\s*:\s*(0x[0-9a-fA-F]+)/g, p;
  while ((p = pairRe.exec(m[1])) !== null) out[+p[1]] = parseInt(p[2], 16);
  return out;
}
function parseHexArrayTable(src, varName) {
  // team = index + 1
  var m = src.match(new RegExp(varName + '\\s*=\\s*\\[([^\\]]*)\\]'));
  if (!m) return null;
  var out = {}, valRe = /0x[0-9a-fA-F]+/g, v, i = 0;
  while ((v = valRe.exec(m[1])) !== null) out[++i] = parseInt(v[0], 16);
  return out;
}
function parseCssObjectTable(src, varName) {
  var m = src.match(new RegExp(varName + '\\s*=\\s*\\{([^}]*)\\}'));
  if (!m) return null;
  var out = {}, pairRe = /(\d+)\s*:\s*['"]#([0-9a-fA-F]{6})['"]/g, p;
  while ((p = pairRe.exec(m[1])) !== null) out[+p[1]] = parseInt(p[2], 16);
  return out;
}

var consumers = [
  { file: 'modeFFA.js',        ref: 'getTeamColor',    table: function (s) { return parseHexArrayTable(s, 'TEAM_COLORS_HEX'); } },
  { file: 'mapFormat.js',      ref: 'getTeamColor',    table: function (s) { return parseHexObjectTable(s, 'spawnTeamColors'); } },
  { file: 'mapEditor.js',      ref: 'getTeamColor',    table: function (s) { return parseHexObjectTable(s, 'SPAWN_COLORS'); } },
  { file: 'menuNavigation.js', ref: 'getTeamColorCSS', table: function (s) { return parseCssObjectTable(s, 'TEAM_COLORS_CSS'); } }
];

consumers.forEach(function (c) {
  var src = readRepo(c.file);
  var own = c.table(src);
  cover('consume:' + c.file);
  if (own) {
    // Pre-110 / drift: the file keeps its own table — every team it declares must match canon.
    TEAMS.forEach(function (t) {
      if (own[t] == null) return; // compare only the teams the table actually declares
      check(own[t] === canon[t],
        c.file + ' keeps its own team-color table: team ' + t + ' = 0x' + own[t].toString(16) +
        ' but the canonical getTeamColor(' + t + ') = 0x' + canon[t].toString(16) +
        ' — collapse it to window.' + c.ref + ' (Task 110: this is the red/blue swap / shade drift).');
    });
  } else {
    // No own table → it must read from the owner (assert the CONSUMPTION, Std 10).
    // Assert the CALL — `window.<ref>(` with the open paren — not the bare name and not even
    // a bare `window.<ref>` reference. Two proxies this dodges, both live in modeFFA.js:
    //   - bare `getTeamColor` is satisfied by its LOCAL `function getTeamColor` name;
    //   - `window.getTeamColor` (no paren) is satisfied by the `typeof window.getTeamColor`
    //     hard-fail guard and the error-message string — present even if the body stopped
    //     delegating. Only the call `window.<ref>(` proves the color path actually reaches
    //     the owner. (A check satisfied by the caller's own input checks nothing.)
    check(src.indexOf('window.' + c.ref + '(') !== -1,
      c.file + ' has no team-color table AND never CALLS window.' + c.ref +
      '() — where does it get team colors? (a hardcoded color would silently diverge)');
  }
});

// ── report ──
// COVERAGE line, built from the tags pushed as the checks ran (never hand-typed). Static net:
// empty MODES/ROLES/HEROES/MAPS is an honest audited zero; NET names the checks that executed.
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + covered.join(',') + ']');
if (fails.length) {
  console.log('TEAM-COLOR NET: ' + fails.length + ' FAILURE(S) — team colors are NOT single-sourced:');
  fails.forEach(function (f) { console.log('  ✗ ' + f); });
  process.exit(1);
}
console.log('TEAM-COLOR NET: OK — one owner (teamColors.js); ' + consumers.length +
  ' consumers agree for teams ' + TEAMS.join('/') + '; team-T spawn ring == team-T player color.');
process.exit(0);
