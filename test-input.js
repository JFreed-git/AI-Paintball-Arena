/**
 * test-input.js — Regression tests for the input/keymap layer (task 058)
 *
 * Pure Node, no browser: input.js's keymap + input-state logic is plain data manipulation,
 * so it can be tested without a DOM. Run: /opt/homebrew/bin/node test-input.js
 *
 * EVERY test here fails on the pre-058 code. That is the point — the task-041 review found
 * that `npm test` was green while the game was broken, so a test that has never failed is
 * not a test. Each case names the bug it pins.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* ── Minimal browser stubs: enough to evaluate input.js, nothing more ──
 *
 * srcOverride lets a test evaluate a TRANSFORMED input.js (e.g. wrapped in an IIFE) in the
 * same sandbox. Default: read the real file.
 */
function makeSandbox(srcOverride) {
  const store = {};
  const localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    _store: store
  };
  const noopEl = { addEventListener() {}, requestPointerLock() {} };
  const sandbox = {
    THREE: { Vector3: function (x, y, z) { this.x = x; this.y = y; this.z = z; this.copy = () => {}; this.set = () => {}; } },
    localStorage,
    // document CAPTURES its listeners, like window does. It used to swallow them
    // (addEventListener(){}), which is why no test could ever drive a real ESC keydown —
    // input.js registers keydown/keyup/pointerlockchange on `document`, not `window`.
    // A fixture that silently drops the events under test can only ever produce green.
    document: {
      _handlers: {},
      addEventListener(type, fn) { (this._handlers[type] = this._handlers[type] || []).push(fn); },
      removeEventListener() {},
      getElementById: () => null,
      pointerLockElement: null,
      hasFocus: () => true,
      visibilityState: 'visible'
    },
    console,
    performance: { now: () => 0 },
    renderer: { domElement: noopEl },
    // Capture the listeners input.js registers at load, so tests can drive the REAL key
    // path (the split-view postMessage bridge calls the same applyKeyDown/applyKeyUp the
    // DOM handlers do) instead of poking module internals.
    _handlers: {},
    addEventListener(type, fn) { (this._handlers[type] = this._handlers[type] || []).push(fn); },
    removeEventListener() {}
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  // Optional path arg lets us point the SAME tests at the pre-fix input.js and prove they
  // go red on it — a test that has never failed is not a test.
  const target = process.argv[2] || path.join(__dirname, 'input.js');
  const src = (srcOverride !== undefined) ? srcOverride : fs.readFileSync(target, 'utf8');
  vm.runInContext(src, sandbox, { filename: target });
  return sandbox;
}

let passed = 0, failed = 0;

/**
 * The COVERAGE line is DERIVED, never typed. A name lands in here only when its test has
 * actually run to completion — so a suite that dies early, or a check someone deletes, emits
 * a SHORTER list and 070's gate sees it. The line can under-claim; it can never over-claim.
 *
 * This is not a style preference. The typed version of this line was wrong for hours: it
 * declared 13 checks for a file containing 19, and I told another agent it was in this file
 * when it was only ever in a chat message. A declaration a human maintains is a copy of a
 * fact; only a derived one can go DOWN.
 */
const _covered = [];
function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }

