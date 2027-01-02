// What a board is made of, for calculations with fast signals: copper layers, the material between them and the solder mask, and
// copper that was drawn as a picture instead of routed. Lengths are in mm, in the file's own place.
import { drawing, layerOf, placed, pointsIn } from './kicad-shape.js';
import { all, numbers, one, parse } from './sexpr.js';

const COPPER = 0.035; // mm, for a file that does not say
const isCopper = (name) => /^(F|B|In\d+)\.Cu$/.test(name);
const list = (item, name) => numbers(one(item, name));

const whole = (text) => {
  const board = parse(text);
  if (board?.[0] !== 'kicad_pcb') throw new Error('This is not a whole KiCad board file.');
  return board;
};

/** The sheets of one entry of the stack-up. KiCad writes further ones behind the first, with the same words */
function sheets(entry) {
  const [thick, er, loss] = ['thickness', 'epsilon_r', 'loss_tangent'].map((name) => all(entry, name).map((x) => Number(x[1])));
  return thick.map((thickness, i) => ({ thickness, er: er[i] || null, loss: Number.isFinite(loss[i]) ? loss[i] : null }));
}
/** Several sheets on top of each other as one: capacitors in series. A figure that is missing in one is missing in all */
export function together(parts) {
  const thickness = parts.reduce((sum, s) => sum + s.thickness, 0);
  const er = parts.length && parts.every((s) => s.er) ? thickness / parts.reduce((sum, s) => sum + s.thickness / s.er, 0) : null;
  const loss = er && parts.every((s) => s.loss !== null) ? (parts.reduce((sum, s) => sum + (s.loss * s.thickness) / s.er, 0) * er) / thickness : null;
  return { thickness, er, loss };
}

/**
 * -> { layers: [{ name, thickness }], gaps: [{ thickness, er, loss }], mask: { front, back }: { thickness, er } or null, board: mm in all,
 *      stated: true if the file has a thickness and a material for every gap, missing: ['the material between F.Cu and B.Cu'] }
 * What the file does not say is null, never a guess.
 */
export function readStackup(text) {
  const board = whole(text);
  const entries = all(one(one(board, 'setup'), 'stackup'), 'layer');
  const names = one(board, 'layers').slice(1).map((layer) => layer[1]).filter(isCopper);
  const inner = names.filter((name) => name.startsWith('In')).sort((a, b) => a.slice(2, -3) - b.slice(2, -3));
  const order = ['F.Cu', ...inner, 'B.Cu'];
  const place = (name) => entries.findIndex((e) => e[1] === name);
  const missing = [];
  const gaps = order.slice(1).map((name, i) => {
    const [from, to] = [place(order[i]), place(name)];
    const found = from !== -1 && to > from ? together(entries.slice(from + 1, to).flatMap(sheets)) : null;
    const gap = found?.thickness ? found : { thickness: null, er: null, loss: null };
    const lacks = [gap.thickness ? '' : 'distance', gap.er ? '' : 'material'].filter(Boolean);
    if (lacks.length) missing.push(`the ${lacks.join(' and the ')} between ${order[i]} and ${name}`);
    return gap;
  });
  const maskOf = (name) => { const at = entries.find((e) => e[1] === name); const [sheet] = at ? sheets(at) : []; return sheet?.thickness ? { thickness: sheet.thickness, er: sheet.er } : null; };
  return {
    layers: order.map((name) => ({ name, thickness: (place(name) !== -1 && sheets(entries[place(name)])[0]?.thickness) || COPPER })),
    gaps, mask: { front: maskOf('F.Mask'), back: maskOf('B.Mask') }, board: list(one(board, 'general'), 'thickness')[0] ?? null, stated: !missing.length, missing,
  };
}

const lengthOf = (points) => points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i][0], y - points[i][1]), 0);

/**
 * Copper that is drawn on a copper layer and is no track, pad or area: antennas, bridged solder jumpers, logos. readCopper() leaves it out
 * -> [{ part: which footprint or null, ref, net: its name if the file says one, layer: its place in the layers of readStackup(), points, closed, fill, width, length }]
 */
export function drawnCopper(text) {
  const board = whole(text);
  const order = readStackup(text).layers.map((l) => l.name);
  const read = (items, more, place = (p) => p) => items.filter((item) => Array.isArray(item) && /^(gr|fp)_(line|arc|rect|poly|circle|curve)$/.test(item[0])).flatMap((item) => {
    // a drawing may be on two layers, such as copper and its opening in the mask
    const on = [layerOf(item), ...one(item, 'layers').slice(1)].map((name) => order.indexOf(name)).filter((i) => i !== -1);
    const found = on.length ? drawing(item) : null;
    if (!found) return [];
    const points = found.points.map(place);
    const length = lengthOf(found.closed ? [...points, points[0]] : points);
    if (!length) return [];
    return on.map((layer) => ({ ...more, net: one(item, 'net').at(-1) ?? null, layer, points, closed: Boolean(found.closed), fill: Boolean(found.fill), width: found.width, length }));
  });
  return [
    ...read(board, { part: null, ref: null }),
    ...all(board, 'footprint').flatMap((footprint, part) => {
      const ref = (all(footprint, 'property').find((p) => p[1] === 'Reference') ?? all(footprint, 'fp_text').find((t) => t[1] === 'reference'))?.[2] ?? '';
      return read(footprint, { part, ref }, placed(list(footprint, 'at')));
    }),
  ];
}

/** Areas that KiCad has not filled in this file, so nobody can say where their copper is -> [{ net, layer: place in the layers, polygon }] */
export function unfilledAreas(text) {
  const board = whole(text);
  const order = readStackup(text).layers.map((l) => l.name);
  const names = new Map(all(board, 'net').map(([, number, name]) => [number, name]));
  return all(board, 'zone').filter((zone) => !one(zone, 'keepout').length && !all(zone, 'filled_polygon').length).flatMap((zone) => {
    const [, first, second] = one(zone, 'net');
    const said = [layerOf(zone), ...one(zone, 'layers').slice(1)].filter(Boolean);
    const on = order.flatMap((name, i) => (said.includes(name) || said.includes('*.Cu') || (said.includes('F&B.Cu') && !name.startsWith('In')) ? [i] : []));
    return on.map((layer) => ({ net: one(zone, 'net_name')[1] || second || names.get(first) || first || '', layer, polygon: pointsIn(one(zone, 'polygon')) }));
  });
}
