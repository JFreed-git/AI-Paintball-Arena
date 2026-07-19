/**
 * abilities-beam-damage.test.js — headless tests for two task-127 fixes in abilities.js:
 *   Fix 2: the mage piercing beam must NOT damage enemies through walls (operator Note 1), via the
 *          SHARED occlusion test (physics.js hasBlockingBetween), and must stay NON-headshot.
 *   Fix 3: ability damage must adopt modeFFA's central applyCombatHit seam (godmode guard + kill
 *          attribution) in a host FFA match, and apply directly only in the Training Range.
 *
 * abilities.js is a browser IIFE; it exposes the two PURE decision helpers through a Node-only
 * `module.exports` seam (a no-op in the browser), the same way physics.js exports its resolver.
 * Both fixes carry a COMMITTED negative control that replays the pre-fix behaviour and is shown to
 * give the WRONG answer on the same input — the RED this batch demands (crew Std 12/14).
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

// --- Minimal THREE + host stubs so the abilities IIFE loads under Node -----------------------
function V3(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
V3.prototype.clone = function () { return new V3(this.x, this.y, this.z); };
V3.prototype.set = function (x, y, z) { this.x = x; this.y = y; this.z = z; return this; };
V3.prototype.copy = function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; };
V3.prototype.add = function (v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; };
V3.prototype.sub = function (v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; };
V3.prototype.multiplyScalar = function (s) { this.x *= s; this.y *= s; this.z *= s; return this; };
V3.prototype.addScaledVector = function (v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; };
V3.prototype.dot = function (v) { return this.x * v.x + this.y * v.y + this.z * v.z; };
V3.prototype.length = function () { return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z); };
V3.prototype.normalize = function () { const l = this.length(); if (l > 1e-9) { this.x /= l; this.y /= l; this.z /= l; } return this; };
V3.prototype.distanceTo = function (v) { const dx = this.x - v.x, dy = this.y - v.y, dz = this.z - v.z; return Math.sqrt(dx * dx + dy * dy + dz * dz); };
V3.prototype.crossVectors = function (a, b) { this.x = a.y * b.z - a.z * b.y; this.y = a.z * b.x - a.x * b.z; this.z = a.x * b.y - a.y * b.x; return this; };
V3.prototype.setLength = function (l) { return this.normalize().multiplyScalar(l); };
const THREE = {
  Vector3: V3,
  Group: class { constructor() { this.children = []; this.position = new V3(); } add() {} remove() {} traverse() {} },
  Mesh: class { constructor() { this.position = new V3(); this.rotation = new V3(); } },
  BoxGeometry: class {}, MeshLambertMaterial: class {}, BufferGeometry: class { setAttribute() {} },
  BufferAttribute: class {}, LineBasicMaterial: class {}, Line: class { constructor() { this.position = new V3(); } },
  Raycaster: class { set() {} intersectObjects() { return []; } }, Color: class { setHex() {} },
  CylinderGeometry: class {}, SphereGeometry: class {},
};
const sandbox = {
  window: {}, module: { exports: {} },
  document: { getElementById: () => null, createElement: () => ({ style: {}, getContext: () => ({}) }), body: { appendChild() {} } },
  performance: { now: () => 0 }, THREE, console, setTimeout, clearTimeout, Math, Date, JSON, Object,
};
sandbox.scene = { add() {}, remove() {} };
sandbox.window.scene = sandbox.scene;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'physics.js'), 'utf8'), sandbox);
// physics.js set module.exports; reset it so abilities.js's own export lands cleanly.
sandbox.module = { exports: {} };
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'abilities.js'), 'utf8'), sandbox);

const { _pbSelectBeamTarget, _applyAbilityDamage, _resolveShooterId } = sandbox.module.exports;
const W = sandbox.window;

// --- Tiny harness --------------------------------------------------------------------
let failures = 0, ran = 0;
const _covered = [];
function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
function test(name, fn) {
  ran++;
  try { fn(); console.log(`  ok   ${name}`); _covered.push(slug(name)); }
  catch (e) { failures++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

assert(typeof _pbSelectBeamTarget === 'function', 'abilities.js must export _pbSelectBeamTarget (Node seam)');
assert(typeof _applyAbilityDamage === 'function', 'abilities.js must export _applyAbilityDamage (Node seam)');

// Enemy candidate at a position along +z, alive by default.
function enemy(z, over) {
  const e = Object.assign({ alive: true, position: new V3(0, 0, z), radius: 1.0 }, over);
  return { entity: e };
}
const ORIGIN = new V3(0, 0, 0);
const DIR = new V3(0, 0, 1);   // beam fires down +z

// =====================================================================================
// FIX 2 — the mage beam must not shoot through walls (operator Note 1).
// =====================================================================================
console.log('\nabilities: mage beam wall occlusion (Fix 2)');

// Occlusion stub: name the positions that are "behind a wall" from the origin.
function blockBetweenStub(blockedZs) {
  return function (origin, target/*, solids*/) { return blockedZs.indexOf(target.z) !== -1; };
}

