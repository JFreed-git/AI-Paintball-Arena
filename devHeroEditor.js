/**
 * devHeroEditor.js — Hero/weapon stat editor + weapon model builder
 *
 * PURPOSE: Provides UI logic for:
 *   1. Hero Editor: edit hero stats, weapon config, visual settings, with live 3D preview
 *      - Toggle model visibility to inspect hitboxes
 *      - Full 3D drag to move hitbox segments in space (offsetX, offsetY, offsetZ)
 *      - Resize handles (colored spheres at face centers) to resize segments
 *      - View modes: Hitbox, Visual (body parts), Combined
 *      - First-person camera toggle for weapon preview
 *   2. Weapon Model Builder: compose weapon models from box/cylinder parts, live 3D preview,
 *      register into WEAPON_MODEL_REGISTRY, interactive select/drag/resize
 *
 * EXPORTS (window):
 *   _initHeroEditorPreview() — initialize the hero editor 3D preview
 *   _initWmbPreview()        — initialize the weapon model builder 3D preview
 *   _refreshWmbLoadList()    — refresh weapon model load dropdown
 *   _resizeHeroEditorPreview() — resize hero editor preview canvas
 *   _resizeWmbPreview()      — resize weapon model builder preview canvas
 *
 * DEPENDENCIES: Three.js, interactionEngine.js, weapon.js, weaponModels.js,
 *   heroes.js, player.js, devApp.js
 */

