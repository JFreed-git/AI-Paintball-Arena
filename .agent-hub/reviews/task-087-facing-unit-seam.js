// REVIEWER — 087 merge gate. Does the map format's `facing` have ONE unit, or two?
//
// ─────────────────────────────────────────────────────────────────────────────────────────────
// ☠️ THE FIRST VERSION OF THIS FILE WAS A FALSE-RED GENERATOR AND IT WAS ANCHORED AS THE GATE.
//
// It compared two readings of `facing`: mapSchema's REAL spawnFacingRadians(), and a HAND-WRITTEN
// COPY of how modeFFA reads the field (`return sp.facing`). Its own header said "I do NOT
// re-implement either side." IT DID. The copy was accurate for d995a88 — then worker-3 fixed
// modeFFA to call the boundary, and MY HARDCODED MODEL DID NOT MOVE. The gate then printed
// "GAME aims 55.2deg, EDITOR draws 202.0deg — 33 spawns disagree" AGAINST A TREE WHERE THEY AGREE
// PERFECTLY. It accused the correct fix, and its comment swore it wasn't doing the thing it did.
//
// I failed 087 for hand-rolling a copy of a conversion the engine owns. I then hand-rolled a copy
// of the CONSUMER, inside the gate I built to catch exactly that.
//   Std 84: an instrument that cannot observe the cure will CONVICT the cure.
//   Std 63: a comment describes what someone once intended; only the code says what it does.
//
// ☠️ AND THE HALF I MISSED — worker-3 found it, and it is the worse half:
//   THE OLD GATE **PASSED THE ORIGINAL BUG.** On pre-087 (no `facing` authored anywhere, every spawn
//   at a wall) both readings returned 0, so it printed "one field, one meaning" — PASS. I had proved
//   RED-on-d995a88 and GREEN-on-the-tip and called that two arms. The tip had no authored facings:
//   my "GREEN" WAS THE GATE PASSING THE DISEASE, and I read it as health.
//
//   >> A gate that PASSES the bug and FAILS the fix is not broken. It is INVERTED — and I anchored it
//   >> as the merge condition. Both arms must be a state you have actually SEEN, not two runs that
//   >> happen to differ. THE ARM I NEVER TESTED IS THE ONE THAT WAS LYING (Std 14).
//
// THE FIX IS NOT A FRESHER COPY. IT IS TO STOP MODELLING THE PRODUCT AND ASK IT.
// A units seam can only exist if modeFFA INTERPRETS `facing` ITSELF. So do not compare numbers —
// ASSERT THE DELEGATION (Crew Standard 4: when correctness depends on module A asking module B
// instead of copying B's values, assert the ASKING). If modeFFA asks the boundary, the readings
// CANNOT disagree — by construction, for any input, forever. That is a property, not a sample.
// ─────────────────────────────────────────────────────────────────────────────────────────────
//
// ⚠️ SCOPE — READ THIS BEFORE YOU TRUST A GREEN:
//   This gate answers ONE question: "is there exactly ONE interpreter of the `facing` unit?"
//   It says NOTHING about whether a spawn is aimed at a WALL. The units can agree perfectly while
//   every player stares at a wall — that is STATE C, the half-fix: modeFFA delegates but the maps
//   still hold radians, so spawnFacingRadians(3.526) = 3.5deg = the ORIGINAL WALL DIRECTION.
//
//   >> THE AIM IS tools/verify-spawn-facing.js's JOB, and it must be pointed at the SAME boundary.
//   >> A GREEN HERE **PLUS** A GREEN THERE IS THE MERGE CONDITION. NEITHER ALONE IS ONE.
//
// exit 0 = one interpreter · exit 1 = the seam is present · exit 2 = could not run (never a verdict)
//
// Usage:  node .agent-hub/reviews/task-087-facing-unit-seam.js     (from the repo root)

const fs = require('fs');
const path = require('path');

