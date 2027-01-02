// Writes small KiCad board files for the tests, with only what a test is about. Lengths are in mm.
import { MODULES } from '../radio-modules.js';

const rect = (x1, y1, x2, y2) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
const points = (list) => `(pts ${list.map((p) => `(xy ${p.join(' ')})`).join(' ')})`;

export const pad = (number, x, y, net, more = '') => `(pad "${number}" smd rect (at ${x} ${y}) (size 0.5 0.5) ${more || '(layers "F.Cu")'} ${net ? `(net "${net}")` : ''})`;
export const part = (ref, value, [x, y, turn = 0], pads, { footprint = 'x:y', side = 'F', more = '' } = {}) => `(footprint "${footprint}" (layer "${side}.Cu") (at ${x} ${y} ${turn}) (property "Reference" "${ref}") (property "Value" "${value}") ${more} ${pads.join(' ')})`;
export const track = (net, width, list, layer = 'F.Cu') => list.slice(1).map((p, i) => `(segment (start ${list[i].join(' ')}) (end ${p.join(' ')}) (width ${width}) (layer "${layer}") (net "${net}"))`).join(' ');
export const via = (net, x, y) => `(via (at ${x} ${y}) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net "${net}"))`;
/** An area, filled with some shapes, or not filled at all */
export const area = (net, layer, outline, fills = [outline]) => `(zone (net "${net}") (net_name "${net}") (layer "${layer}") (polygon ${points(outline)}) ${fills.map((f) => `(filled_polygon (layer "${layer}") ${points(f)})`).join(' ')})`;
export const box = rect;

/** gaps: [[mm, constant of the material], ...], or null for a file that does not state its layers */
export function board({ layers = 2, gaps = null, size = [60, 40], items = [] }) {
  const names = ['F.Cu', ...Array.from({ length: layers - 2 }, (_, i) => `In${i + 1}.Cu`), 'B.Cu'];
  const sheets = gaps && names.flatMap((name, i) => [`(layer "${name}" (type "copper") (thickness 0.035))`, ...(gaps[i] ? [`(layer "dielectric ${i + 1}" (type "core") (thickness ${gaps[i][0]}) (epsilon_r ${gaps[i][1]}) (loss_tangent 0.02))`] : [])]);
  return `(kicad_pcb (version 20241229) (general (thickness 1.6)) (layers ${names.map((n, i) => `(${i} "${n}" signal)`).join(' ')})
(setup ${sheets ? `(stackup ${sheets.join(' ')})` : ''})
(gr_rect (start 0 0) (end ${size.join(' ')}) (stroke (width 0.1)) (layer "Edge.Cuts"))
${items.join('\n')})`;
}

/** A radio module with all the pads that its drawing has. at: [x, y, turn] of the middle of its drawing */
export function module(name, ref, at, { value = name, side = 'F', nets = {}, off = 0, footprint } = {}) {
  const { pads } = MODULES.find((m) => m.name === name);
  const own = Object.entries(pads).map(([number, [x, y]], i) => pad(number, side === 'B' ? x : x + (i ? 0 : off), side === 'B' ? -y : y, nets[number], `(layers "${side}.Cu")`));
  return part(ref, value, at, own, { footprint: footprint ?? `RF:${name}`, side });
}
