// tests/test-scoreboard-team-colors.js — TIER-1 net for Task 128 (scoreboard adopts teamColors.js).
//
// THE USER-VISIBLE BUG IT PINS: in a 3-4 team match the FFA scoreboard + post-match results
// screen render teams 3 & 4 as teams 1 & 2 — wrong LABEL and wrong COLOR. ffaScoreboard.js kept
// its OWN 2-entry `TEAM_NAMES`/`TEAM_CSS_CLASSES` tables, so `(team-1) % 2` folded team 3 -> "Team 1"
// and team 4 -> "Team 2", and the `team-1`/`team-2` CSS classes carried the pre-110 red/blue swap
// (scoreboard team 1 = blue) so the whole board disagreed with the spawn rings / outlines / lobby.
//
// HOW IT ASSERTS THE MECHANISM (Std 10/12 — could this pass if nothing was fixed? No): it loads the
// real teamColors.js + ffaScoreboard.js into a minimal DOM, drives the ACTUAL public renderers over a
// synthetic 4-team match, and for EVERY team asserts the rendered name == window.getTeamName(t) and the
// rendered color == window.getTeamColorCSS(t) — i.e. the board's output equals the SSOT's OWN output,
// not a copied constant. On the buggy code team 3's divider reads "Team 1" (!= getTeamName(3)) with no
// inline --team-color at all (!= getTeamColorCSS(3)) -> RED for teams 3 & 4 AND the swapped 1 & 2.
//
// RED-FIRST PROOF (isolate the consumer): keep this test + the fixed teamColors.js (getTeamName), and
// revert ONLY the consumer — `git checkout <base> -- ffaScoreboard.js` — then run. It exits 1 naming
// the team + expected/actual name and color (the RIGHT reason, not a missing function). GREEN once
// ffaScoreboard reads window.getTeamName / window.getTeamColorCSS.
//
// Pure Node (fs / path / vm) — no clock API, no server, no browser. Load-immune tier-1.
'use strict';
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ROOT = path.join(__dirname, '..');
var fails = [];
var covered = [];
function check(cond, msg) { if (!cond) fails.push(msg); }
function cover(tag) { if (covered.indexOf(tag) === -1) covered.push(tag); }
function readRepo(f) { return fs.readFileSync(path.join(ROOT, f), 'utf8'); }

// ── Minimal DOM shim: enough for renderRows / updateFFAScoreboard / showPostMatchResults. ──
// Records what the code actually assigns; asserts run against these fields afterward.
function makeEl(tag) {
  var style = { setProperty: function (k, v) { style[k] = v; } };
  var el = {
    tagName: tag, className: '', textContent: '', innerHTML: '',
    children: [], style: style,
    appendChild: function (c) { el.children.push(c); return c; }
  };
  return el;
}
var elements = {};
var documentShim = {
  getElementById: function (id) { if (!elements[id]) elements[id] = makeEl('div'); return elements[id]; },
  createElement: function (tag) { return makeEl(tag); },
  addEventListener: function () {}   // ffaScoreboard wires post-match buttons on DOMContentLoaded — no-op
};

// ── Build the sandbox and load BOTH real modules (owner first, per the enforced load order). ──
var sandbox = {
  window: {}, document: documentShim, console: console,
  setInterval: function () { return 0; }, clearInterval: function () {}
};
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);

try {
  vm.runInContext(readRepo('teamColors.js'), sandbox, { filename: 'teamColors.js' });
} catch (e) {
  console.log('SCOREBOARD-TEAM NET: could not load teamColors.js — ' + e.message);
  process.exit(1);
}
var getTeamName = sandbox.window.getTeamName;
var getTeamColorCSS = sandbox.window.getTeamColorCSS;
if (typeof getTeamName !== 'function' || typeof getTeamColorCSS !== 'function') {
  console.log('SCOREBOARD-TEAM NET: teamColors.js must export window.getTeamName AND window.getTeamColorCSS');
  process.exit(1);
}

// Stubs ffaScoreboard captures at load (escapeHTML is read into a module local at load time).
sandbox.window.escapeHTML = function (s) { return String(s == null ? '' : s); };
sandbox.window.getHeroById = function (id) { return { name: id }; };
sandbox.window.ffaActive = true;

