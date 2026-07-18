'use strict';
// tools/verify-damage-seam-team.js — Task 108 HALF 1 (pure-Node vm; no server, no browser).
//
// Proves the central hostility seam can't be written AROUND:
//   1. areHostile() is the ONE rule — same-team is excluded ONLY in TDM with two real teams.
//   2. getAllHitCandidates() DERIVES the shooter's team from the shooter ENTITY when the caller
//      omits the team arg — so a damage source can no longer friendly-fire by forgetting to pass
//      its team (the 102/107 defect class). This is the 048-style delegation assertion: it checks
//      the STRUCTURE that keeps the answer right, not just today's answer.
//
// RUNNER: auto — pure Node vm, spawns nothing, verdict is load-immune (safe during a measurement window).
// Red-first (negative controls, run by hand and documented in the result):
//   • revert config.js's `effTeam` derivation to `= team`  → check #2 goes RED (delegation lost).
//   • make areHostile always return true                   → the TDM same-team check goes RED.
// Exit 0 = all pass; 1 = a real fail; 2 = BLOCKED (could not load the seam — never a green, never a red).

const fs = require('fs');
const vm = require('vm');
const path = require('path');

function loadConfig() {
  const code = fs.readFileSync(path.join(__dirname, '..', 'config.js'), 'utf8');
  const win = {};
  const sandbox = {
    window: win,
    Object: Object, Math: Math, Array: Array, JSON: JSON,
    console: { log: function () {}, warn: function () {}, error: function () {} },
    performance: { now: function () { return 0; } }
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'config.js' });
  return win;
}

let fails = 0;
function check(name, cond) {
  if (cond) { console.log('  PASS ' + name); }
  else { console.error('  FAIL ' + name); fails++; }
}

const win = loadConfig();
if (typeof win.areHostile !== 'function') { console.error('BLOCKED (exit 2): areHostile not exported by config.js'); process.exit(2); }
if (typeof win.getAllHitCandidates !== 'function' || typeof win.registerHitCandidateProvider !== 'function') {
  console.error('BLOCKED (exit 2): hit-candidate registry not exported by config.js'); process.exit(2);
}

console.log('--- areHostile: the one hostility rule ---');
check('same team in TDM => NOT hostile', win.areHostile(1, 1, 'tdm') === false);
check('different teams in TDM => hostile', win.areHostile(1, 2, 'tdm') === true);
check('same team in FFA => hostile (FFA has no teams)', win.areHostile(1, 1, 'ffa') === true);
check('team 0 (no team) in TDM => hostile', win.areHostile(0, 0, 'tdm') === true);
check('one side teamless in TDM => hostile', win.areHostile(1, 0, 'tdm') === true);

console.log('--- getAllHitCandidates DERIVES team from the shooter entity ---');
let seenTeam = 'unset';
win.registerHitCandidateProvider(function (excludeEntity, team) {
  seenTeam = team; // record what the registry handed the provider
  return [{ entity: { tag: 'x' }, id: 'x', team: 0 }];
});

// The friendly-fire-by-omission case: caller passes the SHOOTER (team 2) but NO team arg.
win.getAllHitCandidates({ _team: 2 });
check('team derived from shooter._team when the arg is omitted', seenTeam === 2);

// An explicit team arg still wins (belt-and-suspenders for the 102/107 explicit args).
win.getAllHitCandidates({ _team: 2 }, 5);
check('explicit team arg wins over derivation', seenTeam === 5);

// An FFA shooter (team 0) derives 0 → everyone hostile, no accidental filtering.
win.getAllHitCandidates({ _team: 0 });
check('FFA shooter (team 0) derives 0, not undefined', seenTeam === 0);

// A shooter with no _team at all derives 0 (safe default, never undefined).
win.getAllHitCandidates({});
check('shooter without _team derives 0', seenTeam === 0);

if (fails) { console.error('\n=== Task 108 Half-1 seam: ' + fails + ' FAILED ==='); process.exit(1); }
console.log('\n=== Task 108 Half-1 seam: all checks passed ===');
process.exit(0);
