// A 3D board from a KiCad file: the real outline, copper and lettering, with a CAD model for every part that has one, and a
// package built from its own pads for the others.
import * as THREE from 'three';
import { boardFace } from './board-face.js';
import { isButton, isLed } from './kicad-parts.js';
import { material } from './materials.js';
import { lightOf } from './own-board.js';
import { buildPart } from './part-build.js';
import { index, loadModel } from './part-library.js';
import { fill, markOf } from './part-marks.js';
import { findModels, footprintPlace, placeOf } from './part-models.js';
import { isStripLed } from './strips.js';

const SMALLEST_DRILL = 0.7; // mm; smaller ones are only drawn
const M = 0.001; // the file is in mm, the scene in metres
const path = (points, Kind) => new Kind(points.map(([x, y]) => new THREE.Vector2(x * M, -y * M)));
const ellipse = ({ x, y, w, h, angle = 0 }) => {
  const turn = (angle * Math.PI) / 180;
  return Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * 2 * Math.PI;
    const [px, py] = [(Math.cos(a) * w) / 2, (Math.sin(a) * h) / 2];
    return [x + px * Math.cos(turn) + py * Math.sin(turn), y - px * Math.sin(turn) + py * Math.cos(turn)];
  });
};
const named = (mesh, name, more) => Object.assign(mesh, { name, userData: { name, ...more } });
const upright = new THREE.Matrix4().makeRotationX(Math.PI / 2); // built packages are drawn with z up, CAD models lie as in the scene

/** The flat top of a body: { y, middle: [x, z], size: [w, d] } in metres */
function topOf(geometry) {
  const at = geometry.attributes.position;
  let y = -Infinity;
  for (let i = 0; i < at.count; i++) y = Math.max(y, at.getY(i));
  const [x, z] = [[Infinity, -Infinity], [Infinity, -Infinity]];
  for (let i = 0; i < at.count; i++) {
    if (at.getY(i) < y - 0.00002) continue;
    x[0] = Math.min(x[0], at.getX(i)); x[1] = Math.max(x[1], at.getX(i));
    z[0] = Math.min(z[0], at.getZ(i)); z[1] = Math.max(z[1], at.getZ(i));
  }
  return { y, middle: [(x[0] + x[1]) / 2, (z[0] + z[1]) / 2], size: [x[1] - x[0], z[1] - z[0]] };
}

const INK = { shield: '#4a4d52', ic: '#b4b6b3', black: '#c4c6c3', res: '#e9e9e4', steel: '#4a4d52', blue: '#eef1f6', pcb: '#d7dadd', white: '#55585c' };

/** Letters on the top of a part, as a sheet just above it, or null if there is no room */
function lettering(text, surface) {
  const colour = INK[surface.finish];
  if (!text || !colour) return null;
  const { y, middle, size: [w, d] } = topOf(surface.geometry);
  if (Math.min(w, d) < 0.0005 || Math.max(w, d) < 0.0008) return null;
  // letters run along the longer side: the first pin is at their lower left, as on real parts
  const down = d > w * 1.15;
  const [long, high] = down ? [d, w] : [w, d];
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d');
  const font = (px) => `500 ${px}px 'IBM Plex Sans', 'Arial Narrow', Arial, sans-serif`;
  g.font = font(100);
  const { lines, size } = fill(text, long * 0.8, high * 0.62, (t) => g.measureText(t).width / 100);
  const letter = Math.min(size, high * 0.3, 0.0016);
  if (letter < 0.00016) return null;
  const pixels = 34 / letter;
  const field = [Math.max(...lines.map((l) => (g.measureText(l).width / 100) * letter)) + letter * 0.3, lines.length * letter * 1.2];
  Object.assign(canvas, { width: Math.ceil(field[0] * pixels), height: Math.ceil(field[1] * pixels) });
  Object.assign(g, { font: font(34), textAlign: 'center', textBaseline: 'middle', fillStyle: colour });
  lines.forEach((line, i) => g.fillText(line, canvas.width / 2, (i + 0.53) * 34 * 1.2));
  const map = Object.assign(new THREE.CanvasTexture(canvas), { colorSpace: THREE.SRGBColorSpace, anisotropy: 8 });
  const sheet = new THREE.PlaneGeometry(...field).rotateX(-Math.PI / 2);
  if (down) sheet.rotateY(-Math.PI / 2);
  sheet.translate(middle[0], y + 0.000008, middle[1]);
  return { geometry: sheet, material: new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false }) };
}

