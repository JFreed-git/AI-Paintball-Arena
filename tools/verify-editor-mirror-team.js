/**
 * verify-editor-mirror-team.js — the map editor's mirror/quad partner spawns must carry a
 * REAL team, and the right one.
 *
 * THE BUG (090's B3): placeSpawnAt() and mirrorSelected() hard-coded every mirror/quad
 * PARTNER spawn to `team: 0` while the primary alternated 1/2. `team: 0` is not "teamless" —
 * modeFFA.js spawnCandidates() treats it as ANY TEAM:
 *
 *     if (state.spawnsFFA[i].team === team || state.spawnsFFA[i].team === 0)
 *
 * so in TDM those points were WILDCARDS claimable by both sides: a player could spawn inside
 * the enemy base. worker-3 is authoring spawns with this tool.
 *
 * THE ORACLE IS THE SHIPPED MAPS, NOT MY OPINION. Every shipped TDM map has ONE team axis —
 * the axis whose sign separates the teams:
 *
 *     Arena, Tower   team axis Z   team 1 at z<0, team 2 at z>0 ... and x=+3.5 / x=-3.5 are
 *                                  BOTH team 1 (same side of Z -> same team)
 *     Quadrants      team axis X   team 1 at x=-40, team 2 at x=+40 ... and z=+40 / z=-40 are
 *                                  BOTH team 1
 *
 * So the rule is: a partner reflected ACROSS the team axis flips team; one reflected along the
 * PERPENDICULAR axis keeps it.
 *
 * THIS IS A THREE-WAY DISCRIMINATOR (Standard 41). It separates the correct rule from BOTH
 * wrong answers — the shipped bug AND the plausible bad fix:
 *
 *     OLD RULE    partner team = 0 (the bug)     -> must FAIL: shipped maps have zero team-0 TDM spawns
 *     NAIVE FIX   partner = always opposite team -> must FAIL: it flips Arena's x=±3.5 pair, dropping
 *                                                   a team-2 spawn into team 1's back line
 *     SHIPPED     extracted from mapEditor.js    -> must PASS on every mirror pair in every TDM map
 *
 * It runs the PRODUCT'S OWN FUNCTIONS — sliced out of mapEditor.js at run time and executed in a
 * vm — never a re-implementation. If someone edits the rule, this runs the edited rule.
 * (mapEditor.js only loads in dev.html, which no test boots; see NOT COVERED at the bottom.)
 *
 * Pure Node. No server, no browser, no clock, no sleeps: deterministic and load-immune.
 *
 * EXIT: 0 pass · 1 an assertion failed (the code is wrong) · 2 could not run (learned nothing)
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const EDITOR = path.join(ROOT, 'mapEditor.js');
const MAPS_DIR = path.join(ROOT, 'maps');

let failures = 0;
const covered = { maps: [], modes: [], rules: [] };

function pass(msg) { console.log('  ✅ ' + msg); }
function fail(msg) { console.log('  ❌ ' + msg); failures++; }
function check(cond, msg) { cond ? pass(msg) : fail(msg); return cond; }

// exit 2 — infrastructure. NOT a red (it does not claim your code is broken) and NOT a skip.
function blocked(msg) {
  console.log('\n🚧 BLOCKED — COULD NOT VERIFY: ' + msg);
  console.log('   (This is a FAILURE, not a pass. Nothing was learned about the code.)');
  process.exit(2);
}

// ── Slice a function out of the product source and run the REAL thing ────────────────────
function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) return null;
  const open = src.indexOf('{', start);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  return null;
}

function loadRuleFrom(src, label) {
  const NAMES = ['deriveTeamAxis', 'spawnPartnerTeam', 'pushPartnerSpawn'];
  const parts = [];
  for (const n of NAMES) {
    const fn = extractFunction(src, n);
    if (!fn) return { missing: n };
    parts.push(fn);
  }
  // _nextSpawnId is the module's id counter; supplying it is not re-deriving any logic.
  const sandbox = { _nextSpawnId: 1 };
  vm.createContext(sandbox);
  try {
    vm.runInContext(parts.join('\n\n'), sandbox, { timeout: 5000 });
  } catch (e) {
    return { error: e.message };
  }
  if (typeof sandbox.spawnPartnerTeam !== 'function') return { error: 'spawnPartnerTeam did not define' };
  return { sandbox, label };
}

// ── The oracle: every mirror-image spawn pair in every shipped TDM map ───────────────────
const NEAR = 0.05;
const near = (a, b) => Math.abs(a - b) < NEAR;

function mirrorPairsOf(spawns) {
  const pairs = [];
  for (let i = 0; i < spawns.length; i++) {
    for (let j = 0; j < spawns.length; j++) {
      if (i === j) continue;
      const a = spawns[i], b = spawns[j];
      const [ax, , az] = a.position, [bx, , bz] = b.position;
      if (near(ax, bx) && near(az, -bz) && Math.abs(az) > 0.3) pairs.push({ a, b, axis: 'z' });
      else if (near(az, bz) && near(ax, -bx) && Math.abs(ax) > 0.3) pairs.push({ a, b, axis: 'x' });
    }
  }
  return pairs;
}

console.log('═══ verify-editor-mirror-team ═══════════════════════════════════════════════');

if (!fs.existsSync(EDITOR)) blocked('mapEditor.js not found at ' + EDITOR);
if (!fs.existsSync(MAPS_DIR)) blocked('maps/ not found at ' + MAPS_DIR);

const editorSrc = fs.readFileSync(EDITOR, 'utf8');

// Build the oracle from the shipped maps.
const oracle = [];   // { map, pair }
for (const f of fs.readdirSync(MAPS_DIR).filter(f => f.endsWith('.json')).sort()) {
  let data;
  try { data = JSON.parse(fs.readFileSync(path.join(MAPS_DIR, f), 'utf8')); }
  catch (e) { blocked('maps/' + f + ' does not parse: ' + e.message); }
  const tdm = data.spawns && data.spawns.tdm;
  if (!Array.isArray(tdm) || !tdm.length) continue;
  const pairs = mirrorPairsOf(tdm);
  if (!pairs.length) continue;
  covered.maps.push(f.replace(/\.json$/, ''));
  for (const p of pairs) oracle.push({ map: f, spawns: tdm, pair: p });
}
if (covered.maps.length) covered.modes.push('tdm');

// ── VACUITY GUARD (Std 72/96): an oracle that cannot discriminate is NOT a pass ──────────
// The naive "always flip" fix is only caught by pairs whose two spawns share a team (a
// reflection along the PERPENDICULAR axis). If the shipped maps contain no such pair, this
// suite cannot tell the correct rule from the naive one, and its green would be worthless.
const sameTeamPairs = oracle.filter(o => o.pair.a.team === o.pair.b.team);
const oppTeamPairs = oracle.filter(o => o.pair.a.team !== o.pair.b.team);

console.log('\n── the oracle (derived from the shipped maps, not typed) ──');
console.log('   maps with mirrored TDM spawns .... ' + (covered.maps.join(', ') || 'NONE'));
console.log('   mirror-pair assertions ........... ' + oracle.length);
console.log('   ├─ SAME-team pairs (perpendicular) ' + sameTeamPairs.length + '   <- only these catch the naive fix');
console.log('   └─ OPPOSITE-team pairs (team axis) ' + oppTeamPairs.length + '   <- only these catch the team-0 bug');

if (!oracle.length) blocked('no mirrored TDM spawn pairs found in any shipped map — nothing to assert against');
if (!sameTeamPairs.length) blocked('oracle has no SAME-team mirror pair: it cannot distinguish the correct rule from "always flip". A green here would prove nothing.');
if (!oppTeamPairs.length) blocked('oracle has no OPPOSITE-team mirror pair: it cannot catch a partner left at team 0.');

// ── Run a rule against the whole oracle ──────────────────────────────────────────────────
function scoreRule(ruleFn) {
  let ok = 0; const wrong = [];
  for (const o of oracle) {
    const { a, b, axis } = o.pair;
    let got;
    try { got = ruleFn(a.team, a.position, b.position, o.spawns, axis); }
    catch (e) { wrong.push({ o, got: 'THREW: ' + e.message }); continue; }
    if (got === b.team) ok++;
    else wrong.push({ o, got });
  }
  return { ok, wrong };
}

const RULES = {
  // The bug as shipped: every partner was a literal `team: 0`.
  OLD: () => 0,
  // The obvious fix, and it is WRONG. (090's own finding and the dispatch both proposed it.)
  NAIVE: (primaryTeam) => (primaryTeam === 1 ? 2 : primaryTeam === 2 ? 1 : 0),
};

console.log('\n── ARM 1+2: the two WRONG answers must FAIL (red, for the right reason) ──');
for (const [name, fn] of Object.entries(RULES)) {
  const { ok, wrong } = scoreRule(fn);
  const label = name === 'OLD' ? 'OLD RULE (partner team: 0 — the shipped bug)'
                               : 'NAIVE FIX (partner = always the opposite team)';
  if (wrong.length === 0) {
    fail(label + ' PASSED the oracle — the oracle cannot see this bug, so a green from it means nothing');
  } else {
    const w = wrong[0];
    pass(label + ' fails ' + wrong.length + '/' + oracle.length + ' pairs');
    console.log('        e.g. ' + w.o.map + ': primary team ' + w.o.pair.a.team +
      ' @ [' + w.o.pair.a.position + '] --' + w.o.pair.axis + '-mirror--> partner ' +
      '[' + w.o.pair.b.position + ']  rule says team ' + w.got + ', the shipped map says team ' + w.o.pair.b.team);
  }
}

// ── ARM 3: the SHIPPED rule, executed from the product source ────────────────────────────
//
// NOTE ON WHAT THIS ARM CAN AND CANNOT SEE. On an UNFIXED tree the rule function does not
// exist, so this arm can only report its ABSENCE — it cannot execute the old inline logic
// (that lives inside placeSpawnAt, which needs the whole editor + THREE + a DOM to call).
// That absence-red is true but weak, so it is NOT the only thing that reds here:
//   · ARM 1 is the BEHAVIOURAL red — the old rule IS `team: 0`, and executing it against the
//     shipped maps rejects it 48/48, every run, with a receipt.
//   · the STRUCTURAL arm below reds on the 7 hand-built partners the unfixed tree really has.
// So an unfixed tree fails naming the BUG, not merely the missing helper. Do not early-exit
// here: that is what hid the structural finding behind the absence.
let shipped = null;
console.log('\n── ARM 3: the rule in mapEditor.js must reproduce every shipped map ──');
const loaded = loadRuleFrom(editorSrc, 'mapEditor.js');
if (loaded.missing) {
  fail('mapEditor.js has no ' + loaded.missing + '() — the partner-team rule is not in this tree');
} else if (loaded.error) {
  blocked('could not execute the rule extracted from mapEditor.js: ' + loaded.error);
} else {
  shipped = loaded;
  const shippedScore = scoreRule(shipped.sandbox.spawnPartnerTeam);
  check(shippedScore.wrong.length === 0,
    'mapEditor.js reproduces all ' + oracle.length + ' shipped mirror pairs (' + shippedScore.ok + '/' + oracle.length + ')');
  for (const w of shippedScore.wrong.slice(0, 6)) {
    console.log('        ' + w.o.map + ': primary team ' + w.o.pair.a.team + ' @ [' + w.o.pair.a.position +
      '] --' + w.o.pair.axis + '--> [' + w.o.pair.b.position + ']  got team ' + w.got + ', shipped says ' + w.o.pair.b.team);
  }
  covered.rules.push('team-axis-mirror');
}

// ── The properties the oracle cannot express (they have no shipped precedent) ────────────
console.log('\n── properties the shipped maps cannot express ──');
if (!shipped) {
  // NOT a silent skip: the suite is already failing above, and we say plainly what went unasked.
  console.log('  ⏭  NOT ASKED — the rule is absent from this tree, so there is nothing to execute.');
  console.log('     (FFA teamlessness, first-pair, and quad balance are UNVERIFIED here.)');
} else {
  const S = shipped.sandbox;

  // FFA: a teamless primary must yield a teamless partner (team 0 is CORRECT in FFA).
  check(S.spawnPartnerTeam(0, [10, 0, 10], [-10, 0, 10], [], 'x') === 0,
    'FFA (teamless primary) -> partner stays teamless (team 0 is correct here)');
  covered.modes.push('ffa');

  // FIRST placement in a team mode: no team axis exists yet, so the mirror the author chose
  // declares it. The partner must still get a REAL team — never a wildcard.
  const firstZ = S.spawnPartnerTeam(1, [3.5, 0, -47.5], [3.5, 0, 47.5], [{ team: 1, position: [3.5, 0, -47.5] }], 'z');
  check(firstZ === 2, 'first mirrored pair (no axis yet, z-mirror) -> partner gets team 2, not a wildcard  [got ' + firstZ + ']');

  // A quad group must never mint a wildcard either.
  const quad = [
    S.spawnPartnerTeam(1, [20, 0, 20], [-20, 0, 20], [{ team: 1, position: [20, 0, 20] }], null),
    S.spawnPartnerTeam(1, [20, 0, 20], [-20, 0, -20], [{ team: 1, position: [20, 0, 20] }], null),
    S.spawnPartnerTeam(1, [20, 0, 20], [20, 0, -20], [{ team: 1, position: [20, 0, 20] }], null),
  ];
  check(quad.every(t => t === 1 || t === 2), 'quad partners all carry a real team (no wildcards)  [got ' + quad.join(',') + ']');
  // primary(1) + partners = 4 spawns; balanced means 2 per team, so the 3 partners are one 1 and two 2s.
  check(quad.filter(t => t === 1).length === 1 && quad.filter(t => t === 2).length === 2,
    'quad is team-balanced 2/2 across the group  [primary=1, partners=' + quad.join(',') + ']');
}

// ── STRUCTURAL: no partner spawn may be hand-built (the team-0 literal must be UNWRITABLE) ──
console.log('\n── structural: every partner goes through pushPartnerSpawn() ──');

// Key on the PROPERTY, not on one syntax: "an object literal that is a mirror/quad partner
// (it carries mirrorPairId or quadGroupId) AND writes its own team". How it reaches the array
// is irrelevant.
//
// The first version of this detector matched only `spawns.push({ ... })` and MISSED the
// mirrorSelected site, which builds `var partnerData = {...}` and pushes the variable — it
// reported 6 of the 7 real partners. Its control passed anyway, because the control was
// written in the one representation its author had in mind. A rule is only as good as its
// coverage of REPRESENTATIONS (cf. `node_modules/` matching directories but not a symlink).
function countHandBuiltPartners(src) {
  const literals = src.match(/\{[^{}]*(?:mirrorPairId|quadGroupId)[^{}]*\}/g) || [];
  return literals.filter(lit => /\bteam\s*:/.test(lit)).length;
}

// CONTROL FIRST (Std 96): an absence is only real from a detector that has just proven it can
// see a presence — and it must prove it sees EVERY representation, not just the pictured one.
// This fixture carries BOTH shapes the bug actually took.
//
// It is a FIXTURE, not a git ref, on purpose: a base-blob control goes blind the moment this
// fix is committed (HEAD becomes the fix), i.e. exactly when it starts to matter.
const CONTROL_FIXTURE = [
  "      // shape 1 — the inline push (6 of the 7 real sites)",
  "      spawns.push({",
  "        id: 'spawn_' + (_nextSpawnId++),",
  "        position: [-sx, 0, sz],",
  "        team: 0,",
  "        mirrorPairId: pairId,",
  "        mirrorAxis: 'x'",
  "      });",
  "      // shape 2 — build a var, then push it (the 7th site: mirrorSelected)",
  "      var partnerData = {",
  "        id: 'spawn_' + (_nextSpawnId++),",
  "        position: mirPos,",
  "        team: 0,",
  "        mirrorPairId: mpId,",
  "        mirrorAxis: axis",
  "      };",
  "      spawns.push(partnerData);"
].join('\n');

const controlHits = countHandBuiltPartners(CONTROL_FIXTURE);
if (controlHits !== 2) {
  blocked('the hand-built-partner detector found ' + controlHits + ' of the 2 partner shapes in a ' +
    'fixture that contains BOTH. It is blind to a representation — any "0" it reports about ' +
    'mapEditor.js is a broken pattern, not a clean tree.');
}
pass('CONTROL: the detector finds BOTH hand-built partner shapes (inline push + var-then-push) — it is not blind');

const handBuilt = countHandBuiltPartners(editorSrc);
const hasHelper = /function pushPartnerSpawn\(/.test(editorSrc);
const viaHelper = hasHelper ? (editorSrc.match(/pushPartnerSpawn\(/g) || []).length - 1 : 0;
// 7 partner sites, ENUMERATED (not remembered) — and confirmed by the base blob, which carries
// exactly 7 `team: 0,` literals. 090's finding listed 6; it undercounted by one.
//   mirrorSelected ............................. 1
//   placeSpawnAt quad / on-Z-axis  (x-pair) .... 1
//   placeSpawnAt quad / on-X-axis  (z-pair) .... 1
//   placeSpawnAt quad rot90 + rot180 + rot270 .. 3
//   placeSpawnAt simple z/x mirror ............. 1
const PARTNER_SITES = 7;
check(handBuilt === 0, 'zero hand-built partner spawns remain in mapEditor.js  [found ' + handBuilt + ']');
check(viaHelper === PARTNER_SITES,
  'all ' + PARTNER_SITES + ' partner sites call pushPartnerSpawn()  [found ' + viaHelper + ']');

// ── verdict ──────────────────────────────────────────────────────────────────────────────
console.log('\n' + '═'.repeat(78));
// DERIVED from the run (Std 49/51): if a map stopped contributing pairs, this line SHRINKS.
console.log('COVERAGE MODES=[' + [...new Set(covered.modes)].join(',') + '] ROLES=[] HEROES=[] MAPS=[' +
  covered.maps.join(',') + '] NET=[editor mirror/quad partner team, ' + oracle.length + ' shipped-pair assertions]');

if (failures) {
  console.log('RESULT: ' + failures + ' FAILURE(S) — the editor would author broken TDM spawns.');
  process.exit(1);
}
console.log('RESULT: PASS — partners carry the team the shipped maps say they must.');
process.exit(0);