function test(name, fn) {
  try {
    fn(makeSandbox());
    console.log('  \x1b[32mPASS\x1b[0m ' + name);
    passed++;
    _covered.push(slug(name));
  } catch (err) {
    console.log('  \x1b[31mFAIL\x1b[0m ' + name + '\n        ' + err.message);
    failed++;
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function eq(a, b, msg) { if (a !== b) throw new Error((msg || '') + ' — expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }

/**
 * Which key code is bound to an action right now. Deliberately scans the resolved keymap
 * itself rather than calling the new codesForAction() helper — otherwise these tests would
 * fail on the pre-fix code merely because a helper is missing, instead of demonstrating
 * the actual bug.
 */
function codeFor(w, heroId, action, value) {
  const map = w.resolveKeymap(heroId);
  for (const code of Object.keys(map)) {
    const b = map[code];
    if (!b || b.action !== action) continue;
    if (value !== undefined && b.value !== value) continue;
    if (value === undefined && b.value !== undefined) continue;
    return code;
  }
  return null;
}

console.log('\ninput.js — keymap + input-state regression tests (task 058)\n');

/* ── H1: the auto-swap used to silently unbind an action ── */
test('H1: rebinding Jump onto W SWAPS with Move Forward — neither ends up unbound', (w) => {
  // Exactly what the settings panel does on a conflict: swap victim first, then the target.
  w.setGlobalKeyBinding('Space', 'KeyW', 'moveZ', { value: 1 });   // Move Forward -> Space
  w.setGlobalKeyBinding('KeyW', 'Space', 'jump', { type: 'oneShot' }); // Jump -> W

  eq(codeFor(w, null, 'jump'), 'KeyW', 'Jump should be bound to W');
  // Pre-058 this returned null: the 2nd call nulled Space, clobbering the moveZ binding
  // the 1st call had just written, leaving Move Forward bound to NOTHING.
  eq(codeFor(w, null, 'moveZ', 1), 'Space', 'Move Forward must still be bound');
});

test('H1: after a swap, every default action still has exactly one key', (w) => {
  w.setGlobalKeyBinding('Space', 'KeyW', 'moveZ', { value: 1 });
  w.setGlobalKeyBinding('KeyW', 'Space', 'jump', { type: 'oneShot' });
  // Note the explicit value: moveZ+1 (forward) and moveZ-1 (back) are different bindings.
  // Asserting only "some moveZ exists" passes even when forward is unbound, because KeyS
  // still carries moveZ-1 — the bug hides behind the sloppy assertion.
  for (const [action, value] of [['moveZ', 1], ['moveZ', -1], ['moveX', 1], ['moveX', -1], ['jump', undefined]]) {
    assert(codeFor(w, null, action, value) !== null,
      action + (value !== undefined ? '(' + value + ')' : '') + ' ended up bound to NOTHING');
  }
});

/* ── M9: rebinding sprint left ShiftRight bound but invisible in the editor ── */
test('M9: rebinding Sprint releases BOTH default shift keys (no invisible orphan)', (w) => {
  w.setGlobalKeyBinding('KeyG', 'ShiftLeft', 'sprint', { type: 'toggle' });
  const map = w.resolveKeymap(null);
  const sprintKeys = Object.keys(map).filter((c) => map[c] && map[c].action === 'sprint');
  eq(sprintKeys.join(','), 'KeyG', 'sprint should be bound to KeyG and nothing else');
  assert(!map.ShiftRight, 'ShiftRight is STILL secretly bound to sprint, invisible in the editor');
});

/* ── M1: corrupt localStorage used to crash the game ── */
test('M1: corrupt keymap_global degrades to defaults instead of throwing', (w) => {
  for (const bad of ['null', '[1,2]', '"x"', '5', '{]']) {
    w.localStorage.setItem('keymap_global', bad);
    let map;
    // Pre-058, the stored string "null" parsed to null and Object.keys(null) threw a
    // TypeError here, taking down hero select and the settings menu.
    map = w.resolveKeymap(null); // must not throw
    eq(map.KeyW && map.KeyW.action, 'moveZ', 'defaults should survive corrupt storage: ' + bad);
  }
});

/* ── Sparse-delta contract: a null delta means "remove this default key" ── */
test('sparse delta: null means remove; deltas stay sparse (not a full keymap dump)', (w) => {
  w.setGlobalKeyBinding('KeyG', 'ShiftLeft', 'sprint', { type: 'toggle' });
  const raw = JSON.parse(w.localStorage.getItem('keymap_global'));
  const keys = Object.keys(raw);
  assert(keys.length < 6, 'delta must stay sparse, got ' + keys.length + ' keys: ' + keys.join(','));
  eq(raw.ShiftLeft, null, 'removed default should be stored as null');
});

/* ── Three-tier resolution: hero overrides layer on top of global ── */
test('three-tier: hero delta overrides global, global overrides defaults', (w) => {
  w.setGlobalKeyBinding('KeyG', 'ShiftLeft', 'sprint', { type: 'toggle' });
  w.setHeroKeyBinding('marksman', 'KeyB', 'KeyG', 'sprint', { type: 'toggle' });
  eq(codeFor(w, null, 'sprint'), 'KeyG', 'global tier should see KeyG');
  eq(codeFor(w, 'marksman', 'sprint'), 'KeyB', 'hero tier should override to KeyB');
});

/* ── H12 / stuck keys: resetInputState must zero EVERYTHING ── */
test('H12: resetInputState zeroes every field, including the one-shots', (w) => {
  press(w, 'KeyW');       // latch an axis
  press(w, 'ShiftLeft');  // latch a toggle
  press(w, 'Space');      // latch a one-shot
  w.resetInputState();
  const s = w.getInputState();
  for (const k of Object.keys(s)) {
    assert(s[k] === false || s[k] === 0, 'field ' + k + ' not reset (got ' + s[k] + ')');
  }
});

/* ── H3: a key HELD when an overlay opens must not keep driving the player ──
 *
 * These drive the overlay through setGameplayInputBlocked() — the SAME call menuNavigation.js
 * makes on open/close (057) — rather than poking isSettingsOpen directly. That distinction
 * matters: an earlier version poked the flag, which skipped the block's resetInputState()
 * flush, and so the test "proved" that held input RESUMES when the overlay closes. It does
 * not, and it must not: the flush is what stops a key held at open-time from latching.
 * Flush and resume are mutually exclusive. Poking the flag tested a system that doesn't exist.
 */
test('H3: a key held BEFORE the settings overlay opens stops driving the player', (w) => {
  press(w, 'KeyW');
  eq(w.getInputState().moveZ, 1, 'precondition: W held in a live match drives moveZ');

  // The overlay opens while W is still physically down. The keydown gate cannot help here —
  // the press already happened — so the tick must not be handed the stale input.
  w.setGameplayInputBlocked('settings', true);
  w.isSettingsOpen = () => true;

  eq(w.isGameplayInputLive(), false, 'input must not be live while settings is open');
  eq(w.getInputState().moveZ, 0, 'player kept walking with the settings menu open');
  eq(w.getInputState().fireDown, false, 'player kept firing with the settings menu open');

  // Closing it does NOT hand back the stale hold: opening flushed it. The player has to
  // press W again. This is the anti-latch guarantee, and it is the whole point.
  w.setGameplayInputBlocked('settings', false);
  w.isSettingsOpen = () => false;
  eq(w.getInputState().moveZ, 0, 'a key held across an overlay must NOT latch back on');
});

test('H3: a one-shot armed before an overlay opens is flushed, not queued up', (w) => {
  // PRECONDITION, and it is load-bearing: both assertions below are "ability1 is false",
  // which is ALSO what you get if the press never armed anything. Without this, an unbound
  // Q or a dead handler makes this test pass while exercising nothing at all.
  // (INPUT_STATE is script-scoped, not a property of the global object, so it cannot be read
  // from here — the arming is proved through the public API instead. Reading it CONSUMES the
  // one-shot, hence the second press to re-arm.)
  press(w, 'KeyQ');
  eq(w.getInputState().ability1, true, 'precondition: pressing Q must arm ability1');

  press(w, 'KeyQ');           // re-arm; the overlay opens with the one-shot pending
  w.setGameplayInputBlocked('settings', true);
  w.isSettingsOpen = () => true;
  eq(w.getInputState().ability1, false, 'ability must not fire while settings is open');

  w.setGameplayInputBlocked('settings', false);
  w.isSettingsOpen = () => false;
  eq(w.getInputState().ability1, false, 'a queued ability must not fire the instant the menu closes');
});

/* ── The cross-file export contract (the 052 pattern: my helper, someone else's call site) ──
 *
 * menuNavigation.js and heroSelectUI.js call these as window.*, every one behind a
 * `typeof window.foo === 'function'` guard. input.js is the project's only non-IIFE file, so
 * a top-level function declaration lands on window BY ACCIDENT. If this file is ever wrapped
 * — the project's own stated convention — the implicit globals vanish, the typeof guards
 * shrug, and the settings overlay silently stops blocking input. No throw. No red test.
 * This test is the tripwire: it fails unless the name is assigned to window explicitly.
 */
test('exports: the cross-file singletons survive an IIFE wrap (explicit, not leaked)', () => {
  const src = fs.readFileSync(process.argv[2] || path.join(__dirname, 'input.js'), 'utf8');
  const wrapped = makeSandbox('(function(){\n' + src + '\n})();');
  for (const name of ['isGameplayInputLive', 'resetInputState', 'setGameplayInputBlocked', 'requestGameplayPointerLock', 'getKeyLabelForAction']) {
    eq(typeof wrapped[name], 'function',
      'window.' + name + ' is an IMPLICIT global — it only exists because input.js is not an IIFE. ' +
      'Its callers live in other files and guard with typeof, so this breaks SILENTLY. Assign it explicitly.');
  }
});

/** Put the sandbox in a live match, so isGameplayInputLive() is true. */
function startMatch(w) {
  w.trainingRangeActive = true;
  w._splitViewMode = true; // lets us drive keys via the postMessage bridge
}

/**
 * Drive a real key press through the split-view bridge (same applyKeyDown the DOM uses).
 *
 * The fixture check is deliberate and must stay a HARD failure, never a quiet skip. If
 * input.js stops registering its message listener, `(handlers || [])` would loop over
 * nothing and every press() would become a silent no-op — leaving the assertions to fail
 * with a baffling "expected 1, got 0" instead of naming the real problem. A test that can
 * quietly become incapable of failing is the exact disease this whole batch exists to kill.
 */
function press(w, code) {
  startMatch(w);
  const handlers = w._handlers.message;
  if (!handlers || !handlers.length) {
    throw new Error('FIXTURE UNREACHABLE: input.js registered no "message" listener, so no key can be driven. Fix the harness — do not skip.');
  }
  for (const fn of handlers) fn({ data: { type: 'svKeyDown', code } });
}

test('H12: rebinding a key WHILE IT IS HELD cannot latch the action on forever', (w) => {
  press(w, 'KeyW');                 // hold forward
  press(w, 'ShiftLeft');            // hold sprint
  eq(w.getInputState().moveZ, 1, 'precondition: W is held, so moveZ should be 1');
  eq(w.getInputState().sprint, true, 'precondition: Shift is held, so sprint should be true');

  // Swap the keymap while both are still physically down. Pre-058 this cleared the held-key
  // set but NOT INPUT_STATE, so the eventual key-up matched no binding and the player kept
  // sprinting forward forever.
  w.applyResolvedKeymap('marksman');

  const s = w.getInputState();
  eq(s.moveZ, 0, 'moveZ latched ON after a keymap swap — player walks forever');
  eq(s.sprint, false, 'sprint latched ON after a keymap swap');
});

/* ── H8: key labels must track the live keymap, not a hardcoded default ── */
test('H8: getKeyLabelForAction follows a rebind (the HUD stops lying)', (w) => {
  eq(w.getKeyLabelForAction('ability1'), 'Q', 'default ability1 label');
  w.setGlobalKeyBinding('KeyZ', 'KeyQ', 'ability1', { type: 'oneShot' });
  w.applyResolvedKeymap(null);
  // Pre-058 the HUD printed a hardcoded 'Q' here and told the player to press a dead key.
  eq(w.getKeyLabelForAction('ability1'), 'Z', 'label must follow the rebind');
});

/* ── [1] REVIEW ROUND 2: the re-rebind ghost key. THE HEADLINE FEATURE.
 *
 * The old suite missed this because it rebound sprint at the GLOBAL tier and then at the
 * HERO tier — two different `overrides` objects, so `if (overrides[code]) continue` never
 * fired. A SAME-TIER double rebind is what exposes it: the first custom code is already in
 * this tier's delta, the guard sees it as truthy, skips releasing it, and the OLD KEY KEEPS
 * WORKING. The editor shows the new key; the ghost still fires the ability.
 */
test('[1] re-rebinding at the SAME tier releases the old custom key (no ghost)', (w) => {
  w.setGlobalKeyBinding('KeyG', 'ShiftLeft', 'sprint', { type: 'toggle' });
  eq(codeFor(w, null, 'sprint'), 'KeyG', 'precondition: sprint is on G after the first rebind');

  w.setGlobalKeyBinding('KeyH', 'KeyG', 'sprint', { type: 'toggle' });

  const map = w.resolveKeymap(null);
  const sprintKeys = Object.keys(map).filter((c) => map[c] && map[c].action === 'sprint');
  eq(sprintKeys.join(','), 'KeyH', 'sprint must be on KeyH and NOTHING else — KeyG is a ghost');
  assert(!map.KeyG, 'KeyG STILL fires sprint: the rebind looked like it failed while a ghost key works');
});

test('[1] the same-tier re-rebind leaves no dead entry in the delta', (w) => {
  w.setGlobalKeyBinding('KeyG', 'ShiftLeft', 'sprint', { type: 'toggle' });
  w.setGlobalKeyBinding('KeyH', 'KeyG', 'sprint', { type: 'toggle' });
  const raw = JSON.parse(w.localStorage.getItem('keymap_global'));
  assert(!('KeyG' in raw) || raw.KeyG === null, 'KeyG must be dropped or masked, not left bound');
  eq(raw.KeyH.action, 'sprint', 'KeyH is the live binding');
});

/* ── [3] REVIEW ROUND 2: ESC must not open Settings ON TOP of hero select.
 *
 * Hero select RELEASES pointer lock when it opens (heroSelectUI.js), so the pointerlockchange
 * path — which is where the guards used to live — never runs there. The keydown path is the
 * ONLY path, and it called handleEscapeRequest with no hero-select guard at all. Result, every
 * FFA round: ESC on the hero grid opens Settings over it, and Resume grabs pointer lock so the
 * player can no longer click a hero card. The guards belonged in the OWNER, not in one caller.
 */
function pressEscape(w) {
  // input.js registers its keydown listener inside bindPlayerControls(renderer), which the
  // sandbox has to call — nothing binds at load. (The FIXTURE UNREACHABLE guard below caught
  // exactly that: the first version of this test drove an ESC into a document that had no
  // listener at all, and the guard refused to let it pass silently.)
  if (!w._escBound) {
    if (typeof w.bindPlayerControls !== 'function') {
      throw new Error('FIXTURE UNREACHABLE: bindPlayerControls is not reachable, so no key listener can be registered. Fix the harness — do not skip.');
    }
    w.bindPlayerControls(w.renderer);
    w._escBound = true;
  }
  const handlers = (w.document && w.document._handlers && w.document._handlers.keydown) || w._handlers.keydown;
  if (!handlers || !handlers.length) {
    throw new Error('FIXTURE UNREACHABLE: no keydown listener registered, so ESC cannot be driven. Fix the harness — do not skip.');
  }
  for (const fn of handlers) fn({ key: 'Escape', code: 'Escape', preventDefault() {}, repeat: false });
}

test('[3] ESC on the FFA hero-select grid must NOT open the settings overlay', (w) => {
  let toggled = 0;
  w.toggleSettingsOverlay = () => { toggled++; };
  w.isSettingsOpen = () => false;

  w.ffaActive = true;
  w._heroSelectOpen = false;
  pressEscape(w);
  eq(toggled, 1, 'precondition: ESC in a live match DOES open settings');

  w._heroSelectOpen = true;          // the pre-round hero grid is up
  pressEscape(w);
  eq(toggled, 1, 'ESC opened Settings ON TOP of hero select — Resume then steals pointer lock and the player cannot click a hero card');
});

test('[3] ESC is also refused during a round transition and with the dev console open', (w) => {
  let toggled = 0;
  w.toggleSettingsOverlay = () => { toggled++; };
  w.isSettingsOpen = () => false;
  w.ffaActive = true;

  w._roundTransition = true;
  pressEscape(w);
  eq(toggled, 0, 'ESC must not open settings mid round-transition');

  w._roundTransition = false;
  w.devConsoleOpen = true;
  pressEscape(w);
  eq(toggled, 0, 'ESC must not open settings over the dev console');
});

test('H8: an unbound action reports "--" rather than a phantom default', (w) => {
  const map = w.resolveKeymap(null);
  // Positive control: a function stubbed to ALWAYS return '--' would satisfy the assertion
  // below. Pin a real label first, so '--' means "unbound" and not "the lookup is dead".
  eq(w.getKeyLabelForAction('jump'), 'Space', 'control: a BOUND action must return its real label');
  eq(w.getKeyLabelForAction('nonexistentAction'), '--', 'unbound action should read --');
  assert(map, 'keymap resolved');
});

/* ── Reset restores defaults ── */
test('resetGlobalKeymap restores the shipped defaults', (w) => {
  w.setGlobalKeyBinding('KeyG', 'ShiftLeft', 'sprint', { type: 'toggle' });
  eq(codeFor(w, null, 'sprint'), 'KeyG', 'rebound');
  w.resetGlobalKeymap();
  eq(codeFor(w, null, 'sprint'), 'ShiftLeft', 'defaults should come back');
});

/* ── Dead legacy API must be gone (it corrupted the delta format) ── */
test('the format-corrupting legacy keymap API is gone', (w) => {
  for (const dead of ['setKeyBinding', 'resetKeymap', 'loadKeymapForHero', 'saveKeymapForHero', 'getDefaultKeymap']) {
    assert(typeof w[dead] === 'undefined', 'window.' + dead + ' should have been deleted');
  }
  assert(typeof w.getKeymap === 'function', 'getKeymap is still used by menuNavigation and must stay');
});

console.log('\n' + (failed === 0
  ? '\x1b[32m' + passed + ' passed, 0 failed\x1b[0m\n'
  : '\x1b[31m' + failed + ' FAILED\x1b[0m, ' + passed + ' passed\n'));

/**
 * COVERAGE (070 aggregator format). Printed AFTER the verdict, never at startup — a declaration
 * emitted before the work is a promise, not a measurement.
 *
 * MODES / ROLES / HEROES / MAPS are EMPTY BY CONSTRUCTION, and that is the honest answer, not
 * modesty: this is a tier-1 net. It runs input.js under `vm` in a fake DOM. It boots no mode,
 * instantiates no hero, loads no map and never locks a pointer. An over-claiming COVERAGE line
 * would make that blind spot INVISIBLE rather than merely unmeasured.
 *
 * If this net ever drives a real mode, these must become derived too — collect them where the
 * run learns them, exactly as NET is collected in test().
 */
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + _covered.join(',') + ']');

process.exit(failed === 0 ? 0 : 1);
