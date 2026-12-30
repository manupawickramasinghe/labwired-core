// A 3D board from a KiCad file: the real outline, copper and lettering, and a simple block for each part.
import * as THREE from 'three';
import { drawCopper, drawHeat, drawSide } from './kicad-draw.js';
import { isButton, isLed } from './kicad-parts.js';
import { isStripLed } from './strips.js';

const LARGEST = 2048; // pixels along the longest side of the board
const SMALLEST_DRILL = 0.7; // mm; smaller ones are only drawn

// Usual heights in mm, by the name of the footprint. Real heights are in the part models, which the file only names.
const HEIGHTS = [
  [/PinHeader|PinSocket/i, 8.5], [/USB/i, 3.2], [/Relay/i, 15], [/HLK|Converter_ACDC/i, 15], [/Terminal/i, 10], [/ESP|WROOM|MINI|SuperMini/i, 3.2],
  [/SOT-?223/i, 1.8], [/SOT|SC-70/i, 1.1], [/SO-|SOIC|SOP/i, 1.75], [/QF[NP]|DFN/i, 0.9], [/SOD/i, 1.1], [/SW_|Button/i, 2],
  [/^[^:]*:?(CP|C_Elec)/i, 2.8], [/0201/, 0.3], [/0402/, 0.5], [/R_0603|R_0805|R_1206/, 0.5], [/0603|0805|1206|1808/, 0.9], [/Fuse|Varistor/i, 6],
];
const COLOURS = [[/^(C|CP)\d/, '#b99b6b'], [/^L\d/, '#4a4a4e'], [/^(J|P|K)\d/, '#2c5fa8'], [/^(RV|MOV)\d/, '#2d62b5'], [/^SW/, '#c9ccd0']];
const LED = '#e9e4d4';
const PLUNGER = '#33363a';

/** Height of the block for a part, in mm */
export function heightOf({ footprint, box: [x1, y1, x2, y2] }) {
  const known = HEIGHTS.find(([name]) => name.test(footprint))?.[1];
  return known ?? Math.min(Math.max(Math.min(x2 - x1, y2 - y1) * 0.5, 0.4), 12);
}

const M = 0.001; // the file is in mm, the scene in metres
const path = (points, Kind) => new Kind(points.map(([x, y]) => new THREE.Vector2(x * M, -y * M)));
const ellipse = ({ x, y, w, h, angle = 0 }) => {
  const turn = (angle * Math.PI) / 180;
  return Array.from({ length: 20 }, (_, i) => {
    const a = (i / 20) * 2 * Math.PI;
    const [px, py] = [(Math.cos(a) * w) / 2, (Math.sin(a) * h) / 2];
    return [x + px * Math.cos(turn) + py * Math.sin(turn), y - px * Math.sin(turn) + py * Math.cos(turn)];
  });
};

function face(shape, side) {
  const scale = LARGEST / Math.max(shape.width, shape.height);
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(shape.width * scale), height: Math.round(shape.height * scale) });
  const g = canvas.getContext('2d');
  drawSide(g, shape, side, scale);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  // the geometry gives positions in metres as texture coordinates
  map.repeat.set(1 / (shape.width * M), 1 / (shape.height * M));
  map.offset.set(0.5, 0.5);
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.45, metalness: 0.05, side: side === 'back' ? THREE.BackSide : THREE.FrontSide });
  const paint = (lines, full) => {
    if (lines) drawCopper(g, shape, side, scale, lines, full); else drawSide(g, shape, side, scale);
    map.needsUpdate = true;
  };
  const warm = (heat, full) => {
    drawHeat(g, shape, side, scale, heat, full);
    map.needsUpdate = true;
  };
  return { material, paint, warm };
}

const named = (mesh, name, more) => Object.assign(mesh, { name, userData: { name, ...more } });

/**
 * shape: from readShape(), with only the parts that are fitted. The group has a userData.showCopper(lines,
 * full), which shows the bare board with its copper coloured by current, see drawCopper(), or without lines as it looks,
 * and a userData.showHeat(map, full) for its temperature, see drawHeat(), or null
 */
export function modelOf(shape) {
  const group = new THREE.Group();
  const outline = path(shape.outline, THREE.Shape);
  outline.holes = [...shape.holes, ...shape.drills.filter((d) => Math.min(d.w, d.h) >= SMALLEST_DRILL).map(ellipse)].map((points) => path(points, THREE.Path));
  const thickness = shape.thickness * M;
  const flat = () => new THREE.ShapeGeometry(outline).rotateX(-Math.PI / 2);
  const faces = { front: face(shape, 'front'), back: face(shape, 'back') };
  const front = named(new THREE.Mesh(flat().translate(0, thickness, 0), faces.front.material), 'Board, front');
  const back = named(new THREE.Mesh(flat(), faces.back.material), 'Board, back');
  const edge = named(new THREE.Mesh(
    new THREE.ExtrudeGeometry(outline, { depth: thickness, bevelEnabled: false }).rotateX(-Math.PI / 2),
    [new THREE.MeshBasicMaterial({ visible: false }), new THREE.MeshStandardMaterial({ color: '#8f8a5c', roughness: 0.8 })],
  ), 'Board, edge');
  group.add(front, back, edge);
  const blocks = [];
  for (const part of shape.parts) {
    const led = isLed(part) || isStripLed(part);
    const [x1, y1, x2, y2] = part.box;
    const button = isButton(part);
    const height = heightOf(part) * M * (button ? 0.75 : 1); // the rest of a button is its plunger
    const material = new THREE.MeshStandardMaterial({ color: led ? LED : COLOURS.find(([ref]) => ref.test(part.ref))?.[1] ?? '#26282b', roughness: 0.6 });
    const block = new THREE.Mesh(new THREE.BoxGeometry((x2 - x1) * M, height, (y2 - y1) * M), material);
    block.position.set(((x1 + x2) / 2) * M, part.side === 'front' ? thickness + height / 2 : -height / 2, ((y1 + y2) / 2) * M);
    if (button) {
      const [size, side] = [Math.min(x2 - x1, y2 - y1) * M, part.side === 'front' ? 1 : -1];
      const plunger = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.3, size * 0.3, height / 3, 32), new THREE.MeshStandardMaterial({ color: PLUNGER, roughness: 0.5 }));
      plunger.position.copy(block.position).y += (side * (height + height / 3)) / 2;
      blocks.push(named(plunger, `${part.ref} ${part.value}, plunger`, { side }));
    }
    blocks.push(named(block, `${part.ref} ${part.value}, ${led ? 'led' : 'part'}`, { side: part.side === 'front' ? 1 : -1 }));
  }
  if (blocks.length) group.add(...blocks);
  group.userData.showCopper = (lines, full) => {
    for (const { paint } of Object.values(faces)) paint(lines, full);
    for (const block of blocks) block.visible = !lines;
  };
  // the parts stay, like glass, so that it can be seen what is warm
  group.userData.showHeat = (heat, full) => {
    if (heat) for (const { warm } of Object.values(faces)) warm(heat, full);
    else group.userData.showCopper(null);
    for (const { material } of blocks) Object.assign(material, { transparent: Boolean(heat), opacity: heat ? 0.28 : 1, depthWrite: !heat, needsUpdate: true });
  };
  return group;
}
