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
        reject(new Error('Server did not start within 5s'));
      }
    }, 5000);

    child.stdout.on('data', function(data) {
      if (!settled && data.toString().indexOf('listening') !== -1) {
        settled = true;
        clearTimeout(timer);
        resolve(child);
      }
    });

    child.stderr.on('data', function(data) {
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
    // --enable-unsafe-swiftshader is REQUIRED on current Chrome. Without it, software WebGL is
    // refused, THREE.WebGLRenderer throws "Error creating WebGL context", game.js's init() dies
    // at renderer creation — and every line after it, INCLUDING loadHeroesFromServer(), never
    // runs. The hero roster then never loads at all.
    //
    // That is the true cause of the "flaky" suite. It was never machine load: the old hardcoded
    // fallback roster silently covered marksman and brawler, while mage/slicer/dronePilot had no
    // fallback entry and failed with "No player entity in training range" — which is exactly why
    // the failure only ever named those three heroes.
    args: ['--no-sandbox', '--disable-setuid-sandbox',
           '--use-gl=swiftshader', '--enable-unsafe-swiftshader']
  });
}

function delay(ms) {
  return new Promise(function(resolve) { setTimeout(resolve, ms); });
}

async function setupPage(browser, port) {
  var page = await browser.newPage();
  var collectedErrors = [];

  // Collect page errors
  // Pointer lock genuinely cannot work in headless Chrome (no real user gesture / document), so
  // requestPointerLock() always rejects here. This is an ENVIRONMENT artifact, not a product bug —
  // it only started surfacing once --enable-unsafe-swiftshader made WebGL actually initialise, so
  // the game gets far enough to ask for pointer lock at all. Suppressing environment noise is not
  // the same as guarding an assertion: nothing about the game under test is being skipped.
  function isHeadlessEnvNoise(text) {
    return text.indexOf('pointer lock') !== -1 || text.indexOf('WrongDocumentError') !== -1;
  }

  page.on('pageerror', function(err) {
    var msgText = err.message || String(err);
    if (isHeadlessEnvNoise(msgText)) return;
    collectedErrors.push({
      type: 'pageerror',
      message: msgText,
      stack: err.stack || ''
    });
  });

  // Collect console.error calls (skip network 404s — expected in headless mode for assets)
  page.on('console', function(msg) {
    if (msg.type() === 'error') {
      var text = msg.text();
      if (text.indexOf('Failed to load resource') !== -1) return;
      if (text.indexOf('404') !== -1 && text.indexOf('Not Found') !== -1) return;
      if (isHeadlessEnvNoise(text)) return;
      collectedErrors.push({
        type: 'console.error',
        message: text,
        stack: ''
      });
    }
  });

  await page.goto('http://localhost:' + port, { waitUntil: 'networkidle2', timeout: 15000 });

  // Wait for game scripts to load
  await page.waitForFunction('typeof window.startTrainingRange === "function"', { timeout: 8000 });

  // HARD PRECONDITION — wait for the hero roster.
  // The roster is fetched from the server and there is no hardcoded fallback any more (task 063:
  // the old one held 2 of 5 heroes with empty abilities and stale damage, and starting a mode
  // before the fetch landed SILENTLY produced the wrong hero — that is the intermittent
  // "No player entity in training range / hero=slicer|mage|dronePilot" failure, which only ever
  // named the three heroes the fallback was missing and got likelier under load).
  // Starting a mode before this resolves now throws, so this must be an assertion that FAILS on
  // timeout, never a guard that skips quietly.
  await page.waitForFunction('window.areHeroesLoaded && window.areHeroesLoaded()', { timeout: 10000 });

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

main();