/** Solder around the pins that come out at the other side: one mesh for the whole board */
function solder(parts, thickness) {
  const cones = parts.flatMap((part) => part.own.pads.filter((p) => p.kind === 'thru_hole' && p.drill).map((pad) => ({ part, pad })));
  if (!cones.length) return null;
  const curve = [[1, 0], [0.86, 0.08], [0.62, 0.3], [0.47, 0.62], [0.36, 0.95], [0, 1]].map(([r, h]) => new THREE.Vector2(r, h));
  const mesh = new THREE.InstancedMesh(new THREE.LatheGeometry(curve, 20), material('solder'), cones.length);
  const at = new THREE.Matrix4();
  cones.forEach(({ part, pad: { at: [x, y], size: [w, h], turn } }, i) => {
    at.copy(footprintPlace(part, thickness)).multiply(upright); // y up from the side of the part
    at.multiply(new THREE.Matrix4().makeTranslation(x * M, -thickness * M, (part.side === 'back' ? -y : y) * M))
      .multiply(new THREE.Matrix4().makeRotationY((((part.side === 'back' ? -1 : 1) * turn) * Math.PI) / 180))
      .multiply(new THREE.Matrix4().makeScale((w / 2) * 0.93 * M, -Math.min(w, h) * 0.55 * M, (h / 2) * 0.93 * M));
    mesh.setMatrixAt(i, at);
  });
  mesh.material = Object.assign(mesh.material.clone(), { side: THREE.DoubleSide });
  return named(mesh, 'Board, solder');
}

/**
 * shape: from readShape(), with only the parts that are fitted. look: { detail: 'full' or 'light' }
 * -> a group. Its meshes are named "U1 ESP32-C3, part", ", lead", ", mark", ", led" (the lens) and ", plunger" (of a button), and "Board, front".
 * userData: showCopper(lines, full) shows the bare board with its copper coloured by current, see drawCopper(), or without lines as
 * it looks; showHeat(map, full) its temperature, see drawHeat(), or null; sources: [{ ref, how: 'file' | 'name' | 'pads' | 'built' | 'none', model }]
 */
