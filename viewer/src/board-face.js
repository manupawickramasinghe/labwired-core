// The two faces of a KiCad board as materials: solder mask over raised copper, metal pads and crisp lettering.
import * as THREE from 'three';
import { drawCopper, drawHeat, drawSide } from './kicad-draw.js';

const FINEST = 36; // pixels for each mm
const LARGEST = { full: 4096, light: 2048 }; // pixels along the longest side of the board
const M = 0.001;

// solder mask: [bare fibre below, copper below], as such boards look from above
const MASKS = {
  green: ['#0a4029', '#135a39'], blue: ['#0f2f66', '#1a4583'], red: ['#7d1717', '#9c2621'], black: ['#141618', '#22262a'], white: ['#dfe2e2', '#cbd0d0'], yellow: ['#b98c12', '#d0a52c'], purple: ['#321550', '#47236b'],
};
const PADS = { gold: '#e2bb66', tin: '#cdd0d2', copper: '#cf8a5b' };

/** Colours for drawSide(). looks: from readShape() */
export function coloursOf({ mask = 'green', silk = 'white', finish = '' }) {
  const shade = (hex, by) => `#${new THREE.Color(hex.slice(0, 7)).offsetHSL(0, 0, by).getHexString()}`;
  const [below, copper] = mask.startsWith('#') ? [mask.slice(0, 7), shade(mask, 0.06)] : MASKS[Object.keys(MASKS).find((word) => mask.toLowerCase().includes(word))] ?? MASKS.green;
  const lettering = silk.startsWith('#') ? silk.slice(0, 7) : /black/i.test(silk) ? '#1a1b1d' : /yellow/i.test(silk) ? '#e3c74a' : '#eceeed';
  return { mask: below, copper, pad: /HAL|HASL|tin|silver/i.test(finish) ? PADS.tin : /OSP/i.test(finish) ? PADS.copper : PADS.gold, silk: lettering, drill: '#0c0d0e' };
}

// the same drawing in other colours says how the surface is: red for its height, green for its roughness, blue for metal
const SURFACE = { mask: '#406a00', copper: '#8c6200', pad: '#7c48ff', silk: '#9ca800', drill: '#00ff00' };

/** A drawing of one side -> texture. The geometry gives positions in metres as texture coordinates */
function sheet(shape, scale, draw, more) {
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(shape.width * scale)), height: Math.max(1, Math.round(shape.height * scale)) });
  const size = [canvas.width, canvas.height];
  const g = canvas.getContext('2d');
  draw(g, scale);
  const map = Object.assign(new THREE.CanvasTexture(canvas), { anisotropy: 16, ...more });
  map.repeat.set(1 / (shape.width * M), 1 / (shape.height * M));
  map.offset.set(0.5, 0.5);
  return { map, g, again: (paint = draw) => { if (canvas.width !== size[0]) [canvas.width, canvas.height] = size; paint(g, scale); map.needsUpdate = true; } };
}

/** Vias under the mask: only a shallow dent shows, also under lettering */
function dentVias(g, vias) {
  g.fillStyle = SURFACE.mask;
  for (const { x, y, w } of vias) {
    g.beginPath();
    g.arc(x, y, w * 0.3, 0, 2 * Math.PI);
    g.fill();
  }
}

/** Soft shade where a part stands on the board, so that nothing seems to float. It costs nothing while drawing */
function shades(g, shape, side, scale) {
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, g.canvas.width, g.canvas.height);
  const far = 1e5; // the shape itself is drawn out of sight: only its shadow, which is soft in every browser
  for (const { side: on, at: [x, y, angle], own, bare } of shape.parts) {
    if (on !== side || bare) continue;
    const [x1, y1, x2, y2] = own.box;
    const small = Math.min(x2 - x1, y2 - y1);
    for (const [spread, blur, strength] of [[0.1, Math.min(0.5 + small * 0.12, 2.2), 0.5], [0, 0.35, 0.55]]) {
      g.save();
      g.setTransform(scale, 0, 0, scale, (shape.width * scale) / 2 - far, (shape.height * scale) / 2);
      g.translate(x, y);
      g.rotate((-angle * Math.PI) / 180);
      g.shadowColor = `rgba(0,0,0,${strength})`;
      g.shadowBlur = blur * scale;
      g.shadowOffsetX = far;
      g.fillStyle = '#000000';
      g.fillRect(x1 - spread, y1 - spread, x2 - x1 + 2 * spread, y2 - y1 + 2 * spread);
      g.restore();
    }
  }
}

/**
 * -> { material: as the board looks, result: the material for colours that must be read exactly, showCopper(lines, full), showHeat(map, full),
 *   restore(): draw it again after the graphics card was lost, dispose() }
 * detail: 'full', or 'light' for slow devices
 */
export function boardFace(shape, side, detail = 'full') {
  const longest = Math.max(shape.width, shape.height);
  const scale = Math.min(FINEST, LARGEST[detail] / longest);
  const colours = coloursOf(shape.looks);
  const face = side === 'back' ? THREE.BackSide : THREE.FrontSide;
  const covered = shape.vias.filter((via) => via[side]);
  const under = new Set(covered.map(({ x, y }) => `${x} ${y}`));
  const seen = { ...shape, drills: shape.drills.filter(({ x, y }) => !under.has(`${x} ${y}`)) };
  const looks = sheet(shape, scale, (g, k) => drawSide(g, seen, side, k, colours), { colorSpace: THREE.SRGBColorSpace });
  const surface = sheet(shape, scale / 2, (g, k) => { drawSide(g, seen, side, k, SURFACE); dentVias(g, covered); });
  const shade = sheet(shape, Math.min(12, 1024 / longest), (g, k) => shades(g, shape, side, k));
  // on the graphics card they are enough: the drawings themselves would take as much memory again
  for (const { map, g } of [looks, surface, shade]) map.onUpdate = () => { g.canvas.width = g.canvas.height = 1; };
  const material = new THREE.MeshStandardMaterial({
    map: looks.map, roughnessMap: surface.map, metalnessMap: surface.map, roughness: 1, metalness: 1, aoMap: shade.map, aoMapIntensity: 1, side: face, ...(detail === 'full' ? { bumpMap: surface.map, bumpScale: 1.2 } : {}),
  });
  let shown = null;
  const result = new THREE.MeshBasicMaterial({ toneMapped: false, side: face });
  const show = (draw) => {
    if (shown) return shown.again(draw);
    shown = sheet(shape, Math.min(FINEST, 2048 / longest), draw, { colorSpace: THREE.SRGBColorSpace });
    result.map = shown.map;
    result.needsUpdate = true;
  };
  return {
    material,
    result,
    showCopper: (lines, full) => show((g, k) => drawCopper(g, shape, side, k, lines, full)),
    showHeat: (heat, full) => show((g, k) => drawHeat(g, shape, side, k, heat, full)),
    restore: () => { for (const { again } of [looks, surface, shade]) again(); },
    dispose: () => { for (const { map } of [looks, surface, shade, shown].filter(Boolean)) map.dispose(); material.dispose(); result.dispose(); },
  };
}
