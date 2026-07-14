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
const { spawn } = require('child_process');
const net = require('net');

// ── Section A: Constants ──

const ROOT = __dirname;
const HEROES_DIR = path.join(ROOT, 'heroes');
const MAPS_DIR = path.join(ROOT, 'maps');
const NODE = '/opt/homebrew/bin/node';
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
    if (typeof mData.name !== 'string' || !mData.name) {
      addError({ category: 'json-schema', message: mf + ' missing required field: name', file: mPath });
    }
    if (!mData.arena || typeof mData.arena.width !== 'number' || typeof mData.arena.length !== 'number') {
      addError({ category: 'json-schema', message: mf + ' missing arena.width and/or arena.length', file: mPath });
    }
    if (!mData.spawns || typeof mData.spawns !== 'object' || Object.keys(mData.spawns).length === 0) {
      addError({ category: 'json-schema', message: mf + ' missing spawns or spawns has no modes', file: mPath });
    }
    if (!Array.isArray(mData.objects)) {
      addError({ category: 'json-schema', message: mf + ' missing objects array', file: mPath });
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

function findFreePort() {
  return new Promise(function(resolve, reject) {
    var srv = net.createServer();
    srv.listen(0, function() {
      var port = srv.address().port;
      srv.close(function() { resolve(port); });
    });
    srv.on('error', reject);
  });
}

function startServer(port) {
  return new Promise(function(resolve, reject) {
    var child = spawn(NODE, ['server.js'], {
      cwd: ROOT,
      env: Object.assign({}, process.env, { PORT: String(port) }),
      stdio: ['ignore', 'pipe', 'pipe']
    });

    var settled = false;
    var timer = setTimeout(function() {
      if (!settled) {
        settled = true;
        reject(new Error('Server did not start within 5s (never printed its own listening line on port ' + port + ')'));
      }
    }, 5000);

    // Negative-control guard (worker-7's port-squat finding): only trust the server once OUR
    // server.js prints ITS OWN startup line AND the port we told it to bind. A generic
    // "listening" — or a squatter that happens to hold the port — must never satisfy this, or
    // the smoke test can silently run against someone else's process and report green.
    var SENTINEL = 'LAN server listening at';
    function scan(buf) {
      if (settled) return;
      var msg = buf.toString();
      // A squatter holding the port makes server.js fail to bind (EADDRINUSE). On the base tree
      // that crashes the process (caught by 'exit' below); once the crash guard lands (task 055)
      // it is swallowed and logged, so the process stays alive but UNBOUND — detect the bind
      // failure explicitly and fail LOUD + FAST rather than hanging to the timeout and then
      // trusting whoever actually holds the port.
      if (msg.indexOf('EADDRINUSE') !== -1) {
        settled = true;
        clearTimeout(timer);
        reject(new Error('Port ' + port + ' is already in use — a squatter holds it; refusing to test against another process.'));
        return;
      }
      if (msg.indexOf(SENTINEL) !== -1 && msg.indexOf(':' + port) !== -1) {
        settled = true;
        clearTimeout(timer);
        resolve(child);
      }
    }

    child.stdout.on('data', scan);

    child.stderr.on('data', function(data) {
      scan(data);
      // Some warnings are OK, only reject on actual crash
      var msg = data.toString();
      if (msg.indexOf('Error') !== -1 && !settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error('Server error: ' + msg));
      }
    });

    child.on('error', function(err) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });

    child.on('exit', function(code) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error('Server exited with code ' + code));
      }
    });
  });
}

function stopServer(child) {
  return new Promise(function(resolve) {
    if (!child || child.killed) { resolve(); return; }
    var timer = setTimeout(function() {
      try { child.kill('SIGKILL'); } catch (e) {}
      resolve();
    }, 3000);
    child.on('exit', function() {
      clearTimeout(timer);
      resolve();
    });
    try { child.kill('SIGTERM'); } catch (e) {}
  });
}

// ── Section D2: Puppeteer Setup ──

async function launchBrowser() {
  var puppeteer;
  try {
    puppeteer = require('puppeteer');
  } catch (e) {
    throw new Error('Puppeteer not installed. Run: /opt/homebrew/bin/npm install --save-dev puppeteer');
  }
  return puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=swiftshader']
  });
}

function delay(ms) {
  return new Promise(function(resolve) { setTimeout(resolve, ms); });
}

async function setupPage(browser, port) {
  var page = await browser.newPage();
  var collectedErrors = [];

  // Collect page errors
  page.on('pageerror', function(err) {
    collectedErrors.push({
      type: 'pageerror',
      message: err.message || String(err),
      stack: err.stack || ''
    });
  });

  // Collect console.error calls (skip network 404s — expected in headless mode for assets)
  page.on('console', function(msg) {
    if (msg.type() === 'error') {
      var text = msg.text();
      if (text.indexOf('Failed to load resource') !== -1) return;
      if (text.indexOf('404') !== -1 && text.indexOf('Not Found') !== -1) return;
      collectedErrors.push({
        type: 'console.error',
        message: text,
        stack: ''
      });
    }
  });

  // Auto-dismiss alert()/confirm() dialogs — FFA boot alerts on room-create failure and
  // would otherwise block the page (and the test) indefinitely in headless mode.
  page.on('dialog', function (dialog) {
    dialog.dismiss().catch(function () {});
  });

  await page.goto('http://localhost:' + port, { waitUntil: 'networkidle2', timeout: 15000 });

  // Wait for game scripts to load
  await page.waitForFunction('typeof window.startTrainingRange === "function"', { timeout: 8000 });

  return { page: page, collectedErrors: collectedErrors };
}

