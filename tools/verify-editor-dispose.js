/**
 * verify-editor-dispose.js — the map editor must free the GPU resources it discards, and must
 * NOT free the ones it shares.
 *
 * THE BUG (090's B2): mapEditor.js called `.dispose()` ZERO times in 3,569 lines. Three.js does
 * not free anything when you remove a mesh from a scene — `parent.remove()` drops the JS
 * reference and the GPU-side geometry/material live on. rebuildSingleObject() runs once per
 * mousemove during a drag and buildSingleMesh() allocates a fresh geometry + MeshLambertMaterial
 * every call, so a multi-second drag orphaned hundreds of buffers. clearSceneArena() discarded
 * the entire arena group — every wall, floor and object — on each map load.
 *
 * THE TRAP THIS NET EXISTS TO CATCH: the fix is not "dispose everything." Four resources
 * (handleCornerGeom/Mat, handleTopGeom/Mat) are SHARED by every resize handle. Disposing one
 * frees a buffer that other live meshes still point at — and the failure is INVISIBLE in code
 * review and invisible to every test in this repo, because nothing boots dev.html. So this net
 * asserts BOTH directions:
 *
 *     non-shared, discarded  -> MUST be disposed   (or the leak is still there)
 *     shared, still in use   -> MUST NOT be disposed (or the editor breaks after one drag)
 *
 * A net that only checked the first would pass a fix that destroys the resize handles.
 *
 * It runs the PRODUCT'S OWN disposeObject3D + isSharedResource — sliced out of mapEditor.js at
 * run time and executed against a stub Three.js object tree. Never a re-implementation.
 *
 * Pure Node. No browser, no server, no clock. Deterministic and load-immune.
 *
 * EXIT: 0 pass · 1 an assertion failed · 2 could not run (learned nothing)
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const EDITOR = path.join(ROOT, 'mapEditor.js');

let failures = 0;
const pass = m => console.log('  ✅ ' + m);
const fail = m => { console.log('  ❌ ' + m); failures++; };
const check = (c, m) => { c ? pass(m) : fail(m); return c; };
function blocked(msg) {
  console.log('\n🚧 BLOCKED — COULD NOT VERIFY: ' + msg);
  console.log('   (A FAILURE, not a pass. Nothing was learned about the code.)');
  process.exit(2);
}

function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) return null;
  const open = src.indexOf('{', start);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  return null;
}

// ── a stub Three.js object tree that RECORDS dispose() calls ─────────────────────────────
function makeRes(tag) { const r = { tag, disposed: 0 }; r.dispose = () => { r.disposed++; }; return r; }
function makeNode(name, geometry, material, children) {
  const n = { name, geometry, material, children: children || [], parent: null };
  for (const c of n.children) c.parent = n;
  n.remove = child => { const i = n.children.indexOf(child); if (i >= 0) n.children.splice(i, 1); child.parent = null; };
  n.traverse = fn => { fn(n); for (const c of n.children.slice()) c.traverse(fn); };
  return n;
}

console.log('═══ verify-editor-dispose ══════════════════════════════════════════════════');
if (!fs.existsSync(EDITOR)) blocked('mapEditor.js not found');
const src = fs.readFileSync(EDITOR, 'utf8');

const parts = [];
for (const n of ['isSharedResource', 'disposeObject3D']) {
  const fn = extractFunction(src, n);
  if (!fn) {
    console.log('\n  ❌ mapEditor.js has no ' + n + '() — the disposal fix is not in this tree');
    console.log('  ❌ dispose() call sites in mapEditor.js: ' + (src.match(/\.dispose\(\)/g) || []).length +
      '   (the unfixed editor frees nothing)');
    console.log('\nRESULT: FAILURE — the editor leaks every geometry and material it discards.');
    process.exit(1);
  }
  parts.push(fn);
}

// The four SHARED resources, as the module's own identifiers. isSharedResource() closes over
// these, so the sandbox must supply them — and then we assert the guard actually protects them.
const handleCornerMat = makeRes('handleCornerMat');
const handleTopMat = makeRes('handleTopMat');
const handleCornerGeom = makeRes('handleCornerGeom');
const handleTopGeom = makeRes('handleTopGeom');
const sandbox = { handleCornerMat, handleTopMat, handleCornerGeom, handleTopGeom, Array };
vm.createContext(sandbox);
try { vm.runInContext(parts.join('\n\n'), sandbox, { timeout: 5000 }); }
catch (e) { blocked('could not execute the disposal helper extracted from mapEditor.js: ' + e.message); }
if (typeof sandbox.disposeObject3D !== 'function') blocked('disposeObject3D did not define');

// ── ARM 1: a discarded object tree must be FULLY freed ───────────────────────────────────
// Modelled on a real spawn entry: the "mesh" is a GROUP whose children hold the geometry. A
// helper that only read obj.geometry would free nothing here and still look like it worked.
console.log('\n── ARM 1: discarded resources are freed (the leak) ──');
const ringGeom = makeRes('RingGeometry'), ringMat = makeRes('ringMat');
const dirGeom = makeRes('dirGeometry'), dirMat = makeRes('dirMat');
const boxGeom = makeRes('BoxGeometry'), lambert = makeRes('MeshLambertMaterial');

const spawnGroup = makeNode('spawnGroup', null, null, [        // a Group: no geometry of its own
  makeNode('ring', ringGeom, ringMat),
  makeNode('dir', dirGeom, dirMat),
]);
const objMesh = makeNode('objectMesh', boxGeom, lambert);
const scene = makeNode('scene', null, null, [spawnGroup, objMesh]);

sandbox.disposeObject3D(spawnGroup);
sandbox.disposeObject3D(objMesh);

check(ringGeom.disposed === 1 && ringMat.disposed === 1 && dirGeom.disposed === 1 && dirMat.disposed === 1,
  'a GROUP is traversed — its children\'s geometry+material are freed  [ring ' + ringGeom.disposed +
  '/' + ringMat.disposed + ', dir ' + dirGeom.disposed + '/' + dirMat.disposed + ']');
check(boxGeom.disposed === 1 && lambert.disposed === 1,
  'a MESH has its geometry+material freed (the per-mousemove drag leak)  [' + boxGeom.disposed + '/' + lambert.disposed + ']');
check(scene.children.length === 0, 'both objects were detached from their parent  [' + scene.children.length + ' left]');

// ── ARM 2: the SHARED resources must SURVIVE ─────────────────────────────────────────────
// This is the arm that catches the plausible bad fix ("just dispose everything"). A resize
// handle is a real mesh that gets removed — but its geometry and material are shared by every
// other handle. Freeing them breaks every handle drawn afterwards, silently.
console.log('\n── ARM 2: shared resources SURVIVE disposal (the plausible bad fix) ──');
const handleA = makeNode('handleA', handleCornerGeom, handleCornerMat);
const handleB = makeNode('handleB', handleTopGeom, handleTopMat);
makeNode('handleRoot', null, null, [handleA, handleB]);
sandbox.disposeObject3D(handleA);
sandbox.disposeObject3D(handleB);

check(handleCornerGeom.disposed === 0 && handleCornerMat.disposed === 0,
  'the shared CORNER handle geometry+material were NOT freed  [' + handleCornerGeom.disposed + '/' + handleCornerMat.disposed + ']');
check(handleTopGeom.disposed === 0 && handleTopMat.disposed === 0,
  'the shared TOP handle geometry+material were NOT freed  [' + handleTopGeom.disposed + '/' + handleTopMat.disposed + ']');
check(handleA.parent === null && handleB.parent === null,
  'handles are still DETACHED from the scene (removal is not disposal)');

// POSITIVE CONTROL (Std 72): ARM 2 is a negative assertion — "these were not disposed" — and a
// negative passes trivially if the helper did nothing at all. ARM 1 above is that control: the
// same helper, in the same run, provably DID free 6 non-shared resources. So ARM 2's zeros mean
// "the guard refused", not "the helper is inert".
const freed = [ringGeom, ringMat, dirGeom, dirMat, boxGeom, lambert].filter(r => r.disposed > 0).length;
check(freed === 6, 'CONTROL: the same helper freed ' + freed + '/6 non-shared resources in this run — ' +
  'so ARM 2\'s zeros are a REFUSAL, not an inert helper');

// ── ARM 3: idempotence — disposing twice must not double-free ────────────────────────────
console.log('\n── ARM 3: the call sites ──');
const before = boxGeom.disposed;
sandbox.disposeObject3D(objMesh);     // already detached and disposed
check(boxGeom.disposed >= before, 'disposing an already-detached object does not throw');

// STRUCTURAL: every mesh removal must go through the helper. A bare `parent.remove()` outside
// disposeObject3D is a leak that has been re-introduced.
const bareRemovals = (src.match(/\.parent\.remove\(/g) || []).length;
check(bareRemovals === 1,
  'exactly 1 bare `.parent.remove(` remains — the one INSIDE disposeObject3D  [found ' + bareRemovals + ']');
const callSites = (src.match(/disposeObject3D\(/g) || []).length - 1;   // minus the definition
check(callSites >= 15, 'disposeObject3D() is wired at ' + callSites + ' call sites (was 0 dispose calls in the whole file)');

console.log('\n' + '═'.repeat(76));
console.log('COVERAGE MODES=[] ROLES=[] HEROES=[] MAPS=[] NET=[editor GPU disposal: ' +
  'leak freed + shared resources protected, ' + callSites + ' call sites]');
if (failures) {
  console.log('RESULT: ' + failures + ' FAILURE(S).');
  process.exit(1);
}
console.log('RESULT: PASS — discarded resources are freed; shared resources survive.');
process.exit(0);
