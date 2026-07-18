#!/usr/bin/env node
// RUNNER: auto
// Pure Node. No browser, no server, no port. ~40ms.
//
// IS `facing` INTERPRETED EXACTLY ONCE, AT THE BOUNDARY?
//
// mapSchema.js:133 states the contract in its own words:
//
//     "The value is interpreted exactly once, at the boundary, in spawnFacingRadians()"
//
// This gate asserts that sentence is TRUE OF THE TREE, rather than merely written in it.
// 089 wrote the sentence; 087 then interpreted `facing` a SECOND time, in modeFFA.js, as
// radians — and because the game and 087's own gates all shared that misreading, every
// instrument agreed and the tree looked green while all 33 spawns aimed at a wall.
//
// ── WHY THIS IS A *STATIC* GATE, AND WHAT IT DELIBERATELY DOES NOT ASK ───────────────────
// It does NOT ask "where does the player actually end up looking?" — that needs the product
// booted, and `tools/verify-spawn-facing-rail.js` boots it and asks exactly that.
//
// This one asks the cheaper, structural question the dynamic gate cannot: *is there a second
// place in the tree where somebody could interpret this unit?* A dynamic gate proves today's
// build aims correctly. It cannot prove that nobody has quietly kept a private copy of
// `deg * PI/180` for tomorrow.
//
// ── AND WHY IT MEASURES modeFFA RATHER THAN MODELLING IT ─────────────────────────────────
// The reviewer's `task-087-facing-unit-seam.js` found the original seam — correctly — with a
// hand-written copy of modeFFA's reading:
//
//     const gameYawRad = (sp) => sp.facing;    // "the GAME's reading"
//
// That is a PHOTOGRAPH of a specific commit. It was accurate at d995a88 and became a fossil
// the moment modeFFA was fixed: it still reports the old raw read as "the game", so it goes
// RED on the corrected tree and — the sharp end — GREEN on a tree with no facings authored at
// all, i.e. on the original bug where every spawn stares at a wall. It passes the bug and
// fails the fix.
//
//   AN ORACLE THAT RE-IMPLEMENTS THE CODE UNDER TEST GRADES THE COMMIT IT WAS WRITTEN AT,
//   FOREVER. Read the file. Never re-type it.
//
// So: this gate reads the actual bytes of the actual source files.
//
// Exit: 0 = one field, one meaning | 1 = a second interpretation exists | 2 = could not run

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');   // tools/ -> repo root. NOT __dirname.

const OWNER = 'mapSchema.js';   // the one file allowed to know what `facing` means

// Every file that is allowed to touch a spawn's facing at all. Enumerated, not globbed: a new
// consumer SHOULD have to be added here deliberately, because adding one is exactly the moment
// somebody re-derives the conversion.
const CONSUMERS = [
  'modeFFA.js',
  'mapEditor.js',
  'mapFormat.js',
  path.join('tools', 'verify-spawn-facing.js'),
  path.join('tools', 'verify-spawn-facing-rail.js'),
  path.join('tools', 'author-spawn-facing.js'),
];

// The conversion, in the forms it actually gets typed. Degrees->radians is `x * Math.PI / 180`
// and its rearrangements; anyone re-deriving it will produce one of these.
const CONVERSION = [
  /Math\.PI\s*\/\s*180/,
  /180\s*\/\s*Math\.PI/,
  /\*\s*0\.0174532/,
  /\*\s*57\.29577/,
];

// Strip comments before scanning. This file's own prose is full of `Math.PI / 180`, and so is
// modeFFA's — a gate that cannot tell a warning about the bug from the bug is a gate that
// fires on its own documentation.
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

let failures = 0;
const pass = (n, d) => console.log('  \x1b[32mPASS\x1b[0m ' + n + (d ? '  — ' + d : ''));
const fail = (n, d) => { failures++; console.log('  \x1b[31mFAIL\x1b[0m ' + n + (d ? '  — ' + d : '')); };

let owner;
try {
  owner = stripComments(fs.readFileSync(path.join(ROOT, OWNER), 'utf8'));
} catch (e) {
  console.error('BLOCKED: cannot read ' + OWNER + ': ' + e.message);
  process.exit(2);
}

console.log('\nfacing: one field, one meaning\n');