try {
  vm.runInContext(readRepo('ffaScoreboard.js'), sandbox, { filename: 'ffaScoreboard.js' });
} catch (e) {
  console.log('SCOREBOARD-TEAM NET: could not load ffaScoreboard.js — ' + e.message);
  process.exit(1);
}
if (typeof sandbox.window.updateFFAScoreboard !== 'function' ||
    typeof sandbox.window.showPostMatchResults !== 'function') {
  console.log('SCOREBOARD-TEAM NET: ffaScoreboard.js must export updateFFAScoreboard AND showPostMatchResults');
  process.exit(1);
}

// ── A synthetic FOUR-team match — one player per team, distinct scores. ──
var TEAMS = [1, 2, 3, 4];
var fakeState = {
  localId: 'p1',
  match: { scores: {
    p1: { kills: 5, deaths: 1 }, p2: { kills: 3, deaths: 2 },
    p3: { kills: 7, deaths: 0 }, p4: { kills: 1, deaths: 4 }
  } },
  players: {
    p1: { team: 1, name: 'Alpha' }, p2: { team: 2, name: 'Bravo' },
    p3: { team: 3, name: 'Charlie' }, p4: { team: 4, name: 'Delta' }
  }
};
sandbox.window.getFFAState = function () { return fakeState; };

// ── DRIVE the real in-game scoreboard renderer, then read the DOM it produced. ──
sandbox.window.updateFFAScoreboard();
var rowsContainer = elements['scoreboardRows'];
// Word-match (not exact) so the buggy code's folded `scoreboard-team-divider team-1` class is still
// FOUND as a divider — that lets the per-team name/color assertions below fire their real red
// (team 3 labelled "Team 1") instead of collapsing to a single "0 dividers" miss.
var dividers = rowsContainer.children.filter(function (c) { return /(^|\s)scoreboard-team-divider(\s|$)/.test(c.className); });
var rows = rowsContainer.children.filter(function (c) { return /(^|\s)scoreboard-row(\s|$)/.test(c.className); });

check(dividers.length === TEAMS.length,
  'expected ' + TEAMS.length + ' team dividers (one per team), got ' + dividers.length);
check(rows.length === TEAMS.length,
  'expected ' + TEAMS.length + ' player rows (one per team), got ' + rows.length);
cover('scoreboard:renders-all-teams');

// Dividers and rows come out in team order (sort is team asc); index i -> team i+1.
TEAMS.forEach(function (t, i) {
  var d = dividers[i];
  if (!d) return;
  var expectName = getTeamName(t);
  var expectColor = getTeamColorCSS(t);
  check(d.textContent === expectName,
    'scoreboard divider ' + i + ' (team ' + t + ') label = "' + d.textContent +
    '" but the SSOT getTeamName(' + t + ') = "' + expectName +
    '" — the scoreboard is not reading team NAMES from teamColors.js (team 3/4 fold onto 1/2).');
  check(d.style['--team-color'] === expectColor,
    'scoreboard divider ' + i + ' (team ' + t + ') color = ' + d.style['--team-color'] +
    ' but the SSOT getTeamColorCSS(' + t + ') = ' + expectColor +
    ' — the scoreboard is not reading team COLOR from teamColors.js (red/blue swap + team 3/4 miscolor).');
});
cover('scoreboard:divider-name-and-color-from-ssot');

// Each row's player name is tinted with the SSOT color inline (the row previously relied on
// .scoreboard-row.team-N .sb-player CSS that existed only for 1 & 2 and carried the swap).
TEAMS.forEach(function (t, i) {
  var r = rows[i];
  if (!r) return;
  var expectColor = getTeamColorCSS(t);
  check(r.innerHTML.indexOf('color:' + expectColor) !== -1,
    'scoreboard row ' + i + ' (team ' + t + ') does not tint the player with the SSOT color ' +
    expectColor + ' — innerHTML was: ' + r.innerHTML);
});
cover('scoreboard:row-color-from-ssot');

// ── DRIVE the post-match results screen: team 3 wins. ──
sandbox.window.showPostMatchResults(null, 3);
var winnerEl = elements['postMatchWinner'];
check(winnerEl.textContent.indexOf(getTeamName(3)) === 0,
  'post-match winner label = "' + winnerEl.textContent + '" must start with the SSOT getTeamName(3) = "' +
  getTeamName(3) + '" (buggy code shows "Team 1 wins!" for a team-3 win).');
