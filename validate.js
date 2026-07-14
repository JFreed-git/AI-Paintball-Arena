/**
 * validate.js — Automated validation script for AI Paintball Arena.
 *
 * Tier 1: Static analysis (<1s, no browser)
 *   - JSON config validation (heroes, maps)
 *   - Script load order consistency (build.js vs index.html vs dev.html)
 *   - Cross-module window.* reference checking
 *
 * Tier 2: Headless smoke test (~5s, Puppeteer)
 *   - Per-hero Training Range: fire weapon, trigger abilities, check console errors
 *   - Exit cleanup: leaked scene objects, orphaned DOM overlays
 *
 * Usage:  /opt/homebrew/bin/npm test
 *    or:  /opt/homebrew/bin/node validate.js
 *         /opt/homebrew/bin/node validate.js --tier1   (static only, no browser)
 */

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

// ── Section A: Constants ──

const ROOT = __dirname;
const HEROES_DIR = path.join(ROOT, 'heroes');
const MAPS_DIR = path.join(ROOT, 'maps');
const NODE = '/opt/homebrew/bin/node';

// Pure-data map validator, shared with the browser (window.MapSchema). Requiring
// it here is the whole point of keeping it free of THREE: every map in maps/ gets
// fully checked in tier-1, with no browser and no Puppeteer.
const MapSchema = require('./mapSchema.js');

// The arena size the project is aiming at. A map that cannot seat this many
// players is a WARNING, not an error — the shipped maps top out at 4 spawns and
// authoring more is separate work. Detection now, so it can't be forgotten.
const TARGET_PLAYERS = 8;
const OVERLAY_IDS = ['teleportOverlay', 'pbChargeOverlay', 'meditateOverlay', 'firePoolOverlay'];

// Browser/library globals that are NOT cross-module exports — skip these in ref checks
const BROWSER_GLOBALS = new Set([
  'innerWidth', 'innerHeight', 'addEventListener', 'removeEventListener',
  'location', 'navigator', 'document', 'localStorage', 'sessionStorage',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  'requestAnimationFrame', 'cancelAnimationFrame', 'fetch', 'performance',
  'THREE', 'io', 'matchMedia', 'getComputedStyle', 'devicePixelRatio',
  'open', 'screen', 'parent', 'self', 'top', 'origin',
  'onerror', 'onbeforeunload', 'URL', 'alert', 'confirm', 'prompt',
  'console', 'JSON', 'Math', 'Date', 'Array', 'Object', 'String',
  'Number', 'Boolean', 'RegExp', 'Error', 'TypeError', 'RangeError',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'Symbol',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent',
  'decodeURIComponent', 'encodeURI', 'decodeURI', 'btoa', 'atob',
  'Blob', 'File', 'FileReader', 'FormData', 'Headers', 'Request', 'Response',
  'XMLHttpRequest', 'WebSocket', 'Worker', 'SharedWorker',
  'AudioContext', 'webkitAudioContext', 'Audio', 'Image',
  'MutationObserver', 'ResizeObserver', 'IntersectionObserver',
  'CustomEvent', 'Event', 'KeyboardEvent', 'MouseEvent', 'PointerEvent',
  'getSelection', 'scrollTo', 'scrollBy', 'focus', 'blur', 'close',
  'postMessage', 'dispatchEvent', 'onresize', 'onkeydown', 'onkeyup',
  'onmousedown', 'onmouseup', 'onmousemove', 'onclick', 'oncontextmenu',
  'ontouchstart', 'ontouchend', 'ontouchmove', 'onwheel', 'onscroll',
  'onload', 'onunload', 'onfocus', 'onblur', 'onhashchange', 'onpopstate',
  'Proxy', 'Reflect', 'Intl', 'queueMicrotask', 'structuredClone',
  'crypto', 'TextEncoder', 'TextDecoder', 'AbortController', 'AbortSignal',
  'Gamepad', 'GamepadEvent', 'PointerLockElement',
  'visualViewport', 'history', 'frames', 'length', 'name',
  'closed', 'opener', 'external', 'chrome', 'speechSynthesis',
  'caches', 'indexedDB', 'onmessage', 'onmessageerror',
  'GainNode', 'OscillatorNode', 'AnalyserNode',
  'ClipboardEvent', 'DataTransfer',
  'CSS', 'CSSStyleDeclaration', 'DOMRect', 'DOMMatrix',
  'CanvasRenderingContext2D', 'WebGLRenderingContext', 'WebGL2RenderingContext',
  'OffscreenCanvas', 'Path2D', 'ImageData', 'ImageBitmap',
  'requestIdleCallback', 'cancelIdleCallback',
  'Notification', 'ServiceWorker', 'navigator',
  'Uint8Array', 'Uint16Array', 'Uint32Array', 'Float32Array', 'Float64Array',
  'Int8Array', 'Int16Array', 'Int32Array', 'ArrayBuffer', 'DataView',
  'WeakRef', 'FinalizationRegistry',
]);

// ── Section B: Error Accumulator & Formatting ──

var errors = [];

function addError(opts) {
  errors.push({
    category: opts.category || 'unknown',
    message: opts.message || '',
    file: opts.file || null,
    line: opts.line || null,
    code: opts.code || null,
    expected: opts.expected || null,
    found: opts.found || null,
    context: opts.context || null,
    hint: opts.hint || null
  });
}

// Non-fatal findings — reported, but they do not fail the run.
const warnings = [];

function addWarning(opts) {
  warnings.push({
    category: opts.category || 'unknown',
    message: opts.message || '',
    file: opts.file || null,
    hint: opts.hint || null
  });
}

function formatError(err) {
  var lines = [];
  lines.push('  ERROR [' + err.category + ']: ' + err.message);
  if (err.file) {
    var loc = err.file;
    if (err.line) loc += ':' + err.line;
    lines.push('    File: ' + loc);
  }
  if (err.code) lines.push('    Code: ' + err.code);
  if (err.expected) lines.push('    Expected: ' + err.expected);
  if (err.found) lines.push('    Found: ' + err.found);
  if (err.context) lines.push('    Game state: ' + err.context);
  if (err.hint) lines.push('    ' + err.hint);
  return lines.join('\n');
}

// ── Section C1: JSON Config Validation ──

function runJSONValidation() {
  var count = 0;

  // Hero configs
  var heroFiles;
  try {
    heroFiles = fs.readdirSync(HEROES_DIR).filter(function(f) { return f.endsWith('.json'); });
  } catch (e) {
    addError({ category: 'json-schema', message: 'Cannot read heroes/ directory', hint: e.message });
    return count;
  }

  for (var i = 0; i < heroFiles.length; i++) {
    var hf = heroFiles[i];
    var hPath = path.join(HEROES_DIR, hf);
    var raw;
    try {
      raw = fs.readFileSync(hPath, 'utf8');
    } catch (e) {
      addError({ category: 'json-schema', message: 'Cannot read ' + hf, file: hPath, hint: e.message });
      continue;
    }
    var data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      addError({
        category: 'json-schema',
        message: 'Invalid JSON in ' + hf,
        file: hPath,
        found: e.message,
        hint: 'Fix JSON syntax error'
      });
      continue;
    }

    if (hf === '_global.json') {
      // Global baseline checks
      var globalFields = ['walkSpeed', 'sprintSpeed', 'jumpVelocity', 'sprintStamina'];
      for (var g = 0; g < globalFields.length; g++) {
        if (typeof data[globalFields[g]] !== 'number') {
          addError({
            category: 'json-schema',
            message: '_global.json missing or invalid field: ' + globalFields[g],
            file: hPath,
            expected: 'number',
            found: typeof data[globalFields[g]]
          });
        }
      }
      count++;
      continue;
    }

    // Hero schema checks
    if (typeof data.id !== 'string' || !data.id) {
      addError({ category: 'json-schema', message: hf + ' missing required field: id', file: hPath, expected: 'string', found: String(data.id) });
    }
    if (typeof data.name !== 'string' || !data.name) {
      addError({ category: 'json-schema', message: hf + ' missing required field: name', file: hPath, expected: 'string', found: String(data.name) });
    }
    if (!data.weapon || typeof data.weapon !== 'object') {
      addError({ category: 'json-schema', message: hf + ' missing required field: weapon', file: hPath, expected: 'object' });
    } else {
      if (typeof data.weapon.cooldownMs !== 'number') {
        addError({ category: 'json-schema', message: hf + ' weapon missing cooldownMs', file: hPath, expected: 'number', found: typeof data.weapon.cooldownMs });
      }
      if (typeof data.weapon.damage !== 'number') {
        addError({ category: 'json-schema', message: hf + ' weapon missing damage', file: hPath, expected: 'number', found: typeof data.weapon.damage });
      }
    }
    if (!Array.isArray(data.hitbox) || data.hitbox.length === 0) {
      addError({ category: 'json-schema', message: hf + ' missing or empty hitbox array', file: hPath, expected: 'non-empty array' });
    } else {
      for (var h = 0; h < data.hitbox.length; h++) {
        var seg = data.hitbox[h];
        if (!seg.shape) addError({ category: 'json-schema', message: hf + ' hitbox[' + h + '] missing shape', file: hPath });
        if (typeof seg.damageMultiplier !== 'number') addError({ category: 'json-schema', message: hf + ' hitbox[' + h + '] missing damageMultiplier', file: hPath });
      }
    }
    if (!Array.isArray(data.bodyParts) || data.bodyParts.length === 0) {
      addError({ category: 'json-schema', message: hf + ' missing or empty bodyParts array', file: hPath, expected: 'non-empty array' });
    }
    if (Array.isArray(data.abilities)) {
      for (var a = 0; a < data.abilities.length; a++) {
        var ab = data.abilities[a];
        if (!ab.id) addError({ category: 'json-schema', message: hf + ' abilities[' + a + '] missing id', file: hPath });
        if (!ab.name) addError({ category: 'json-schema', message: hf + ' abilities[' + a + '] missing name', file: hPath });
        if (!ab.key) addError({ category: 'json-schema', message: hf + ' abilities[' + a + '] missing key', file: hPath });
        if (typeof ab.cooldownMs !== 'number') addError({ category: 'json-schema', message: hf + ' abilities[' + a + '] missing cooldownMs', file: hPath });
      }
    }
    count++;
  }

  // Map configs
  var mapFiles;
  try {
    mapFiles = fs.readdirSync(MAPS_DIR).filter(function(f) { return f.endsWith('.json'); });
  } catch (e) {
    addError({ category: 'json-schema', message: 'Cannot read maps/ directory', hint: e.message });
    return count;
  }

  for (var m = 0; m < mapFiles.length; m++) {
    var mf = mapFiles[m];
    var mPath = path.join(MAPS_DIR, mf);
    var mRaw;
    try {
      mRaw = fs.readFileSync(mPath, 'utf8');
    } catch (e) {
      addError({ category: 'json-schema', message: 'Cannot read ' + mf, file: mPath, hint: e.message });
      continue;
    }
    var mData;
    try {
      mData = JSON.parse(mRaw);
    } catch (e) {
      addError({ category: 'json-schema', message: 'Invalid JSON in ' + mf, file: mPath, found: e.message });
      continue;
    }
    // Full map validation via mapSchema.js — the same pure-data module the
    // browser loads, so the validator and the game can never disagree about
    // whether a map is valid. This is what catches the class of bug where a
    // spawn sits inside solid geometry (the old checks only verified that a
    // `spawns` object existed at all, which an empty `ctf: []` satisfied).
    var report = MapSchema.validateMap(mData, { targetPlayers: TARGET_PLAYERS });
    for (var e = 0; e < report.errors.length; e++) {
      addError({
        category: 'map-schema',
        message: mf + ': ' + report.errors[e].message,
        file: mPath
      });
    }
    for (var w = 0; w < report.warnings.length; w++) {
      addWarning({
        category: 'map-schema',
        message: mf + ': ' + report.warnings[w].message,
        file: mPath
      });
    }
    count++;
  }

  return count;
}

// ── Section C2: Script Load Order ──

function parseScriptsFromBuildJS() {
  var buildPath = path.join(ROOT, 'build.js');
  var content = fs.readFileSync(buildPath, 'utf8');
  var match = content.match(/const SCRIPTS\s*=\s*\[([\s\S]*?)\]/);
  if (!match) {
    addError({ category: 'script-order', message: 'Cannot find SCRIPTS array in build.js', file: buildPath });
    return [];
  }
  var entries = [];
  var re = /['"]([^'"]+\.js)['"]/g;
  var m;
  while ((m = re.exec(match[1])) !== null) {
    entries.push(m[1]);
  }
  return entries;
}

function parseScriptsFromHTML(htmlFile) {
  var content = fs.readFileSync(path.join(ROOT, htmlFile), 'utf8');
  var scripts = [];
  var re = /<script\s+src="([^"]+\.js)"[^>]*>/g;
  var m;
  while ((m = re.exec(content)) !== null) {
    var src = m[1];
    // Skip CDN URLs and socket.io
    if (src.startsWith('http://') || src.startsWith('https://') || src.startsWith('/socket.io')) continue;
    scripts.push(src);
  }
  return scripts;
}

function isSubsequence(subset, superset) {
  var j = 0;
  for (var i = 0; i < superset.length && j < subset.length; i++) {
    if (superset[i] === subset[j]) j++;
  }
  return j === subset.length;
}

// ── mapSchema self-tests ──────────────────────────────────────────────────────
// Every error branch in mapSchema is dead code as far as the shipped maps are
// concerned — all 6 of them are clean, so a validator that silently stopped
// detecting anything would still go green. These fixtures exercise each error
// code against a deliberately broken map, so the DETECTOR itself is tested, not
// just the data. Pure Node, no browser.
function checkMapSchemaSelfTests() {
  var cases = 0;

  // A minimal valid map: one box well away from the single spawn.
  function baseMap() {
    return {
      name: 'fixture',
      arena: { width: 40, length: 40 },
      objects: [{ id: 'o1', type: 'box', position: [10, 0, 10], size: [2, 3, 2] }],
      spawns: { ffa: [{ id: 's1', position: [-10, 0, -10], team: 0 }] }
    };
  }

  function expectCode(label, mutate, code) {
    cases++;
    var m = baseMap();
    mutate(m);
    var report = MapSchema.validateMap(m);
    var hit = report.errors.some(function (e) { return e.code === code; });
    if (!hit) {
      addError({
        category: 'map-schema-selftest',
        message: 'mapSchema failed to detect: ' + label,
        expected: 'an error with code "' + code + '"',
        found: report.errors.length ? report.errors.map(function (e) { return e.code; }).join(', ') : '(no errors at all)',
        hint: 'The detector for this failure mode is broken — maps with this defect would now pass tier-1.'
      });
    }
  }

  // Sanity: the clean fixture must produce NO errors, or every case below is vacuous.
  cases++;
  var clean = MapSchema.validateMap(baseMap());
  if (clean.errors.length) {
    addError({
      category: 'map-schema-selftest',
      message: 'the clean fixture map does not validate — every other self-test is meaningless',
      found: clean.errors.map(function (e) { return e.code + ': ' + e.message; }).join('; ')
    });
  }

  expectCode('an empty spawn-mode array (the Arena ctf:[] bug)',
    function (m) { m.spawns.ctf = []; }, 'spawns.mode.empty');

  expectCode('a spawn inside solid geometry',
    function (m) { m.spawns.ffa[0].position = [10, 0, 10]; }, 'spawn.inside_geometry');

  expectCode('a spawn outside the arena bounds',
    function (m) { m.spawns.ffa[0].position = [999, 0, 999]; }, 'spawn.out_of_bounds');

  expectCode('a spawn below the floor',
    function (m) { m.spawns.ffa[0].position = [-10, -5, -10]; }, 'spawn.below_ground');

  expectCode('two spawns stacked on each other (the operator\'s bug)',
    function (m) { m.spawns.ffa.push({ id: 's2', position: [-10, 0, -10], team: 0 }); }, 'spawn.stacked');

  expectCode('supportedModes declaring a mode with no spawns',
    function (m) { m.supportedModes = ['ffa', 'ctf']; }, 'supportedModes.unbacked');

  expectCode('fewer spawns than the declared maxPlayers',
    function (m) { m.maxPlayers = 8; }, 'spawns.below_declared_max');

  expectCode('an unknown object type',
    function (m) { m.objects[0].type = 'dodecahedron'; }, 'object.type.unknown');

  expectCode('a malformed object position',
    function (m) { m.objects[0].position = [1, 2]; }, 'object.position');

  expectCode('a malformed object size',
    function (m) { m.objects[0].size = ['big', 2, 2]; }, 'object.size');

  expectCode('a duplicate object id',
    function (m) { m.objects.push({ id: 'o1', type: 'box', position: [-5, 0, 5], size: [1, 1, 1] }); },
    'object.id.duplicate');

  expectCode('a missing arena block',
    function (m) { delete m.arena; }, 'arena.missing');

  // ── THE BOUNDARY. This is the bug, pinned, in pure Node. ───────────────────
  // The fixture box spans x 9..11, so its face is at x=9 and the engine's player
  // radius is 0.5. A spawn 0.4 from that face is EMBEDDED; a spawn 0.6 from it is
  // CLEAR. Those two points are what the whole task turns on:
  //
  //   - mapSchema once carried its own PLAYER_RADIUS = 0.3 (copied from a
  //     never-firing physics.js fallback that modelled the map editor's fly-camera).
  //     At 0.3, the 0.4 spawn reads as CLEAR — and tier-1 waved through a spawn the
  //     engine would immediately teleport the player out of. It shipped green.
  //   - Both cases now route through physics.js isPointClear(), so this asserts the
  //     ENGINE'S answer, not a re-derivation of it.
  //
  // Re-introduce ANY hand-rolled radius smaller than the engine's and the first case
  // goes red. Make the validator paranoid (flag everything) and the second goes red.
  // A test that only checks the real maps' spawns cannot do this — they all sit
  // metres from geometry, so the entire 0.2m error band is invisible to them. That
  // is exactly how the first version of this suite passed on broken code.
  cases++;
  var embedded = baseMap();
  embedded.spawns.ffa[0].position = [8.6, 0, 10];        // 0.4 from the face: inside
  if (!MapSchema.validateMap(embedded).errors.some(function (e) { return e.code === 'spawn.inside_geometry'; })) {
    addError({
      category: 'map-schema-selftest',
      message: 'a spawn 0.4m from a wall face was NOT flagged — the validator is using a player radius smaller than the engine\'s 0.5',
      expected: 'spawn.inside_geometry (the engine pushes a player out at this distance)',
      found: '(no error — certified as a valid spawn)',
      hint: 'This is the exact defect that shipped: a 0.3 radius leaves a 0.2m ring around every collider where tier-1 says clear and the engine says embedded. Do not re-derive the radius — call physics.js isPointClear().'
    });
  }

  cases++;
  var clearance = baseMap();
  clearance.spawns.ffa[0].position = [8.4, 0, 10];        // 0.6 from the face: clear
  if (MapSchema.validateMap(clearance).errors.some(function (e) { return e.code === 'spawn.inside_geometry'; })) {
    addError({
      category: 'map-schema-selftest',
      message: 'a spawn 0.6m from a wall face WAS flagged as inside geometry — the validator is over-rejecting',
      expected: 'no error (the engine leaves a player here alone)',
      found: 'spawn.inside_geometry',
      hint: 'A validator that rejects legal spawns is not "safe" — it makes map authors distrust it, and the next real hit gets ignored.'
    });
  }

  // The copy must not grow back. mapSchema declaring its own physics constant is the
  // root of every mapSchema bug in this task, and it is invisible at runtime — the
  // validator keeps showing green while it drifts. So: check the SOURCE. A plausible
  // value with no owner does not fail, it RECRUITS; the only reliable fix is that
  // there is nowhere for it to live.
  cases++;
  var schemaSrc = fs.readFileSync(path.join(ROOT, 'mapSchema.js'), 'utf8');
  var redeclared = ['PLAYER_RADIUS', 'EYE_HEIGHT', 'GROUND_Y', 'MAX_STEP_HEIGHT'].filter(function (k) {
    // `var K = <number>` — a literal. `var K = engine().K` is the correct form and passes.
    return new RegExp('\\b(var|let|const)\\s+' + k + '\\s*=\\s*-?[0-9.]+').test(schemaSrc);
  });
  if (redeclared.length) {
    addError({
      category: 'map-schema-selftest',
      message: 'mapSchema.js re-declares engine physics constants as literals: ' + redeclared.join(', '),
      expected: 'mapSchema owns no physics constants — it reads them from physics.js via engine()',
      found: redeclared.join(', ') + ' assigned a numeric literal',
      hint: 'physics.js is the sole authority. A second copy drifts silently and the validator then certifies wall-spawns while green. Use engine().<CONST>.'
    });
  }

  // An object id that collides with Object.prototype must NOT report a phantom
  // duplicate (the seen-set has to be prototype-free).
  cases++;
  var protoMap = baseMap();
  protoMap.objects[0].id = 'constructor';
  var protoReport = MapSchema.validateMap(protoMap);
  if (protoReport.errors.some(function (e) { return e.code === 'object.id.duplicate'; })) {
    addError({
      category: 'map-schema-selftest',
      message: 'phantom duplicate-id error for an object id of "constructor"',
      expected: 'no error — it is the only object with that id',
      found: 'object.id.duplicate',
      hint: 'The seen-id set is a bare {}; use Object.create(null) so Object.prototype keys are not truthy.'
    });
  }

  // normalizeSpawns must PRESERVE unknown keys. The editor normalises on load and
  // writes on save, so dropping mirrorPairId here permanently destroys a map's
  // mirror links the first time someone opens and saves it.
  cases++;
  var rich = {
    ffa: [{
      id: 'spawn_1', position: [1, 0, 2], team: 'A',
      mirrorPairId: 'smp_1', mirrorAxis: 'z', quadGroupId: 'qg_1', quadRole: 'rot90'
    }]
  };
  var normed = MapSchema.normalizeSpawns(rich).ffa[0];
  var lost = ['mirrorPairId', 'mirrorAxis', 'quadGroupId', 'quadRole'].filter(function (k) {
    return normed[k] !== rich.ffa[0][k];
  });
  if (lost.length) {
    addError({
      category: 'map-schema-selftest',
      message: 'normalizeSpawns DROPS spawn keys: ' + lost.join(', ') + ' — silent, permanent map data loss',
      expected: 'every key preserved; only team coerced to a number',
      found: 'lost ' + lost.join(', '),
      hint: 'Copy the spawn object and override team; do not rebuild it from {id, position, team}.'
    });
  }
  if (normed.team !== 1) {
    addError({
      category: 'map-schema-selftest',
      message: 'normalizeSpawns did not coerce the legacy letter team "A" to 1',
      expected: 'team === 1',
      found: 'team === ' + JSON.stringify(normed.team)
    });
  }

  return cases;
}

