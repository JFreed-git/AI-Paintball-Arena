/**
 * mapEditor.js — In-game 3D map editor
 *
 * EXPORTS (window):
 *   editorActive — boolean flag
 *
 * DEPENDENCIES: Three.js, mapFormat.js
 *
 * FEATURES:
 *   - 7 shape types: box, cylinder, sphere, ramp, wedge, lshape, arch
 *   - Mirror modes: off, z, x, quad (4-way)
 *   - Flexible spawn points (array-based, team assignment)
 *   - Copy/paste (Ctrl+C/V), multi-select (Shift+click, Ctrl+A)
 *   - Independent color on mirror/quad clones
 *   - Arena boundary visualization
 */

(function () {
  var editorActive = false;
  var editorScene, editorCamera, editorRenderer;
  var mapData = null;
  var editorObjects = []; // { mesh, data (ref into mapData.objects) }
  var selectedObj = null; // convenience: selectedObjects[0] or null
  var selectedObjects = []; // multi-select entries
  var boxHelpers = []; // one outline per selected object
  var currentTool = 'select';
  var arena = null;

  // Spawns (flexible array)
  var spawnEntries = []; // { mesh, data (ref into mapData.spawns[i]) }
  var selectedSpawnEntry = null;
  var _nextSpawnId = 1;
  // task-091 (B4): these were assigned with no `var` in recalcNextSpawnMirrorIds(),
  // which in non-strict code created implicit window globals and broke this module's
  // IIFE isolation. Declared here; recalcNextSpawnMirrorIds() still seeds them.
  var _nextSpawnMirrorPairId = 1;
  var _nextSpawnQuadGroupId = 1;

  // Training targets
  var targetEntries = [];       // { mesh, data }
  var selectedTargetEntry = null;
  var _nextTargetId = 1;

  // Training bots
  var botEntries = [];          // { mesh, data, waypointMeshes[], pathLine }
  var selectedBotEntry = null;
  var selectedWaypointIndex = -1; // -1 = bot body, >= 0 = waypoint
  var _nextBotId = 1;

  // Clipboard
  var clipboard = null; // array of cloned object data
  // task-091 (D2): 'object' | 'spawn' — pasteClipboard routes by this so a copied
  // spawn re-IDs into the spawn arrays instead of being pasted as geometry.
  var clipboardKind = null;

  // Mirror symmetry: 'off', 'z', 'x', 'quad'
  var mirrorMode = 'z';
  var mirrorLines = []; // array of Line objects
  var isDragging = false;
  var dragStart = new THREE.Vector2();
  var dragObjStart = new THREE.Vector3();
  var dragGroundStart = new THREE.Vector3();
  // For multi-select drag: array of {entry, startX, startZ}
  var multiDragStarts = [];
  var raycaster = new THREE.Raycaster();
  var mouse = new THREE.Vector2();
  var _nextId = 1;

  // Mirror pair IDs
  var _nextMirrorPairId = 1;

  // Quad group IDs
  var _nextQuadGroupId = 1;

  // Boundary outline
  var boundaryOutline = null;
  var boundaryPosts = [];

  // Resize handles
  var resizeHandles = [];
  var isResizing = false;
  var resizeHandle = null;
  var resizeStartPoint = new THREE.Vector3();
  var resizeStartSize = null;
  var resizeStartRadius = 0;
  var resizeStartHeight = 0;
  var resizePlane = new THREE.Plane();
  var resizeFixedWorld = new THREE.Vector3();
  var resizeSignX = 0;
  var resizeSignZ = 0;
  var handleCornerMat = new THREE.MeshBasicMaterial({ color: 0xff8800, depthTest: false, transparent: true, opacity: 0.85 });
  var handleTopMat = new THREE.MeshBasicMaterial({ color: 0x00ccff, depthTest: false, transparent: true, opacity: 0.85 });
  var handleCornerGeom = new THREE.BoxGeometry(0.45, 0.45, 0.45);
  var handleTopGeom = new THREE.SphereGeometry(0.3, 12, 8);

  // Fly camera state
  var flyMode = false;
  var flyYaw = 0;
  var flyPitch = -0.3;
  var flyKeys = { w: false, a: false, s: false, d: false, space: false, shift: false };
  var flySpeed = 0.4;

  // Player walk mode
  var playerMode = false;
  var savedSpectatorPos = null;
  var savedSpectatorYaw = 0;
  var savedSpectatorPitch = 0;
  var playerYaw = 0;
  var playerPitch = 0;
  var playerKeys = { w: false, a: false, s: false, d: false, shift: false, jump: false };
  var playerPos = new THREE.Vector3();
  // task-129: the walk preview is a REAL player body driven by the engine's own mover
  // (window.updateFullPhysics) — same radius (window.PLAYER_RADIUS), same 3D resolver,
  // ramps/steps/falls/head-clearance and all. It used to hand-roll movement + a legacy
  // r=0.3 2D push-out, so authors could stand 0.2 closer to every wall than a real 0.5
  // player and shipped spawns a real player could not occupy. See stepPlayerWalk().
  var walkBody = null;

  // Undo/redo
  var undoStack = [];
  var redoStack = [];
  var MAX_UNDO = 50;

  // UI refs
  var editorUI, toolbar, propsPanel, settingsPanel, loadPanel, statusBar;
  var toolLabel, objCount;

  // Shape display names
  var SHAPE_NAMES = {
    box: 'Box', cylinder: 'Cylinder', sphere: 'Sphere',
    ramp: 'Ramp', wedge: 'Wedge', lshape: 'L-Shape', arch: 'Arch'
  };

  // Spawn team colors come from the ONE owner (teamColors.js, window.getTeamColor), the
  // same source as the in-game spawn rings — so an editor marker matches the ring the
  // player will stand on. Teamless (team 0) keeps the local gold marker.
  var GOLD_SPAWN = 0xffd700; // teamless spawn marker — a spawn convention, not a team color
  var SPAWN_ARROW_LEN = 2.6;      // shaft length of the facing arrow
  var SPAWN_FACING_SNAP = 5;      // degrees; hold Shift while turning for 45
  var isRotatingSpawn = false;
  // task-091 (B1): a plain select-click used to pushUndo(), so the 50-deep undo
  // stack filled with no-op selection snapshots and Ctrl+Z read as "broken". We now
  // snapshot on the FIRST move of a drag/turn instead. Reset on mouseup.
  var _dragUndoPushed = false;
  // task-091 (D1): true once the map has unsaved edits (set in pushUndo, cleared on
  // save/load/new). Gates the Exit-button confirm so one click can't bin an hour's work.
  var _dirty = false;
  var SPAWN_MODES = ['ffa', 'tdm', 'ctf'];
  var _currentSpawnMode = 'ffa';

  // Snap settings
  var gridSnap = true;
  var edgeSnap = true;

  function snapToGrid(val) {
    return gridSnap ? Math.round(val * 2) / 2 : val;
  }

  function applyEdgeSnap(proposedX, proposedZ, draggedEntries) {
    if (!edgeSnap) return [proposedX, proposedZ];
    var threshold = 0.75;
    var bestSnapX = proposedX, bestSnapZ = proposedZ;
    var bestDx = threshold, bestDz = threshold;

    // Build set of excluded IDs (objects being dragged)
    var exclude = {};
    for (var d = 0; d < draggedEntries.length; d++) {
      exclude[draggedEntries[d].data.id] = true;
    }

    // Get dragged object bounds from first entry
    var refEntry = draggedEntries[0];
    var bbox = new THREE.Box3().setFromObject(refEntry.mesh);
    var curX = refEntry.data.position[0];
    var curZ = refEntry.data.position[2];
    var halfW = (bbox.max.x - bbox.min.x) / 2;
    var halfD = (bbox.max.z - bbox.min.z) / 2;

    var propMinX = proposedX - halfW, propMaxX = proposedX + halfW;
    var propMinZ = proposedZ - halfD, propMaxZ = proposedZ + halfD;

    for (var i = 0; i < editorObjects.length; i++) {
      var other = editorObjects[i];
      if (exclude[other.data.id]) continue;
      var ob = new THREE.Box3().setFromObject(other.mesh);

      // X-axis edge checks: left-to-right, right-to-left, left-to-left, right-to-right
      var xDiffs = [ob.max.x - propMinX, ob.min.x - propMaxX, ob.min.x - propMinX, ob.max.x - propMaxX];
      for (var xi = 0; xi < xDiffs.length; xi++) {
        if (Math.abs(xDiffs[xi]) < bestDx) { bestDx = Math.abs(xDiffs[xi]); bestSnapX = proposedX + xDiffs[xi]; }
      }

      // Z-axis edge checks
      var zDiffs = [ob.max.z - propMinZ, ob.min.z - propMaxZ, ob.min.z - propMinZ, ob.max.z - propMaxZ];
      for (var zi = 0; zi < zDiffs.length; zi++) {
        if (Math.abs(zDiffs[zi]) < bestDz) { bestDz = Math.abs(zDiffs[zi]); bestSnapZ = proposedZ + zDiffs[zi]; }
      }
    }

    return [bestSnapX, bestSnapZ];
  }

  function toggleGridSnap() {
    gridSnap = !gridSnap;
    updateSnapButton();
    updateStatusBar();
  }

  function toggleEdgeSnap() {
    edgeSnap = !edgeSnap;
    updateSnapButton();
    updateStatusBar();
  }

  function updateSnapButton() {
    var btn = document.getElementById('editorSnapToggle');
    if (!btn) return;
    var label = 'Snap:';
    if (gridSnap && edgeSnap) label += ' Grid+Edge';
    else if (gridSnap) label += ' Grid';
    else if (edgeSnap) label += ' Edge';
    else label += ' Off';
    btn.textContent = label;
  }

  function getUI() {
    editorUI = document.getElementById('editorUI');
    toolbar = document.getElementById('editorToolbar');
    propsPanel = document.getElementById('editorPropsPanel');
    settingsPanel = document.getElementById('editorSettingsPanel');
    loadPanel = document.getElementById('editorLoadPanel');
    statusBar = document.getElementById('editorStatusBar');
    toolLabel = document.getElementById('editorToolLabel');
    objCount = document.getElementById('editorObjCount');
  }

  function recalcNextId() {
    var maxId = 0;
    for (var i = 0; i < mapData.objects.length; i++) {
      var id = mapData.objects[i].id || '';
      var num = parseInt(id.replace('obj_', ''), 10);
      if (num > maxId) maxId = num;
    }
    _nextId = maxId + 1;
  }

  function recalcNextMirrorPairId() {
    _nextMirrorPairId = window.recalcNextMirrorPairId(mapData);
  }

  function generateMirrorPairId() {
    return 'mp_' + (_nextMirrorPairId++);
  }

  function recalcNextQuadGroupId() {
    var max = 0;
    var objs = mapData.objects || [];
    for (var i = 0; i < objs.length; i++) {
      var qg = objs[i].quadGroupId;
      if (qg) {
        var num = parseInt(qg.replace('qg_', ''), 10);
        if (num > max) max = num;
      }
    }
    _nextQuadGroupId = max + 1;
  }

  function generateQuadGroupId() {
    return 'qg_' + (_nextQuadGroupId++);
  }

  function generateSpawnMirrorPairId() {
    return 'smp_' + (_nextSpawnMirrorPairId++);
  }

  function generateSpawnQuadGroupId() {
    return 'sqg_' + (_nextSpawnQuadGroupId++);
  }

  function recalcNextSpawnMirrorIds() {
    var maxPair = 0, maxQuad = 0;
    var modes = Object.keys(mapData.spawns || {});
    for (var m = 0; m < modes.length; m++) {
      var spawns = mapData.spawns[modes[m]] || [];
      for (var i = 0; i < spawns.length; i++) {
        var sp = spawns[i];
        if (sp.mirrorPairId) {
          var num = parseInt(sp.mirrorPairId.replace('smp_', ''), 10);
          if (num > maxPair) maxPair = num;
        }
        if (sp.quadGroupId) {
          var qnum = parseInt(sp.quadGroupId.replace('sqg_', ''), 10);
          if (qnum > maxQuad) maxQuad = qnum;
        }
      }
    }
    _nextSpawnMirrorPairId = maxPair + 1;
    _nextSpawnQuadGroupId = maxQuad + 1;
  }

  // ── Spawn mirror/quad helpers ──

  function findSpawnMirrorPartner(spawnData) {
    if (!spawnData.mirrorPairId) return null;
    var spawns = getCurrentSpawns();
    for (var i = 0; i < spawns.length; i++) {
      if (spawns[i] !== spawnData && spawns[i].mirrorPairId === spawnData.mirrorPairId) return spawns[i];
    }
    return null;
  }

  function findSpawnMirrorPartnerEntry(spawnData) {
    if (!spawnData.mirrorPairId) return null;
    for (var i = 0; i < spawnEntries.length; i++) {
      if (spawnEntries[i].data !== spawnData && spawnEntries[i].data.mirrorPairId === spawnData.mirrorPairId) {
        return spawnEntries[i];
      }
    }
    return null;
  }

  function findSpawnQuadGroupData(spawnData) {
    if (!spawnData.quadGroupId) return [];
    var spawns = getCurrentSpawns();
    var result = [];
    for (var i = 0; i < spawns.length; i++) {
      if (spawns[i] !== spawnData && spawns[i].quadGroupId === spawnData.quadGroupId) {
        result.push(spawns[i]);
      }
    }
    return result;
  }

  function findSpawnQuadGroupEntries(spawnData) {
    if (!spawnData.quadGroupId) return [];
    var result = [];
    for (var i = 0; i < spawnEntries.length; i++) {
      if (spawnEntries[i].data !== spawnData && spawnEntries[i].data.quadGroupId === spawnData.quadGroupId) {
        result.push(spawnEntries[i]);
      }
    }
    return result;
  }

  function syncSpawnMirrorPartner(srcData) {
    var partner = findSpawnMirrorPartner(srcData);
    if (!partner) return;
    var axis = srcData.mirrorAxis || 'z';
    // Only sync position — team is independent
    partner.position = srcData.position.slice();
    if (axis === 'z') partner.position[2] = -srcData.position[2];
    else if (axis === 'x') partner.position[0] = -srcData.position[0];

    // Mirror the FACING too, and reflect it rather than copying it.
    //
    // This is the bug the whole feature exists to fix, so the editor must not
    // recreate it: a mirrored map reflects position and — until now — had no
    // facing to reflect, so both partners kept yaw 0 and exactly one team ended
    // up staring out of the arena. Copying the facing verbatim would do the same
    // thing; only reflecting it points both partners INTO the map.
    if (Object.prototype.hasOwnProperty.call(srcData, 'facing')) {
      partner.facing = window.mirrorFacing
        ? window.mirrorFacing(srcData.facing, axis)
        : srcData.facing;
    }
  }

  function syncSpawnQuadGroup(srcData) {
    if (!srcData.quadGroupId) return;
    var members = findSpawnQuadGroupData(srcData);
    var srcRole = srcData.quadRole || 'original';
    for (var i = 0; i < members.length; i++) {
      var m = members[i];
      var targetRole = m.quadRole || 'original';
      // Only sync position — team is independent
      m.position = quadMirrorPosition(srcData.position, srcRole, targetRole);
    }
  }

  function syncAllLinkedSpawns(srcData) {
    syncSpawnMirrorPartner(srcData);
    syncSpawnQuadGroup(srcData);
  }

  // Get the spawn array for the currently selected mode.
  //
  // READ-ONLY. This used to auto-create mapData.spawns[mode] = [] as a side
  // effect of *reading*, and it is called from switchSpawnMode() — so merely
  // clicking the spawn-mode dropdown to LOOK at CTF permanently wrote `ctf: []`
  // into the map, which Save then persisted. That is how maps/Arena.json got a
  // phantom `ctf: []` and Tower.json an `ffa: []`; the game then treated the
  // empty array as a real (truthy) spawn list and fell back to hardcoded spawn
  // points that sit inside solid geometry. A getter must not mutate.
  //
  // Use getOrCreateCurrentSpawns() on the paths that genuinely ADD a spawn.
  function getCurrentSpawns() {
    if (!mapData.spawns || typeof mapData.spawns !== 'object') return [];
    var list = mapData.spawns[_currentSpawnMode];
    return Array.isArray(list) ? list : [];
  }

  // Mutating counterpart — only call this when actually adding a spawn.
  function getOrCreateCurrentSpawns() {
    if (!mapData.spawns || typeof mapData.spawns !== 'object') mapData.spawns = {};
    if (!Array.isArray(mapData.spawns[_currentSpawnMode])) mapData.spawns[_currentSpawnMode] = [];
    return mapData.spawns[_currentSpawnMode];
  }

  function recalcNextSpawnId() {
    var max = 0;
    // Scan all modes for highest spawn ID
    var modes = Object.keys(mapData.spawns || {});
    for (var m = 0; m < modes.length; m++) {
      var spawns = mapData.spawns[modes[m]] || [];
      for (var i = 0; i < spawns.length; i++) {
        var sid = spawns[i].id || '';
        var num = parseInt(sid.replace('spawn_', ''), 10);
        if (num > max) max = num;
      }
    }
    _nextSpawnId = max + 1;
  }

  function recalcNextTargetId() {
    var max = 0;
    var arr = (mapData && mapData.trainingTargets) || [];
    for (var i = 0; i < arr.length; i++) {
      var num = parseInt((arr[i].id || '').replace('tgt_', ''), 10);
      if (num > max) max = num;
    }
    _nextTargetId = max + 1;
  }

  function recalcNextBotId() {
    var max = 0;
    var arr = (mapData && mapData.trainingBots) || [];
    for (var i = 0; i < arr.length; i++) {
      var num = parseInt((arr[i].id || '').replace('bot_', ''), 10);
      if (num > max) max = num;
    }
    _nextBotId = max + 1;
  }

  function ensureTrainingArrays() {
    if (!mapData.trainingTargets) mapData.trainingTargets = [];
    if (!mapData.trainingBots) mapData.trainingBots = [];
  }

  // ── Test-only seam (task 091) ────────────────────────────────────────────────
  // The editor is booted by NOTHING in the repo — it lives only in dev.html, which no
  // test/net/validate loads — so its runtime behaviour (undo-on-select B1, spawn
  // copy/paste/duplicate D2) is otherwise undrivable, and the 091 fixes shipped with
  // only `node -c` + tier-1 (no behavioural proof). This exposes the LEAST needed to
  // DRIVE the module's own real functions and OBSERVE their internal state. It is NOT a
  // second API: every verb calls the real function or reads a real internal, so a net
  // built on it exercises the shipped code, not a re-implementation. Sole consumer:
  // tools/verify-editor-survivability.js.
  window.__mapEditorTestApi = {
    // Minimal boot: wire the scene/renderer/camera the real functions reach, WITHOUT
    // startMapEditor()'s full DOM dance. Pass stubs — the data logic never inspects them.
    _boot: function (scene, renderer, camera) {
      getUI();   // bind the editor UI vars to whatever document.getElementById returns (real or stub)
      editorActive = true; window.editorActive = true;
      editorScene = scene; editorRenderer = renderer; editorCamera = camera;
      currentTool = 'select'; playerMode = false; flyMode = false;
      isDragging = false; isRotatingSpawn = false; _dragUndoPushed = false;
    },
    setMapData: function (d) { mapData = d; },
    setSpawnMode: function (m) { _currentSpawnMode = m; },
    recalcSpawnMirrorIds: function () { recalcNextSpawnMirrorIds(); },
    rebuildSpawnMeshes: function () { rebuildSpawnMeshes(); },
    spawnCount: function () { return getCurrentSpawns().length; },
    spawnEntryCount: function () { return spawnEntries.length; },
    spawnMesh: function (i) { return spawnEntries[i] ? spawnEntries[i].mesh : null; },
    selectSpawn: function (i) { selectSpawnEntry(spawnEntries[i]); },
    hasSpawnSelected: function () { return !!selectedSpawnEntry; },
    undoDepth: function () { return undoStack.length; },
    clipboardState: function () { return { kind: clipboardKind, len: clipboard ? clipboard.length : 0 }; },
    dirty: function () { return _dirty; },
    setDirty: function (v) { _dirty = v; },                 // task-111 (D6b): set up the guard test
    loadConfirm: function () { onLoadConfirm(); },          // task-111 (D6b): drive the real Load handler
    mapName: function () { return mapData && mapData.name; },
    setMirrorMode: function (m) { mirrorMode = m; },        // task-113: drive placeSpawnAt with mirror off
    placeSpawnAt: function (x, z) { placeSpawnAt(x, z); },
    spawnTeams: function () { return getCurrentSpawns().map(function (s) { return s.team; }); },
    copySelected: function () { copySelected(); },
    pasteClipboard: function () { pasteClipboard(); },
    duplicateSelected: function () { duplicateSelected(); },
    undo: function () { undo(); },
    mouseDown: function (e) { onMouseDown(e); },
    mouseMove: function (e) { onMouseMove(e); },
    mouseUp: function (e) { onMouseUp(e); },
    // task-129: drive the walk preview headlessly (sole consumer: verify-editor-walk-collider.js).
    // Every verb calls the module's OWN walk internals — no re-implementation.
    setArena: function (a) { arena = a; },
    enterWalkAt: function (x, z) { playerMode = true; initWalkBody(x, z); },
    setPlayerKeys: function (k) { playerKeys = k; },
    walkStep: function (dt) { stepPlayerWalk(dt); },
    walkBodyPos: function () { return walkBody ? { x: walkBody.position.x, y: walkBody.position.y, z: walkBody.position.z } : null; },
    walkBodyRadius: function () { return walkBody ? walkBody.radius : null; }
  };

  // ── Start / Stop ──

  window.stopMapEditor = stopEditor;

  window.startMapEditor = function (optMapName) {
    if (editorActive) return;

    if (window.ffaActive && typeof stopFFAInternal === 'function') stopFFAInternal();

    getUI();
    editorActive = true;
    window.editorActive = true;
    playerMode = false;
    mapData = getDefaultMapData();
    _dirty = false;   // task-091 (D1): a freshly-opened editor is clean (also clears any stale flag from a prior session)
    // Normalize spawns to per-mode format
    mapData.spawns = normalizeSpawns(mapData.spawns);
    _currentSpawnMode = 'ffa';
    recalcNextId();
    recalcNextMirrorPairId();
    recalcNextQuadGroupId();
    recalcNextSpawnId();
    recalcNextSpawnMirrorIds();
    ensureTrainingArrays();
    recalcNextTargetId();
    recalcNextBotId();

    showOnlyMenu(null);
    setHUDVisible(false);
    editorUI.classList.remove('hidden');
    propsPanel.classList.add('hidden');
    settingsPanel.classList.add('hidden');
    loadPanel.classList.add('hidden');
    document.getElementById('editorPlayerHint').classList.add('hidden');

    editorScene = scene;
    if (typeof renderer === 'undefined' || !renderer) {
      console.warn('mapEditor: renderer not initialized');
      return;
    }
    editorRenderer = renderer;

    clearSceneArena();

    var aspect = window.innerWidth / window.innerHeight;
    editorCamera = new THREE.PerspectiveCamera(75, aspect, 0.1, 500);
    // Position camera above map looking toward center
    var currentSpawns = getCurrentSpawns();
    var firstSpawn = currentSpawns[0];
    var camZ = firstSpawn ? firstSpawn.position[2] + 15 : 52;
    var camX = firstSpawn ? firstSpawn.position[0] : 0;
    editorCamera.position.set(camX, 25, camZ);
    flyYaw = 0;
    flyPitch = -0.6;
    editorCamera.rotation.order = 'YXZ';
    editorCamera.rotation.set(flyPitch, flyYaw, 0);

    var btn = document.getElementById('editorMirrorToggle');
    if (btn) {
      btn.textContent = 'Mirror: Z';
      btn.classList.add('mirror-active');
    }

    rebuildEditorScene();
    bindEditorEvents();
    updateSnapButton();
    updateStatusBar();
    editorRenderLoop();

    // If a map name was provided, load it after init
    if (optMapName) {
      fetchMapData(optMapName).then(function (data) {
        mapData = data;
        mapData.spawns = normalizeSpawns(mapData.spawns);
        recalcNextId();
        recalcNextMirrorPairId();
        recalcNextQuadGroupId();
        recalcNextSpawnId();
        recalcNextSpawnMirrorIds();
        ensureTrainingArrays();
        recalcNextTargetId();
        recalcNextBotId();
        document.getElementById('esMapName').value = optMapName;
        rebuildEditorScene();
        syncSettingsUI();
        // Reposition camera to face loaded map
        var loadedSpawns = getCurrentSpawns();
        var ls = loadedSpawns[0];
        var lz = ls ? ls.position[2] + 15 : 52;
        var lx = ls ? ls.position[0] : 0;
        editorCamera.position.set(lx, 25, lz);
        flyYaw = 0;
        flyPitch = -0.6;
        editorCamera.rotation.set(flyPitch, flyYaw, 0);
      }).catch(function () {
        console.warn('mapEditor: failed to load map "' + optMapName + '"');
      });
    }
  };

  // task-091 (D1): the Exit button used to call stopEditor() directly, binning
  // unsaved edits with no prompt (while New already confirms). Guard it here.
  // stopEditor() itself stays prompt-free for programmatic teardown (e.g. a match start).
  function requestExitEditor() {
    if (_dirty && !confirm('Exit the editor? Unsaved changes will be lost.')) return;
    stopEditor();
  }

  function stopEditor() {
    if (!editorActive) return;
    if (playerMode) exitPlayerMode();
    editorActive = false;
    window.editorActive = false;
    flyMode = false;

    clearEditorScene();

    editorUI.classList.add('hidden');
    propsPanel.classList.add('hidden');
    settingsPanel.classList.add('hidden');
    loadPanel.classList.add('hidden');

    unbindEditorEvents();

    if (typeof camera !== 'undefined' && camera) {
      camera.position.set(0, 2, 5);
      camera.rotation.set(0, 0, 0);
    }

    showOnlyMenu('mainMenu');
  }

  // ── Scene building ──

  function clearSceneArena() {
    var toRemove = [];
    editorScene.children.forEach(function (c) {
      if (c.name === 'PaintballArena' || c.name === 'EditorGroup') toRemove.push(c);
    });
    // The single biggest leak in the editor: this group holds EVERY arena mesh (floor, walls,
    // every placed object). Removing it without disposing orphaned the whole map on each load.
    toRemove.forEach(function (c) { disposeObject3D(c); });
  }

  // ── GPU resource disposal ────────────────────────────────────────────────────────────
  //
  // Three.js does NOT free anything when you remove a mesh from the scene: `parent.remove()`
  // drops the JS reference, but the GPU-side geometry and material live until .dispose() is
  // called. Before this, mapEditor.js called dispose() ZERO times — every rebuild orphaned
  // buffers for the life of the session.
  //
  // The worst is the drag path: rebuildSingleObject() runs once per mousemove, and
  // buildSingleMesh() allocates a fresh geometry + MeshLambertMaterial every call, so a
  // multi-second drag orphaned hundreds of buffers.
  //
  // TRAVERSE, don't just look at the top node: a spawn "mesh" is a THREE.Group whose ring and
  // direction meshes hold the actual geometry. A helper that only read obj.geometry would free
  // nothing at all for spawns — and would look like it was working.
  //
  // The four handle resources at the top of this module are SHARED by every resize handle.
  // Disposing one would break every handle drawn afterwards, so this REFUSES to dispose them
  // rather than trusting each caller to remember (guard the boundary, not the caller).
  function isSharedResource(res) {
    return res === handleCornerMat || res === handleTopMat ||
           res === handleCornerGeom || res === handleTopGeom;
  }

  function disposeObject3D(obj) {
    if (!obj) return;
    if (obj.parent) obj.parent.remove(obj);
    if (typeof obj.traverse !== 'function') return;
    obj.traverse(function (node) {
      if (node.geometry && !isSharedResource(node.geometry) &&
          typeof node.geometry.dispose === 'function') {
        node.geometry.dispose();
      }
      if (!node.material) return;
      var mats = Array.isArray(node.material) ? node.material : [node.material];
      for (var mi = 0; mi < mats.length; mi++) {
        if (mats[mi] && !isSharedResource(mats[mi]) && typeof mats[mi].dispose === 'function') {
          mats[mi].dispose();
        }
      }
    });
  }

  function clearEditorScene() {
    editorObjects = [];
    selectedObj = null;
    selectedObjects = [];
    selectedSpawnEntry = null;
    selectedTargetEntry = null;
    selectedBotEntry = null;
    selectedWaypointIndex = -1;
    removeAllBoxHelpers();
    removeResizeHandles();
    spawnEntries = [];

    // Clear target meshes
    for (var ti = 0; ti < targetEntries.length; ti++) {
      disposeObject3D(targetEntries[ti].mesh);
    }
    targetEntries = [];

    // Clear bot meshes
    for (var bi = 0; bi < botEntries.length; bi++) {
      var be = botEntries[bi];
      disposeObject3D(be.mesh);
      disposeObject3D(be.pathLine);
      if (be.waypointMeshes) {
        for (var wi = 0; wi < be.waypointMeshes.length; wi++) {
          disposeObject3D(be.waypointMeshes[wi]);
        }
      }
    }
    botEntries = [];

    arena = null;

    clearSceneArena();
    removeMirrorLines();
    removeBoundaryOutline();
  }

  function rebuildEditorScene() {
    clearEditorScene();

    arena = buildArenaFromMap(mapData);

    // Remove spawn rings from arena group — the editor creates its own interactive ones
    var arenaRingsToRemove = [];
    arena.group.children.forEach(function (c) {
      if (c.userData && c.userData.isSpawnRing) arenaRingsToRemove.push(c);
    });
    for (var ri = 0; ri < arenaRingsToRemove.length; ri++) {
      disposeObject3D(arenaRingsToRemove[ri]);   // RingGeometry meshes — discarded, so free them
    }

    for (var i = 0; i < arena.solids.length; i++) {
      var mesh = arena.solids[i];
      if (mesh.userData.mapObj) {
        editorObjects.push({ mesh: mesh, data: mesh.userData.mapObj });
      }
    }

    rebuildMirrorLines();
    rebuildBoundaryOutline();
    rebuildSpawnMeshes();
    rebuildTargetMeshes();
    rebuildBotMeshes();
    updateStatusBar();
  }

  // ── Spawn meshes ──

  function rebuildSpawnMeshes() {
    // Remove old spawn meshes
    for (var i = 0; i < spawnEntries.length; i++) {
      disposeObject3D(spawnEntries[i].mesh);
    }
    spawnEntries = [];
    selectedSpawnEntry = null;

    var spawns = getCurrentSpawns();
    for (var si = 0; si < spawns.length; si++) {
      var sp = spawns[si];
      var color = window.getTeamColor(sp.team) || GOLD_SPAWN;
      var ringMat = new THREE.MeshBasicMaterial({ color: color, side: THREE.DoubleSide });
      var group = new THREE.Group();
      var ring = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.8, 32), ringMat);
      ring.rotation.x = -Math.PI / 2;
      group.add(ring);

      // ── Facing arrow + rotate handle ──
      // The arrow is the point of the task, not decoration: the operator is going
      // to eyeball 20+ spawns and turn each one, and a number in a box does not
      // tell you that a spawn stares at a wall 2.5m away. It must be visible from
      // the overhead camera they author in.
      //
      // Local -Z is forward (yaw 0 faces -Z, matching the engine), so the arrow is
      // built pointing -Z and the whole group is turned by the spawn's facing.
      var dirMat = new THREE.MeshBasicMaterial({ color: color });
      var shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, SPAWN_ARROW_LEN, 8), dirMat);
      shaft.rotation.x = -Math.PI / 2;          // +Y -> -Z
      shaft.position.z = -SPAWN_ARROW_LEN / 2;
      group.add(shaft);

      var head = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.1, 12), dirMat);
      head.rotation.x = -Math.PI / 2;
      head.position.z = -(SPAWN_ARROW_LEN + 0.55);
      group.add(head);

      // The grab handle. Dragging THIS turns the spawn; dragging the ring moves it.
      // Two verbs, two things to grab — no modifier key to remember, because a
      // modifier is a thing the operator has to be told and this has to be
      // discoverable by looking at it.
      var handle = new THREE.Mesh(
        new THREE.SphereGeometry(0.62, 12, 10),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      handle.position.z = -(SPAWN_ARROW_LEN + 1.4);
      handle.userData.spawnRotateHandle = true;
      group.add(handle);

      group.position.set(sp.position[0], -0.94, sp.position[2]);
      // No fallback. mapSchema.js loads at dev.html:651, this file at :656 — the boundary is
      // ALWAYS there, so `: (sp.facing || 0) * Math.PI / 180` was dead code that could never
      // run and therefore could never be caught drifting. A dead second copy of a unit is the
      // most dangerous kind: invisible to every test, and authoritative the day the load order
      // changes. 087 shipped a live second copy of this exact conversion and put 33 spawns
      // into a wall; this is the same seam with the fuse still in it.
      group.rotation.y = window.spawnFacingRadians(sp);
      group.name = 'EditorGroup';
      editorScene.add(group);
      spawnEntries.push({ mesh: group, data: sp });
    }
  }

  // Re-point every spawn marker from its own data. Cheap (a rotation per marker,
  // no geometry rebuilt), and it is what keeps a mirrored partner's arrow honest
  // when you turn its twin.
  function refreshSpawnFacingVisuals() {
    for (var i = 0; i < spawnEntries.length; i++) {
      var e = spawnEntries[i];
      if (!e.mesh || !e.data) continue;
      e.mesh.rotation.y = window.spawnFacingRadians(e.data);   // see the note above: no fallback
    }
  }

  function switchSpawnMode(mode) {
    if (SPAWN_MODES.indexOf(mode) < 0) return;
    deselectAll();
    _currentSpawnMode = mode;
    rebuildSpawnMeshes();
    updateStatusBar();
    // Update the mode dropdown if it exists
    var modeDropdown = document.getElementById('editorSpawnMode');
    if (modeDropdown) modeDropdown.value = mode;
  }

  function copySpawnsFrom(sourceMode) {
    if (sourceMode === _currentSpawnMode) return;
    var source = mapData.spawns[sourceMode];
    if (!source || source.length === 0) { alert('No spawns in ' + sourceMode + ' to copy.'); return; }
    pushUndo();
    var dest = [];
    for (var i = 0; i < source.length; i++) {
      var sp = source[i];
      dest.push({
        id: 'spawn_' + (_nextSpawnId++),
        position: sp.position.slice(),
        team: sp.team
      });
    }
    mapData.spawns[_currentSpawnMode] = dest;
    rebuildSpawnMeshes();
    updateStatusBar();
    showEditorToast('Copied ' + dest.length + ' spawns from ' + sourceMode);
  }

  // ── Training target meshes ──

  function rebuildTargetMeshes() {
    for (var i = 0; i < targetEntries.length; i++) {
      disposeObject3D(targetEntries[i].mesh);
    }
    targetEntries = [];
    selectedTargetEntry = null;

    ensureTrainingArrays();
    var targets = mapData.trainingTargets;
    for (var ti = 0; ti < targets.length; ti++) {
      var tgt = targets[ti];
      var grp = new THREE.Group();
      // Pedestal
      var pedGeom = new THREE.CylinderGeometry(0.15, 0.2, 1.0, 12);
      var pedMat = new THREE.MeshLambertMaterial({ color: 0x888888 });
      var ped = new THREE.Mesh(pedGeom, pedMat);
      ped.position.y = 0.5;
      grp.add(ped);
      // Red sphere
      var headGeom = new THREE.SphereGeometry(0.35, 16, 16);
      var headMat = new THREE.MeshLambertMaterial({ color: 0xff4444 });
      var head = new THREE.Mesh(headGeom, headMat);
      head.position.y = 1.35;
      grp.add(head);
      grp.position.set(tgt.position[0], -1 + (tgt.position[1] || 0), tgt.position[2]);
      grp.name = 'EditorGroup';
      editorScene.add(grp);
      targetEntries.push({ mesh: grp, data: tgt });
    }
  }

  // ── Training bot meshes ──

  function getHeroColor(heroId) {
    if (typeof window.getHeroById === 'function') {
      var hero = window.getHeroById(heroId);
      if (hero && hero.color !== undefined) return hero.color;
    }
    return 0x66ffcc;
  }

  function rebuildBotMeshes() {
    for (var i = 0; i < botEntries.length; i++) {
      var be = botEntries[i];
      disposeObject3D(be.mesh);
      disposeObject3D(be.pathLine);
      if (be.waypointMeshes) {
        for (var wi = 0; wi < be.waypointMeshes.length; wi++) {
          disposeObject3D(be.waypointMeshes[wi]);
        }
      }
    }
    botEntries = [];
    selectedBotEntry = null;
    selectedWaypointIndex = -1;

    ensureTrainingArrays();
    var bots = mapData.trainingBots;
    for (var bi = 0; bi < bots.length; bi++) {
      var bot = bots[bi];
      var color = getHeroColor(bot.heroId);
      // Body marker
      var grp = new THREE.Group();
      var bodyGeom = new THREE.CylinderGeometry(0.3, 0.3, 1.4, 12);
      var bodyMat = new THREE.MeshLambertMaterial({ color: color });
      var body = new THREE.Mesh(bodyGeom, bodyMat);
      body.position.y = 0.7;
      grp.add(body);
      var headGeom = new THREE.SphereGeometry(0.3, 16, 16);
      var headMat = new THREE.MeshLambertMaterial({ color: color });
      var head = new THREE.Mesh(headGeom, headMat);
      head.position.y = 1.7;
      grp.add(head);
      // Position at first waypoint or [0,0,0]
      var firstWp = (bot.patrolPath && bot.patrolPath.length > 0) ? bot.patrolPath[0] : [0, 0, 0];
      grp.position.set(firstWp[0], -1 + (firstWp[1] || 0), firstWp[2]);
      grp.name = 'EditorGroup';
      editorScene.add(grp);

      // Waypoint spheres
      var wpMeshes = [];
      var path = bot.patrolPath || [];
      for (var wi = 0; wi < path.length; wi++) {
        var wpGeom = new THREE.SphereGeometry(0.25, 12, 8);
        var wpMat = new THREE.MeshBasicMaterial({ color: 0x4488ff, transparent: true, opacity: 0.85 });
        var wpMesh = new THREE.Mesh(wpGeom, wpMat);
        wpMesh.position.set(path[wi][0], -0.6 + (path[wi][1] || 0), path[wi][2]);
        wpMesh.name = 'EditorGroup';
        wpMesh.userData.botEntryIndex = bi;
        wpMesh.userData.waypointIndex = wi;
        editorScene.add(wpMesh);
        wpMeshes.push(wpMesh);
      }

      // Path line
      var pathLine = buildBotPathLine(path);
      if (pathLine) {
        pathLine.name = 'EditorGroup';
        editorScene.add(pathLine);
      }

      botEntries.push({ mesh: grp, data: bot, waypointMeshes: wpMeshes, pathLine: pathLine });
    }
  }

  function buildBotPathLine(path) {
    if (!path || path.length < 2) return null;
    var pts = [];
    for (var i = 0; i < path.length; i++) {
      pts.push(new THREE.Vector3(path[i][0], -0.6 + (path[i][1] || 0), path[i][2]));
    }
    var geom = new THREE.BufferGeometry().setFromPoints(pts);
    var mat = new THREE.LineBasicMaterial({ color: 0x4488ff, transparent: true, opacity: 0.7 });
    return new THREE.Line(geom, mat);
  }

  function rebuildBotPathLine(entry) {
    disposeObject3D(entry.pathLine);
    var path = entry.data.patrolPath || [];
    entry.pathLine = buildBotPathLine(path);
    if (entry.pathLine) {
      entry.pathLine.name = 'EditorGroup';
      editorScene.add(entry.pathLine);
    }
  }

  // ── Mirror axis lines ──

  function removeMirrorLines() {
    for (var i = 0; i < mirrorLines.length; i++) {
      disposeObject3D(mirrorLines[i]);
    }
    mirrorLines = [];
  }

  function addMirrorLine(axis) {
    var halfW = (mapData.arena.width || 60) / 2;
    var halfL = (mapData.arena.length || 90) / 2;
    var extend = 5;
    var pts;
    if (axis === 'z') {
      pts = [
        new THREE.Vector3(-halfW - extend, -0.85, 0),
        new THREE.Vector3(halfW + extend, -0.85, 0)
      ];
    } else {
      pts = [
        new THREE.Vector3(0, -0.85, -halfL - extend),
        new THREE.Vector3(0, -0.85, halfL + extend)
      ];
    }
    var lineGeom = new THREE.BufferGeometry().setFromPoints(pts);
    var lineMat = new THREE.LineDashedMaterial({ color: 0xffaa00, dashSize: 1.5, gapSize: 0.8 });
    var line = new THREE.Line(lineGeom, lineMat);
    line.computeLineDistances();
    line.name = 'EditorGroup';
    editorScene.add(line);
    mirrorLines.push(line);
  }

  function rebuildMirrorLines() {
    removeMirrorLines();
    if (mirrorMode === 'off') return;
    if (mirrorMode === 'z' || mirrorMode === 'quad') addMirrorLine('z');
    if (mirrorMode === 'x' || mirrorMode === 'quad') addMirrorLine('x');
  }

  function cycleMirrorMode() {
    if (mirrorMode === 'off') mirrorMode = 'z';
    else if (mirrorMode === 'z') mirrorMode = 'x';
    else if (mirrorMode === 'x') mirrorMode = 'quad';
    else mirrorMode = 'off';

    var btn = document.getElementById('editorMirrorToggle');
    if (btn) {
      var labels = { off: 'Mirror: Off', z: 'Mirror: Z', x: 'Mirror: X', quad: 'Mirror: Quad' };
      btn.textContent = labels[mirrorMode] || 'Mirror: Off';
      if (mirrorMode === 'off') btn.classList.remove('mirror-active');
      else btn.classList.add('mirror-active');
    }
    rebuildMirrorLines();
    updateStatusBar();
  }

  // ── Boundary outline ──

  function removeBoundaryOutline() {
    disposeObject3D(boundaryOutline);
    boundaryOutline = null;
    for (var i = 0; i < boundaryPosts.length; i++) {
      disposeObject3D(boundaryPosts[i]);
    }
    boundaryPosts = [];
  }

  function rebuildBoundaryOutline() {
    removeBoundaryOutline();
    var halfW = (mapData.arena.width || 60) / 2;
    var halfL = (mapData.arena.length || 90) / 2;
    var wallH = mapData.arena.wallHeight || 3.5;
    var baseY = -0.98;

    var pts = [
      new THREE.Vector3(-halfW, baseY, -halfL),
      new THREE.Vector3(halfW, baseY, -halfL),
      new THREE.Vector3(halfW, baseY, halfL),
      new THREE.Vector3(-halfW, baseY, halfL),
      new THREE.Vector3(-halfW, baseY, -halfL)
    ];
    var geom = new THREE.BufferGeometry().setFromPoints(pts);
    var mat = new THREE.LineDashedMaterial({ color: 0x4488ff, dashSize: 2.0, gapSize: 1.0 });
    boundaryOutline = new THREE.Line(geom, mat);
    boundaryOutline.computeLineDistances();
    boundaryOutline.name = 'EditorGroup';
    editorScene.add(boundaryOutline);

    // Corner posts showing wall height
    var corners = [[-halfW, -halfL], [halfW, -halfL], [halfW, halfL], [-halfW, halfL]];
    var postMat = new THREE.LineBasicMaterial({ color: 0x4488ff, transparent: true, opacity: 0.5 });
    for (var i = 0; i < corners.length; i++) {
      var postPts = [
        new THREE.Vector3(corners[i][0], baseY, corners[i][1]),
        new THREE.Vector3(corners[i][0], baseY + wallH, corners[i][1])
      ];
      var postGeom = new THREE.BufferGeometry().setFromPoints(postPts);
      var post = new THREE.Line(postGeom, postMat);
      post.name = 'EditorGroup';
      editorScene.add(post);
      boundaryPosts.push(post);
    }
  }

  // ── Mirror pair helpers ──

  function findMirrorPartner(objData) {
    if (!objData.mirrorPairId) return null;
    var objs = mapData.objects;
    for (var i = 0; i < objs.length; i++) {
      if (objs[i] !== objData && objs[i].mirrorPairId === objData.mirrorPairId) return objs[i];
    }
    return null;
  }

  function findMirrorPartnerEntry(objData) {
    if (!objData.mirrorPairId) return null;
    for (var i = 0; i < editorObjects.length; i++) {
      if (editorObjects[i].data !== objData && editorObjects[i].data.mirrorPairId === objData.mirrorPairId) {
        return editorObjects[i];
      }
    }
    return null;
  }

  function mirrorRotation(rotation, axis) {
    var rot = rotation || 0;
    if (axis === 'z') return (360 - rot) % 360;
    if (axis === 'x') return (540 - rot) % 360;
    return rot;
  }

  function syncMirrorPartner(srcData) {
    var partner = findMirrorPartner(srcData);
    if (!partner) return;
    var axis = srcData.mirrorAxis || 'z';

    partner.type = srcData.type;
    // Color is NOT synced — allows independent coloring
    if (srcData.size) partner.size = srcData.size.slice();
    if (srcData.radius !== undefined) partner.radius = srcData.radius;
    if (srcData.height !== undefined) partner.height = srcData.height;
    if (srcData.thickness !== undefined) partner.thickness = srcData.thickness;

    partner.position = srcData.position.slice();
    if (axis === 'z') partner.position[2] = -srcData.position[2];
    else if (axis === 'x') partner.position[0] = -srcData.position[0];
    partner.rotation = mirrorRotation(srcData.rotation, axis);
    partner.mirrorFlip = !srcData.mirrorFlip;

    var partnerEntry = findMirrorPartnerEntry(srcData);
    if (partnerEntry) rebuildSingleObject(partnerEntry);
  }

  function mirrorObjData(srcData, axis) {
    var obj = JSON.parse(JSON.stringify(srcData));
    obj.id = 'obj_' + (++_nextId);
    if (axis === 'z') obj.position[2] = -obj.position[2];
    else if (axis === 'x') obj.position[0] = -obj.position[0];
    obj.rotation = mirrorRotation(obj.rotation, axis);
    obj.mirrorFlip = !srcData.mirrorFlip;
    return obj;
  }

  function mirrorObjDataLinked(srcData, axis) {
    var pairId = generateMirrorPairId();
    srcData.mirrorPairId = pairId;
    srcData.mirrorAxis = axis;
    var obj = mirrorObjData(srcData, axis);
    obj.mirrorPairId = pairId;
    obj.mirrorAxis = axis;
    return obj;
  }

  // ── Quad group helpers ──

  function findQuadGroupEntries(objData) {
    if (!objData.quadGroupId) return [];
    var result = [];
    for (var i = 0; i < editorObjects.length; i++) {
      if (editorObjects[i].data !== objData && editorObjects[i].data.quadGroupId === objData.quadGroupId) {
        result.push(editorObjects[i]);
      }
    }
    return result;
  }

  function findQuadGroupData(objData) {
    if (!objData.quadGroupId) return [];
    var result = [];
    for (var i = 0; i < mapData.objects.length; i++) {
      if (mapData.objects[i] !== objData && mapData.objects[i].quadGroupId === objData.quadGroupId) {
        result.push(mapData.objects[i]);
      }
    }
    return result;
  }

  // Rotational quad symmetry: each quadrant is a 90° rotation of the adjacent one.
  // Roles: 'original', 'rot90', 'rot180', 'rot270'
  // Position offsets (CCW): how much the position is rotated from the original
  var QUAD_POS_OFFSETS = { original: 0, rot90: 90, rot180: 180, rot270: 270 };
  // Visual rotation offsets: opposite direction so pieces face the same way relative to quadrant
  var QUAD_ROT_OFFSETS = { original: 0, rot90: 270, rot180: 180, rot270: 90 };

  function quadMirrorRotation(srcRot, srcRole, targetRole) {
    var rot = srcRot || 0;
    var srcOffset = QUAD_ROT_OFFSETS[srcRole] || 0;
    var targetOffset = QUAD_ROT_OFFSETS[targetRole] || 0;
    return ((rot - srcOffset + targetOffset) % 360 + 360) % 360;
  }

  function quadMirrorPosition(srcPos, srcRole, targetRole) {
    var px = srcPos[0], pz = srcPos[2];
    // Undo source position rotation to get original position
    var srcOffset = QUAD_POS_OFFSETS[srcRole] || 0;
    var ox = px, oz = pz;
    if (srcOffset === 90) { ox = pz; oz = -px; }
    else if (srcOffset === 180) { ox = -px; oz = -pz; }
    else if (srcOffset === 270) { ox = -pz; oz = px; }
    // Apply target position rotation
    var targetOffset = QUAD_POS_OFFSETS[targetRole] || 0;
    var tx = ox, tz = oz;
    if (targetOffset === 90) { tx = -oz; tz = ox; }
    else if (targetOffset === 180) { tx = -ox; tz = -oz; }
    else if (targetOffset === 270) { tx = oz; tz = -ox; }
    return [tx, srcPos[1] || 0, tz];
  }

  function syncQuadGroup(srcData) {
    if (!srcData.quadGroupId) return;
    var members = findQuadGroupData(srcData);
    var srcRole = srcData.quadRole || 'original';

    for (var i = 0; i < members.length; i++) {
      var m = members[i];
      var targetRole = m.quadRole || 'original';
      m.type = srcData.type;
      // Color NOT synced (independent coloring)
      if (srcData.size) m.size = srcData.size.slice();
      if (srcData.radius !== undefined) m.radius = srcData.radius;
      if (srcData.height !== undefined) m.height = srcData.height;
      if (srcData.thickness !== undefined) m.thickness = srcData.thickness;

      m.position = quadMirrorPosition(srcData.position, srcRole, targetRole);
      m.rotation = quadMirrorRotation(srcData.rotation, srcRole, targetRole);

      // Rotational symmetry: no geometry flip needed
      delete m.mirrorFlip;
      delete m.mirrorAxis;
    }

    // Rebuild all group entries
    var entries = findQuadGroupEntries(srcData);
    for (var j = 0; j < entries.length; j++) {
      rebuildSingleObject(entries[j]);
    }
  }

  function syncAllLinked(srcData) {
    syncMirrorPartner(srcData);
    syncQuadGroup(srcData);
  }

  function addObjToScene(objData) {
    mapData.objects.push(objData);
    var mesh = buildSingleMesh(objData);
    if (mesh) {
      mesh.userData.mapObj = objData;
      arena.group.add(mesh);
      arena.solids.push(mesh);
      var meshColliders = window.computeColliderForMesh(mesh);
      mesh.userData.colliderBoxes = meshColliders;
      for (var ci = 0; ci < meshColliders.length; ci++) arena.colliders.push(meshColliders[ci]);
      var entry = { mesh: mesh, data: objData };
      editorObjects.push(entry);
      return entry;
    }
    return null;
  }

  function mirrorSelected() {
    // Handle spawn mirror copy
    if (selectedSpawnEntry) {
      var axis = mirrorMode !== 'off' && mirrorMode !== 'quad' ? mirrorMode : 'z';
      pushUndo();
      var spData = selectedSpawnEntry.data;

      if (spData.mirrorPairId && findSpawnMirrorPartner(spData)) {
        showEditorToast('Already has a mirror partner');
        return;
      }
      if (spData.quadGroupId) {
        showEditorToast('Already in a quad group');
        return;
      }

      var mpId = generateSpawnMirrorPairId();
      spData.mirrorPairId = mpId;
      spData.mirrorAxis = axis;
      var mirPos = spData.position.slice();
      if (axis === 'z') mirPos[2] = -mirPos[2];
      else if (axis === 'x') mirPos[0] = -mirPos[0];

      var spawns = getOrCreateCurrentSpawns();   // adding the mirrored partner
      pushPartnerSpawn(spawns, spData, mirPos, axis, {
        mirrorPairId: mpId,
        mirrorAxis: axis
      });
      rebuildSpawnMeshes();
      // Re-select original
      for (var si = 0; si < spawnEntries.length; si++) {
        if (spawnEntries[si].data === spData) { selectSpawnEntry(spawnEntries[si]); break; }
      }
      updateStatusBar();
      return;
    }

    if (!selectedObj) return;
    var axis = mirrorMode !== 'off' && mirrorMode !== 'quad' ? mirrorMode : 'z';
    pushUndo();

    if (selectedObj.data.mirrorPairId && findMirrorPartner(selectedObj.data)) {
      showEditorToast('Already has a mirror partner');
      return;
    }

    var mirrored = mirrorObjDataLinked(selectedObj.data, axis);
    rebuildSingleObject(selectedObj);
    var entry = addObjToScene(mirrored);
    if (entry) selectObject(entry);
    updateStatusBar();
  }

  // ── Build mesh from object data ──

  function buildSingleMesh(obj) {
    var mat = new THREE.MeshLambertMaterial({ color: obj.color || '#6B5B4F' });
    var mesh = null;
    var rotY = (obj.rotation || 0) * Math.PI / 180;
    var yOff = obj.position[1] || 0;

    // task 064: geometry comes from the shared mapGeometry.js (the one copy, ported from
    // the game's mapFormat.js). The editor keeps its own material, ground offset (-1 =
    // GROUND_Y), rotation, mirror and userData below. Applying doubleSide here also fixes
    // a drift: the editor's arch used to render single-sided while the game's was double.
    if (obj.type === 'halfCylinder') obj.type = 'cylinder'; // legacy migration (as the game does)
    var g = window.MapGeometry ? window.MapGeometry.createObjectGeometry(obj) : null;
    if (g) {
      if (g.doubleSide) mat.side = THREE.DoubleSide;
      mesh = new THREE.Mesh(g.geometry, mat);
      mesh.position.set(obj.position[0], -1 + g.yCenter + yOff, obj.position[2]);
    }

    if (mesh && rotY !== 0) mesh.rotation.y = rotY;
    if (mesh && obj.mirrorFlip && obj.mirrorAxis) {
      if (obj.mirrorAxis === 'z') mesh.scale.z = -1;
      else if (obj.mirrorAxis === 'x') mesh.scale.x = -1;
      mesh.material.side = THREE.DoubleSide;
    }
    if (mesh) mesh.userData.mapObj = obj;
    return mesh;
  }

  // ── Resize Handles ──

  function rotateOffset(offX, offZ, rotDeg) {
    var rad = (rotDeg || 0) * Math.PI / 180;
    var cosR = Math.cos(rad);
    var sinR = Math.sin(rad);
    return { x: offX * cosR + offZ * sinR, z: -offX * sinR + offZ * cosR };
  }

  function createResizeHandles(entry) {
    removeResizeHandles();
    var d = entry.data;
    var baseY = -1 + (d.position[1] || 0);
    var cx = d.position[0], cz = d.position[2];
    var rot = d.rotation || 0;
    var usesRadius = (d.type === 'cylinder' || d.type === 'sphere');

    if (usesRadius) {
      var r = d.radius || 1.5;
      var h = d.type === 'sphere' ? r * 2 : (d.height || 3.0);
      var handleY = d.type === 'sphere' ? baseY + r : baseY + 0.25;
      var rOff1 = rotateOffset(r, 0, rot);
      var rOff2 = rotateOffset(-r, 0, rot);
      var rOff3 = rotateOffset(0, r, rot);
      var rOff4 = rotateOffset(0, -r, rot);
      addHandle(cx + rOff1.x, handleY, cz + rOff1.z, 'radius', 1, 0);
      addHandle(cx + rOff2.x, handleY, cz + rOff2.z, 'radius', -1, 0);
      addHandle(cx + rOff3.x, handleY, cz + rOff3.z, 'radius', 0, 1);
      addHandle(cx + rOff4.x, handleY, cz + rOff4.z, 'radius', 0, -1);
      // No top handle for sphere (radius handles control size)
      if (d.type !== 'sphere') addHandle(cx, baseY + h, cz, 'top', 0, 0);
    } else if (d.size) {
      var isRamp = (d.type === 'ramp' || d.type === 'wedge');
      var hsx = isRamp ? d.size[2] / 2 : d.size[0] / 2;
      var hsz = isRamp ? d.size[0] / 2 : d.size[2] / 2;
      var sy = d.size[1];
      var c1 = rotateOffset(hsx, hsz, rot);
      var c2 = rotateOffset(hsx, -hsz, rot);
      var c3 = rotateOffset(-hsx, hsz, rot);
      var c4 = rotateOffset(-hsx, -hsz, rot);
      addHandle(cx + c1.x, baseY + 0.25, cz + c1.z, 'corner', 1, 1);
      addHandle(cx + c2.x, baseY + 0.25, cz + c2.z, 'corner', 1, -1);
      addHandle(cx + c3.x, baseY + 0.25, cz + c3.z, 'corner', -1, 1);
      addHandle(cx + c4.x, baseY + 0.25, cz + c4.z, 'corner', -1, -1);
      addHandle(cx, baseY + sy, cz, 'top', 0, 0);
    }
  }

  function addHandle(x, y, z, handleType, signX, signZ) {
    var geom = (handleType === 'top') ? handleTopGeom : handleCornerGeom;
    var mat = (handleType === 'top') ? handleTopMat : handleCornerMat;
    var mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(x, y, z);
    mesh.renderOrder = 999;
    mesh.name = 'EditorGroup';
    editorScene.add(mesh);
    resizeHandles.push({ mesh: mesh, handleType: handleType, signX: signX, signZ: signZ });
  }

  function removeResizeHandles() {
    for (var i = 0; i < resizeHandles.length; i++) {
      disposeObject3D(resizeHandles[i].mesh);
    }
    resizeHandles = [];
  }

  function updateResizeHandlePositions() {
    if (!selectedObj || resizeHandles.length === 0) return;
    removeResizeHandles();
    createResizeHandles(selectedObj);
  }

  function getHandleHit(event) {
    if (resizeHandles.length === 0) return null;
    var rect = editorRenderer.domElement.getBoundingClientRect();
    mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouse, editorCamera);
    var meshes = resizeHandles.map(function (h) { return h.mesh; });
    var hits = raycaster.intersectObjects(meshes, false);
    if (hits.length > 0) {
      for (var i = 0; i < resizeHandles.length; i++) {
        if (resizeHandles[i].mesh === hits[0].object) return resizeHandles[i];
      }
    }
    return null;
  }

  function startResize(handle, event) {
    isResizing = true;
    resizeHandle = handle;
    pushUndo();
    var d = selectedObj.data;
    if (d.size) resizeStartSize = d.size.slice();
    resizeStartRadius = d.radius || 1.5;
    resizeStartHeight = d.size ? d.size[1] : (d.height || 3.0);
    if (handle.handleType === 'top') {
      var camDir = new THREE.Vector3();
      editorCamera.getWorldDirection(camDir);
      camDir.y = 0;
      if (camDir.lengthSq() < 1e-6) camDir.set(0, 0, -1);
      camDir.normalize();
      resizePlane.setFromNormalAndCoplanarPoint(camDir, handle.mesh.position.clone());
    } else {
      var baseY = -1 + (d.position[1] || 0) + 0.25;
      resizePlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, baseY, 0));
    }
    // For corner handles, compute the fixed (opposite) corner in world space
    if (handle.handleType === 'corner' && d.size) {
      resizeSignX = handle.signX;
      resizeSignZ = handle.signZ;
      var isRamp = (d.type === 'ramp' || d.type === 'wedge');
      var hsx = isRamp ? d.size[2] / 2 : d.size[0] / 2;
      var hsz = isRamp ? d.size[0] / 2 : d.size[2] / 2;
      var rot = d.rotation || 0;
      var fixedOff = rotateOffset(-resizeSignX * hsx, -resizeSignZ * hsz, rot);
      resizeFixedWorld.set(d.position[0] + fixedOff.x, 0, d.position[2] + fixedOff.z);
    }
    var rect = editorRenderer.domElement.getBoundingClientRect();
    mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouse, editorCamera);
    raycaster.ray.intersectPlane(resizePlane, resizeStartPoint);
  }

  function updateResize(event) {
    if (!isResizing || !resizeHandle || !selectedObj) return;
    var rect = editorRenderer.domElement.getBoundingClientRect();
    mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouse, editorCamera);
    var pt = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(resizePlane, pt)) return;
    var d = selectedObj.data;
    var usesRadius = (d.type === 'cylinder' || d.type === 'sphere');
    if (resizeHandle.handleType === 'top') {
      var deltaY = pt.y - resizeStartPoint.y;
      var newH = Math.max(0.5, Math.round((resizeStartHeight + deltaY) * 4) / 4);
      if (d.type === 'cylinder') d.height = newH;
      else if (d.size) d.size[1] = newH;
    } else if (resizeHandle.handleType === 'corner' && d.size) {
      var isRamp = (d.type === 'ramp' || d.type === 'wedge');
      var rot = d.rotation || 0;
      // World delta from fixed corner to drag point
      var wdx = pt.x - resizeFixedWorld.x;
      var wdz = pt.z - resizeFixedWorld.z;
      // Un-rotate to local object space
      var local = rotateOffset(wdx, wdz, -rot);
      // local.x / local.z are full sizes (fixed corner to drag corner)
      var newVisualX = Math.max(0.5, Math.round(Math.abs(local.x) * 4) / 4);
      var newVisualZ = Math.max(0.5, Math.round(Math.abs(local.z) * 4) / 4);
      // Map visual extents back to size array (ramps swap X↔Z)
      if (isRamp) {
        d.size[2] = newVisualX;
        d.size[0] = newVisualZ;
      } else {
        d.size[0] = newVisualX;
        d.size[2] = newVisualZ;
      }
      // New center = fixed corner + rotated offset by half the new size
      var centerOff = rotateOffset(resizeSignX * newVisualX / 2, resizeSignZ * newVisualZ / 2, rot);
      d.position[0] = resizeFixedWorld.x + centerOff.x;
      d.position[2] = resizeFixedWorld.z + centerOff.z;
    } else if (resizeHandle.handleType === 'radius' && usesRadius) {
      var cx2 = d.position[0], cz2 = d.position[2];
      d.radius = Math.max(0.25, Math.round(Math.sqrt((pt.x - cx2) * (pt.x - cx2) + (pt.z - cz2) * (pt.z - cz2)) * 4) / 4);
    }
    rebuildSingleObject(selectedObj);
    refreshSelectionVisuals();
    showPropsPanel(d);
    syncAllLinked(d);
  }

  function endResize() {
    isResizing = false;
    resizeHandle = null;
  }

  // ── Selection ──

  function removeAllBoxHelpers() {
    for (var i = 0; i < boxHelpers.length; i++) {
      disposeObject3D(boxHelpers[i]);
    }
    boxHelpers = [];
  }

  function refreshSelectionVisuals() {
    removeAllBoxHelpers();
    removeResizeHandles();
    for (var i = 0; i < selectedObjects.length; i++) {
      var outline = createRotatedOutline(selectedObjects[i], 0x00ff88);
      editorScene.add(outline);
      boxHelpers.push(outline);
    }
    // Spawn selection outline
    if (selectedSpawnEntry && selectedSpawnEntry.mesh) {
      var spawnHelper = new THREE.BoxHelper(selectedSpawnEntry.mesh, 0xffd700);
      editorScene.add(spawnHelper);
      boxHelpers.push(spawnHelper);
    }
    // Target selection outline
    if (selectedTargetEntry && selectedTargetEntry.mesh) {
      var tgtHelper = new THREE.BoxHelper(selectedTargetEntry.mesh, 0xff4444);
      editorScene.add(tgtHelper);
      boxHelpers.push(tgtHelper);
    }
    // Bot selection outline
    if (selectedBotEntry) {
      if (selectedWaypointIndex >= 0 && selectedBotEntry.waypointMeshes && selectedBotEntry.waypointMeshes[selectedWaypointIndex]) {
        var wpHelper = new THREE.BoxHelper(selectedBotEntry.waypointMeshes[selectedWaypointIndex], 0xffff00);
        editorScene.add(wpHelper);
        boxHelpers.push(wpHelper);
      } else if (selectedBotEntry.mesh) {
        var botHelper = new THREE.BoxHelper(selectedBotEntry.mesh, 0x4488ff);
        editorScene.add(botHelper);
        boxHelpers.push(botHelper);
      }
    }
    // Only show resize handles for single object selection
    if (selectedObjects.length === 1) {
      createResizeHandles(selectedObjects[0]);
    }
  }

  function createRotatedOutline(entry, color) {
    var d = entry.data;
    var rot = (d.rotation || 0) * Math.PI / 180;
    var cx = d.position[0], cz = d.position[2];
    var baseY = -1 + (d.position[1] || 0);
    var usesRadius = (d.type === 'cylinder' || d.type === 'sphere');
    var hx, hz, sy;

    if (usesRadius) {
      var r = d.radius || 1.5;
      hx = r; hz = r;
      sy = d.type === 'sphere' ? r * 2 : (d.height || 3.0);
    } else if (d.size) {
      var isRamp = (d.type === 'ramp' || d.type === 'wedge');
      hx = isRamp ? d.size[2] / 2 : d.size[0] / 2;
      hz = isRamp ? d.size[0] / 2 : d.size[2] / 2;
      sy = d.size[1];
    } else {
      return new THREE.BoxHelper(entry.mesh, color);
    }

    var geom = new THREE.BufferGeometry();
    var corners = [
      [-hx, 0, -hz], [hx, 0, -hz], [hx, 0, hz], [-hx, 0, hz],
      [-hx, sy, -hz], [hx, sy, -hz], [hx, sy, hz], [-hx, sy, hz]
    ];
    var indices = [0,1, 1,2, 2,3, 3,0, 4,5, 5,6, 6,7, 7,4, 0,4, 1,5, 2,6, 3,7];
    var positions = [];
    for (var i = 0; i < indices.length; i++) {
      var c = corners[indices[i]];
      positions.push(c[0], c[1], c[2]);
    }
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    var mat = new THREE.LineBasicMaterial({ color: color, depthTest: false, transparent: true });
    var outline = new THREE.LineSegments(geom, mat);
    outline.position.set(cx, baseY, cz);
    outline.rotation.y = rot;
    outline.renderOrder = 998;
    outline.name = 'EditorGroup';
    return outline;
  }

  function selectObject(entry) {
    deselectAll();
    if (!entry) return;
    selectedObjects = [entry];
    selectedObj = entry;
    selectedSpawnEntry = null;
    refreshSelectionVisuals();
    showPropsPanel(entry.data);
  }

  function toggleObjectInSelection(entry) {
    var idx = selectedObjects.indexOf(entry);
    if (idx >= 0) {
      selectedObjects.splice(idx, 1);
    } else {
      selectedObjects.push(entry);
    }
    selectedSpawnEntry = null;
    selectedObj = selectedObjects.length > 0 ? selectedObjects[0] : null;
    refreshSelectionVisuals();
    if (selectedObjects.length === 1) showPropsPanel(selectedObjects[0].data);
    else if (selectedObjects.length > 1) showMultiPropsPanel();
    else propsPanel.classList.add('hidden');
  }

  function selectAllObjects() {
    selectedObjects = editorObjects.slice();
    selectedObj = selectedObjects.length > 0 ? selectedObjects[0] : null;
    selectedSpawnEntry = null;
    refreshSelectionVisuals();
    if (selectedObjects.length === 1) showPropsPanel(selectedObjects[0].data);
    else if (selectedObjects.length > 1) showMultiPropsPanel();
    updateStatusBar();
  }

  function selectSpawnEntry(entry) {
    deselectAll();
    selectedSpawnEntry = entry;
    selectedObj = null;
    selectedObjects = [];
    refreshSelectionVisuals();
    showSpawnPropsPanel(entry.data);
  }

  function deselectAll() {
    selectedObj = null;
    selectedObjects = [];
    selectedSpawnEntry = null;
    selectedTargetEntry = null;
    selectedBotEntry = null;
    selectedWaypointIndex = -1;
    removeAllBoxHelpers();
    removeResizeHandles();
    propsPanel.classList.add('hidden');
  }

  function showPropsPanel(data) {
    propsPanel.classList.remove('hidden');
    document.getElementById('epropTypeRow').style.display = '';
    document.getElementById('epropMultiRow').style.display = 'none';
    document.getElementById('epropType').textContent = SHAPE_NAMES[data.type] || data.type;
    document.getElementById('epropXRow').style.display = '';
    document.getElementById('epropZRow').style.display = '';
    document.getElementById('epropYRow').style.display = '';
    document.getElementById('epropX').value = data.position[0];
    document.getElementById('epropZ').value = data.position[2];
    document.getElementById('epropY').value = data.position[1] || 0;
    document.getElementById('epropRotRow').style.display = '';
    document.getElementById('epropRot').value = data.rotation || 0;
    document.getElementById('epropColor').value = data.color || '#6B5B4F';
    document.getElementById('epropSpawnTeamRow').style.display = 'none';
    document.getElementById('epropMirror').style.display = '';
    hideBotRows();

    var usesRadius = (data.type === 'cylinder' || data.type === 'sphere');
    document.getElementById('epropSizeRow').style.display = usesRadius ? 'none' : '';
    document.getElementById('epropSZRow').style.display = usesRadius ? 'none' : '';
    document.getElementById('epropSYRow').style.display = data.type === 'sphere' ? 'none' : '';
    document.getElementById('epropRadiusRow').style.display = usesRadius ? '' : 'none';
    document.getElementById('epropThicknessRow').style.display = (data.type === 'lshape' || data.type === 'arch') ? '' : 'none';

    if (usesRadius) {
      document.getElementById('epropRadius').value = data.radius || 1.5;
      if (data.type === 'cylinder') document.getElementById('epropSY').value = data.height || 3.0;
    } else {
      document.getElementById('epropSX').value = data.size ? data.size[0] : 2;
      document.getElementById('epropSY').value = data.size ? data.size[1] : 3;
      document.getElementById('epropSZ').value = data.size ? data.size[2] : 2;
    }
    if (data.type === 'lshape') {
      document.getElementById('epropThickness').value = data.thickness || 1.0;
    } else if (data.type === 'arch') {
      document.getElementById('epropThickness').value = data.thickness != null ? data.thickness : 1.4;
    }
  }

  function showMultiPropsPanel() {
    propsPanel.classList.remove('hidden');
    document.getElementById('epropTypeRow').style.display = 'none';
    document.getElementById('epropMultiRow').style.display = '';
    document.getElementById('epropMultiLabel').textContent = selectedObjects.length + ' objects selected';
    document.getElementById('epropXRow').style.display = 'none';
    document.getElementById('epropZRow').style.display = 'none';
    document.getElementById('epropYRow').style.display = 'none';
    document.getElementById('epropSizeRow').style.display = 'none';
    document.getElementById('epropSYRow').style.display = 'none';
    document.getElementById('epropSZRow').style.display = 'none';
    document.getElementById('epropRadiusRow').style.display = 'none';
    document.getElementById('epropThicknessRow').style.display = 'none';
    document.getElementById('epropRotRow').style.display = 'none';
    document.getElementById('epropSpawnTeamRow').style.display = 'none';
    document.getElementById('epropMirror').style.display = 'none';
    hideBotRows();
  }

  function hideBotRows() {
    document.getElementById('epropHeroRow').style.display = 'none';
    document.getElementById('epropPatrolSpeedRow').style.display = 'none';
    document.getElementById('epropWaypointRow').style.display = 'none';
  }

  function showSpawnPropsPanel(data) {
    propsPanel.classList.remove('hidden');
    document.getElementById('epropTypeRow').style.display = '';
    document.getElementById('epropMultiRow').style.display = 'none';
    document.getElementById('epropType').textContent = 'Spawn';
    document.getElementById('epropXRow').style.display = '';
    document.getElementById('epropZRow').style.display = '';
    document.getElementById('epropYRow').style.display = 'none';
    document.getElementById('epropX').value = data.position[0];
    document.getElementById('epropZ').value = data.position[2];
    document.getElementById('epropSizeRow').style.display = 'none';
    document.getElementById('epropSYRow').style.display = 'none';
    document.getElementById('epropSZRow').style.display = 'none';
    document.getElementById('epropRadiusRow').style.display = 'none';
    document.getElementById('epropThicknessRow').style.display = 'none';
    document.getElementById('epropRotRow').style.display = 'none';
    document.getElementById('epropSpawnTeamRow').style.display = '';
    document.getElementById('epropSpawnTeam').value = data.team || 0;
    var facingRow = document.getElementById('epropSpawnFacingRow');
    if (facingRow) {
      facingRow.style.display = '';
      // Absent means 0 — show the 0 rather than an empty box, because a blank
      // field reads as "unset/unknown" when the spawn is in fact firmly facing -Z.
      document.getElementById('epropSpawnFacing').value = Math.round(data.facing || 0);
    }
    document.getElementById('epropMirror').style.display = '';
    hideBotRows();
  }

  // ── Target selection & properties ──

  function selectTargetEntry(entry) {
    deselectAll();
    selectedTargetEntry = entry;
    refreshSelectionVisuals();
    showTargetPropsPanel(entry.data);
  }

  function showTargetPropsPanel(data) {
    propsPanel.classList.remove('hidden');
    document.getElementById('epropTypeRow').style.display = '';
    document.getElementById('epropMultiRow').style.display = 'none';
    document.getElementById('epropType').textContent = 'Target';
    document.getElementById('epropXRow').style.display = '';
    document.getElementById('epropZRow').style.display = '';
    document.getElementById('epropYRow').style.display = '';
    document.getElementById('epropX').value = data.position[0];
    document.getElementById('epropZ').value = data.position[2];
    document.getElementById('epropY').value = data.position[1] || 0;
    document.getElementById('epropSizeRow').style.display = 'none';
    document.getElementById('epropSYRow').style.display = 'none';
    document.getElementById('epropSZRow').style.display = 'none';
    document.getElementById('epropRadiusRow').style.display = 'none';
    document.getElementById('epropThicknessRow').style.display = 'none';
    document.getElementById('epropRotRow').style.display = 'none';
    document.getElementById('epropSpawnTeamRow').style.display = 'none';
    document.getElementById('epropMirror').style.display = 'none';
    hideBotRows();
  }

  // ── Bot selection & properties ──

  function selectBotEntry(entry, waypointIdx) {
    deselectAll();
    selectedBotEntry = entry;
    selectedWaypointIndex = (waypointIdx !== undefined) ? waypointIdx : -1;
    refreshSelectionVisuals();
    showBotPropsPanel(entry.data);
  }

  function showBotPropsPanel(data) {
    propsPanel.classList.remove('hidden');
    document.getElementById('epropTypeRow').style.display = '';
    document.getElementById('epropMultiRow').style.display = 'none';
    document.getElementById('epropType').textContent = 'Bot';
    document.getElementById('epropXRow').style.display = 'none';
    document.getElementById('epropZRow').style.display = 'none';
    // Show Y row for waypoint elevation editing
    var path = data.patrolPath || [];
    var wpIdx = (selectedBotEntry && selectedWaypointIndex >= 0) ? selectedWaypointIndex : 0;
    if (path.length > 0 && wpIdx < path.length) {
      document.getElementById('epropYRow').style.display = '';
      document.getElementById('epropY').value = path[wpIdx][1] || 0;
    } else {
      document.getElementById('epropYRow').style.display = 'none';
    }
    document.getElementById('epropSizeRow').style.display = 'none';
    document.getElementById('epropSYRow').style.display = 'none';
    document.getElementById('epropSZRow').style.display = 'none';
    document.getElementById('epropRadiusRow').style.display = 'none';
    document.getElementById('epropThicknessRow').style.display = 'none';
    document.getElementById('epropRotRow').style.display = 'none';
    document.getElementById('epropSpawnTeamRow').style.display = 'none';
    document.getElementById('epropMirror').style.display = 'none';
    // Show bot-specific rows
    document.getElementById('epropHeroRow').style.display = '';
    document.getElementById('epropHeroSelect').value = data.heroId || 'marksman';
    document.getElementById('epropPatrolSpeedRow').style.display = '';
    document.getElementById('epropPatrolSpeed').value = data.patrolSpeed || 3.0;
    document.getElementById('epropWaypointRow').style.display = '';
    var wpCount = (data.patrolPath || []).length;
    document.getElementById('epropWaypointCount').textContent = wpCount + ' waypoint' + (wpCount !== 1 ? 's' : '');
  }

  function applyPropsToSelected() {
    // Target properties
    if (selectedTargetEntry) {
      pushUndo();
      var tgt = selectedTargetEntry.data;
      tgt.position[0] = parseFloat(document.getElementById('epropX').value) || 0;
      tgt.position[1] = parseFloat(document.getElementById('epropY').value) || 0;
      tgt.position[2] = parseFloat(document.getElementById('epropZ').value) || 0;
      rebuildTargetMeshes();
      for (var rti = 0; rti < targetEntries.length; rti++) {
        if (targetEntries[rti].data === tgt) { selectTargetEntry(targetEntries[rti]); break; }
      }
      return;
    }

    // Bot properties
    if (selectedBotEntry) {
      pushUndo();
      var bot = selectedBotEntry.data;
      bot.heroId = document.getElementById('epropHeroSelect').value || 'marksman';
      bot.patrolSpeed = parseFloat(document.getElementById('epropPatrolSpeed').value) || 3.0;
      // Apply Y to selected waypoint (or first waypoint if body selected)
      var yVal = parseFloat(document.getElementById('epropY').value) || 0;
      var wpApplyIdx = (selectedWaypointIndex >= 0) ? selectedWaypointIndex : 0;
      if (bot.patrolPath && wpApplyIdx < bot.patrolPath.length) {
        bot.patrolPath[wpApplyIdx][1] = yVal;
      }
      rebuildBotMeshes();
      for (var rbi = 0; rbi < botEntries.length; rbi++) {
        if (botEntries[rbi].data === bot) { selectBotEntry(botEntries[rbi], selectedWaypointIndex); break; }
      }
      return;
    }

    if (selectedSpawnEntry) {
      pushUndo();
      var sp = selectedSpawnEntry.data;
      sp.position[0] = parseFloat(document.getElementById('epropX').value) || 0;
      sp.position[2] = parseFloat(document.getElementById('epropZ').value) || 0;
      var teamSel = document.getElementById('epropSpawnTeam');
      if (teamSel) sp.team = parseInt(teamSel.value, 10) || 0;
      var facingIn = document.getElementById('epropSpawnFacing');
      if (facingIn) {
        var fdeg = parseFloat(facingIn.value);
        if (!isFinite(fdeg)) fdeg = 0;
        fdeg = fdeg % 360;
        if (fdeg < 0) fdeg += 360;
        sp.facing = fdeg;
      }
      // Sync linked spawn positions and facing (but NOT team)
      syncAllLinkedSpawns(sp);
      rebuildSpawnMeshes();
      // Re-select the spawn after rebuild
      for (var si = 0; si < spawnEntries.length; si++) {
        if (spawnEntries[si].data === sp) { selectSpawnEntry(spawnEntries[si]); break; }
      }
      return;
    }

    if (selectedObjects.length > 1) {
      // Multi-select: only color applies
      pushUndo();
      var color = document.getElementById('epropColor').value;
      for (var i = 0; i < selectedObjects.length; i++) {
        selectedObjects[i].data.color = color;
        rebuildSingleObject(selectedObjects[i]);
      }
      refreshSelectionVisuals();
      return;
    }

    if (!selectedObj) return;
    pushUndo();
    var d = selectedObj.data;
    d.position[0] = parseFloat(document.getElementById('epropX').value) || 0;
    d.position[2] = parseFloat(document.getElementById('epropZ').value) || 0;
    d.position[1] = parseFloat(document.getElementById('epropY').value) || 0;
    d.rotation = parseFloat(document.getElementById('epropRot').value) || 0;
    d.color = document.getElementById('epropColor').value;

    var usesRadius = (d.type === 'cylinder' || d.type === 'sphere');
    if (usesRadius) {
      d.radius = Math.max(0.25, parseFloat(document.getElementById('epropRadius').value) || 1.5);
      if (d.type === 'cylinder') d.height = Math.max(0.5, parseFloat(document.getElementById('epropSY').value) || 3.0);
    } else {
      if (!d.size) d.size = [2, 3, 2];
      d.size[0] = Math.max(0.5, parseFloat(document.getElementById('epropSX').value) || 2);
      d.size[1] = Math.max(0.5, parseFloat(document.getElementById('epropSY').value) || 3);
      d.size[2] = Math.max(0.5, parseFloat(document.getElementById('epropSZ').value) || 2);
    }
    if (d.type === 'lshape') {
      d.thickness = Math.max(0.25, parseFloat(document.getElementById('epropThickness').value) || 1.0);
    } else if (d.type === 'arch') {
      d.thickness = Math.max(0.25, parseFloat(document.getElementById('epropThickness').value) || 1.4);
    }

    rebuildSingleObject(selectedObj);
    refreshSelectionVisuals();
    syncAllLinked(d);
  }

  function rebuildSingleObject(entry) {
    disposeObject3D(entry.mesh);
    if (arena) {
      var oldBoxes = entry.mesh.userData.colliderBoxes;
      if (oldBoxes) {
        for (var ci = oldBoxes.length - 1; ci >= 0; ci--) {
          var idx = arena.colliders.indexOf(oldBoxes[ci]);
          if (idx >= 0) arena.colliders.splice(idx, 1);
        }
      }
      var solidIdx = arena.solids.indexOf(entry.mesh);
      if (solidIdx >= 0) arena.solids.splice(solidIdx, 1);
    }
    var newMesh = buildSingleMesh(entry.data);
    if (newMesh) {
      if (arena) {
        arena.group.add(newMesh);
        arena.solids.push(newMesh);
        var meshColliders = window.computeColliderForMesh(newMesh);
        newMesh.userData.colliderBoxes = meshColliders;
        for (var ci = 0; ci < meshColliders.length; ci++) arena.colliders.push(meshColliders[ci]);
      } else {
        newMesh.name = 'EditorGroup';
        editorScene.add(newMesh);
      }
      entry.mesh = newMesh;
    }
  }

  // ── Object manipulation ──

  function addObject(type) {
    var obj = {
      id: 'obj_' + (++_nextId),
      type: type,
      position: [0, 0, 0],
      rotation: 0,
      color: '#6B5B4F'
    };
    if (type === 'box') {
      obj.size = [2.5, 3.0, 2.0];
    } else if (type === 'cylinder') {
      obj.radius = 1.5;
      obj.height = 3.0;
    } else if (type === 'sphere') {
      obj.radius = 1.5;
    } else if (type === 'ramp') {
      obj.size = [4, 2, 6];
      obj.color = '#4A4A4A';
    } else if (type === 'wedge') {
      obj.size = [2.5, 3.0, 4.0];
      obj.color = '#5A5A5A';
    } else if (type === 'lshape') {
      obj.size = [4, 3, 4];
      obj.thickness = 1.0;
    } else if (type === 'arch') {
      obj.size = [5, 4, 1.5];
      obj.thickness = 1.4;
      obj.color = '#7A6A55';
    }
    return obj;
  }

  function placeObjectAt(type, worldX, worldZ) {
    pushUndo();
    var obj = addObject(type);
    obj.position[0] = snapToGrid(worldX);
    obj.position[2] = snapToGrid(worldZ);

    var entry = addObjToScene(obj);
    if (entry) selectObject(entry);

    if (mirrorMode === 'quad') {
      var onZAxis = Math.abs(obj.position[2]) < 0.3;
      var onXAxis = Math.abs(obj.position[0]) < 0.3;
      if (onZAxis && onXAxis) {
        // Center — just one copy
      } else if (onZAxis) {
        // On Z axis — X-mirror pair only
        var mirX = mirrorObjDataLinked(obj, 'x');
        rebuildSingleObject(entry);
        addObjToScene(mirX);
      } else if (onXAxis) {
        // On X axis — Z-mirror pair only
        var mirZ = mirrorObjDataLinked(obj, 'z');
        rebuildSingleObject(entry);
        addObjToScene(mirZ);
      } else {
        // Full quad: 4 objects
        var qgId = generateQuadGroupId();
        obj.quadGroupId = qgId;
        obj.quadRole = 'original';
        delete obj.mirrorPairId;
        delete obj.mirrorAxis;

        var rot = obj.rotation || 0;
        var ox = obj.position[0], oz = obj.position[2];

        var qRot90 = JSON.parse(JSON.stringify(obj));
        qRot90.id = 'obj_' + (++_nextId);
        qRot90.position[0] = -oz;
        qRot90.position[2] = ox;
        qRot90.rotation = (rot + 270) % 360;
        qRot90.quadRole = 'rot90';

        var qRot180 = JSON.parse(JSON.stringify(obj));
        qRot180.id = 'obj_' + (++_nextId);
        qRot180.position[0] = -ox;
        qRot180.position[2] = -oz;
        qRot180.rotation = (rot + 180) % 360;
        qRot180.quadRole = 'rot180';

        var qRot270 = JSON.parse(JSON.stringify(obj));
        qRot270.id = 'obj_' + (++_nextId);
        qRot270.position[0] = oz;
        qRot270.position[2] = -ox;
        qRot270.rotation = (rot + 90) % 360;
        qRot270.quadRole = 'rot270';

        rebuildSingleObject(entry);
        addObjToScene(qRot90);
        addObjToScene(qRot180);
        addObjToScene(qRot270);
      }
    } else if (mirrorMode !== 'off') {
      var onAxis = (mirrorMode === 'z' && Math.abs(obj.position[2]) < 0.3) ||
                   (mirrorMode === 'x' && Math.abs(obj.position[0]) < 0.3);
      if (!onAxis) {
        var mirrored = mirrorObjDataLinked(obj, mirrorMode);
        rebuildSingleObject(entry);
        addObjToScene(mirrored);
      }
    }

    updateStatusBar();
  }

  // ── Team assignment for mirrored / quad partner spawns ──────────────────────────
  //
  // A team-mode map has ONE team axis: the axis whose sign separates the two teams. Every
  // shipped TDM map obeys this — Arena and Tower split on Z (team 1 at z<0, team 2 at z>0,
  // and BOTH x-sides of a base carry the SAME team: x=±3.5 are both team 1); Quadrants
  // splits on X. So a partner reflected ACROSS the team axis belongs to the other team, and
  // one reflected along the perpendicular axis stays on its own team.
  //
  // "Give the partner the opposite team" is therefore WRONG: applied to an x-mirror on
  // Arena it drops a team-2 spawn into team 1's back line.
  //
  // Partners used to be hard-coded `team: 0`. That is not "teamless" — modeFFA's
  // spawnCandidates() treats team 0 as ANY team (a wildcard), so in TDM those points were
  // claimable by BOTH sides and a player could spawn inside the enemy base.

  // Which axis separates team 1 from team 2 in the spawns placed so far? null = the map
  // does not say yet (the first mirrored pair is what establishes it).
  function deriveTeamAxis(spawns) {
    var t1 = [], t2 = [];
    for (var i = 0; i < spawns.length; i++) {
      if (spawns[i].team === 1) t1.push(spawns[i].position);
      else if (spawns[i].team === 2) t2.push(spawns[i].position);
    }
    if (!t1.length || !t2.length) return null;
    var AXES = [{ key: 'x', idx: 0 }, { key: 'z', idx: 2 }];
    for (var a = 0; a < AXES.length; a++) {
      var idx = AXES[a].idx;
      var min1 = Infinity, max1 = -Infinity, min2 = Infinity, max2 = -Infinity;
      for (var p = 0; p < t1.length; p++) { min1 = Math.min(min1, t1[p][idx]); max1 = Math.max(max1, t1[p][idx]); }
      for (var q = 0; q < t2.length; q++) { min2 = Math.min(min2, t2[q][idx]); max2 = Math.max(max2, t2[q][idx]); }
      if (max1 < min2 || max2 < min1) return AXES[a].key;   // cleanly separated -> the team axis
    }
    return null;
  }

  // The team a mirrored/quad partner must carry: same side of the team axis as its primary
  // -> same team; opposite side -> the other team. A teamless (FFA) primary stays teamless.
  // axisHint is the symmetry the user is applying; it is consulted only until the map has
  // both teams on it to derive from. Quad declares BOTH symmetries at once, so it passes no
  // hint and falls back to Z — the axis Arena, Tower and the editor's own default map use.
  function spawnPartnerTeam(primaryTeam, primaryPos, partnerPos, spawns, axisHint) {
    if (primaryTeam !== 1 && primaryTeam !== 2) return 0;
    var axis = deriveTeamAxis(spawns) || axisHint || 'z';
    var idx = (axis === 'x') ? 0 : 2;
    var sameSide = (primaryPos[idx] < 0) === (partnerPos[idx] < 0);
    return sameSide ? primaryTeam : (primaryTeam === 1 ? 2 : 1);
  }

  // The ONE place a partner spawn is created. Every mirror/quad partner goes through here,
  // so a partner's team cannot be hard-coded by hand — which is exactly how they all ended
  // up as team-0 wildcards.
  function pushPartnerSpawn(spawns, primary, partnerPos, axisHint, props) {
    var data = {
      id: 'spawn_' + (_nextSpawnId++),
      position: partnerPos,
      team: spawnPartnerTeam(primary.team, primary.position, partnerPos, spawns, axisHint)
    };
    for (var k in props) {
      if (Object.prototype.hasOwnProperty.call(props, k)) data[k] = props[k];
    }
    spawns.push(data);
    return data;
  }

  // task 113: the PRIMARY spawn's team, decided by GEOMETRY — the same side-of-the-team-axis
  // rule B3 gave partners, so two clicks in the same base can no longer come out as opposing
  // teams. The old code assigned by a running 1,2,1,2 counter that ignored WHERE you clicked:
  // with mirror OFF, a second click in the same base got the ENEMY team (a player spawning in
  // the enemy base). This reads the side instead — deterministic, no counter — and it agrees
  // with pushPartnerSpawn, so a primary and its mirror partner always land on opposite teams.
  // The divider is the axis origin (0), which is the geometric centre the shipped maps mirror
  // across — not a tuned constant.
  function autoTeamForPrimary(sx, sz, spawns) {
    var axis = deriveTeamAxis(spawns) || 'z';        // same fallback chain as spawnPartnerTeam
    var idx = (axis === 'x') ? 0 : 2;
    var neg = ((idx === 0) ? sx : sz) < 0;           // which side of the team axis
    var s1 = 0, n1 = 0, s2 = 0, n2 = 0;              // learn which sign each team occupies
    for (var i = 0; i < spawns.length; i++) {
      var t = spawns[i].team;
      if (t === 1) { s1 += spawns[i].position[idx]; n1++; }
      else if (t === 2) { s2 += spawns[i].position[idx]; n2++; }
    }
    if (n1 && neg === ((s1 / n1) < 0)) return 1;      // same side as team 1's spawns
    if (n2 && neg === ((s2 / n2) < 0)) return 2;      // same side as team 2's spawns
    if (n1 && !n2) return 2;                          // only team 1 placed so far -> opposite side
    if (n2 && !n1) return 1;
    return neg ? 1 : 2;   // empty map: convention — negative side is team 1 (the editor's default axis)
  }

  function placeSpawnAt(worldX, worldZ) {
    pushUndo();
    var spawns = getOrCreateCurrentSpawns();   // genuinely adding — create the mode array
    var sx = snapToGrid(worldX);
    var sz = snapToGrid(worldZ);
    // Auto-assign team: FFA is teamless; TDM/CTF is decided by geometry (task 113), not a counter.
    var team = (_currentSpawnMode === 'ffa') ? 0 : autoTeamForPrimary(sx, sz, spawns);

    var spawnData = {
      id: 'spawn_' + (_nextSpawnId++),
      position: [sx, 0, sz],
      team: team
    };
    spawns.push(spawnData);

    // Mirror/quad spawn placement
    if (mirrorMode === 'quad') {
      var onZAxis = Math.abs(sz) < 0.3;
      var onXAxis = Math.abs(sx) < 0.3;
      if (onZAxis && onXAxis) {
        // Center — just one spawn
      } else if (onZAxis) {
        // On Z axis — X-mirror pair only
        var pairId = generateSpawnMirrorPairId();
        spawnData.mirrorPairId = pairId;
        spawnData.mirrorAxis = 'x';
        pushPartnerSpawn(spawns, spawnData, [-sx, 0, sz], 'x', {
          mirrorPairId: pairId,
          mirrorAxis: 'x'
        });
      } else if (onXAxis) {
        // On X axis — Z-mirror pair only
        var pairIdZ = generateSpawnMirrorPairId();
        spawnData.mirrorPairId = pairIdZ;
        spawnData.mirrorAxis = 'z';
        pushPartnerSpawn(spawns, spawnData, [sx, 0, -sz], 'z', {
          mirrorPairId: pairIdZ,
          mirrorAxis: 'z'
        });
      } else {
        // Full quad: 4 spawns. Quad declares both symmetries, so no axis hint — the team
        // axis is derived from the map if it has one, else Z (see spawnPartnerTeam).
        var qgId = generateSpawnQuadGroupId();
        spawnData.quadGroupId = qgId;
        spawnData.quadRole = 'original';
        pushPartnerSpawn(spawns, spawnData, [-sz, 0, sx], null, {
          quadGroupId: qgId,
          quadRole: 'rot90'
        });
        pushPartnerSpawn(spawns, spawnData, [-sx, 0, -sz], null, {
          quadGroupId: qgId,
          quadRole: 'rot180'
        });
        pushPartnerSpawn(spawns, spawnData, [sz, 0, -sx], null, {
          quadGroupId: qgId,
          quadRole: 'rot270'
        });
      }
    } else if (mirrorMode !== 'off') {
      var onAxis = (mirrorMode === 'z' && Math.abs(sz) < 0.3) ||
                   (mirrorMode === 'x' && Math.abs(sx) < 0.3);
      if (!onAxis) {
        var mpId = generateSpawnMirrorPairId();
        spawnData.mirrorPairId = mpId;
        spawnData.mirrorAxis = mirrorMode;
        var mirPos = [sx, 0, sz];
        if (mirrorMode === 'z') mirPos[2] = -sz;
        else if (mirrorMode === 'x') mirPos[0] = -sx;
        pushPartnerSpawn(spawns, spawnData, mirPos, mirrorMode, {
          mirrorPairId: mpId,
          mirrorAxis: mirrorMode
        });
      }
    }

    rebuildSpawnMeshes();
    // Select the new spawn
    for (var si = 0; si < spawnEntries.length; si++) {
      if (spawnEntries[si].data === spawnData) { selectSpawnEntry(spawnEntries[si]); break; }
    }
    updateStatusBar();
  }

  // ── Training entity placement ──

  function placeTargetAt(worldX, worldZ) {
    pushUndo();
    ensureTrainingArrays();
    var data = {
      id: 'tgt_' + (_nextTargetId++),
      position: [snapToGrid(worldX), 0, snapToGrid(worldZ)]
    };
    mapData.trainingTargets.push(data);
    rebuildTargetMeshes();
    for (var i = 0; i < targetEntries.length; i++) {
      if (targetEntries[i].data === data) { selectTargetEntry(targetEntries[i]); break; }
    }
    updateStatusBar();
  }

  function placeBotAt(worldX, worldZ) {
    pushUndo();
    ensureTrainingArrays();
    var sx = snapToGrid(worldX);
    var sz = snapToGrid(worldZ);
    var data = {
      id: 'bot_' + (_nextBotId++),
      heroId: 'marksman',
      patrolSpeed: 3.0,
      patrolPath: [[sx, 0, sz]]
    };
    mapData.trainingBots.push(data);
    rebuildBotMeshes();
    for (var i = 0; i < botEntries.length; i++) {
      if (botEntries[i].data === data) { selectBotEntry(botEntries[i], 0); break; }
    }
    updateStatusBar();
  }

  function addWaypointToSelectedBot() {
    if (!selectedBotEntry) return;
    pushUndo();
    var path = selectedBotEntry.data.patrolPath;
    if (!path) { path = []; selectedBotEntry.data.patrolPath = path; }
    var last = path.length > 0 ? path[path.length - 1] : [0, 0, 0];
    var newWp = [last[0] + 5, last[1] || 0, last[2]];
    path.push(newWp);
    var botData = selectedBotEntry.data;
    rebuildBotMeshes();
    for (var i = 0; i < botEntries.length; i++) {
      if (botEntries[i].data === botData) { selectBotEntry(botEntries[i], path.length - 1); break; }
    }
    updateStatusBar();
  }

  function deleteSelected() {
    // Delete target
    if (selectedTargetEntry) {
      pushUndo();
      var tgtIdx = mapData.trainingTargets.indexOf(selectedTargetEntry.data);
      if (tgtIdx >= 0) mapData.trainingTargets.splice(tgtIdx, 1);
      rebuildTargetMeshes();
      deselectAll();
      updateStatusBar();
      return;
    }

    // Delete bot or bot waypoint
    if (selectedBotEntry) {
      pushUndo();
      if (selectedWaypointIndex >= 0) {
        // Delete individual waypoint
        var path = selectedBotEntry.data.patrolPath;
        if (path && path.length > 1) {
          path.splice(selectedWaypointIndex, 1);
          var botData = selectedBotEntry.data;
          rebuildBotMeshes();
          // Re-select the bot body
          for (var rbi = 0; rbi < botEntries.length; rbi++) {
            if (botEntries[rbi].data === botData) { selectBotEntry(botEntries[rbi], -1); break; }
          }
        } else {
          // Last waypoint: delete entire bot
          var bIdx = mapData.trainingBots.indexOf(selectedBotEntry.data);
          if (bIdx >= 0) mapData.trainingBots.splice(bIdx, 1);
          rebuildBotMeshes();
          deselectAll();
        }
      } else {
        // Delete entire bot
        var bIdx2 = mapData.trainingBots.indexOf(selectedBotEntry.data);
        if (bIdx2 >= 0) mapData.trainingBots.splice(bIdx2, 1);
        rebuildBotMeshes();
        deselectAll();
      }
      updateStatusBar();
      return;
    }

    if (selectedSpawnEntry) {
      pushUndo();
      var spawns = getCurrentSpawns();
      // Collect linked spawns to delete (mirror partner or quad group)
      var toRemove = [selectedSpawnEntry.data];
      var partner = findSpawnMirrorPartner(selectedSpawnEntry.data);
      if (partner) toRemove.push(partner);
      var quadMembers = findSpawnQuadGroupData(selectedSpawnEntry.data);
      for (var qi = 0; qi < quadMembers.length; qi++) {
        if (toRemove.indexOf(quadMembers[qi]) < 0) toRemove.push(quadMembers[qi]);
      }
      for (var ri = 0; ri < toRemove.length; ri++) {
        var spIdx = spawns.indexOf(toRemove[ri]);
        if (spIdx >= 0) spawns.splice(spIdx, 1);
      }
      rebuildSpawnMeshes();
      deselectAll();
      updateStatusBar();
      return;
    }

    if (selectedObjects.length === 0) return;
    pushUndo();

    // Collect all entries to delete (including mirror/quad partners)
    var toDelete = [];
    for (var i = 0; i < selectedObjects.length; i++) {
      var entry = selectedObjects[i];
      if (toDelete.indexOf(entry) < 0) toDelete.push(entry);
      var partnerEntry = findMirrorPartnerEntry(entry.data);
      if (partnerEntry && toDelete.indexOf(partnerEntry) < 0) toDelete.push(partnerEntry);
      var quadEntries = findQuadGroupEntries(entry.data);
      for (var q = 0; q < quadEntries.length; q++) {
        if (toDelete.indexOf(quadEntries[q]) < 0) toDelete.push(quadEntries[q]);
      }
    }

    for (var j = 0; j < toDelete.length; j++) {
      removeObjectEntry(toDelete[j]);
    }
    deselectAll();
    updateStatusBar();
  }

  function removeObjectEntry(entry) {
    disposeObject3D(entry.mesh);
    if (arena) {
      var oldBoxes = entry.mesh.userData.colliderBoxes;
      if (oldBoxes) {
        for (var ci = oldBoxes.length - 1; ci >= 0; ci--) {
          var cidx = arena.colliders.indexOf(oldBoxes[ci]);
          if (cidx >= 0) arena.colliders.splice(cidx, 1);
        }
      }
      var solidIdx = arena.solids.indexOf(entry.mesh);
      if (solidIdx >= 0) arena.solids.splice(solidIdx, 1);
    }
    var idx = editorObjects.indexOf(entry);
    if (idx >= 0) editorObjects.splice(idx, 1);
    var dataIdx = mapData.objects.indexOf(entry.data);
    if (dataIdx >= 0) mapData.objects.splice(dataIdx, 1);
  }

  function duplicateSelected() {
    // task-091 (D2): a selected spawn duplicates too (Ctrl+D). Mirrors the object
    // branches below but uses the spawn id/group generators; JSON-clone carries the
    // 089 `facing` field. Offset +2/+2 like objects so the copy lands next to the source.
    if (selectedSpawnEntry) {
      pushUndo();
      var ssrc = selectedSpawnEntry.data;
      var sSpawns = getOrCreateCurrentSpawns();
      var sFirst = null;
      if (ssrc.quadGroupId) {
        var nSqg = generateSpawnQuadGroupId();
        var sGroup = [ssrc].concat(findSpawnQuadGroupData(ssrc));
        for (var sg = 0; sg < sGroup.length; sg++) {
          var sc = JSON.parse(JSON.stringify(sGroup[sg]));
          sc.id = 'spawn_' + (_nextSpawnId++);
          sc.position[0] += 2; sc.position[2] += 2;
          sc.quadGroupId = nSqg;
          delete sc.mirrorPairId; delete sc.mirrorAxis;
          sSpawns.push(sc);
          if (sg === 0) sFirst = sc;
        }
      } else {
        var sPartner = findSpawnMirrorPartner(ssrc);
        if (sPartner) {
          var nSmp = generateSpawnMirrorPairId();
          var sc1 = JSON.parse(JSON.stringify(ssrc));
          sc1.id = 'spawn_' + (_nextSpawnId++);
          sc1.position[0] += 2; sc1.position[2] += 2;
          sc1.mirrorPairId = nSmp;
          var sc2 = JSON.parse(JSON.stringify(sPartner));
          sc2.id = 'spawn_' + (_nextSpawnId++);
          sc2.position[0] += 2; sc2.position[2] += 2;
          sc2.mirrorPairId = nSmp;
          sSpawns.push(sc1); sSpawns.push(sc2);
          sFirst = sc1;
        } else {
          var sc0 = JSON.parse(JSON.stringify(ssrc));
          sc0.id = 'spawn_' + (_nextSpawnId++);
          sc0.position[0] += 2; sc0.position[2] += 2;
          delete sc0.mirrorPairId; delete sc0.mirrorAxis;
          delete sc0.quadGroupId; delete sc0.quadRole;
          sSpawns.push(sc0);
          sFirst = sc0;
        }
      }
      rebuildSpawnMeshes();
      if (sFirst) {
        for (var sfi = 0; sfi < spawnEntries.length; sfi++) {
          if (spawnEntries[sfi].data === sFirst) { selectSpawnEntry(spawnEntries[sfi]); break; }
        }
      }
      updateStatusBar();
      return;
    }

    if (!selectedObj) return;
    pushUndo();
    var src = selectedObj.data;

    if (src.quadGroupId) {
      var newQgId = generateQuadGroupId();
      var groupData = [src].concat(findQuadGroupData(src));
      var firstEntry = null;
      for (var g = 0; g < groupData.length; g++) {
        var obj = JSON.parse(JSON.stringify(groupData[g]));
        obj.id = 'obj_' + (++_nextId);
        obj.position[0] += 2;
        obj.position[2] += 2;
        obj.quadGroupId = newQgId;
        delete obj.mirrorPairId;
        var e = addObjToScene(obj);
        if (g === 0 && e) firstEntry = e;
      }
      if (firstEntry) selectObject(firstEntry);
    } else {
      var partner = findMirrorPartner(src);
      if (partner) {
        var newPairId = generateMirrorPairId();
        var obj1 = JSON.parse(JSON.stringify(src));
        obj1.id = 'obj_' + (++_nextId);
        obj1.position[0] += 2;
        obj1.position[2] += 2;
        obj1.mirrorPairId = newPairId;
        var obj2 = JSON.parse(JSON.stringify(partner));
        obj2.id = 'obj_' + (++_nextId);
        obj2.position[0] += 2;
        obj2.position[2] += 2;
        obj2.mirrorPairId = newPairId;
        var entry1 = addObjToScene(obj1);
        addObjToScene(obj2);
        if (entry1) selectObject(entry1);
      } else {
        var obj = JSON.parse(JSON.stringify(src));
        obj.id = 'obj_' + (++_nextId);
        obj.position[0] += 2;
        obj.position[2] += 2;
        delete obj.mirrorPairId;
        delete obj.mirrorAxis;
        delete obj.quadGroupId;
        delete obj.quadRole;
        var entry = addObjToScene(obj);
        if (entry) selectObject(entry);
      }
    }
    updateStatusBar();
  }

  // ── Copy / Paste ──

  function copySelected() {
    // task-091 (D2): copy a selected spawn (and its linked mirror/quad partners).
    if (selectedSpawnEntry) {
      var sItems = [];
      var sSeen = {};
      var sd0 = selectedSpawnEntry.data;
      sSeen[sd0.id] = true;
      sItems.push(JSON.parse(JSON.stringify(sd0)));
      var sPart = findSpawnMirrorPartner(sd0);
      if (sPart && !sSeen[sPart.id]) { sSeen[sPart.id] = true; sItems.push(JSON.parse(JSON.stringify(sPart))); }
      var sQ = findSpawnQuadGroupData(sd0);
      for (var sqi = 0; sqi < sQ.length; sqi++) {
        if (!sSeen[sQ[sqi].id]) { sSeen[sQ[sqi].id] = true; sItems.push(JSON.parse(JSON.stringify(sQ[sqi]))); }
      }
      clipboard = sItems;
      clipboardKind = 'spawn';
      showEditorToast('Copied ' + sItems.length + ' spawn' + (sItems.length > 1 ? 's' : ''));
      return;
    }

    if (selectedObjects.length === 0) return;
    var items = [];
    var seen = {};
    for (var i = 0; i < selectedObjects.length; i++) {
      var d = selectedObjects[i].data;
      if (seen[d.id]) continue;
      seen[d.id] = true;
      items.push(JSON.parse(JSON.stringify(d)));
      // Include mirror partner if linked
      var partner = findMirrorPartner(d);
      if (partner && !seen[partner.id]) {
        seen[partner.id] = true;
        items.push(JSON.parse(JSON.stringify(partner)));
      }
      // Include quad group members
      var qMembers = findQuadGroupData(d);
      for (var q = 0; q < qMembers.length; q++) {
        if (!seen[qMembers[q].id]) {
          seen[qMembers[q].id] = true;
          items.push(JSON.parse(JSON.stringify(qMembers[q])));
        }
      }
    }
    clipboard = items;
    clipboardKind = 'object';   // task-091 (D2): route paste back to geometry
    showEditorToast('Copied ' + items.length + ' object' + (items.length > 1 ? 's' : ''));
  }

  function pasteClipboard() {
    if (!clipboard || clipboard.length === 0) return;
    pushUndo();

    var fakeEvent = { clientX: window.innerWidth / 2, clientY: window.innerHeight / 2 };
    var gp = getGroundPoint(fakeEvent);
    if (!gp) return;

    var baseObj = clipboard[0];
    var offsetX = snapToGrid(gp.x - baseObj.position[0]);
    var offsetZ = snapToGrid(gp.z - baseObj.position[2]);

    // task-091 (D2): a spawn clipboard pastes into the CURRENT spawn mode, re-IDing
    // spawn ids and the smp_/sqg_ groups (not the object mp_/qg_ generators).
    if (clipboardKind === 'spawn') {
      var pSpawns = getOrCreateCurrentSpawns();
      var pSmp = {}, pSqg = {};
      var pFirst = null;
      for (var pi = 0; pi < clipboard.length; pi++) {
        var s = JSON.parse(JSON.stringify(clipboard[pi]));
        s.id = 'spawn_' + (_nextSpawnId++);
        s.position[0] += offsetX; s.position[2] += offsetZ;
        if (s.mirrorPairId) { if (!pSmp[s.mirrorPairId]) pSmp[s.mirrorPairId] = generateSpawnMirrorPairId(); s.mirrorPairId = pSmp[s.mirrorPairId]; }
        if (s.quadGroupId) { if (!pSqg[s.quadGroupId]) pSqg[s.quadGroupId] = generateSpawnQuadGroupId(); s.quadGroupId = pSqg[s.quadGroupId]; }
        pSpawns.push(s);
        if (pi === 0) pFirst = s;
      }
      rebuildSpawnMeshes();
      if (pFirst) {
        for (var pfi = 0; pfi < spawnEntries.length; pfi++) {
          if (spawnEntries[pfi].data === pFirst) { selectSpawnEntry(spawnEntries[pfi]); break; }
        }
      }
      updateStatusBar();
      showEditorToast('Pasted');
      return;
    }

    // Map old IDs to new IDs, old mirrorPairIds to new, old quadGroupIds to new
    var idMap = {};
    var mpMap = {};
    var qgMap = {};
    var firstEntry = null;

    for (var i = 0; i < clipboard.length; i++) {
      var obj = JSON.parse(JSON.stringify(clipboard[i]));
      var oldId = obj.id;
      obj.id = 'obj_' + (++_nextId);
      idMap[oldId] = obj.id;
      obj.position[0] += offsetX;
      obj.position[2] += offsetZ;

      if (obj.mirrorPairId) {
        if (!mpMap[obj.mirrorPairId]) mpMap[obj.mirrorPairId] = generateMirrorPairId();
        obj.mirrorPairId = mpMap[obj.mirrorPairId];
      }
      if (obj.quadGroupId) {
        if (!qgMap[obj.quadGroupId]) qgMap[obj.quadGroupId] = generateQuadGroupId();
        obj.quadGroupId = qgMap[obj.quadGroupId];
      }

      var entry = addObjToScene(obj);
      if (i === 0 && entry) firstEntry = entry;
    }

    if (firstEntry) selectObject(firstEntry);
    updateStatusBar();
    showEditorToast('Pasted');
  }

  function rotateSelected() {
    // A spawn is now a rotatable thing, so the rotate key has to turn it. Before
    // 089 spawns had no facing and R ignoring them was consistent; the moment they
    // gained one, R going silently dead on the only new turnable object became a
    // gap this change opened. (worker-6's 090 D3 flagged R as an undiscoverable
    // shortcut — this at least makes it do the obvious thing when it IS found.)
    //
    // 45 degrees, not the 90 used for boxes: a facing needs finer steps than a
    // wall does, and it matches the Shift-snap on the drag handle, so the editor's
    // two turn affordances agree with each other.
    if (selectedSpawnEntry) {
      pushUndo();
      var spR = selectedSpawnEntry.data;
      var cur = (typeof spR.facing === 'number' && isFinite(spR.facing)) ? spR.facing : 0;
      var next = (cur + 45) % 360;
      if (next < 0) next += 360;
      spR.facing = next;
      syncAllLinkedSpawns(spR);
      refreshSpawnFacingVisuals();
      refreshSelectionVisuals();
      showSpawnPropsPanel(spR);
      return;
    }
    if (selectedObjects.length === 0) return;
    pushUndo();
    for (var i = 0; i < selectedObjects.length; i++) {
      selectedObjects[i].data.rotation = ((selectedObjects[i].data.rotation || 0) + 90) % 360;
      rebuildSingleObject(selectedObjects[i]);
      syncAllLinked(selectedObjects[i].data);
    }
    refreshSelectionVisuals();
    if (selectedObjects.length === 1) showPropsPanel(selectedObjects[0].data);
  }

  function moveSelectedY(delta) {
    if (selectedObjects.length === 0) return;
    pushUndo();
    for (var i = 0; i < selectedObjects.length; i++) {
      selectedObjects[i].data.position[1] = (selectedObjects[i].data.position[1] || 0) + delta;
      rebuildSingleObject(selectedObjects[i]);
      syncAllLinked(selectedObjects[i].data);
    }
    refreshSelectionVisuals();
    if (selectedObjects.length === 1) showPropsPanel(selectedObjects[0].data);
  }

  // ── Player Walk Mode ──

  // task-129: build the walk-preview player body from the ENGINE's own constants, so the
  // editor validates spawns/cover against exactly what a real player obeys. The radius is
  // READ from window.PLAYER_RADIUS (physics.js, task 066) — never hardcoded — and feet start
  // on the floor so the first tick regrounds to the geometry under the start point.
  //
  // The walk preview lives ONLY in dev.html, which loads physics.js before mapEditor.js, so
  // the engine is always present. If it somehow is not, refuse loudly rather than silently
  // falling back to the legacy r=0.3 2D path this task exists to delete (crew standard: a
  // missing dependency is a HARD failure, not a quiet degradation).
  function initWalkBody(startX, startZ) {
    if (typeof window.updateFullPhysics !== 'function' ||
        typeof window.PLAYER_RADIUS !== 'number') {
      throw new Error('mapEditor walk preview requires physics.js (window.updateFullPhysics + ' +
        'window.PLAYER_RADIUS). It is loaded before mapEditor.js in dev.html — if this fires, the ' +
        'load order regressed.');
    }
    var groundY = (typeof window.GROUND_Y === 'number') ? window.GROUND_Y : -1;
    var eye = (typeof window.EYE_HEIGHT === 'number') ? window.EYE_HEIGHT : 2.0;
    walkBody = {
      isPlayerBody: true,                 // the engine's player-mover contract (task 072 guard)
      position: new THREE.Vector3(startX, groundY + eye, startZ),
      feetY: groundY,
      verticalVelocity: 0,
      grounded: true,
      radius: window.PLAYER_RADIUS,       // THE FIX: the engine's real player radius, not 0.3
      walkSpeed: 5,                       // preview feel unchanged; collision is now engine-correct
      sprintSpeed: 8
    };
    // Keep playerPos tracking the body so any legacy reader stays consistent.
    playerPos.set(startX, 0, startZ);
    return walkBody;
  }

  // task-129: one walk tick, driven through the shared engine mover. WASD is turned into a
  // camera-relative world direction and handed to window.updateFullPhysics — the SAME entry
  // point every real player uses — which resolves walls/cylinders/OBBs at PLAYER_RADIUS,
  // steps ramps, applies gravity, and clears ceilings. The camera then rides the body's real
  // eye position (feetY + EYE_HEIGHT), computed by the engine. No hand-rolled push-out.
  function stepPlayerWalk(dt) {
    if (!walkBody || !arena) return;
    var dir = new THREE.Vector3();
    editorCamera.getWorldDirection(dir);
    dir.y = 0;
    if (dir.lengthSq() > 1e-6) dir.normalize();
    var right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    var move = new THREE.Vector3();
    if (playerKeys.w) move.addScaledVector(dir, 1);
    if (playerKeys.s) move.addScaledVector(dir, -1);
    if (playerKeys.a) move.addScaledVector(right, -1);
    if (playerKeys.d) move.addScaledVector(right, 1);
    var input = {
      worldMoveDir: move,
      sprint: !!playerKeys.shift,
      jump: !!playerKeys.jump,
      jumpHeld: !!playerKeys.jump
    };
    window.updateFullPhysics(walkBody, input, arena, dt);
    playerPos.set(walkBody.position.x, 0, walkBody.position.z);
    editorCamera.position.set(walkBody.position.x, walkBody.position.y, walkBody.position.z);
  }

  function enterPlayerMode() {
    if (playerMode) return;
    if (flyMode) {
      flyMode = false;
      try { document.exitPointerLock(); } catch (ex) {}
    }
    playerMode = true;
    deselectAll();
    savedSpectatorPos = editorCamera.position.clone();
    savedSpectatorYaw = flyYaw;
    savedSpectatorPitch = flyPitch;
    initWalkBody(editorCamera.position.x, editorCamera.position.z);
    playerYaw = flyYaw;
    playerPitch = 0;
    editorCamera.position.set(walkBody.position.x, walkBody.position.y, walkBody.position.z);
    editorCamera.rotation.order = 'YXZ';
    editorCamera.rotation.set(playerPitch, playerYaw, 0);
    playerKeys = { w: false, a: false, s: false, d: false, shift: false, jump: false };
    // Safety only, NOT the gameplay gate: requestGameplayPointerLock() would REFUSE here
    // (isGameplayInputLive() is false while the editor is active) and would lock the wrong
    // canvas. The editor decides whether to lock; input.js only stops a refusal from throwing.
    if (typeof window.safeRequestPointerLock === 'function') {
      window.safeRequestPointerLock(editorRenderer.domElement);
    }
    toolbar.style.display = 'none';
    propsPanel.classList.add('hidden');
    settingsPanel.classList.add('hidden');
    loadPanel.classList.add('hidden');
    statusBar.style.display = 'none';
    document.getElementById('editorPlayerHint').classList.remove('hidden');
    var btn = document.getElementById('editorPlayerMode');
    if (btn) btn.classList.add('player-active');
  }

  function exitPlayerMode() {
    if (!playerMode) return;
    playerMode = false;
    try { document.exitPointerLock(); } catch (ex) {}
    if (savedSpectatorPos) {
      editorCamera.position.copy(savedSpectatorPos);
      flyYaw = savedSpectatorYaw;
      flyPitch = savedSpectatorPitch;
      editorCamera.rotation.order = 'YXZ';
      editorCamera.rotation.set(flyPitch, flyYaw, 0);
    }
    toolbar.style.display = '';
    statusBar.style.display = '';
    document.getElementById('editorPlayerHint').classList.add('hidden');
    var btn = document.getElementById('editorPlayerMode');
    if (btn) btn.classList.remove('player-active');
    playerKeys = { w: false, a: false, s: false, d: false, shift: false };
  }

  // ── Undo / Redo ──

  function pushUndo() {
    undoStack.push(JSON.stringify(mapData));
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    redoStack = [];
    _dirty = true;   // task-091 (D1): any real mutation marks the map unsaved
  }

  function undo() {
    if (undoStack.length === 0) return;
    redoStack.push(JSON.stringify(mapData));
    mapData = JSON.parse(undoStack.pop());
    mapData.spawns = normalizeSpawns(mapData.spawns);
    recalcNextId();
    recalcNextMirrorPairId();
    recalcNextQuadGroupId();
    recalcNextSpawnId();
    recalcNextSpawnMirrorIds();
    ensureTrainingArrays();
    recalcNextTargetId();
    recalcNextBotId();
    rebuildEditorScene();
  }

  function redo() {
    if (redoStack.length === 0) return;
    undoStack.push(JSON.stringify(mapData));
    mapData = JSON.parse(redoStack.pop());
    mapData.spawns = normalizeSpawns(mapData.spawns);
    recalcNextId();
    recalcNextMirrorPairId();
    recalcNextQuadGroupId();
    recalcNextSpawnId();
    recalcNextSpawnMirrorIds();
    ensureTrainingArrays();
    recalcNextTargetId();
    recalcNextBotId();
    rebuildEditorScene();
  }

  // ── Raycasting helpers ──

  function getGroundPoint(event) {
    var rect = editorRenderer.domElement.getBoundingClientRect();
    mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouse, editorCamera);
    var plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 1);
    var pt = new THREE.Vector3();
    raycaster.ray.intersectPlane(plane, pt);
    return pt;
  }

  function getHitObject(event) {
    var rect = editorRenderer.domElement.getBoundingClientRect();
    mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouse, editorCamera);

    // Check bot waypoints first (small, highest priority)
    var wpMeshArr = [];
    for (var bwi = 0; bwi < botEntries.length; bwi++) {
      var wps = botEntries[bwi].waypointMeshes || [];
      for (var wwi = 0; wwi < wps.length; wwi++) wpMeshArr.push(wps[wwi]);
    }
    if (wpMeshArr.length > 0) {
      var wpHits = raycaster.intersectObjects(wpMeshArr, false);
      if (wpHits.length > 0) {
        var wpObj = wpHits[0].object;
        var bIdx = wpObj.userData.botEntryIndex;
        var wIdx = wpObj.userData.waypointIndex;
        if (bIdx !== undefined && botEntries[bIdx]) {
          return { botEntry: botEntries[bIdx], waypointIndex: wIdx };
        }
      }
    }

    // Check target meshes
    var tgtMeshArr = targetEntries.map(function (e) { return e.mesh; });
    if (tgtMeshArr.length > 0) {
      var tgtHits = raycaster.intersectObjects(tgtMeshArr, true);
      if (tgtHits.length > 0) {
        for (var thi = 0; thi < targetEntries.length; thi++) {
          if (targetEntries[thi].mesh === tgtHits[0].object || isDescendant(tgtHits[0].object, targetEntries[thi].mesh)) {
            return { targetEntry: targetEntries[thi] };
          }
        }
      }
    }

    // Check bot body meshes
    var botMeshArr = botEntries.map(function (e) { return e.mesh; });
    if (botMeshArr.length > 0) {
      var botHits = raycaster.intersectObjects(botMeshArr, true);
      if (botHits.length > 0) {
        for (var bhi = 0; bhi < botEntries.length; bhi++) {
          if (botEntries[bhi].mesh === botHits[0].object || isDescendant(botHits[0].object, botEntries[bhi].mesh)) {
            return { botEntry: botEntries[bhi], waypointIndex: -1 };
          }
        }
      }
    }

    // Check spawns
    var spawnMeshArr = spawnEntries.map(function (e) { return e.mesh; });
    var spawnHits = raycaster.intersectObjects(spawnMeshArr, true);
    if (spawnHits.length > 0) {
      var hitObj = spawnHits[0].object;
      // The white ball at the arrow tip is the ROTATE grab; anything else on the
      // spawn group is the MOVE grab.
      var grabbedHandle = !!(hitObj.userData && hitObj.userData.spawnRotateHandle);
      for (var si = 0; si < spawnEntries.length; si++) {
        if (spawnEntries[si].mesh === hitObj || isDescendant(hitObj, spawnEntries[si].mesh)) {
          return { spawnEntry: spawnEntries[si], rotateHandle: grabbedHandle };
        }
      }
    }

    // Check editor objects
    var meshes = [];
    for (var i = 0; i < editorObjects.length; i++) meshes.push(editorObjects[i].mesh);
    var hits = raycaster.intersectObjects(meshes, true);
    if (hits.length > 0) {
      var hitM = hits[0].object;
      for (var j = 0; j < editorObjects.length; j++) {
        if (editorObjects[j].mesh === hitM || isDescendant(hitM, editorObjects[j].mesh)) {
          return { obj: editorObjects[j] };
        }
      }
    }
    return null;
  }

  function isDescendant(child, parent) {
    var p = child.parent;
    while (p) {
      if (p === parent) return true;
      p = p.parent;
    }
    return false;
  }

  // ── Event handling ──

  var _boundHandlers = {};
  var _uiListeners = [];

  function bindEditorEvents() {
    unbindEditorEvents();
    var canvas = editorRenderer.domElement;

    _boundHandlers.mousedown = function (e) { onMouseDown(e); };
    _boundHandlers.mousemove = function (e) { onMouseMove(e); };
    _boundHandlers.mouseup = function (e) { onMouseUp(e); };
    _boundHandlers.wheel = function (e) { onWheel(e); };
    _boundHandlers.keydown = function (e) { onKeyDown(e); };
    _boundHandlers.keyup = function (e) { onKeyUp(e); };
    _boundHandlers.contextmenu = function (e) { e.preventDefault(); };
    _boundHandlers.resize = function () { onResize(); };
    _boundHandlers.pointerlockchange = function () { onEditorPointerLockChange(); };

    canvas.addEventListener('mousedown', _boundHandlers.mousedown);
    canvas.addEventListener('mousemove', _boundHandlers.mousemove);
    canvas.addEventListener('mouseup', _boundHandlers.mouseup);
    canvas.addEventListener('wheel', _boundHandlers.wheel);
    canvas.addEventListener('contextmenu', _boundHandlers.contextmenu);
    document.addEventListener('keydown', _boundHandlers.keydown);
    document.addEventListener('keyup', _boundHandlers.keyup);
    document.addEventListener('pointerlockchange', _boundHandlers.pointerlockchange);
    window.addEventListener('resize', _boundHandlers.resize);

    function addUI(id, event, fn) {
      var el = typeof id === 'string' ? document.getElementById(id) : id;
      if (!el) return;
      el.addEventListener(event, fn);
      _uiListeners.push({ el: el, event: event, fn: fn });
    }

    // Toolbar: Select and Spawn tool buttons
    var toolBtns = document.querySelectorAll('.editor-tool');
    for (var i = 0; i < toolBtns.length; i++) {
      addUI(toolBtns[i], 'click', onToolClick);
    }

    // Dropdown: Place button toggles menu
    addUI('editorPlaceBtn', 'click', function () {
      var dd = document.getElementById('editorPlaceDropdown');
      if (dd) dd.classList.toggle('open');
    });

    // Dropdown: Shape option buttons
    var shapeOpts = document.querySelectorAll('.editor-shape-opt');
    for (var s = 0; s < shapeOpts.length; s++) {
      addUI(shapeOpts[s], 'click', onShapeOptClick);
    }

    addUI('editorMirrorToggle', 'click', cycleMirrorMode);
    addUI('editorSnapToggle', 'click', function () {
      // Cycle: Grid+Edge → Grid → Edge → Off → Grid+Edge
      if (gridSnap && edgeSnap) { edgeSnap = false; }
      else if (gridSnap && !edgeSnap) { gridSnap = false; edgeSnap = true; }
      else if (!gridSnap && edgeSnap) { edgeSnap = false; }
      else { gridSnap = true; edgeSnap = true; }
      updateSnapButton();
      updateStatusBar();
    });
    addUI('editorUndo', 'click', undo);
    addUI('editorRedo', 'click', redo);
    addUI('editorSave', 'click', onSave);
    addUI('editorLoad', 'click', onLoadOpen);
    addUI('editorNew', 'click', onNew);
    addUI('editorPlayerMode', 'click', function () {
      if (playerMode) exitPlayerMode(); else enterPlayerMode();
    });
    addUI('editorSettings', 'click', onSettingsOpen);
    addUI('editorKeyLegend', 'click', toggleKeyLegend);   // task-111 (D3): show/hide shortcut legend
    addUI('editorExit', 'click', requestExitEditor);   // task-091 (D1): confirm if unsaved
    addUI('epropDelete', 'click', deleteSelected);
    addUI('epropMirror', 'click', mirrorSelected);

    addUI('epropClose', 'click', function () { deselectAll(); });
    addUI('esCloseX', 'click', function () { settingsPanel.classList.add('hidden'); });
    addUI('editorLoadCloseX', 'click', function () { loadPanel.classList.add('hidden'); });

    ['epropX', 'epropZ', 'epropY', 'epropSX', 'epropSY', 'epropSZ', 'epropRadius', 'epropThickness', 'epropRot', 'epropColor', 'epropSpawnTeam', 'epropHeroSelect', 'epropPatrolSpeed'].forEach(function (id) {
      addUI(id, 'change', applyPropsToSelected);
    });

    addUI('epropAddWaypoint', 'click', addWaypointToSelectedBot);

    addUI('esApply', 'click', onSettingsApply);
    addUI('esClose', 'click', function () { settingsPanel.classList.add('hidden'); });
    addUI('esMakeSquare', 'click', function () {
      var w = parseInt(document.getElementById('esArenaW').value, 10) || 60;
      var l = parseInt(document.getElementById('esArenaL').value, 10) || 90;
      var size = Math.max(w, l);
      document.getElementById('esArenaW').value = size;
      document.getElementById('esArenaL').value = size;
    });

    addUI('editorLoadConfirm', 'click', onLoadConfirm);
    addUI('editorDeleteMap', 'click', onDeleteMap);
    addUI('editorLoadCancel', 'click', function () { loadPanel.classList.add('hidden'); });

    // Spawn mode dropdown
    addUI('editorSpawnMode', 'change', function () {
      var sel = document.getElementById('editorSpawnMode');
      if (sel) switchSpawnMode(sel.value);
    });

    // Copy spawns dropdown toggle
    addUI('editorCopySpawnsBtn', 'click', function () {
      var dd = document.getElementById('editorCopySpawnsDropdown');
      if (dd) dd.classList.toggle('open');
    });

    // Copy spawns option buttons
    var copyOpts = document.querySelectorAll('.editor-copy-spawn-opt');
    for (var co = 0; co < copyOpts.length; co++) {
      (function (btn) {
        addUI(btn, 'click', function () {
          var srcMode = btn.getAttribute('data-mode');
          copySpawnsFrom(srcMode);
          var dd = document.getElementById('editorCopySpawnsDropdown');
          if (dd) dd.classList.remove('open');
        });
      })(copyOpts[co]);
    }
  }

  function unbindEditorEvents() {
    var canvas = editorRenderer ? editorRenderer.domElement : null;
    if (canvas) {
      canvas.removeEventListener('mousedown', _boundHandlers.mousedown);
      canvas.removeEventListener('mousemove', _boundHandlers.mousemove);
      canvas.removeEventListener('mouseup', _boundHandlers.mouseup);
      canvas.removeEventListener('wheel', _boundHandlers.wheel);
      canvas.removeEventListener('contextmenu', _boundHandlers.contextmenu);
    }
    document.removeEventListener('keydown', _boundHandlers.keydown);
    document.removeEventListener('keyup', _boundHandlers.keyup);
    document.removeEventListener('pointerlockchange', _boundHandlers.pointerlockchange);
    window.removeEventListener('resize', _boundHandlers.resize);
    for (var i = 0; i < _uiListeners.length; i++) {
      var l = _uiListeners[i];
      l.el.removeEventListener(l.event, l.fn);
    }
    _uiListeners = [];
  }

  function onEditorPointerLockChange() {
    if (document.pointerLockElement !== editorRenderer.domElement) {
      if (flyMode) flyMode = false;
      if (playerMode) exitPlayerMode();
    }
  }

  function onToolClick(e) {
    var tool = e.target.getAttribute('data-tool');
    if (!tool) return;
    currentTool = tool;
    // Deactivate all tool buttons and place button
    document.querySelectorAll('.editor-tool').forEach(function (b) { b.classList.remove('active'); });
    var placeBtn = document.getElementById('editorPlaceBtn');
    if (placeBtn) placeBtn.classList.remove('place-active');
    e.target.classList.add('active');
    // Close dropdown if open
    var dd = document.getElementById('editorPlaceDropdown');
    if (dd) dd.classList.remove('open');
    updateStatusBar();
  }

  function onShapeOptClick(e) {
    var tool = e.target.getAttribute('data-tool');
    if (!tool) return;
    currentTool = tool;
    // Deactivate all tool buttons
    document.querySelectorAll('.editor-tool').forEach(function (b) { b.classList.remove('active'); });
    // Activate place button
    var placeBtn = document.getElementById('editorPlaceBtn');
    if (placeBtn) {
      placeBtn.classList.add('place-active');
      placeBtn.innerHTML = 'Place: ' + (SHAPE_NAMES[tool] || tool) + ' &#9662;';
    }
    // Mark selected option
    document.querySelectorAll('.editor-shape-opt').forEach(function (b) { b.classList.remove('active'); });
    e.target.classList.add('active');
    // Close dropdown
    var dd = document.getElementById('editorPlaceDropdown');
    if (dd) dd.classList.remove('open');
    updateStatusBar();
  }

  function closeDropdown() {
    var dd = document.getElementById('editorPlaceDropdown');
    if (dd) dd.classList.remove('open');
  }

  function onMouseDown(e) {
    if (playerMode) return;
    if (isOverUI(e)) return;

    // Close dropdown on any click outside it
    closeDropdown();

    if (e.button === 2) {
      flyMode = true;
      // Safety only — the editor owns the decision, input.js owns the refusal (task 081).
      if (typeof window.safeRequestPointerLock === 'function') {
        window.safeRequestPointerLock(editorRenderer.domElement);
      }
      return;
    }
    if (e.button !== 0) return;
    if (flyMode) return;

    // Check resize handles first (single selection only)
    if (selectedObjects.length === 1 && currentTool === 'select') {
      var handleHit = getHandleHit(e);
      if (handleHit) {
        startResize(handleHit, e);
        return;
      }
    }

    if (currentTool === 'select') {
      var hit = getHitObject(e);
      if (hit && hit.targetEntry) {
        selectTargetEntry(hit.targetEntry);   // task-091 (B1): undo pushed on first move, not on select
        isDragging = true;
        dragObjStart.set(hit.targetEntry.data.position[0], 0, hit.targetEntry.data.position[2]);
        var gpT = getGroundPoint(e);
        if (gpT) dragGroundStart.copy(gpT);
        dragStart.set(e.clientX, e.clientY);
      } else if (hit && hit.botEntry) {
        selectBotEntry(hit.botEntry, hit.waypointIndex);
        isDragging = true;
        if (hit.waypointIndex >= 0) {
          var wp = hit.botEntry.data.patrolPath[hit.waypointIndex];
          dragObjStart.set(wp[0], 0, wp[2]);
        } else {
          var fwp = (hit.botEntry.data.patrolPath && hit.botEntry.data.patrolPath.length > 0) ? hit.botEntry.data.patrolPath[0] : [0, 0, 0];
          dragObjStart.set(fwp[0], 0, fwp[2]);
        }
        var gpB = getGroundPoint(e);
        if (gpB) dragGroundStart.copy(gpB);
        dragStart.set(e.clientX, e.clientY);
      } else if (hit && hit.spawnEntry) {
        selectSpawnEntry(hit.spawnEntry);
        if (hit.rotateHandle) {
          // Turning, not moving. Kept off `isDragging` so the move path can't also
          // run and drag the spawn out from under the cursor while it turns.
          isRotatingSpawn = true;
        } else {
          isDragging = true;
          dragObjStart.set(hit.spawnEntry.mesh.position.x, hit.spawnEntry.mesh.position.y, hit.spawnEntry.mesh.position.z);
          var gp = getGroundPoint(e);
          if (gp) dragGroundStart.copy(gp);
        }
        dragStart.set(e.clientX, e.clientY);
      } else if (hit && hit.obj) {
        if (e.shiftKey) {
          // Shift+click: toggle multi-select
          toggleObjectInSelection(hit.obj);
        } else {
          selectObject(hit.obj);
        }
        isDragging = true;
        dragObjStart.set(hit.obj.data.position[0], 0, hit.obj.data.position[2]);
        var gp2 = getGroundPoint(e);
        if (gp2) dragGroundStart.copy(gp2);
        dragStart.set(e.clientX, e.clientY);
        // Store start positions for all selected objects (multi-drag)
        multiDragStarts = [];
        for (var ms = 0; ms < selectedObjects.length; ms++) {
          multiDragStarts.push({
            entry: selectedObjects[ms],
            startX: selectedObjects[ms].data.position[0],
            startZ: selectedObjects[ms].data.position[2]
          });
        }
      } else {
        deselectAll();
      }
    } else if (currentTool === 'spawn') {
      var gp3 = getGroundPoint(e);
      if (gp3) placeSpawnAt(gp3.x, gp3.z);
    } else if (currentTool === 'target') {
      var gp5 = getGroundPoint(e);
      if (gp5) placeTargetAt(gp5.x, gp5.z);
    } else if (currentTool === 'bot') {
      var gp6 = getGroundPoint(e);
      if (gp6) placeBotAt(gp6.x, gp6.z);
    } else {
      var gp4 = getGroundPoint(e);
      if (gp4) placeObjectAt(currentTool, gp4.x, gp4.z);
    }
  }

  function onMouseMove(e) {
    if (playerMode) {
      if (document.pointerLockElement === editorRenderer.domElement) {
        playerYaw -= e.movementX * 0.002;
        playerPitch -= e.movementY * 0.002;
        playerPitch = Math.max(-Math.PI / 2 + 0.1, Math.min(Math.PI / 2 - 0.1, playerPitch));
        editorCamera.rotation.order = 'YXZ';
        editorCamera.rotation.set(playerPitch, playerYaw, 0);
      }
      return;
    }

    if (flyMode) {
      if (document.pointerLockElement === editorRenderer.domElement) {
        flyYaw -= e.movementX * 0.002;
        flyPitch -= e.movementY * 0.002;
        flyPitch = Math.max(-Math.PI / 2 + 0.1, Math.min(Math.PI / 2 - 0.1, flyPitch));
        editorCamera.rotation.order = 'YXZ';
        editorCamera.rotation.set(flyPitch, flyYaw, 0);
      }
      return;
    }

    if (isResizing) {
      updateResize(e);
      return;
    }

    // Turning a spawn: it points AT THE CURSOR. Not a drag-delta, not a scrub —
    // the operator asked to "point it with the mouse", so the arrow goes where the
    // mouse is and what you see is what gets saved.
    if (isRotatingSpawn && selectedSpawnEntry) {
      var gpR = getGroundPoint(e);
      if (!gpR) return;
      var sd = selectedSpawnEntry.data;
      var rdx = gpR.x - sd.position[0];
      var rdz = gpR.z - sd.position[2];
      if (rdx * rdx + rdz * rdz < 0.04) return;   // cursor on the spawn: no direction to read

      // forward(yaw) = (-sin yaw, -cos yaw)  =>  yaw = atan2(-dx, -dz)
      var deg = Math.atan2(-rdx, -rdz) * 180 / Math.PI;
      var step = e.shiftKey ? 45 : SPAWN_FACING_SNAP;
      deg = Math.round(deg / step) * step;
      deg = deg % 360;
      if (deg < 0) deg += 360;

      if (!_dragUndoPushed) { pushUndo(); _dragUndoPushed = true; }   // task-091 (B1): snapshot on first turn
      sd.facing = deg;
      syncAllLinkedSpawns(sd);
      selectedSpawnEntry.mesh.rotation.y = deg * Math.PI / 180;
      // Mirrored partners turn too, so re-render every marker rather than just this
      // one — otherwise the partner's arrow silently disagrees with its own data.
      refreshSpawnFacingVisuals();
      refreshSelectionVisuals();
      showSpawnPropsPanel(sd);
      return;
    }

    if (isDragging && (selectedObjects.length > 0 || selectedSpawnEntry || selectedTargetEntry || selectedBotEntry)) {
      var gp = getGroundPoint(e);
      if (!gp) return;

      var dx = gp.x - dragGroundStart.x;
      var dz = gp.z - dragGroundStart.z;
      if (!_dragUndoPushed) { pushUndo(); _dragUndoPushed = true; }   // task-091 (B1): snapshot on first drag move

      if (selectedTargetEntry) {
        var ntx = snapToGrid(dragObjStart.x + dx);
        var ntz = snapToGrid(dragObjStart.z + dz);
        selectedTargetEntry.data.position[0] = ntx;
        selectedTargetEntry.data.position[2] = ntz;
        selectedTargetEntry.mesh.position.x = ntx;
        selectedTargetEntry.mesh.position.z = ntz;
        refreshSelectionVisuals();
        showTargetPropsPanel(selectedTargetEntry.data);
      } else if (selectedBotEntry) {
        var nbx = snapToGrid(dragObjStart.x + dx);
        var nbz = snapToGrid(dragObjStart.z + dz);
        if (selectedWaypointIndex >= 0) {
          // Drag individual waypoint
          var wp = selectedBotEntry.data.patrolPath[selectedWaypointIndex];
          wp[0] = nbx;
          wp[2] = nbz;
          // Update waypoint mesh
          if (selectedBotEntry.waypointMeshes && selectedBotEntry.waypointMeshes[selectedWaypointIndex]) {
            selectedBotEntry.waypointMeshes[selectedWaypointIndex].position.x = nbx;
            selectedBotEntry.waypointMeshes[selectedWaypointIndex].position.z = nbz;
          }
          // Move bot body to first waypoint
          if (selectedWaypointIndex === 0) {
            selectedBotEntry.mesh.position.x = nbx;
            selectedBotEntry.mesh.position.z = nbz;
          }
          rebuildBotPathLine(selectedBotEntry);
        } else {
          // Drag bot body: move all waypoints by the same delta
          var path = selectedBotEntry.data.patrolPath || [];
          var bdx = nbx - (path.length > 0 ? path[0][0] : 0);
          var bdz = nbz - (path.length > 0 ? path[0][2] : 0);
          for (var wi = 0; wi < path.length; wi++) {
            path[wi][0] += bdx;
            path[wi][2] += bdz;
            if (selectedBotEntry.waypointMeshes && selectedBotEntry.waypointMeshes[wi]) {
              selectedBotEntry.waypointMeshes[wi].position.x = path[wi][0];
              selectedBotEntry.waypointMeshes[wi].position.z = path[wi][2];
            }
          }
          selectedBotEntry.mesh.position.x = path.length > 0 ? path[0][0] : 0;
          selectedBotEntry.mesh.position.z = path.length > 0 ? path[0][2] : 0;
          // Update dragObjStart so subsequent moves are relative
          dragObjStart.set(path.length > 0 ? path[0][0] : 0, 0, path.length > 0 ? path[0][2] : 0);
          dragGroundStart.copy(gp);
          rebuildBotPathLine(selectedBotEntry);
        }
        refreshSelectionVisuals();
        showBotPropsPanel(selectedBotEntry.data);
      } else if (selectedSpawnEntry) {
        var newX = snapToGrid(dragObjStart.x + dx);
        var newZ = snapToGrid(dragObjStart.z + dz);
        selectedSpawnEntry.mesh.position.x = newX;
        selectedSpawnEntry.mesh.position.z = newZ;
        selectedSpawnEntry.data.position[0] = newX;
        selectedSpawnEntry.data.position[2] = newZ;
        // Sync linked spawn partners
        syncAllLinkedSpawns(selectedSpawnEntry.data);
        // Update partner meshes
        var partnerEntry = findSpawnMirrorPartnerEntry(selectedSpawnEntry.data);
        if (partnerEntry) {
          partnerEntry.mesh.position.x = partnerEntry.data.position[0];
          partnerEntry.mesh.position.z = partnerEntry.data.position[2];
        }
        var quadEntries = findSpawnQuadGroupEntries(selectedSpawnEntry.data);
        for (var qi = 0; qi < quadEntries.length; qi++) {
          quadEntries[qi].mesh.position.x = quadEntries[qi].data.position[0];
          quadEntries[qi].mesh.position.z = quadEntries[qi].data.position[2];
        }
        refreshSelectionVisuals();
        showSpawnPropsPanel(selectedSpawnEntry.data);
      } else if (selectedObjects.length > 0) {
        // Compute snapped position for first object, apply same delta to all
        var firstMds = multiDragStarts[0];
        var rawX = firstMds.startX + dx;
        var rawZ = firstMds.startZ + dz;
        var snappedX = snapToGrid(rawX);
        var snappedZ = snapToGrid(rawZ);
        // Apply edge snapping to the first dragged object
        var snapped = applyEdgeSnap(snappedX, snappedZ, [firstMds.entry]);
        var snapDx = snapped[0] - firstMds.startX;
        var snapDz = snapped[1] - firstMds.startZ;

        for (var i = 0; i < multiDragStarts.length; i++) {
          var mds = multiDragStarts[i];
          var nx = mds.startX + snapDx;
          var nz = mds.startZ + snapDz;
          mds.entry.data.position[0] = nx;
          mds.entry.data.position[2] = nz;
          rebuildSingleObject(mds.entry);
          syncAllLinked(mds.entry.data);
        }
        refreshSelectionVisuals();
        if (selectedObjects.length === 1) showPropsPanel(selectedObjects[0].data);
      }
    }
  }

  function onMouseUp(e) {
    if (e.button === 2 && flyMode) {
      flyMode = false;
      try { document.exitPointerLock(); } catch (ex) {}
      return;
    }
    if (isResizing) { endResize(); return; }
    if (isDragging) { isDragging = false; multiDragStarts = []; }
    if (isRotatingSpawn) { isRotatingSpawn = false; }
    _dragUndoPushed = false;   // task-091 (B1): arm the next drag/turn for its own snapshot
  }

  function onWheel(e) {
    if (playerMode) return;
    e.preventDefault();
    if (flyMode) {
      if (e.deltaY > 0) flySpeed = Math.max(0.05, flySpeed * 0.85);
      else flySpeed = Math.min(3.0, flySpeed * 1.15);
    } else {
      var dir = new THREE.Vector3();
      editorCamera.getWorldDirection(dir);
      editorCamera.position.addScaledVector(dir, e.deltaY > 0 ? -2 : 2);
    }
  }

  // ── task-111 (D3): in-editor keyboard/mouse legend ──
  // The editor's vocabulary was invisible in-editor — the status bar showed 2 of the
  // ~18 shortcuts. This table is the SINGLE source the "Keys" panel renders from, and
  // it lives directly above onKeyDown() on purpose: if you add or change a key in the
  // handler below, change it here too. (onKeyDown is a switch, not a data table, so this
  // is a documented adjacency, not a runtime derivation — keep them in sync.)
  var EDITOR_SHORTCUTS = [
    { k: 'Right-drag + WASD', d: 'Fly the camera (Space = up)' },
    { k: 'Mouse wheel', d: 'Fly mode: speed; else dolly camera' },
    { k: 'Left-click / drag', d: 'Select, place, or move' },
    { k: 'Drag the white ball', d: 'Turn a spawn to face a direction' },
    { k: 'R', d: 'Rotate selected object 90°' },
    { k: 'M', d: 'Mirror selected' },
    { k: 'G', d: 'Toggle grid snap' },
    { k: 'E', d: 'Toggle edge snap' },
    { k: 'Up / Down', d: 'Raise / lower selected (Y)' },
    { k: 'Delete / Backspace', d: 'Delete selected (+ mirror/quad partners)' },
    { k: 'Ctrl/Cmd + C / V', d: 'Copy / paste (spawns too)' },
    { k: 'Ctrl/Cmd + D', d: 'Duplicate selected' },
    { k: 'Ctrl/Cmd + A', d: 'Select all objects' },
    { k: 'Ctrl/Cmd + Z', d: 'Undo' },
    { k: 'Ctrl/Cmd + Shift + Z', d: 'Redo' },
    { k: 'Ctrl/Cmd + S', d: 'Save' },
    { k: 'P', d: 'Enter / exit player test mode' },
    { k: 'Esc', d: 'Close panel / deselect' }
  ];

  var _keyLegendPanel = null;

  // Lazily build the legend panel (appended to editorUI, so it hides with the editor).
  function buildKeyLegendPanel() {
    if (_keyLegendPanel) return _keyLegendPanel;
    if (!editorUI) editorUI = document.getElementById('editorUI');
    if (!editorUI) return null;
    var panel = document.createElement('div');
    panel.id = 'editorKeyLegendPanel';
    panel.className = 'hidden';
    panel.style.cssText = 'position:absolute;bottom:44px;left:10px;width:280px;max-height:60vh;' +
      'overflow-y:auto;background:rgba(10,10,10,0.94);border:1px solid #333;border-radius:8px;' +
      'padding:12px;padding-top:8px;z-index:410;font-size:12px;color:#ccc;';
    var html = '<h4 style="margin:4px 0 8px;color:#00ff88;font-size:13px;">Shortcuts</h4>';
    for (var i = 0; i < EDITOR_SHORTCUTS.length; i++) {
      var s = EDITOR_SHORTCUTS[i];
      html += '<div style="display:flex;justify-content:space-between;gap:10px;padding:2px 0;">' +
        '<kbd style="color:#ffd700;font-weight:bold;white-space:nowrap;">' + s.k + '</kbd>' +
        '<span style="color:#aaa;text-align:right;">' + s.d + '</span></div>';
    }
    panel.innerHTML = html;
    editorUI.appendChild(panel);
    _keyLegendPanel = panel;
    return panel;
  }

  function toggleKeyLegend() {
    var panel = buildKeyLegendPanel();
    if (panel) panel.classList.toggle('hidden');
  }

  function onKeyDown(e) {
    var tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (playerMode) {
      var pk = e.key.toLowerCase();
      if (pk === 'w') playerKeys.w = true;
      if (pk === 'a') playerKeys.a = true;
      if (pk === 's') playerKeys.s = true;
      if (pk === 'd') playerKeys.d = true;
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') playerKeys.shift = true;
      if (e.code === 'Space') { playerKeys.jump = true; e.preventDefault(); }  // task-129: jump like a real player (validates step-up / head-clearance)
      if (pk === 'p' || e.key === 'Escape') { exitPlayerMode(); e.preventDefault(); }
      return;
    }

    var k = e.key.toLowerCase();
    // task-091 (D1): Ctrl/Cmd+S saves. Placed before the fly WASD handler so 's' with
    // a modifier doesn't also register as a fly key.
    if ((e.ctrlKey || e.metaKey) && k === 's') { onSave(); e.preventDefault(); return; }
    if (k === 'w') flyKeys.w = true;
    if (k === 'a') flyKeys.a = true;
    if (k === 's') flyKeys.s = true;
    if (k === 'd') flyKeys.d = true;
    if (k === ' ') { flyKeys.space = true; e.preventDefault(); }
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') flyKeys.shift = true;

    if (flyMode) return;

    if (k === 'p') { enterPlayerMode(); e.preventDefault(); return; }

    if (e.key === 'Escape') {
      closeDropdown();
      if (!settingsPanel.classList.contains('hidden')) { settingsPanel.classList.add('hidden'); return; }
      if (!loadPanel.classList.contains('hidden')) { loadPanel.classList.add('hidden'); return; }
      deselectAll();
      e.preventDefault();
      return;
    }

    if (e.key === 'ArrowUp' && selectedObjects.length > 0) { moveSelectedY(0.5); e.preventDefault(); return; }
    if (e.key === 'ArrowDown' && selectedObjects.length > 0) { moveSelectedY(-0.5); e.preventDefault(); return; }

    if (e.key === 'Delete' || e.key === 'Backspace') { deleteSelected(); e.preventDefault(); return; }

    if (k === 'r' && !e.ctrlKey && !e.metaKey) { rotateSelected(); e.preventDefault(); return; }
    if (k === 'm') { mirrorSelected(); e.preventDefault(); return; }
    if (k === 'g' && !e.ctrlKey && !e.metaKey) { toggleGridSnap(); e.preventDefault(); return; }
    if (k === 'e' && !e.ctrlKey && !e.metaKey) { toggleEdgeSnap(); e.preventDefault(); return; }

    // Ctrl+C: Copy
    if ((e.ctrlKey || e.metaKey) && k === 'c') { copySelected(); e.preventDefault(); return; }
    // Ctrl+V: Paste
    if ((e.ctrlKey || e.metaKey) && k === 'v') { pasteClipboard(); e.preventDefault(); return; }
    // Ctrl+A: Select all
    if ((e.ctrlKey || e.metaKey) && k === 'a') { selectAllObjects(); e.preventDefault(); return; }
    // Ctrl+D: Duplicate
    if ((e.ctrlKey || e.metaKey) && k === 'd') { duplicateSelected(); e.preventDefault(); return; }
    // Ctrl+Shift+Z: Redo
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === 'z') { redo(); e.preventDefault(); return; }
    // Ctrl+Z: Undo
    if ((e.ctrlKey || e.metaKey) && k === 'z') { undo(); e.preventDefault(); return; }
  }

  function onKeyUp(e) {
    if (playerMode) {
      var pk = e.key.toLowerCase();
      if (pk === 'w') playerKeys.w = false;
      if (pk === 'a') playerKeys.a = false;
      if (pk === 's') playerKeys.s = false;
      if (pk === 'd') playerKeys.d = false;
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') playerKeys.shift = false;
      if (e.code === 'Space') playerKeys.jump = false;  // task-129
      return;
    }
    var k = e.key.toLowerCase();
    if (k === 'w') flyKeys.w = false;
    if (k === 'a') flyKeys.a = false;
    if (k === 's') flyKeys.s = false;
    if (k === 'd') flyKeys.d = false;
    if (k === ' ') flyKeys.space = false;
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') flyKeys.shift = false;
  }

  function onResize() {
    if (!editorActive) return;
    editorCamera.aspect = window.innerWidth / window.innerHeight;
    editorCamera.updateProjectionMatrix();
    editorRenderer.setSize(window.innerWidth, window.innerHeight);
  }

  function isOverUI(e) {
    var els = [toolbar, propsPanel, settingsPanel, loadPanel, statusBar];
    for (var i = 0; i < els.length; i++) {
      if (els[i] && !els[i].classList.contains('hidden') && els[i].style.display !== 'none') {
        var r = els[i].getBoundingClientRect();
        if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return true;
      }
    }
    return false;
  }

  // ── Save / Load / New ──

  // Drop spawn modes that have no spawns. Belt-and-braces alongside the
  // read-only getCurrentSpawns(): deleting the last spawn of a mode also leaves
  // an empty array behind, and an empty mode array is what makes the game
  // advertise a mode it cannot actually spawn anyone into.
  function pruneEmptySpawnModes() {
    if (!mapData.spawns || typeof mapData.spawns !== 'object') return;
    var modes = Object.keys(mapData.spawns);
    for (var i = 0; i < modes.length; i++) {
      var list = mapData.spawns[modes[i]];
      if (!Array.isArray(list) || list.length === 0) delete mapData.spawns[modes[i]];
    }
  }

  function onSave() {
    var nameEl = document.getElementById('esMapName');
    var name = nameEl ? nameEl.value.trim().replace(/[^a-zA-Z0-9_-]/g, '') : 'my-map';
    if (!name) { alert('Enter a map name in Settings first.'); return; }
    mapData.name = name;
    pruneEmptySpawnModes();

    // Warn — but do not block — on a map that would strand players. The author
    // may be mid-edit; the tier-1 validator is the hard gate.
    if (window.MapSchema) {
      var report = window.MapSchema.validateMap(mapData);
      if (report.errors.length) {
        var lines = report.errors.slice(0, 5).map(function (e) { return '• ' + e.message; });
        if (report.errors.length > 5) lines.push('… and ' + (report.errors.length - 5) + ' more');
        if (!confirm('This map has ' + report.errors.length + ' validation error(s):\n\n' +
            lines.join('\n') + '\n\nSave anyway?')) return;
      }
    }

    saveMapToServer(name, mapData).then(function () {
      _dirty = false;   // task-091 (D1): saved => clean
      showEditorToast('Saved: ' + name);
    }).catch(function () { alert('Failed to save map.'); });
  }

  function onLoadOpen() {
    loadPanel.classList.remove('hidden');
    var sel = document.getElementById('editorLoadSelect');
    sel.innerHTML = '';
    fetchMapList().then(function (names) {
      if (names.length === 0) {
        var opt = document.createElement('option');
        opt.textContent = '(no maps saved)';
        opt.disabled = true;
        sel.appendChild(opt);
        return;
      }
      names.forEach(function (n) {
        var opt = document.createElement('option');
        opt.value = n;
        opt.textContent = n;
        sel.appendChild(opt);
      });
    });
  }

  function onLoadConfirm() {
    var sel = document.getElementById('editorLoadSelect');
    var name = sel.value;
    if (!name) return;
    // task-111 (D6b): Load discards the current map, so guard unsaved work the same
    // way Exit and New do. 091 added the _dirty confirm to those two doors but left
    // Load — the one remaining door that silently threw away an edit session.
    if (_dirty && !confirm('Load "' + name + '"? Unsaved changes will be lost.')) return;
    fetchMapData(name).then(function (data) {
      pushUndo();
      mapData = data;
      mapData.spawns = normalizeSpawns(mapData.spawns);
      recalcNextId();
      recalcNextMirrorPairId();
      recalcNextQuadGroupId();
      recalcNextSpawnId();
      recalcNextSpawnMirrorIds();
      ensureTrainingArrays();
      recalcNextTargetId();
      recalcNextBotId();
      document.getElementById('esMapName').value = name;
      rebuildEditorScene();
      loadPanel.classList.add('hidden');
      syncSettingsUI();
      _dirty = false;   // task-091 (D1): a just-loaded map matches disk
      showEditorToast('Loaded: ' + name);
    }).catch(function () { alert('Failed to load map.'); });
  }

  function onDeleteMap() {
    var name = mapData.name;
    if (!name) return;
    if (!confirm('Delete map "' + name + '"? This cannot be undone.')) return;
    deleteMapFromServer(name).then(function () {
      // Reset to a fresh map (same as onNew but without the confirm)
      mapData = {
        name: 'new-map',
        version: 2,
        arena: { width: 60, length: 90, wallHeight: 3.5 },
        spawns: { ffa: [
          { id: 'spawn_1', position: [0, 0, -37], team: 0 },
          { id: 'spawn_2', position: [0, 0, 37], team: 0 }
        ]},
        objects: [],
        trainingTargets: [],
        trainingBots: []
      };
      _currentSpawnMode = 'ffa';
      _nextId = 1;
      _nextMirrorPairId = 1;
      _nextQuadGroupId = 1;
      _nextSpawnId = 3;
      _nextTargetId = 1;
      _nextBotId = 1;
      document.getElementById('esMapName').value = 'new-map';
      rebuildEditorScene();
      settingsPanel.classList.add('hidden');
      _dirty = false;   // task-091 (D1): reset to a fresh clean map after delete
      showEditorToast('Deleted: ' + name);
    }).catch(function () { alert('Failed to delete.'); });
  }

  function onNew() {
    if (!confirm('Create a new empty map? Unsaved changes will be lost.')) return;
    pushUndo();
    mapData = {
      name: 'new-map',
      version: 2,
      arena: { width: 60, length: 90, wallHeight: 3.5 },
      spawns: {
        ffa: [
          { id: 'spawn_1', position: [0, 0, -37], team: 0 },
          { id: 'spawn_2', position: [0, 0, 37], team: 0 }
        ]
      },
      objects: [],
      trainingTargets: [],
      trainingBots: []
    };
    _currentSpawnMode = 'ffa';
    _nextId = 1;
    _nextMirrorPairId = 1;
    _nextQuadGroupId = 1;
    _nextSpawnId = 3;
    _nextTargetId = 1;
    _nextBotId = 1;
    document.getElementById('esMapName').value = 'new-map';
    rebuildEditorScene();
    syncSettingsUI();
    _dirty = false;   // task-091 (D1): a brand-new empty map shouldn't prompt on Exit until edited
  }

  // ── Settings panel ──

  function onSettingsOpen() {
    syncSettingsUI();
    settingsPanel.classList.remove('hidden');
  }

  function syncSettingsUI() {
    document.getElementById('esMapName').value = mapData.name || 'my-map';
    document.getElementById('esArenaW').value = mapData.arena.width || 60;
    document.getElementById('esArenaL').value = mapData.arena.length || 90;
    document.getElementById('esWallH').value = mapData.arena.wallHeight || 3.5;
    // Supported modes checkboxes
    var modes = mapData.supportedModes;
    if (!modes && mapData.spawns && typeof normalizeSpawns === 'function') {
      modes = Object.keys(normalizeSpawns(mapData.spawns));
    }
    if (!modes || !modes.length) modes = ['ffa'];
    var ffaCb = document.getElementById('esModeFFA');
    var tdmCb = document.getElementById('esModeTDM');
    var ctfCb = document.getElementById('esModeCTF');
    if (ffaCb) ffaCb.checked = modes.indexOf('ffa') !== -1;
    if (tdmCb) tdmCb.checked = modes.indexOf('tdm') !== -1;
    if (ctfCb) ctfCb.checked = modes.indexOf('ctf') !== -1;
  }

  function onSettingsApply() {
    pushUndo();
    mapData.name = document.getElementById('esMapName').value.trim() || 'my-map';
    mapData.arena.width = Math.max(20, parseInt(document.getElementById('esArenaW').value, 10) || 60);
    mapData.arena.length = Math.max(20, parseInt(document.getElementById('esArenaL').value, 10) || 90);
    mapData.arena.wallHeight = Math.max(1, parseFloat(document.getElementById('esWallH').value) || 3.5);
    // Supported modes
    var modes = [];
    var ffaCb = document.getElementById('esModeFFA');
    var tdmCb = document.getElementById('esModeTDM');
    var ctfCb = document.getElementById('esModeCTF');
    if (ffaCb && ffaCb.checked) modes.push('ffa');
    if (tdmCb && tdmCb.checked) modes.push('tdm');
    if (ctfCb && ctfCb.checked) modes.push('ctf');
    if (modes.length === 0) modes.push('ffa'); // ensure at least one
    mapData.supportedModes = modes;
    rebuildEditorScene();
    settingsPanel.classList.add('hidden');
  }

  // ── Status ──

  function updateStatusBar() {
    var toolName = SHAPE_NAMES[currentTool] || currentTool.charAt(0).toUpperCase() + currentTool.slice(1);
    var toolText = 'Tool: ' + toolName;
    if (mirrorMode !== 'off') {
      var mirrorLabel = mirrorMode === 'quad' ? 'Quad' : mirrorMode.toUpperCase() + '-axis';
      toolText += '  |  Mirror: ' + mirrorLabel;
    }
    var snapLabel = gridSnap && edgeSnap ? 'Grid+Edge' : gridSnap ? 'Grid' : edgeSnap ? 'Edge' : 'Off';
    toolText += '  |  Snap: ' + snapLabel;
    if (toolLabel) toolLabel.textContent = toolText;
    var spawnCount = mapData ? getCurrentSpawns().length : 0;
    var tgtCount = mapData && mapData.trainingTargets ? mapData.trainingTargets.length : 0;
    var botCount = mapData && mapData.trainingBots ? mapData.trainingBots.length : 0;
    var countText = 'Objects: ' + (mapData ? mapData.objects.length : 0) + '  |  Spawns (' + _currentSpawnMode + '): ' + spawnCount;
    if (tgtCount > 0 || botCount > 0) countText += '  |  Targets: ' + tgtCount + '  Bots: ' + botCount;
    if (objCount) objCount.textContent = countText;
  }

  function showEditorToast(msg) {
    if (toolLabel) {
      toolLabel.textContent = msg;
      setTimeout(updateStatusBar, 2000);
    }
  }

  // ── Render loop ──

  function editorRenderLoop() {
    if (!editorActive) return;

    if (playerMode) {
      stepPlayerWalk(1 / 60);
    }

    if (flyMode) {
      var fdir = new THREE.Vector3();
      editorCamera.getWorldDirection(fdir);
      fdir.y = 0; fdir.normalize();
      var fright = new THREE.Vector3().crossVectors(fdir, new THREE.Vector3(0, 1, 0)).normalize();
      if (flyKeys.w) editorCamera.position.addScaledVector(fdir, flySpeed);
      if (flyKeys.s) editorCamera.position.addScaledVector(fdir, -flySpeed);
      if (flyKeys.a) editorCamera.position.addScaledVector(fright, -flySpeed);
      if (flyKeys.d) editorCamera.position.addScaledVector(fright, flySpeed);
      if (flyKeys.space) editorCamera.position.y += flySpeed;
      if (flyKeys.shift) editorCamera.position.y -= flySpeed;
    }

    // Update BoxHelper instances (spawn outlines)
    for (var i = 0; i < boxHelpers.length; i++) {
      if (typeof boxHelpers[i].update === 'function') boxHelpers[i].update();
    }

    editorRenderer.render(editorScene, editorCamera);
    requestAnimationFrame(editorRenderLoop);
  }

})();