export async function modelOf(shape, { detail = 'full' } = {}) {
  const group = new THREE.Group();
  const thickness = shape.thickness;
  const parts = shape.parts.map((part) => ({ ...part, led: isLed(part) || isStripLed(part), button: isButton(part) }));
  // some files draw the outline of the whole board as one more footprint
  const area = ([x1, y1, x2, y2]) => (x2 - x1) * (y2 - y1);
  const isBoard = ({ box, ref }) => shape.parts.length > 3 && area(box) > 0.8 * shape.width * shape.height && !/^(J|DS|LCD)/i.test(ref);
  const made = await Promise.all(parts.map(async (part) => {
    if (isBoard(part)) return { part, models: [], how: 'none' };
    const found = findModels(part, index);
    const loaded = await Promise.all(found.map(async (one) => ({ one, surfaces: await loadModel(one.name) })));
    const models = loaded.filter(({ surfaces }) => surfaces).map(({ one, surfaces }) => ({ surfaces, place: placeOf(part, one, thickness), one }));
    if (models.length) return { part, models, how: models[0].one.how, model: models[0].one.name };
    const surfaces = buildPart(part);
    return { part, models: surfaces.length ? [{ surfaces: surfaces.map((s) => ({ ...s, geometry: s.geometry.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2)) })), place: footprintPlace(part, thickness).multiply(upright) }] : [], how: surfaces.length ? 'built' : 'none' };
  }));
  shape = { ...shape, parts: made.map(({ part, how }) => ({ ...part, bare: how === 'none' })) };

  const outline = path(shape.outline, THREE.Shape);
  outline.holes = [...shape.holes, ...shape.drills.filter((d) => Math.min(d.w, d.h) >= SMALLEST_DRILL).map(ellipse)].map((points) => path(points, THREE.Path));
  const flat = () => new THREE.ShapeGeometry(outline).rotateX(-Math.PI / 2);
  const faces = { front: boardFace(shape, 'front', detail), back: boardFace(shape, 'back', detail) };
  const front = named(new THREE.Mesh(flat().translate(0, thickness * M, 0), faces.front.material), 'Board, front');
  const back = named(new THREE.Mesh(flat(), faces.back.material), 'Board, back');
  // the texture of the back is seen from behind, and light must fall on it from there
  const turned = back.geometry.attributes.normal;
  for (let i = 0; i < turned.count; i++) turned.setXYZ(i, 0, 1, 0);
  const edge = named(new THREE.Mesh(
    new THREE.ExtrudeGeometry(outline, { depth: thickness * M, bevelEnabled: false }).rotateX(-Math.PI / 2),
    [new THREE.MeshBasicMaterial({ visible: false }), material('board')],
  ), 'Board, edge');
  for (const mesh of [front, back]) mesh.receiveShadow = true;
  group.add(front, back, edge);

  const blocks = [];
  const joints = solder(made.filter(({ how }) => how !== 'none').map(({ part }) => part), thickness);
  if (joints) blocks.push(joints);
  for (const { part, models } of made) {
    const { ref, value, led, button } = part;
    const side = part.side === 'front' ? 1 : -1;
    const own = [];
    const add = (geometry, own_material, what, place, more) => {
      const mesh = named(new THREE.Mesh(geometry, own_material), `${ref} ${value}, ${what}`, { ref, side, ...more });
      mesh.applyMatrix4(place);
      mesh.castShadow = mesh.receiveShadow = !more?.sheet;
      own.push(mesh);
      return mesh;
    };
    // the body of a round LED is coloured, that of a small one is clear
    const tint = led && part.own.pads.some((p) => p.drill) && lightOf(part).colour;
    const glass = tint && `#${new THREE.Color(tint).multiplyScalar(0.55).getHexString()}`;
    for (const { surfaces, place, one } of models) {
      const high = (s) => topOf(s.geometry).y;
      for (const s of surfaces.toSorted((a, b) => high(b) - high(a))) {
        const what = { lead: 'lead', mark: 'mark', led: led ? 'led' : 'part', plunger: button ? 'plunger' : 'part' }[s.role] ?? 'part';
        add(s.geometry, material(s.finish, (what === 'led' && glass) || s.colour), what, place);
      }
      const text = one?.name === 'ESP32-C3-SuperMini' ? '' : markOf(part); // that one brings its own lettering
      const top = text && surfaces.filter((s) => s.role !== 'mark' && INK[s.finish]).toSorted((a, b) => high(b) - high(a))[0];
      const letters = top && lettering(text, top);
      if (letters) add(letters.geometry, letters.material, 'mark', place, { sheet: true });
    }
    if (!own.length) continue;
    const bowl = isStripLed(part) && own.find((mesh) => mesh.name.endsWith(', led'));
    if (bowl) { // the chip and the three lights that show through the clear resin
      const { y, middle: [x, z], size: [w] } = topOf(bowl.geometry);
      for (const [finish, colour, dx, dz, a, b] of [['black', '#3a3a40', -0.2, 0.02, 0.2, 0.4], ['gold', undefined, 0.14, -0.2, 0.1, 0.1], ['blue', undefined, 0.14, 0, 0.1, 0.1], ['green', undefined, 0.14, 0.2, 0.1, 0.1]]) {
        add(new THREE.BoxGeometry(a * w, 0.00002, b * w).translate(x + dx * w, y + 0.00001, z + dz * w), material(finish, colour), 'mark', bowl.matrix);
      }
    }
    const has = (what) => own.some((mesh) => mesh.name.endsWith(`, ${what}`));
    const top = () => {
      const box = own.reduce((all, mesh) => all.union(new THREE.Box3().setFromObject(mesh)), new THREE.Box3());
      const size = box.getSize(new THREE.Vector3());
      return { r: Math.min(size.x, size.z) * 0.3, at: box.getCenter(new THREE.Vector3()).setY(side > 0 ? box.max.y : box.min.y) };
    };
    // a CAD model may not say which piece is the lens or the button: the simulator needs one
    if (led && !has('led')) { const { r, at } = top(); add(new THREE.CylinderGeometry(r, r, 0.00004, 32), material('lens'), 'led', new THREE.Matrix4().makeTranslation(at.x, at.y + side * 0.00002, at.z)); }
    if (button && !has('plunger')) { const { r, at } = top(); add(new THREE.CylinderGeometry(r, r, 0.0008, 32), material('plunger'), 'plunger', new THREE.Matrix4().makeTranslation(at.x, at.y + side * 0.0004, at.z)); }
    if (!has('part')) { const body = own.find((mesh) => mesh.name.endsWith(', lead')) ?? own[0]; if (!/, (led|plunger)$/.test(body.name)) named(body, `${ref} ${value}, part`, body.userData.side ? { ref, side } : {}); }
    blocks.push(...own);
  }
  if (blocks.length) group.add(...blocks);

  const wear = (what) => { front.material = faces.front[what]; back.material = faces.back[what]; };
  group.userData.showCopper = (lines, full) => {
    if (lines) for (const face of Object.values(faces)) face.showCopper(lines, full);
    wear(lines ? 'result' : 'material');
    for (const block of blocks) block.visible = !lines;
  };
  // the parts stay, like glass, so that it can be seen what is warm
  const solid = new Map();
  group.userData.showHeat = (heat, full) => {
    if (heat) for (const face of Object.values(faces)) face.showHeat(heat, full);
    else group.userData.showCopper(null);
    if (heat) wear('result');
    if (heat) for (const own of new Set(blocks.map((block) => block.material))) {
      if (!solid.has(own)) solid.set(own, { transparent: own.transparent, opacity: own.opacity, depthWrite: own.depthWrite });
      Object.assign(own, { transparent: true, opacity: 0.22, depthWrite: false, needsUpdate: true });
    } else {
      for (const [own, was] of solid) Object.assign(own, was, { needsUpdate: true });
      solid.clear();
    }
  };
  group.userData.sources = made.map(({ part, how, model }) => ({ ref: part.ref, footprint: part.footprint, how, model }));
  group.userData.restore = () => { for (const face of Object.values(faces)) face.restore(); };
  group.userData.dispose = () => { group.userData.showHeat(null); for (const face of Object.values(faces)) face.dispose(); };
  return group;
}
