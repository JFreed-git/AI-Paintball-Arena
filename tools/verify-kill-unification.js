// tools/verify-kill-unification.js — Task 130 (F6): the "make it unwritable, not merely findable" guard
// for kill bookkeeping.
//
// THE BUG (F6): modeFFA.js had TWO death paths that each did their own per-kill bookkeeping — the
// combat-hit seam (gun/melee/AI, inside applyCombatHit) and the Phase-1d ability/deployable death-sweep.
// The combat path cleared the victim's weapon-modifier (lifesteal) stacks; the sweep did NOT. So a kill
// by an ability or a deployable left a stale lifesteal stack alive — a live gameplay divergence, and the
// exact "two copies that must stay in lockstep and didn't" hazard the whole batch exists to kill.
//
// THE FIX unifies both paths through ONE `applyKill(victimId, victimEntry, killerId, weapon)` primitive
// that owns the load-bearing bookkeeping (mark dead, schedule respawn, recordKill, CLEAR STACKS) in one
// place, so no path can forget a step. This net asserts that unification STRUCTURALLY, so a future edit
// that re-hand-rolls a second kill path (recording a kill or forgetting the stack-clear outside applyKill)
// goes RED immediately, naming the line — the same shape as task 108's verify-seam-delegation.
//
// INVARIANTS (all over modeFFA.js source):
//   C1  `applyKill` is DEFINED.
//   C2  `applyKill` is CALLED from >= 2 kill paths (a helper is not a fix until callers adopt it — the
//       combat seam AND the ability sweep must both route through it).
//   C3  every `recordKill(` CALL lies INSIDE applyKill's body (kill recording has ONE owner) — the
//       decl `function recordKill(` is excluded.
//   C4  every `clearWeaponModifierStacksForPlayer(` CALL lies INSIDE applyKill's body, and there is at
//       least one (the stack-clear the sweep used to skip is now unconditionally on the unified path).
//
//   FIX:  applyKill defined; called at the 2 kill paths; the ONLY recordKill call and the ONLY
//         clear call are both inside applyKill → all PASS.
//   BASE (f8013c8): applyKill does not exist; recordKill is called in BOTH paths and the clear call
//         lives only in the combat path (the sweep has none) → all four RED. That is exactly the
//         "every source must remember" disease this fix kills.
//
// Pure Node, source-structure only — spawns nothing, LOAD-IMMUNE (runnable even inside a measurement
// freeze). Exit 0 = pass; 1 = a real fail (a kill path bypasses applyKill / forgets the clear); 2 =
// BLOCKED (could not read the file — never a silent pass).

'use strict';
const fs = require('fs');
const path = require('path');

function blocked(m) { console.log('\n🚧 BLOCKED — COULD NOT VERIFY: ' + m); process.exit(2); }

const file = path.join(__dirname, '..', 'modeFFA.js');
let src;
try { src = fs.readFileSync(file, 'utf8'); } catch (e) { blocked('cannot read modeFFA.js: ' + e.message); }

// Strip // line comments so a name mentioned in prose (this file's concern is heavily commented in the
// source) can't count as a call. Block comments aren't used around these call sites.
const noLineComments = src.replace(/^([^\n]*?)\/\/[^\n]*$/gm, '$1');
function lineOf(idx) { return noLineComments.slice(0, idx).split('\n').length; }

// ── Locate the applyKill function body by brace-matching from its declaration. ──
const declRe = /function\s+applyKill\s*\([^)]*\)\s*\{/;
const declMatch = declRe.exec(noLineComments);
let bodyOpen = -1, bodyClose = -1;
if (declMatch) {
  bodyOpen = declMatch.index + declMatch[0].length - 1; // index of the opening `{`
  let depth = 0;
  for (let i = bodyOpen; i < noLineComments.length; i++) {
    const ch = noLineComments[i];
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) { bodyClose = i; break; } }
  }
  if (bodyClose === -1) blocked('found `function applyKill` but could not brace-match its body.');
}
const inBody = idx => bodyOpen !== -1 && idx > bodyOpen && idx < bodyClose;

// Collect the CALL sites of a bare `name(`, excluding a `function name(` declaration.
function callSites(name) {
  const re = new RegExp('(function\\s+)?\\b' + name + '\\s*\\(', 'g');
  const calls = [];
  let m;
  while ((m = re.exec(noLineComments)) !== null) {
    if (m[1]) continue;            // the `function name(` declaration is not a call
    calls.push(m.index);
  }
  return calls;
}

// C2 — applyKill call sites (its declaration is filtered out by callSites()).
const applyKillCalls = callSites('applyKill');
// C3 — recordKill calls must all be inside applyKill.
const recordKillCalls = callSites('recordKill');
const recordInside = recordKillCalls.filter(inBody).map(lineOf);
const recordOutside = recordKillCalls.filter(i => !inBody(i)).map(lineOf);
// C4 — clearWeaponModifierStacksForPlayer calls must all be inside applyKill (>=1). In modeFFA.js every
// occurrence is a call (the window.* definition lives in weaponModifiers.js).
const clearCalls = callSites('clearWeaponModifierStacksForPlayer');
const clearInside = clearCalls.filter(inBody).map(lineOf);
const clearOutside = clearCalls.filter(i => !inBody(i)).map(lineOf);

const checks = [
  ['C1 applyKill is defined', !!declMatch],
  ['C2 applyKill is called from >= 2 kill paths (combat seam + ability sweep adopt it)', applyKillCalls.length >= 2],
  ['C3 every recordKill() call is inside applyKill (kill recording has ONE owner)', recordOutside.length === 0 && recordInside.length > 0],
  ['C4 every clearWeaponModifierStacksForPlayer() call is inside applyKill, and >=1 (the stack-clear the sweep used to skip is now on the unified path)', clearOutside.length === 0 && clearInside.length > 0]
];

console.log('=== Task 130 (F6) — all kill bookkeeping is unified through applyKill (structural) ===');
console.log('  applyKill body: ' + (declMatch ? 'lines ' + lineOf(bodyOpen) + '..' + lineOf(bodyClose) : 'NOT DEFINED'));
console.log('  applyKill call sites: ' + JSON.stringify(applyKillCalls.map(lineOf)));
console.log('  recordKill()  INSIDE applyKill:  ' + JSON.stringify(recordInside) + '   OUTSIDE: ' + JSON.stringify(recordOutside) + (recordOutside.length ? '  <-- a kill path records outside the primitive' : ''));
console.log('  clearStacks() INSIDE applyKill:  ' + JSON.stringify(clearInside) + '   OUTSIDE: ' + JSON.stringify(clearOutside) + (clearOutside.length ? '  <-- a stack-clear escaped the primitive' : ''));
checks.forEach(([label, ok]) => console.log('  ' + (ok ? 'PASS' : 'FAIL') + '  ' + label));

const failures = checks.filter(c => !c[1]).length;
// COVERAGE — a source-structure net drives no runtime mode/hero/map, so those axes are empty; NET lists
// the structural invariants this run actually checked (derived from the checks array, not hand-typed).
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + checks.map(c => c[0].split(' ')[0]).join(',') + ': kill bookkeeping unified through applyKill]');
if (failures === 0) { console.log('✅ Every kill path routes through applyKill; recordKill + stack-clear have one owner.'); process.exit(0); }
console.log('❌ ' + failures + ' check(s) failed — a kill path bypasses applyKill (F6 regression).'); process.exit(1);