function checkScriptOrder() {
  var buildScripts = parseScriptsFromBuildJS();
  if (buildScripts.length === 0) return;

  // Check all SCRIPTS exist on disk
  for (var i = 0; i < buildScripts.length; i++) {
    var fp = path.join(ROOT, buildScripts[i]);
    if (!fs.existsSync(fp)) {
      addError({
        category: 'script-order',
        message: 'File in SCRIPTS array does not exist: ' + buildScripts[i],
        file: path.join(ROOT, 'build.js'),
        hint: 'Remove from SCRIPTS or create the file'
      });
    }
  }

  // devConsole.js must NOT be in SCRIPTS
  if (buildScripts.indexOf('devConsole.js') !== -1) {
    addError({
      category: 'script-order',
      message: 'devConsole.js should not be in SCRIPTS (it is dev-only)',
      file: path.join(ROOT, 'build.js')
    });
  }

  // index.html: intersection with SCRIPTS must maintain same relative order
  var indexScripts = parseScriptsFromHTML('index.html');
  var indexIntersection = indexScripts.filter(function(s) { return buildScripts.indexOf(s) !== -1; });
  var buildSubsetForIndex = buildScripts.filter(function(s) { return indexIntersection.indexOf(s) !== -1; });
  if (!isSubsequence(buildSubsetForIndex, indexScripts)) {
    addError({
      category: 'script-order',
      message: 'index.html script order diverges from build.js SCRIPTS order',
      file: path.join(ROOT, 'index.html'),
      expected: 'Same relative order as build.js: ' + buildSubsetForIndex.join(', '),
      found: 'index.html order: ' + indexIntersection.join(', '),
      hint: 'Reorder script tags in index.html to match build.js dependency order'
    });
  }

  // dev.html: intersection check (dev.html omits some production files and adds dev-only files)
  var devScripts = parseScriptsFromHTML('dev.html');
  var devIntersection = devScripts.filter(function(s) { return buildScripts.indexOf(s) !== -1; });
  var buildSubsetForDev = buildScripts.filter(function(s) { return devIntersection.indexOf(s) !== -1; });
  if (!isSubsequence(buildSubsetForDev, devScripts)) {
    addError({
      category: 'script-order',
      message: 'dev.html script order diverges from build.js SCRIPTS order',
      file: path.join(ROOT, 'dev.html'),
      expected: 'Same relative order as build.js: ' + buildSubsetForDev.join(', '),
      found: 'dev.html order: ' + devIntersection.join(', '),
      hint: 'Reorder script tags in dev.html to match build.js dependency order'
    });
  }
}

// ── Section C3: Cross-Module References ──