(function () {

  // Stash crosshair spread values that have no form fields, so they round-trip on save
  var _stashedCrosshair = { baseSpreadPx: 8, sprintSpreadPx: 20 };
  // Stash abilities/passives so icon edits round-trip on save
  var _stashedPassives = [];
  var _stashedAbilities = [];
  // Stash weapon modifiers (dynamic card-based, like passives)
  var _stashedWeaponModifiers = [];
  var _weaponModifierMeta = {
    meleeOnly:       { name: 'Melee Only (Legacy)', params: [] },
    meleeWeapon:     { name: 'Melee Weapon',        params: [] },
    ignoreHeadshots: { name: 'Ignore Headshots',    params: [] },
    lockOnTracking:  { name: 'Lock-On Tracking',  params: ['coneAngle', 'maxRange', 'turnRate', 'targetHead'] },
    burstFire:       { name: 'Burst Fire',         params: ['count', 'delayMs'] },
    manaCostPerShot: { name: 'Mana Cost/Shot',     params: ['cost'] },
    multiPellet:     { name: 'Multi-Pellet',       params: ['count'] },
    lifestealStacks: { name: 'Lifesteal Stacks',  params: ['percentPerStack', 'maxStacks', 'timeoutMs'] }
  };
  var _weaponModifierDefaults = {
    lockOnTracking:  { coneAngle: 15, maxRange: 60, turnRate: 3.0, targetHead: false },
    burstFire:       { count: 3, delayMs: 80 },
    manaCostPerShot: { cost: 1 },
    multiPellet:     { count: 1 },
    lifestealStacks: { percentPerStack: 2, maxStacks: 10, timeoutMs: 8000 }
  };
  // Stash mana config so it round-trips on save
  var _stashedMana = null;

  // Hub navigation state
  var _currentHeroId = null;
  var _currentSubview = null;       // null | 'weapon' | 'ability' | 'model'
  var _currentAbilityIndex = -1;

  // Check if meleeOnly or meleeWeapon modifier is present in stashed modifiers
  function _hasMeleeOnlyModifier() {
    return _stashedWeaponModifiers.some(function(m) { return m.id === 'meleeOnly' || m.id === 'meleeWeapon'; });
  }

  // Toggle gun/scope/tracer fields based on meleeOnly modifier
  function toggleMeleeOnlyFields() {
    var isMeleeOnly = _hasMeleeOnlyModifier();
    var gunFields = document.getElementById('heGunFields');
    var scopeSection = document.getElementById('heScopeSection');
    var tracerField = document.getElementById('heTracerField');
    var meleeHeader = document.getElementById('heMeleeHeader');
    if (gunFields) gunFields.style.display = isMeleeOnly ? 'none' : '';
    if (scopeSection) scopeSection.style.display = isMeleeOnly ? 'none' : '';
    if (tracerField) tracerField.style.display = isMeleeOnly ? 'none' : '';
    if (meleeHeader) meleeHeader.textContent = isMeleeOnly ? 'Weapon (Melee)' : 'Melee';
  }

  // Hitbox segment state (now includes offsetX, offsetZ, shape, radius)
  // shape: 'box' (default), 'sphere', 'cylinder', 'capsule'
  var _hitboxSegments = [
    { name: "head",  isHead: true, shape: "box", width: 0.5, height: 0.5, depth: 0.5, offsetX: 0, offsetY: 2.95, offsetZ: 0, damageMultiplier: 2.0 },
    { name: "torso", shape: "box", width: 0.6, height: 0.9, depth: 0.5, offsetX: 0, offsetY: 2.05, offsetZ: 0, damageMultiplier: 1.0 },
    { name: "legs",  shape: "box", width: 0.5, height: 1.1, depth: 0.5, offsetX: 0, offsetY: 0.55, offsetZ: 0, damageMultiplier: 0.75 }
  ];

  // --- Undo / Redo ---
  var _undoStack = [];
  var _redoStack = [];
  var MAX_UNDO = 50;

  function snapshotHitboxSegments() {
    return JSON.stringify(_hitboxSegments);
  }

  function restoreHitboxSegments(json) {
    _hitboxSegments = JSON.parse(json);
    _selectedHitboxIndex = -1;
    if (_hitboxInteractionCtrl) _hitboxInteractionCtrl.clearHandles();
    // Sync linked body parts to match restored hitbox data
    for (var i = 0; i < _hitboxSegments.length; i++) {
      var seg = _hitboxSegments[i];
      var li = findLinkedBodyPartIndices(seg);
      var mfo = computeBodyPartsMfo();
      for (var k = 0; k < li.length; k++) {
        var part = _bodyParts[li[k]];
        part.offsetX = Math.round((seg.offsetX / 2) * 100) / 100;
        part.offsetY = Math.max(0, Math.round(((seg.offsetY - mfo) / 2) * 100) / 100);
        part.offsetZ = Math.round((seg.offsetZ / 2) * 100) / 100;
        copyDimsHitboxToBodyPart(seg, part);
      }
    }
    renderHitboxSegmentList();
    updateHeroPreview();
  }

  function pushUndo() {
    _undoStack.push(snapshotHitboxSegments());
    if (_undoStack.length > MAX_UNDO) _undoStack.shift();
    _redoStack = [];
    updateUndoRedoButtons();
  }

  function hitboxUndo() {
    if (_undoStack.length === 0) return;
    _redoStack.push(snapshotHitboxSegments());
    restoreHitboxSegments(_undoStack.pop());
    updateUndoRedoButtons();
  }

  function hitboxRedo() {
    if (_redoStack.length === 0) return;
    _undoStack.push(snapshotHitboxSegments());
    restoreHitboxSegments(_redoStack.pop());
    updateUndoRedoButtons();
  }

  function updateUndoRedoButtons() {
    var undoBtn = document.getElementById('heUndo');
    var redoBtn = document.getElementById('heRedo');
    if (undoBtn) undoBtn.disabled = _undoStack.length === 0;
    if (redoBtn) redoBtn.disabled = _redoStack.length === 0;
  }

  // Debounced undo push for form input (avoids pushing on every keystroke)
  var _formUndoPushed = false;
  function pushUndoForFormInput() {
    if (!_formUndoPushed) {
      pushUndo();
      _formUndoPushed = true;
      setTimeout(function () { _formUndoPushed = false; }, 500);
    }
  }

  // Hitbox preview wireframe objects (scene-level, not parented to player mesh)
  var _hitboxPreviewMeshes = [];

  // Scene-level hitbox group (direct child of _heroPreviewScene)
  var _hitboxGroup = null;

  // ========================
  // HERO EDITOR
  // ========================

  var _heroPreviewRenderer = null;
  var _heroPreviewScene = null;
  var _heroPreviewCamera = null;
  var _heroPreviewPlayer = null;
  var _heroPreviewAnimId = 0;

  // Interaction engine controllers
  var _heroOrbitCtrl = null;
  var _hitboxInteractionCtrl = null;

  // Interactive hitbox editing state
  var _selectedHitboxIndex = -1;

  // Model visibility toggle
  var _modelVisible = true;

  // Snap-to-center toggle (forces offsetX=0, offsetZ=0 when dragging)
  var _snapCenter = false;

  // Resize start state — snapshot of segment/part at drag start, so resize
  // uses startValue + totalDelta instead of currentValue + totalDelta
  var _resizeStartSeg = null;
  var _bpResizeStartPart = null;

  // Body parts state
  var _bodyParts = [];
  var _originalHeroId = null;
  var _bodyPartGroup = null;
  var _bodyPartPreviewMeshes = [];
  var _bodyInteractionCtrl = null;
  var _weaponPreviewGroup = null;

  // Camera offset state — world-space delta from the default camera position.
  // Default camera is at (playerX, feetY + EYE_HEIGHT, playerZ).
  // cameraOffset adds to that: (playerX + co.x, feetY + EYE_HEIGHT + co.y, playerZ + co.z)
  var _cameraOffset = { x: 0, y: 0, z: 0 }; // all zeros = default position
  var _cameraMarkerMesh = null;

  // View mode state
  var _viewMode = 'hitbox';
  var _hideWeapon = false;
  var _fpViewActive = false;

  // Body parts undo/redo
  var _bpUndoStack = [];
  var _bpRedoStack = [];

  // Player feetY in preview scene (GROUND_Y from physics.js)
  function getPreviewFeetY() {
    return (typeof GROUND_Y !== 'undefined') ? GROUND_Y : -1;
  }

  // --- Hitbox world position from segment data ---

  function getHitboxWorldPos(seg) {
    var feetY = getPreviewFeetY();
    return new THREE.Vector3(
      seg.offsetX || 0,
      feetY + seg.offsetY,
      seg.offsetZ || 0
    );
  }

  // --- Handle definitions for hitbox shapes ---

  function getHandleDefsForShape(shape) {
    if (shape === 'sphere') {
      return [
        { axis: 'x', sign:  1, color: 0xff4444 },
        { axis: 'x', sign: -1, color: 0xff4444 },
        { axis: 'y', sign:  1, color: 0x44ff44 },
        { axis: 'y', sign: -1, color: 0x44ff44 }
      ];
    } else if (shape === 'cylinder' || shape === 'capsule') {
      return [
        { axis: 'x', sign:  1, color: 0xff4444 },
        { axis: 'x', sign: -1, color: 0xff4444 },
        { axis: 'y', sign:  1, color: 0x44ff44 },
        { axis: 'y', sign: -1, color: 0x44ff44 }
      ];
    }
    return [
      { axis: 'x', sign:  1, color: 0xff4444 },
      { axis: 'x', sign: -1, color: 0xff4444 },
      { axis: 'y', sign:  1, color: 0x44ff44 },
      { axis: 'y', sign: -1, color: 0x44ff44 },
      { axis: 'z', sign:  1, color: 0x4488ff },
      { axis: 'z', sign: -1, color: 0x4488ff }
    ];
  }

  function getHalfDimForHandle(seg, axis) {
    var shape = seg.shape || 'box';
    if (shape === 'sphere') {
      return seg.radius || 0.25;
    } else if (shape === 'cylinder' || shape === 'capsule') {
      if (axis === 'y') return (seg.height || 0.5) / 2;
      return seg.radius || 0.3;
    }
    if (axis === 'x') return seg.width / 2;
    if (axis === 'y') return seg.height / 2;
    return seg.depth / 2;
  }

  // Build the appropriate geometry for a hitbox segment's shape
  function buildHitboxGeometry(seg) {
    var shape = seg.shape || 'box';
    if (shape === 'sphere') {
      return new THREE.SphereGeometry(seg.radius || 0.25, 16, 12);
    } else if (shape === 'cylinder') {
      var r = seg.radius || 0.3;
      var h = seg.height || 0.5;
      return new THREE.CylinderGeometry(r, r, h, 16);
    } else if (shape === 'capsule') {
      var cr = seg.radius || 0.3;
      var ch = seg.height || 0.5;
      return buildCapsuleGeometry(cr, ch, 16, 8);
    }
    return new THREE.BoxGeometry(seg.width, seg.height, seg.depth);
  }

  // --- Selection and visuals ---

  function selectHitboxSegment(index) {
    _selectedHitboxIndex = index;
    updateHitboxVisuals();

    // Scroll form to selected segment
    if (index >= 0) {
      var container = document.getElementById('heHitboxList');
      if (container) {
        var entries = container.querySelectorAll('.wmb-part');
        if (entries[index]) {
          entries[index].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          entries[index].style.outline = '2px solid #00ff88';
          setTimeout(function () {
            if (entries[index]) entries[index].style.outline = '';
          }, 800);
        }
      }
    }
  }

  function updateHitboxVisuals() {
    var segColors = { head: 0xff4444, torso: 0x44ff44, legs: 0x4488ff };
    var defaultColor = 0xffff44;

    for (var i = 0; i < _hitboxPreviewMeshes.length; i++) {
      var mesh = _hitboxPreviewMeshes[i];
      if (!mesh || !mesh.material) continue;
      var seg = _hitboxSegments[i];
      var segColor = seg ? (seg.isHead ? 0xff4444 : (segColors[seg.name] || defaultColor)) : defaultColor;

      if (i === _selectedHitboxIndex) {
        mesh.material.wireframe = false;
        mesh.material.opacity = 0.5;
        mesh.material.color.setHex(segColor);
      } else {
        mesh.material.wireframe = true;
        mesh.material.opacity = 0.3;
        mesh.material.color.setHex(segColor);
      }
    }
  }

  // --- Toggle model visibility ---

  function toggleModelVisibility() {
    _modelVisible = !_modelVisible;
    var btn = document.getElementById('heToggleModel');
    if (btn) btn.textContent = _modelVisible ? 'Hide Model' : 'Show Model';
    // In hitbox mode, show body part group as reference (always up-to-date)
    if (_viewMode === 'hitbox') {
      if (_bodyPartGroup) _bodyPartGroup.visible = _modelVisible;
    } else {
      applyPlayerMeshVisibility(_modelVisible);
    }
  }

  // --- Hitbox/Body-Part linking helpers ---

  function getBaseName(name) {
    return (name || '').replace(/_hitbox$|_visual$|_part$/, '');
  }

  function findLinkedBodyPartIndices(hitboxSeg) {
    var result = [];
    for (var i = 0; i < _bodyParts.length; i++) {
      if (_bodyParts[i].linkedTo === hitboxSeg.name) result.push(i);
    }
    return result;
  }

  function findLinkedHitboxSegment(bodyPart) {
    if (!bodyPart.linkedTo) return -1;
    for (var i = 0; i < _hitboxSegments.length; i++) {
      if (_hitboxSegments[i].name === bodyPart.linkedTo) return i;
    }
    return -1;
  }

  function autoLinkByName() {
    for (var i = 0; i < _bodyParts.length; i++) {
      if (_bodyParts[i].linkedTo) continue;
      var baseName = getBaseName(_bodyParts[i].name);
      if (!baseName || baseName === 'part' || baseName === 'segment') continue;
      for (var j = 0; j < _hitboxSegments.length; j++) {
        if (getBaseName(_hitboxSegments[j].name) === baseName) {
          _bodyParts[i].linkedTo = _hitboxSegments[j].name;
          break;
        }
      }
    }
  }

  function copyDimsHitboxToBodyPart(seg, part) {
    part.shape = seg.shape || 'box';
    var s = seg.shape || 'box';
    if (s === 'sphere') {
      part.radius = Math.round(((seg.radius || 0.25) / 2) * 100) / 100;
    } else if (s === 'cylinder' || s === 'capsule') {
      part.radius = Math.round(((seg.radius || 0.3) / 2) * 100) / 100;
      part.height = Math.round(((seg.height || 0.5) / 2) * 100) / 100;
    } else {
      part.width  = Math.round(((seg.width  || 0.5) / 2) * 100) / 100;
      part.height = Math.round(((seg.height || 0.5) / 2) * 100) / 100;
      part.depth  = Math.round(((seg.depth  || 0.5) / 2) * 100) / 100;
    }
  }

  function copyDimsBodyPartToHitbox(part, seg) {
    seg.shape = part.shape || 'box';
    var s = part.shape || 'box';
    if (s === 'sphere') {
      seg.radius = Math.round(((part.radius || 0.25) * 2) * 100) / 100;
    } else if (s === 'cylinder' || s === 'capsule') {
      seg.radius = Math.round(((part.radius || 0.3) * 2) * 100) / 100;
      seg.height = Math.round(((part.height || 0.5) * 2) * 100) / 100;
    } else {
      seg.width  = Math.round(((part.width  || 0.5) * 2) * 100) / 100;
      seg.height = Math.round(((part.height || 0.5) * 2) * 100) / 100;
      seg.depth  = Math.round(((part.depth  || 0.5) * 2) * 100) / 100;
    }
  }

  function syncBodyPartToHitbox(hitboxIndex) {
    var seg = _hitboxSegments[hitboxIndex];
    if (!seg) return;
    var linkedIndices = findLinkedBodyPartIndices(seg);
    if (linkedIndices.length === 0) return;
    var feetY = getPreviewFeetY();
    var mfo = computeBodyPartsMfo();
    for (var k = 0; k < linkedIndices.length; k++) {
      var pi = linkedIndices[k];
      var part = _bodyParts[pi];
      part.offsetX = Math.round((seg.offsetX / 2) * 100) / 100;
      part.offsetY = Math.max(0, Math.round(((seg.offsetY - mfo) / 2) * 100) / 100);
      part.offsetZ = Math.round((seg.offsetZ / 2) * 100) / 100;
      copyDimsHitboxToBodyPart(seg, part);
      var mesh = _bodyPartPreviewMeshes[pi];
      if (mesh) {
        mesh.position.set(
          (part.offsetX || 0) * 2,
          feetY + mfo + (part.offsetY || 0) * 2,
          (part.offsetZ || 0) * 2
        );
        mesh.geometry.dispose();
        mesh.geometry = buildBodyPartGeometry(part);
      }
    }
    syncBodyPartFormFromData();
    syncPlayerMeshToBodyParts();
  }

  function syncHitboxToBodyPart(bodyPartIndex) {
    var part = _bodyParts[bodyPartIndex];
    if (!part || !part.linkedTo) return;
    var segIndex = findLinkedHitboxSegment(part);
    if (segIndex < 0) return;
    var seg = _hitboxSegments[segIndex];
    var feetY = getPreviewFeetY();
    var mfo = computeBodyPartsMfo();
    seg.offsetX = Math.round((part.offsetX * 2) * 100) / 100;
    seg.offsetY = Math.max(0, Math.round((part.offsetY * 2 + mfo) * 100) / 100);
    seg.offsetZ = Math.round((part.offsetZ * 2) * 100) / 100;
    copyDimsBodyPartToHitbox(part, seg);
    var mesh = _hitboxPreviewMeshes[segIndex];
    if (mesh) {
      mesh.position.set(seg.offsetX || 0, feetY + seg.offsetY, seg.offsetZ || 0);
      mesh.geometry.dispose();
      mesh.geometry = buildHitboxGeometry(seg);
    }
    syncFormFromSegments();
    syncPlayerMeshToBodyParts();
  }

  function syncPlayerMeshToBodyParts() {
    if (!_heroPreviewPlayer || !_heroPreviewPlayer._meshGroup) return;
    var children = _heroPreviewPlayer._meshGroup.children;
    var bpIndex = 0;
    for (var i = 0; i < children.length; i++) {
      var child = children[i];
      if (!child.userData || !child.userData.isBodyPart) continue;
      if (bpIndex < _bodyParts.length) {
        var part = _bodyParts[bpIndex];
        child.position.set(part.offsetX || 0, part.offsetY || 0, part.offsetZ || 0);
      }
      bpIndex++;
    }
  }

  // --- Hitbox move callback (called by interaction engine) ---

  function onHitboxMove(index, newPos) {
    var seg = _hitboxSegments[index];
    if (!seg) return;

    var feetY = getPreviewFeetY();

    // Update segment offsets (snap center forces X/Z to 0)
    seg.offsetX = _snapCenter ? 0 : Math.round(newPos.x * 100) / 100;

    // Compute shape-specific half-height to prevent going below ground
    var rawOffsetY = Math.round((newPos.y - feetY) * 100) / 100;
    var shape = seg.shape || 'box';
    var halfExtent;
    if (shape === 'box') {
      halfExtent = (seg.height || 0.5) / 2;
    } else if (shape === 'sphere') {
      halfExtent = seg.radius || 0.25;
    } else if (shape === 'cylinder' || shape === 'capsule') {
      halfExtent = (seg.height || 0.5) / 2;
    } else {
      halfExtent = 0;
    }
    seg.offsetY = Math.max(halfExtent, rawOffsetY);

    seg.offsetZ = _snapCenter ? 0 : Math.round(newPos.z * 100) / 100;

    // Move hitbox mesh directly (no full rebuild)
    var mesh = _hitboxPreviewMeshes[index];
    if (mesh) {
      mesh.position.set(seg.offsetX || 0, feetY + seg.offsetY, seg.offsetZ || 0);
    }

    // Sync form fields
    syncFormFromSegments();

    // Sync linked body parts
    syncBodyPartToHitbox(index);
  }

  // --- Hitbox resize callback (called by interaction engine) ---

  function onHitboxResizeStart(index) {
    pushUndo();
    var seg = _hitboxSegments[index];
    if (!seg) return;
    _resizeStartSeg = JSON.parse(JSON.stringify(seg));
  }

  function onHitboxResize(index, axis, sign, delta) {
    var seg = _hitboxSegments[index];
    if (!seg || !_resizeStartSeg) return;
    var start = _resizeStartSeg;

    var shape = seg.shape || 'box';

    if (shape === 'sphere') {
      var newRadius = Math.max(0.05, (start.radius || 0.25) + delta);
      newRadius = snapTo(newRadius, 0.05);
      seg.radius = Math.round(newRadius * 100) / 100;
    } else if (shape === 'cylinder' || shape === 'capsule') {
      if (axis === 'y') {
        var startH = start.height || 0.5;
        var newH = Math.max(0.1, startH + delta);
        newH = snapTo(newH, 0.05);
        newH = Math.round(newH * 100) / 100;
        if (shape === 'capsule') {
          var minH = 2 * (seg.radius || 0.3);
          if (newH < minH) newH = minH;
        }
        var dimChange = newH - startH;
        if (sign < 0) seg.offsetY = Math.max(0, Math.round((start.offsetY - dimChange / 2) * 100) / 100);
        else seg.offsetY = Math.max(0, Math.round((start.offsetY + dimChange / 2) * 100) / 100);
        seg.height = newH;
      } else {
        var newR = Math.max(0.05, (start.radius || 0.3) + delta);
        newR = snapTo(newR, 0.05);
        seg.radius = Math.round(newR * 100) / 100;
        if (shape === 'capsule' && seg.height < 2 * seg.radius) {
          seg.height = Math.round(2 * seg.radius * 100) / 100;
        }
      }
    } else {
      // Box — use start values so total delta doesn't accumulate
      var dimKey = (axis === 'x') ? 'width' : (axis === 'y') ? 'height' : 'depth';
      var offKey = (axis === 'x') ? 'offsetX' : (axis === 'y') ? 'offsetY' : 'offsetZ';
      var startDim = start[dimKey] || 0.5;
      var startOff = start[offKey] || 0;
      var newDim = Math.max(0.1, startDim + delta);
      newDim = snapTo(newDim, 0.05);
      newDim = Math.round(newDim * 100) / 100;

      var boxDimChange = newDim - startDim;
      var boxNewOffset = startOff;
      if (sign < 0) boxNewOffset -= boxDimChange / 2;
      else boxNewOffset += boxDimChange / 2;
      boxNewOffset = Math.round(boxNewOffset * 100) / 100;

      seg[dimKey] = newDim;
      if (axis === 'y') {
        seg.offsetY = Math.max(0, boxNewOffset);
      } else if (_snapCenter) {
        // don't shift X/Z when snap center is on
      } else {
        seg[offKey] = boxNewOffset;
      }
    }

    // Rebuild hitbox mesh geometry
    var mesh = _hitboxPreviewMeshes[index];
    if (mesh) {
      if (mesh.geometry) mesh.geometry.dispose();
      mesh.geometry = buildHitboxGeometry(seg);
      var feetY = getPreviewFeetY();
      mesh.position.set(seg.offsetX || 0, feetY + seg.offsetY, seg.offsetZ || 0);
    }

    // Sync form
    syncFormFromSegments();
    syncBodyPartToHitbox(index);
  }

  var _hePreviewInited = false;
  window._initHeroEditorPreview = function () {
    if (_hePreviewInited) return;
    _hePreviewInited = true;
    var canvas = document.getElementById('heroPreviewCanvas');
    if (!canvas) return;

    _heroPreviewScene = new THREE.Scene();
    _heroPreviewScene.background = new THREE.Color(0x1a1a1a);

    // Lighting
    var hemi = new THREE.HemisphereLight(0x87CEEB, 0x556B2F, 0.6);
    _heroPreviewScene.add(hemi);
    var ambient = new THREE.AmbientLight(0xffffff, 0.4);
    _heroPreviewScene.add(ambient);
    var dir = new THREE.DirectionalLight(0xffffff, 0.8);
    dir.position.set(5, 10, 5);
    _heroPreviewScene.add(dir);

    // Grid floor
    var grid = new THREE.GridHelper(4, 8, 0x333333, 0x222222);
    grid.position.y = -1;
    _heroPreviewScene.add(grid);

    // Scene-level hitbox group
    _hitboxGroup = new THREE.Group();
    _heroPreviewScene.add(_hitboxGroup);

    // Body part group (for Visual mode)
    _bodyPartGroup = new THREE.Group();
    _heroPreviewScene.add(_bodyPartGroup);

    // Weapon preview group
    _weaponPreviewGroup = new THREE.Group();
    _heroPreviewScene.add(_weaponPreviewGroup);

    _heroPreviewCamera = new THREE.PerspectiveCamera(50, canvas.width / canvas.height, 0.1, 100);
    // Add camera to scene so its children (FP weapon viewmodel) render
    _heroPreviewScene.add(_heroPreviewCamera);

    _heroPreviewRenderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
    _heroPreviewRenderer.setSize(canvas.width, canvas.height);

    // Build initial preview player
    updateHeroPreview();

    // Create orbit controller
    _heroOrbitCtrl = createOrbitController({
      canvas: canvas,
      camera: _heroPreviewCamera,
      target: { x: 0, y: 1.5, z: 0 },
      initialAngle: 0,
      initialPitch: 0.3,
      initialDist: 6,
      minDist: 2,
      maxDist: 15
    });

    // Create hitbox interaction controller
    _hitboxInteractionCtrl = createInteractionController({
      canvas: canvas,
      camera: _heroPreviewCamera,
      getObjects: function () { return _hitboxPreviewMeshes; },
      getHandleParent: function () { return _hitboxGroup; },
      onSelect: function (index) {
        selectHitboxSegment(index);
      },
      onMoveStart: function (index) {
        pushUndo();
        if (index >= 0 && index < _hitboxSegments.length &&
            findLinkedBodyPartIndices(_hitboxSegments[index]).length > 0) {
          pushBodyPartUndo();
        }
      },
      onMove: function (index, newPos) {
        onHitboxMove(index, newPos);
      },
      onMoveEnd: function () {},
      getHandleDefs: function (index) {
        if (index < 0 || index >= _hitboxSegments.length) return [];
        var seg = _hitboxSegments[index];
        return getHandleDefsForShape(seg.shape || 'box');
      },
      getObjectCenter: function (index) {
        if (index < 0 || index >= _hitboxSegments.length) return null;
        return getHitboxWorldPos(_hitboxSegments[index]);
      },
      getHalfDim: function (index, axis) {
        if (index < 0 || index >= _hitboxSegments.length) return 0;
        return getHalfDimForHandle(_hitboxSegments[index], axis);
      },
      onResizeStart: function (index) {
        onHitboxResizeStart(index);
      },
      onResize: function (index, axis, sign, delta) {
        onHitboxResize(index, axis, sign, delta);
      },
      onResizeEnd: function () {},
      snapGrid: 0.05,
      getSnapCenter: function () { return _snapCenter; },
      orbitController: _heroOrbitCtrl
    });
    _hitboxInteractionCtrl.enable();

    // Body part interaction controller (starts disabled, enabled in Visual mode)
    _bodyInteractionCtrl = createInteractionController({
      canvas: canvas,
      camera: _heroPreviewCamera,
      getObjects: function () { return _bodyPartPreviewMeshes; },
      getHandleParent: function () { return _bodyPartGroup; },
      onSelect: function (index) { selectBodyPart(index); },
      onMoveStart: function (index) {
        pushBodyPartUndo();
        if (index >= 0 && index < _bodyParts.length && _bodyParts[index].linkedTo) {
          pushUndo();
        }
      },
      onMove: function (index, newPos) { onBodyPartMove(index, newPos); },
      onMoveEnd: function () {},
      getHandleDefs: function (index) { return getBodyPartHandleDefs(index); },
      getObjectCenter: function (index) { return getBodyPartCenter(index); },
      getHalfDim: function (index, axis) { return getBodyPartHalfDim(index, axis); },
      onResizeStart: function (index) { onBodyPartResizeStart(index); },
      onResize: function (index, axis, sign, delta) { onBodyPartResize(index, axis, sign, delta); },
      onResizeEnd: function () {},
      snapGrid: 0.05,
      orbitController: _heroOrbitCtrl
    });
    // Starts disabled — hitbox mode is default

    // Animate with orbit camera
    function animatePreview() {
      _heroPreviewAnimId = requestAnimationFrame(animatePreview);
      if (_heroOrbitCtrl && _heroOrbitCtrl.isEnabled()) {
        _heroOrbitCtrl.update();
      }
      _heroPreviewRenderer.render(_heroPreviewScene, _heroPreviewCamera);
    }
    animatePreview();

    // Wire form inputs to live preview updates
    wireHeroEditorInputs();
  };

  // --- View mode switching ---

  function setViewMode(mode) {
    _viewMode = mode;

    // Update mode button active states
    var modeButtons = document.querySelectorAll('.he-mode-btn');
    modeButtons.forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
    });

    var hideModelBtn = document.getElementById('heToggleModel');
    var hideWeaponBtn = document.getElementById('heHideWeapon');
    var snapCenterBtn = document.getElementById('heSnapCenter');
    var rightContent = document.getElementById('devRightPanelContent');
    var bodyContent = document.getElementById('heBodyPartsContent');
    var rightTitle = document.querySelector('#devRightPanelHeader h3');

    if (mode === 'hitbox') {
      // Hitbox mode: show body parts as reference when model visible, show hitbox wireframes
      if (_bodyPartGroup) _bodyPartGroup.visible = _modelVisible;
      if (_hitboxGroup) _hitboxGroup.visible = true;
      if (_weaponPreviewGroup) _weaponPreviewGroup.visible = false;
      applyPlayerMeshVisibility(false);
      if (_hitboxInteractionCtrl) _hitboxInteractionCtrl.enable();
      if (_bodyInteractionCtrl) _bodyInteractionCtrl.disable();
      if (rightContent) rightContent.classList.remove('hidden');
      if (bodyContent) bodyContent.classList.add('hidden');
      if (rightTitle) rightTitle.textContent = 'Hitbox Segments';
      if (hideModelBtn) hideModelBtn.classList.remove('hidden');
      if (hideWeaponBtn) hideWeaponBtn.classList.add('hidden');
      if (snapCenterBtn) snapCenterBtn.classList.remove('hidden');
    } else if (mode === 'visual') {
      // Visual mode: show editable body parts, hide player mesh, optionally show weapon
      if (_bodyPartGroup) _bodyPartGroup.visible = true;
      if (_hitboxGroup) _hitboxGroup.visible = false;
      if (_weaponPreviewGroup) _weaponPreviewGroup.visible = !_hideWeapon;
      applyPlayerMeshVisibility(false);
      if (_hitboxInteractionCtrl) _hitboxInteractionCtrl.disable();
      if (_bodyInteractionCtrl) _bodyInteractionCtrl.enable();
      if (rightContent) rightContent.classList.add('hidden');
      if (bodyContent) bodyContent.classList.remove('hidden');
      if (rightTitle) rightTitle.textContent = 'Body Parts';
      if (hideModelBtn) hideModelBtn.classList.add('hidden');
      if (hideWeaponBtn) hideWeaponBtn.classList.remove('hidden');
      if (snapCenterBtn) snapCenterBtn.classList.remove('hidden');
    } else if (mode === 'combined') {
      // Combined mode: show body parts + hitbox wireframes overlaid, hide player mesh
      if (_bodyPartGroup) _bodyPartGroup.visible = true;
      if (_hitboxGroup) _hitboxGroup.visible = true;
      if (_weaponPreviewGroup) _weaponPreviewGroup.visible = true;
      applyPlayerMeshVisibility(false);
      if (_hitboxInteractionCtrl) _hitboxInteractionCtrl.disable();
      if (_bodyInteractionCtrl) _bodyInteractionCtrl.disable();
      // Show hitbox wireframes with reduced opacity in combined mode
      for (var i = 0; i < _hitboxPreviewMeshes.length; i++) {
        var m = _hitboxPreviewMeshes[i];
        if (m && m.material) {
          m.material.wireframe = true;
          m.material.opacity = 0.15;
        }
      }
      if (rightContent) rightContent.classList.remove('hidden');
      if (bodyContent) bodyContent.classList.remove('hidden');
      if (rightTitle) rightTitle.textContent = 'Combined View';
      if (hideModelBtn) hideModelBtn.classList.add('hidden');
      if (hideWeaponBtn) hideWeaponBtn.classList.remove('hidden');
      if (snapCenterBtn) snapCenterBtn.classList.add('hidden');
    }
  }

  function applyPlayerMeshVisibility(visible) {
    if (_heroPreviewPlayer && _heroPreviewPlayer._meshGroup) {
      _heroPreviewPlayer._meshGroup.traverse(function (child) {
        if (child === _heroPreviewPlayer._meshGroup) return;
        if (child.userData && child.userData.isBodyPart) {
          child.visible = visible;
        }
        if (child === _heroPreviewPlayer._weaponAttachPoint) {
          child.visible = visible;
        }
      });
    }
  }

  // --- Body part stubs (fleshed out in Phase 4) ---

  var _selectedBodyPartIndex = -1;

  function isCameraMarkerIndex(index) {
    return index === _bodyParts.length;
  }

  function selectBodyPart(index) {
    _selectedBodyPartIndex = index;
    updateBodyPartVisuals();
    // Scroll to part in list
    if (index >= 0) {
      var container = document.getElementById('heBodyPartList');
      if (container) {
        var entries = container.querySelectorAll('.wmb-part');
        if (entries[index]) {
          entries[index].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          entries[index].style.outline = '2px solid #00ff88';
          setTimeout(function () { if (entries[index]) entries[index].style.outline = ''; }, 800);
        }
      }
    }
  }

  function updateBodyPartVisuals() {
    for (var i = 0; i < _bodyPartPreviewMeshes.length; i++) {
      var mesh = _bodyPartPreviewMeshes[i];
      if (!mesh) continue;
      // Camera marker uses invisible wrap mesh — skip material opacity changes
      if (mesh.userData && mesh.userData.isCameraMarker) continue;
      if (!mesh.material) continue;
      if (i === _selectedBodyPartIndex) {
        mesh.material.transparent = true;
        mesh.material.opacity = 0.7;
      } else {
        mesh.material.transparent = false;
        mesh.material.opacity = 1.0;
      }
    }
  }

  function onBodyPartMove(index, newPos) {
    // Camera marker move
    if (isCameraMarkerIndex(index)) {
      var feetY = getPreviewFeetY();
      var eyeH = (typeof EYE_HEIGHT !== 'undefined') ? EYE_HEIGHT : 2.0;
      _cameraOffset.x = Math.round(newPos.x * 100) / 100;
      _cameraOffset.y = Math.round((newPos.y - feetY - eyeH) * 100) / 100;
      _cameraOffset.z = Math.round(newPos.z * 100) / 100;
      var mesh = _bodyPartPreviewMeshes[index];
      if (mesh) mesh.position.set(newPos.x, newPos.y, newPos.z);
      syncBodyPartFormFromData();
      return;
    }
    if (index < 0 || index >= _bodyParts.length) return;
    var part = _bodyParts[index];
    var feetY = getPreviewFeetY();
    var mfo = computeBodyPartsMfo();
    // Convert from world coords (2x scaled) back to local offsets
    part.offsetX = Math.round((newPos.x / 2) * 100) / 100;
    part.offsetY = Math.max(0, Math.round(((newPos.y - feetY - mfo) / 2) * 100) / 100);
    part.offsetZ = Math.round((newPos.z / 2) * 100) / 100;
    // Move mesh directly in world coords
    var mesh = _bodyPartPreviewMeshes[index];
    if (mesh) mesh.position.set(newPos.x, newPos.y, newPos.z);
    syncBodyPartFormFromData();

    // Sync linked hitbox segment
    syncHitboxToBodyPart(index);

    syncPlayerMeshToBodyParts();
  }

  function onBodyPartResizeStart(index) {
    if (isCameraMarkerIndex(index)) return; // Camera marker can't be resized
    pushBodyPartUndo();
    if (index >= 0 && index < _bodyParts.length) {
      _bpResizeStartPart = JSON.parse(JSON.stringify(_bodyParts[index]));
    }
  }

  function onBodyPartResize(index, axis, sign, delta) {
    if (isCameraMarkerIndex(index)) return; // Camera marker can't be resized
    if (index < 0 || index >= _bodyParts.length) return;
    var part = _bodyParts[index];
    var start = _bpResizeStartPart;
    if (!start) return;
    var shape = part.shape || 'box';
    // Delta is in world coords (2x scaled), convert to local
    var localDelta = delta / 2;

    if (shape === 'sphere') {
      part.radius = Math.max(0.05, Math.round(((start.radius || 0.25) + localDelta) * 100) / 100);
    } else if (shape === 'cylinder' || shape === 'capsule') {
      if (axis === 'y') {
        part.height = Math.max(0.1, Math.round(((start.height || 0.5) + localDelta) * 100) / 100);
      } else {
        part.radius = Math.max(0.05, Math.round(((start.radius || 0.3) + localDelta) * 100) / 100);
      }
    } else {
      var dimKey = (axis === 'x') ? 'width' : (axis === 'y') ? 'height' : 'depth';
      part[dimKey] = Math.max(0.1, Math.round(((start[dimKey] || 0.5) + localDelta) * 100) / 100);
    }

    // Rebuild mesh geometry and reposition
    var mesh = _bodyPartPreviewMeshes[index];
    if (mesh) {
      if (mesh.geometry) mesh.geometry.dispose();
      mesh.geometry = buildBodyPartGeometry(part);
    }
    syncBodyPartFormFromData();
    syncHitboxToBodyPart(index);
  }

  function getBodyPartHandleDefs(index) {
    if (isCameraMarkerIndex(index)) return []; // Camera marker: move only, no resize handles
    if (index < 0 || index >= _bodyParts.length) return [];
    return getHandleDefsForShape(_bodyParts[index].shape || 'box');
  }

  function getBodyPartCenter(index) {
    if (isCameraMarkerIndex(index)) return getCameraMarkerWorldPos();
    if (index < 0 || index >= _bodyParts.length) return null;
    return getBodyPartWorldPos(_bodyParts[index]);
  }

  function getBodyPartHalfDim(index, axis) {
    if (isCameraMarkerIndex(index)) return 0.25; // Small fixed size for camera marker
    if (index < 0 || index >= _bodyParts.length) return 0;
    // Return half-dim in world coords (2x scale)
    return getHalfDimForHandle(_bodyParts[index], axis) * 2;
  }

  function buildBodyPartGeometry(part) {
    return buildHitboxGeometry(part); // Same shape dispatch
  }

  function pushBodyPartUndo() {
    _bpUndoStack.push(JSON.stringify({ parts: _bodyParts, cam: _cameraOffset }));
    if (_bpUndoStack.length > MAX_UNDO) _bpUndoStack.shift();
    _bpRedoStack = [];
    updateBodyPartUndoRedoButtons();
  }

  function bodyPartUndo() {
    if (_bpUndoStack.length === 0) return;
    _bpRedoStack.push(JSON.stringify({ parts: _bodyParts, cam: _cameraOffset }));
    var state = JSON.parse(_bpUndoStack.pop());
    _bodyParts = state.parts || state;
    if (state.cam) _cameraOffset = state.cam;
    _selectedBodyPartIndex = -1;
    if (_bodyInteractionCtrl) _bodyInteractionCtrl.clearHandles();
    // Sync linked hitboxes to match restored body part data
    for (var i = 0; i < _bodyParts.length; i++) {
      var p = _bodyParts[i];
      if (!p.linkedTo) continue;
      var si = findLinkedHitboxSegment(p);
      if (si < 0) continue;
      var seg = _hitboxSegments[si];
      var mfo = computeBodyPartsMfo();
      seg.offsetX = Math.round((p.offsetX * 2) * 100) / 100;
      seg.offsetY = Math.max(0, Math.round((p.offsetY * 2 + mfo) * 100) / 100);
      seg.offsetZ = Math.round((p.offsetZ * 2) * 100) / 100;
      copyDimsBodyPartToHitbox(p, seg);
    }
    renderBodyPartList();
    updateHeroPreview();
    updateBodyPartUndoRedoButtons();
  }

  function bodyPartRedo() {
    if (_bpRedoStack.length === 0) return;
    _bpUndoStack.push(JSON.stringify({ parts: _bodyParts, cam: _cameraOffset }));
    var state = JSON.parse(_bpRedoStack.pop());
    _bodyParts = state.parts || state;
    if (state.cam) _cameraOffset = state.cam;
    _selectedBodyPartIndex = -1;
    if (_bodyInteractionCtrl) _bodyInteractionCtrl.clearHandles();
    // Sync linked hitboxes to match restored body part data
    for (var i = 0; i < _bodyParts.length; i++) {
      var p = _bodyParts[i];
      if (!p.linkedTo) continue;
      var si = findLinkedHitboxSegment(p);
      if (si < 0) continue;
      var seg = _hitboxSegments[si];
      var mfo = computeBodyPartsMfo();
      seg.offsetX = Math.round((p.offsetX * 2) * 100) / 100;
      seg.offsetY = Math.max(0, Math.round((p.offsetY * 2 + mfo) * 100) / 100);
      seg.offsetZ = Math.round((p.offsetZ * 2) * 100) / 100;
      copyDimsBodyPartToHitbox(p, seg);
    }
    renderBodyPartList();
    updateHeroPreview();
    updateBodyPartUndoRedoButtons();
  }

  function updateBodyPartUndoRedoButtons() {
    var undoBtn = document.getElementById('heBPUndo');
    var redoBtn = document.getElementById('heBPRedo');
    if (undoBtn) undoBtn.disabled = _bpUndoStack.length === 0;
    if (redoBtn) redoBtn.disabled = _bpRedoStack.length === 0;
  }

  function renderBodyPartList() {
    var container = document.getElementById('heBodyPartList');
    if (!container) return;
    container.innerHTML = '';

    _bodyParts.forEach(function (part, i) {
      var div = document.createElement('div');
      div.className = 'wmb-part';

      var header = document.createElement('div');
      header.className = 'wmb-part-header';
      header.innerHTML = '<span>' + (part.name || 'part').toUpperCase() + ' #' + (i + 1) + '</span>';
      var removeBtn = document.createElement('button');
      removeBtn.className = 'wmb-part-remove';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', function () { removeBodyPart(i); });
      header.appendChild(removeBtn);
      div.appendChild(header);

      // Link dropdown
      var linkRow = document.createElement('div');
      linkRow.className = 'dev-field';
      var linkLbl = document.createElement('label');
      linkLbl.textContent = 'Link';
      var linkSelect = document.createElement('select');
      var noneOpt = document.createElement('option');
      noneOpt.value = '';
      noneOpt.textContent = '(none)';
      if (!part.linkedTo) noneOpt.selected = true;
      linkSelect.appendChild(noneOpt);
      for (var si = 0; si < _hitboxSegments.length; si++) {
        var seg = _hitboxSegments[si];
        var opt = document.createElement('option');
        opt.value = seg.name;
        opt.textContent = (seg.name || 'segment').toUpperCase() + ' #' + (si + 1);
        if (part.linkedTo === seg.name) opt.selected = true;
        linkSelect.appendChild(opt);
      }
      (function (idx) {
        linkSelect.addEventListener('change', function () {
          _bodyParts[idx].linkedTo = linkSelect.value || null;
          if (linkSelect.value) {
            syncHitboxToBodyPart(idx);
            updateHeroPreview();
          }
          renderBodyPartList();
          renderHitboxSegmentList();
        });
      })(i);
      linkRow.appendChild(linkLbl);
      linkRow.appendChild(linkSelect);
      div.appendChild(linkRow);

      // Shape dropdown
      var shapeRow = document.createElement('div');
      shapeRow.className = 'dev-field';
      var shapeLbl = document.createElement('label');
      shapeLbl.textContent = 'Shape';
      var shapeSelect = document.createElement('select');
      ['box', 'sphere', 'cylinder', 'capsule'].forEach(function (s) {
        var opt = document.createElement('option');
        opt.value = s;
        opt.textContent = s.charAt(0).toUpperCase() + s.slice(1);
        if ((part.shape || 'box') === s) opt.selected = true;
        shapeSelect.appendChild(opt);
      });
      shapeSelect.addEventListener('change', function () {
        pushBodyPartUndo();
        part.shape = shapeSelect.value;
        if (part.shape === 'sphere' && !part.radius) part.radius = 0.25;
        if ((part.shape === 'cylinder' || part.shape === 'capsule') && !part.radius) part.radius = 0.3;
        if (part.shape === 'box' && !part.width) { part.width = 0.5; part.depth = 0.5; }
        renderBodyPartList();
        updateBodyPartPreview();
      });
      shapeRow.appendChild(shapeLbl);
      shapeRow.appendChild(shapeSelect);
      div.appendChild(shapeRow);

      // Dimension fields (displayed in world-space coordinates)
      var fields = getBodyPartFieldsForShape(part.shape || 'box');
      fields.forEach(function (f) {
        var row = document.createElement('div');
        row.className = 'dev-field';
        var lbl = document.createElement('label');
        lbl.textContent = f.label;
        var inp = document.createElement('input');
        inp.type = f.type || 'number';
        if (f.step) inp.step = String(f.step);
        // Display in world-space: stored * worldScale (+ mfo for offsetY)
        var rawVal = part[f.key] != null ? part[f.key] : (f.def || 0);
        var displayVal = rawVal;
        if (f.worldScale) {
          displayVal = rawVal * f.worldScale;
          if (f.addMfo) displayVal += computeBodyPartsMfo();
        }
        inp.value = String(Math.round(displayVal * 100) / 100);
        inp.addEventListener('input', function () {
          pushBodyPartUndo();
          if (f.type === 'text') {
            part[f.key] = inp.value;
          } else {
            var inputVal = parseFloat(inp.value) || 0;
            if (f.worldScale) {
              if (f.addMfo) inputVal -= computeBodyPartsMfo();
              inputVal /= f.worldScale;
            }
            part[f.key] = inputVal;
          }
          updateBodyPartPreview();
          if (f.key === 'offsetX' || f.key === 'offsetY' || f.key === 'offsetZ') {
            syncHitboxToBodyPart(i);
          }
        });
        row.appendChild(lbl);
        row.appendChild(inp);
        div.appendChild(row);
      });

      // Color
      var colorRow = document.createElement('div');
      colorRow.className = 'dev-field';
      var colorLbl = document.createElement('label');
      colorLbl.textContent = 'Color';
      var colorInp = document.createElement('input');
      colorInp.type = 'color';
      colorInp.value = part.color || '#66ffcc';
      colorInp.addEventListener('input', function () {
        part.color = colorInp.value;
        updateBodyPartPreview();
      });
      var resetColorBtn = document.createElement('button');
      resetColorBtn.textContent = 'Hero';
      resetColorBtn.className = 'wmb-part-remove';
      resetColorBtn.style.borderColor = '#666';
      resetColorBtn.style.color = '#aaa';
      resetColorBtn.addEventListener('click', function () {
        part.color = null;
        colorInp.value = document.getElementById('heColor').value || '#66ffcc';
        updateBodyPartPreview();
      });
      colorRow.appendChild(colorLbl);
      colorRow.appendChild(colorInp);
      colorRow.appendChild(resetColorBtn);
      div.appendChild(colorRow);

      // Rotation fields (unique to body parts)
      ['rotationX', 'rotationY', 'rotationZ'].forEach(function (rKey, ri) {
        var row = document.createElement('div');
        row.className = 'dev-field';
        var lbl = document.createElement('label');
        lbl.textContent = 'Rot ' + 'XYZ'[ri];
        var inp = document.createElement('input');
        inp.type = 'number';
        inp.step = '0.1';
        inp.value = String(part[rKey] || 0);
        inp.addEventListener('input', function () {
          part[rKey] = parseFloat(inp.value) || 0;
          updateBodyPartPreview();
        });
        row.appendChild(lbl);
        row.appendChild(inp);
        div.appendChild(row);
      });

      container.appendChild(div);
    });

    // Camera marker entry (always last)
    var camDiv = document.createElement('div');
    camDiv.className = 'wmb-part';
    camDiv.style.borderLeft = '3px solid #ffaa00';
    var camHeader = document.createElement('div');
    camHeader.className = 'wmb-part-header';
    camHeader.innerHTML = '<span style="color:#ffaa00">CAMERA EYE</span>';
    var camResetBtn = document.createElement('button');
    camResetBtn.className = 'wmb-part-remove';
    camResetBtn.textContent = 'Reset';
    camResetBtn.style.borderColor = '#666';
    camResetBtn.style.color = '#aaa';
    camResetBtn.addEventListener('click', function () {
      _cameraOffset = { x: 0, y: 0, z: 0 };
      renderBodyPartList();
      updateBodyPartPreview();
    });
    camHeader.appendChild(camResetBtn);
    camDiv.appendChild(camHeader);

    // Camera offset fields — world-space deltas from default position
    var camFields = [
      { label: 'Offset X', key: 'x' },
      { label: 'Offset Y', key: 'y' },
      { label: 'Offset Z', key: 'z' }
    ];
    var eyeH = (typeof EYE_HEIGHT !== 'undefined') ? EYE_HEIGHT : 2.0;
    camFields.forEach(function (f) {
      var row = document.createElement('div');
      row.className = 'dev-field';
      var lbl = document.createElement('label');
      lbl.textContent = f.label;
      var inp = document.createElement('input');
      inp.type = 'number';
      inp.step = '0.1';
      inp.value = String(Math.round((_cameraOffset[f.key] || 0) * 100) / 100);
      inp.addEventListener('input', function () {
        _cameraOffset[f.key] = Math.round((parseFloat(inp.value) || 0) * 100) / 100;
        updateBodyPartPreview();
      });
      row.appendChild(lbl);
      row.appendChild(inp);
      camDiv.appendChild(row);
    });

    // Note about default
    var noteDiv = document.createElement('div');
    noteDiv.style.cssText = 'font-size:10px;color:#888;padding:2px 4px;';
    noteDiv.textContent = 'Offset from default eye pos (Y=' + eyeH.toFixed(1) + ')';
    camDiv.appendChild(noteDiv);

    container.appendChild(camDiv);
  }

  // Body part fields display in world-space coordinates (matching hitbox units).
  // Stored values are local (pre-2x mesh scale); worldScale converts for display.
  // offsetY also adds meshFeetOffset so it matches hitbox offsetY directly.
  function getBodyPartFieldsForShape(shape) {
    var common = [{ label: 'Name', key: 'name', type: 'text', def: 'part' }];
    var dimFields;
    if (shape === 'sphere') {
      dimFields = [{ label: 'Radius', key: 'radius', step: 0.1, def: 0.25, worldScale: 2 }];
    } else if (shape === 'cylinder' || shape === 'capsule') {
      dimFields = [
        { label: 'Radius', key: 'radius', step: 0.1, def: 0.3, worldScale: 2 },
        { label: 'Height', key: 'height', step: 0.1, def: 0.5, worldScale: 2 }
      ];
    } else {
      dimFields = [
        { label: 'Width', key: 'width', step: 0.1, def: 0.5, worldScale: 2 },
        { label: 'Height', key: 'height', step: 0.1, def: 0.5, worldScale: 2 },
        { label: 'Depth', key: 'depth', step: 0.1, def: 0.5, worldScale: 2 }
      ];
    }
    var offsetFields = [
      { label: 'Offset X', key: 'offsetX', step: 0.1, def: 0, worldScale: 2 },
      { label: 'Offset Y', key: 'offsetY', step: 0.1, def: 1.0, worldScale: 2, addMfo: true },
      { label: 'Offset Z', key: 'offsetZ', step: 0.1, def: 0, worldScale: 2 }
    ];
    return common.concat(dimFields, offsetFields);
  }

  function addBodyPart() {
    pushBodyPartUndo();
    _bodyParts.push({
      name: 'part', shape: 'box', width: 0.5, height: 0.5, depth: 0.5,
      offsetX: 0, offsetY: 1.0, offsetZ: 0,
      rotationX: 0, rotationY: 0, rotationZ: 0, color: null
    });
    renderBodyPartList();
    updateBodyPartPreview();
  }

  function removeBodyPart(index) {
    pushBodyPartUndo();
    if (index === _selectedBodyPartIndex) {
      _selectedBodyPartIndex = -1;
      if (_bodyInteractionCtrl) _bodyInteractionCtrl.clearHandles();
    } else if (index < _selectedBodyPartIndex) {
      _selectedBodyPartIndex--;
    }
    _bodyParts.splice(index, 1);
    renderBodyPartList();
    updateBodyPartPreview();
  }

  function syncBodyPartFormFromData() {
    // Simple re-render approach
    renderBodyPartList();
  }

  // Compute meshFeetOffset directly from the current _bodyParts array.
  // This avoids using a stale value from _heroPreviewPlayer when body parts
  // have been edited without rebuilding the Player.
  function computeBodyPartsMfo() {
    var parts = (_bodyParts && _bodyParts.length > 0) ? _bodyParts : null;
    if (!parts) {
      return (_heroPreviewPlayer && _heroPreviewPlayer._meshFeetOffset) || 0;
    }
    var minY = Infinity;
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      var shape = part.shape || 'box';
      var localY = part.offsetY || 0;
      var halfExtent;
      if (shape === 'sphere') {
        halfExtent = part.radius || 0.25;
      } else if (shape === 'cylinder' || shape === 'capsule') {
        halfExtent = (part.height || 0.5) / 2;
      } else {
        halfExtent = (part.height || 0.5) / 2;
      }
      var worldBottom = (localY - halfExtent) * 2; // 2x mesh scale
      if (worldBottom < minY) minY = worldBottom;
    }
    return (minY === Infinity) ? 0 : -minY;
  }

  // Helper to get the player mesh group's Y origin in world coords.
  // Body parts use LOCAL coords (pre-2x scale), so we need the same
  // transform as the player mesh: group at (0, feetY + meshFeetOffset, 0), scale 2x.
  function getBodyPartWorldPos(part) {
    var feetY = getPreviewFeetY();
    var mfo = computeBodyPartsMfo();
    return new THREE.Vector3(
      (part.offsetX || 0) * 2,
      feetY + mfo + (part.offsetY || 0) * 2,
      (part.offsetZ || 0) * 2
    );
  }

  function updateBodyPartPreview() {
    if (!_bodyPartGroup) return;

    // Clear old meshes. Traverse rather than disposing only the direct child:
    // the camera marker is a wrapper mesh with a nested group (body + lens), and
    // a shallow dispose leaks those nested geometries/materials on every edit.
    while (_bodyPartGroup.children.length > 0) {
      var old = _bodyPartGroup.children[0];
      _bodyPartGroup.remove(old);
      if (old.traverse) old.traverse(function (c) { if (c.geometry) c.geometry.dispose(); if (c.material) c.material.dispose(); });
    }
    _bodyPartPreviewMeshes = [];

    var heroColor = '#66ffcc';
    var heColorEl = document.getElementById('heColor');
    if (heColorEl) heroColor = heColorEl.value;

    for (var i = 0; i < _bodyParts.length; i++) {
      var part = _bodyParts[i];
      var geom = buildBodyPartGeometry(part);
      var color = part.color || heroColor;
      var mat = new THREE.MeshLambertMaterial({ color: color });
      var mesh = new THREE.Mesh(geom, mat);
      // Position in world coords matching the player mesh (2x scale)
      var wp = getBodyPartWorldPos(part);
      mesh.position.copy(wp);
      mesh.rotation.set(part.rotationX || 0, part.rotationY || 0, part.rotationZ || 0);
      mesh.scale.set(2, 2, 2);
      _bodyPartGroup.add(mesh);
      _bodyPartPreviewMeshes.push(mesh);
    }

    // Add camera marker mesh (always last in the meshes array)
    _cameraMarkerMesh = buildCameraMarkerMesh();
    var camWp = getCameraMarkerWorldPos();
    _cameraMarkerMesh.position.copy(camWp);
    _bodyPartGroup.add(_cameraMarkerMesh);
    _bodyPartPreviewMeshes.push(_cameraMarkerMesh);

    updateBodyPartVisuals();
  }

  // Build a distinctive camera marker mesh — a small eye/lens shape
  function buildCameraMarkerMesh() {
    var group = new THREE.Group();
    // Main body: small box
    var bodyGeom = new THREE.BoxGeometry(0.3, 0.2, 0.25);
    var bodyMat = new THREE.MeshLambertMaterial({ color: 0xffaa00 });
    var bodyMesh = new THREE.Mesh(bodyGeom, bodyMat);
    group.add(bodyMesh);
    // Lens: cylinder pointing forward (-Z)
    var lensGeom = new THREE.CylinderGeometry(0.08, 0.08, 0.15, 8);
    var lensMat = new THREE.MeshLambertMaterial({ color: 0x2244ff });
    var lensMesh = new THREE.Mesh(lensGeom, lensMat);
    lensMesh.rotation.x = Math.PI / 2;
    lensMesh.position.z = -0.2;
    group.add(lensMesh);
    // Make it a single selectable object by using the group trick:
    // The interaction controller needs a .geometry for raycasting, so wrap in a transparent sphere
    var wrapGeom = new THREE.SphereGeometry(0.25, 8, 8);
    var wrapMat = new THREE.MeshBasicMaterial({ visible: false });
    var wrapMesh = new THREE.Mesh(wrapGeom, wrapMat);
    wrapMesh.add(group);
    wrapMesh.userData.isCameraMarker = true;
    return wrapMesh;
  }

  // Get camera marker world position in the editor scene.
  // Default camera is at (0, feetY + EYE_HEIGHT, 0); offset is added in world-space.
  function getCameraMarkerWorldPos() {
    var feetY = getPreviewFeetY();
    var eyeH = (typeof EYE_HEIGHT !== 'undefined') ? EYE_HEIGHT : 2.0;
    return new THREE.Vector3(
      _cameraOffset.x || 0,
      feetY + eyeH + (_cameraOffset.y || 0),
      _cameraOffset.z || 0
    );
  }

  // --- FP View toggle ---

  var _fpViewYaw = 0;
  var _fpViewPitch = 0;
  var _fpWeaponGroup = null;

  function toggleFPView() {
    _fpViewActive = !_fpViewActive;
    var btn = document.getElementById('heFPView');

    if (_fpViewActive) {
      if (btn) btn.textContent = 'Orbit View';
      if (_heroOrbitCtrl) _heroOrbitCtrl.disable();
      if (_hitboxInteractionCtrl) _hitboxInteractionCtrl.disable();
      if (_bodyInteractionCtrl) _bodyInteractionCtrl.disable();

      // Position camera at eye height
      var feetY = getPreviewFeetY();
      _heroPreviewCamera.position.set(0, feetY + (typeof EYE_HEIGHT !== 'undefined' ? EYE_HEIGHT : 1.6) * 2, 0);
      _fpViewYaw = Math.PI; // Look along +Z initially
      _fpViewPitch = 0;
      updateFPCameraRotation();

      // Build FP weapon viewmodel
      var modelType = document.getElementById('heModelType');
      var mt = modelType ? modelType.value : 'default';
      if (typeof buildWeaponModel === 'function') {
        _fpWeaponGroup = new THREE.Group();
        var model = buildWeaponModel(mt);
        _fpWeaponGroup.add(model);

        // Get FP offset from form or defaults
        var fpOx = parseFloat((document.getElementById('heFPOffsetX') || {}).value) || 0.28;
        var fpOy = parseFloat((document.getElementById('heFPOffsetY') || {}).value) || -0.22;
        var fpOz = parseFloat((document.getElementById('heFPOffsetZ') || {}).value) || -0.45;
        var fpRx = parseFloat((document.getElementById('heFPRotX') || {}).value) || 0.05;
        var fpRy = parseFloat((document.getElementById('heFPRotY') || {}).value) || -0.15;
        var fpRz = parseFloat((document.getElementById('heFPRotZ') || {}).value) || 0;

        _fpWeaponGroup.position.set(fpOx, fpOy, fpOz);
        _fpWeaponGroup.rotation.set(fpRx, fpRy, fpRz);

        _fpWeaponGroup.traverse(function (c) {
          if (c.isMesh && c.material) {
            c.material = c.material.clone();
            c.material.depthTest = false;
            c.material.depthWrite = false;
            c.renderOrder = 999;
          }
        });
        _heroPreviewCamera.add(_fpWeaponGroup);
      }

      // Hide body parts in FP (can't see yourself)
      if (_bodyPartGroup) _bodyPartGroup.visible = false;
      if (_heroPreviewPlayer && _heroPreviewPlayer._meshGroup) {
        _heroPreviewPlayer._meshGroup.visible = false;
      }
    } else {
      if (btn) btn.textContent = 'FP View';
      // Remove FP weapon
      if (_fpWeaponGroup && _heroPreviewCamera) {
        _heroPreviewCamera.remove(_fpWeaponGroup);
        _fpWeaponGroup.traverse(function (c) {
          if (c.geometry) c.geometry.dispose();
          if (c.material) c.material.dispose();
        });
        _fpWeaponGroup = null;
      }

      // Re-enable orbit and restore view mode
      if (_heroOrbitCtrl) _heroOrbitCtrl.enable();
      setViewMode(_viewMode); // Restore correct visibility + interaction state
    }
  }

  function updateFPCameraRotation() {
    _heroPreviewCamera.rotation.set(0, 0, 0);
    _heroPreviewCamera.rotateY(_fpViewYaw);
    _heroPreviewCamera.rotateX(_fpViewPitch);
  }

  // FP mouse look (only when FP view is active)
  (function () {
    var _fpDragging = false;
    var _fpLastMouse = { x: 0, y: 0 };

    document.addEventListener('mousedown', function (e) {
      if (!_fpViewActive) return;
      var canvas = document.getElementById('heroPreviewCanvas');
      if (!canvas || e.target !== canvas) return;
      _fpDragging = true;
      _fpLastMouse = { x: e.clientX, y: e.clientY };
    });
    document.addEventListener('mouseup', function () { _fpDragging = false; });
    document.addEventListener('mousemove', function (e) {
      if (!_fpViewActive || !_fpDragging) return;
      var dx = e.clientX - _fpLastMouse.x;
      var dy = e.clientY - _fpLastMouse.y;
      _fpViewYaw -= dx * 0.005;
      _fpViewPitch = Math.max(-1.4, Math.min(1.4, _fpViewPitch - dy * 0.005));
      _fpLastMouse = { x: e.clientX, y: e.clientY };
      updateFPCameraRotation();
    });
  })();

  // --- Sync form fields from current segment data ---

  function syncFormFromSegments() {
    var container = document.getElementById('heHitboxList');
    if (!container) return;
    var entries = container.querySelectorAll('.wmb-part');

    for (var i = 0; i < _hitboxSegments.length; i++) {
      if (!entries[i]) continue;
      var seg = _hitboxSegments[i];

      var inputs = entries[i].querySelectorAll('input[data-key]');
      for (var j = 0; j < inputs.length; j++) {
        var key = inputs[j].getAttribute('data-key');
        if (key && seg[key] != null) {
          inputs[j].value = String(seg[key]);
        }
      }

      var shapeSelect = entries[i].querySelector('select[data-key="shape"]');
      if (shapeSelect) shapeSelect.value = seg.shape || 'box';
    }
  }

  // --- Preview resize ---

  window._resizeHeroEditorPreview = function () {
    if (!_heroPreviewRenderer || !_heroPreviewCamera) return;
    var container = document.getElementById('heroPreviewContainer');
    if (!container) return;
    var w, h;
    if (container.classList.contains('viewport-mode')) {
      w = container.clientWidth;
      h = container.clientHeight;
    } else {
      w = 280;
      h = 260;
    }
    if (w <= 0 || h <= 0) return;
    var canvas = document.getElementById('heroPreviewCanvas');
    if (canvas) {
      canvas.width = w;
      canvas.height = h;
    }
    _heroPreviewRenderer.setSize(w, h);
    _heroPreviewCamera.aspect = w / h;
    _heroPreviewCamera.updateProjectionMatrix();
  };

  window._resizeWmbPreview = function () {
    if (!_wmbRenderer || !_wmbCamera) return;
    var container = document.getElementById('wmbPreviewContainer');
    if (!container) return;
    var w, h;
    if (container.classList.contains('viewport-mode')) {
      w = container.clientWidth;
      h = container.clientHeight;
    } else {
      w = 280;
      h = 200;
    }
    if (w <= 0 || h <= 0) return;
    var canvas = document.getElementById('wmbPreviewCanvas');
    if (canvas) {
      canvas.width = w;
      canvas.height = h;
    }
    _wmbRenderer.setSize(w, h);
    _wmbCamera.aspect = w / h;
    _wmbCamera.updateProjectionMatrix();
  };

  // --- Hero config form read/write ---

  function getHeroConfigFromForm() {
    var colorHex = document.getElementById('heColor').value || '#66ffcc';
    var tracerHex = document.getElementById('heTracerColor').value || '#66ffcc';
    var chColorHex = document.getElementById('heCrosshairColor').value || '#00ffaa';

    var scopeType = document.getElementById('heScopeType').value;
    var scopeConfig = null;
    if (scopeType !== 'none') {
      scopeConfig = {
        type: scopeType,
        zoomFOV: parseFloat(document.getElementById('heScopeFOV').value) || 35,
        overlay: null,
        spreadMultiplier: parseFloat(document.getElementById('heScopeSpreadMult').value) || 0.15
      };
    }

    // Read FP offset/rotation if fields exist
    var fpOffset = null;
    var fpRotation = null;
    var fpOxEl = document.getElementById('heFPOffsetX');
    if (fpOxEl) {
      fpOffset = {
        x: parseFloat(fpOxEl.value) || 0.28,
        y: parseFloat((document.getElementById('heFPOffsetY') || {}).value) || -0.22,
        z: parseFloat((document.getElementById('heFPOffsetZ') || {}).value) || -0.45
      };
      fpRotation = {
        x: parseFloat((document.getElementById('heFPRotX') || {}).value) || 0.05,
        y: parseFloat((document.getElementById('heFPRotY') || {}).value) || -0.15,
        z: parseFloat((document.getElementById('heFPRotZ') || {}).value) || 0
      };
    }

    var weaponConfig = {
      cooldownMs: parseInt(document.getElementById('heCooldownMs').value) || 166,
      magSize: (function() { var v = parseInt(document.getElementById('heMagSize').value); return isNaN(v) ? 6 : v; })(),
      reloadTimeSec: parseFloat(document.getElementById('heReloadTime').value) || 2.5,
      damage: parseInt(document.getElementById('heDamage').value) || 20,
      spreadRad: parseFloat(document.getElementById('heSpreadRad').value) || 0,
      sprintSpreadRad: parseFloat(document.getElementById('heSprintSpreadRad').value) || 0.012,
      maxRange: parseInt(document.getElementById('heMaxRange').value) || 200,
      projectileSpeed: parseFloat(document.getElementById('heProjectileSpeed').value) || 0,
      projectileGravity: parseFloat(document.getElementById('heProjectileGravity').value) || 0,
      splashRadius: 0,
      meleeDamage: parseInt(document.getElementById('heMeleeDamage').value) || 30,
      meleeRange: parseFloat(document.getElementById('heMeleeRange').value) || 2.5,
      meleeCooldownMs: parseInt(document.getElementById('heMeleeCooldownMs').value) || 600,
      meleeSwingMs: parseInt(document.getElementById('heMeleeSwingMs').value) || 350,
      meleeUseHitMultiplier: document.getElementById('heMeleeUseHitMult').checked,
      scope: scopeConfig,
      modelType: document.getElementById('heModelType').value || 'rifle',
      tracerColor: parseInt(tracerHex.replace('#', ''), 16),
      crosshair: {
        style: document.getElementById('heCrosshairStyle').value || 'cross',
        baseSpreadPx: _stashedCrosshair.baseSpreadPx,
        sprintSpreadPx: _stashedCrosshair.sprintSpreadPx,
        color: chColorHex
      },
      abilities: []
    };

    if (fpOffset) weaponConfig.fpOffset = fpOffset;
    if (fpRotation) weaponConfig.fpRotation = fpRotation;

    // Use stashed weapon modifiers directly (edited via hub cards)
    var weaponModifiers = _stashedWeaponModifiers.map(function(m) {
      var out = { id: m.id };
      if (m.params && Object.keys(m.params).length > 0) out.params = m.params;
      return out;
    });

    var config = {
      id: document.getElementById('heId').value || 'custom_hero',
      name: document.getElementById('heName').value || 'Custom Hero',
      description: document.getElementById('heDesc').value || '',
      color: parseInt(colorHex.replace('#', ''), 16),

      _usesBaseline: true,
      maxHealth: parseInt(document.getElementById('heMaxHealth').value) || 100,
      walkSpeed: parseFloat(document.getElementById('heWalkSpeed').value) || 0,
      sprintSpeed: parseFloat(document.getElementById('heSprintSpeed').value) || 0,
      jumpVelocity: parseFloat(document.getElementById('heJumpVelocity').value) || 0,
      sprintStamina: parseFloat(document.getElementById('heSprintStamina').value) || 0,
      staminaDrain: parseFloat(document.getElementById('heStaminaDrain').value) || 0,
      staminaRegen: parseFloat(document.getElementById('heStaminaRegen').value) || 0,
      staminaRegenDelay: parseFloat(document.getElementById('heStaminaRegenDelay').value) || 0,

      hitbox: _hitboxSegments.map(function (seg) {
        var shape = seg.shape || 'box';
        var out = {
          name: seg.name,
          shape: shape,
          offsetX: seg.offsetX || 0,
          offsetY: seg.offsetY,
          offsetZ: seg.offsetZ || 0,
          damageMultiplier: seg.damageMultiplier
        };
        if (seg.isHead) out.isHead = true;
        if (shape === 'sphere') {
          out.radius = seg.radius || 0.25;
        } else if (shape === 'cylinder' || shape === 'capsule') {
          out.radius = seg.radius || 0.3;
          out.height = seg.height || 0.5;
        } else {
          out.width = seg.width;
          out.height = seg.height;
          out.depth = seg.depth;
        }
        return out;
      }),

      modelType: 'standard',
      weapon: weaponConfig,
      weaponModifiers: weaponModifiers,
      passives: _stashedPassives,
      abilities: _stashedAbilities
    };

    // Include mana config if present
    if (_stashedMana) {
      config.mana = {
        maxMana: _stashedMana.maxMana,
        regenRate: _stashedMana.regenRate,
        regenDelay: _stashedMana.regenDelay
      };
    }

    // Include body parts if any
    if (_bodyParts.length > 0) {
      config.bodyParts = _bodyParts.map(function (p) {
        var out = {
          name: p.name || 'part',
          shape: p.shape || 'box',
          offsetX: p.offsetX || 0,
          offsetY: p.offsetY || 0,
          offsetZ: p.offsetZ || 0,
          rotationX: p.rotationX || 0,
          rotationY: p.rotationY || 0,
          rotationZ: p.rotationZ || 0
        };
        if (p.color) out.color = p.color;
        if (p.linkedTo) out.linkedTo = p.linkedTo;
        var shape = p.shape || 'box';
        if (shape === 'sphere') out.radius = p.radius || 0.25;
        else if (shape === 'cylinder' || shape === 'capsule') { out.radius = p.radius || 0.3; out.height = p.height || 0.5; }
        else { out.width = p.width || 0.5; out.height = p.height || 0.5; out.depth = p.depth || 0.5; }
        return out;
      });
    }

    // Include camera offset if customized (non-zero)
    if (_cameraOffset.x !== 0 || _cameraOffset.y !== 0 || _cameraOffset.z !== 0) {
      config.cameraOffset = {
        x: _cameraOffset.x,
        y: _cameraOffset.y,
        z: _cameraOffset.z
      };
    }

    return config;
  }

  function setFormFromHeroConfig(hero) {
    if (!hero) return;

    _originalHeroId = hero.id || null;
    document.getElementById('heId').value = hero.id || '';
    document.getElementById('heName').value = hero.name || '';
    document.getElementById('heDesc').value = hero.description || '';
    document.getElementById('heColor').value = '#' + (hero.color || 0x66ffcc).toString(16).padStart(6, '0');

    document.getElementById('heMaxHealth').value = hero.maxHealth || 100;
    document.getElementById('heWalkSpeed').value = hero.walkSpeed != null ? hero.walkSpeed : 0;
    document.getElementById('heSprintSpeed').value = hero.sprintSpeed != null ? hero.sprintSpeed : 0;
    document.getElementById('heJumpVelocity').value = hero.jumpVelocity != null ? hero.jumpVelocity : 0;
    document.getElementById('heSprintStamina').value = hero.sprintStamina || 0;
    document.getElementById('heStaminaDrain').value = hero.staminaDrain || 0;
    document.getElementById('heStaminaRegen').value = hero.staminaRegen || 0;
    document.getElementById('heStaminaRegenDelay').value = hero.staminaRegenDelay || 0;

    // Load hitbox segments
    if (Array.isArray(hero.hitbox) && hero.hitbox.length > 0) {
      _hitboxSegments = hero.hitbox.map(function (seg) {
        var shape = seg.shape || 'box';
        var out = {
          name: seg.name || 'segment',
          shape: shape,
          offsetX: seg.offsetX || 0,
          offsetY: seg.offsetY || 1.0,
          offsetZ: seg.offsetZ || 0,
          damageMultiplier: seg.damageMultiplier || 1.0
        };
        if (seg.isHead) out.isHead = true;
        if (shape === 'sphere') {
          out.radius = seg.radius || 0.25;
        } else if (shape === 'cylinder' || shape === 'capsule') {
          out.radius = seg.radius || 0.3;
          out.height = seg.height || 0.5;
        } else {
          out.width = seg.width || 0.5;
          out.height = seg.height || 0.5;
          out.depth = seg.depth || 0.5;
        }
        return out;
      });
    } else {
      _hitboxSegments = [
        { name: "head",  isHead: true, shape: "box", width: 0.5, height: 0.5, depth: 0.5, offsetX: 0, offsetY: 2.95, offsetZ: 0, damageMultiplier: 2.0 },
        { name: "torso", shape: "box", width: 0.6, height: 0.9, depth: 0.5, offsetX: 0, offsetY: 2.05, offsetZ: 0, damageMultiplier: 1.0 },
        { name: "legs",  shape: "box", width: 0.5, height: 1.1, depth: 0.5, offsetX: 0, offsetY: 0.55, offsetZ: 0, damageMultiplier: 0.75 }
      ];
    }
    _selectedHitboxIndex = -1;
    if (_hitboxInteractionCtrl) _hitboxInteractionCtrl.clearHandles();
    renderHitboxSegmentList();

    // Load body parts
    if (Array.isArray(hero.bodyParts) && hero.bodyParts.length > 0) {
      _bodyParts = hero.bodyParts.map(function (p) {
        return {
          name: p.name || 'part',
          shape: p.shape || 'box',
          width: p.width || 0.5,
          height: p.height || 0.5,
          depth: p.depth || 0.5,
          radius: p.radius || 0.25,
          offsetX: p.offsetX || 0,
          offsetY: p.offsetY || 0,
          offsetZ: p.offsetZ || 0,
          rotationX: p.rotationX || 0,
          rotationY: p.rotationY || 0,
          rotationZ: p.rotationZ || 0,
          color: p.color || null,
          linkedTo: p.linkedTo || null
        };
      });
    } else {
      _bodyParts = [];
    }
    autoLinkByName();
    _selectedBodyPartIndex = -1;
    if (_bodyInteractionCtrl) _bodyInteractionCtrl.clearHandles();

    // Load camera offset
    if (hero.cameraOffset) {
      _cameraOffset = {
        x: hero.cameraOffset.x || 0,
        y: hero.cameraOffset.y || 0,
        z: hero.cameraOffset.z || 0
      };
    } else {
      _cameraOffset = { x: 0, y: 0, z: 0 };
    }

    renderBodyPartList();

    var w = hero.weapon || {};
    document.getElementById('heCooldownMs').value = w.cooldownMs || 166;
    document.getElementById('heMagSize').value = (typeof w.magSize === 'number') ? w.magSize : 6;
    document.getElementById('heReloadTime').value = w.reloadTimeSec || 2.5;
    document.getElementById('heDamage').value = w.damage || 20;
    document.getElementById('heSpreadRad').value = (typeof w.spreadRad === 'number') ? w.spreadRad : 0;
    document.getElementById('heSprintSpreadRad').value = (typeof w.sprintSpreadRad === 'number') ? w.sprintSpreadRad : 0.012;
    document.getElementById('heMaxRange').value = w.maxRange || 200;
    document.getElementById('heProjectileSpeed').value = (typeof w.projectileSpeed === 'number') ? w.projectileSpeed : 120;
    document.getElementById('heProjectileGravity').value = (typeof w.projectileGravity === 'number') ? w.projectileGravity : 0;

    // Stash weapon modifiers (with backward compat migration from weapon-level properties)
    if (hero.weaponModifiers && hero.weaponModifiers.length > 0) {
      _stashedWeaponModifiers = hero.weaponModifiers.map(function(m) {
        return { id: m.id, params: m.params ? JSON.parse(JSON.stringify(m.params)) : {} };
      });
    } else {
      // Backward compat: migrate old weapon-level properties
      _stashedWeaponModifiers = [];
      if (w.meleeOnly) _stashedWeaponModifiers.push({ id: 'meleeOnly', params: {} });
      if (w.lockOn) _stashedWeaponModifiers.push({ id: 'lockOnTracking', params: JSON.parse(JSON.stringify(w.lockOn)) });
      if (typeof w.manaCostPerShot === 'number' && w.manaCostPerShot > 0) _stashedWeaponModifiers.push({ id: 'manaCostPerShot', params: { cost: w.manaCostPerShot } });
      if (w.pellets && w.pellets > 1) _stashedWeaponModifiers.push({ id: 'multiPellet', params: { count: w.pellets } });
    }
    toggleMeleeOnlyFields();
    document.getElementById('heMeleeDamage').value = (typeof w.meleeDamage === 'number') ? w.meleeDamage : 30;
    document.getElementById('heMeleeRange').value = (typeof w.meleeRange === 'number') ? w.meleeRange : 2.5;
    document.getElementById('heMeleeCooldownMs').value = (typeof w.meleeCooldownMs === 'number') ? w.meleeCooldownMs : 600;
    document.getElementById('heMeleeSwingMs').value = (typeof w.meleeSwingMs === 'number') ? w.meleeSwingMs : 350;
    document.getElementById('heMeleeUseHitMult').checked = (w.meleeUseHitMultiplier !== undefined) ? !!w.meleeUseHitMultiplier : true;

    var scope = w.scope || {};
    document.getElementById('heScopeType').value = scope.type || 'none';
    document.getElementById('heScopeFOV').value = scope.zoomFOV || 35;
    document.getElementById('heScopeSpreadMult').value = scope.spreadMultiplier || 0.15;

    var ch = w.crosshair || {};
    document.getElementById('heCrosshairStyle').value = ch.style || 'cross';
    document.getElementById('heCrosshairColor').value = ch.color || '#00ffaa';
    _stashedCrosshair.baseSpreadPx = (typeof ch.baseSpreadPx === 'number') ? ch.baseSpreadPx : 8;
    _stashedCrosshair.sprintSpreadPx = (typeof ch.sprintSpreadPx === 'number') ? ch.sprintSpreadPx : 20;

    document.getElementById('heModelType').value = w.modelType || 'rifle';
    document.getElementById('heTracerColor').value = '#' + (w.tracerColor || 0x66ffcc).toString(16).padStart(6, '0');

    // FP offset/rotation fields
    var fpO = w.fpOffset || {};
    var fpR = w.fpRotation || {};
    var fpFields = {
      'heFPOffsetX': fpO.x, 'heFPOffsetY': fpO.y, 'heFPOffsetZ': fpO.z,
      'heFPRotX': fpR.x, 'heFPRotY': fpR.y, 'heFPRotZ': fpR.z
    };
    for (var fk in fpFields) {
      var el = document.getElementById(fk);
      if (el && typeof fpFields[fk] === 'number') el.value = fpFields[fk];
    }

    // Stash mana config
    _stashedMana = hero.mana ? {
      maxMana: hero.mana.maxMana || 100,
      regenRate: hero.mana.regenRate || 10,
      regenDelay: hero.mana.regenDelay || 2000
    } : null;

    // Populate abilities display
    populateAbilitiesDisplay(hero.passives, hero.abilities);
  }

  // --- Abilities display (read-only) ---

  var _abilityKeyLabels = { ability1: 'Q', ability2: 'E', ability3: 'F', ability4: 'C', secondaryDown: 'RMB' };

  function populateAbilitiesDisplay(passives, abilities) {
    _stashedPassives = passives || [];
    _stashedAbilities = abilities || [];
    var container = document.getElementById('heroAbilitiesDisplay');
    if (!container) return;

    var html = '<div style="color:#666;font-size:10px;margin-bottom:8px;font-style:italic;">(Editing coming soon)</div>';

    // Passives
    html += '<div style="margin-bottom:8px;"><strong style="color:#aaa;">Passives</strong>';
    if (Array.isArray(passives) && passives.length > 0) {
      for (var i = 0; i < passives.length; i++) {
        var pid = passives[i].id || 'unknown';
        var displayName = pid.replace(/([A-Z])/g, ' $1').replace(/^./, function (c) { return c.toUpperCase(); });
        html += '<div style="margin:4px 0 0 8px;color:#ddd;">' + displayName + '</div>';
      }
    } else {
      html += '<div style="margin:4px 0 0 8px;color:#666;">None</div>';
    }
    html += '</div>';

    // Active Abilities
    html += '<div><strong style="color:#aaa;">Active Abilities</strong>';
    if (Array.isArray(abilities) && abilities.length > 0) {
      for (var j = 0; j < abilities.length; j++) {
        var ab = abilities[j];
        var keyLabel = _abilityKeyLabels[ab.key] || ab.key || '?';
        html += '<div style="margin:6px 0 0 8px;padding:6px 8px;background:#1a1a2e;border:1px solid #333;border-radius:4px;">';
        html += '<div style="color:#00ff88;font-weight:bold;">' + (ab.name || ab.id || 'Unnamed') + ' <span style="color:#888;font-weight:normal;font-size:11px;">[' + keyLabel + ']</span></div>';
        html += '<div style="color:#aaa;font-size:11px;margin-top:2px;">Cooldown: ' + ((ab.cooldownMs || 0) / 1000) + 's';
        if (ab.duration) html += ' &middot; Duration: ' + ab.duration + 'ms';
        html += '</div>';
        if (ab.params && Object.keys(ab.params).length > 0) {
          html += '<div style="color:#777;font-size:10px;margin-top:2px;font-family:monospace;">' + JSON.stringify(ab.params) + '</div>';
        }
        // Icon selector
        var iconKeys = window.ABILITY_ICONS ? Object.keys(window.ABILITY_ICONS) : [];
        var currentIcon = ab.icon || '';
        html += '<div style="margin-top:4px;display:flex;align-items:center;gap:6px;">';
        html += '<span style="color:#888;font-size:10px;">Icon:</span>';
        html += '<select data-ability-index="' + j + '" class="ability-icon-select" style="padding:2px 4px;background:#1a1a1a;color:#ccc;border:1px solid #444;border-radius:4px;font-size:10px;">';
        html += '<option value=""' + (currentIcon === '' ? ' selected' : '') + '>(auto)</option>';
        for (var k = 0; k < iconKeys.length; k++) {
          html += '<option value="' + iconKeys[k] + '"' + (currentIcon === iconKeys[k] ? ' selected' : '') + '>' + iconKeys[k] + '</option>';
        }
        html += '</select>';
        if (currentIcon && window.ABILITY_ICONS && window.ABILITY_ICONS[currentIcon]) {
          html += '<img src="data:image/svg+xml,' + encodeURIComponent(window.ABILITY_ICONS[currentIcon]) + '" style="width:20px;height:20px;" alt="">';
        } else if (!currentIcon && window.ABILITY_ICONS && window.ABILITY_ICONS[ab.id]) {
          html += '<img src="data:image/svg+xml,' + encodeURIComponent(window.ABILITY_ICONS[ab.id]) + '" style="width:20px;height:20px;opacity:0.5;" alt="">';
        }
        html += '</div>';
        html += '</div>';
      }
    } else {
      html += '<div style="margin:4px 0 0 8px;color:#666;">None</div>';
    }
    html += '</div>';

    container.innerHTML = html;

    // Wire up icon selector dropdowns
    var selects = container.querySelectorAll('.ability-icon-select');
    for (var s = 0; s < selects.length; s++) {
      selects[s].addEventListener('change', function () {
        var idx = parseInt(this.getAttribute('data-ability-index'));
        if (_stashedAbilities[idx]) {
          if (this.value) {
            _stashedAbilities[idx].icon = this.value;
          } else {
            delete _stashedAbilities[idx].icon;
          }
          // Re-render to update preview
          populateAbilitiesDisplay(_stashedPassives, _stashedAbilities);
        }
      });
    }
  }

  // --- Hero preview update ---

  function updateHeroPreview() {
    if (!_heroPreviewScene) return;

    // Remove old preview player
    if (_heroPreviewPlayer) {
      if (_heroPreviewPlayer._meshGroup && _heroPreviewPlayer._meshGroup.parent) {
        _heroPreviewPlayer._meshGroup.parent.remove(_heroPreviewPlayer._meshGroup);
      }
      if (_heroPreviewPlayer._meshGroup) {
        _heroPreviewPlayer._meshGroup.traverse(function (c) {
          if (c.geometry) c.geometry.dispose();
          if (c.material) c.material.dispose();
        });
      }
    }

    var config = getHeroConfigFromForm();

    // Temporarily override global scene for Player constructor
    var origScene = window.scene;
    window.scene = _heroPreviewScene;

    _heroPreviewPlayer = new Player({
      position: new THREE.Vector3(0, GROUND_Y + EYE_HEIGHT, 0),
      color: config.color,
      weapon: config.weapon,
      bodyParts: config.bodyParts || null
    });
    _heroPreviewPlayer.setVisible(true);

    window.scene = origScene;

    // Apply color to body parts
    if (_heroPreviewPlayer._meshGroup) {
      _heroPreviewPlayer._meshGroup.traverse(function (child) {
        if (child.isMesh && child.material && child.userData && child.userData.isBodyPart) {
          if (child.material.color) {
            child.material.color.setHex(config.color);
          }
        }
      });
    }

    // Apply visibility based on current view mode
    // Player mesh is no longer used as reference — body part group is used instead
    if (_viewMode === 'hitbox') {
      applyPlayerMeshVisibility(false);
    } else {
      // In visual and combined modes, player mesh is hidden (body part group is shown instead)
      applyPlayerMeshVisibility(false);
    }

    // Remove old hitbox preview wireframes from scene-level hitbox group
    if (_hitboxInteractionCtrl) _hitboxInteractionCtrl.clearHandles();
    if (_hitboxGroup) {
      while (_hitboxGroup.children.length > 0) {
        var old = _hitboxGroup.children[0];
        _hitboxGroup.remove(old);
        if (old.geometry) old.geometry.dispose();
        if (old.material) old.material.dispose();
      }
    }
    _hitboxPreviewMeshes = [];

    // Add wireframe shapes at scene level (world coordinates)
    var segColors = { head: 0xff4444, torso: 0x44ff44, legs: 0x4488ff };
    var defaultColor = 0xffff44;
    var feetY = getPreviewFeetY();

    for (var si = 0; si < _hitboxSegments.length; si++) {
      var seg = _hitboxSegments[si];
      var segColor = seg.isHead ? 0xff4444 : (segColors[seg.name] || defaultColor);
      var geom = buildHitboxGeometry(seg);
      var mat = new THREE.MeshBasicMaterial({ color: segColor, wireframe: true, transparent: true, opacity: 0.3 });
      var mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(seg.offsetX || 0, feetY + seg.offsetY, seg.offsetZ || 0);
      _hitboxGroup.add(mesh);
      _hitboxPreviewMeshes.push(mesh);
    }

    // Restore selection visual and resize handles
    updateHitboxVisuals();
    if (_selectedHitboxIndex >= 0 && _selectedHitboxIndex < _hitboxSegments.length) {
      if (_hitboxInteractionCtrl) _hitboxInteractionCtrl.rebuildHandles();
    }

    // Update body part preview
    updateBodyPartPreview();

    // Update weapon preview
    updateWeaponPreview();

    // Re-apply visibility for current view mode (rebuild may have reset it)
    if (_viewMode === 'hitbox') {
      if (_bodyPartGroup) _bodyPartGroup.visible = _modelVisible;
      if (_hitboxGroup) _hitboxGroup.visible = true;
      if (_weaponPreviewGroup) _weaponPreviewGroup.visible = false;
    } else if (_viewMode === 'visual') {
      if (_bodyPartGroup) _bodyPartGroup.visible = true;
      if (_hitboxGroup) _hitboxGroup.visible = false;
      if (_weaponPreviewGroup) _weaponPreviewGroup.visible = !_hideWeapon;
    } else if (_viewMode === 'combined') {
      if (_bodyPartGroup) _bodyPartGroup.visible = true;
      if (_hitboxGroup) _hitboxGroup.visible = true;
      if (_weaponPreviewGroup) _weaponPreviewGroup.visible = true;
    }
  }

  function updateWeaponPreview() {
    if (!_weaponPreviewGroup) return;
    // Clear old
    while (_weaponPreviewGroup.children.length > 0) {
      var old = _weaponPreviewGroup.children[0];
      _weaponPreviewGroup.remove(old);
      if (old.traverse) old.traverse(function (c) { if (c.geometry) c.geometry.dispose(); if (c.material) c.material.dispose(); });
    }

    var modelType = document.getElementById('heModelType');
    var mt = modelType ? modelType.value : 'default';
    if (typeof buildWeaponModel === 'function') {
      var model = buildWeaponModel(mt);
      // Position weapon to match where the player mesh places it:
      // Player mesh has weapon attach at local (0.35, 1.4, -0.1), mesh scaled 2x,
      // mesh group positioned at (0, feetY + meshFeetOffset, 0).
      // Read the actual world position from the player if available.
      var wpX = 0.7, wpY = 0, wpZ = -0.2;
      if (_heroPreviewPlayer && _heroPreviewPlayer._weaponAttachPoint) {
        var wp = new THREE.Vector3();
        _heroPreviewPlayer._weaponAttachPoint.getWorldPosition(wp);
        wpX = wp.x;
        wpY = wp.y;
        wpZ = wp.z;
      } else {
        var feetY = getPreviewFeetY();
        var mfo = (_heroPreviewPlayer && _heroPreviewPlayer._meshFeetOffset) || 0;
        wpY = feetY + mfo + 1.4 * 2;
      }
      model.position.set(wpX, wpY, wpZ);
      model.scale.set(2, 2, 2);
      _weaponPreviewGroup.add(model);
    }
  }

  // --- Hitbox Segment List ---

  function addHitboxSegment() {
    pushUndo();
    _hitboxSegments.push({
      name: 'segment',
      shape: 'box',
      width: 0.5,
      height: 0.5,
      depth: 0.5,
      offsetX: 0,
      offsetY: 1.0,
      offsetZ: 0,
      damageMultiplier: 1.0
    });
    renderHitboxSegmentList();
    updateHeroPreview();
  }

  function removeHitboxSegment(index) {
    pushUndo();
    var seg = _hitboxSegments[index];
    if (seg) {
      for (var i = 0; i < _bodyParts.length; i++) {
        if (_bodyParts[i].linkedTo === seg.name) _bodyParts[i].linkedTo = null;
      }
    }
    if (index === _selectedHitboxIndex) {
      _selectedHitboxIndex = -1;
      if (_hitboxInteractionCtrl) _hitboxInteractionCtrl.clearHandles();
    } else if (index < _selectedHitboxIndex) {
      _selectedHitboxIndex--;
    }
    _hitboxSegments.splice(index, 1);
    renderHitboxSegmentList();
    updateHeroPreview();
  }

  function getFieldsForShape(shape) {
    var common = [
      { label: 'Name', key: 'name', type: 'text' },
    ];
    var dimensionFields;
    if (shape === 'sphere') {
      dimensionFields = [
        { label: 'Radius', key: 'radius', step: 0.05, type: 'number' }
      ];
    } else if (shape === 'cylinder' || shape === 'capsule') {
      dimensionFields = [
        { label: 'Radius', key: 'radius', step: 0.05, type: 'number' },
        { label: 'Height', key: 'height', step: 0.1, type: 'number' }
      ];
    } else {
      dimensionFields = [
        { label: 'Width', key: 'width', step: 0.1, type: 'number' },
        { label: 'Height', key: 'height', step: 0.1, type: 'number' },
        { label: 'Depth', key: 'depth', step: 0.1, type: 'number' }
      ];
    }
    var offsetFields = [
      { label: 'Offset X', key: 'offsetX', step: 0.1, type: 'number' },
      { label: 'Offset Y', key: 'offsetY', step: 0.1, type: 'number' },
      { label: 'Offset Z', key: 'offsetZ', step: 0.1, type: 'number' },
      { label: 'Dmg Mult', key: 'damageMultiplier', step: 0.25, type: 'number' }
    ];
    return common.concat(dimensionFields, offsetFields);
  }

  function renderHitboxSegmentList() {
    var container = document.getElementById('heHitboxList');
    if (!container) return;
    container.innerHTML = '';

    _hitboxSegments.forEach(function (seg, i) {
      var div = document.createElement('div');
      div.className = 'wmb-part';

      var header = document.createElement('div');
      header.className = 'wmb-part-header';
      var linkedParts = findLinkedBodyPartIndices(seg);
      var linkLabel = linkedParts.length > 0
        ? ' <span style="color:#44ddff;font-size:11px;font-weight:normal">[linked]</span>'
        : '';
      var headLabel = seg.isHead
        ? ' <span style="color:#ff4444;font-size:11px;font-weight:bold">[HEAD]</span>'
        : '';
      header.innerHTML = '<span>' + (seg.name || 'segment').toUpperCase() + ' #' + (i + 1) + headLabel + linkLabel + '</span>';
      var removeBtn = document.createElement('button');
      removeBtn.className = 'wmb-part-remove';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', function () { removeHitboxSegment(i); });
      header.appendChild(removeBtn);
      div.appendChild(header);

      // Shape dropdown
      var shapeRow = document.createElement('div');
      shapeRow.className = 'dev-field';
      var shapeLbl = document.createElement('label');
      shapeLbl.textContent = 'Shape';
      var shapeSelect = document.createElement('select');
      shapeSelect.setAttribute('data-key', 'shape');
      ['box', 'sphere', 'cylinder', 'capsule'].forEach(function (s) {
        var opt = document.createElement('option');
        opt.value = s;
        opt.textContent = s.charAt(0).toUpperCase() + s.slice(1);
        if ((seg.shape || 'box') === s) opt.selected = true;
        shapeSelect.appendChild(opt);
      });
      shapeSelect.addEventListener('change', function () {
        pushUndo();
        var newShape = shapeSelect.value;
        var oldShape = seg.shape || 'box';

        seg.shape = newShape;

        if (newShape === 'sphere') {
          if (!seg.radius) {
            seg.radius = (oldShape === 'box') ? Math.max(seg.width, seg.height, seg.depth) / 2 : 0.25;
          }
        } else if (newShape === 'cylinder' || newShape === 'capsule') {
          if (!seg.radius) {
            seg.radius = (oldShape === 'box') ? Math.max(seg.width, seg.depth) / 2 : 0.3;
          }
          if (!seg.height) {
            seg.height = (oldShape === 'box') ? seg.height : (seg.radius ? seg.radius * 2 : 0.5);
          }
          if (newShape === 'capsule' && seg.height < 2 * seg.radius) {
            seg.height = 2 * seg.radius;
          }
        } else {
          if (!seg.width) seg.width = (oldShape !== 'box' && seg.radius) ? seg.radius * 2 : 0.5;
          if (!seg.height) seg.height = (oldShape !== 'box' && seg.radius) ? seg.radius * 2 : 0.5;
          if (!seg.depth) seg.depth = (oldShape !== 'box' && seg.radius) ? seg.radius * 2 : 0.5;
        }

        renderHitboxSegmentList();
        updateHeroPreview();
      });
      shapeRow.appendChild(shapeLbl);
      shapeRow.appendChild(shapeSelect);
      div.appendChild(shapeRow);

      // isHead checkbox — only one segment can be head at a time
      var headRow = document.createElement('div');
      headRow.className = 'dev-field';
      var headLbl = document.createElement('label');
      headLbl.textContent = 'Is Head';
      var headChk = document.createElement('input');
      headChk.type = 'checkbox';
      headChk.checked = !!seg.isHead;
      headChk.addEventListener('change', (function (segRef, idx) {
        return function () {
          pushUndo();
          if (headChk.checked) {
            // Uncheck all other segments
            for (var hi = 0; hi < _hitboxSegments.length; hi++) {
              _hitboxSegments[hi].isHead = false;
            }
            segRef.isHead = true;
          } else {
            segRef.isHead = false;
          }
          renderHitboxSegmentList();
          updateHeroPreview();
        };
      })(seg, i));
      headRow.appendChild(headLbl);
      headRow.appendChild(headChk);
      div.appendChild(headRow);

      var fields = getFieldsForShape(seg.shape || 'box');

      fields.forEach(function (f) {
        var row = document.createElement('div');
        row.className = 'dev-field';
        var lbl = document.createElement('label');
        lbl.textContent = f.label;
        var inp = document.createElement('input');
        inp.type = f.type || 'number';
        inp.setAttribute('data-key', f.key);
        if (f.step) inp.step = String(f.step);
        inp.value = String(seg[f.key] != null ? seg[f.key] : 0);
        inp.addEventListener('input', function () {
          pushUndoForFormInput();
          if (f.type === 'text') {
            if (f.key === 'name') {
              var oldName = seg.name;
              seg[f.key] = inp.value;
              if (oldName !== inp.value) {
                for (var li = 0; li < _bodyParts.length; li++) {
                  if (_bodyParts[li].linkedTo === oldName) {
                    _bodyParts[li].linkedTo = inp.value;
                  }
                }
              }
            } else {
              seg[f.key] = inp.value;
            }
          } else {
            seg[f.key] = parseFloat(inp.value) || 0;
          }
          if (seg.shape === 'capsule' && (f.key === 'radius' || f.key === 'height')) {
            if (seg.height < 2 * seg.radius) {
              if (f.key === 'radius') seg.height = Math.round(2 * seg.radius * 100) / 100;
              else seg.height = Math.round(2 * seg.radius * 100) / 100;
            }
          }
          updateHeroPreview();
          if (f.key === 'offsetX' || f.key === 'offsetY' || f.key === 'offsetZ') {
            syncBodyPartToHitbox(i);
          }
        });
        row.appendChild(lbl);
        row.appendChild(inp);
        div.appendChild(row);
      });

      container.appendChild(div);
    });
  }

  function wireHeroEditorInputs() {
    // Collapsible sections
    var defaultCollapsed = ['Weapon', 'Scope', 'Crosshair', 'Visual'];
    var sectionHeaders = document.querySelectorAll('#heroEditorForm .dev-section-header');
    sectionHeaders.forEach(function (header) {
      var content = header.nextElementSibling;
      if (!content || !content.classList.contains('dev-section-content')) return;

      var sectionName = header.textContent.trim();
      if (defaultCollapsed.indexOf(sectionName) !== -1) {
        header.classList.add('collapsed');
        content.classList.add('collapsed');
      }

      header.addEventListener('click', function () {
        header.classList.toggle('collapsed');
        content.classList.toggle('collapsed');
      });
    });

    // Live preview on any input change
    var inputIds = ['heColor', 'heModelType', 'heTracerColor'];
    inputIds.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', function () { updateHeroPreview(); });
        el.addEventListener('change', function () { updateHeroPreview(); });
      }
    });

    // Hitbox segment add button
    var hitboxAddBtn = document.getElementById('heHitboxAdd');
    if (hitboxAddBtn) {
      hitboxAddBtn.addEventListener('click', function () { addHitboxSegment(); });
    }

    // Toggle model button
    var toggleModelBtn = document.getElementById('heToggleModel');
    if (toggleModelBtn) {
      toggleModelBtn.addEventListener('click', function () { toggleModelVisibility(); });
    }

    // Hide weapon button
    var hideWeaponBtn = document.getElementById('heHideWeapon');
    if (hideWeaponBtn) {
      hideWeaponBtn.addEventListener('click', function () {
        _hideWeapon = !_hideWeapon;
        hideWeaponBtn.textContent = _hideWeapon ? 'Show Weapon' : 'Hide Weapon';
        if (_weaponPreviewGroup) _weaponPreviewGroup.visible = !_hideWeapon;
      });
    }

    // Snap to center toggle
    var snapCenterBtn = document.getElementById('heSnapCenter');
    if (snapCenterBtn) {
      snapCenterBtn.addEventListener('click', function () {
        _snapCenter = !_snapCenter;
        snapCenterBtn.textContent = _snapCenter ? 'Snap Center: On' : 'Snap Center: Off';
        if (_snapCenter) snapCenterBtn.classList.add('active');
        else snapCenterBtn.classList.remove('active');
      });
    }

    // FP View toggle
    var fpViewBtn = document.getElementById('heFPView');
    if (fpViewBtn) {
      fpViewBtn.addEventListener('click', function () { toggleFPView(); });
    }

    // View mode buttons
    var modeButtons = document.querySelectorAll('.he-mode-btn');
    modeButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var mode = btn.getAttribute('data-mode');
        if (mode) setViewMode(mode);
      });
    });

    // Undo / Redo buttons
    var undoBtn = document.getElementById('heUndo');
    var redoBtn = document.getElementById('heRedo');
    if (undoBtn) undoBtn.addEventListener('click', function () { hitboxUndo(); });
    if (redoBtn) redoBtn.addEventListener('click', function () { hitboxRedo(); });

    // Body part buttons
    var bpAddBtn = document.getElementById('heBodyPartAdd');
    if (bpAddBtn) bpAddBtn.addEventListener('click', function () { addBodyPart(); });
    var bpUndoBtn = document.getElementById('heBPUndo');
    if (bpUndoBtn) bpUndoBtn.addEventListener('click', function () { bodyPartUndo(); });
    var bpRedoBtn = document.getElementById('heBPRedo');
    if (bpRedoBtn) bpRedoBtn.addEventListener('click', function () { bodyPartRedo(); });

    // Ctrl+Z / Ctrl+Shift+Z keyboard shortcuts
    window.addEventListener('keydown', function (e) {
      var panel = document.getElementById('panelHeroEditor');
      if (!panel || !panel.classList.contains('active')) return;

      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        if (_viewMode === 'visual') bodyPartUndo();
        else hitboxUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'z' && e.shiftKey) {
        e.preventDefault();
        if (_viewMode === 'visual') bodyPartRedo();
        else hitboxRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'y') {
        e.preventDefault();
        if (_viewMode === 'visual') bodyPartRedo();
        else hitboxRedo();
      }
    });

    // Render initial lists
    renderHitboxSegmentList();
    renderBodyPartList();

    // Hero select dropdown
    var heroSelect = document.getElementById('heHeroSelect');
    if (heroSelect) {
      heroSelect.addEventListener('change', function () {
        var heroId = heroSelect.value;
        var hero = null;
        if (typeof getHeroById === 'function') {
          hero = getHeroById(heroId);
        }
        if (hero) {
          setFormFromHeroConfig(hero);
          updateHeroPreview();
        }
      });
    }

    // Save button
    var saveBtn = document.getElementById('heSave');
    if (saveBtn) {
      saveBtn.addEventListener('click', function () {
        var config = getHeroConfigFromForm();
        var id = config.id;
        if (!id) { alert('Hero ID is required'); return; }

        var oldId = _originalHeroId;
        var renamed = oldId && oldId !== id;

        fetch('/api/heroes/' + encodeURIComponent(id), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(config)
        }).then(function (r) { return r.json(); }).then(function (data) {
          if (data.ok) {
            // If ID was renamed, delete old hero file from server
            var deleteOld = renamed
              ? fetch('/api/heroes/' + encodeURIComponent(oldId), { method: 'DELETE' })
                  .catch(function () { /* best effort */ })
              : Promise.resolve();

            return deleteOld.then(function () {
              var heroes = window.HEROES || [];
              // Remove old entry if renamed
              if (renamed) {
                heroes = heroes.filter(function (h) { return h.id !== oldId; });
              }
              // Update or add new entry
              var existing = false;
              for (var i = 0; i < heroes.length; i++) {
                if (heroes[i].id === id) {
                  heroes[i] = config;
                  existing = true;
                  break;
                }
              }
              if (!existing) heroes.push(config);
              window.HEROES = heroes;
              _originalHeroId = id;
              window.dispatchEvent(new Event('heroesUpdated'));
              alert('Hero saved: ' + id);
            });
          }
        }).catch(function (err) {
          alert('Failed to save hero: ' + err.message);
        });
      });
    }

    // New button
    var newBtn = document.getElementById('heNew');
    if (newBtn) {
      newBtn.addEventListener('click', function () {
        _originalHeroId = null;
        document.getElementById('heId').value = 'custom_' + Date.now();
        document.getElementById('heName').value = 'New Hero';
        document.getElementById('heDesc').value = '';
        _bodyParts = [];
        renderBodyPartList();
        populateAbilitiesDisplay([], []);
        updateHeroPreview();
      });
    }

    // Delete button
    var deleteBtn = document.getElementById('heDelete');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', function () {
        var heroId = document.getElementById('heHeroSelect').value;
        if (!heroId) return;
        if (!confirm('Delete hero "' + heroId + '"?')) return;

        fetch('/api/heroes/' + encodeURIComponent(heroId), { method: 'DELETE' })
          .then(function (r) { return r.json(); })
          .then(function () {
            window.HEROES = (window.HEROES || []).filter(function (h) { return h.id !== heroId; });
            window.dispatchEvent(new Event('heroesUpdated'));
            alert('Hero deleted');
          })
          .catch(function () { alert('Failed to delete hero'); });
      });
    }

    // Apply to split-screen P1
    var applyBtn = document.getElementById('heApplySS');
    if (applyBtn) {
      applyBtn.addEventListener('click', function () {
        if (!window._splitScreenActive) {
          alert('Start split-screen first');
          return;
        }
        var config = getHeroConfigFromForm();
        var heroes = window.HEROES || [];
        var found = false;
        for (var i = 0; i < heroes.length; i++) {
          if (heroes[i].id === config.id) { heroes[i] = config; found = true; break; }
        }
        if (!found) heroes.push(config);
        window.HEROES = heroes;

        var origGet = window.getHeroById;
        window.getHeroById = function (id) {
          if (id === config.id) return config;
          return origGet(id);
        };
        alert('Hero config applied. Restart split-screen to take effect.');
        window.getHeroById = origGet;
      });
    }
  }

  // ========================
  // WEAPON MODEL BUILDER
  // ========================

  var _wmbRenderer = null;
  var _wmbScene = null;
  var _wmbCamera = null;
  var _wmbAnimId = 0;
  var _wmbParts = [];
  var _wmbPreviewGroup = null;
  var _wmbPreviewMeshes = [];
  var _wmbSelectedIndex = -1;
  var _wmbResizeStartPart = null;

  // Engine controllers
  var _wmbOrbitCtrl = null;
  var _wmbInteractionCtrl = null;

  // WMB Undo/Redo
  var _wmbUndoStack = [];
  var _wmbRedoStack = [];

  function pushWmbUndo() {
    _wmbUndoStack.push(JSON.stringify(_wmbParts));
    if (_wmbUndoStack.length > MAX_UNDO) _wmbUndoStack.shift();
    _wmbRedoStack = [];
    updateWmbUndoRedoButtons();
  }

  function wmbUndo() {
    if (_wmbUndoStack.length === 0) return;
    _wmbRedoStack.push(JSON.stringify(_wmbParts));
    _wmbParts = JSON.parse(_wmbUndoStack.pop());
    _wmbSelectedIndex = -1;
    if (_wmbInteractionCtrl) _wmbInteractionCtrl.clearHandles();
    renderWmbPartsList();
    updateWmbPreview();
    updateWmbUndoRedoButtons();
  }

  function wmbRedo() {
    if (_wmbRedoStack.length === 0) return;
    _wmbUndoStack.push(JSON.stringify(_wmbParts));
    _wmbParts = JSON.parse(_wmbRedoStack.pop());
    _wmbSelectedIndex = -1;
    if (_wmbInteractionCtrl) _wmbInteractionCtrl.clearHandles();
    renderWmbPartsList();
    updateWmbPreview();
    updateWmbUndoRedoButtons();
  }

  function updateWmbUndoRedoButtons() {
    var undoBtn = document.getElementById('wmbUndo');
    var redoBtn = document.getElementById('wmbRedo');
    if (undoBtn) undoBtn.disabled = _wmbUndoStack.length === 0;
    if (redoBtn) redoBtn.disabled = _wmbRedoStack.length === 0;
  }

  function selectWmbPart(index) {
    _wmbSelectedIndex = index;
    updateWmbVisuals();
    syncWmbRightPanel();

    // Scroll to part in sidebar list
    if (index >= 0) {
      var container = document.getElementById('wmbPartsList');
      if (container) {
        var entries = container.querySelectorAll('.wmb-part');
        if (entries[index]) {
          entries[index].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          entries[index].style.outline = '2px solid #00ff88';
          setTimeout(function () { if (entries[index]) entries[index].style.outline = ''; }, 800);
        }
      }
    }
  }

  function updateWmbVisuals() {
    for (var i = 0; i < _wmbPreviewMeshes.length; i++) {
      var mesh = _wmbPreviewMeshes[i];
      if (!mesh || !mesh.material) continue;
      if (i === _wmbSelectedIndex) {
        mesh.material.transparent = true;
        mesh.material.opacity = 0.7;
      } else {
        mesh.material.transparent = false;
        mesh.material.opacity = 1.0;
      }
    }
  }

  function syncWmbRightPanel() {
    var panel = document.getElementById('wmbRightPanelContent');
    if (!panel) return;

    if (_wmbSelectedIndex < 0 || _wmbSelectedIndex >= _wmbParts.length) {
      panel.innerHTML = '<p style="color:#666;font-size:12px;padding:8px;">Select a part to edit properties.</p>';
      return;
    }

    var part = _wmbParts[_wmbSelectedIndex];
    panel.innerHTML = '';

    var fields = [
      { label: 'Type', key: 'type', type: 'text', readonly: true },
      { label: 'Size X', key: 'sx', step: 0.01 },
      { label: 'Size Y', key: 'sy', step: 0.01 },
      { label: 'Size Z', key: 'sz', step: 0.01 },
      { label: 'Pos X', key: 'px', step: 0.01 },
      { label: 'Pos Y', key: 'py', step: 0.01 },
      { label: 'Pos Z', key: 'pz', step: 0.01 },
      { label: 'Rot X', key: 'rx', step: 0.1 },
      { label: 'Rot Y', key: 'ry', step: 0.1 },
      { label: 'Rot Z', key: 'rz', step: 0.1 }
    ];

    fields.forEach(function (f) {
      var row = document.createElement('div');
      row.className = 'dev-field';
      var lbl = document.createElement('label');
      lbl.textContent = f.label;
      var inp = document.createElement('input');
      inp.type = f.type || 'number';
      if (f.step) inp.step = String(f.step);
      inp.value = String(part[f.key]);
      if (f.readonly) inp.readOnly = true;
      inp.addEventListener('input', function () {
        if (f.readonly) return;
        pushWmbUndo();
        part[f.key] = parseFloat(inp.value) || 0;
        updateWmbPreview();
      });
      row.appendChild(lbl);
      row.appendChild(inp);
      panel.appendChild(row);
    });

    // Color
    var colorRow = document.createElement('div');
    colorRow.className = 'dev-field';
    var colorLbl = document.createElement('label');
    colorLbl.textContent = 'Color';
    var colorInp = document.createElement('input');
    colorInp.type = 'color';
    colorInp.value = part.color || '#444444';
    colorInp.addEventListener('input', function () {
      part.color = colorInp.value;
      updateWmbPreview();
    });
    colorRow.appendChild(colorLbl);
    colorRow.appendChild(colorInp);
    panel.appendChild(colorRow);
  }

  var _wmbPreviewInited = false;
  window._initWmbPreview = function () {
    if (_wmbPreviewInited) return;
    _wmbPreviewInited = true;
    var canvas = document.getElementById('wmbPreviewCanvas');
    if (!canvas) return;

    _wmbScene = new THREE.Scene();
    _wmbScene.background = new THREE.Color(0x1a1a1a);

    var hemi = new THREE.HemisphereLight(0x87CEEB, 0x556B2F, 0.6);
    _wmbScene.add(hemi);
    var ambient = new THREE.AmbientLight(0xffffff, 0.4);
    _wmbScene.add(ambient);
    var dir = new THREE.DirectionalLight(0xffffff, 0.8);
    dir.position.set(3, 5, 3);
    _wmbScene.add(dir);

    var grid = new THREE.GridHelper(2, 10, 0x333333, 0x222222);
    grid.position.y = -0.5;
    _wmbScene.add(grid);

    _wmbCamera = new THREE.PerspectiveCamera(50, canvas.width / canvas.height, 0.01, 100);

    _wmbRenderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
    _wmbRenderer.setSize(canvas.width, canvas.height);

    _wmbPreviewGroup = new THREE.Group();
    _wmbScene.add(_wmbPreviewGroup);

    // Create orbit controller
    _wmbOrbitCtrl = createOrbitController({
      canvas: canvas,
      camera: _wmbCamera,
      target: { x: 0, y: 0, z: 0 },
      initialAngle: 0,
      initialPitch: 0.3,
      initialDist: 2,
      minDist: 0.5,
      maxDist: 10
    });

    // Create interaction controller for WMB parts
    _wmbInteractionCtrl = createInteractionController({
      canvas: canvas,
      camera: _wmbCamera,
      getObjects: function () { return _wmbPreviewMeshes; },
      getHandleParent: function () { return _wmbPreviewGroup; },
      onSelect: function (index) { selectWmbPart(index); },
      onMoveStart: function () { pushWmbUndo(); },
      onMove: function (index, newPos) {
        if (index < 0 || index >= _wmbParts.length) return;
        var part = _wmbParts[index];
        part.px = Math.round(newPos.x * 100) / 100;
        part.py = Math.round(newPos.y * 100) / 100;
        part.pz = Math.round(newPos.z * 100) / 100;
        var mesh = _wmbPreviewMeshes[index];
        if (mesh) mesh.position.set(part.px, part.py, part.pz);
        syncWmbRightPanel();
        renderWmbPartsList();
      },
      onMoveEnd: function () {},
      getHandleDefs: function (index) {
        if (index < 0 || index >= _wmbParts.length) return [];
        // Box: 6 handles, Cylinder: 4 handles
        var part = _wmbParts[index];
        if (part.type === 'cylinder') {
          return [
            { axis: 'x', sign: 1, color: 0xff4444 },
            { axis: 'x', sign: -1, color: 0xff4444 },
            { axis: 'y', sign: 1, color: 0x44ff44 },
            { axis: 'y', sign: -1, color: 0x44ff44 }
          ];
        }
        return [
          { axis: 'x', sign: 1, color: 0xff4444 },
          { axis: 'x', sign: -1, color: 0xff4444 },
          { axis: 'y', sign: 1, color: 0x44ff44 },
          { axis: 'y', sign: -1, color: 0x44ff44 },
          { axis: 'z', sign: 1, color: 0x4488ff },
          { axis: 'z', sign: -1, color: 0x4488ff }
        ];
      },
      getObjectCenter: function (index) {
        if (index < 0 || index >= _wmbParts.length) return null;
        var p = _wmbParts[index];
        return new THREE.Vector3(p.px, p.py, p.pz);
      },
      getHalfDim: function (index, axis) {
        if (index < 0 || index >= _wmbParts.length) return 0;
        var p = _wmbParts[index];
        if (axis === 'x') return p.sx / 2;
        if (axis === 'y') return p.sy / 2;
        return p.sz / 2;
      },
      onResizeStart: function (index) {
        pushWmbUndo();
        if (index >= 0 && index < _wmbParts.length) {
          _wmbResizeStartPart = JSON.parse(JSON.stringify(_wmbParts[index]));
        }
      },
      onResize: function (index, axis, sign, delta) {
        if (index < 0 || index >= _wmbParts.length || !_wmbResizeStartPart) return;
        var part = _wmbParts[index];
        var start = _wmbResizeStartPart;
        var sizeKey = (axis === 'x') ? 'sx' : (axis === 'y') ? 'sy' : 'sz';
        var posKey = (axis === 'x') ? 'px' : (axis === 'y') ? 'py' : 'pz';
        var startSize = start[sizeKey];
        var startPos = start[posKey];
        var newSize = Math.max(0.01, startSize + delta);
        newSize = Math.round(newSize * 100) / 100;
        var dimChange = newSize - startSize;
        part[sizeKey] = newSize;
        // Shift position to anchor opposite face
        if (sign < 0) part[posKey] = Math.round((startPos - dimChange / 2) * 100) / 100;
        else part[posKey] = Math.round((startPos + dimChange / 2) * 100) / 100;

        // Rebuild mesh
        var mesh = _wmbPreviewMeshes[index];
        if (mesh) {
          if (mesh.geometry) mesh.geometry.dispose();
          if (part.type === 'cylinder') {
            var radius = part.sx / 2;
            mesh.geometry = new THREE.CylinderGeometry(radius, radius, part.sy, 16);
          } else {
            mesh.geometry = new THREE.BoxGeometry(part.sx, part.sy, part.sz);
          }
          mesh.position.set(part.px, part.py, part.pz);
        }
        syncWmbRightPanel();
        renderWmbPartsList();
      },
      onResizeEnd: function () {},
      snapGrid: 0.01,
      orbitController: _wmbOrbitCtrl
    });
    _wmbInteractionCtrl.enable();

    function animateWmb() {
      _wmbAnimId = requestAnimationFrame(animateWmb);
      if (_wmbOrbitCtrl) _wmbOrbitCtrl.update();
      _wmbRenderer.render(_wmbScene, _wmbCamera);
    }
    animateWmb();

    wireWmbInputs();
  };

  function getWmbModelDef() {
    return {
      modelType: document.getElementById('wmbName').value || 'custom_model',
      parts: _wmbParts.map(function (p) {
        return {
          type: p.type,
          size: [p.sx, p.sy, p.sz],
          position: [p.px, p.py, p.pz],
          rotation: [p.rx, p.ry, p.rz],
          color: p.color
        };
      })
    };
  }

  function addWmbPart(type) {
    pushWmbUndo();
    _wmbParts.push({
      type: type,
      sx: 0.08, sy: 0.10, sz: 0.40,
      px: 0, py: 0, pz: 0,
      rx: 0, ry: 0, rz: 0,
      color: '#444444'
    });
    renderWmbPartsList();
    updateWmbPreview();
  }

  function removeWmbPart(index) {
    pushWmbUndo();
    if (index === _wmbSelectedIndex) {
      _wmbSelectedIndex = -1;
      if (_wmbInteractionCtrl) _wmbInteractionCtrl.clearHandles();
    } else if (index < _wmbSelectedIndex) {
      _wmbSelectedIndex--;
    }
    _wmbParts.splice(index, 1);
    renderWmbPartsList();
    updateWmbPreview();
  }

  function renderWmbPartsList() {
    var container = document.getElementById('wmbPartsList');
    if (!container) return;
    container.innerHTML = '';

    _wmbParts.forEach(function (part, i) {
      var div = document.createElement('div');
      div.className = 'wmb-part';
      if (i === _wmbSelectedIndex) div.style.borderColor = '#00ff88';

      var header = document.createElement('div');
      header.className = 'wmb-part-header';
      header.innerHTML = '<span>' + part.type.toUpperCase() + ' #' + (i + 1) + '</span>';
      header.style.cursor = 'pointer';
      header.addEventListener('click', function () {
        if (_wmbInteractionCtrl) _wmbInteractionCtrl.select(i);
      });
      var removeBtn = document.createElement('button');
      removeBtn.className = 'wmb-part-remove';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', function (e) { e.stopPropagation(); removeWmbPart(i); });
      header.appendChild(removeBtn);
      div.appendChild(header);

      // Compact fields in sidebar
      var fields = [
        { label: 'Size', keys: ['sx', 'sy', 'sz'] },
        { label: 'Pos', keys: ['px', 'py', 'pz'] },
        { label: 'Rot', keys: ['rx', 'ry', 'rz'] }
      ];

      fields.forEach(function (f) {
        var row = document.createElement('div');
        row.className = 'dev-field';
        var lbl = document.createElement('label');
        lbl.textContent = f.label;
        lbl.style.minWidth = '30px';
        row.appendChild(lbl);
        f.keys.forEach(function (k) {
          var inp = document.createElement('input');
          inp.type = 'number';
          inp.step = k.charAt(0) === 'r' ? '0.1' : '0.01';
          inp.value = String(part[k]);
          inp.style.width = '50px';
          inp.style.flex = '1';
          inp.addEventListener('input', function () {
            part[k] = parseFloat(inp.value) || 0;
            updateWmbPreview();
            syncWmbRightPanel();
          });
          row.appendChild(inp);
        });
        div.appendChild(row);
      });

      // Color
      var colorRow = document.createElement('div');
      colorRow.className = 'dev-field';
      var colorLbl = document.createElement('label');
      colorLbl.textContent = 'Color';
      colorLbl.style.minWidth = '30px';
      var colorInp = document.createElement('input');
      colorInp.type = 'color';
      colorInp.value = part.color;
      colorInp.addEventListener('input', function () {
        part.color = colorInp.value;
        updateWmbPreview();
      });
      colorRow.appendChild(colorLbl);
      colorRow.appendChild(colorInp);
      div.appendChild(colorRow);

      container.appendChild(div);
    });
  }

  function updateWmbPreview() {
    if (!_wmbPreviewGroup) return;

    // Clear old preview
    while (_wmbPreviewGroup.children.length > 0) {
      var child = _wmbPreviewGroup.children[0];
      _wmbPreviewGroup.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    }
    _wmbPreviewMeshes = [];

    _wmbParts.forEach(function (part) {
      var geom, mesh;
      var mat = new THREE.MeshLambertMaterial({ color: part.color || '#444444' });

      if (part.type === 'cylinder') {
        var radius = part.sx / 2;
        geom = new THREE.CylinderGeometry(radius, radius, part.sy, 16);
      } else {
        geom = new THREE.BoxGeometry(part.sx, part.sy, part.sz);
      }

      mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(part.px, part.py, part.pz);
      mesh.rotation.set(part.rx, part.ry, part.rz);
      _wmbPreviewGroup.add(mesh);
      _wmbPreviewMeshes.push(mesh);
    });

    updateWmbVisuals();
    if (_wmbInteractionCtrl && _wmbSelectedIndex >= 0) {
      _wmbInteractionCtrl.rebuildHandles();
    }
  }

  function wireWmbInputs() {
    var addBoxBtn = document.getElementById('wmbAddBox');
    var addCylBtn = document.getElementById('wmbAddCyl');

    if (addBoxBtn) addBoxBtn.addEventListener('click', function () { addWmbPart('box'); });
    if (addCylBtn) addCylBtn.addEventListener('click', function () { addWmbPart('cylinder'); });

    // WMB Undo/Redo
    var wmbUndoBtn = document.getElementById('wmbUndo');
    var wmbRedoBtn = document.getElementById('wmbRedo');
    if (wmbUndoBtn) wmbUndoBtn.addEventListener('click', function () { wmbUndo(); });
    if (wmbRedoBtn) wmbRedoBtn.addEventListener('click', function () { wmbRedo(); });

    // Register button
    var registerBtn = document.getElementById('wmbRegister');
    if (registerBtn) {
      registerBtn.addEventListener('click', function () {
        var def = getWmbModelDef();
        if (!def.modelType) { alert('Model name is required'); return; }
        if (def.source === 'gltf' && _wmbGltfScene) {
          // Register GLTF model from cached scene
          if (typeof window._registerGltfModel === 'function') {
            window._registerGltfModel(def, _wmbGltfScene);
            alert('GLTF model "' + def.modelType + '" registered. Available in hero editor Model Type dropdown.');
            if (typeof populateModelTypeDropdown === 'function') {
              populateModelTypeDropdown('heModelType');
            }
          }
        } else if (typeof window.registerCustomWeaponModel === 'function') {
          window.registerCustomWeaponModel(def);
          alert('Model "' + def.modelType + '" registered. Available in hero editor Model Type dropdown.');
          if (typeof populateModelTypeDropdown === 'function') {
            populateModelTypeDropdown('heModelType');
          }
        }
      });
    }

    // Save button
    var saveBtn = document.getElementById('wmbSave');
    if (saveBtn) {
      saveBtn.addEventListener('click', function () {
        var def = getWmbModelDef();
        if (!def.modelType) { alert('Model name is required'); return; }

        fetch('/api/weapon-models/' + encodeURIComponent(def.modelType), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(def)
        }).then(function (r) { return r.json(); }).then(function (data) {
          if (data.ok) {
            alert('Weapon model saved: ' + def.modelType);
            refreshWmbLoadList();
          }
        }).catch(function (err) {
          alert('Failed to save: ' + err.message);
        });
      });
    }

    // Delete button
    var deleteBtn = document.getElementById('wmbDelete');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', function () {
        var name = document.getElementById('wmbName').value;
        if (!name) return;
        if (!confirm('Delete weapon model "' + name + '"?')) return;

        fetch('/api/weapon-models/' + encodeURIComponent(name), { method: 'DELETE' })
          .then(function (r) { return r.json(); })
          .then(function () {
            alert('Deleted');
            _wmbParts = [];
            _wmbSelectedIndex = -1;
            renderWmbPartsList();
            updateWmbPreview();
            refreshWmbLoadList();
          })
          .catch(function () { alert('Failed to delete'); });
      });
    }

    // Load dropdown (handles both parts-based and GLTF models)
    var loadSelect = document.getElementById('wmbLoadSelect');
    if (loadSelect) {
      loadSelect.addEventListener('change', function () {
        var name = loadSelect.value;
        if (!name) {
          // "New" selected — reset everything
          if (_wmbGltfMode) exitGltfMode();
          _wmbParts = [];
          _wmbSelectedIndex = -1;
          document.getElementById('wmbName').value = '';
          renderWmbPartsList();
          updateWmbPreview();
          return;
        }

        fetch('/api/weapon-models/' + encodeURIComponent(name))
          .then(function (r) { return r.json(); })
          .then(function (def) {
            document.getElementById('wmbName').value = def.modelType || name;

            if (def.source === 'gltf' && def.gltfFile) {
              // GLTF model — load the GLB and enter GLTF mode
              fetch('/api/weapon-model-files/' + encodeURIComponent(def.gltfFile))
                .then(function (r) {
                  if (!r.ok) throw new Error('GLB file not found');
                  return r.arrayBuffer();
                })
                .then(function (arrayBuffer) {
                  if (!THREE.GLTFLoader) throw new Error('GLTFLoader not available');
                  var loader = new THREE.GLTFLoader();
                  loader.parse(arrayBuffer, '', function (gltf) {
                    enterGltfMode(def.gltfFile, gltf.scene);

                    // Restore saved values
                    _wmbGltfScale = (def.scale && def.scale[0]) || 1;
                    _wmbGltfRotation = def.rotation || [0, 0, 0];
                    _wmbGltfOffset = def.offset || [0, 0, 0];

                    var scaleInp = document.getElementById('wmbGltfScale');
                    var rotXInp = document.getElementById('wmbGltfRotX');
                    var rotYInp = document.getElementById('wmbGltfRotY');
                    var rotZInp = document.getElementById('wmbGltfRotZ');
                    var offXInp = document.getElementById('wmbGltfOffX');
                    var offYInp = document.getElementById('wmbGltfOffY');
                    var offZInp = document.getElementById('wmbGltfOffZ');
                    if (scaleInp) scaleInp.value = String(_wmbGltfScale);
                    if (rotXInp) rotXInp.value = String(_wmbGltfRotation[0]);
                    if (rotYInp) rotYInp.value = String(_wmbGltfRotation[1]);
                    if (rotZInp) rotZInp.value = String(_wmbGltfRotation[2]);
                    if (offXInp) offXInp.value = String(_wmbGltfOffset[0]);
                    if (offYInp) offYInp.value = String(_wmbGltfOffset[1]);
                    if (offZInp) offZInp.value = String(_wmbGltfOffset[2]);

                    updateWmbGltfPreview();
                  }, function (err) {
                    alert('Failed to parse GLTF: ' + (err.message || err));
                  });
                })
                .catch(function (err) {
                  alert('Failed to load GLB: ' + err.message);
                });
            } else {
              // Parts-based model — exit GLTF mode if active
              if (_wmbGltfMode) exitGltfMode();
              _wmbParts = (def.parts || []).map(function (p) {
                return {
                  type: p.type || 'box',
                  sx: (p.size && p.size[0]) || 0.08,
                  sy: (p.size && p.size[1]) || 0.10,
                  sz: (p.size && p.size[2]) || 0.40,
                  px: (p.position && p.position[0]) || 0,
                  py: (p.position && p.position[1]) || 0,
                  pz: (p.position && p.position[2]) || 0,
                  rx: (p.rotation && p.rotation[0]) || 0,
                  ry: (p.rotation && p.rotation[1]) || 0,
                  rz: (p.rotation && p.rotation[2]) || 0,
                  color: p.color || '#444444'
                };
              });
              _wmbSelectedIndex = -1;
              renderWmbPartsList();
              updateWmbPreview();
            }
          })
          .catch(function () { alert('Failed to load weapon model'); });
      });
    }

    // Ctrl+Z/Y for WMB
    window.addEventListener('keydown', function (e) {
      var panel = document.getElementById('panelWeaponModelBuilder');
      if (!panel || !panel.classList.contains('active')) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        wmbUndo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'z' && e.shiftKey || e.key === 'y')) {
        e.preventDefault();
        wmbRedo();
      }
    });

    refreshWmbLoadList();
  }

  function refreshWmbLoadList() {
    var sel = document.getElementById('wmbLoadSelect');
    if (!sel) return;
    sel.innerHTML = '<option value="">-- New --</option>';
    fetch('/api/weapon-models')
      .then(function (r) { return r.json(); })
      .then(function (names) {
        names.forEach(function (name) {
          var opt = document.createElement('option');
          opt.value = name;
          opt.textContent = name;
          sel.appendChild(opt);
        });
      })
      .catch(function () {});
  }

  window._refreshWmbLoadList = refreshWmbLoadList;

  // ========================
  // WMB GLTF IMPORT
  // ========================

  var _wmbGltfMode = false;
  var _wmbGltfFilename = null;
  var _wmbGltfScene = null;
  var _wmbGltfScale = 1;
  var _wmbGltfRotation = [0, 0, 0];
  var _wmbGltfOffset = [0, 0, 0];

  function enterGltfMode(filename, gltfScene) {
    _wmbGltfMode = true;
    _wmbGltfFilename = filename;
    _wmbGltfScene = gltfScene;
    _wmbGltfScale = 1;
    _wmbGltfRotation = [0, 0, 0];
    _wmbGltfOffset = [0, 0, 0];

    // Hide parts UI, show GLTF info
    var partsList = document.getElementById('wmbPartsList');
    var addBoxBtn = document.getElementById('wmbAddBox');
    var addCylBtn = document.getElementById('wmbAddCyl');
    var gltfInfo = document.getElementById('wmbGltfInfo');
    var gltfFilenameEl = document.getElementById('wmbGltfFilename');

    if (partsList) partsList.classList.add('hidden');
    if (addBoxBtn) addBoxBtn.classList.add('hidden');
    if (addCylBtn) addCylBtn.classList.add('hidden');
    if (gltfInfo) gltfInfo.classList.remove('hidden');
    if (gltfFilenameEl) gltfFilenameEl.textContent = filename;

    // Auto-fill model name from filename (without extension)
    var nameInput = document.getElementById('wmbName');
    if (nameInput && !nameInput.value) {
      nameInput.value = filename.replace(/\.(glb|gltf)$/i, '');
    }

    // Reset inputs
    var scaleInp = document.getElementById('wmbGltfScale');
    var rotXInp = document.getElementById('wmbGltfRotX');
    var rotYInp = document.getElementById('wmbGltfRotY');
    var rotZInp = document.getElementById('wmbGltfRotZ');
    var offXInp = document.getElementById('wmbGltfOffX');
    var offYInp = document.getElementById('wmbGltfOffY');
    var offZInp = document.getElementById('wmbGltfOffZ');
    if (scaleInp) scaleInp.value = '1';
    if (rotXInp) rotXInp.value = '0';
    if (rotYInp) rotYInp.value = '0';
    if (rotZInp) rotZInp.value = '0';
    if (offXInp) offXInp.value = '0';
    if (offYInp) offYInp.value = '0';
    if (offZInp) offZInp.value = '0';

    // Clear interaction handles
    if (_wmbInteractionCtrl) _wmbInteractionCtrl.clearHandles();

    // Show GLTF right panel info
    var rightPanel = document.getElementById('wmbRightPanelContent');
    if (rightPanel) {
      rightPanel.innerHTML = '<p style="color:#00ff88;font-size:12px;padding:8px;">GLTF model loaded. Adjust scale, rotation, and offset in the sidebar.</p>';
    }

    updateWmbGltfPreview();
  }

  function exitGltfMode() {
    _wmbGltfMode = false;
    _wmbGltfFilename = null;
    _wmbGltfScene = null;

    // Show parts UI, hide GLTF info
    var partsList = document.getElementById('wmbPartsList');
    var addBoxBtn = document.getElementById('wmbAddBox');
    var addCylBtn = document.getElementById('wmbAddCyl');
    var gltfInfo = document.getElementById('wmbGltfInfo');

    if (partsList) partsList.classList.remove('hidden');
    if (addBoxBtn) addBoxBtn.classList.remove('hidden');
    if (addCylBtn) addCylBtn.classList.remove('hidden');
    if (gltfInfo) gltfInfo.classList.add('hidden');

    // Restore parts preview
    updateWmbPreview();
    syncWmbRightPanel();
  }

  function updateWmbGltfPreview() {
    if (!_wmbPreviewGroup || !_wmbGltfScene) return;

    // Clear old preview
    while (_wmbPreviewGroup.children.length > 0) {
      var child = _wmbPreviewGroup.children[0];
      _wmbPreviewGroup.remove(child);
      // Don't dispose GLTF geometry/materials (they belong to the cached scene)
    }
    _wmbPreviewMeshes = [];

    var clone = _wmbGltfScene.clone(true);
    var s = _wmbGltfScale;
    clone.scale.set(s, s, s);
    clone.rotation.set(_wmbGltfRotation[0], _wmbGltfRotation[1], _wmbGltfRotation[2]);
    clone.position.set(_wmbGltfOffset[0], _wmbGltfOffset[1], _wmbGltfOffset[2]);

    _wmbPreviewGroup.add(clone);
  }

  // Override getWmbModelDef to return GLTF format when in GLTF mode
  var _origGetWmbModelDef = getWmbModelDef;
  getWmbModelDef = function () {
    if (_wmbGltfMode && _wmbGltfFilename) {
      return {
        modelType: document.getElementById('wmbName').value || 'custom_model',
        source: 'gltf',
        gltfFile: _wmbGltfFilename,
        scale: [_wmbGltfScale, _wmbGltfScale, _wmbGltfScale],
        rotation: [_wmbGltfRotation[0], _wmbGltfRotation[1], _wmbGltfRotation[2]],
        offset: [_wmbGltfOffset[0], _wmbGltfOffset[1], _wmbGltfOffset[2]]
      };
    }
    return _origGetWmbModelDef();
  };

  // Wire GLTF import button
  (function wireGltfImport() {
    var importBtn = document.getElementById('wmbImportGlb');
    if (importBtn) {
      importBtn.addEventListener('click', function () {
        var input = document.createElement('input');
        input.type = 'file';
        input.accept = '.glb,.gltf';
        input.addEventListener('change', function () {
          if (!input.files || !input.files[0]) return;
          var file = input.files[0];
          var filename = file.name.replace(/[^a-zA-Z0-9_\-.]/g, '_');

          var reader = new FileReader();
          reader.onload = function () {
            var arrayBuffer = reader.result;

            // Upload to server as base64
            var base64 = btoa(
              new Uint8Array(arrayBuffer).reduce(function (data, byte) {
                return data + String.fromCharCode(byte);
              }, '')
            );

            fetch('/api/weapon-model-files/' + encodeURIComponent(filename), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ data: base64 })
            }).then(function (r) { return r.json(); }).then(function (result) {
              if (result.error) {
                alert('Upload failed: ' + result.error);
                return;
              }

              // Parse with GLTFLoader
              if (!THREE.GLTFLoader) {
                alert('GLTFLoader not available');
                return;
              }
              var loader = new THREE.GLTFLoader();
              loader.parse(arrayBuffer, '', function (gltf) {
                enterGltfMode(filename, gltf.scene);
              }, function (err) {
                alert('Failed to parse GLTF: ' + (err.message || err));
              });
            }).catch(function (err) {
              alert('Upload failed: ' + err.message);
            });
          };
          reader.readAsArrayBuffer(file);
        });
        input.click();
      });
    }

    // Remove GLTF button
    var removeBtn = document.getElementById('wmbGltfRemove');
    if (removeBtn) {
      removeBtn.addEventListener('click', function () {
        exitGltfMode();
      });
    }

    // GLTF scale/rotation/offset inputs
    function wireGltfInput(id, setter) {
      var inp = document.getElementById(id);
      if (inp) {
        inp.addEventListener('input', function () {
          setter(parseFloat(inp.value) || 0);
          updateWmbGltfPreview();
        });
      }
    }

    wireGltfInput('wmbGltfScale', function (v) { _wmbGltfScale = v; });
    wireGltfInput('wmbGltfRotX', function (v) { _wmbGltfRotation[0] = v; });
    wireGltfInput('wmbGltfRotY', function (v) { _wmbGltfRotation[1] = v; });
    wireGltfInput('wmbGltfRotZ', function (v) { _wmbGltfRotation[2] = v; });
    wireGltfInput('wmbGltfOffX', function (v) { _wmbGltfOffset[0] = v; });
    wireGltfInput('wmbGltfOffY', function (v) { _wmbGltfOffset[1] = v; });
    wireGltfInput('wmbGltfOffZ', function (v) { _wmbGltfOffset[2] = v; });
  })();

  // Expose view mode reapplication for devApp.js panel switching
  window._applyHeroViewMode = function () { setViewMode(_viewMode); };

  // ========================
  // HERO HUB
  // ========================

  function showHeroHub(heroId) {
    _currentHeroId = heroId;
    _currentSubview = null;
    _currentAbilityIndex = -1;

    // Load hero data into form (populates _stashedAbilities, _hitboxSegments, etc.)
    var hero = (typeof getHeroById === 'function') ? getHeroById(heroId) : null;
    if (hero) {
      setFormFromHeroConfig(hero);
    }

    // Select the hero in the dropdown (for save compatibility)
    if (typeof populateHeroDropdown === 'function') {
      populateHeroDropdown('heHeroSelect');
    }
    var heSelect = document.getElementById('heHeroSelect');
    if (heSelect) heSelect.value = heroId;

    // Hide gallery, show hub
    var galleryView = document.getElementById('heroGalleryView');
    var hubView = document.getElementById('heroHubView');
    var editorView = document.getElementById('heroEditorView');

    // Move gallery back to panel (out of viewport)
    var panel = document.getElementById('panelHeroEditor');
    if (galleryView && panel) {
      panel.insertBefore(galleryView, panel.firstChild);
      galleryView.classList.remove('viewport-mode');
    }
    if (galleryView) galleryView.classList.add('hidden');
    if (editorView) editorView.classList.add('hidden');
    if (hubView) hubView.classList.remove('hidden');

    // Move hub to viewport for full-size display
    var viewport = document.getElementById('devViewport');
    if (hubView && viewport) {
      viewport.appendChild(hubView);
      hubView.classList.add('viewport-mode');
    }

    renderHeroHub();
  }

  function renderHeroHub() {
    var container = document.getElementById('heroHubContent');
    if (!container) return;

    // Use live form state so in-flight edits (stats, name, etc.) are preserved
    var hero = getHeroConfigFromForm();
    if (!hero || !hero.id) {
      // Fallback: load from saved data
      hero = (typeof getHeroById === 'function') ? getHeroById(_currentHeroId) : null;
    }

    var colorHex;
    if (typeof hero.color === 'string') {
      colorHex = hero.color;
    } else {
      colorHex = '#' + (hero.color || 0x66ffcc).toString(16).padStart(6, '0');
    }
    var w = hero.weapon || {};

    var html = '';

    // Header row
    html += '<div class="hero-hub-header">';
    html += '<button class="gallery-back-btn" id="hubBackToGallery">&larr; Back to Heroes</button>';
    html += '<div class="hero-hub-header-actions">';
    html += '<button class="dev-btn-danger" id="hubDelete">Delete</button>';
    html += '<button class="dev-btn-primary" id="hubSave">Save</button>';
    html += '</div>';
    html += '</div>';

    // Identity
    html += '<div class="hero-hub-identity">';
    html += '<div class="hero-hub-identity-row">';
    html += '<div class="hero-hub-color-swatch" id="hubColorSwatch" style="background:' + colorHex + ';">';
    html += '<input type="color" id="hubColor" value="' + colorHex + '">';
    html += '</div>';
    html += '<input type="text" class="hero-hub-name-input" id="hubName" value="' + escapeAttr(hero.name || '') + '">';
    html += '</div>';
    html += '<input type="text" class="hero-hub-desc-input" id="hubDesc" value="' + escapeAttr(hero.description || '') + '" placeholder="Description...">';
    html += '<div class="hero-hub-id">id: ' + escapeHtml(hero.id || '') + '</div>';
    html += '</div>';

    // Stats row — show deltas with effective values for baseline heroes
    var usesBaseline = !!hero._usesBaseline;
    var bl = window.HERO_BASELINE || { walkSpeed: 4.5, sprintSpeed: 8.5, jumpVelocity: 8.5, staminaDrain: 10, staminaRegen: 15, staminaRegenDelay: 0 };
    html += '<div class="hero-hub-stats">';
    var stats = [
      { label: 'HP', id: 'hubHP', value: hero.maxHealth || 100, step: 1, isMovement: false },
      { label: 'Walk', id: 'hubWalk', value: hero.walkSpeed != null ? hero.walkSpeed : 4.5, step: 0.1, isMovement: true, baseVal: bl.walkSpeed },
      { label: 'Sprint', id: 'hubSprint', value: hero.sprintSpeed != null ? hero.sprintSpeed : 8.5, step: 0.1, isMovement: true, baseVal: bl.sprintSpeed },
      { label: 'Jump', id: 'hubJump', value: hero.jumpVelocity != null ? hero.jumpVelocity : 8.5, step: 0.5, isMovement: true, baseVal: bl.jumpVelocity },
      { label: 'Stamina', id: 'hubStamina', value: hero.sprintStamina || 0, step: 1, isMovement: true, baseVal: bl.sprintStamina || 100 },
      { label: 'Drain/s', id: 'hubStaminaDrain', value: hero.staminaDrain || 0, step: 0.5, isMovement: true, baseVal: bl.staminaDrain || 10 },
      { label: 'Regen/s', id: 'hubStaminaRegen', value: hero.staminaRegen || 0, step: 0.5, isMovement: true, baseVal: bl.staminaRegen || 15 },
      { label: 'Stam. Delay', id: 'hubStaminaRegenDelay', value: hero.staminaRegenDelay || 0, step: 0.1, isMovement: true, baseVal: bl.staminaRegenDelay || 0 }
    ];
    for (var i = 0; i < stats.length; i++) {
      var s = stats[i];
      html += '<div class="hero-hub-stat">';
      html += '<span class="hero-hub-stat-label">' + s.label + ':</span>';
      html += '<input type="number" class="hero-hub-stat-input" id="' + s.id + '" value="' + s.value + '" step="' + s.step + '">';
      if (usesBaseline && s.isMovement) {
        var eff = Math.round((s.baseVal + s.value) * 100) / 100;
        html += '<span class="hero-hub-stat-effective" data-base="' + s.baseVal + '">= ' + eff + '</span>';
      }
      html += '</div>';
    }
    html += '</div>';

    // Weapon card
    html += '<div class="hero-hub-section-title">WEAPON</div>';
    var _hubMelee = _hasMeleeOnlyModifier();
    var weaponTitle = _hubMelee ? 'Melee Weapon' : (w.modelType || 'Rifle');
    var weaponDetail = '';
    if (_hubMelee) {
      weaponDetail = (w.meleeDamage || 30) + ' dmg &middot; ' + (w.meleeCooldownMs || 600) + 'ms cd &middot; ' + (w.meleeRange || 2.5) + 'm range';
    } else {
      weaponDetail = (w.damage || 20) + ' dmg &middot; ' + (w.cooldownMs || 166) + 'ms cd &middot; ' + (w.magSize === 0 ? '&infin;' : (w.magSize || 6)) + ' mag';
    }
    html += '<div class="hero-hub-card" id="hubWeaponCard">';
    html += '<div class="hero-hub-card-icon">&#9876;</div>';
    html += '<div class="hero-hub-card-info">';
    html += '<div class="hero-hub-card-title">' + escapeHtml(weaponTitle) + '</div>';
    html += '<div class="hero-hub-card-detail">' + weaponDetail + '</div>';
    html += '</div>';
    html += '<div class="hero-hub-card-arrow">&rsaquo;</div>';
    html += '</div>';

    // Weapon Modifiers
    html += '<div class="hero-hub-section-title">WEAPON MODIFIERS</div>';
    if (_stashedWeaponModifiers.length > 0) {
      for (var wmi = 0; wmi < _stashedWeaponModifiers.length; wmi++) {
        var wmod = _stashedWeaponModifiers[wmi];
        var wmMeta = _weaponModifierMeta[wmod.id] || { name: wmod.id, params: [] };
        var wmParamSummary = '';
        if (wmMeta.params.length > 0 && wmod.params) {
          var wmParts = [];
          for (var wpi = 0; wpi < wmMeta.params.length; wpi++) {
            var wpk = wmMeta.params[wpi];
            if (wmod.params[wpk] !== undefined) wmParts.push(wpk + ': ' + wmod.params[wpk]);
          }
          wmParamSummary = wmParts.join(' &middot; ');
        } else {
          wmParamSummary = 'modifier';
        }
        html += '<div class="hero-hub-card hub-wmod-card" data-wmod-index="' + wmi + '">';
        html += '<div class="hero-hub-card-icon" style="font-size:14px;color:#c4a;">&#9881;</div>';
        html += '<div class="hero-hub-card-info">';
        html += '<div class="hero-hub-card-title">' + escapeHtml(wmMeta.name) + '</div>';
        html += '<div class="hero-hub-card-detail">' + wmParamSummary + '</div>';
        html += '</div>';
        html += '<div class="hero-hub-card-arrow">&rsaquo;</div>';
        html += '</div>';
      }
    }
    // Add modifier dropdown
    var availableModIds = Object.keys(_weaponModifierMeta).filter(function(mid) {
      return !_stashedWeaponModifiers.some(function(m) { return m.id === mid; });
    });
    if (availableModIds.length > 0) {
      html += '<div style="margin-top:6px;display:flex;gap:6px;align-items:center;">';
      html += '<select id="hubAddWmodSelect" style="flex:1;padding:4px 6px;background:#1a1a2e;color:#ccc;border:1px solid #444;border-radius:4px;font-size:12px;">';
      for (var ami = 0; ami < availableModIds.length; ami++) {
        var amid = availableModIds[ami];
        html += '<option value="' + amid + '">' + escapeHtml(_weaponModifierMeta[amid].name) + '</option>';
      }
      html += '</select>';
      html += '<button class="dev-btn-secondary" id="hubAddWmodBtn" style="padding:4px 10px;font-size:12px;">+ Add</button>';
      html += '</div>';
    }

    // Abilities
    var abilities = _stashedAbilities || [];
    var passives = _stashedPassives || [];

    if (abilities.length > 0 || passives.length > 0) {
      html += '<div class="hero-hub-section-title">ABILITIES</div>';

      for (var j = 0; j < abilities.length; j++) {
        var ab = abilities[j];
        var keyLabel = _abilityKeyLabels[ab.key] || ab.key || '?';
        var abDetail = ((ab.cooldownMs || 0) / 1000) + 's cd';
        if (ab.params && ab.params.manaCost) abDetail += ' &middot; ' + ab.params.manaCost + ' mana';
        if (ab.duration) abDetail += ' &middot; ' + ab.duration + 'ms';

        html += '<div class="hero-hub-card hub-ability-card" data-ability-index="' + j + '">';
        html += '<div class="hero-hub-ability-key">' + keyLabel + '</div>';
        html += '<div class="hero-hub-card-info">';
        html += '<div class="hero-hub-card-title">' + escapeHtml(ab.name || ab.id || 'Unnamed') + '</div>';
        html += '<div class="hero-hub-card-detail">' + abDetail + '</div>';
        html += '</div>';
        html += '<div class="hero-hub-card-arrow">&rsaquo;</div>';
        html += '</div>';
      }

      // Passives
      if (passives.length > 0) {
        html += '<div class="hero-hub-section-title" style="margin-top:12px;">PASSIVES</div>';
        for (var p = 0; p < passives.length; p++) {
          var pid = passives[p].id || 'unknown';
          var displayName = pid.replace(/([A-Z])/g, ' $1').replace(/^./, function (c) { return c.toUpperCase(); });
          var passiveParamCount = passives[p].params ? Object.keys(passives[p].params).length : 0;
          var passiveDetail = passiveParamCount > 0 ? passiveParamCount + ' param' + (passiveParamCount !== 1 ? 's' : '') : 'passive';

          html += '<div class="hero-hub-card hub-passive-card" data-passive-index="' + p + '">';
          html += '<div class="hero-hub-card-icon" style="font-size:14px;color:#888;">&#9679;</div>';
          html += '<div class="hero-hub-card-info">';
          html += '<div class="hero-hub-card-title">' + escapeHtml(displayName) + '</div>';
          html += '<div class="hero-hub-card-detail">' + passiveDetail + '</div>';
          html += '</div>';
          html += '<div class="hero-hub-card-arrow">&rsaquo;</div>';
          html += '</div>';
        }
      }
    }

    // Character Model card
    html += '<div class="hero-hub-section-title">CHARACTER MODEL</div>';
    var segCount = _hitboxSegments ? _hitboxSegments.length : 0;
    var partCount = _bodyParts ? _bodyParts.length : 0;
    html += '<div class="hero-hub-card" id="hubModelCard">';
    html += '<div class="hero-hub-card-icon">&#9634;</div>';
    html += '<div class="hero-hub-card-info">';
    html += '<div class="hero-hub-card-title">Hitbox &amp; Body Parts</div>';
    html += '<div class="hero-hub-card-detail">' + segCount + ' hitbox segment' + (segCount !== 1 ? 's' : '') + ' &middot; ' + partCount + ' body part' + (partCount !== 1 ? 's' : '') + '</div>';
    html += '</div>';
    html += '<div class="hero-hub-card-arrow">&rsaquo;</div>';
    html += '</div>';

    // Bottom actions
    html += '<div class="hero-hub-actions">';
    html += '<button class="dev-btn-secondary" id="hubApply">Apply to P1</button>';
    html += '</div>';

    container.innerHTML = html;

    // Wire up events
    var backBtn = document.getElementById('hubBackToGallery');
    if (backBtn) backBtn.addEventListener('click', function () { backToHeroGallery(); });

    var saveBtn = document.getElementById('hubSave');
    if (saveBtn) saveBtn.addEventListener('click', function () { hubSave(); });

    var deleteBtn = document.getElementById('hubDelete');
    if (deleteBtn) deleteBtn.addEventListener('click', function () { hubDelete(); });

    var applyBtn = document.getElementById('hubApply');
    if (applyBtn) applyBtn.addEventListener('click', function () {
      syncHubFieldsToForm();
      var btn = document.getElementById('heApplySS');
      if (btn) btn.click();
    });

    var weaponCard = document.getElementById('hubWeaponCard');
    if (weaponCard) weaponCard.addEventListener('click', function () { openWeaponSubview(); });

    var modelCard = document.getElementById('hubModelCard');
    if (modelCard) modelCard.addEventListener('click', function () { openModelSubview(); });

    // Ability cards
    var abilityCards = container.querySelectorAll('.hub-ability-card');
    for (var ac = 0; ac < abilityCards.length; ac++) {
      abilityCards[ac].addEventListener('click', function () {
        var idx = parseInt(this.getAttribute('data-ability-index'));
        openAbilitySubview(idx);
      });
    }

    // Passive cards
    var passiveCards = container.querySelectorAll('.hub-passive-card');
    for (var pc = 0; pc < passiveCards.length; pc++) {
      passiveCards[pc].addEventListener('click', function () {
        var idx = parseInt(this.getAttribute('data-passive-index'));
        openPassiveSubview(idx);
      });
    }

    // Weapon modifier cards
    var wmodCards = container.querySelectorAll('.hub-wmod-card');
    for (var wmc = 0; wmc < wmodCards.length; wmc++) {
      wmodCards[wmc].addEventListener('click', function () {
        var idx = parseInt(this.getAttribute('data-wmod-index'));
        openWeaponModifierSubview(idx);
      });
    }

    // Add weapon modifier button
    var addWmodBtn = document.getElementById('hubAddWmodBtn');
    if (addWmodBtn) {
      addWmodBtn.addEventListener('click', function () {
        var select = document.getElementById('hubAddWmodSelect');
        if (!select) return;
        var modId = select.value;
        var newMod = { id: modId, params: {} };
        var defaults = _weaponModifierDefaults[modId];
        if (defaults) newMod.params = JSON.parse(JSON.stringify(defaults));
        _stashedWeaponModifiers.push(newMod);
        toggleMeleeOnlyFields();
        renderHeroHub();
      });
    }

    // Color swatch click -> open color picker
    var colorSwatch = document.getElementById('hubColorSwatch');
    var colorInput = document.getElementById('hubColor');
    if (colorSwatch && colorInput) {
      colorSwatch.addEventListener('click', function () { colorInput.click(); });
      colorInput.addEventListener('input', function () {
        colorSwatch.style.background = this.value;
      });
    }

    // Live-update effective value badges when delta inputs change
    var effBadges = container.querySelectorAll('.hero-hub-stat-effective');
    for (var eb = 0; eb < effBadges.length; eb++) {
      var badge = effBadges[eb];
      var inputEl = badge.previousElementSibling;
      if (inputEl && inputEl.tagName === 'INPUT') {
        (function (b, inp) {
          inp.addEventListener('input', function () {
            var baseVal = parseFloat(b.getAttribute('data-base')) || 0;
            var delta = parseFloat(inp.value) || 0;
            b.textContent = '= ' + (Math.round((baseVal + delta) * 100) / 100);
          });
        })(badge, inputEl);
      }
    }
  }

  function escapeHtml(str) {
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function escapeAttr(str) {
    return String(str).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function syncHubFieldsToForm() {
    var nameEl = document.getElementById('hubName');
    var descEl = document.getElementById('hubDesc');
    var colorEl = document.getElementById('hubColor');
    var hpEl = document.getElementById('hubHP');
    var walkEl = document.getElementById('hubWalk');
    var sprintEl = document.getElementById('hubSprint');
    var jumpEl = document.getElementById('hubJump');
    var staminaEl = document.getElementById('hubStamina');
    var stDrainEl = document.getElementById('hubStaminaDrain');
    var stRegenEl = document.getElementById('hubStaminaRegen');
    var stDelayEl = document.getElementById('hubStaminaRegenDelay');

    if (nameEl) document.getElementById('heName').value = nameEl.value;
    if (descEl) document.getElementById('heDesc').value = descEl.value;
    if (colorEl) document.getElementById('heColor').value = colorEl.value;
    if (hpEl) document.getElementById('heMaxHealth').value = hpEl.value;
    if (walkEl) document.getElementById('heWalkSpeed').value = walkEl.value;
    if (sprintEl) document.getElementById('heSprintSpeed').value = sprintEl.value;
    if (jumpEl) document.getElementById('heJumpVelocity').value = jumpEl.value;
    if (staminaEl) document.getElementById('heSprintStamina').value = staminaEl.value;
    if (stDrainEl) document.getElementById('heStaminaDrain').value = stDrainEl.value;
    if (stRegenEl) document.getElementById('heStaminaRegen').value = stRegenEl.value;
    if (stDelayEl) document.getElementById('heStaminaRegenDelay').value = stDelayEl.value;
  }

  function hubSave() {
    syncHubFieldsToForm();
    // Trigger the existing save button handler
    var btn = document.getElementById('heSave');
    if (btn) btn.click();
  }

  function hubDelete() {
    var heroId = _currentHeroId;
    if (!heroId) return;
    var hero = (typeof getHeroById === 'function') ? getHeroById(heroId) : null;
    var heroName = hero ? (hero.name || heroId) : heroId;
    if (!confirm('Delete hero "' + heroName + '"?')) return;

    fetch('/api/heroes/' + encodeURIComponent(heroId), { method: 'DELETE' })
      .then(function (r) { return r.json(); })
      .then(function () {
        window.HEROES = (window.HEROES || []).filter(function (h) { return h.id !== heroId; });
        window.dispatchEvent(new Event('heroesUpdated'));
        backToHeroGallery();
      })
      .catch(function () { alert('Failed to delete hero'); });
  }

  // --- Sub-view navigation ---

  function showFormSectionsForGroup(groups) {
    var form = document.getElementById('heroEditorForm');
    if (!form) return;
    var headers = form.querySelectorAll('[data-hub-group]');
    for (var i = 0; i < headers.length; i++) {
      var el = headers[i];
      var group = el.getAttribute('data-hub-group');
      var show = groups.indexOf(group) >= 0;

      // Show/hide the header
      el.style.display = show ? '' : 'none';

      // Show/hide the following content section
      var next = el.nextElementSibling;
      if (next && (next.classList.contains('dev-section-content') || next.id === 'heGunFields')) {
        next.style.display = show ? '' : 'none';
      }

      // For wrapper divs like #heScopeSection
      if (el.tagName === 'DIV' && el.id) {
        el.style.display = show ? '' : 'none';
      }
    }

    // Also show/hide the save/apply actions at bottom of form based on subview
    var formActions = form.querySelectorAll('.dev-actions');
    for (var j = 0; j < formActions.length; j++) {
      formActions[j].style.display = 'none';
    }
  }

  function openWeaponSubview() {
    syncHubFieldsToForm();
    _currentSubview = 'weapon';

    var hubView = document.getElementById('heroHubView');
    var editorView = document.getElementById('heroEditorView');
    var abilitySubview = document.getElementById('heroAbilitySubview');
    var editorTitle = document.getElementById('heroEditorTitle');
    var panel = document.getElementById('panelHeroEditor');

    // Hide hub, return to panel
    if (hubView) {
      hubView.classList.add('hidden');
      hubView.classList.remove('viewport-mode');
      if (panel) panel.appendChild(hubView);
    }
    if (abilitySubview) abilitySubview.classList.add('hidden');

    // Show weapon + melee form sections (melee-only heroes need the melee group visible)
    showFormSectionsForGroup(['weapon', 'melee']);
    toggleMeleeOnlyFields();

    // Auto-expand any collapsed section headers so fields are immediately visible
    var wepHeaders = document.querySelectorAll('#heroEditorForm .dev-section-header');
    wepHeaders.forEach(function (h) {
      var c = h.nextElementSibling;
      if (h.style.display !== 'none') {
        h.classList.remove('collapsed');
        if (c && c.classList.contains('dev-section-content')) c.classList.remove('collapsed');
      }
    });

    // Hide editor list (hero select dropdown) and form action buttons
    var editorList = document.getElementById('heroEditorList');
    if (editorList) editorList.style.display = 'none';
    if (editorTitle) editorTitle.style.display = 'none';

    // Move editor view to viewport for full-scene display
    var viewport = document.getElementById('devViewport');
    if (editorView && viewport) {
      editorView.classList.remove('hidden');
      editorView.classList.add('viewport-mode');
      viewport.appendChild(editorView);
    }

    // No sidebar, no 3D preview, no right panel, no toolbar
    var sidebar = document.getElementById('devSidebar');
    if (sidebar) sidebar.classList.remove('expanded');

    var rightPanel = document.getElementById('devRightPanel');
    if (rightPanel) rightPanel.classList.add('hidden');
    var rightExpandTab = document.getElementById('devRightPanelExpand');
    if (rightExpandTab) rightExpandTab.classList.add('hidden');
    var heToolbar = document.getElementById('heViewportToolbar');
    if (heToolbar) heToolbar.classList.add('hidden');

    // Update back button
    updateBackButton('hub');
  }

  function openAbilitySubview(index) {
    syncHubFieldsToForm();
    _currentSubview = 'ability';
    _currentAbilityIndex = index;

    // Hide hub (return to panel)
    var hubView = document.getElementById('heroHubView');
    var panel = document.getElementById('panelHeroEditor');
    if (hubView) {
      hubView.classList.add('hidden');
      hubView.classList.remove('viewport-mode');
      if (panel) panel.appendChild(hubView);
    }

    // Don't show editorView — ability subview goes directly to viewport
    var editorView = document.getElementById('heroEditorView');
    if (editorView) editorView.classList.add('hidden');

    // Show ability subview in viewport
    var abilitySubview = document.getElementById('heroAbilitySubview');
    var viewport = document.getElementById('devViewport');
    if (abilitySubview && viewport) {
      viewport.appendChild(abilitySubview);
      abilitySubview.classList.remove('hidden');
      abilitySubview.classList.add('viewport-mode');
    }

    // No sidebar expansion, no right panel, no toolbar, no 3D preview
    var rightPanel = document.getElementById('devRightPanel');
    if (rightPanel) rightPanel.classList.add('hidden');
    var rightExpandTab = document.getElementById('devRightPanelExpand');
    if (rightExpandTab) rightExpandTab.classList.add('hidden');
    var heToolbar = document.getElementById('heViewportToolbar');
    if (heToolbar) heToolbar.classList.add('hidden');

    // Build ability detail content
    renderAbilitySubviewContent(index);
  }

  function renderAbilitySubviewContent(index) {
    var container = document.getElementById('heroAbilitySubviewContent');
    if (!container) return;

    var ab = _stashedAbilities[index];
    if (!ab) { container.innerHTML = '<div style="color:#888;">Ability not found.</div>'; return; }

    var keyLabel = _abilityKeyLabels[ab.key] || ab.key || '?';

    var html = '';

    // Back button
    html += '<div class="hero-hub-header">';
    html += '<button class="gallery-back-btn" id="abilityBackToHub">&larr; Back to Hub</button>';
    html += '</div>';

    // Header with icon + name
    html += '<div class="hero-ability-detail">';
    html += '<div class="hero-ability-detail-header">';
    var currentIcon = ab.icon || '';
    var autoIcon = ab.id || '';
    var iconSrc = '';
    if (currentIcon && window.ABILITY_ICONS && window.ABILITY_ICONS[currentIcon]) {
      iconSrc = 'data:image/svg+xml,' + encodeURIComponent(window.ABILITY_ICONS[currentIcon]);
    } else if (!currentIcon && window.ABILITY_ICONS && window.ABILITY_ICONS[autoIcon]) {
      iconSrc = 'data:image/svg+xml,' + encodeURIComponent(window.ABILITY_ICONS[autoIcon]);
    }
    if (iconSrc) {
      html += '<img class="hero-ability-detail-icon-preview" src="' + iconSrc + '" alt="">';
    }
    html += '<span class="hero-ability-detail-name">' + escapeHtml(ab.name || ab.id || 'Unnamed') + '</span>';
    html += '<span class="hero-ability-detail-key-badge">' + escapeHtml(keyLabel) + '</span>';
    html += '</div>';

    // Core fields
    html += '<div class="ability-edit-section">';
    html += '<div class="ability-edit-section-title">GENERAL</div>';
    html += '<div class="ability-edit-field"><label>Name</label><input type="text" id="abEditName" value="' + escapeAttr(ab.name || '') + '"></div>';
    html += '<div class="ability-edit-field"><label>ID</label><input type="text" id="abEditId" value="' + escapeAttr(ab.id || '') + '"></div>';
    html += '<div class="ability-edit-field"><label>Key Binding</label>';
    html += '<select id="abEditKey">';
    var keyOpts = [
      { value: 'ability1', label: 'Q (ability1)' },
      { value: 'ability2', label: 'E (ability2)' },
      { value: 'ability3', label: 'F (ability3)' },
      { value: 'ability4', label: 'C (ability4)' },
      { value: 'secondaryDown', label: 'RMB (secondaryDown)' }
    ];
    for (var ki = 0; ki < keyOpts.length; ki++) {
      html += '<option value="' + keyOpts[ki].value + '"' + (ab.key === keyOpts[ki].value ? ' selected' : '') + '>' + keyOpts[ki].label + '</option>';
    }
    html += '</select></div>';
    html += '<div class="ability-edit-field"><label>Cooldown (ms)</label><input type="number" id="abEditCooldown" value="' + (ab.cooldownMs || 0) + '" min="0" step="100"></div>';
    html += '<div class="ability-edit-field"><label>Duration (ms)</label><input type="number" id="abEditDuration" value="' + (ab.duration || 0) + '" min="0" step="100"></div>';
    html += '<div class="ability-edit-field"><label>Max Charges</label><input type="number" id="abEditMaxCharges" value="' + (ab.maxCharges || 0) + '" min="0" step="1"></div>';
    html += '</div>';

    // Icon selector
    html += '<div class="ability-edit-section">';
    html += '<div class="ability-edit-section-title">ICON</div>';
    var iconKeys = window.ABILITY_ICONS ? Object.keys(window.ABILITY_ICONS) : [];
    html += '<div class="ability-edit-field"><label>Icon</label>';
    html += '<select id="abEditIcon">';
    html += '<option value=""' + (currentIcon === '' ? ' selected' : '') + '>(auto)</option>';
    for (var ik = 0; ik < iconKeys.length; ik++) {
      html += '<option value="' + iconKeys[ik] + '"' + (currentIcon === iconKeys[ik] ? ' selected' : '') + '>' + iconKeys[ik] + '</option>';
    }
    html += '</select></div>';
    html += '</div>';

    // Params (each as an editable field)
    html += '<div class="ability-edit-section">';
    html += '<div class="ability-edit-section-title">PARAMS</div>';
    var params = ab.params || {};
    var paramKeys = Object.keys(params);
    for (var pi = 0; pi < paramKeys.length; pi++) {
      var pk = paramKeys[pi];
      var pv = params[pk];
      var inputType = (typeof pv === 'boolean') ? 'checkbox' : (typeof pv === 'number') ? 'number' : 'text';

      html += '<div class="ability-param-row" data-param-key="' + escapeAttr(pk) + '">';
      html += '<label>' + escapeHtml(pk) + '</label>';
      if (inputType === 'checkbox') {
        html += '<input type="checkbox" class="ab-param-input" data-param-key="' + escapeAttr(pk) + '"' + (pv ? ' checked' : '') + '>';
      } else {
        html += '<input type="' + inputType + '" class="ab-param-input" data-param-key="' + escapeAttr(pk) + '" value="' + escapeAttr(String(pv)) + '"' + (inputType === 'number' ? ' step="any"' : '') + '>';
      }
      html += '<button class="ability-param-remove" data-param-key="' + escapeAttr(pk) + '" title="Remove param">&times;</button>';
      html += '</div>';
    }
    // Add param row
    html += '<div class="ability-add-param-row">';
    html += '<input type="text" id="abNewParamKey" placeholder="paramName">';
    html += '<input type="text" id="abNewParamValue" placeholder="value">';
    html += '<button id="abAddParam">+ Add</button>';
    html += '</div>';
    html += '</div>';

    html += '</div>'; // /.hero-ability-detail

    container.innerHTML = html;

    // Wire back button
    var backBtn = document.getElementById('abilityBackToHub');
    if (backBtn) backBtn.addEventListener('click', function () { backToHub(); });

    // Wire core field changes — update _stashedAbilities on input
    wireAbilityField('abEditName', 'name', 'text', index);
    wireAbilityField('abEditId', 'id', 'text', index);
    wireAbilityField('abEditCooldown', 'cooldownMs', 'int', index);
    wireAbilityField('abEditDuration', 'duration', 'int', index);
    wireAbilityField('abEditMaxCharges', 'maxCharges', 'int', index);

    var keySelect = document.getElementById('abEditKey');
    if (keySelect) {
      keySelect.addEventListener('change', function () {
        _stashedAbilities[index].key = this.value;
      });
    }

    // Wire icon selector
    var iconSelect = document.getElementById('abEditIcon');
    if (iconSelect) {
      iconSelect.addEventListener('change', function () {
        if (this.value) {
          _stashedAbilities[index].icon = this.value;
        } else {
          delete _stashedAbilities[index].icon;
        }
        renderAbilitySubviewContent(index);
      });
    }

    // Wire param inputs
    var paramInputs = container.querySelectorAll('.ab-param-input');
    for (var pi2 = 0; pi2 < paramInputs.length; pi2++) {
      paramInputs[pi2].addEventListener('change', function () {
        var key = this.getAttribute('data-param-key');
        if (!_stashedAbilities[index].params) _stashedAbilities[index].params = {};
        if (this.type === 'checkbox') {
          _stashedAbilities[index].params[key] = this.checked;
        } else if (this.type === 'number') {
          _stashedAbilities[index].params[key] = parseFloat(this.value) || 0;
        } else {
          _stashedAbilities[index].params[key] = this.value;
        }
      });
    }

    // Wire param remove buttons
    var removeButtons = container.querySelectorAll('.ability-param-remove');
    for (var ri = 0; ri < removeButtons.length; ri++) {
      removeButtons[ri].addEventListener('click', function () {
        var key = this.getAttribute('data-param-key');
        if (_stashedAbilities[index].params) {
          delete _stashedAbilities[index].params[key];
        }
        renderAbilitySubviewContent(index);
      });
    }

    // Wire add param
    var addParamBtn = document.getElementById('abAddParam');
    if (addParamBtn) {
      addParamBtn.addEventListener('click', function () {
        var keyEl = document.getElementById('abNewParamKey');
        var valEl = document.getElementById('abNewParamValue');
        if (!keyEl || !keyEl.value.trim()) return;
        if (!_stashedAbilities[index].params) _stashedAbilities[index].params = {};
        var newVal = valEl ? valEl.value : '';
        // Auto-detect type
        if (newVal === 'true') newVal = true;
        else if (newVal === 'false') newVal = false;
        else if (newVal !== '' && !isNaN(Number(newVal))) newVal = Number(newVal);
        _stashedAbilities[index].params[keyEl.value.trim()] = newVal;
        renderAbilitySubviewContent(index);
      });
    }
  }

  function wireAbilityField(elementId, prop, type, index) {
    var el = document.getElementById(elementId);
    if (!el) return;
    el.addEventListener('change', function () {
      if (type === 'int') {
        _stashedAbilities[index][prop] = parseInt(this.value) || 0;
      } else if (type === 'float') {
        _stashedAbilities[index][prop] = parseFloat(this.value) || 0;
      } else {
        _stashedAbilities[index][prop] = this.value;
      }
    });
  }

  // --- Passive sub-view ---

  var _currentPassiveIndex = -1;

  function openPassiveSubview(index) {
    syncHubFieldsToForm();
    _currentSubview = 'passive';
    _currentPassiveIndex = index;

    // Hide hub (return to panel)
    var hubView = document.getElementById('heroHubView');
    var panel = document.getElementById('panelHeroEditor');
    if (hubView) {
      hubView.classList.add('hidden');
      hubView.classList.remove('viewport-mode');
      if (panel) panel.appendChild(hubView);
    }

    // Don't show editorView — passive subview goes directly to viewport
    var editorView = document.getElementById('heroEditorView');
    if (editorView) editorView.classList.add('hidden');

    // Reuse the ability subview container for passives (same viewport slot)
    var abilitySubview = document.getElementById('heroAbilitySubview');
    var viewport = document.getElementById('devViewport');
    if (abilitySubview && viewport) {
      viewport.appendChild(abilitySubview);
      abilitySubview.classList.remove('hidden');
      abilitySubview.classList.add('viewport-mode');
    }

    // No sidebar expansion, no right panel, no toolbar
    var rightPanel = document.getElementById('devRightPanel');
    if (rightPanel) rightPanel.classList.add('hidden');
    var rightExpandTab = document.getElementById('devRightPanelExpand');
    if (rightExpandTab) rightExpandTab.classList.add('hidden');
    var heToolbar = document.getElementById('heViewportToolbar');
    if (heToolbar) heToolbar.classList.add('hidden');

    renderPassiveSubviewContent(index);
  }

  function renderPassiveSubviewContent(index) {
    var container = document.getElementById('heroAbilitySubviewContent');
    if (!container) return;

    var passive = _stashedPassives[index];
    if (!passive) { container.innerHTML = '<div style="color:#888;">Passive not found.</div>'; return; }

    var displayName = (passive.id || 'unknown').replace(/([A-Z])/g, ' $1').replace(/^./, function (c) { return c.toUpperCase(); });

    var html = '';

    // Back button
    html += '<div class="hero-hub-header">';
    html += '<button class="gallery-back-btn" id="passiveBackToHub">&larr; Back to Hub</button>';
    html += '</div>';

    html += '<div class="hero-ability-detail">';

    // Header
    html += '<div class="hero-ability-detail-header">';
    html += '<span class="hero-ability-detail-name">' + escapeHtml(displayName) + '</span>';
    html += '<span class="hero-ability-detail-key-badge">Passive</span>';
    html += '</div>';

    // Core field: ID
    html += '<div class="ability-edit-section">';
    html += '<div class="ability-edit-section-title">GENERAL</div>';
    html += '<div class="ability-edit-field"><label>ID</label><input type="text" id="passiveEditId" value="' + escapeAttr(passive.id || '') + '"></div>';
    html += '</div>';

    // Mana config section (shown when passive is manaRegen, or when hero has mana config)
    if (passive.id === 'manaRegen' || _stashedMana) {
      var mana = _stashedMana || { maxMana: 100, regenRate: 10, regenDelay: 2000 };
      // Initialize stash if not present
      if (!_stashedMana) _stashedMana = { maxMana: mana.maxMana, regenRate: mana.regenRate, regenDelay: mana.regenDelay };

      html += '<div class="ability-edit-section">';
      html += '<div class="ability-edit-section-title">MANA CONFIG</div>';
      html += '<div class="ability-edit-field"><label>Max Mana</label><input type="number" id="passiveManaMax" value="' + mana.maxMana + '" min="1" step="1"></div>';
      html += '<div class="ability-edit-field"><label>Regen Rate</label><input type="number" id="passiveManaRegen" value="' + mana.regenRate + '" min="0" step="1"></div>';
      html += '<div class="ability-edit-field"><label>Regen Delay (ms)</label><input type="number" id="passiveManaDelay" value="' + mana.regenDelay + '" min="0" step="100"></div>';
      html += '</div>';
    }

    // Params (editable, same pattern as abilities)
    html += '<div class="ability-edit-section">';
    html += '<div class="ability-edit-section-title">PARAMS</div>';
    var params = passive.params || {};
    var paramKeys = Object.keys(params);
    if (paramKeys.length === 0) {
      html += '<div style="color:#666;font-size:12px;margin-bottom:8px;">No params yet. Add params below to configure this passive.</div>';
    }
    for (var pi = 0; pi < paramKeys.length; pi++) {
      var pk = paramKeys[pi];
      var pv = params[pk];
      var inputType = (typeof pv === 'boolean') ? 'checkbox' : (typeof pv === 'number') ? 'number' : 'text';

      html += '<div class="ability-param-row" data-param-key="' + escapeAttr(pk) + '">';
      html += '<label>' + escapeHtml(pk) + '</label>';
      if (inputType === 'checkbox') {
        html += '<input type="checkbox" class="passive-param-input" data-param-key="' + escapeAttr(pk) + '"' + (pv ? ' checked' : '') + '>';
      } else {
        html += '<input type="' + inputType + '" class="passive-param-input" data-param-key="' + escapeAttr(pk) + '" value="' + escapeAttr(String(pv)) + '"' + (inputType === 'number' ? ' step="any"' : '') + '>';
      }
      html += '<button class="ability-param-remove passive-param-remove" data-param-key="' + escapeAttr(pk) + '" title="Remove param">&times;</button>';
      html += '</div>';
    }
    // Add param row
    html += '<div class="ability-add-param-row">';
    html += '<input type="text" id="passiveNewParamKey" placeholder="paramName">';
    html += '<input type="text" id="passiveNewParamValue" placeholder="value">';
    html += '<button id="passiveAddParam">+ Add</button>';
    html += '</div>';
    html += '</div>';

    html += '</div>'; // /.hero-ability-detail

    container.innerHTML = html;

    // Wire back button
    var backBtn = document.getElementById('passiveBackToHub');
    if (backBtn) backBtn.addEventListener('click', function () { backToHub(); });

    // Wire ID field
    var idEl = document.getElementById('passiveEditId');
    if (idEl) {
      idEl.addEventListener('change', function () {
        _stashedPassives[index].id = this.value;
      });
    }

    // Wire mana config fields
    var manaMaxEl = document.getElementById('passiveManaMax');
    var manaRegenEl = document.getElementById('passiveManaRegen');
    var manaDelayEl = document.getElementById('passiveManaDelay');
    if (manaMaxEl) {
      manaMaxEl.addEventListener('change', function () {
        if (!_stashedMana) _stashedMana = { maxMana: 100, regenRate: 10, regenDelay: 2000 };
        _stashedMana.maxMana = parseInt(this.value) || 100;
      });
    }
    if (manaRegenEl) {
      manaRegenEl.addEventListener('change', function () {
        if (!_stashedMana) _stashedMana = { maxMana: 100, regenRate: 10, regenDelay: 2000 };
        _stashedMana.regenRate = parseInt(this.value) || 10;
      });
    }
    if (manaDelayEl) {
      manaDelayEl.addEventListener('change', function () {
        if (!_stashedMana) _stashedMana = { maxMana: 100, regenRate: 10, regenDelay: 2000 };
        _stashedMana.regenDelay = parseInt(this.value) || 2000;
      });
    }

    // Wire param inputs
    var paramInputs = container.querySelectorAll('.passive-param-input');
    for (var pi2 = 0; pi2 < paramInputs.length; pi2++) {
      paramInputs[pi2].addEventListener('change', function () {
        var key = this.getAttribute('data-param-key');
        if (!_stashedPassives[index].params) _stashedPassives[index].params = {};
        if (this.type === 'checkbox') {
          _stashedPassives[index].params[key] = this.checked;
        } else if (this.type === 'number') {
          _stashedPassives[index].params[key] = parseFloat(this.value) || 0;
        } else {
          _stashedPassives[index].params[key] = this.value;
        }
      });
    }

    // Wire param remove buttons
    var removeButtons = container.querySelectorAll('.passive-param-remove');
    for (var ri = 0; ri < removeButtons.length; ri++) {
      removeButtons[ri].addEventListener('click', function () {
        var key = this.getAttribute('data-param-key');
        if (_stashedPassives[index].params) {
          delete _stashedPassives[index].params[key];
        }
        renderPassiveSubviewContent(index);
      });
    }

    // Wire add param
    var addParamBtn = document.getElementById('passiveAddParam');
    if (addParamBtn) {
      addParamBtn.addEventListener('click', function () {
        var keyEl = document.getElementById('passiveNewParamKey');
        var valEl = document.getElementById('passiveNewParamValue');
        if (!keyEl || !keyEl.value.trim()) return;
        if (!_stashedPassives[index].params) _stashedPassives[index].params = {};
        var newVal = valEl ? valEl.value : '';
        // Auto-detect type
        if (newVal === 'true') newVal = true;
        else if (newVal === 'false') newVal = false;
        else if (newVal !== '' && !isNaN(Number(newVal))) newVal = Number(newVal);
        _stashedPassives[index].params[keyEl.value.trim()] = newVal;
        renderPassiveSubviewContent(index);
      });
    }
  }

  // ========================
  // WEAPON MODIFIER SUBVIEW
  // ========================

  function openWeaponModifierSubview(index) {
    syncHubFieldsToForm();
    _currentSubview = 'weaponModifier';

    // Hide hub (return to panel)
    var hubView = document.getElementById('heroHubView');
    var panel = document.getElementById('panelHeroEditor');
    if (hubView) {
      hubView.classList.add('hidden');
      hubView.classList.remove('viewport-mode');
      if (panel) panel.appendChild(hubView);
    }

    // Don't show editorView — modifier subview goes directly to viewport
    var editorView = document.getElementById('heroEditorView');
    if (editorView) editorView.classList.add('hidden');

    // Reuse the ability subview container
    var abilitySubview = document.getElementById('heroAbilitySubview');
    var viewport = document.getElementById('devViewport');
    if (abilitySubview && viewport) {
      viewport.appendChild(abilitySubview);
      abilitySubview.classList.remove('hidden');
      abilitySubview.classList.add('viewport-mode');
    }

    // No sidebar expansion, no right panel, no toolbar
    var rightPanel = document.getElementById('devRightPanel');
    if (rightPanel) rightPanel.classList.add('hidden');
    var rightExpandTab = document.getElementById('devRightPanelExpand');
    if (rightExpandTab) rightExpandTab.classList.add('hidden');
    var heToolbar = document.getElementById('heViewportToolbar');
    if (heToolbar) heToolbar.classList.add('hidden');

    renderWeaponModifierSubviewContent(index);
  }

  function renderWeaponModifierSubviewContent(index) {
    var container = document.getElementById('heroAbilitySubviewContent');
    if (!container) return;

    var mod = _stashedWeaponModifiers[index];
    if (!mod) { container.innerHTML = '<div style="color:#888;">Modifier not found.</div>'; return; }

    var meta = _weaponModifierMeta[mod.id] || { name: mod.id, params: [] };

    var html = '';

    // Back button
    html += '<div class="hero-hub-header">';
    html += '<button class="gallery-back-btn" id="wmodBackToHub">&larr; Back to Hub</button>';
    html += '</div>';

    html += '<div class="hero-ability-detail">';

    // Header
    html += '<div class="hero-ability-detail-header">';
    html += '<span class="hero-ability-detail-name">' + escapeHtml(meta.name) + '</span>';
    html += '<span class="hero-ability-detail-key-badge" style="background:#2a1a3e;color:#c4a;">Modifier</span>';
    html += '</div>';

    // Params section
    if (meta.params.length > 0) {
      html += '<div class="ability-edit-section">';
      html += '<div class="ability-edit-section-title">PARAMS</div>';
      if (!mod.params) mod.params = {};
      for (var pi = 0; pi < meta.params.length; pi++) {
        var pk = meta.params[pi];
        var pv = mod.params[pk];
        if (pv === undefined) {
          // Use default if available
          var defs = _weaponModifierDefaults[mod.id];
          pv = defs ? (defs[pk] !== undefined ? defs[pk] : 0) : 0;
          mod.params[pk] = pv;
        }
        html += '<div class="ability-param-row">';
        html += '<label>' + escapeHtml(pk) + '</label>';
        if (typeof pv === 'boolean') {
          html += '<input type="checkbox" class="wmod-param-bool" data-param-key="' + escapeAttr(pk) + '"' + (pv ? ' checked' : '') + '>';
        } else {
          html += '<input type="number" class="wmod-param-input" data-param-key="' + escapeAttr(pk) + '" value="' + escapeAttr(String(pv)) + '" step="any">';
        }
        html += '</div>';
      }
      html += '</div>';
    } else {
      html += '<div class="ability-edit-section">';
      html += '<div style="color:#666;font-size:12px;">This modifier has no configurable parameters.</div>';
      html += '</div>';
    }

    // Remove button
    html += '<div style="margin-top:20px;">';
    html += '<button class="dev-btn-danger" id="wmodRemoveBtn" style="width:100%;">Remove Modifier</button>';
    html += '</div>';

    html += '</div>'; // /.hero-ability-detail

    container.innerHTML = html;

    // Wire back button
    var backBtn = document.getElementById('wmodBackToHub');
    if (backBtn) backBtn.addEventListener('click', function () { backToHub(); });

    // Wire param inputs (number)
    var paramInputs = container.querySelectorAll('.wmod-param-input');
    for (var pi2 = 0; pi2 < paramInputs.length; pi2++) {
      paramInputs[pi2].addEventListener('change', function () {
        var key = this.getAttribute('data-param-key');
        if (!_stashedWeaponModifiers[index]) return;
        if (!_stashedWeaponModifiers[index].params) _stashedWeaponModifiers[index].params = {};
        _stashedWeaponModifiers[index].params[key] = parseFloat(this.value) || 0;
      });
    }

    // Wire param inputs (boolean checkbox)
    var paramBools = container.querySelectorAll('.wmod-param-bool');
    for (var pb = 0; pb < paramBools.length; pb++) {
      paramBools[pb].addEventListener('change', function () {
        var key = this.getAttribute('data-param-key');
        if (!_stashedWeaponModifiers[index]) return;
        if (!_stashedWeaponModifiers[index].params) _stashedWeaponModifiers[index].params = {};
        _stashedWeaponModifiers[index].params[key] = this.checked;
      });
    }

    // Wire remove button
    var removeBtn = document.getElementById('wmodRemoveBtn');
    if (removeBtn) {
      removeBtn.addEventListener('click', function () {
        _stashedWeaponModifiers.splice(index, 1);
        toggleMeleeOnlyFields();
        backToHub();
      });
    }
  }

  function openModelSubview() {
    syncHubFieldsToForm();
    _currentSubview = 'model';

    var hubView = document.getElementById('heroHubView');
    var editorView = document.getElementById('heroEditorView');
    var abilitySubview = document.getElementById('heroAbilitySubview');
    var editorTitle = document.getElementById('heroEditorTitle');

    if (hubView) {
      hubView.classList.add('hidden');
      hubView.classList.remove('viewport-mode');
      var panel = document.getElementById('panelHeroEditor');
      if (panel) panel.appendChild(hubView);
    }
    if (editorView) editorView.classList.remove('hidden');
    if (abilitySubview) abilitySubview.classList.add('hidden');
    if (editorTitle) editorTitle.textContent = 'Character Model';

    // Show only identity+stats form sections (for reference)
    showFormSectionsForGroup(['identity', 'stats']);

    var editorList = document.getElementById('heroEditorList');
    if (editorList) editorList.style.display = 'none';

    // Expand sidebar, show 3D preview, show right panel + toolbar (full 3D editing)
    var sidebar = document.getElementById('devSidebar');
    if (sidebar) sidebar.classList.add('expanded');

    var heroContainer = document.getElementById('heroPreviewContainer');
    var viewport = document.getElementById('devViewport');
    if (heroContainer && viewport) {
      viewport.appendChild(heroContainer);
      heroContainer.classList.add('viewport-mode');
      setTimeout(function () {
        if (typeof window._resizeHeroEditorPreview === 'function') {
          window._resizeHeroEditorPreview();
        }
      }, 50);
    }

    var rightPanel = document.getElementById('devRightPanel');
    var rightExpandTab = document.getElementById('devRightPanelExpand');
    if (rightPanel) {
      rightPanel.classList.remove('hidden');
      if (rightExpandTab) rightExpandTab.classList.toggle('hidden', !rightPanel.classList.contains('collapsed'));
    }
    var heToolbar = document.getElementById('heViewportToolbar');
    if (heToolbar) heToolbar.classList.remove('hidden');

    // Apply view mode (sets correct right panel content)
    if (typeof window._applyHeroViewMode === 'function') {
      window._applyHeroViewMode();
    }

    updateBackButton('hub');
    updateHeroPreview();
  }

  function backToHub() {
    // Sync form changes back
    _currentSubview = null;
    _currentAbilityIndex = -1;
    _currentPassiveIndex = -1;

    var editorView = document.getElementById('heroEditorView');
    var abilitySubview = document.getElementById('heroAbilitySubview');
    var editorTitle = document.getElementById('heroEditorTitle');

    // Restore hidden form/editorList
    var form = document.getElementById('heroEditorForm');
    if (form) form.style.display = '';
    if (editorTitle) { editorTitle.style.display = ''; editorTitle.textContent = 'Hero Editor'; }
    var editorList = document.getElementById('heroEditorList');
    if (editorList) editorList.style.display = '';

    // Restore all form section visibility
    var headers = form ? form.querySelectorAll('[data-hub-group]') : [];
    for (var i = 0; i < headers.length; i++) {
      headers[i].style.display = '';
      var next = headers[i].nextElementSibling;
      if (next && (next.classList.contains('dev-section-content') || next.id === 'heGunFields')) {
        next.style.display = '';
      }
      if (headers[i].tagName === 'DIV' && headers[i].id) {
        headers[i].style.display = '';
      }
    }
    // Restore form action buttons
    if (form) {
      var formActions = form.querySelectorAll('.dev-actions');
      for (var j = 0; j < formActions.length; j++) {
        formActions[j].style.display = '';
      }
    }

    // Return editor view from viewport to panel (weapon subview case)
    var heroPanel = document.getElementById('panelHeroEditor');
    if (editorView && editorView.classList.contains('viewport-mode')) {
      editorView.classList.remove('viewport-mode');
      if (heroPanel) heroPanel.appendChild(editorView);
    }
    if (editorView) editorView.classList.add('hidden');

    // Return ability subview from viewport to panel
    if (abilitySubview) {
      abilitySubview.classList.add('hidden');
      abilitySubview.classList.remove('viewport-mode');
      if (heroPanel) heroPanel.appendChild(abilitySubview);
    }

    // Collapse editor layout
    var heroContainer = document.getElementById('heroPreviewContainer');
    if (heroContainer && heroPanel && heroContainer.classList.contains('viewport-mode')) {
      heroContainer.classList.remove('viewport-mode');
      heroPanel.appendChild(heroContainer);
    }

    var sidebar = document.getElementById('devSidebar');
    if (sidebar) sidebar.classList.remove('expanded');

    var rightPanel = document.getElementById('devRightPanel');
    if (rightPanel) rightPanel.classList.add('hidden');
    var rightExpandTab = document.getElementById('devRightPanelExpand');
    if (rightExpandTab) rightExpandTab.classList.add('hidden');
    var heToolbar = document.getElementById('heViewportToolbar');
    if (heToolbar) heToolbar.classList.add('hidden');

    // Show hub WITHOUT reloading hero data from disk — preserve in-flight edits
    returnToHub();

    if (typeof resizeRenderer === 'function') setTimeout(resizeRenderer, 50);
  }

  // Like showHeroHub but skips setFormFromHeroConfig — keeps stashed edits intact
  function returnToHub() {
    _currentSubview = null;
    _currentAbilityIndex = -1;
    _currentPassiveIndex = -1;

    var galleryView = document.getElementById('heroGalleryView');
    var hubView = document.getElementById('heroHubView');
    var editorView = document.getElementById('heroEditorView');

    var panel = document.getElementById('panelHeroEditor');
    if (galleryView && panel) {
      panel.insertBefore(galleryView, panel.firstChild);
      galleryView.classList.remove('viewport-mode');
    }
    if (galleryView) galleryView.classList.add('hidden');
    if (editorView) editorView.classList.add('hidden');
    if (hubView) hubView.classList.remove('hidden');

    var viewport = document.getElementById('devViewport');
    if (hubView && viewport) {
      viewport.appendChild(hubView);
      hubView.classList.add('viewport-mode');
    }

    renderHeroHub();
  }

  function updateBackButton(target) {
    var btn = document.getElementById('heroBackToGallery');
    if (!btn) return;
    if (target === 'hub') {
      btn.innerHTML = '&larr; Back to Hub';
    } else {
      btn.innerHTML = '&larr; Back to Heroes';
    }
  }

  // ========================
  // HERO GALLERY
  // ========================

  function showHeroGallery() {
    var galleryView = document.getElementById('heroGalleryView');
    var editorView = document.getElementById('heroEditorView');
    if (galleryView) galleryView.classList.remove('hidden');
    if (editorView) editorView.classList.add('hidden');

    // Move gallery to viewport for full-size display
    var viewport = document.getElementById('devViewport');
    if (galleryView && viewport) {
      viewport.appendChild(galleryView);
      galleryView.classList.add('viewport-mode');
    }

    populateHeroGallery();
  }

  function populateHeroGallery() {
    var grid = document.getElementById('heroGalleryGrid');
    if (!grid) return;
    grid.innerHTML = '';

    // Global Baseline card — always first
    var bl = window.HERO_BASELINE || { walkSpeed: 4.5, sprintSpeed: 8.5, jumpVelocity: 8.5, sprintStamina: 100, staminaDrain: 10, staminaRegen: 15, staminaRegenDelay: 0, healthRegen: 10, healthRegenDelay: 5 };
    var globalCard = document.createElement('div');
    globalCard.className = 'gallery-card gallery-card-global';

    var globalColorBar = document.createElement('div');
    globalColorBar.className = 'gallery-card-color gallery-card-color-global';
    globalCard.appendChild(globalColorBar);

    var globalBody = document.createElement('div');
    globalBody.className = 'gallery-card-body';

    var globalName = document.createElement('div');
    globalName.className = 'gallery-card-name';
    globalName.innerHTML = '&#9881; Global Baseline';
    globalBody.appendChild(globalName);

    var globalDesc = document.createElement('div');
    globalDesc.className = 'gallery-card-desc';
    globalDesc.textContent = 'Default movement stats for all heroes';
    globalBody.appendChild(globalDesc);

    var globalMeta = document.createElement('div');
    globalMeta.className = 'gallery-card-meta';
    var fields = [
      { label: 'Walk', val: bl.walkSpeed },
      { label: 'Sprint', val: bl.sprintSpeed },
      { label: 'Jump', val: bl.jumpVelocity }
    ];
    fields.forEach(function (f) {
      var badge = document.createElement('span');
      badge.className = 'gallery-badge';
      badge.textContent = f.label + ': ' + f.val;
      globalMeta.appendChild(badge);
    });
    globalBody.appendChild(globalMeta);
    globalCard.appendChild(globalBody);

    globalCard.addEventListener('click', function () {
      openGlobalBaselineEditor();
    });
    grid.appendChild(globalCard);

    var heroes = window.HEROES || [];
    if (heroes.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'gallery-empty';
      empty.textContent = 'No heroes yet. Click "Create New Hero" to get started.';
      grid.appendChild(empty);
      return;
    }

    heroes.forEach(function (hero) {
      var card = document.createElement('div');
      card.className = 'gallery-card';
      card.setAttribute('data-hero-id', hero.id);

      var colorBar = document.createElement('div');
      colorBar.className = 'gallery-card-color';
      colorBar.style.background = hero.color || '#66ffcc';
      card.appendChild(colorBar);

      var body = document.createElement('div');
      body.className = 'gallery-card-body';

      var nameEl = document.createElement('div');
      nameEl.className = 'gallery-card-name';
      nameEl.textContent = hero.name || hero.id;
      body.appendChild(nameEl);

      if (hero.description) {
        var descEl = document.createElement('div');
        descEl.className = 'gallery-card-desc';
        descEl.textContent = hero.description;
        body.appendChild(descEl);
      }

      // Meta badges
      var meta = document.createElement('div');
      meta.className = 'gallery-card-meta';

      var hpBadge = document.createElement('span');
      hpBadge.className = 'gallery-badge';
      hpBadge.textContent = (hero.maxHealth || 100) + ' HP';
      meta.appendChild(hpBadge);

      if (hero.weapon) {
        var wepBadge = document.createElement('span');
        wepBadge.className = 'gallery-badge';
        var _isMelee = hero.weapon.meleeOnly || hero.weapon.isMelee || (hero.weaponModifiers && hero.weaponModifiers.some(function(m) { return m.id === 'meleeOnly' || m.id === 'meleeWeapon'; }));
        wepBadge.textContent = _isMelee ? 'Melee' : 'Ranged';
        meta.appendChild(wepBadge);
      }

      body.appendChild(meta);
      card.appendChild(body);

      // Action buttons
      var actions = document.createElement('div');
      actions.className = 'gallery-card-actions';

      var renameBtn = document.createElement('button');
      renameBtn.className = 'gallery-action-btn';
      renameBtn.title = 'Rename';
      renameBtn.innerHTML = '&#9998;'; // pencil
      renameBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        startInlineRename(card, hero);
      });
      actions.appendChild(renameBtn);

      var deleteBtn = document.createElement('button');
      deleteBtn.className = 'gallery-action-btn gallery-delete-btn';
      deleteBtn.title = 'Delete';
      deleteBtn.innerHTML = '&#10005;'; // X
      deleteBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        deleteHeroFromGallery(hero.id, hero.name || hero.id);
      });
      actions.appendChild(deleteBtn);

      card.appendChild(actions);

      // Click card to open editor
      card.addEventListener('click', function () {
        openHeroEditor(hero.id);
      });

      grid.appendChild(card);
    });
  }

  function startInlineRename(card, hero) {
    var nameEl = card.querySelector('.gallery-card-name');
    if (!nameEl) return;
    var currentName = hero.name || hero.id;

    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'gallery-rename-input';
    input.value = currentName;
    nameEl.textContent = '';
    nameEl.appendChild(input);
    input.focus();
    input.select();

    function commit() {
      var newName = input.value.trim();
      if (!newName || newName === currentName) {
        nameEl.textContent = currentName;
        return;
      }
      renameHero(hero.id, newName).then(function () {
        hero.name = newName;
        nameEl.textContent = newName;
      }).catch(function () {
        nameEl.textContent = currentName;
      });
    }

    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { input.blur(); }
      if (e.key === 'Escape') { nameEl.textContent = currentName; }
    });
    input.addEventListener('blur', commit);
  }

  function renameHero(heroId, newName) {
    // Fetch hero, update name, save back
    return fetch('/api/heroes/' + encodeURIComponent(heroId))
      .then(function (r) { return r.json(); })
      .then(function (config) {
        config.name = newName;
        return fetch('/api/heroes/' + encodeURIComponent(heroId), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(config)
        });
      })
      .then(function (r) { return r.json(); })
      .then(function () {
        // Update in-memory
        var heroes = window.HEROES || [];
        for (var i = 0; i < heroes.length; i++) {
          if (heroes[i].id === heroId) {
            heroes[i].name = newName;
            break;
          }
        }
        window.dispatchEvent(new Event('heroesUpdated'));
      });
  }

  function deleteHeroFromGallery(heroId, heroName) {
    if (!confirm('Delete hero "' + heroName + '"?')) return;

    fetch('/api/heroes/' + encodeURIComponent(heroId), { method: 'DELETE' })
      .then(function (r) { return r.json(); })
      .then(function () {
        window.HEROES = (window.HEROES || []).filter(function (h) { return h.id !== heroId; });
        window.dispatchEvent(new Event('heroesUpdated'));
        populateHeroGallery();
      })
      .catch(function () { alert('Failed to delete hero'); });
  }

  // --- Global Baseline Editor ---
  function openGlobalBaselineEditor() {
    _currentHeroId = null;
    _currentSubview = null;

    var galleryView = document.getElementById('heroGalleryView');
    var hubView = document.getElementById('heroHubView');
    var editorView = document.getElementById('heroEditorView');

    // Move gallery back to panel
    var panel = document.getElementById('panelHeroEditor');
    if (galleryView && panel) {
      panel.insertBefore(galleryView, panel.firstChild);
      galleryView.classList.remove('viewport-mode');
    }
    if (galleryView) galleryView.classList.add('hidden');
    if (editorView) editorView.classList.add('hidden');
    if (hubView) hubView.classList.remove('hidden');

    // Move hub to viewport
    var viewport = document.getElementById('devViewport');
    if (hubView && viewport) {
      viewport.appendChild(hubView);
      hubView.classList.add('viewport-mode');
    }

    renderGlobalBaselineEditor();
  }

  function renderGlobalBaselineEditor() {
    var container = document.getElementById('heroHubContent');
    if (!container) return;

    var bl = window.HERO_BASELINE || { walkSpeed: 4.5, sprintSpeed: 8.5, jumpVelocity: 8.5, sprintStamina: 100, staminaDrain: 10, staminaRegen: 15, staminaRegenDelay: 0, healthRegen: 10, healthRegenDelay: 5 };
    var html = '';

    // Header
    html += '<div class="hero-hub-header">';
    html += '<button class="gallery-back-btn" id="globalBackToGallery">&larr; Back to Heroes</button>';
    html += '<div class="hero-hub-header-actions">';
    html += '<button class="dev-btn-primary" id="globalSave">Save Baseline</button>';
    html += '</div>';
    html += '</div>';

    // Title
    html += '<div class="hero-hub-identity">';
    html += '<div class="hero-hub-identity-row">';
    html += '<div style="font-size:28px;margin-right:12px;">&#9881;</div>';
    html += '<div class="hero-hub-name-input" style="font-size:20px;font-weight:bold;color:#fff;background:none;border:none;cursor:default;">Global Baseline</div>';
    html += '</div>';
    html += '<div style="color:#888;font-size:12px;margin-top:4px;">Default movement stats applied to all heroes. Individual heroes store deltas relative to these values.</div>';
    html += '</div>';

    // Baseline stats
    html += '<div class="hero-hub-section-title">BASELINE VALUES</div>';
    html += '<div class="hero-hub-stats">';
    var stats = [
      { label: 'Walk Speed', id: 'globalWalk', value: bl.walkSpeed, step: 0.1 },
      { label: 'Sprint Speed', id: 'globalSprint', value: bl.sprintSpeed, step: 0.1 },
      { label: 'Jump Velocity', id: 'globalJump', value: bl.jumpVelocity, step: 0.5 },
      { label: 'Sprint Stamina', id: 'globalStamina', value: bl.sprintStamina || 100, step: 1 },
      { label: 'Stamina Drain/s', id: 'globalStaminaDrain', value: bl.staminaDrain || 10, step: 0.5 },
      { label: 'Stamina Regen/s', id: 'globalStaminaRegen', value: bl.staminaRegen || 15, step: 0.5 },
      { label: 'Stam. Regen Delay (s)', id: 'globalStaminaRegenDelay', value: bl.staminaRegenDelay || 0, step: 0.1 },
      { label: 'Health Regen/s', id: 'globalHealthRegen', value: bl.healthRegen || 10, step: 0.5 },
      { label: 'Health Regen Delay (s)', id: 'globalHealthRegenDelay', value: bl.healthRegenDelay || 5, step: 0.1 }
    ];
    for (var i = 0; i < stats.length; i++) {
      var s = stats[i];
      html += '<div class="hero-hub-stat">';
      html += '<span class="hero-hub-stat-label">' + s.label + ':</span>';
      html += '<input type="number" class="hero-hub-stat-input" id="' + s.id + '" value="' + s.value + '" step="' + s.step + '">';
      html += '</div>';
    }
    html += '</div>';

    // Hero Impact Preview
    html += '<div class="hero-hub-section-title">HERO IMPACT PREVIEW</div>';
    html += '<div id="globalImpactPreview">';
    html += buildImpactPreview(bl);
    html += '</div>';

    container.innerHTML = html;

    // Wire events
    document.getElementById('globalBackToGallery').addEventListener('click', function () { backToHeroGallery(); });

    document.getElementById('globalSave').addEventListener('click', function () {
      var newBaseline = {
        _isGlobalBaseline: true,
        walkSpeed: parseFloat(document.getElementById('globalWalk').value) || 4.5,
        sprintSpeed: parseFloat(document.getElementById('globalSprint').value) || 8.5,
        jumpVelocity: parseFloat(document.getElementById('globalJump').value) || 8.5,
        sprintStamina: parseFloat(document.getElementById('globalStamina').value) || 100,
        staminaDrain: parseFloat(document.getElementById('globalStaminaDrain').value) || 10,
        staminaRegen: parseFloat(document.getElementById('globalStaminaRegen').value) || 15,
        staminaRegenDelay: parseFloat(document.getElementById('globalStaminaRegenDelay').value) || 0,
        healthRegen: parseFloat(document.getElementById('globalHealthRegen').value) || 10,
        healthRegenDelay: parseFloat(document.getElementById('globalHealthRegenDelay').value) || 5
      };

      var saveP;
      if (window.devAPI && typeof window.devAPI.writeHero === 'function') {
        window.devAPI.writeHero('_global', newBaseline);
        saveP = Promise.resolve();
      } else {
        saveP = fetch('/api/heroes/_global', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(newBaseline)
        }).then(function (r) { return r.json(); });
      }

      saveP.then(function () {
        window.HERO_BASELINE = newBaseline;
        // Update preview
        var preview = document.getElementById('globalImpactPreview');
        if (preview) preview.innerHTML = buildImpactPreview(newBaseline);
        alert('Global baseline saved!');
      }).catch(function () {
        alert('Failed to save baseline');
      });
    });

    // Live preview update on input change
    var inputIds = ['globalWalk', 'globalSprint', 'globalJump', 'globalStamina', 'globalStaminaDrain', 'globalStaminaRegen', 'globalStaminaRegenDelay', 'globalHealthRegen', 'globalHealthRegenDelay'];
    inputIds.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('input', function () {
        var liveBaseline = {
          walkSpeed: parseFloat(document.getElementById('globalWalk').value) || 4.5,
          sprintSpeed: parseFloat(document.getElementById('globalSprint').value) || 8.5,
          jumpVelocity: parseFloat(document.getElementById('globalJump').value) || 8.5,
          sprintStamina: parseFloat(document.getElementById('globalStamina').value) || 100
        };
        var preview = document.getElementById('globalImpactPreview');
        if (preview) preview.innerHTML = buildImpactPreview(liveBaseline);
      });
    });
  }

  function buildImpactPreview(baseline) {
    var heroes = window.HEROES || [];
    if (heroes.length === 0) return '<div style="color:#666;font-size:12px;">No heroes loaded.</div>';

    var html = '<table style="width:100%;border-collapse:collapse;font-size:12px;">';
    html += '<tr style="color:#888;text-align:left;border-bottom:1px solid #333;">';
    html += '<th style="padding:4px 8px;">Hero</th>';
    html += '<th style="padding:4px 8px;">Walk</th>';
    html += '<th style="padding:4px 8px;">Sprint</th>';
    html += '<th style="padding:4px 8px;">Jump</th>';
    html += '</tr>';

    for (var i = 0; i < heroes.length; i++) {
      var h = heroes[i];
      var usesBase = h._usesBaseline;
      var effWalk = usesBase ? baseline.walkSpeed + (h.walkSpeed || 0) : h.walkSpeed;
      var effSprint = usesBase ? baseline.sprintSpeed + (h.sprintSpeed || 0) : h.sprintSpeed;
      var effJump = usesBase ? baseline.jumpVelocity + (h.jumpVelocity || 0) : h.jumpVelocity;

      html += '<tr style="border-bottom:1px solid #222;">';
      html += '<td style="padding:4px 8px;color:#ccc;">' + escapeHtml(h.name || h.id) + '</td>';
      html += '<td style="padding:4px 8px;">' + formatEffective(effWalk, usesBase ? h.walkSpeed : null) + '</td>';
      html += '<td style="padding:4px 8px;">' + formatEffective(effSprint, usesBase ? h.sprintSpeed : null) + '</td>';
      html += '<td style="padding:4px 8px;">' + formatEffective(effJump, usesBase ? h.jumpVelocity : null) + '</td>';
      html += '</tr>';
    }
    html += '</table>';
    return html;
  }

  function formatEffective(effective, delta) {
    var eff = Math.round(effective * 100) / 100;
    if (delta === null || delta === undefined) {
      return '<span style="color:#ccc;">' + eff + '</span>';
    }
    var d = Math.round(delta * 100) / 100;
    var color = d > 0 ? '#4c8' : d < 0 ? '#f66' : '#888';
    var sign = d > 0 ? '+' : '';
    return '<span style="color:#ccc;">' + eff + '</span> <span style="color:' + color + ';font-size:10px;">(' + sign + d + ')</span>';
  }

  function openHeroEditor(heroId) {
    showHeroHub(heroId);
  }

  function backToHeroGallery() {
    _currentHeroId = null;
    _currentSubview = null;
    _currentAbilityIndex = -1;
    _currentPassiveIndex = -1;

    var galleryView = document.getElementById('heroGalleryView');
    var editorView = document.getElementById('heroEditorView');
    var hubView = document.getElementById('heroHubView');
    var abilitySubview = document.getElementById('heroAbilitySubview');
    var editorTitle = document.getElementById('heroEditorTitle');

    // Return editor view from viewport to panel (weapon subview case)
    var heroPanel = document.getElementById('panelHeroEditor');
    if (editorView && editorView.classList.contains('viewport-mode')) {
      editorView.classList.remove('viewport-mode');
      if (heroPanel) heroPanel.appendChild(editorView);
    }
    if (editorView) editorView.classList.add('hidden');

    // Restore hidden form/editorList/title (in case we came from a subview)
    var form = document.getElementById('heroEditorForm');
    if (form) form.style.display = '';
    if (editorTitle) { editorTitle.style.display = ''; editorTitle.textContent = 'Hero Editor'; }
    var editorList = document.getElementById('heroEditorList');
    if (editorList) editorList.style.display = '';

    // Restore all form section visibility
    if (form) {
      var headers = form.querySelectorAll('[data-hub-group]');
      for (var i = 0; i < headers.length; i++) {
        headers[i].style.display = '';
        var next = headers[i].nextElementSibling;
        if (next && (next.classList.contains('dev-section-content') || next.id === 'heGunFields')) {
          next.style.display = '';
        }
        if (headers[i].tagName === 'DIV' && headers[i].id) {
          headers[i].style.display = '';
        }
      }
      var formActions = form.querySelectorAll('.dev-actions');
      for (var j = 0; j < formActions.length; j++) {
        formActions[j].style.display = '';
      }
    }

    // Return ability subview from viewport to panel
    if (abilitySubview) {
      abilitySubview.classList.add('hidden');
      abilitySubview.classList.remove('viewport-mode');
      if (heroPanel) heroPanel.appendChild(abilitySubview);
    }
    if (hubView) {
      hubView.classList.add('hidden');
      hubView.classList.remove('viewport-mode');
      if (heroPanel) heroPanel.appendChild(hubView);
    }

    // Collapse editor layout — return preview to panel, hide right panel/toolbar
    var heroContainer = document.getElementById('heroPreviewContainer');
    if (heroContainer && heroPanel && heroContainer.classList.contains('viewport-mode')) {
      heroContainer.classList.remove('viewport-mode');
      heroPanel.appendChild(heroContainer);
    }

    var sidebar = document.getElementById('devSidebar');
    if (sidebar) sidebar.classList.remove('expanded');

    var rightPanel = document.getElementById('devRightPanel');
    if (rightPanel) rightPanel.classList.add('hidden');
    var rightExpandTab = document.getElementById('devRightPanelExpand');
    if (rightExpandTab) rightExpandTab.classList.add('hidden');
    var heToolbar = document.getElementById('heViewportToolbar');
    if (heToolbar) heToolbar.classList.add('hidden');

    updateBackButton('gallery');
    showHeroGallery();
    if (typeof resizeRenderer === 'function') setTimeout(resizeRenderer, 50);
  }

  // Wire gallery buttons
  var heroGalleryNewBtn = document.getElementById('heroGalleryNew');
  if (heroGalleryNewBtn) {
    heroGalleryNewBtn.addEventListener('click', function () {
      // Create a new hero with defaults, then open editor
      var newId = 'custom_' + Date.now();
      var defaultConfig = {
        id: newId,
        name: 'New Hero',
        description: '',
        color: '#66ffcc',
        _usesBaseline: true,
        maxHealth: 100,
        walkSpeed: 0,
        sprintSpeed: 0,
        jumpVelocity: 0,
        weapon: {
          cooldownMs: 166,
          magSize: 6,
          reloadTimeSec: 2.5,
          damage: 20,
          spreadRad: 0,
          sprintSpreadRad: 0.012,
          maxRange: 200,
          pellets: 1,
          projectileSpeed: 120,
          projectileGravity: 0
        }
      };

      // Save to server first so it persists
      fetch('/api/heroes/' + encodeURIComponent(newId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(defaultConfig)
      }).then(function (r) { return r.json(); }).then(function () {
        var heroes = window.HEROES || [];
        heroes.push(defaultConfig);
        window.HEROES = heroes;
        window.dispatchEvent(new Event('heroesUpdated'));
        openHeroEditor(newId);
      }).catch(function () {
        alert('Failed to create hero');
      });
    });
  }

  var heroBackBtn = document.getElementById('heroBackToGallery');
  if (heroBackBtn) {
    heroBackBtn.addEventListener('click', function () {
      if (_currentSubview) {
        backToHub();
      } else {
        backToHeroGallery();
      }
    });
  }

  // Expose gallery/hub functions for devApp.js
  window._showHeroGallery = showHeroGallery;
  window._backToHeroGallery = backToHeroGallery;
  window._openHeroEditor = openHeroEditor;
  window._showHeroHub = showHeroHub;

})();
