// REVIEWER — 087 merge gate. Does the map format's `facing` mean the same thing to the
// GAME (087's rail, modeFFA.js) as it does to the EDITOR/VALIDATOR (089's mapSchema.js)?
//
// I do NOT re-implement either side. I load the REAL mapSchema.spawnFacingRadians() from the
// merged tree, and I read the REAL authored values out of the merged maps.
//
// WELDED CONTROL (Std 96 — an absence is only real from an instrument that has just proven it
// can see a presence): an UN-authored spawn (no `facing`) must come back AGREEING at 0 from
// both readings. If the control does not agree, this harness always prints a delta and its
// disagreements mean nothing. It reports BLIND rather than taking a free finding.

const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

const MapSchema = require(path.join(ROOT, 'mapSchema.js'));

// The GAME's reading (modeFFA.js `spawnFacing`): the raw field, used directly as RADIANS.
//   function spawnFacing(sp) { return (typeof sp.facing === 'number' && isFinite(sp.facing)) ? sp.facing : 0; }
//   ... then: entity.yaw = yaw;  camera.rotation.set(0, yaw, 0, 'YXZ');
const gameYawRad = (sp) =>
  (sp && typeof sp.facing === 'number' && isFinite(sp.facing)) ? sp.facing : 0;

// The EDITOR/VALIDATOR's reading (089): mapSchema.spawnFacingRadians() — deg * PI/180.
const toolYawRad = (sp) => MapSchema.spawnFacingRadians(sp);

const deg = (r) => (r * 180 / Math.PI);
const norm360 = (d) => { let x = d % 360; if (x < 0) x += 360; return x; };

const MAPS = ['Arena', 'CloseSpawns', 'NotASwastika', 'Quadrants', 'Tower'];

// ── CONTROL FIRST, UNCONDITIONALLY ────────────────────────────────────────────────────────
const ctlAbsent = { position: [0, 0, 0] };                 // no facing at all
const ctlA = gameYawRad(ctlAbsent), ctlB = toolYawRad(ctlAbsent);
console.log('CONTROL  spawn with NO facing:  game=' + ctlA.toFixed(4) + 'rad  tool=' + ctlB.toFixed(4) + 'rad');
if (ctlA !== 0 || ctlB !== 0) {
  console.log('BLIND: the two readings do not even agree on the ABSENT case. Harness is untrustworthy.');
  process.exit(2);
}
console.log('CONTROL PASSED — the two readings AGREE when facing is absent, so a disagreement below is real.\n');

let authored = 0, disagree = 0;
const rows = [];

for (const m of MAPS) {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'maps', m + '.json'), 'utf8'));
  const byMode = MapSchema.normalizeSpawns(raw.spawns);
  for (const mode of Object.keys(byMode)) {
    for (const sp of byMode[mode]) {
      if (!Object.prototype.hasOwnProperty.call(sp, 'facing')) continue;
      authored++;
      const g = norm360(deg(gameYawRad(sp)));
      const t = norm360(deg(toolYawRad(sp)));
      if (Math.abs(g - t) > 1.0) {
        disagree++;
        if (rows.length < 8) {
          rows.push('  ' + (m + '/' + mode + '/' + (sp.id || '?')).padEnd(30) +
            'facing=' + String(sp.facing).padEnd(7) +
            '  GAME aims ' + g.toFixed(1).padStart(6) + '°' +
            '   EDITOR draws ' + t.toFixed(1).padStart(5) + '°');
        }
      }
    }
  }
}

console.log('AUTHORED spawns carrying a `facing`: ' + authored);
console.log('Spawns where the GAME and the EDITOR/VALIDATOR disagree by >1°: ' + disagree + '\n');
rows.forEach((r) => console.log(r));
if (disagree > 8) console.log('  ... (' + (disagree - 8) + ' more)');

console.log('');
if (disagree === 0) {
  console.log('PASS — one field, one meaning.');
  process.exit(0);
}
console.log('RED — the map format\'s `facing` means two different things to two live consumers.');
console.log('      The GAME reads it as RADIANS. The EDITOR, MIRROR and VALIDATOR read it as DEGREES.');
process.exit(1);