// ── CONTROL, FIRST AND UNCONDITIONALLY (Std 96) ──────────────────────────────────────────
// Everything below is an ABSENCE check: "no consumer contains the conversion." An absence is
// only evidence from an instrument that has just demonstrated it can see a PRESENCE. If the
// regexes are broken, or stripComments() eats the whole file, every check below passes
// vacuously and this gate certifies the seam it exists to catch.
//
// So: the OWNER must contain the conversion. It is the one file that is supposed to.
{
  const seen = CONVERSION.filter(re => re.test(owner));
  if (!seen.length) {
    console.error('BLOCKED: control failed — the conversion was not found in ' + OWNER +
      ', the ONE file that must contain it. Either the boundary has moved, or this gate is ' +
      'blind. Refusing to report an absence from an instrument that cannot see a presence.');
    process.exit(2);
  }
  if (!/function\s+spawnFacingRadians/.test(owner)) {
    console.error('BLOCKED: control failed — ' + OWNER + ' does not define spawnFacingRadians().');
    process.exit(2);
  }
  pass('CONTROL: the instrument can see the conversion',
       'found it in ' + OWNER + ', where it belongs (' + seen.length + ' form(s))');
}

// Second control: the boundary must actually CONVERT. A green from a gate whose boundary has
// been flattened into an identity function is worth nothing.
{
  let MapSchema;
  try { MapSchema = require(path.join(ROOT, OWNER)); }
  catch (e) { console.error('BLOCKED: cannot require ' + OWNER + ': ' + e.message); process.exit(2); }
  const got = MapSchema.spawnFacingRadians({ facing: 180 });
  if (Math.abs(got - Math.PI) > 1e-12) {
    console.error('BLOCKED: control failed — spawnFacingRadians({facing:180}) = ' + got + ', not PI.');
    process.exit(2);
  }
  if (MapSchema.spawnFacingRadians({}) !== 0) {
    console.error('BLOCKED: control failed — absent facing did not read 0.');
    process.exit(2);
  }
  pass('CONTROL: the boundary converts degrees',
       'spawnFacingRadians({facing:180}) = PI, and absent reads 0');
}