// ── Section D3: Per-Hero Smoke Test ──

async function testHero(page, collectedErrors, heroId) {
  var beforeCount = collectedErrors.length;

  // Start training range with this hero
  await page.evaluate(function(hId) {
    window.startTrainingRange({ _heroId: hId });
  }, heroId);

  // Wait for training range to be active
  try {
    await page.waitForFunction('window.trainingRangeActive === true', { timeout: 3000 });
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
  var abilityKeys = ['ability1', 'ability2', 'ability3', 'secondaryDown'];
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
    await page.waitForFunction('window.trainingRangeActive === true', { timeout: 3000 });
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

async function runFFABoot(page, collectedErrors) {
  var beforeCount = collectedErrors.length;

  // Boot a solo FFA host with a single AI bot. No existingSocket -> startFFAHost opens its
  // own socket to the running server and createRoom's the room, then startFFASession spawns
  // the bot (alive: true) and starts the requestAnimationFrame tick loop.
  var booted = await page.evaluate(function () {
    try {
      if (typeof window.startFFAHost !== 'function') return { ok: false, reason: 'startFFAHost not exposed' };
      window.startFFAHost('VALIDATE_FFA', { aiConfigs: [{ hero: 'marksman', difficulty: 'Easy', team: 0 }] });
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e && e.message ? e.message : String(e) };
    }
  });
  if (!booted.ok) {
    return { ok: false, errorCount: 1, errors: [{ type: 'ffa-boot', message: 'FFA host failed to start: ' + booted.reason }] };
  }

  // Wait for the match to go live (socket createRoom ack -> startFFASession -> ffaActive).
  try {
    await page.waitForFunction('window.ffaActive === true', { timeout: 8000 });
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

  // Let the tick loop run for ~1s (roughly 60 frames) so simulateHostTick iterates the alive
  // bot every frame. Any throw surfaces as a pageerror captured in collectedErrors.
  await delay(1000);

  // Stop the FFA session and let cleanup settle.
  await page.evaluate(function () {
    if (window.stopFFAInternal) window.stopFFAInternal();
  });
  await delay(300);

  var newErrors = collectedErrors.slice(beforeCount);
  return { ok: newErrors.length === 0, errorCount: newErrors.length, errors: newErrors };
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

  console.log('');

  if (tier1Only) {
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

    // Find hero IDs (skip _global.json)
    var heroFiles = fs.readdirSync(HEROES_DIR).filter(function(f) {
      return f.endsWith('.json') && f !== '_global.json';
    });
    var heroIds = heroFiles.map(function(f) {
      try {
        return JSON.parse(fs.readFileSync(path.join(HEROES_DIR, f), 'utf8')).id;
      } catch (e) { return null; }
    }).filter(Boolean);

    // Test each hero
    for (var hi = 0; hi < heroIds.length; hi++) {
      var hid = heroIds[hi];
      tier2Checks++;
      var result = await testHero(page, collectedErrors, hid);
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

    // FFA boot smoke test — exercises modeFFA.js + the host tick loop with a live bot.
    tier2Checks++;
    console.log('');
    var ffaResult = await testFFABoot(browser, port);
    if (ffaResult.ok) {
      console.log('  FFA boot: host + AI bot survived 60 frames OK');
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
          context: 'FFA host boot with 1 AI bot',
          hint: 'modeFFA.js host tick threw while a bot was alive — this is the class of crash npm test previously passed through.'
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

  console.log('');
  printResults(tier1Errors, tier2Errors, startTime);
  process.exit((tier1Errors + tier2Errors) > 0 ? 1 : 0);
}

function printResults(tier1Errors, tier2Errors, startTime) {
  var totalErrors = tier1Errors + tier2Errors;
  var elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

  if (totalErrors > 0) {
    console.log('── Errors ──\n');
    for (var i = 0; i < errors.length; i++) {
      console.log(formatError(errors[i]));
      console.log('');
    }
    console.log('FAILED: ' + totalErrors + ' error(s) in ' + elapsed + 's');
  } else {
    console.log('All checks passed in ' + elapsed + 's');
  }
}

// Run when invoked directly; exported for the negative-control harness (which drives the REAL
// startServer against a squatted port to prove it fails loud, not silently against the squatter).
if (require.main === module) {
  main();
} else {
  module.exports = { startServer: startServer, stopServer: stopServer, findFreePort: findFreePort };
}
