#!/usr/bin/env node
/**
 * RUNNER: manual   (with --write it MUTATES maps/*.json)
 *
 * ONE-SHOT MIGRATION — task 087's units seam.
 *
 * 087 authored 33 `facing` values in RADIANS, because modeFFA.js read the raw field as
 * radians. 089 had already defined `facing` as DEGREES (mapSchema.js:140 — "Stored in
 * DEGREES"). The game was self-consistent and wrong by 57.3x against the editor, the
 * mirror and the validator.
 *
 * This converts the 33 stored values to degrees. It is PURE ARITHMETIC — it does not
 * re-run the raycast sweep, and it must not: the DIRECTIONS were measured correctly, and
 * re-deriving them would put a second, unnecessary variable into a change that has to be
 * provable by reading (the browser suite is under a stop order).
 *
 * THE INVARIANT THIS TOOL EXISTS TO PROVE:
 *
 *     the yaw the GAME uses must not move by this commit.
 *
 * Before: modeFFA read `facing` raw            -> yaw = 4.224
 * After:  modeFFA calls spawnFacingRadians()   -> yaw = 242.016 * PI/180 = 4.224
 *
 * Identical. The game's behaviour is PRESERVED; what changes is that the editor, the
 * mirror and the validator now agree with it instead of disagreeing by 57.3x.
 *
 * It asserts that round-trip through the REAL boundary — require()d from mapSchema.js,
 * not a copy of `deg * PI / 180`. A copy of the conversion is the bug this whole task is
 * about; a copy of it inside the tool that migrates it would be beyond parody.
 *
 * Exit: 0 = every assertion held (and with --write, the files were written)
 *       1 = an assertion FAILED — the maps are untouched
 *       2 = could not run
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MAPS_DIR = path.join(ROOT, 'maps');
const WRITE = process.argv.includes('--write');

// The OWNER of the unit. Do not re-implement it here.
let spawnFacingRadians;
try {
  ({ spawnFacingRadians } = require(path.join(ROOT, 'mapSchema.js')));
} catch (e) {
  console.error('BLOCKED: cannot require mapSchema.js: ' + e.message);
  process.exit(2);
}
if (typeof spawnFacingRadians !== 'function') {
  console.error('BLOCKED: mapSchema.js does not export spawnFacingRadians — it owns this unit.');
  process.exit(2);
}

// CONTROL (Std 96): prove the boundary we are about to trust actually converts.
// If someone "simplifies" spawnFacingRadians() into an identity function, every
// assertion below would pass vacuously and this migration would be a no-op that
// reports success. So: check it on a value whose answer we know independently.
{
  const got = spawnFacingRadians({ facing: 180 });
  if (Math.abs(got - Math.PI) > 1e-12) {
    console.error('BLOCKED: control failed — spawnFacingRadians({facing:180}) = ' + got +
      ', expected PI. The boundary is not converting degrees; refusing to migrate against it.');
    process.exit(2);
  }
  const absent = spawnFacingRadians({});
  if (absent !== 0) {
    console.error('BLOCKED: control failed — a spawn with no `facing` read ' + absent + ', expected 0.');
    process.exit(2);
  }
}

const TAU = Math.PI * 2;
let converted = 0, absentCount = 0, failures = 0;
const rows = [];
const pending = [];

for (const file of fs.readdirSync(MAPS_DIR).filter(f => f.endsWith('.json')).sort()) {
  const full = path.join(MAPS_DIR, file);
  const raw = fs.readFileSync(full, 'utf8');
  const data = JSON.parse(raw);
  const before = JSON.stringify(data.spawns);

  for (const mode of Object.keys(data.spawns || {})) {
    for (const sp of (data.spawns[mode] || [])) {
      if (typeof sp.facing !== 'number' || !isFinite(sp.facing)) { absentCount++; continue; }

      // What the game does TODAY, at d995a88: it read the raw field as radians.
      const yawBefore = sp.facing;

      let deg = (yawBefore % TAU) * 180 / Math.PI;
      if (deg < 0) deg += 360;
      deg = Math.round(deg * 1000) / 1000;   // 0.001 deg = 1.7e-5 rad = 0.4mm at 45m

      // What the game will do AFTER this commit: ask the boundary.
      const yawAfter = spawnFacingRadians({ facing: deg });

      // THE ASSERTION. The game's aim must not move.
      const drift = Math.abs(yawAfter - yawBefore);
      const ok = drift < 1e-4;
      if (!ok) failures++;

      rows.push({
        map: file.replace('.json', ''), mode, id: sp.id || '?',
        yawBefore, deg, yawAfter, drift, ok
      });
      sp.facing = deg;
      converted++;
    }
  }

  // Refuse to write if ANYTHING but `facing` moved. A migration that quietly reformats
  // a map is not a migration, it is a diff nobody can review.
  const strip = o => JSON.stringify(o, (k, v) => (k === 'facing' ? undefined : v));
  if (strip(JSON.parse(before)) !== strip(data.spawns)) {
    console.error('FAIL: ' + file + ': something OTHER than `facing` changed — refusing to write.');
    process.exit(1);
  }
  pending.push({ full, file, raw, data });
}

for (const r of rows) {
  console.log(
    (r.ok ? '  ok  ' : '  XX  ') +
    (r.map + '/' + r.mode + '/' + r.id).padEnd(30) +
    'rad ' + r.yawBefore.toFixed(3).padStart(6) +
    '  ->  ' + (r.deg.toFixed(3) + ' deg').padStart(12) +
    '  ->  yaw ' + r.yawAfter.toFixed(3).padStart(6) +
    '   drift ' + r.drift.toExponential(1)
  );
}

console.log('');
console.log('  spawns converted        : ' + converted + '   (expected 33)');
console.log('  spawns with no `facing` : ' + absentCount + '   (CONTROL: must be untouched, absent stays absent)');
console.log('  max yaw drift           : ' + (rows.length ? Math.max(...rows.map(r => r.drift)).toExponential(1) : 'n/a') + ' rad');

// After conversion, is the unit still ambiguous by inspection? Radians live in [0, 6.284].
// If every converted value is > 6.284, then nobody can ever again mistake this file's
// contents for radians just by looking at them. That is worth checking, and it holds
// only because the smallest authored direction was 0.384 rad = 22 deg.
const minDeg = rows.length ? Math.min(...rows.map(r => r.deg)) : 0;
console.log('  smallest degree value   : ' + minDeg.toFixed(3) +
  (minDeg > TAU ? '   (> 2*PI — the file can no longer be misread as radians)'
                : '   (<= 2*PI — still ambiguous by eye)'));

if (failures) {
  console.error('\nFAIL: ' + failures + ' spawn(s) would have MOVED the game\'s aim. Maps untouched.');
  process.exit(1);
}
if (converted !== 33) {
  console.error('\nFAIL: expected 33 authored facings, found ' + converted + '. Refusing to write.');
  process.exit(1);
}

if (!WRITE) {
  console.log('\nDRY RUN — nothing written. Re-run with --write.');
  process.exit(0);
}

for (const p of pending) {
  // Preserve the file's trailing newline convention.
  const nl = /\n$/.test(p.raw) ? '\n' : '';
  fs.writeFileSync(p.full, JSON.stringify(p.data, null, 2) + nl);
  console.log('  wrote ' + p.file);
}
console.log('\nPASS: 33 facings migrated radians -> degrees. The game\'s yaw is unchanged.');
process.exit(0);