// Resolve the repo root whether this is run from the root or from .agent-hub/reviews/.
function findRoot() {
  const candidates = [process.cwd(), path.resolve(__dirname, '../..')];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'modeFFA.js')) && fs.existsSync(path.join(c, 'mapSchema.js'))) return c;
  }
  console.log('BLOCKED: cannot locate modeFFA.js + mapSchema.js. Run me from the repo root.');
  console.log('         "I could not look" is not "there is no seam". Refusing to render a verdict.');
  process.exit(2);
}
const ROOT = findRoot();
const modeFFA = fs.readFileSync(path.join(ROOT, 'modeFFA.js'), 'utf8');
const schema = fs.readFileSync(path.join(ROOT, 'mapSchema.js'), 'utf8');

// ── WELDED CONTROL (Std 96): prove the instrument can see a PRESENCE before you trust an ABSENCE.
// mapSchema.js MUST define the boundary. If this finds nothing, my patterns are blind and every
// zero below is a typo rather than a measurement — and a blind zero here reads as "no seam".
const ownerDefines = (schema.match(/function spawnFacingRadians/g) || []).length;
if (ownerDefines < 1) {
  console.log('BLOCKED: mapSchema.js does not define spawnFacingRadians — MY PATTERNS ARE BLIND.');
  console.log('         An absence reported by a blind instrument is not a finding.');
  process.exit(2);
}
console.log('CONTROL  mapSchema.js defines spawnFacingRadians: ' + ownerDefines + '  -> the instrument can see. OK.\n');

// ── THE QUESTION: does modeFFA ASK the owner, or interpret `facing` itself?
const asksOwner = (modeFFA.match(/spawnFacingRadians/g) || []).length;

// A second interpreter looks like either of these. BOTH are the seam.
const ownConversion = (modeFFA.match(/facing[\s\S]{0,80}Math\.PI\s*\/\s*180|Math\.PI\s*\/\s*180[\s\S]{0,80}facing/g) || []).length;
const rawPassthrough = (modeFFA.match(/return\s+sp\.facing|sp\.facing\s*:\s*0/g) || []).length;

console.log('modeFFA.js — who interprets the `facing` unit?');
console.log('  asks the owner (spawnFacingRadians) .. ' + asksOwner);
console.log('  its OWN deg->rad conversion .......... ' + ownConversion + '   (must be 0)');
console.log('  RAW `facing` passthrough ............. ' + rawPassthrough + '   (must be 0)\n');

const problems = [];
if (asksOwner === 0) problems.push('modeFFA.js NEVER calls spawnFacingRadians — it interprets `facing` itself.');
if (ownConversion > 0) problems.push('modeFFA.js carries its OWN deg->rad conversion — a SECOND copy of the unit.');
if (rawPassthrough > 0) problems.push('modeFFA.js returns the RAW `facing` field — reading DEGREES AS RADIANS (57.3x).');

if (problems.length) {
  console.log('RED — THE `facing` UNIT HAS MORE THAN ONE INTERPRETER.');
  problems.forEach((p) => console.log('  · ' + p));
  console.log('');
  console.log('  mapSchema.js owns this unit and says so in its own words: "The value is interpreted');
  console.log('  exactly once, at the boundary, in spawnFacingRadians()." The editor, the Mirror');
  console.log('  button and the validator all honour that. A second interpreter disagrees with all');
  console.log('  three by a factor of 57.3 — and one Mirror click then CORRUPTS the map file.');
  console.log('');
  console.log('  FIX: call window.spawnFacingRadians(sp). Do NOT write `* Math.PI / 180` here —');
  console.log('  that is a second copy of the conversion, and two copies of a unit is how the seam');
  console.log('  comes back. Throw if the boundary is missing; never fall back to a silent 0.');
  process.exit(1);
}

console.log('PASS — `facing` has exactly ONE interpreter (mapSchema.spawnFacingRadians).');
console.log('       The game, the editor, the Mirror button and the validator cannot disagree about');
console.log('       the unit, for any input. The seam is not merely fixed — it is UNWRITABLE.');
console.log('');
console.log('>> AND THIS SAYS NOTHING ABOUT THE AIM. The units can agree while every spawn faces a');
console.log('   wall (state C: maps still in radians -> 3.526 -> 3.5deg -> the wall). Run');
console.log('   tools/verify-spawn-facing.js, pointed at the SAME boundary, for the aim.');
console.log('   BOTH greens, or it does not merge.');
process.exit(0);