check(winnerEl.style.color === getTeamColorCSS(3),
  'post-match winner color = ' + winnerEl.style.color + ' but the SSOT getTeamColorCSS(3) = ' +
  getTeamColorCSS(3) + ' — the results screen is not reading color from teamColors.js.');
cover('scoreboard:postmatch-winner-name-and-color-from-ssot');

// ── STATIC mechanism assertion (Std 10): the consumer CALLS the owner, no local name/color table. ──
var sbSrc = readRepo('ffaScoreboard.js');
check(sbSrc.indexOf('window.getTeamName(') !== -1,
  'ffaScoreboard.js never CALLS window.getTeamName() — team names must come from teamColors.js, not a local table.');
check(sbSrc.indexOf('window.getTeamColorCSS(') !== -1,
  'ffaScoreboard.js never CALLS window.getTeamColorCSS() — team colors must come from teamColors.js.');
check(!/TEAM_NAMES\s*=/.test(sbSrc) && !/TEAM_CSS_CLASSES\s*=/.test(sbSrc),
  'ffaScoreboard.js still declares a local TEAM_NAMES / TEAM_CSS_CLASSES table — that is the straggler that folds teams 3/4 onto 1/2. Delete it and read the SSOT.');
cover('scoreboard:calls-owner-no-local-table');

// ── C1 CONTRACT: a missing owner is a HARD FAILURE, never a silent echo. ──
// The consumer must not re-derive the owner's name formula or fall back to null — a plausible value
// with no owner is the exact bug factory this task removes (it silently returns "Team 3" the moment
// team names get real custom values). Load both modules, then DELETE the owner functions (simulating
// a load-order regression, since the helpers check at CALL time) and assert the renderer THROWS a
// teamColors-load-order error rather than rendering. RED against a silent-echo consumer (returns
// 'Team N' / null and never throws); GREEN against the fail-loud one.
(function assertFailsLoudWithoutOwner() {
  var els2 = {};
  var doc2 = {
    getElementById: function (id) { if (!els2[id]) els2[id] = makeEl('div'); return els2[id]; },
    createElement: function (tag) { return makeEl(tag); },
    addEventListener: function () {}
  };
  var sb2 = { window: {}, document: doc2, console: console, setInterval: function () { return 0; }, clearInterval: function () {} };
  sb2.window.window = sb2.window;
  vm.createContext(sb2);
  try {
    vm.runInContext(readRepo('teamColors.js'), sb2, { filename: 'teamColors.js' });
    sb2.window.escapeHTML = function (s) { return String(s == null ? '' : s); };
    sb2.window.getHeroById = function (id) { return { name: id }; };
    sb2.window.getFFAState = function () { return fakeState; };
    vm.runInContext(readRepo('ffaScoreboard.js'), sb2, { filename: 'ffaScoreboard.js' });
  } catch (e) {
    fails.push('C1 setup: could not load modules for the fail-loud scenario — ' + e.message);
    return;
  }
  // Remove the owner AFTER load, then render — the helpers check typeof at call time.
  delete sb2.window.getTeamName;
  delete sb2.window.getTeamColorCSS;
  var threw = false, msg = '';
  try { sb2.window.updateFFAScoreboard(); }
  catch (e) { msg = e.message || ''; threw = /getTeamName|getTeamColorCSS|teamColors\.js/.test(msg); }
  check(threw,
    'with the owner (getTeamName/getTeamColorCSS) absent, updateFFAScoreboard must THROW a teamColors ' +
    'load-order error — a silent echo ("Team N") or null fallback is the plausible-value-with-no-owner ' +
    'bug this task removes. Instead it ' + (msg ? 'threw the wrong error: ' + msg : 'did not throw at all.'));
  cover('scoreboard:fail-loud-when-owner-absent');
})();

// ── report ──
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + covered.join(',') + ']');
if (fails.length) {
  console.log('SCOREBOARD-TEAM NET: ' + fails.length + ' FAILURE(S) — scoreboard does not single-source team name/color:');
  fails.forEach(function (f) { console.log('  ✗ ' + f); });
  process.exit(1);
}
console.log('SCOREBOARD-TEAM NET: OK — scoreboard + post-match read team name/color from teamColors.js for teams ' +
  TEAMS.join('/') + ' (no team 3/4 fold, no red/blue swap).');
process.exit(0);
