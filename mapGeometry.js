/**
 * mapGeometry.js — the ONE shape-geometry builder for map objects.
 *
 * PURPOSE. Three files used to build the geometry for a map object (box, cylinder,
 * sphere, ramp/wedge, lshape, arch), and they had DRIFTED:
 *   - mapFormat.js   (the game)   — correct: extruded ramp/lshape/arch.   ← AUTHORITATIVE
 *   - mapEditor.js   (the editor) — correct: matched the game.
 *   - mapThumbnail.js(the gallery)— WRONG: rendered ramp/lshape/arch as plain BOXES,
 *                                   and read position[1] (the Y coord) as Z, collapsing
 *                                   every object onto the z=0 line. That is why the map
 *                                   thumbnails were wrong.
 * This module is the single source those three now share (task 064). Where the copies
 * disagreed, the GAME'S version (mapFormat.js) is authoritative.
 *
 * EXPORTS (window): MapGeometry = { createObjectGeometry, SHAPE_TYPES }
 * DEPENDENCIES: THREE (r128) only. Must load BEFORE mapFormat.js / mapEditor.js /
 *               mapThumbnail.js (all three consume it).
 *
 * createObjectGeometry(obj) -> { geometry, yCenter, doubleSide } | null
 *   geometry   — a THREE.BufferGeometry in the object's LOCAL space. Box/cylinder/sphere
 *                are centred on the origin; ramp/lshape/arch have their base on the y=0
 *                plane (as the game builds them).
 *   yCenter    — height of the mesh ORIGIN above the object's ground plane. The caller
 *                positions the mesh: mesh.position.y = <groundY> + yCenter + (obj.position[1]||0).
 *                (The game/editor use groundY = GROUND_Y = -1; the thumbnail uses 0.)
 *   doubleSide — true when the shape needs a double-sided material (the arch opening).
 *                Materials stay the caller's concern; this only flags the need.
 *   Returns null for an unknown type — the caller decides how to warn.
 *
 * Materials, ground offset, rotation, mirroring and userData stay with each caller —
 * only the SHAPE (the thing that drifted) lives here.
 */
(function () {
  'use strict';

  // Types that carry a 3-component `size` (vs radius/height). Mirrors mapFormat's SIZED_TYPES.
  var SIZED_TYPES = ['box', 'ramp', 'wedge', 'lshape', 'arch'];

  function size3(obj) {
    var s = obj.size;
    if (!s || s.length < 3) return [2, 2, 2];
    return s;
  }

  function createObjectGeometry(obj) {
    if (!obj || !obj.type) return null;
    var type = obj.type;

    if (type === 'box') {
      var bs = size3(obj);
      return { geometry: new THREE.BoxGeometry(bs[0], bs[1], bs[2]), yCenter: bs[1] / 2, doubleSide: false };
    }

    // halfCylinder is a legacy alias for cylinder (the game migrates the type on load;
    // here we simply render it as a cylinder so no caller has to special-case it).
    if (type === 'cylinder' || type === 'halfCylinder') {
      var r = obj.radius || 1.5, h = obj.height || 3.0;
      return { geometry: new THREE.CylinderGeometry(r, r, h, 24), yCenter: h / 2, doubleSide: false };
    }

    if (type === 'sphere') {
      var sr = obj.radius || 1.5;
      return { geometry: new THREE.SphereGeometry(sr, 24, 16), yCenter: sr, doubleSide: false };
    }

    if (type === 'ramp' || type === 'wedge') {
      var rs = size3(obj);
      var rsx = rs[0], rsy = rs[1], rsz = rs[2];
      var shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.lineTo(rsz, 0);
      shape.lineTo(0, rsy);
      shape.closePath();
      var extGeom = new THREE.ExtrudeGeometry(shape, { depth: rsx, bevelEnabled: false });
      extGeom.translate(-rsz / 2, 0, -rsx / 2);
      return { geometry: extGeom, yCenter: 0, doubleSide: false };
    }

    if (type === 'lshape') {
      var ls = size3(obj);
      var lw = ls[0], lh = ls[1], ld = ls[2];
      var lt = obj.thickness || 1.0;
      var lShape = new THREE.Shape();
      lShape.moveTo(-lw / 2, -ld / 2);
      lShape.lineTo(lw / 2, -ld / 2);
      lShape.lineTo(lw / 2, -ld / 2 + lt);
      lShape.lineTo(-lw / 2 + lt, -ld / 2 + lt);
      lShape.lineTo(-lw / 2 + lt, ld / 2);
      lShape.lineTo(-lw / 2, ld / 2);
      lShape.closePath();
      var lGeom = new THREE.ExtrudeGeometry(lShape, { depth: lh, bevelEnabled: false });
      lGeom.rotateX(-Math.PI / 2);
      return { geometry: lGeom, yCenter: 0, doubleSide: false };
    }

    if (type === 'arch') {
      var as = size3(obj);
      var aw = as[0], ah = as[1], ad = as[2];
      var openW = aw * 0.6;
      var openH = (obj.thickness != null) ? Math.max(0.5, ah - obj.thickness) : ah * 0.65;
      var holeHW = openW / 2;
      var rectH = openH - holeHW;
      if (rectH < 0) rectH = 0;
      // Single path tracing the arch profile (no hole — avoids a bottom face under the opening).
      var archShape = new THREE.Shape();
      archShape.moveTo(-aw / 2, -0.05);
      archShape.lineTo(-aw / 2, ah);
      archShape.lineTo(aw / 2, ah);
      archShape.lineTo(aw / 2, -0.05);
      archShape.lineTo(holeHW, -0.05);
      archShape.lineTo(holeHW, rectH);
      archShape.absarc(0, rectH, holeHW, 0, Math.PI, false);
      archShape.lineTo(-holeHW, -0.05);
      archShape.closePath();
      var archGeom = new THREE.ExtrudeGeometry(archShape, { depth: ad, bevelEnabled: false });
      archGeom.translate(0, 0, -ad / 2);
      return { geometry: archGeom, yCenter: 0, doubleSide: true };
    }

    return null; // unknown type
  }

  window.MapGeometry = {
    createObjectGeometry: createObjectGeometry,
    SHAPE_TYPES: ['box', 'cylinder', 'halfCylinder', 'sphere', 'ramp', 'wedge', 'lshape', 'arch'],
    SIZED_TYPES: SIZED_TYPES
  };
})();