function checkCrossModuleRefs() {
  var buildScripts = parseScriptsFromBuildJS();
  if (buildScripts.length === 0) return;

  var cumulativeExports = new Set();
  var issueCount = 0;

  for (var i = 0; i < buildScripts.length; i++) {
    var filePath = path.join(ROOT, buildScripts[i]);
    if (!fs.existsSync(filePath)) continue;
    var content = fs.readFileSync(filePath, 'utf8');

    // Extract exports: window.XXX = (assignments)
    var exportRe = /window\.(\w+)\s*=/g;
    var em;
    while ((em = exportRe.exec(content)) !== null) {
      cumulativeExports.add(em[1]);
    }

    // Extract unguarded calls: window.XXX(
    var callRe = /window\.(\w+)\s*\(/g;
    var cm;
    while ((cm = callRe.exec(content)) !== null) {
      var funcName = cm[1];

      // Skip browser globals
      if (BROWSER_GLOBALS.has(funcName)) continue;
      // Skip if it's already exported
      if (cumulativeExports.has(funcName)) continue;

      // Check if it's guarded in the preceding context (~200 chars before)
      var contextStart = Math.max(0, cm.index - 200);
      var preceding = content.substring(contextStart, cm.index);

      var isGuarded = false;
      // typeof window.XXX
      if (preceding.indexOf('typeof window.' + funcName) !== -1) isGuarded = true;
      // if (window.XXX) or window.XXX &&
      if (preceding.match(new RegExp('if\\s*\\(\\s*window\\.' + funcName + '\\s*[)&]'))) isGuarded = true;
      if (preceding.match(new RegExp('window\\.' + funcName + '\\s*&&'))) isGuarded = true;
      // && window.XXX (combined guard: `if (a && window.XXX)`)
      if (preceding.match(new RegExp('&&\\s*window\\.' + funcName + '\\s*[)\\s]'))) isGuarded = true;
      // window.XXX ? (ternary)
      if (preceding.match(new RegExp('window\\.' + funcName + '\\s*\\?'))) isGuarded = true;

      if (!isGuarded) {
        // Find line number
        var lineNum = content.substring(0, cm.index).split('\n').length;
        var lineContent = content.split('\n')[lineNum - 1].trim();

        addError({
          category: 'cross-module',
          message: 'Unguarded call to window.' + funcName + '() — not yet exported by any prior script',
          file: filePath,
          line: lineNum,
          code: lineContent,
          expected: funcName + ' should be exported (window.' + funcName + ' = ...) in a script that loads before ' + buildScripts[i],
          hint: 'Either move the export earlier, add a guard (if (window.' + funcName + ') ...), or add to BROWSER_GLOBALS if this is a browser API'
        });
        issueCount++;
      }
    }
  }

  return issueCount;
}

// ── Section C2: Player prototype method reference check ──
//
// The cross-module check above only sees `window.NAME(` calls, so it is BLIND to
// method calls on entity instances — e.g. `entry.entity.update3DHealthBar()`. That exact
// call shipped to HEAD while the method did not exist on the Player prototype, and every
// green build missed it. This check closes that gap.
//
// Convention it relies on (verified in the codebase): player entities are stored on an
// `.entity` property (state.players[id].entity is a Player instance), so every
// `.entity.METHOD(` call site must resolve to a real `Player.prototype.METHOD`.
function checkPrototypeMethodRefs() {
  var buildScripts = parseScriptsFromBuildJS();
  if (buildScripts.length === 0) return 0;

  // 1. Collect the set of methods defined on the Player prototype across the bundle.
  var playerMethods = new Set();
  for (var i = 0; i < buildScripts.length; i++) {
    var defPath = path.join(ROOT, buildScripts[i]);
    if (!fs.existsSync(defPath)) continue;
    var defSrc = fs.readFileSync(defPath, 'utf8');
    var defRe = /Player\.prototype\.(\w+)\s*=/g;
    var dm;
    while ((dm = defRe.exec(defSrc)) !== null) playerMethods.add(dm[1]);
  }
  if (playerMethods.size === 0) return 0; // Player prototype not in this bundle — nothing to verify

  // 2. Find every `.entity.METHOD(` call site and verify the method exists on Player.
  var issueCount = 0;
  var callRe = /\.entity\.(\w+)\s*\(/g;
  for (var j = 0; j < buildScripts.length; j++) {
    var filePath = path.join(ROOT, buildScripts[j]);
    if (!fs.existsSync(filePath)) continue;
    var content = fs.readFileSync(filePath, 'utf8');
    var cm;
    while ((cm = callRe.exec(content)) !== null) {
      var method = cm[1];
      if (playerMethods.has(method)) continue;
      var lineNum = content.substring(0, cm.index).split('\n').length;
      var lineContent = content.split('\n')[lineNum - 1].trim();
      addError({
        category: 'prototype-method',
        message: 'Call to entity.' + method + '() but Player.prototype.' + method + ' is not defined',
        file: filePath,
        line: lineNum,
        code: lineContent,
        expected: 'Player.prototype.' + method + ' = function (...) { ... } defined in player.js',
        hint: 'Either the method was renamed/removed on the Player prototype, or this call is a typo. ' +
              'This is the class of bug that let update3DHealthBar() ship as a call with no definition.'
      });
      issueCount++;
    }
  }
  return issueCount;
}

// ── Section C3: Hero-JSON <-> effect-registry cross-check ──
//
// Every ability and weapon-modifier id declared in a hero JSON must resolve to a real
// registered implementation, or the hero silently gets a no-op (the "7 abilities had no
// audio for months" class of bug). Both live in real, statically-discoverable registries:
//   - abilities:       ability.id  -> AbilityManager.registerEffect('id', ...)
//   - weaponModifiers: modifier.id -> AbilityManager.registerWeaponModifier('id', ...)
// This is the forward direction only (hero -> handler). The reverse (a registered handler no
// hero uses) is intentionally NOT flagged: registered-but-unused is legitimate here (e.g. the
// 'meleeOnly' modifier is registered but referenced by no shipped hero).
//
// Passives are deliberately NOT cross-checked: they have no handler registry. Shipped passives
// (manaRegen, manaSprint, doubleJump) are param-driven — their behaviour comes from mana/config
// params read generically, not from an `id === 'x'` dispatch — so a static id->handler check
// would false-positive on every legitimate passive. (The only literal 'manaRegen' in the tree
// lives in devHeroEditor.js, which isn't even in the production bundle.)
function checkHeroEffectRegistry() {
  var buildScripts = parseScriptsFromBuildJS();
  if (buildScripts.length === 0) return 0;

  // Concatenate the JS bundle once for registry + literal extraction.
  var blob = '';
  for (var i = 0; i < buildScripts.length; i++) {
    var p = path.join(ROOT, buildScripts[i]);
    if (fs.existsSync(p)) blob += '\n' + fs.readFileSync(p, 'utf8');
  }

  var registeredEffects = new Set();
  var em;
  var effectRe = /registerEffect\(\s*['"](\w+)['"]/g;
  while ((em = effectRe.exec(blob)) !== null) registeredEffects.add(em[1]);

  var registeredModifiers = new Set();
  var mm;
  var modRe = /registerWeaponModifier\(\s*['"](\w+)['"]/g;
  while ((mm = modRe.exec(blob)) !== null) registeredModifiers.add(mm[1]);

  // If neither registry is present, this bundle doesn't own abilities — skip.
  if (registeredEffects.size === 0 && registeredModifiers.size === 0) return 0;

  var issueCount = 0;
  var heroFiles;
  try {
    heroFiles = fs.readdirSync(HEROES_DIR).filter(function (f) {
      return f.endsWith('.json') && f !== '_global.json';
    });
  } catch (e) { return 0; }

  for (var h = 0; h < heroFiles.length; h++) {
    var heroPath = path.join(HEROES_DIR, heroFiles[h]);
    var hero;
    try { hero = JSON.parse(fs.readFileSync(heroPath, 'utf8')); }
    catch (e) { continue; } // malformed JSON is reported by runJSONValidation

    (hero.abilities || []).forEach(function (a) {
      if (!a || !a.id) return;
      if (!registeredEffects.has(a.id)) {
        addError({
          category: 'effect-registry',
          message: 'Hero "' + (hero.id || heroFiles[h]) + '" declares ability "' + a.id + '" with no registered effect',
          file: heroPath,
          expected: "AbilityManager.registerEffect('" + a.id + "', { onActivate, ... }) in abilities.js",
          hint: 'The ability will silently do nothing. Register an effect for this id, or fix the id.'
        });
        issueCount++;
      }
    });

    (hero.weaponModifiers || []).forEach(function (mod) {
      if (!mod || !mod.id) return;
      if (!registeredModifiers.has(mod.id)) {
        addError({
          category: 'effect-registry',
          message: 'Hero "' + (hero.id || heroFiles[h]) + '" declares weaponModifier "' + mod.id + '" with no registered handler',
          file: heroPath,
          expected: "AbilityManager.registerWeaponModifier('" + mod.id + "', fn) in abilities.js",
          hint: 'The modifier will silently do nothing. Register a handler for this id, or fix the id.'
        });
        issueCount++;
      }
    });
  }
  return issueCount;
}

// ── Section D1: Server Management ──
// validate.js does NOT keep its own server boot. It consumes tests/harness-server.js — the ONE
// shared, load-immune module — exactly as every other net must (070 keystone; leader msg-0868,
// reviewer msg-0865). The local copy this replaces carried a 5-SECOND race deadline that false-fired
// on the reviewer tonight (the server took 6613ms; the code was fine, the DEADLINE failed). This is
// npm test itself — the suite the whole crew quotes when it says "green" — so the cure that sat
// built-but-inert on this branch could not be allowed to skip the one patient that matters most.
// A fix that nothing calls is not a fix: grep for harness-server here must be >= 1, and the local
// five-second server deadline must be GONE (no such setTimeout survives). findFreePort/startServer/
// stopServer are now the guarded, EADDRINUSE-fast, 60s-backstopped module functions.
// harness-server's waitFor is NOT imported here on purpose: it polls a NODE-side post-condition, and
// every wait in this file is a PAGE-side one, so they go through page.waitForFunction with the
// explicit TIER2_READY_MS backstop below. An import nothing calls is the very thing this task exists
// to delete — so it does not get one for the look of it.
var harnessServer = require('./tests/harness-server.js');
var findFreePort = harnessServer.findFreePort;
var startServer = harnessServer.startServer;
var stopServer = harnessServer.stopServer;
var newGamePage = harnessServer.newGamePage;
var waitInPage = harnessServer.waitInPage;

// ── Section D2: Puppeteer Setup ──

// A GENEROUS BACKSTOP for every page-level readiness wait — NOT a race deadline. On today's
// oversubscribed box a legitimate cold Chrome + game-load runs well past the old 3-15s deadlines and
// false-REDs; the real failure signals (page crash, navigation error, a thrown assertion) still fire
// immediately and load-independently, so a slow box just polls more, never fails false. Every
// page.goto / waitForFunction / launch below uses THIS ceiling instead of its own hand-picked
// seconds — the deadline-hygiene rule ("no bare launch/goto/waitForFunction, no race deadline")
// applied to npm test's own file first (Standard 9). Env-overridable for pathological load.
var TIER2_READY_MS = Number(process.env.VALIDATE_TIER2_READY_MS) || 60000;

// The browser comes from harness-server, which prefers REAL Chrome (its compositor runs, so the game
// ticks on the real frame clock) and falls back to bundled Chromium + a timer shim only while SAYING
// SO LOUDLY. It also PRINTS WHICH BROWSER IT GOT — without that line we get to have tonight again on
// a different box and never know why.
var browserKind = null;   // { needsShim, version, degraded }

async function launchBrowser() {
  var puppeteer;
  try {
    puppeteer = require('puppeteer');
  } catch (e) {
    throw new Error('Puppeteer not installed. Run: /opt/homebrew/bin/npm install --save-dev puppeteer');
  }
  var res = await harnessServer.launchGameBrowser(puppeteer, { timeoutMs: TIER2_READY_MS });
  browserKind = res;
  return res.browser;
}

function delay(ms) {
  return new Promise(function(resolve) { setTimeout(resolve, ms); });
}

// Every tier-2 page comes from harness-server.newGamePage — which installs the timer-backed rAF
// BEFORE any game script binds its loop. Without it requestAnimationFrame never fires in this
// headless browser (measured: 0 callbacks in 2s, every config), so the game loop never runs and the
// page we assert against is SEATED AND FROZEN — entities constructed, nothing ever moving. Every
// browser test in this repo was reading a frozen game until tonight.
async function setupPage(browser, port) {
  var res = await newGamePage(browser, port, { shim: !!(browserKind && browserKind.needsShim) });
  // REFUSE TO GRADE A GAME WE CANNOT WATCH RUN. If the browser paints no frames, every runtime
  // assertion below is vacuous — and a vacuous green is what this whole batch exists to kill. This
  // throws with exitCode 2 (BLOCKED: could not verify), never a red and never a pass.
  await harnessServer.assertGameLoopAlive(res.page);
  return { page: res.page, collectedErrors: res.errors };
}

// ── Section D3: Per-Hero Smoke Test ──

// THE single source of the inputs the per-hero net drives. Its coverage detail is derived from this
// list, so the line cannot claim an ability key the net stopped pressing. (Task 084)
var HERO_NET_ABILITY_KEYS = ['ability1', 'ability2', 'ability3', 'secondaryDown'];

async function testHero(page, collectedErrors, heroId) {
  var beforeCount = collectedErrors.length;

  // Start training range with this hero
  await page.evaluate(function(hId) {
    window.startTrainingRange({ _heroId: hId });
  }, heroId);

  // Wait for training range to be active
  try {
    // req-4 flake fix (worker-2's root cause): the OLD wait polled the PROXY `trainingRangeActive`,
    // which flips true a frame BEFORE the player entity exists — then the next line read st.player
    // and got null on a busy box. Poll the REAL post-condition (the player itself), so the wait
    // cannot resolve early. Load-immune by construction: a slow box polls more, never resolves before
    // the player is there. The flake RATE is unmeasurable on this hardware; I removed the mechanism.
    await waitInPage(page, '!!(window.getTrainingRangeState && window.getTrainingRangeState() && window.getTrainingRangeState().player)', { timeoutMs: TIER2_READY_MS, label: 'training range player entity exists' });
  } catch (e) {
    return {
      ok: false,
      errorCount: 1,
      errors: [{ type: 'timeout', message: 'Training range did not activate for hero: ' + heroId }]
    };
  }

  // Verify player entity exists
  var hasPlayer = await page.evaluate(function() {
    var st = window.getTrainingRangeState && window.getTrainingRangeState();
    return !!(st && st.player);
  });
  if (!hasPlayer) {
    return {
      ok: false,
      errorCount: 1,
      errors: [{ type: 'missing-player', message: 'No player entity in training range for hero: ' + heroId }]
    };
  }

  // Simulate fire: set fireDown = true, wait, release
  await page.evaluate(function() {
    var inp = window.getInputState && window.getInputState();
    // Directly manipulate INPUT_STATE if exposed, or use the internal ref
    if (typeof INPUT_STATE !== 'undefined') {
      INPUT_STATE.fireDown = true;
    }
  });
  await delay(150);
  await page.evaluate(function() {
    if (typeof INPUT_STATE !== 'undefined') {
      INPUT_STATE.fireDown = false;
    }
  });

  // Simulate each ability key
  var abilityKeys = HERO_NET_ABILITY_KEYS;
  for (var k = 0; k < abilityKeys.length; k++) {
    await page.evaluate(function(key) {
      if (typeof INPUT_STATE !== 'undefined') {
        INPUT_STATE[key] = true;
      }
    }, abilityKeys[k]);
    await delay(150);
    await page.evaluate(function(key) {
      if (typeof INPUT_STATE !== 'undefined') {
        INPUT_STATE[key] = false;
      }
    }, abilityKeys[k]);
  }

  // Wait for deferred errors
  await delay(300);

  // Stop training range
  await page.evaluate(function() {
    if (window.stopTrainingRangeInternal) window.stopTrainingRangeInternal(false);
  });
  await delay(300);

  var newErrors = collectedErrors.slice(beforeCount);
  return {
    ok: newErrors.length === 0,
    errorCount: newErrors.length,
    errors: newErrors
  };
}

// ── Section D4: Exit Cleanup Test ──

async function testExitCleanup(page, heroId) {
  // Get baseline scene children count (after all modes are stopped)
  var baseline = await page.evaluate(function() {
    return typeof scene !== 'undefined' && scene ? scene.children.length : -1;
  });

  // Start training, fire + activate abilities
  await page.evaluate(function(hId) {
    window.startTrainingRange({ _heroId: hId });
  }, heroId);

  try {
    // req-4 flake fix (worker-2's root cause): the OLD wait polled the PROXY `trainingRangeActive`,
    // which flips true a frame BEFORE the player entity exists — then the next line read st.player
    // and got null on a busy box. Poll the REAL post-condition (the player itself), so the wait
    // cannot resolve early. Load-immune by construction: a slow box polls more, never resolves before
    // the player is there. The flake RATE is unmeasurable on this hardware; I removed the mechanism.
    await waitInPage(page, '!!(window.getTrainingRangeState && window.getTrainingRangeState() && window.getTrainingRangeState().player)', { timeoutMs: TIER2_READY_MS, label: 'training range player entity exists' });
  } catch (e) {
    return { leakedObjects: -1, leakedOverlays: [] };
  }

  // Fire and activate
  await page.evaluate(function() {
    if (typeof INPUT_STATE !== 'undefined') INPUT_STATE.fireDown = true;
  });
  await delay(100);
  await page.evaluate(function() {
    if (typeof INPUT_STATE !== 'undefined') {
      INPUT_STATE.fireDown = false;
      INPUT_STATE.ability1 = true;
    }
  });
  await delay(100);
  await page.evaluate(function() {
    if (typeof INPUT_STATE !== 'undefined') INPUT_STATE.ability1 = false;
  });

  // Stop and wait for cleanup
  await page.evaluate(function() {
    if (window.stopTrainingRangeInternal) window.stopTrainingRangeInternal(false);
  });
  await delay(500);

  // Check scene children
  var afterCount = await page.evaluate(function() {
    return typeof scene !== 'undefined' && scene ? scene.children.length : -1;
  });

  var leaked = (baseline >= 0 && afterCount >= 0) ? afterCount - baseline : 0;

  // Check for visible overlay elements
  var leakedOverlays = await page.evaluate(function(overlayIds) {
    var found = [];
    for (var i = 0; i < overlayIds.length; i++) {
      var el = document.getElementById(overlayIds[i]);
      if (el && !el.classList.contains('hidden') && el.style.display !== 'none') {
        found.push(overlayIds[i]);
      }
    }
    return found;
  }, OVERLAY_IDS);

  return { leakedObjects: leaked, leakedOverlays: leakedOverlays };
}

// ── Section D5: FFA Boot Smoke Test ──
//
// Tier 2 only ever booted the Training Range, so modeFFA.js (the primary mode) and the
// entire Socket.IO layer were executed by NO test. This boots a solo FFA host with one AI
// bot and asserts the game loop survives N frames without throwing — which is exactly the
// path that crashed on frame one when update3DHealthBar() was called but never defined
// (simulateHostTick -> entry.entity.update3DHealthBar() for every alive bot).
//
// Runs on its OWN fresh page: booting FFA on the page already used by the per-hero training
// tests intermittently stalled the socket handshake (accumulated WebGL/GC state), whereas a
// pristine page connects and activates in ~50ms deterministically.
async function testFFABoot(browser, port) {
  var setup = await setupPage(browser, port);
  var page = setup.page;
  var collectedErrors = setup.collectedErrors;
  try {
    return await runFFABoot(page, collectedErrors);
  } finally {
    try { await page.close(); } catch (e) {}
  }
}

// THE single source of what the FFA net drives. The boot call, the coverage line, and any prose
// about this net all read from THIS object — none of them may restate it.
//
// Task 084: the coverage line used to be hand-typed as 'boot + 60 frames with 1 bot' and the comment
// below it said "a single AI bot", while the code booted THREE on the real Arena map and armed a live
// round (077 changed the config and neither sentence followed). The typed claim was printed directly
// ABOVE the console line that emits the DERIVED truth (lastTs, bodies moved) — two lines apart,
// disagreeing, every run, and no one saw it, because a typed claim reads exactly like a derived one.
var FFA_NET_CONFIG = {
  mapName: 'Arena',   // the REAL arena (8 spawns) — not the degenerate 2-spawn '__default__' fallback
  aiConfigs: [
    { hero: 'marksman', difficulty: 'Easy', team: 0 },
    { hero: 'brawler',  difficulty: 'Easy', team: 0 },
    { hero: 'slicer',   difficulty: 'Easy', team: 0 }
  ]
};

async function runFFABoot(page, collectedErrors) {
  var beforeCount = collectedErrors.length;

  // A synthetic click. It does NOT satisfy Pointer Lock — headless Chrome refuses the request even
  // with a trusted mouse event — and it keeps an honest comment rather than a claim it doesn't earn.
  //
  // WHAT THIS NET OBSERVES, and nothing more: once the round goes live and input is enabled, an
  // unhandled `NotAllowedError` from a Pointer Lock request escapes as an UNCAUGHT PAGE ERROR. That
  // is a real unhandled rejection and the net stays RED on it — never filtered; an "expected failures"
  // list is where the next update3DHealthBar goes to hide.
  //
  // WHAT THIS NET DOES **NOT** KNOW: which call site threw, or whether it can eject a real player.
  // My first comment here blamed input.js — and input.js:219-222 handles BOTH failure modes correctly
  // (try/catch AND a promise .catch). I asserted a mechanism I had not traced. worker-5 then showed
  // the menuNavigation sites are event-context, so they cannot reach the tick's error boundary either.
  // The observation is solid; every causal story told about it so far has been wrong. Owned by 081.
  // DO NOT print a cause here. Report what happened and let the person with the debugger find why.
  await page.mouse.click(10, 10);

  // Boot an FFA host with FFA_NET_CONFIG's bots. No existingSocket -> startFFAHost opens its own
  // socket to the running server and createRoom's the room, then startFFASession spawns the bots
  // (alive: true) and starts the requestAnimationFrame tick loop. Bot count and map: read the object.
  var booted = await page.evaluate(function (cfg) {
    try {
      if (typeof window.startFFAHost !== 'function') return { ok: false, reason: 'startFFAHost not exposed' };
      window.startFFAHost('VALIDATE_FFA', cfg);
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e && e.message ? e.message : String(e) };
    }
  }, FFA_NET_CONFIG);
  if (!booted.ok) {
    return { ok: false, errorCount: 1, errors: [{ type: 'ffa-boot', message: 'FFA host failed to start: ' + booted.reason }] };
  }

  // Wait for the match to go live (socket createRoom ack -> startFFASession -> ffaActive).
  try {
    await waitInPage(page, 'window.ffaActive === true', { timeoutMs: TIER2_READY_MS, label: 'FFA match went live (createRoom ack -> startFFASession)' });
  } catch (e) {
    return { ok: false, errorCount: 1, errors: [{ type: 'ffa-boot', message: 'FFA never became active (ffaActive stayed false) — createRoom ack likely never fired' }] };
  }

  // Assert an AI bot is actually alive — otherwise the crashing code path is never entered
  // and a green result would be meaningless.
  var botAlive = await page.evaluate(function () {
    var st = window.getFFAState && window.getFFAState();
    if (!st || !st.players) return false;
    var ids = Object.keys(st.players);
    for (var i = 0; i < ids.length; i++) {
      if (st.players[ids[i]] && st.players[ids[i]].isAI && st.players[ids[i]].alive) return true;
    }
    return false;
  });
  if (!botAlive) {
    return { ok: false, errorCount: 1, errors: [{ type: 'ffa-boot', message: 'FFA booted but no alive AI bot in state.players — the host-tick health-bar path would not be exercised' }] };
  }

  // ARM THE ROUND BY THE PLAYER'S OWN ROUTE — click a hero card in the hero-select overlay.
  // NOT window.startFFARound(): that export is DEAD (one occurrence in the whole tree, its own
  // definition). Arming the round through it would exercise a door no player has, and every net that
  // copied us would inherit the cheat. Caught by worker-2 + worker-6 before it set.
  await harnessServer.armFFARound(page);

  // Let the tick loop run so simulateHostTick iterates the alive bot every frame. Any throw
  // surfaces as a pageerror captured in collectedErrors.
  var tsBefore = await page.evaluate(function () {
    var st = window.getFFAState && window.getFFAState();
    return st ? (st.lastTs || 0) : 0;
  });
  var posBefore = await page.evaluate(function () {
    var st = window.getFFAState && window.getFFAState();
    var ids = Object.keys((st && st.players) || {});
    return ids.map(function (id) {
      var e = st.players[id].entity || st.players[id];
      return e && e.position ? [e.position.x, e.position.y, e.position.z].join(',') : null;
    });
  });
  await delay(2000);
  var tsAfter = await page.evaluate(function () {
    var st = window.getFFAState && window.getFFAState();
    return st ? (st.lastTs || 0) : 0;
  });
  var posAfter = await page.evaluate(function () {
    var st = window.getFFAState && window.getFFAState();
    var ids = Object.keys((st && st.players) || {});
    return ids.map(function (id) {
      var e = st.players[id].entity || st.players[id];
      return e && e.position ? [e.position.x, e.position.y, e.position.z].join(',') : null;
    });
  });
  var movedCount = posBefore.filter(function (p, i) { return p && posAfter[i] && p !== posAfter[i]; }).length;

  // THE POSITIVE CONTROL, and it is the whole point of this check.
  //
  // The assertion below is a NEGATIVE one — "no error was thrown". A negative assertion is SATISFIED
  // BY A DEAD MACHINE (worker-4): on a frozen page the host tick never runs, the health-bar path is
  // never entered, nothing can throw, and this check reports a confident GREEN having exercised
  // NOTHING. That is precisely how `npm test` stayed green while FFA threw on frame one.
  //
  // So: prove the loop actually RAN before believing its silence. state.lastTs is stamped by
  // simulateHostTick itself — it is the MECHANISM, not a consequence of it. If it did not advance,
  // this is a BLOCKED result (we learned nothing), never a pass.
  if (!(tsAfter > tsBefore)) {
    return {
      ok: false,
      errorCount: 1,
      errors: [{
        type: 'ffa-boot',
        message: 'FFA host tick NEVER RAN (state.lastTs did not advance over ~1s: ' + tsBefore + ' -> ' + tsAfter +
                 '). The "no errors" result below would be vacuous — a frozen game cannot throw. ' +
                 'Most likely the rAF tick shim did not land (requestAnimationFrame does not fire in headless Chrome).'
      }]
    };
  }

  // Stop the FFA session and let cleanup settle.
  await page.evaluate(function () {
    if (window.stopFFAInternal) window.stopFFAInternal();
  });
  await delay(300);

  var newErrors = collectedErrors.slice(beforeCount);
  return {
    ok: newErrors.length === 0,
    errorCount: newErrors.length,
    errors: newErrors,
    ticked: Math.round(tsAfter - tsBefore),
    moved: movedCount,
    bodies: posBefore.length,
    map: FFA_NET_CONFIG.mapName,              // derived, so the coverage line cannot drift from the run
    bots: FFA_NET_CONFIG.aiConfigs.length
  };
}

// ── Section E: Stack Trace Helpers ──

function extractFileFromStack(stack) {
  if (!stack) return null;
  // Match (file.js:123:45) or at http://localhost:PORT/file.js:123
  var m = stack.match(/(?:at\s+.*?\(|at\s+)(?:https?:\/\/[^/]+\/)?([^\s:)]+\.js):(\d+)/);
  if (m) return path.join(ROOT, m[1]);
  return null;
}

function extractLineFromStack(stack) {
  if (!stack) return null;
  var m = stack.match(/(?:at\s+.*?\(|at\s+)(?:https?:\/\/[^/]+\/)?[^\s:)]+\.js:(\d+)/);
  if (m) return parseInt(m[1], 10);
  return null;
}

function extractCodeSnippet(filePath, lineNum) {
  if (!filePath || !lineNum) return null;
  try {
    var localFile = filePath;
    if (!fs.existsSync(localFile)) return null;
    var lines = fs.readFileSync(localFile, 'utf8').split('\n');
    if (lineNum > 0 && lineNum <= lines.length) {
      return lines[lineNum - 1].trim();
    }
  } catch (e) {}
  return null;
}

// ── Section E2: committed external test suites (the nets the crew built) ──
// Every worker committed a must-fail-first harness; until now none were run by `npm test` — they
// were dead files on disk (task 070). We run them by EXPLICIT PATH (never a glob — a glob quietly
// matches less when a file moves, which is exactly how they got orphaned) and TRUST THE EXIT CODE
// ONLY: 0 = pass, non-zero = fail. We do NOT parse their stdout for pass/fail (a human summary line
// is echoed for the reader but is never the contract; parsing it would be a proxy-for-the-truth).
// A missing/unrunnable suite is a HARD FAILURE, never a silent skip — the same MODULE_NOT_FOUND rule
// turned on the runner itself. Suites are spawned as CHILD PROCESSES, never require()d: they call
// process.exit() on failure, which under require() would kill validate.js and read as the validator
// crashing rather than a test failing.
const NODE_BIN = process.execPath;

// ── THE NET REGISTRY (task 078) ──────────────────────────────────────────────────────────────────
//
// EVERY net file on disk appears here, exactly once, as either WIRED (tier 1 or 2) or EXEMPT (with a
// reason a human can read). A file in neither is a HARD FAILURE — see checkNetRegistryComplete().
//
// This is the structural cure for the bug this whole batch is about: `npm test` ran 4 of 18 committed
// nets, and the other 14 were dead files on disk that nobody was ever told about. A test nobody runs
// is not a test — and the reason nobody noticed is that NOTHING ANYWHERE COMPARED THE SET OF NETS ON
// DISK TO THE SET OF NETS THE RUNNER EXECUTES. So: you can no longer add a net that silently runs
// nowhere. Drop a file in tests/ or tools/verify-*, and the suite REFUSES TO PASS until it is
// registered — as a net, or as an exemption you had to justify. A rule nobody CAN violate beats a
// rule everybody must remember (Standard 61).
//
// TIER 1 — pure Node (fs/path/vm), no server/port/browser, deterministic exit code. LOAD-IMMUNE by
//   construction: there is no race for a busy machine to win, so a tier-1 red/green is meaningful even
//   on today's oversubscribed box.
// TIER 2 — drives a real browser against a real server. The RUNNER hands each one a server IT owns
//   (TEST_URL + PORT in the child env); a tier-2 net must never reach for a well-known port.
//
// needsGameLoop is DECLARED BY THE NET AT RUNTIME (`NEEDS_GAME_LOOP=<bool>` on stdout), never typed
// here — a typed copy is a fact maintained by diligence and it rots (Standard 51). The field below is
// only the tier; the loop-dependency comes from the run. See the BLOCKED triage in runCommittedSuite.
const NET_REGISTRY = {
  // ── tier 1: pure Node, load-immune ──
  'tests/physics-collision.test.js':  { tier: 1 },   // worker-3/066
  'tests/physics-invariants.test.js': { tier: 1 },   // worker-3/053
  'tests/physics-pointclear.test.js': { tier: 1 },   // worker-3/066
  'tests/physics-walking.test.js':    { tier: 1 },   // worker-3/072 — the ramp/wall-clip discriminator
  'test-input.js':                    { tier: 1 },   // worker-4/058

  // ── tier 2: real browser, real server (the runner supplies the port) ──
  'test-ffa-lifecycle.js':               { tier: 2 },   // worker-1/049 — haunted rematch + game-loop death
  'test-ffa-spawns.js':                  { tier: 2 },   // worker-1/059 — spawn allocation, 8 players
  'test-modes.js':                       { tier: 2 },   // FFA boot / bots / tick / shoot
  'test-ai-bots.js':                     { tier: 2 },   // worker-6/061 — bot contract
  'test-ai-nav.js':                      { tier: 2 },   // worker-6/061 — nav/pathing
  'tools/verify-ability-lifecycle.js':   { tier: 2 },   // worker-2/051 — effect teardown
  'tools/verify-collision-callsites.js': { tier: 2 },   // worker-2/067 — dash/grapple use the safe mover
  'tools/verify-dronepilot-cc.js':       { tier: 2 },   // worker-2/050 — Command Center is killable
  // worker-1/086. My first draft EXEMPTED this, citing Standard 79 — "it cannot tell 'I found nothing to
  // measure' from 'the player can see nothing', and a false-red generator in the runner is a liar." THAT
  // REASON WAS STALE THE DAY I WROTE IT: worker-1 had already fixed it (c27eee7, an ancestor of this
  // base), and it now prints NOT ASKED instead of PASS when a check would be vacuous. Verified by RUNNING
  // it, not by re-reading my own note: exit 0, 5 checks, derived COVERAGE, and a negative control that
  // goes RED on the bug it exists to catch. An exemption is a claim, and it rots exactly like any other.
  'tools/verify-training-range-seen.js': { tier: 2 },   // worker-1/086 — the range opens with targets IN VIEW

  // ── EXEMPT: not nets. Every entry states WHY, because the next person will want to know. ──
  'validate.js': {
    exempt: 'the runner itself — it is what executes everything above'
  },
  'tests/harness-server.js': {
    exempt: 'a LIBRARY (ephemeral boot + waitFor + page helpers), not a net. It is USED BY nets, and ' +
            'it owns the one legitimate timer in the repo. Its own self-test is tools/verify-harness-server.js.'
  },
  // (tools/require-puppeteer.js needs no entry: collectNetFiles() only counts tools/verify-*.js as
  // nets, so the resolver shim is outside the universe this registry governs. It was listed here in
  // the first draft and THE ORPHAN GATE IMMEDIATELY CAUGHT IT as "registered but not on disk" — the
  // gate's author being the first person it failed. That is the check working, and it is why the
  // dangling-entry arm exists at all.)
  'tools/verify-harness-server.js': {
    exempt: 'a META-verifier: it tests the harness LIBRARY, not the game. Wiring it would gate the game ' +
            'on the test rig. Run it by hand when you change tests/harness-server.js. (078 did.)'
  },
  'tools/verify-tier2-controls.js': {
    exempt: 'a META-verifier: it checks that the tier-2 nets\' own controls can fail. Same reason as above.'
  },
  'tools/verify-spawn-facing.js': {
    exempt: 'LEADER RULING (078): stays unwired until 087 lands the spawn->yaw rail and re-aims the 33 ' +
            'wall-facing spawns. Its red is CORRECT and has NO REMEDY today — and a gate whose red cannot ' +
            'be fixed gets suppressed, taking the real signal out with it when it goes (Standard 79).'
  }
};

function netsWithTier(t) {
  return Object.keys(NET_REGISTRY).filter(function (p) { return NET_REGISTRY[p].tier === t; });
}
const TIER1_NET_SUITES = netsWithTier(1);
const TIER2_NET_SUITES = netsWithTier(2);
const WIRED_NET_SUITES = TIER1_NET_SUITES.concat(TIER2_NET_SUITES);

// THE ORPHAN GATE. Compare the nets ON DISK against the nets the runner KNOWS ABOUT. A file in
// neither column is the ninth layer of this batch's one bug — something built, that nothing calls —
// and it is the single check that would have caught the founding state of this task (14 committed
// nets, executed by nobody, for weeks, while the suite printed green).
//
// It fails in BOTH directions on purpose:
//   * on disk, unregistered  -> a net nothing runs. HARD FAIL. Register it, or exempt it with a reason.
//   * registered, not on disk -> a wiring that points at nothing. HARD FAIL (runCommittedSuite reds it
//                                as MISSING; an exempt entry for a deleted file is caught here).
function checkNetRegistryComplete() {
  var onDisk = collectNetFiles();
  var registered = Object.keys(NET_REGISTRY);

  onDisk.forEach(function (rel) {
    if (registered.indexOf(rel) !== -1) return;
    addError({
      category: 'net-registry',
      message: rel + ' is a committed net file that NOTHING RUNS — it is in no tier and has no exemption',
      expected: 'every net file is registered in NET_REGISTRY: { tier: 1|2 } to run it, or { exempt: "<why>" }',
      found: 'on disk, unregistered — executed by nobody',
      context: 'net registry — the orphan gate',
      hint: 'A test nobody runs is not a test. This is the exact state task 078 exists to end: 14 committed ' +
            'nets sat on disk for weeks, run by nothing, while npm test printed green. Add it to NET_REGISTRY ' +
            'with a tier, or exempt it and say WHY in one sentence the next person can act on.'
    });
  });

  registered.forEach(function (rel) {
    if (onDisk.indexOf(rel) !== -1) return;
    addError({
      category: 'net-registry',
      message: rel + ' is registered in NET_REGISTRY but does not exist on disk',
      expected: 'every registered path resolves to a real file',
      found: 'registered, file not found',
      context: 'net registry — dangling entry',
      hint: 'The file was moved or deleted and the registry was not updated. A registry that points at ' +
            'nothing is a remembered fact, and it will quietly stop protecting the thing it names.'
    });
  });
}

// A tier-1 net that grows a wall-clock API has silently changed class into tier-2's
// contaminated-by-load epistemics and must be REJECTED (worker-4's rule). A rule nobody can violate
// beats a rule everybody must remember — same shape as the :3000 ban. Cheap to enforce: grep the
// tier-1 net files for clock APIs and fail.
var CLOCK_API_RE = /\b(setTimeout|setInterval|Date\.now|performance\.now|process\.hrtime|new Promise|async\s|await\s)/;

function tailLines(s, n) {
  return String(s == null ? '' : s).replace(/\s+$/, '').split('\n').slice(-n).join('\n');
}
// A red net's most important line is the one that says WHAT failed — and it is almost never in the
// last 14. tailLines() on a net that reds early prints its closing PASS lines and "1 CHECK(S)
// FAILED", so the reader of `npm test` sees a failure with no stated reason and has to re-run the
// net by hand to find out. Show the FAIL lines themselves, plus their indented continuations (a
// finding worth naming is worth several lines). Fall back to the tail only if nothing matched —
// an excerpt that silently shows nothing would be worse than the tail it replaced.
function failureExcerpt(s, n) {
  var lines = String(s == null ? '' : s).replace(/\s+$/, '').split('\n');
  var out = [];
  for (var i = 0; i < lines.length && out.length < n; i++) {
    if (!/FAIL/.test(lines[i])) continue;
    out.push(lines[i]);
    for (var j = i + 1; j < lines.length && out.length < n; j++) {
      if (!/^\s+\S/.test(lines[j]) || /PASS|FAIL/.test(lines[j])) break;
      out.push(lines[j]);
      i = j;
    }
  }
  return out.length ? out.join('\n') : tailLines(s, n);
}
function lastNonEmptyLine(s) {
  var lines = String(s == null ? '' : s).replace(/\s+$/, '').split('\n');
  for (var i = lines.length - 1; i >= 0; i--) { if (lines[i].trim()) return lines[i].trim(); }
  return '';
}

// A net DECLARES whether its verdict depends on the browser's game loop: `NEEDS_GAME_LOOP=false` on
// stdout. It is EMITTED BY THE RUN, never typed into the registry (Standard 51: a typed copy is a fact
// maintained by diligence, and it survives the change that makes it false).
//
// This has a REAL consumer — the BLOCKED triage below — and that is the whole reason it exists. A
// declaration nothing reads is decoration, which is the ninth layer of the very bug this task is about.
//
// Why it matters (Standard 60): worker-2's three verify-* nets drive `am.update(dt)` BY HAND. They went
// GREEN 18/18, 3/3, 4/4 on a browser whose rAF was STONE DEAD — they are the only nets in this repo
// PROVEN to return a true verdict on a corpse. A naive "is the loop alive?" precondition would exit-2
// all three and silence the only instruments still working. The question is never "is the loop alive?"
// It is "does THIS net NEED the loop?"
function parseNeedsGameLoop(stdout) {
  var lines = String(stdout == null ? '' : stdout).split('\n');
  for (var i = lines.length - 1; i >= 0; i--) {
    var m = /^\s*NEEDS_GAME_LOOP\s*=\s*(true|false)\s*$/.exec(lines[i]);
    if (m) return m[1] === 'true';
  }
  return null;                        // NO declaration — distinct from a declared `false`.
}

function runCommittedSuite(relPath, category, context, extraEnv) {
  var abs = path.join(ROOT, relPath);
  if (!fs.existsSync(abs)) {
    addError({
      category: category,
      message: 'Committed test suite missing: ' + relPath,
      expected: relPath + ' present and runnable from the repo root',
      found: 'file not found',
      context: context,
      hint: 'Wired by explicit path — a missing file means the contract it guards is unchecked. Restore the file or remove the wiring; never let it silently skip.'
    });
    return { ok: false, summary: 'MISSING', coverage: null, needsLoop: null, ran: false };
  }
  var childEnv = Object.assign({}, process.env, extraEnv || {});
  var res = spawnSync(NODE_BIN, [abs], { cwd: ROOT, encoding: 'utf8', timeout: 180000, env: childEnv });
  var out = (res.stdout || '') + (res.stderr || '');
  if (res.error) {
    addError({ category: category, message: relPath + ' could not be spawned: ' + res.error.message, context: context, code: tailLines(out, 10) });
    return { ok: false, summary: 'SPAWN ERROR', coverage: null, needsLoop: null, ran: false };
  }
  if (res.signal) {
    addError({ category: category, message: relPath + ' killed by signal ' + res.signal + ' (timeout or crash, not a clean exit)', context: context, code: tailLines(out, 12) });
    return { ok: false, summary: 'KILLED (' + res.signal + ')', coverage: parseCoverageDecl(res.stdout), needsLoop: parseNeedsGameLoop(res.stdout), ran: true };
  }
  if (res.status !== 0) {
    // Exit-code convention (worker-7): a net exits 2 for a deadline/precondition failure (it could
    // not even reach its assertions) and 1 for a REAL assertion red. Both FAIL npm test — never a
    // silent skip. But BLOCKED (exit 2) is the LOUDEST result here, not the quietest (leader's
    // ruling): the exit-2 lane is selectively attractive to the WORST bugs. A bug severe enough to
    // stop the game before any assertion — the frame-one `update3DHealthBar` crash that started this
    // batch is exactly this class — never reaches a red; it lands in BLOCKED, right next to "the box
    // was busy", and you CANNOT tell which from here. So BLOCKED reads as an emergency, not an
    // excuse: CANNOT SHIP, CANNOT SEE. The moment it softens into "known infra flake, ignore", every
    // catastrophic bug acquires a hiding place — so there is deliberately no such list, ever.
    var isBlocked = (res.status === 2);
    var needsLoop = parseNeedsGameLoop(res.stdout);

    // THE BLOCKED TRIAGE — this is what the NEEDS_GAME_LOOP declaration is FOR.
    //
    // A net that drives its own ticks (NEEDS_GAME_LOOP=false) CANNOT have been blocked by a dead rAF.
    // So its exit-2 is NOT "the browser was blind" and NOT "the box was slow" — its precondition really
    // did fail, and that is a much sharper signal than the generic BLOCKED hint. Without the
    // declaration the runner would offer the same shrug for both, and the shrug is what a severe bug
    // hides behind (Standard 29: the poll precondition must be satisfiable by the BROKEN code, or a real
    // bug launders itself into "infrastructure").
    var loopHint = '';
    if (needsLoop === false) {
      loopHint = ' ⚠ THIS NET DECLARES NEEDS_GAME_LOOP=false — it drives its own ticks, so a dead game ' +
                 'loop CANNOT explain this BLOCKED. Do not write this off as a blind browser or a busy box: ' +
                 'its precondition genuinely failed. Read the failure message.';
    } else if (needsLoop === true) {
      loopHint = ' This net declares NEEDS_GAME_LOOP=true. A dead rAF looks exactly like this — but so does ' +
                 'a bug that stops the game booting, and you CANNOT tell them apart from here. Ask Standard 29\'s ' +
                 'question: could the bug under test itself have caused this timeout?';
    }

    addError({
      category: isBlocked ? 'BLOCKED-cannot-verify' : category,
      message: relPath + (isBlocked
        ? ' — 🛑 BLOCKED (exit 2): the harness COULD NOT VERIFY. This FAILS the run.'
        : ' FAILED (exit ' + res.status + ')'),
      context: context,
      // BLOCKED: the infra error is the LAST thing printed. RED: the reason is a FAIL line, which
      // is usually nowhere near the end.
      code: isBlocked ? tailLines(out, 14) : failureExcerpt(out, 24),
      hint: isBlocked
        ? 'CANNOT SHIP, CANNOT SEE. exit 2 = the net never reached its assertions (a deadline, or a broken precondition). That is NOT "the box choked, ignore it" — a bug that stops the game booting BLOCKS instead of REDs, so this may be the most severe class of bug we have, indistinguishable from load from here. Investigate every BLOCKED as if it were the frame-one crash. Never green, never a skip, never a "re-run later" list.' + loopHint
        : 'The net reported a real failure — its own output is above. Fix the engine it pins, not the test.'
    });
    return { ok: false, summary: isBlocked ? '🛑 BLOCKED (exit 2 — could not verify)' : 'exit ' + res.status, coverage: parseCoverageDecl(res.stdout), needsLoop: needsLoop, ran: true };
  }
  return { ok: true, summary: lastNonEmptyLine(res.stdout), coverage: parseCoverageDecl(res.stdout), needsLoop: parseNeedsGameLoop(res.stdout), ran: true };
}

// A wired net MUST declare NEEDS_GAME_LOOP. Same rule, and the same reason, as the COVERAGE line: a net
// that declares nothing is indistinguishable from a net that does not exist, and the runner cannot tell
// "this verdict survives a dead browser" from "nobody ever said". Silence is not a default — it is a hole.
function checkNeedsGameLoopDeclarations() {
  netDeclarations.forEach(function (d) {
    if (!d.ran) return;
    // TIER-2 ONLY, and the reason is structural rather than lenient: a tier-1 net is pure Node and
    // checkTier1NetClockPurity() already REFUSES it any timer, promise or async keyword — so it cannot
    // drive a browser at all, and NEEDS_GAME_LOOP=false is guaranteed by the tier, not asserted by the
    // author. Demanding a declaration of a fact the gate above already enforces is ceremony, not
    // evidence. The question only becomes real where a net touches a browser.
    if (TIER2_NET_SUITES.indexOf(d.path) === -1) return;
    if (d.needsLoop !== null && d.needsLoop !== undefined) return;
    addError({
      category: 'net-loop-declaration-missing',
      message: d.path + ' ran but emitted NO NEEDS_GAME_LOOP line — nobody knows if its verdict survives a dead browser',
      expected: "the net prints exactly one line: NEEDS_GAME_LOOP=true  (it needs the game's rAF loop)  or  NEEDS_GAME_LOOP=false  (it drives its own ticks)",
      found: 'no NEEDS_GAME_LOOP line in the net\'s stdout',
      context: 'net loop-dependency declaration',
      hint: 'This is what tells the BLOCKED triage whether a dead rAF could possibly explain an exit 2. Without ' +
            'it, a net that drives its own ticks gets the same "maybe the box was slow" shrug as one that does ' +
            'not — and that shrug is where a severe bug hides. Emit it from the run, never type it in the runner.'
    });
  });
}

// Enforce the tier-1/tier-2 class boundary mechanically: reject a tier-1 net that carries a
// wall-clock API (it is no longer load-immune and its red/green would be contaminated by the box).
function checkTier1NetClockPurity() {
  for (var i = 0; i < TIER1_NET_SUITES.length; i++) {
    var rel = TIER1_NET_SUITES[i];
    var abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;   // missing-file is the runner's job to red; not this check's.
    var src = fs.readFileSync(abs, 'utf8');
    var m = src.match(CLOCK_API_RE);
    if (m) {
      addError({
        category: 'tier1-clock-purity',
        message: rel + ' is a tier-1 net but uses a wall-clock API (' + m[1].trim() + ')',
        expected: 'tier-1 nets are pure Node with no clock APIs — deterministic and load-immune',
        found: 'contains ' + m[1].trim(),
        hint: 'A tier-1 net that grows a timer has changed class into tier-2 (contaminated by machine load). Move it to the tier-2 array or remove the timing dependency.'
      });
    }
  }
}

// ── THE FIXED-SLEEP GATE (task 078) ──────────────────────────────────────────────────────────────
//
// "A sleep is a bet you do not know you are placing. Winning it looks exactly like correctness."
// (Standard 80 — the most-published rule in this repo, violated by four of the people who published
// it.) A fixed sleep is a proxy for readiness that is not even CORRELATED with readiness, only with
// the wall clock: on a loaded box it false-reds, on a fast one it passes while measuring nothing.
//
// ⚠️ THIS GATE BANS A PROPERTY, NOT A KEYWORD — and that distinction is the whole design.
//
// Task 078 as written said: ban any literal-ms setTimeout in a wired net. Implemented literally, that
// REDS COMPLIANT CODE:
//     setTimeout(() => { if (!settled) rej(new Error('server start timeout')); }, 8000)
// ...is a DEADLINE — test-ai-bots and test-ai-nav both carry one — and Standard 28 explicitly permits
// it ("LEGITIMATE: a clock as a DEADLINE; FORBIDDEN: a clock that any ASSERTION depends on"). A gate
// that punishes the files that did the right thing gets disabled, not obeyed (worker-2, on my own
// earlier line-grep gate — I am not making that mistake twice). So:
//
//     BANNED    await sleep(500) / await delay(500) / await new Promise(r => setTimeout(r, 500))
//               ^ the clock RESOLVES and the code proceeds AS IF READY. This is the disease.
//     ALLOWED   setTimeout(() => reject(...), 8000)
//               ^ the clock REJECTS. That is a backstop, and its expiry is a failure, not a green.
//
// The cure is `waitFor(predicate)` / `waitInPage(page, pred)` from tests/harness-server.js: ask the
// question you MEAN ("has the host started?"), never "have 2500ms elapsed?". A polled post-condition
// is LOAD-IMMUNE BY CONSTRUCTION — it does not need a quiet box to be correct, and this machine has
// never once been quiet.
//
// COMMENTS ARE STRIPPED FIRST. verify-collision-callsites.js and verify-dronepilot-cc.js each carry a
// TOMBSTONE comment quoting the `await sleep(600)` they deleted. A grep cannot tell live code from a
// comment ABOUT dead code, and it would convict the two most honest files in the repo — "the better
// the changelog, the guiltier the grep" (Standard 82).
var FIXED_DELAY_RE = /await\s+(?:sleep|delay|wait|pause)\s*\(\s*(\d+)\s*\)|await\s+new\s+Promise\s*\(\s*(?:\w+|\([^)]*\))\s*=>\s*setTimeout\s*\(\s*\w+\s*,\s*(\d+)\s*\)/g;

// ⚠️ AND THE FOURTH THING: NOT EVERY ELAPSED-TIME WAIT IS A BET. ONE OF THEM IS THE MEASUREMENT.
//
// `measurementWindow(700)` is deliberately NOT matched by the regex above, and that is a decision, not
// an oversight. test-ffa-lifecycle asks: "does the game loop SURVIVE a thrown frame?" The only way to
// answer it is to let wall-clock time pass and see whether `state.lastTs` tracked it. You cannot poll
// that question — and you MUST NOT, because of Standard 29:
//
//     THE BUG UNDER TEST *IS* A DEAD LOOP.
//     Poll for "the loop is alive" and a REAL dead loop times out -> exit 2 BLOCKED -> "the box was
//     slow" -> retried, shrugged at, and the founding bug of this entire batch walks free.
//
// A dead loop must land as RED. So the net measures a window and asserts on the result, and the clock
// legitimately reaches that verdict. It is load-immune anyway: `lastTs` is stamped from the wall clock
// every frame, so a live loop tracks the window at ANY framerate, and a dead one stops dead — a busy
// box cannot turn one into the other.
//
// The name is the point. `sleep(700)` is indistinguishable from a bet; `measurementWindow(700, why)`
// is a claim its author had to make out loud, and it is greppable. (Yes — renaming a bet to
// measurementWindow would dodge this gate. A gate makes the right thing easy and the wrong thing loud;
// it cannot stop someone determined to lie to it. This one is declared in the NOT COVERED section.)

// ⚠️ THE THIRD THING THIS GATE MUST NOT DO: CONVICT A POLL INTERVAL.
//
// My first draft red-flagged verify-ability-lifecycle.js:225 — which is the most CORRECT waiting code
// in the repo:
//     while (readRegistry().length === 0 && performance.now() < soundDeadline) {
//       await new Promise(r => setTimeout(r, 25));      <- THE POLL INTERVAL. Not a bet.
//     }
// That is a polled post-condition with a 60s backstop — precisely the cure this gate exists to enforce.
// A `sleep` inside a loop that TESTS THE REAL CONDITION is how polling is spelled in JavaScript; the
// delay is the interval BETWEEN questions, not a substitute FOR the question.
//
// The disease is an awaited delay in STRAIGHT-LINE code: sleep, then proceed AS IF READY, asking
// nothing. The structural difference is the enclosing loop — so that is what we detect, rather than
// the keyword. (Standard 87: an instrument that convicts the compliant case gets disabled, and then it
// catches nothing at all. My own gate found my own registry bug in the same run; it does not get to
// invent a defect in somebody else's correct file.)
// ⚠️ "INSIDE A LOOP" IS THE WRONG PROPERTY, AND MY FIRST DRAFT OF THIS FUNCTION USED IT.
//
// It exempted `test-ffa-lifecycle.js:71` and `:74` — two genuine readiness bets that happen to sit
// inside `for (let i = 0; i < 3; i++)`, the three-match REMATCH loop. A counted loop that merely
// CONTAINS a sleep is not a poll; it is the disease, iterated. The gate's own count fell 14 -> 11 and
// I only caught it because I printed the LINES instead of trusting the NUMBER (Standard 82: a count is
// a claim, the lines are the evidence).
//
// The property that actually separates them is whether the loop RE-ASKS THE QUESTION:
//
//   POLL     while (readRegistry().length === 0 && performance.now() < deadline)   <- CALLS something.
//            The condition re-evaluates the real post-condition every pass. The delay is the interval
//            BETWEEN questions. Load-immune: it returns as soon as the thing is true.
//
//   BET      for (let i = 0; i < 3; i++) { ...; await sleep(1200); }               <- a COUNTER.
//            The condition asks nothing about the world. The sleep IS the readiness claim.
//
// So: exempt only a loop whose CONDITION contains a call. A counter is not a question.
function isInsidePollLoop(src, idx) {
  var depth = 0;
  for (var i = idx; i >= 0; i--) {
    var c = src[i];
    if (c === '}') depth++;
    else if (c === '{') {
      if (depth === 0) {
        var head = src.slice(Math.max(0, i - 300), i);
        // `[^{}]*`, NOT `[\s\S]*`. A greedy capture reaches BACKWARDS PAST THE LOOP IT IS SUPPOSED TO
        // BE READING and borrows an earlier loop's condition: on test-ffa-lifecycle it latched onto a
        // `for (const ev of TRACKED) ... sock.listeners(ev)` from a helper 200 chars up, found a call
        // in THAT, and exempted the counted rematch loop. A loop condition cannot contain a brace, so
        // this anchors the match to the loop that actually opens this block.
        var m = /\b(while|for)\s*\(([^{}]*)\)\s*$/.exec(head);
        if (!m) return false;                       // not a loop body at all
        var cond = m[2];
        // A poll's condition INTERROGATES the world — it calls a function (readRegistry(), page.$eval(),
        // performance.now()). A counted loop's condition is arithmetic on a variable it owns.
        return /[A-Za-z_$][\w$.]*\s*\(/.test(cond);
      }
      depth--;
    }
  }
  return false;
}

function checkNoFixedSleepInWiredNets() {
  WIRED_NET_SUITES.forEach(function (rel) {
    var abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) return;                 // MISSING is runCommittedSuite's red, not this one's.
    var src = stripComments(fs.readFileSync(abs, 'utf8'));   // a tombstone quoting a dead sleep is not a sleep
    var m;
    FIXED_DELAY_RE.lastIndex = 0;
    while ((m = FIXED_DELAY_RE.exec(src)) !== null) {
      var ms = m[1] || m[2];
      var line = src.slice(0, m.index).split('\n').length;
      if (isInsidePollLoop(src, m.index)) continue;   // a poll interval, not a readiness bet — see above
      addError({
        category: 'net-fixed-sleep',
        message: rel + ':' + line + ' gates readiness on a FIXED SLEEP (' + ms + 'ms) — a bet on the machine',
        expected: 'poll the post-condition: waitFor(pred) / waitInPage(page, pred) from tests/harness-server.js',
        found: m[0].trim(),
        context: 'wired net — fixed-delay gate',
        hint: 'A sleep is a proxy for readiness CORRELATED ONLY WITH THE WALL CLOCK. On a loaded box it ' +
              'false-reds (and the crew learns to re-run until green, which is how a REAL red gets ignored); ' +
              'on a fast box it passes while measuring nothing. Ask the question you MEAN — "has the host ' +
              'started?" not "have ' + ms + 'ms elapsed?". A DEADLINE that REJECTS is fine and is not flagged ' +
              'here; only an awaited delay that lets the code proceed as if ready.'
      });
    }
  });
}

// ── THE WELL-KNOWN-PORT GATE (task 078) ──────────────────────────────────────────────────────────
//
// "Port 3000 is a SHARED, SINGLE resource across all 10 worktrees." If another agent's server holds
// it, your net silently talks to THEIR server — testing THEIR code, from THEIR worktree, and reporting
// the result as yours. This is not theoretical: the reviewer ran a verifier against a fix and got
// "7 CHECKS FAILED", re-ran it and got ALL PASS, same code, same command — a stray server from another
// worktree was serving the UNFIXED build, and it nearly failed a correct branch.
//
// The harness can serve you a GREEN from someone else's fixed tree, or a RED from someone else's broken
// one, and NOTHING IN THE OUTPUT TELLS YOU. So a wired net may not name a well-known port at all: the
// RUNNER owns the server and hands the child its address (TEST_URL + PORT in the env). A net run by
// hand self-boots an EPHEMERAL port via tests/harness-server.js.
var WELL_KNOWN_PORT_RE = /(?:localhost|127\.0\.0\.1):3000|\bPORT\s*(?:\|\||\?\?)\s*3000|\b3000\s*(?:\|\||\?\?)/g;

function checkNoWellKnownPortInWiredNets() {
  WIRED_NET_SUITES.forEach(function (rel) {
    var abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) return;
    var src = stripComments(fs.readFileSync(abs, 'utf8'));   // a comment SAYING ":3000" is documentation
    var m;
    WELL_KNOWN_PORT_RE.lastIndex = 0;
    while ((m = WELL_KNOWN_PORT_RE.exec(src)) !== null) {
      var line = src.slice(0, m.index).split('\n').length;
      addError({
        category: 'net-wellknown-port',
        message: rel + ':' + line + ' reaches for the SHARED port 3000 — it may be grading another agent\'s server',
        expected: 'take the server from the runner (process.env.TEST_URL / process.env.PORT), or self-boot an ' +
                  'EPHEMERAL port via findFreePort()+startServer() from tests/harness-server.js',
        found: m[0].trim(),
        context: 'wired net — shared-port gate',
        hint: 'Port 3000 is one resource shared by every worktree on this box. A net that defaults to it can ' +
              'silently test SOMEBODY ELSE\'S TREE and report the answer as yours — a green from their fixed ' +
              'build, or a red from their broken one, with nothing in the output to tell you which. Never ' +
              'default to a well-known port; be handed one, or bind an ephemeral one.'
      });
    }
  });
}

// Every file in this repo that drives a browser or asserts against the game — DERIVED FROM DISK,
// never a hand-typed list. A typed list is a remembered fact: the next net someone adds is silently
// exempt from every gate below, and the gate reports clean while the hole is wide open (Standard 17 —
// derive the check-set, don't enumerate it).
function collectNetFiles() {
  var out = [];
  var rootFiles = fs.readdirSync(ROOT).filter(function (f) {
    return /^test-.*\.js$/.test(f) || f === 'validate.js';
  });
  for (var i = 0; i < rootFiles.length; i++) out.push(rootFiles[i]);

  [['tests', /\.js$/], ['tools', /^verify-.*\.js$/]].forEach(function (pair) {
    var dir = path.join(ROOT, pair[0]);
    if (!fs.existsSync(dir)) return;
    fs.readdirSync(dir).filter(function (f) { return pair[1].test(f); })
      .forEach(function (f) { out.push(pair[0] + '/' + f); });
  });
  return out;
}

// ── The bare-waitForFunction gate ──
//
// page.waitForFunction() POLLS ON requestAnimationFrame BY DEFAULT, and rAF DOES NOT FIRE in our
// headless Chrome (0 callbacks in 2s, every configuration tried). A wait with no explicit `polling:`
// therefore NEVER EVALUATES ITS PREDICATE and times out at its deadline no matter what is true. It
// cannot pass. It is a false-RED generator — and under the exit-code contract it lands as BLOCKED
// ("the box choked"), which is exactly the laundry chute a real bug hides in.
//
// This is the same shape as the unspecified timeout (Standard 31): THE ABSENCE OF A SPECIFICATION IS
// ITSELF A SPECIFICATION, and it is one nobody reviewed. You cannot grep for a line that isn't there
// — so the gate greps for the CALL and demands the line be there.
//
// PAREN-SCAN, NOT LINE-GREP. A hardened call puts `polling:` on its own line, and a line-grep would
// RED exactly the files that did the right thing. A gate that punishes compliance gets disabled,
// not obeyed (worker-2, on my own earlier gate — I am not making that mistake twice).
function scanCallBlock(src, openParenIdx) {
  var depth = 0;
  for (var i = openParenIdx; i < src.length; i++) {
    var c = src[i];
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return src.slice(openParenIdx, i + 1);
    }
  }
  return src.slice(openParenIdx);   // unbalanced — hand back what we have; the check below still runs
}

// Blank out comments (preserving newlines, so reported line numbers stay true) — a gate that matches
// the WORD instead of the CALL reds the very prose that documents it. My first cut of this check
// flagged three of its own comments: a grep sees a word, not a meaning (Standard 45), and I wrote it
// INTO the instrument built to enforce that lesson. Left as a comment because it will be tempting to
// "simplify" this back into an indexOf.
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, function (m) { return m.replace(/[^\n]/g, ' '); })
    .replace(/\/\/[^\n]*/g, function (m) { return m.replace(/[^\n]/g, ' '); });
}

function checkNoBareWaitForFunction() {
  var files = collectNetFiles();
  var CALL_RE = /waitForFunction\s*\(/g;   // the CALL, not the word
  for (var i = 0; i < files.length; i++) {
    var rel = files[i];
    var abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    // NO FILE IS EXEMPT — not even this gate's own keystone.
    //
    // I originally skipped tests/harness-server.js here, reasoning it is "the one place allowed to
    // write the raw call." That exemption was UNNECESSARY — its single call already passes on its own
    // merits, because it specifies polling — and it was a BLIND SPOT: a bare wait added to the file
    // EVERY NET ROUTES THROUGH would have been the only one in the repo this gate could not see. An
    // exemption carved out for the keystone is precisely where the next silent false-red would live.
    // If waitInPage ever loses its polling, this gate reds. Verified by sabotage, not by argument.
    var src = stripComments(fs.readFileSync(abs, 'utf8'));
    var m;
    CALL_RE.lastIndex = 0;
    while ((m = CALL_RE.exec(src)) !== null) {
      var idx = m.index;
      var open = src.indexOf('(', idx);
      if (open === -1) break;
      var call = scanCallBlock(src, open);
      if (call.indexOf('polling') === -1) {
        var line = src.slice(0, idx).split('\n').length;
        addError({
          category: 'bare-wait-for-function',
          message: rel + ':' + line + ' calls waitForFunction with NO explicit polling:',
          file: abs,
          line: line,
          expected: "an explicit polling interval, e.g. { timeout: <backstop>, polling: 100 } — or route it through harness-server's waitInPage()",
          found: 'no polling: anywhere in the call — so it silently inherits polling:"raf"',
          hint: 'requestAnimationFrame NEVER FIRES in our headless Chrome (measured: 0 ticks in 2s). An rAF-polled wait NEVER EVALUATES ITS PREDICATE and times out even when the condition is TRUE — validate.js\'s FFA check "failed" for hours while the page reported ffaActive === true. Use waitInPage(page, predicate, { label }).'
        });
      }
      CALL_RE.lastIndex = open + call.length;
    }
  }
}

// Split a call's argument list on TOP-LEVEL commas only — commas inside nested (), [], {} or inside a
// string literal are part of an argument, not separators. `'a, b'` and `[1, 2]` are ONE argument each.
function splitTopLevelArgs(callWithParens) {
  var inner = callWithParens.replace(/^\(/, '').replace(/\)$/, '');
  var args = [], depth = 0, quote = null, cur = '';
  for (var i = 0; i < inner.length; i++) {
    var c = inner[i];
    if (quote) {
      cur += c;
      if (c === '\\') { if (i + 1 < inner.length) { cur += inner[++i]; } continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; cur += c; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    if (c === ',' && depth === 0) { args.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim() !== '') args.push(cur);
  return args.map(function (a) { return a.trim(); });
}

// TASK 084 — THE GATE. A recordCoverage() detail may NOT be a hand-typed string literal.
//
// The leader's ruling after thirty hours: "STOP WRITING RULES AND START WRITING GATES." A rule that
// says "don't type coverage claims" is a rule four of us would break by Tuesday — we broke the
// most-published standard in this repo four times in one night while quoting it at each other. So the
// slot is closed mechanically. The author cannot type a justification, because the suite will not run.
//
// SCOPE — the third argument only. The `system` name is a label (typed, fine) and `exercised` must be
// a boolean or an expression. The DETAIL is the slot where a human explains what the run did or why a
// gap is acceptable, and that is precisely the sentence that goes stale in the flattering direction
// and then defends the bug. Derive it from the run, or omit it (prints UNDECLARED).
//
// WHY A STATIC SCAN AND NOT A RUNTIME THROW: a throw only fires on a line that EXECUTES. Two of the
// three lies lived in the `--tier1` early-return, which a full run never reaches, and the third lived
// behind a browser boot. A gate you can dodge by not entering a branch is not a gate. This reads the
// SOURCE, so every call site is judged whether it runs today or not.
function checkNoTypedCoverageDetails() {
  var rel = 'validate.js';
  var abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return;
  var src = stripComments(fs.readFileSync(abs, 'utf8'));   // a comment quoting a lie is not a lie
  var CALL_RE = /recordCoverage\s*\(/g;                    // the CALL, not the word (Standard 45)
  var m;
  while ((m = CALL_RE.exec(src)) !== null) {
    var idx = m.index;
    var open = src.indexOf('(', idx);
    if (open === -1) break;
    var call = scanCallBlock(src, open);
    CALL_RE.lastIndex = open + call.length;

    // Skip the declaration itself: `function recordCoverage(system, exercised, detail)`.
    if (/function\s+$/.test(src.slice(Math.max(0, idx - 12), idx))) continue;

    var args = splitTopLevelArgs(call);
    if (args.length < 3) continue;              // no detail argument at all — this is the good shape
    var detail = args[2];

    // The test is CONSTANT-ness, not literal-SHAPE. A detail is legitimate iff it reads something the
    // run measured; it is a lie-in-waiting iff it is fixed at authoring time. Shape-matching a single
    // quoted string would have left two doors open, and I would rather close them now than discover
    // which one somebody walks through:
    //    `costs $5`            — a template literal with a bare $ and no interpolation: still constant
    //    'boot + ' + '60 bots' — two literals concatenated: still constant, and a one-character dodge
    // So: an interpolated template is derived; otherwise strip every string literal and see whether
    // anything that could READ the run survives. If only quotes, whitespace and '+' remain, nothing
    // in this expression can ever change, which is precisely the property that makes it go stale.
    if (detail.indexOf('${') !== -1) continue;                                    // interpolated -> derived
    var withoutStrings = detail.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, '');
    if (!/^[\s+]*$/.test(withoutStrings)) continue;                               // reads the run -> derived
    if (detail.replace(/['"`\s+]/g, '') === '') continue;                         // '' — the "say nothing" form

    var line = src.slice(0, idx).split('\n').length;
    addError({
      category: 'typed-coverage-detail',
      message: rel + ':' + line + ' passes a HAND-TYPED string as a recordCoverage() detail: ' + detail,
      file: abs,
      line: line,
      expected: 'a detail DERIVED from the run (built from values the run measured), or NO third argument at all — an omitted detail prints UNDECLARED',
      found: 'a string literal, which reads nothing from the run and so can never go out of date — it can only become wrong',
      hint: 'Three of these shipped, and all three were false in the flattering direction. "no net exercises it" sat on `pointer lock` while the FFA net tripped over that very bug on EVERY run, and called the crash that started this whole batch "benign". "boot + 60 frames with 1 bot" described a net that stopped existing at task 077 — it drives 3 bots on the real Arena and arms a live round — and it printed two lines above the console output that emits the derived truth. A typed claim reads exactly like a derived one, which is why nobody saw it. Standard 51: the run emits, the author does not type.'
    });
  }
}

// ── Section E3: coverage inventory (Standard 32) ──
// "A green with no inventory is a green you cannot audit." The exit-code scheme (RED / BLOCKED)
// speaks only about the checks that RAN. It is structurally silent about what was NEVER TESTED —
// and that silent NOT-COVERED lane is the category the founding bug lived in: `update3DHealthBar`
// threw on frame one and `npm test` was green, because "green" meant "the ~20% we exercise is fine"
// and nobody had counted the 20%. This isn't a coverage tool — no metric, no instrumentation — it's
// a printed LIST: what the runner exercised, and, as loudly, what it did NOT. A human reading
// "FFA: NOT exercised" next to a green suite catches the gap in one second.
var coverage = [];
// Task 084 — A COVERAGE DETAIL MAY NEVER BE A HAND-TYPED STRING. Enforced by
// checkNoTypedCoverageDetails(), a static scan of THIS FILE's own source (below).
//
// Three typed details shipped on the tip, and all three were false in the flattering direction:
//     recordCoverage('pointer lock', false, 'no net exercises it');
//     recordCoverage('pointer lock', false, 'no net exercises it (also the source of a benign
//                                            boot pageerror)');
//     recordCoverage('FFA multiplayer mode …', ffaResult.ok, 'boot + 60 frames with 1 bot');
//
// The FFA net exercised pointer lock on EVERY run — it is the only instrument that ever caught it —
// and that "benign" pageerror was the founding-class bug itself: nine raw requestPointerLock() calls,
// three in the primary game mode (task 081). So the file that decides what "green" means carried a
// hand-typed note telling the next reader that the bug it had just caught was fine. And the FFA line
// described a net that stopped existing at 077 (it drives THREE bots on the real Arena and arms a
// live round) — printed two lines above the console output that emits the derived truth.
//
// A typed coverage claim does not merely go STALE. It goes stale in the FLATTERING direction and then
// DEFENDS THE BUG, because "someone already looked at this and it's fine" is why it survived. This is
// Standard 51 (the run emits; the author never types) and Standard 63 (a comment is not a caller)
// meeting in the worst possible place.
//
// Correcting the three strings would only invite a fourth. So the SLOT is closed: a detail must be
// built from the run, or omitted — an omitted one prints UNDECLARED. Because no literal can survive
// the gate, EVERY detail that reaches the printer is derived by construction, which is what makes it
// safe to print at all.
function recordCoverage(system, exercised, detail) {
  coverage.push({ system: system, exercised: !!exercised, detail: detail || '' });
}
// Standard 39 (worker-7's technique, leader msg-0749): the coverage question is not "what did we
// test" but "what WORD appears in the product and in ZERO of our nets." A hardcoded universe misses
// exactly the vocabulary we don't know we have — that is how `elimination` (a shipped third game
// mode with its own checkEliminationWin) went unlisted in all eight human NOT-COVERED reports. So
// DERIVE the mode list from the product and diff it against the net files: the machine finds the
// blind spot no human report could contain, because no author knew to omit it.
function listNetFiles() {
  var files = [];
  function add(dir, re) {
    try { fs.readdirSync(dir).forEach(function (f) { if (re.test(f)) files.push(path.join(dir, f)); }); } catch (e) {}
  }
  add(path.join(ROOT, 'tests'), /\.js$/);
  add(ROOT, /^test-.*\.js$/);
  add(path.join(ROOT, 'tools'), /^verify-.*\.js$/);
  return files;
}
function productJsSrc() {
  return fs.readdirSync(ROOT)
    .filter(function (f) { return /\.js$/.test(f) && f !== 'validate.js'; })
    .map(function (f) { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (e) { return ''; } })
    .join('\n');
}
function deriveProductModes() {
  // Modes are ONLY the values `state.mode` actually takes — the namespace the game itself controls —
  // NOT arbitrary string literals and NOT check<X>Win. The v1 of this grep matched 'elimination' and
  // called it a mode; the reviewer proved 'elimination' is a KILL-SOUND name (playGameSound) and a
  // win-condition for a FLAG, never a value of state.mode. An over-sensitive oracle over a namespace
  // we don't own hands back a confident WRONG answer (Standard 18), and this one was about to send
  // someone authoring spawns.elimination that buildArenaFromMap never reads. 'ffa' is the baseline
  // default; every other real mode appears as an explicit `state.mode === '<x>'`.
  var src = productJsSrc();
  var modes = { ffa: true };
  var m, re = /state\.mode\s*===?\s*['"](\w+)['"]/g;
  while ((m = re.exec(src))) modes[m[1]] = true;
  return Object.keys(modes).sort();
}
function deriveMatchFlags() {
  // Match-setting flags initialised from the lobby settings (`<flag>: !!(settings...)`). A flag
  // MULTIPLIES the win/round matrix instead of adding a mode row, so it needs its own axis — a mode
  // list can never find it. noRespawns is the live one: with it ticked, checkEliminationWin runs and
  // the normal kill-limit win is short-circuited entirely, so mode-only coverage misses the ONE win
  // path that actually fires. The gate is mode × flag, not mode.
  var src = productJsSrc();
  var flags = {}, m, re = /(\w+):\s*!!\(settings/g;
  while ((m = re.exec(src))) flags[m[1]] = true;
  return Object.keys(flags).sort();
}
function printCoverageAbsenceGrep() {
  var netSrcs = listNetFiles().map(function (f) { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } });
  function touched(tok) {
    var re = new RegExp('\\b' + tok + '\\b', 'i');
    return netSrcs.some(function (s) { return re.test(s); });
  }
  var modes = deriveProductModes();
  var flags = deriveMatchFlags();
  console.log('  product modes (from state.mode): ' + modes.join(', '));
  console.log('  match-setting flags (from settings): ' + flags.join(', '));
  var uncoveredModes = modes.filter(function (x) { return !touched(x); });
  var uncoveredFlags = flags.filter(function (x) { return !touched(x); });
  if (uncoveredModes.length) {
    console.log('  >>> MODES touched by ZERO nets: ' + uncoveredModes.join(', '));
  }
  if (uncoveredFlags.length) {
    console.log('  >>> MATCH FLAGS touched by ZERO nets: ' + uncoveredFlags.join(', '));
    var combos = [];
    modes.forEach(function (mo) { uncoveredFlags.forEach(function (fl) { combos.push(mo + '+' + fl); }); });
    console.log('      untested mode×flag combinations: ' + combos.join(', '));
    console.log('      (a flag multiplies the matrix; enumerating modes alone never finds these)');
  }
}

// ── The coverage AGGREGATOR (leader msg-0811: consume the nets' own COVERAGE lines) ──
// The v1 inventory above is validate.js's OWN assertion about what each net covers — a hardcoded
// assumption that rots the moment a net changes and nobody edits the mirror here. The aggregator
// inverts the trust: each net prints ONE self-describing line —
//   COVERAGE MODES=[ffa,tdm] ROLES=[host] HEROES=[mage] MAPS=[Arena] NET=[check-a,check-b]
// — and the runner UNIONS those declarations and diffs them against the product's derived universe,
// naming what NO net touches. Two failure modes it must tell apart (worker-4's msg-0808):
//   * a net that declares an EMPTY axis (MODES=[]) — a VALID, audited zero ("I test nothing here").
//   * a net that prints NO coverage line at all — an UNAUDITED hole. "A net that reports no coverage
//     and a net that doesn't exist look identical to the gate": we surface it loudly instead.
var netDeclarations = [];   // { path, ran, ok, decl:{modes,roles,heroes,maps,net}|null }

// A coverage detail for a set of suites, DERIVED from what those suites actually emitted this run:
// their own COVERAGE NET=[…] assertion names, counted. It replaces hand-typed provenance strings like
// 'worker-3 vm suites over real physics.js' — which named an author instead of a measurement, and
// would have kept saying it after the last of those suites was deleted. (Task 084)
function netSuiteDetail(suitePaths) {
  var ran = [], assertions = 0;
  netDeclarations.forEach(function (d) {
    if (suitePaths.indexOf(d.path) === -1 || !d.ran) return;
    ran.push(d.path);
    if (d.decl && d.decl.net) assertions += d.decl.net.length;
  });
  if (!ran.length) return '';                                  // nothing ran -> UNDECLARED, not a story
  return assertions + ' assertion(s) over ' + ran.length + ' suite(s): ' + ran.join(', ');
}
function parseCoverageDecl(stdout) {
  var lines = String(stdout == null ? '' : stdout).split('\n');
  var line = null;
  for (var i = lines.length - 1; i >= 0; i--) { if (/^\s*COVERAGE\b/.test(lines[i])) { line = lines[i]; break; } }
  if (line === null) return null;             // NO line — distinct from an empty declaration.
  function axis(name) {
    var m = new RegExp(name + '=\\[([^\\]]*)\\]').exec(line);
    if (!m) return [];
    return m[1].split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s.length; });
  }
  return { modes: axis('MODES'), roles: axis('ROLES'), heroes: axis('HEROES'), maps: axis('MAPS'), net: axis('NET') };
}
function deriveHeroIds() {
  // Playable heroes = heroes/*.json MINUS _global.json (shared defaults, not a selectable hero). The
  // id is the file basename (verified: brawler.json carries "id":"brawler").
  try {
    return fs.readdirSync(path.join(ROOT, 'heroes'))
      .filter(function (f) { return /\.json$/.test(f) && f !== '_global.json'; })
      .map(function (f) { return f.replace(/\.json$/, ''); }).sort();
  } catch (e) { return []; }
}
// The map universe is NOT just the maps/ directory. `__default__` is a REAL, PLAYABLE map with NO
// FILE: modeFFA.js:2634/2653/3324 all branch on `mapName !== '__default__'` to SKIP the fetch and
// build the arena in code. It is what loads when the player picks nothing — very likely the
// most-played map in the game. Derive it from the NAMESPACE THE GAME OWNS (the sentinel modeFFA
// compares against), not from a directory listing, or the over-claim guard calls an honest net a liar
// about the map the operator plays most.
function deriveMapNames() {
  var names = [];
  try {
    names = fs.readdirSync(path.join(ROOT, 'maps'))
      .filter(function (f) { return /\.json$/.test(f); })
      .map(function (f) { return f.replace(/\.json$/, ''); });
  } catch (e) { /* no maps dir — the built-in below is still real */ }
  // Ask the PRODUCT, don't assume: only claim the built-in arena if modeFFA still names it.
  try {
    var modeSrc = fs.readFileSync(path.join(ROOT, 'modeFFA.js'), 'utf8');
    if (modeSrc.indexOf("'__default__'") !== -1 && names.indexOf('__default__') === -1) names.push('__default__');
  } catch (e) { /* modeFFA unreadable — a bigger problem than coverage, and other checks red on it */ }
  return names.sort();
}
function deriveNetworkRoles() {
  // The network-role namespace the game OWNS is the `isHost` boolean (ffaState.isHost /
  // _lobbyState.isHost). isHost===true is the authoritative HOST; the false branch (`!isHost`, and
  // `isNonHostClient` in abilities.js) is the CLIENT, which runs its OWN predicted/reconciled code no
  // net drives. Two roles, DERIVED from the one boolean the game switches on — not a hardcoded pair;
  // if the product ever dropped the host/client split, this axis would vanish with it.
  return /\bisHost\b/.test(productJsSrc()) ? ['host', 'client'] : [];
}
// Over-claim guard (reviewer msg-0854): a COVERAGE line must be EMITTED BY THE RUN, never typed by
// the author. A hand-typed line drifts from what actually ran — 071 drove TDM yet declared it did
// not, "a copy of a fact maintained by diligence" in the very block whose purpose is to be believed.
// The runner CANNOT tell a derived line from a typed one by inspection, so it cannot robustly catch
// UNDER-claiming (that is the net's job: derive the line from the run). But it CAN catch a line that
// claims coverage the product cannot HAVE: a declared value outside the derived universe is a
// FABRICATED line — proof the author typed a value nothing ran — and that fails the run. A lying
// coverage line is worse than none: its whole purpose is to be believed about coverage.
//
// ⚠️ THIS COMMENT USED TO END: "the guard runs only against exactly-derived axes ... so a flag is
// never a derivation gap — it is always a real lie." THAT IS FALSE, AND IT IS THE MOST DANGEROUS
// SENTENCE I WROTE TONIGHT. It says: when the guard fires, DO NOT CHECK — the net lied. It converts
// every hole in MY derivation into an accusation against SOMEBODY ELSE'S honest net.
//
// It nearly did exactly that. `deriveMapNames()` reads the maps/ DIRECTORY, so it can only ever see
// maps that have a FILE. `__default__` is a REAL, PLAYABLE MAP — modeFFA.js:2634/2653/3324 branch on
// it to skip the fetch and build the arena in code — and it is what loads when the player picks
// nothing, so it is probably the most-played map in the game. It has no .json. worker-1's net
// HONESTLY emitted MAPS=[__default__], and this guard would have called them a liar about it.
//
// A GUARD IS ONLY EVER AS TRUE AS THE UNIVERSE IT COMPARES AGAINST. When it fires, the FIRST
// suspect is the derivation, not the declarer — because the guard's author (me) is the one who
// decided what "real" means, and the net is the one that actually ran the game.
var coverageDeclViolations = [];   // filled by checkCoverageDeclarations, printed by the aggregator
var COVERAGE_AXIS_SINGULAR = { modes: 'mode', roles: 'network role', heroes: 'hero', maps: 'map' };
function checkCoverageDeclarations() {
  coverageDeclViolations = [];
  var universes = { modes: deriveProductModes(), roles: deriveNetworkRoles(), heroes: deriveHeroIds(), maps: deriveMapNames() };
  var before = errors.length;
  netDeclarations.forEach(function (d) {
    if (!d.ran || !d.decl) return;            // no line at all is the aggregator's hole check, not this.
    Object.keys(universes).forEach(function (axis) {
      var uni = universes[axis];
      d.decl[axis].forEach(function (val) {
        if (uni.indexOf(val) !== -1) return;
        coverageDeclViolations.push({ path: d.path, axis: axis, val: val });
        addError({
          category: 'coverage-declaration',
          message: d.path + ' declares ' + axis.toUpperCase() + ' "' + val + '", which is not a real ' + COVERAGE_AXIS_SINGULAR[axis] + ' in the product',
          expected: 'every declared ' + axis + ' value ∈ the product universe (' + (uni.length ? uni.join(', ') : 'none') + ')',
          found: 'declared "' + val + '"',
          context: 'coverage aggregator — over-claim guard',
          hint: 'A COVERAGE line must be EMITTED BY THE RUN, never typed. A value the product cannot have proves the line was authored, not derived — collect what actually ran (add each value to a Set inside the drive call) and print THAT.'
        });
      });
    });
  });
  return errors.length - before;
}

function printCoverageAggregator() {
  console.log('── Coverage aggregator (nets self-declare; the runner cross-checks the product) ──');
  console.log('  Each net EMITS one COVERAGE line FROM THE RUN (never typed); the runner unions them,');
  console.log('  names what NO net touches, and reds any line claiming coverage the product cannot have.');
  console.log('  An empty axis is a VALID declaration (an audited zero); a net with NO line is an unaudited hole.\n');

  var undeclared = [];
  for (var i = 0; i < netDeclarations.length; i++) {
    var d = netDeclarations[i];
    if (!d.ran) continue;                     // missing/spawn-fail already hard-failed the run above.
    if (d.decl === null) { undeclared.push(d.path); continue; }
    console.log('  declared   ' + d.path + '  →  MODES=' + d.decl.modes.length + ' ROLES=' + d.decl.roles.length +
      ' HEROES=' + d.decl.heroes.length + ' MAPS=' + d.decl.maps.length + ' NET=' + d.decl.net.length);
  }
  if (undeclared.length) {
    console.log('');
    for (var u = 0; u < undeclared.length; u++) {
      console.log('  ⚠ NO COVERAGE LINE  ' + undeclared[u] + ' — ran green but declared nothing; a green you cannot audit.');
      // AND IT FAILS THE RUN. It used to only print this line.
      //
      // I wrote "a net that declares no coverage and a net that does not exist look identical to the
      // gate" — and then made that a console.log. A WARNING IS A SILENT SKIP WITH BETTER MANNERS. It
      // is the exact category this batch exists to kill: NOT COVERED prints green, so nobody acts on
      // it (Standard 32), and the quiet TRUE signal is the one that persists (Standard 50).
      //
      // worker-3 named the live consequence: the four physics coverage emits live on ONE branch, and
      // "merge worker-7 and delete my branch and they vanish silently, AND NPM TEST STAYS GREEN WHILE
      // IT HAPPENS." A regression that deletes coverage must go RED, not print a ⚠ nobody reads at 6am.
      //
      // An EMPTY declaration is fine — `MODES=[] ROLES=[] HEROES=[] MAPS=[]` is an audited zero and an
      // honest one (worker-4, Standard 46). What is not fine is NO declaration: that is a net whose
      // coverage nobody has ever stated, and it is indistinguishable from a net that did not run.
      addError({
        category: 'coverage-declaration-missing',
        message: undeclared[u] + ' ran but emitted NO COVERAGE line — its coverage is unaudited',
        expected: 'every net EMITS one COVERAGE line FROM THE RUN, e.g. COVERAGE MODES=[ffa] ROLES=[host] HEROES=[] MAPS=[Arena] NET=[3 checks]',
        found: 'no COVERAGE line in the net\'s stdout',
        context: 'coverage aggregator — undeclared net',
        hint: 'An EMPTY axis is a valid, honest declaration (an audited zero). NO declaration is a hole: the gate cannot tell it from a net that never ran, so a commit that silently drops coverage stays green. Emit the line from the run — never type it.'
      });
    }
    console.log('    (a net that declares no coverage and a net that does not exist look identical to the gate.)');
  }

  function union(key) {
    var set = {};
    netDeclarations.forEach(function (d) { if (d.ran && d.decl) d.decl[key].forEach(function (v) { set[v] = true; }); });
    return Object.keys(set).sort();
  }
  function axisReport(label, universe, declared, loudPrefix) {
    var untouched = universe.filter(function (x) { return declared.indexOf(x) === -1; });
    console.log('');
    console.log('  ' + label + ' — product universe: ' + (universe.length ? universe.join(', ') : '(none derived)'));
    console.log('    declared by COMMITTED NET FILES: ' + (declared.length ? declared.join(', ') : '(none)'));
    if (untouched.length) console.log('    ' + loudPrefix + untouched.join(', '));
  }

  axisReport('MODES', deriveProductModes(), union('modes'), '>>> MODES NOT EXERCISED: ');
  // ROLES is MANDATORY (leader): a host-only green is silent about half the network contract — the
  // client's own predicted/reconciled path never ran. Today no net declares EITHER role, so both are
  // named; once the tier-2 FFA nets declare ROLES=[host], the leader's target line stands alone:
  // ">>> NETWORK ROLE NOT EXERCISED: client".
  axisReport('ROLES (network)', deriveNetworkRoles(), union('roles'), '>>> NETWORK ROLE NOT EXERCISED: ');
  axisReport('HEROES', deriveHeroIds(), union('heroes'), '>>> HEROES NOT EXERCISED: ');
  axisReport('MAPS', deriveMapNames(), union('maps'), '>>> MAPS NOT EXERCISED: ');

  // ⚠ THIS AGGREGATOR AND THE INVENTORY ABOVE IT DISAGREE, AND IT MUST SAY SO OUT LOUD.
  //
  // The inventory prints "exercised — FFA live round, 3 bots on Arena". Thirty lines later this
  // aggregator prints ">>> MODES NOT EXERCISED: ffa". Both are true, and they read as opposites: the
  // aggregator unions COVERAGE lines emitted by committed NET FILES, and validate.js's own INLINE
  // tier-2 checks (FFA, per-hero, training range) are not net files and emit none. The axes they cover
  // are genuinely exercised but UNDECLARED to this gate.
  //
  // It under-claims, which is the safe direction — but that is not why it stays. It stays because
  // FABRICATING the declaration to tidy the output is exactly the false green this file exists to
  // catch, and task 084 is the proof that a claim typed to look right IS the bug. Name the
  // disagreement; do not silence it. A GATE THAT ARGUES WITH ITSELF GETS IGNORED — so it explains
  // itself, from the run. Task 078 (make the tier-2 nets EMIT) is what actually closes it.
  var inlineAxes = [];
  if (coverage.some(function (c) { return c.exercised && /^FFA multiplayer mode/.test(c.system); })) {
    inlineAxes.push('MODES=ffa', 'ROLES=host', 'MAPS=' + FFA_NET_CONFIG.mapName);
  }
  var inlineHeroes = coverage
    .filter(function (c) { return c.exercised && c.system.indexOf('hero driven in a live game: ') === 0; })
    .map(function (c) { return c.system.replace('hero driven in a live game: ', ''); });
  if (inlineHeroes.length) inlineAxes.push('HEROES=' + inlineHeroes.join('+'));
  if (inlineAxes.length) {
    console.log('');
    console.log('  ⚠ THE AXES ABOVE DISAGREE WITH THE COVERAGE INVENTORY, AND THE INVENTORY IS RIGHT.');
    console.log('    This aggregator counts ONLY COVERAGE lines emitted by committed NET FILES.');
    console.log('    validate.js\'s own inline tier-2 checks are not net files and emit none — so this');
    console.log('    run really did exercise:');
    console.log('      ' + inlineAxes.join('   '));
    console.log('    ...and every axis above still calls them NOT EXERCISED. It is an UNDER-claim (safe),');
    console.log('    left standing on purpose: inventing the declaration to make this tidy is the exact');
    console.log('    false green this file exists to catch. Task 078 closes it by making the nets EMIT.');
  }

  if (coverageDeclViolations.length) {
    console.log('');
    console.log('  🔴 FABRICATED DECLARATION(S) — a typed line claiming coverage the product cannot have (fails the run):');
    coverageDeclViolations.forEach(function (v) {
      console.log('     ' + v.path + ' declares ' + v.axis.toUpperCase() + ' "' + v.val + '" — not a real ' + COVERAGE_AXIS_SINGULAR[v.axis] + '. Emit the line from the run, do not type it.');
    });
  }
  console.log('');
}

// Set by the RUN (not typed per line) when a whole tier is skipped, so the ONE derivable reason an
// axis is undeclared is emitted once by the machine instead of six times by an author. The six
// copies of 'tier-2 only; not run under --tier1' were true today; the two beside them were not, and
// they were indistinguishable to the reader. Uniform, machine-emitted, or nothing. (Task 084)
var coverageTierSkipNote = '';

// ── THE NUMBER NOBODY PRINTED (task 078) ─────────────────────────────────────────────────────────
//
// `npm test` executed 4 of 18 committed nets and said "green". Not one line of its output stated how
// many suites existed, or how many had run — so the gap was invisible for weeks, to everybody, while
// the operator's game threw on frame one.
//
// "A GREEN WITH NO INVENTORY IS A GREEN YOU CANNOT AUDIT." (Standard 32.) The fix for a BLOCKED is
// loudness; the fix for NOT COVERED is COVERAGE — and the first step is simply to PRINT THE MAP. A
// human reading "ran 4 of 18" beside a green suite catches this in one second. Nobody ever got to.
//
// Every number here is DERIVED from this run (the registry, the disk, and what actually executed) —
// never typed. A typed count cannot go down when a net stops running; a derived one can, and that is
// the entire difference between a measurement and a hope (Standard 51).
function printNetInventory(tier1Only) {
  var onDisk = collectNetFiles();
  var ran = netDeclarations.filter(function (d) { return d.ran; });
  var green = ran.filter(function (d) { return d.ok; });
  var exemptPaths = Object.keys(NET_REGISTRY).filter(function (p) { return NET_REGISTRY[p].exempt; });

  console.log('── Net inventory (how many suites exist, and how many actually ran) ──');
  console.log('  committed net files on disk .......... ' + onDisk.length);
  console.log('  WIRED into this runner .............. ' + WIRED_NET_SUITES.length +
              '  (tier-1: ' + TIER1_NET_SUITES.length + ' · tier-2: ' + TIER2_NET_SUITES.length + ')');
  console.log('  EXECUTED this run ................... ' + ran.length + (tier1Only ? '   (--tier1: the browser tier did not run)' : ''));
  console.log('  passed .............................. ' + green.length + ' of ' + ran.length);
  console.log('  EXEMPT (not nets — each states why) .. ' + exemptPaths.length);
  exemptPaths.forEach(function (p) {
    console.log('      · ' + p + ' — ' + NET_REGISTRY[p].exempt.split(' — ')[0].slice(0, 96));
  });
  if (!tier1Only && ran.length < WIRED_NET_SUITES.length) {
    console.log('  ⚠ ' + (WIRED_NET_SUITES.length - ran.length) + ' wired net(s) did NOT run — a wiring that points at nothing.');
  }
  console.log('');
}

function printCoverageInventory() {
  console.log('── Coverage inventory ──');
  console.log('  A green with no inventory is a green you cannot audit.\n');
  var did = coverage.filter(function (c) { return c.exercised; });
  var didnt = coverage.filter(function (c) { return !c.exercised; });
  for (var i = 0; i < did.length; i++) {
    console.log('  exercised      ' + did[i].system + (did[i].detail ? ' — ' + did[i].detail : ''));
  }
  for (var j = 0; j < didnt.length; j++) {
    // UNDECLARED, or a DERIVED measurement — never a hand-typed reason. checkNoTypedCoverageDetails()
    // is what makes that a guarantee rather than a hope: no string literal can reach this line, so a
    // detail here was necessarily built from the run (e.g. "0 hero(es) available"). What CANNOT appear
    // is the thing that used to: a sentence an author wrote about why the gap was fine.
    console.log('  NOT EXERCISED  ' + didnt[j].system + ' — ' + (didnt[j].detail || 'UNDECLARED'));
  }
  if (didnt.length) {
    if (coverageTierSkipNote) console.log('\n  ' + coverageTierSkipNote);
    console.log('\n  ⚠ ' + didnt.length + ' system(s) NOT EXERCISED — this suite is green ONLY about the exercised set above.');
    console.log('    NOT EXERCISED is not a pass; it is a question nobody asked. The frame-one crash lived here.');
    console.log('    UNDECLARED means NO net in this run declared coverage of it. It does NOT mean fine.');
    console.log('    (These lines used to carry hand-typed reasons. Two called the pointer-lock bug');
    console.log('     "benign" and "not exercised" while the FFA net was tripping over it every run.)');
  }
  console.log('');
  // Standard 39: derive the product's mode × match-flag vocabulary and flag what no net touches.
  printCoverageAbsenceGrep();
  console.log('');
  // The aggregator: consume the nets' OWN self-declared COVERAGE lines and diff against the product.
  printCoverageAggregator();
}

// ── Section F: main() ──

async function main() {
  var startTime = Date.now();
  var tier1Only = process.argv.indexOf('--tier1') !== -1;
  var tier1Errors = 0;
  var tier2Errors = 0;
  var tier1Checks = 0;
  var tier2Checks = 0;

  console.log('validate.js — AI Paintball Arena automated checks\n');

  // ── Tier 1: Static Analysis ──
  console.log('── Tier 1: Static Analysis ──\n');

  var errorsBefore = errors.length;
  var jsonCount = runJSONValidation();
  var jsonErrors = errors.length - errorsBefore;
  tier1Checks += jsonCount;
  tier1Errors += jsonErrors;
  console.log('  JSON configs: ' + jsonCount + ' files checked' + (jsonErrors ? ', ' + jsonErrors + ' error(s)' : ' OK'));

  errorsBefore = errors.length;
  var schemaChecks = checkMapSchemaSelfTests();
  var schemaErrors = errors.length - errorsBefore;
  tier1Checks += schemaChecks;
  tier1Errors += schemaErrors;
  console.log('  mapSchema self-tests: ' + schemaChecks + ' cases' + (schemaErrors ? ', ' + schemaErrors + ' error(s)' : ' OK'));

  errorsBefore = errors.length;
  checkScriptOrder();
  var orderErrors = errors.length - errorsBefore;
  tier1Checks += 3; // build.js exists, index.html order, dev.html order
  tier1Errors += orderErrors;
  console.log('  Script order: build.js vs index.html vs dev.html' + (orderErrors ? ', ' + orderErrors + ' error(s)' : ' OK'));

  errorsBefore = errors.length;
  checkCrossModuleRefs();
  var crossErrors = errors.length - errorsBefore;
  tier1Checks++;
  tier1Errors += crossErrors;
  console.log('  Cross-module refs: window.* export/call analysis' + (crossErrors ? ', ' + crossErrors + ' error(s)' : ' OK'));

  errorsBefore = errors.length;
  checkPrototypeMethodRefs();
  var protoErrors = errors.length - errorsBefore;
  tier1Checks++;
  tier1Errors += protoErrors;
  console.log('  Prototype methods: entity.*() vs Player.prototype' + (protoErrors ? ', ' + protoErrors + ' error(s)' : ' OK'));

  errorsBefore = errors.length;
  checkHeroEffectRegistry();
  var registryErrors = errors.length - errorsBefore;
  tier1Checks++;
  tier1Errors += registryErrors;
  console.log('  Effect registry: hero ability/modifier/passive ids resolve' + (registryErrors ? ', ' + registryErrors + ' error(s)' : ' OK'));

  // Tier-1 class-purity: a tier-1 net that grows a clock API is no longer load-immune (worker-4's rule).
  errorsBefore = errors.length;
  checkTier1NetClockPurity();
  checkNoBareWaitForFunction();
  var clockErrors = errors.length - errorsBefore;
  tier1Checks++;
  tier1Errors += clockErrors;
  console.log('  Tier-1 net purity: no wall-clock APIs in pure-Node nets' + (clockErrors ? ', ' + clockErrors + ' error(s)' : ' OK'));

  // ── Task 078: the net registry and the two gates that keep a wired net honest ──
  // THE ORPHAN GATE is the one that matters. It compares the nets ON DISK to the nets the runner KNOWS
  // ABOUT, so a test file can never again sit on disk, run by nobody, while the suite prints green —
  // which is the exact state this task was cut to end (18 nets committed, 4 executed).
  errorsBefore = errors.length;
  checkNetRegistryComplete();
  var registryErrors = errors.length - errorsBefore;
  tier1Checks++;
  tier1Errors += registryErrors;
  console.log('  Net registry: every net on disk is WIRED or EXEMPT' + (registryErrors ? ', ' + registryErrors + ' error(s)' : ' OK') +
    '  (' + collectNetFiles().length + ' on disk · ' + WIRED_NET_SUITES.length + ' wired · ' +
    (Object.keys(NET_REGISTRY).length - WIRED_NET_SUITES.length) + ' exempt)');

  errorsBefore = errors.length;
  checkNoFixedSleepInWiredNets();
  checkNoWellKnownPortInWiredNets();
  var netHygieneErrors = errors.length - errorsBefore;
  tier1Checks++;
  tier1Errors += netHygieneErrors;
  console.log('  Wired-net hygiene: no fixed sleeps, no shared :3000' + (netHygieneErrors ? ', ' + netHygieneErrors + ' error(s)' : ' OK'));

  // Task 084: this file grades the game, so it is graded first — and by itself. A hand-typed coverage
  // detail is how the runner ended up calling the founding-class bug "benign".
  errorsBefore = errors.length;
  checkNoTypedCoverageDetails();
  var typedCovErrors = errors.length - errorsBefore;
  tier1Checks++;
  tier1Errors += typedCovErrors;
  console.log('  Coverage details derived, not typed' + (typedCovErrors ? ', ' + typedCovErrors + ' error(s)' : ' OK'));

  // Run the committed tier-1 nets (worker-3 physics contract + worker-4 input). Pure Node, sub-second,
  // load-immune — they run in tier-1 even under --tier1. Explicit paths, trust exit codes.
  errorsBefore = errors.length;
  var t1results = {};
  for (var t1 = 0; t1 < TIER1_NET_SUITES.length; t1++) {
    tier1Checks++;
    var t1res = runCommittedSuite(TIER1_NET_SUITES[t1], 'tier1-net', 'committed tier-1 net (pure Node, load-immune)');
    t1results[TIER1_NET_SUITES[t1]] = t1res.ok;
    netDeclarations.push({ path: TIER1_NET_SUITES[t1], ran: t1res.ran, ok: t1res.ok, decl: t1res.coverage, needsLoop: t1res.needsLoop });
    console.log('  Net ' + TIER1_NET_SUITES[t1] + ': ' + (t1res.ok ? (t1res.summary || 'OK') : t1res.summary));
  }
  // Over-claim guard: a declared COVERAGE value the product cannot have is a fabricated (typed, not
  // emitted) line and fails the run. Counted into tier1Errors via the same errorsBefore window.
  checkCoverageDeclarations();
  tier1Errors += (errors.length - errorsBefore);

  // Coverage inventory — what the tier-1 nets actually exercised. The suite lists are FILTERED from
  // TIER1_NET_SUITES rather than retyped, so a fourth physics suite joins this axis by existing. (The
  // filter greps our OWN filenames — a namespace we control — not the product's vocabulary.)
  var physicsSuites = TIER1_NET_SUITES.filter(function (p) { return /physics/.test(p); });
  var inputSuites   = TIER1_NET_SUITES.filter(function (p) { return /input/.test(p); });
  var physicsGreen  = physicsSuites.length > 0 && physicsSuites.every(function (p) { return t1results[p]; });
  var inputGreen    = inputSuites.length > 0 && inputSuites.every(function (p) { return t1results[p]; });
  recordCoverage('physics engine contract (collision / invariants / point-clear)', physicsGreen, netSuiteDetail(physicsSuites));
  recordCoverage('input keymap parsing / sparse-delta format', inputGreen, netSuiteDetail(inputSuites));

  console.log('');

  if (tier1Only) {
    // On --tier1 the whole browser tier is skipped: everything it would have exercised is, honestly,
    // NOT exercised this run. Say so — a green --tier1 must not read as "the game is fine".
    coverageTierSkipNote = 'The browser tier did not run (--tier1). Every axis above is UNDECLARED ' +
                           'for THIS run — that is a smaller claim than a full run makes, not a safer one.';
    recordCoverage('FFA multiplayer mode (host tick + bots)', false);
    recordCoverage('Training Range (per-hero fire + abilities)', false);
    recordCoverage('hero roster driven in a live game', false);
    recordCoverage('scene / overlay cleanup on exit', false);
    recordCoverage('pointer lock', false);
    recordCoverage('HUD / scoreboard', false);
    printNetInventory(true);
    printCoverageInventory();
    printResults(tier1Errors, 0, startTime);
    process.exit(tier1Errors > 0 ? 1 : 0);
    return;
  }

  // ── Tier 2: Headless Smoke Test ──
  console.log('── Tier 2: Headless Smoke Test ──\n');

  var serverChild = null;
  var browser = null;

  try {
    var port = await findFreePort();
    console.log('  Starting server on port ' + port + '...');
    serverChild = await startServer(port);
    console.log('  Server started.');

    browser = await launchBrowser();
    console.log('  Browser launched.');

    var setupResult = await setupPage(browser, port);
    var page = setupResult.page;
    var collectedErrors = setupResult.collectedErrors;
    console.log('  Page loaded, game scripts ready.\n');

    // Map names for the collider-parity check below
    var mapNamesForParity = fs.readdirSync(MAPS_DIR)
      .filter(function (f) { return f.endsWith('.json'); })
      .map(function (f) { return f.replace(/\.json$/, ''); });

    // Find hero IDs (skip _global.json)
    var heroFiles = fs.readdirSync(HEROES_DIR).filter(function(f) {
      return f.endsWith('.json') && f !== '_global.json';
    });
    var heroIds = heroFiles.map(function(f) {
      try {
        return JSON.parse(fs.readFileSync(path.join(HEROES_DIR, f), 'utf8')).id;
      } catch (e) { return null; }
    }).filter(Boolean);

    recordCoverage('Training Range (per-hero fire + abilities)', heroIds.length > 0, heroIds.length + ' hero(es) available');
    // Test each hero
    for (var hi = 0; hi < heroIds.length; hi++) {
      var hid = heroIds[hi];
      tier2Checks++;
      var result = await testHero(page, collectedErrors, hid);
      recordCoverage('hero driven in a live game: ' + hid, result.ok,
        result.ok ? ('Training Range: fire + ' + HERO_NET_ABILITY_KEYS.length + ' ability key(s) driven (' +
                     HERO_NET_ABILITY_KEYS.join(', ') + ')') : '');
      if (result.ok) {
        console.log('  Hero ' + hid + ': fire + abilities OK');
      } else {
        tier2Errors += result.errorCount;
        console.log('  Hero ' + hid + ': ' + result.errorCount + ' error(s)');
        for (var re = 0; re < result.errors.length; re++) {
          var err = result.errors[re];
          var efile = extractFileFromStack(err.stack);
          var eline = extractLineFromStack(err.stack);
          var ecode = extractCodeSnippet(efile, eline);
          addError({
            category: 'console-error',
            message: err.message,
            file: efile,
            line: eline,
            code: ecode,
            context: 'Training Range, hero=' + hid,
            hint: 'Check the stack trace for the source of this error'
          });
        }
      }
    }

    // FFA live-round net — exercises modeFFA.js + the host tick loop with live bots.
    tier2Checks++;
    console.log('');
    var ffaResult = await testFFABoot(browser, port);
    // DERIVED, never typed: every number below comes from the run that just happened. The string this
    // replaced ('boot + 60 frames with 1 bot') described a net that had not existed since 077.
    recordCoverage('FFA multiplayer mode (live round: host tick + AI bots)', ffaResult.ok,
      ffaResult.ok
        ? (ffaResult.bots + ' bots on map "' + ffaResult.map + '", round LIVE, host tick +' +
           ffaResult.ticked + 'ms, ' + ffaResult.moved + '/' + ffaResult.bodies + ' bodies moved')
        : '');
    if (ffaResult.ok) {
      console.log('  FFA LIVE ROUND: host + ' + ffaResult.bots + ' AI bots on "' + ffaResult.map +
                  '" OK — round went live, host tick RAN (lastTs +' +
                  ffaResult.ticked + 'ms), ' + ffaResult.moved + '/' + ffaResult.bodies + ' bodies MOVED');
    } else {
      tier2Errors += ffaResult.errorCount;
      console.log('  FFA boot: ' + ffaResult.errorCount + ' error(s)');
      for (var fe = 0; fe < ffaResult.errors.length; fe++) {
        var ferr = ffaResult.errors[fe];
        var ffile = extractFileFromStack(ferr.stack);
        var fline = extractLineFromStack(ferr.stack);
        var fcode = extractCodeSnippet(ffile, fline);
        addError({
          category: 'ffa-boot',
          message: ferr.message,
          file: ffile,
          line: fline,
          code: fcode,
          context: 'FFA live round on Arena: host + 3 AI bots, round armed via the hero-select click',
          // DO NOT ASSERT A CAUSE HERE. This hint used to read "modeFFA.js host tick threw while a bot
          // was alive" — printed on EVERY ffa-boot failure, whatever actually failed. It is a stack
          // trace's job to say where; a hardcoded hint that names a file is a CAUSE INVENTED BY THE
          // HARNESS, and it is indistinguishable from a real diagnosis to whoever reads the output at
          // 3am. Tonight it would have sent someone into modeFFA's tick for an error thrown nowhere
          // near it. Report the error and its real stack; say what was RUNNING, not what went wrong.
          hint: 'An uncaught error escaped during a LIVE FFA round (round active, bots ticking) — a ' +
                'path no test reached until the harness could run the game. Read the stack above: it, ' +
                'not this hint, knows which call site threw.'
        });
      }
    }

    // Exit cleanup test
    if (heroIds.length > 0) {
      tier2Checks++;
      console.log('');
      var cleanup = await testExitCleanup(page, heroIds[0]);
      if (cleanup.leakedObjects > 0) {
        tier2Errors++;
        addError({
          category: 'leaked-objects',
          message: cleanup.leakedObjects + ' scene objects leaked after exit-to-menu',
          expected: 'Same scene.children.length as before starting training',
          found: cleanup.leakedObjects + ' extra objects remain',
          context: 'Exit cleanup test, hero=' + heroIds[0],
          hint: 'Check stopTrainingRangeInternal() cleanup in modeTraining.js'
        });
        console.log('  Exit cleanup: ' + cleanup.leakedObjects + ' leaked scene objects');
      } else {
        console.log('  Exit cleanup: scene objects OK');
      }
      if (cleanup.leakedOverlays.length > 0) {
        tier2Errors++;
        addError({
          category: 'leaked-overlays',
          message: 'Overlay elements still visible after exit: ' + cleanup.leakedOverlays.join(', '),
          expected: 'All overlays hidden or removed after stopping training',
          found: cleanup.leakedOverlays.join(', ') + ' still visible',
          hint: 'Check overlay hide logic in ability onEnd callbacks'
        });
        console.log('  Exit cleanup: leaked overlays — ' + cleanup.leakedOverlays.join(', '));
      } else {
        console.log('  Exit cleanup: overlays OK');
      }
    }

    // ── mapSchema vs the ENGINE ──────────────────────────────────────────────
    // mapSchema gates every map in tier-1, without a browser. If it drifts from the
    // engine it silently starts LYING — certifying maps whose spawns are inside
    // geometry, the one thing it exists to prevent. Two things could make it drift,
    // and each gets its own assertion below.
    //
    // WHAT USED TO BE HERE, and why it is gone: two checks that compared mapSchema's
    // OWN copy of the player radius / eye height / step tolerance, and its OWN
    // collision predicate, against the live engine. mapSchema no longer HAS a copy
    // of either — it calls physics.js isPointClear(). Both checks would now assert
    // that the engine agrees with itself, which is always true and therefore worth
    // nothing. Deleting the copy is what made the tests unnecessary; keeping a green
    // tautology around would just be a decoy for the next reader.

    // (1) DELEGATION — mapSchema must ASK the engine, not decide for itself.
    // This is the assertion that replaces both deleted ones, and it pins the thing
    // that actually matters: not "is the copy correct" but "is there a copy at all".
    // Swap in a spy for isPointClear, run a real validateMap, and require that the
    // spy was CALLED. Re-introduce a hand-rolled predicate in mapSchema and this
    // goes red immediately, no matter how correct that predicate happens to be —
    // because a correct copy is still a copy, and correctness-by-diligence is not a
    // property that survives the next edit.
    var delegation = await page.evaluate(function () {
      var mapData = {
        name: 'DelegationProbe',
        arena: { width: 40, length: 40 },
        objects: [{ id: 'wall', type: 'box', position: [0, 0, 0], size: [4, 4, 4] }],
        spawns: { ffa: [{ id: 's1', position: [15, 0, 15] }] }
      };
      var real = window.isPointClear;
      var calls = 0;
      window.isPointClear = function () { calls++; return real.apply(this, arguments); };
      var threw = null;
      try { window.MapSchema.validateMap(mapData); } catch (e) { threw = String(e); }
      window.isPointClear = real;

      // A leftover physics constant on the MapSchema export is a second source of
      // truth waiting for a customer: someone reads MapSchema.PLAYER_RADIUS, trusts
      // it, and the drift is born. There must be none.
      var leaked = ['PLAYER_RADIUS', 'GROUND_Y', 'EYE_HEIGHT', 'MAX_STEP_HEIGHT', 'spawnInsideCollider']
        .filter(function (k) { return window.MapSchema[k] !== undefined; });

      return { calls: calls, threw: threw, leaked: leaked };
    });
    if (delegation.threw) {
      tier2Errors++;
      addError({
        category: 'schema-delegation',
        message: 'mapSchema.validateMap threw while checking spawns: ' + delegation.threw,
        expected: 'validateMap runs against the live engine',
        found: delegation.threw,
        hint: 'mapSchema throws by design when physics.js is unreachable. Check the script order in index.html — physics.js must load BEFORE mapSchema.js.'
      });
      console.log('  Delegation: THREW — ' + delegation.threw);
    } else if (delegation.calls === 0) {
      tier2Errors++;
      addError({
        category: 'schema-delegation',
        message: 'mapSchema validated a map with a spawn WITHOUT ever calling isPointClear() — it is deciding what is solid by itself again',
        expected: 'validateMap delegates every "is this point inside geometry" decision to physics.js isPointClear()',
        found: '0 calls to window.isPointClear during a full validateMap',
        hint: 'A hand-rolled collision predicate in mapSchema is the exact defect that shipped players inside walls (r=0.3 vs the engine 0.5). Do not re-derive it — call the engine.'
      });
      console.log('  Delegation: mapSchema NEVER asked the engine');
    } else if (delegation.leaked.length) {
      tier2Errors++;
      addError({
        category: 'schema-delegation',
        message: 'mapSchema re-exports engine physics values: ' + delegation.leaked.join(', '),
        expected: 'MapSchema exports no physics constants and no collision predicate',
        found: delegation.leaked.join(', '),
        hint: 'physics.js owns these. A validator that re-exports them invites a caller to trust the copy.'
      });
      console.log('  Delegation: leaked ' + delegation.leaked.join(', '));
    } else {
      console.log('  Delegation: mapSchema asked the engine ' + delegation.calls + 'x, no constants leaked OK');
    }

    // (2) COLLIDER GEOMETRY PARITY — mapSchema's pure port vs the real THREE build.
    // THE ONE REMAINING COPY. collidersForObject() re-derives an object's colliders
    // from map data because the real builder needs a THREE mesh and cannot run in
    // Node. It is therefore the only place left where this file can drift from the
    // game, and this test is the only thing standing in the way. Do not weaken it.
    // NOTE: the arena is built ONCE PER MAP here. An earlier version built it once
    // per OBJECT (~160 full arena builds, each with a raycast waypoint grid) and
    // never removed the group from the scene — unbounded scene growth in headless
    // Chrome, risking a timeout that presents as a spurious tier-2 RED.
    var parity = await page.evaluate(function (mapNames) {
      var EPS = 0.001;
      var mismatches = [];
      var compared = 0;

      return Promise.all(mapNames.map(function (n) {
        return window.fetchMapData(n).then(function (m) { return { name: n, data: m }; });
      })).then(function (maps) {
        maps.forEach(function (entry) {
          var mapData = entry.data;
          var arena = window.buildArenaFromMap(mapData, 'ffa');   // ONCE per map

          // Index the built meshes by the map object they came from.
          var meshFor = new Map();
          arena.solids.forEach(function (mesh) {
            if (mesh.userData && mesh.userData.mapObj) meshFor.set(mesh.userData.mapObj, mesh);
          });

          (mapData.objects || []).forEach(function (obj) {
            var realMesh = meshFor.get(obj);
            if (!realMesh) return;
            var real = window.computeColliderForMesh(realMesh);
            var pure = window.MapSchema.collidersForObject(obj);
            compared++;

            if (real.length !== pure.length) {
              mismatches.push(obj.id + ' (' + obj.type + '): collider COUNT ' +
                real.length + ' (mapFormat) vs ' + pure.length + ' (mapSchema)');
              return;
            }
            for (var i = 0; i < real.length; i++) {
              var r = real[i], p = pure[i];
              if (r.isCylinder || p.isCylinder) {
                if (!r.isCylinder || !p.isCylinder ||
                    Math.abs(r.radius - p.radius) > EPS ||
                    Math.abs(r.centerX - p.centerX) > EPS ||
                    Math.abs(r.centerZ - p.centerZ) > EPS ||
                    Math.abs(r.min.y - p.min.y) > EPS ||
                    Math.abs(r.max.y - p.max.y) > EPS) {
                  mismatches.push(obj.id + ' (' + obj.type + '): cylinder collider differs');
                }
                continue;
              }
              var axes = ['x', 'y', 'z'];
              for (var a = 0; a < 3; a++) {
                var ax = axes[a];
                if (Math.abs(r.min[ax] - p.min[ax]) > EPS || Math.abs(r.max[ax] - p.max[ax]) > EPS) {
                  mismatches.push(obj.id + ' (' + obj.type + ') collider[' + i + '].' + ax +
                    ': mapFormat [' + r.min[ax].toFixed(3) + ', ' + r.max[ax].toFixed(3) +
                    '] vs mapSchema [' + p.min[ax].toFixed(3) + ', ' + p.max[ax].toFixed(3) + ']');
                  break;
                }
              }
            }
          });

          if (arena.group && arena.group.parent) arena.group.parent.remove(arena.group);
        });
        return { mismatches: mismatches.slice(0, 10), total: mismatches.length, compared: compared };
      });
    }, mapNamesForParity);

    if (parity.total > 0) {
      tier2Errors++;
      addError({
        category: 'collider-parity',
        message: 'mapSchema.js collider math has drifted from mapFormat.js (' +
          parity.total + ' mismatch(es)) — the tier-1 spawn-inside-geometry check is now unreliable',
        expected: 'mapSchema.collidersForObject() == mapFormat.computeColliderForMesh() for every object',
        found: parity.mismatches.join('; '),
        hint: 'Collider math changed in one file but not the other. Reconcile mapSchema.js collidersForObject() with mapFormat.js computeColliderForMesh().'
      });
      console.log('  Collider parity: ' + parity.total + ' mismatch(es) across ' + parity.compared + ' objects');
    } else {
      console.log('  Collider parity: ' + parity.compared + ' objects, mapSchema == mapFormat OK');
    }

    // ── Task 078: RUN THE TIER-2 NETS ─────────────────────────────────────────────────────────────
    //
    // These are the FFA, AI, mode and ability nets — eight committed suites that, until this commit,
    // were executed by NOTHING. They are why `npm test` could print green while FFA threw on frame one:
    // the suite was not failing to catch the bug, IT WAS NEVER ASKED.
    //
    // THE RUNNER HANDS EACH ONE A SERVER IT OWNS. `serverChild` is booted from ROOT, on an ephemeral
    // port, by this process — so a net can never silently grade another worktree's tree through the
    // shared :3000 (the reviewer nearly failed a correct branch on exactly that). Run by hand, each net
    // self-boots its own ephemeral server instead; TEST_URL is the ONLY thing the runner injects, which
    // keeps every net independently debuggable — the property that makes them trustworthy.
    console.log('');
    console.log('── Tier-2 nets (committed suites — real browser, real server) ──');
    var netEnv = { TEST_URL: 'http://localhost:' + port, PORT: String(port) };
    for (var t2 = 0; t2 < TIER2_NET_SUITES.length; t2++) {
      var t2rel = TIER2_NET_SUITES[t2];
      tier2Checks++;
      var t2res = runCommittedSuite(t2rel, 'tier2-net', 'committed tier-2 net (browser + server, runner-supplied port)', netEnv);
      netDeclarations.push({ path: t2rel, ran: t2res.ran, ok: t2res.ok, decl: t2res.coverage, needsLoop: t2res.needsLoop });
      if (!t2res.ok) tier2Errors++;
      var loopTag = t2res.needsLoop === null || t2res.needsLoop === undefined ? '' :
        (t2res.needsLoop ? '  [needs game loop]' : '  [drives its own ticks]');
      console.log('  Net ' + t2rel + ': ' + (t2res.ok ? (t2res.summary || 'OK') : t2res.summary) + loopTag);
    }

    // A wired net that declares no loop-dependency is a hole, exactly like a net that declares no
    // coverage: the runner cannot tell "this verdict survives a dead browser" from "nobody ever said".
    var loopDeclErrsBefore = errors.length;
    checkNeedsGameLoopDeclarations();
    tier2Errors += (errors.length - loopDeclErrsBefore);

  } catch (e) {
    tier2Errors++;
    addError({
      category: 'console-error',
      message: 'Tier 2 infrastructure error: ' + e.message,
      hint: e.stack ? e.stack.split('\n').slice(0, 3).join('\n') : ''
    });
    console.log('  Tier 2 error: ' + e.message);
  } finally {
    if (browser) {
      try { await browser.close(); } catch (e) {}
    }
    if (serverChild) {
      await stopServer(serverChild);
    }
  }

  // Axes no net DECLARES today — stated so a green can be audited, not just trusted. No reasons here:
  // the last reason written on this line called the founding-class bug benign. (Task 084)
  recordCoverage('pointer lock', false);
  recordCoverage('HUD / scoreboard / kill feed', false);
  recordCoverage('settings / input-remap UI', false);

  console.log('');
  printNetInventory(false);
  printCoverageInventory();
  printResults(tier1Errors, tier2Errors, startTime);
  process.exit((tier1Errors + tier2Errors) > 0 ? 1 : 0);
}

function printResults(tier1Errors, tier2Errors, startTime) {
  var totalErrors = tier1Errors + tier2Errors;
  var elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

  if (warnings.length > 0) {
    console.log('── Warnings ──\n');
    for (var w = 0; w < warnings.length; w++) {
      console.log('  ! [' + warnings[w].category + '] ' + warnings[w].message);
    }
    console.log('');
  }

  if (totalErrors > 0) {
    console.log('── Errors ──\n');
    for (var i = 0; i < errors.length; i++) {
      console.log(formatError(errors[i]));
      console.log('');
    }
    console.log('FAILED: ' + totalErrors + ' error(s) in ' + elapsed + 's');
  } else {
    console.log('All checks passed in ' + elapsed + 's' +
      (warnings.length ? ' (' + warnings.length + ' warning(s))' : ''));
  }
}

// Run when invoked directly; exported for the negative-control harness (which drives the REAL
// startServer against a squatted port to prove it fails loud, not silently against the squatter).
if (require.main === module) {
  main();
} else {
  module.exports = { startServer: startServer, stopServer: stopServer, findFreePort: findFreePort };
}