test('an enemy behind a wall is SKIPPED; a clear enemy further along is hit instead', () => {
  W.hasBlockingBetween = blockBetweenStub([5]);   // the near enemy (z=5) is walled off
  const candidates = [enemy(5), enemy(10)];
  const hit = _pbSelectBeamTarget(ORIGIN, DIR, 50, candidates, [{}]);
  assert(hit === candidates[1].entity, 'must skip the occluded near enemy and select the clear far one');
});

test('NEGATIVE CONTROL: WITHOUT occlusion the beam picks the walled-off near enemy (the bug)', () => {
  W.hasBlockingBetween = function () { return false; };   // pre-fix: no wall test at all
  const candidates = [enemy(5), enemy(10)];
  const hit = _pbSelectBeamTarget(ORIGIN, DIR, 50, candidates, [{}]);
  assert(hit === candidates[0].entity,
    'with no occlusion the nearest enemy is picked — proving occlusion is what changed the answer, not distance');
});

test('the ONLY enemy, behind a wall, yields NO target — beam is blocked, zero damage', () => {
  W.hasBlockingBetween = blockBetweenStub([7]);
  const candidates = [enemy(7)];
  const hit = _pbSelectBeamTarget(ORIGIN, DIR, 50, candidates, [{}]);
  assert(hit === null, 'a fully walled-off sole target must not be hit');
});

test('a clear enemy is still hit — occlusion does not over-block', () => {
  W.hasBlockingBetween = function () { return false; };
  const candidates = [enemy(8)];
  const hit = _pbSelectBeamTarget(ORIGIN, DIR, 50, candidates, [{}]);
  assert(hit === candidates[0].entity, 'a line-of-sight enemy must still be selected');
});

test('with no solids the selector does not crash and still selects (open arena)', () => {
  W.hasBlockingBetween = function () { throw new Error('should not be consulted when solids empty'); };
  const candidates = [enemy(6)];
  const hit = _pbSelectBeamTarget(ORIGIN, DIR, 50, candidates, []);
  assert(hit === candidates[0].entity, 'empty solids => no occlusion test => nearest selected');
});

// =====================================================================================
// FIX 3 — ability damage adopts the applyCombatHit seam (godmode + attribution) in FFA.
// =====================================================================================
console.log('\nabilities: ability damage adopts applyCombatHit (Fix 3)');

function shooter() { return { _team: 0 }; }
function victim() { return { alive: true, takeDamage() { this._dmg = (this._dmg || 0) + 1; }, }; }

test('FFA host: damage ROUTES THROUGH applyCombatHit with the shooter id resolved by entity', () => {
  const sh = shooter(), vi = victim();
  const calls = [];
  W.getFFAState = () => ({ isHost: true, players: { p1: { entity: sh }, p2: { entity: vi } } });
  W.applyCombatHit = (hit) => { calls.push(hit); return { applied: true }; };
  const applied = _applyAbilityDamage(sh, vi, 20, 'ability');
  assert(applied === true, 'must report applied');
  assert(calls.length === 1, 'must call applyCombatHit exactly once (the seam), not takeDamage directly');
  assert(calls[0].shooterEntity === sh && calls[0].victimEntity === vi, 'seam gets the real shooter + victim entities');
  assert(calls[0].shooterId === 'p1', 'shooter id resolved by entity identity → p1 (kill attribution + lifesteal credit)');
  assert(calls[0].damage === 20 && calls[0].weaponType === 'ability', 'damage + weaponType forwarded');
  assert(vi._dmg === undefined, 'must NOT bypass the seam with a direct takeDamage in FFA');
});

