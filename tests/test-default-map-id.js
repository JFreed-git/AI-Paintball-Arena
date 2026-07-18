// tests/test-default-map-id.js — TIER-1 net for Task 116 (single source for the default-map sentinel).
//
// THE INVARIANT IT PINS: the "no map file — build the built-in arena in code" id has exactly ONE
// owner — config.js (window.DEFAULT_MAP_ID). Before 116 the raw literal was hand-copied across
// modeFFA (the `mapName !== …` fetch-skip branches), menuNavigation (lobby defaults + the map
// dropdown's default <option value>), and devApp — one typo desynced the fetch-skip logic.
//
// HOW IT ASSERTS (Std 10 — could this pass if nothing was fixed? No):
//   A) the owner defines a non-empty string value (vm-load config.js, read window.DEFAULT_MAP_ID);
//   B) THE ANCHOR — a DERIVED sweep (Std 17: readdir, not a typed list) over every product .js file
//      at repo root asserts the raw quoted literal appears in NOBODY but the owner. Re-introducing
//      '__default__' anywhere in a product file reds this, naming the file;
//   C) the named consumers each reach the owner (reference window.DEFAULT_MAP_ID / call defaultMapId).
//
// RED-FIRST: revert any one consumer to its pre-116 literal (git checkout <base> -- modeFFA.js) and
// run — the sweep (B) reds naming that file, for the RIGHT reason (a re-introduced literal), not a
// missing file. GREEN once every product consumer reads the owner.
//
// Pure Node (fs / path / vm) — no clock, no server, no browser. Load-immune tier-1.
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

// The raw sentinel literal, quoted either way. Built by concatenation so THIS file (which is
// excluded from the sweep anyway, living in tests/) never reads as a product copy of it.
var CORE = '__default__';
var LIT_SINGLE = "'" + CORE + "'";
var LIT_DOUBLE = '"' + CORE + '"';
function hasRawLiteral(src) { return src.indexOf(LIT_SINGLE) !== -1 || src.indexOf(LIT_DOUBLE) !== -1; }

var OWNER = 'config.js';

// ── A) the owner defines the sentinel ──
var sandbox = { window: {} };
try {
  vm.runInNewContext(readRepo(OWNER), sandbox, { filename: OWNER });
} catch (e) {
  console.log('DEFAULT-MAP-ID NET: could not vm-load ' + OWNER + ' — ' + e.message);
  process.exit(1);
}
var defaultMapId = sandbox.window.DEFAULT_MAP_ID;
check(typeof defaultMapId === 'string' && defaultMapId.length > 0,
  OWNER + ' must define window.DEFAULT_MAP_ID as a non-empty string (got ' + JSON.stringify(defaultMapId) + ')');
check(hasRawLiteral(readRepo(OWNER)),
  OWNER + ' is the owner — it must contain the literal sentinel definition');
cover('owner:defines-sentinel');

// ── B) THE ANCHOR — no product file but the owner carries the raw literal (derived sweep, Std 17) ──
// Product = .js at repo root MINUS the test/tool/validator scaffolding and the owner itself. Derived
// from readdir so a NEW product file that hardcodes the literal is caught, not silently exempt.
var EXCLUDE = { 'validate.js': 1, 'build.js': 1 };
EXCLUDE[OWNER] = 1;
var productFiles = fs.readdirSync(ROOT).filter(function (f) {
  return /\.js$/.test(f) && !/^test-.*\.js$/.test(f) && !EXCLUDE[f];
});
check(productFiles.length > 0, 'derived product-file set is empty — the sweep would be vacuous');
productFiles.forEach(function (f) {
  var src = readRepo(f);
  if (hasRawLiteral(src)) {
    fails.push(f + ' contains the raw default-map literal ' + LIT_SINGLE +
      ' — that sentinel has ONE owner now (' + OWNER + '/window.DEFAULT_MAP_ID); read it, do not copy the literal (Task 116).');
  }
});
cover('sweep:no-literal-outside-owner');

// ── C) the named consumers actually reach the owner ──
// (The anchor B guarantees no literal; C guards against a consumer that dropped the literal AND
// stopped consulting the owner entirely — i.e. silently lost its default-map handling.)
var CONSUMERS = ['modeFFA.js', 'menuNavigation.js', 'devApp.js'];
CONSUMERS.forEach(function (f) {
  var src = readRepo(f);
  check(src.indexOf('window.DEFAULT_MAP_ID') !== -1 || src.indexOf('defaultMapId(') !== -1,
    f + ' neither reads window.DEFAULT_MAP_ID nor calls defaultMapId() — where does it get the default-map id?');
  cover('consume:' + f);
});

// ── report ──
// Static net — it audits the sentinel's DEFINITION, it never DRIVES the __default__ map, so MAPS is
// honestly empty (an audited zero, not coverage of that map). NET names the checks that executed.
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + covered.join(',') + ']');
if (fails.length) {
  console.log('DEFAULT-MAP-ID NET: ' + fails.length + ' FAILURE(S) — the default-map sentinel is NOT single-sourced:');
  fails.forEach(function (f) { console.log('  ✗ ' + f); });
  process.exit(1);
}
console.log('DEFAULT-MAP-ID NET: OK — one owner (' + OWNER + '/window.DEFAULT_MAP_ID = "' + defaultMapId +
  '"); ' + productFiles.length + ' product files swept, literal in the owner only; ' + CONSUMERS.length + ' consumers read it.');
process.exit(0);