// ── ASSERTION 1: nobody but the owner interprets the unit ────────────────────────────────
for (const rel of CONSUMERS) {
  let src;
  try { src = stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8')); }
  catch (e) { fail('cannot read ' + rel, e.message); continue; }

  // mapFormat.js legitimately converts an OBJECT's `rotation` (also degrees) — that is a
  // different field with its own conversion, and it is not what this gate is about. So the
  // question is narrowed: does this file convert something it calls a FACING?
  const lines = src.split('\n');
  const guilty = [];
  lines.forEach((ln, i) => {
    if (!CONVERSION.some(re => re.test(ln))) return;
    if (!/facing/i.test(ln)) return;              // not about this field
    guilty.push('line ' + (i + 1) + ': ' + ln.trim());
  });

  if (guilty.length) {
    fail(rel + ' interprets `facing` itself',
      'it must call spawnFacingRadians() instead — a second copy of a unit is how the seam ' +
      'comes back:\n        ' + guilty.join('\n        '));
  } else {
    pass(rel + ' does not interpret `facing`');
  }
}

// ── ASSERTION 2: the ENGINE never reads `facing` raw ─────────────────────────────────────
// This is the 087 bug in one line, and it is invisible to assertion 1: modeFFA never
// CONVERTED anything. It took the raw field and used it AS radians. There is no `Math.PI` to
// grep for. The only tell is that the value reached `entity.yaw` and `camera.rotation`
// without the boundary ever being asked what it meant.
//
// Scoped to modeFFA.js ON PURPOSE. `.facing` is a legitimate thing to READ, COPY, PRINT,
// MIRROR and DISPLAY — those are storage-level moves and they belong in the storage unit.
// mapEditor does all four correctly. The sin is not touching the field; it is letting the
// field reach the ENGINE, which runs on radians, without conversion. So this asks the one
// file where that can happen.
{
  const rel = 'modeFFA.js';
  let src;
  try { src = stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8')); }
  catch (e) {
    console.error('BLOCKED: cannot read ' + rel + ': ' + e.message);
    process.exit(2);
  }

  const rawReads = [];
  src.split('\n').forEach((ln, i) => {
    if (!/\.facing\b/.test(ln)) return;
    if (/spawnFacingRadians/.test(ln)) return;   // the boundary itself
    rawReads.push('line ' + (i + 1) + ': ' + ln.trim());
  });

  if (!/spawnFacingRadians/.test(src)) {
    fail(rel + ' never asks the boundary what `facing` means',
      'the engine runs on radians and the field is stored in degrees. A file that drives ' +
      'entity.yaw and camera.rotation MUST go through spawnFacingRadians().');
  } else if (rawReads.length) {
    fail(rel + ' reads `facing` raw',
      'THIS IS THE 087 BUG. The raw field used as radians — no conversion to grep for, and ' +
      'every instrument agreed with it:\n        ' + rawReads.join('\n        '));
  } else {
    pass(rel + ' never reads `facing` raw',
      'the engine gets its yaw from spawnFacingRadians(), and from nowhere else');
  }
}

// ── ASSERTION 3: the gates ask the boundary too ──────────────────────────────────────────
// A gate that reads the raw field shares the engine's misconception and can only confirm it.
// That is not hypothetical: BOTH of 087's gates did exactly this, agreed with the bug, and
// went green on 33 spawns pointed into a wall (Standard 111 — the circular oracle).
for (const rel of [
  path.join('tools', 'verify-spawn-facing.js'),
  path.join('tools', 'verify-spawn-facing-rail.js'),
  path.join('tools', 'author-spawn-facing.js'),
]) {
  let src;
  try { src = stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8')); }
  catch (e) { fail('cannot read ' + rel, e.message); continue; }

  if (!/spawnFacingRadians/.test(src)) {
    fail(rel + ' grades `facing` without asking the boundary',
      'an instrument that shares the misconception it is testing for cannot fail.');
  } else {
    pass(rel + ' asks the boundary for the unit');
  }
}

// ── ASSERTION 3: the stored values are in the boundary's unit ────────────────────────────
// Degrees. 087 authored 33 values in radians and every one of them fell in [0, 2*PI]. That is
// not proof of radians — 5 degrees is a legal facing — but 33 of 33 landing under 6.284 by
// chance is (6.284/360)^33. It is the signature of the wrong unit, and it is worth naming
// out loud rather than leaving for a human to notice in the editor.
{
  const MAPS = path.join(ROOT, 'maps');
  const vals = [];
  for (const f of fs.readdirSync(MAPS).filter(f => f.endsWith('.json')).sort()) {
    const d = JSON.parse(fs.readFileSync(path.join(MAPS, f), 'utf8'));
    for (const mode of Object.keys(d.spawns || {}))
      for (const sp of (d.spawns[mode] || []))
        if (typeof sp.facing === 'number' && isFinite(sp.facing))
          vals.push({ where: f.replace('.json', '') + '/' + mode + '/' + (sp.id || '?'), v: sp.facing });
  }

  if (!vals.length) {
    pass('no authored facings to unit-check', 'nothing on disk declares one');
  } else {
    const suspicious = vals.filter(x => x.v >= 0 && x.v <= Math.PI * 2);
    const frac = suspicious.length / vals.length;
    if (vals.length >= 8 && frac === 1) {
      fail('all ' + vals.length + ' authored facings fall in [0, 2*PI]',
        'degrees spread over [0,360). Every single value landing inside the RADIAN range is ' +
        'the signature of values authored in the wrong unit — the game would aim ' +
        (vals[0].v).toFixed(1) + ' degrees where the author meant ' +
        (vals[0].v * 180 / Math.PI).toFixed(0) + '.');
    } else {
      pass(vals.length + ' authored facings look like degrees',
        'spread ' + Math.min(...vals.map(x => x.v)).toFixed(1) + '-' +
        Math.max(...vals.map(x => x.v)).toFixed(1) + ' deg; ' + suspicious.length +
        ' inside the radian range (a genuine small angle is legal — all of them would not be)');
    }
  }
}

console.log('');
if (failures) {
  console.log('\x1b[31mRED\x1b[0m — `facing` is interpreted in more than one place, or in the wrong unit.');
  console.log('      mapSchema.js:133 — "interpreted exactly once, at the boundary". Make that true.\n');
  process.exit(1);
}
console.log('\x1b[32mPASS\x1b[0m — one field, one meaning. mapSchema.js is the only file that knows.\n');
process.exit(0);