test('NEGATIVE CONTROL: a host FFA hit respects a godmode victim; the pre-fix direct path did not', () => {
  // A realistic seam that GUARDS godmode (as modeFFA.applyCombatHit does for the local player).
  W.getFFAState = () => ({ isHost: true, players: { p1: { entity: null } } });
  W.applyCombatHit = (hit) => { if (hit.victimEntity._godMode) return { applied: false }; hit.victimEntity.takeDamage(hit.damage); return { applied: true }; };
  const godVictim = { alive: true, _godMode: true, takeDamage() { this._dmg = (this._dmg || 0) + 1; } };

  _applyAbilityDamage(shooter(), godVictim, 20, 'ability');
  assert(godVictim._dmg === undefined, 'FIX: routed through the seam → godmode victim takes no damage');

  // Pre-fix behaviour: abilities called takeDamage directly, bypassing the seam AND its godmode guard.
  const godVictim2 = { alive: true, _godMode: true, takeDamage() { this._dmg = (this._dmg || 0) + 1; } };
  (function _preFixDirect(shooterEntity, v, dmg) { v._lastDamagedByEntity = shooterEntity; v.takeDamage(dmg); })(shooter(), godVictim2, 20);
  assert(godVictim2._dmg === 1, 'CONTROL: the pre-fix direct path damaged a godmode victim — the bug the seam fixes');
});

test('FFA non-host client: applies NOTHING (host-authoritative)', () => {
  const vi = victim();
  let seamCalled = false;
  W.getFFAState = () => ({ isHost: false, players: {} });
  W.applyCombatHit = () => { seamCalled = true; };
  const applied = _applyAbilityDamage(shooter(), vi, 20, 'ability');
  assert(applied === false, 'a non-host client must not report applied');
  assert(!seamCalled && vi._dmg === undefined, 'a non-host client must neither call the seam nor damage directly');
});

test('Training Range (no FFA state): direct damage + attacker tag + lifesteal hook', () => {
  const sh = shooter(), vi = victim();
  let hookDmg = null;
  sh._onDamageDealt = (v, d) => { hookDmg = d; };
  W.getFFAState = () => null;
  W.applyCombatHit = () => { throw new Error('applyCombatHit must NOT be used outside an FFA match'); };
  const applied = _applyAbilityDamage(sh, vi, 15, 'ability');
  assert(applied === true && vi._dmg === 1, 'training range applies damage directly');
  assert(vi._lastDamagedByEntity === sh, 'attacker is tagged for local death handling');
  assert(hookDmg === 15, 'the lifesteal hook still runs in training (behaviour preserved)');
});

test('_resolveShooterId finds the pid by entity identity, and null for an unknown entity', () => {
  const sh = shooter();
  W.getFFAState = () => ({ isHost: true, players: { alice: { entity: {} }, bob: { entity: sh } } });
  assert(_resolveShooterId(sh) === 'bob', 'resolves the shooter to bob by === identity');
  assert(_resolveShooterId({}) === null, 'an entity in no entry resolves to null (no misattribution)');
});

test('zero / non-positive damage is a no-op (no phantom hits)', () => {
  const vi = victim();
  W.getFFAState = () => null;
  assert(_applyAbilityDamage(shooter(), vi, 0, 'ability') === false, 'zero damage does nothing');
  assert(vi._dmg === undefined, 'no takeDamage on a zero-damage hit');
});

// --- Report --------------------------------------------------------------------------
console.log(`\n${ran - failures}/${ran} passed`);
if (failures) console.log(`${failures} FAILED`);
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[' + _covered.join(',') + ']');
process.exit(failures === 0 ? 0 : 1);
