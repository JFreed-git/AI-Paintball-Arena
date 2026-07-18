// tools/verify-seam-delegation.js — Task 108: the "make it unwritable, not merely findable" enforcer.
//
// 108's thesis is that combat damage APPLICATION is centralized: one function (`applyCombatHit`) applies
// damage, sets attribution, and handles deployable victims — and every damage source DELEGATES to it
// instead of hand-rolling its own copy. This test asserts that delegation STRUCTURALLY, so a future
// source (or a careless edit) that re-hand-rolls `victimEntity.takeDamage(...)` outside the seam goes
// RED immediately, naming the line — the same shape as task 048's "assert the ASKING" delegation test.
//
// INVARIANT: in modeFFA.js, every combat `.takeDamage(` CALL must lie inside the body of the
// `applyCombatHit` function. (The seam is the ONE owner of applying damage to a victim.)
//   FIX  b179864+108: the only two `.takeDamage(` calls are both inside applyCombatHit → PASS.
//   BASE b179864:     five `.takeDamage(` calls scattered across the AI (752), melee (1400/1409) and
//                     weapon (1513/1524) paths, each its own copy → RED, and applyCombatHit doesn't
//                     even exist. That is exactly the "every source must remember" disease 108 kills.
// Also asserts applyCombatHit is delegated to from at least the three modeFFA damage entry points.
//
// Pure Node, source-structure only — spawns nothing, load-immune (runnable even inside a measurement
// freeze). Exit 0 = pass; 1 = a real fail (a source applies damage outside the seam); 2 = BLOCKED
// (could not locate the seam — never a silent pass).

'use strict';
const fs = require('fs');
const path = require('path');

function blocked(m) { console.error('BLOCKED (exit 2): ' + m); process.exit(2); }

const file = path.join(__dirname, '..', 'modeFFA.js');
let src;
try { src = fs.readFileSync(file, 'utf8'); } catch (e) { blocked('cannot read modeFFA.js: ' + e.message); }

// Strip // line comments so a `takeDamage()` mentioned in prose can't count as a call. (Block comments
// aren't used around these call sites; keeping this simple and honest about its scope.)
const noLineComments = src.replace(/^([^\n]*?)\/\/[^\n]*$/gm, '$1');

// ── Locate the applyCombatHit function body by brace-matching from its declaration. ──
const declRe = /function\s+applyCombatHit\s*\([^)]*\)\s*\{/;
const declMatch = declRe.exec(noLineComments);
if (!declMatch) blocked('applyCombatHit function not found in modeFFA.js — the seam is missing.');
const bodyOpen = declMatch.index + declMatch[0].length - 1; // index of the opening `{`
let depth = 0, bodyClose = -1;
for (let i = bodyOpen; i < noLineComments.length; i++) {
  const ch = noLineComments[i];
  if (ch === '{') depth++;
  else if (ch === '}') { depth--; if (depth === 0) { bodyClose = i; break; } }
}
if (bodyClose === -1) blocked('could not brace-match the applyCombatHit body.');

function lineOf(idx) { return noLineComments.slice(0, idx).split('\n').length; }

// ── Every `.takeDamage(` CALL must be inside [bodyOpen, bodyClose]. ──
const callRe = /\.takeDamage\s*\(/g;
const inside = [], outside = [];
let m;
while ((m = callRe.exec(noLineComments)) !== null) {
  const at = m.index;
  (at > bodyOpen && at < bodyClose ? inside : outside).push(lineOf(at));
}

// ── applyCombatHit must be DELEGATED to (called), not just defined — at least the 3 entry points. ──
const callSites = (noLineComments.match(/applyCombatHit\s*\(/g) || []).length; // includes the definition
const delegations = callSites - 1; // minus the `function applyCombatHit(` declaration itself

const checks = [
  ['every combat takeDamage() call is inside applyCombatHit (no source hand-rolls its own apply)', outside.length === 0 && inside.length > 0],
  ['applyCombatHit is delegated to from >= 3 damage entry points (weapon, melee, AI)', delegations >= 3]
];

console.log('=== Task 108 — damage application is centralized (delegation is structural) ===');
console.log('  applyCombatHit body: lines ' + lineOf(bodyOpen) + '..' + lineOf(bodyClose));
console.log('  takeDamage() calls INSIDE the seam:  ' + JSON.stringify(inside));
console.log('  takeDamage() calls OUTSIDE the seam: ' + JSON.stringify(outside) + (outside.length ? '  <-- a source is hand-rolling its own apply' : ''));
console.log('  applyCombatHit delegations (call sites minus the definition): ' + delegations);
checks.forEach(([label, ok]) => console.log('  ' + (ok ? 'PASS' : 'FAIL') + '  ' + label));
const allPass = checks.every(c => c[1]);
console.log(allPass ? 'ALL PASS' : 'FAILED');
process.exit(allPass ? 0 : 1);
