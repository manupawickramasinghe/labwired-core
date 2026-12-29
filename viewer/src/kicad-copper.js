// Reads the copper of a KiCad board: tracks, vias, pads and filled areas, by net. Lengths are in mm, in the file's own place.
import { arc, layerOf, padShapes, placed, pointsIn } from './kicad-shape.js';
import { all, numbers, one, parse } from './sexpr.js';

const COPPER = 0.035; // mm, "1 oz": the usual copper, for a file that does not say
const list = (item, name) => numbers(one(item, name));

/** Copper layers from front to back, and the length of a via from each to the next */
function layersOf(board) {
  const stack = all(one(one(board, 'setup'), 'stackup'), 'layer');
  const thick = (item) => all(item, 'thickness').reduce((sum, t) => sum + Number(t[1]), 0); // some layers have two sheets
  const names = one(board, 'layers').slice(1).map((layer) => layer[1]);
  const inner = names.filter((name) => /^In\d+\.Cu$/.test(name)).sort((a, b) => a.slice(2, -3) - b.slice(2, -3));
  const layers = ['F.Cu', ...inner, 'B.Cu'].map((name) => ({ name, place: stack.findIndex((l) => l[1] === name) }));
  const even = (list(one(board, 'general'), 'thickness')[0] ?? 1.6) / (layers.length - 1);
  return {
    layers: layers.map(({ name, place }) => ({ name, thickness: (place !== -1 && thick(stack[place])) || COPPER })),
    gaps: layers.slice(1).map((to, i) => (layers[i].place !== -1 && to.place !== -1 && stack.slice(layers[i].place + 1, to.place).reduce((sum, l) => sum + thick(l), 0)) || even),
    assumed: layers.some(({ place }) => place === -1 || !thick(stack[place])),
  };
}

/**
 * -> { layers: [{ name, thickness }], gaps: [mm], assumed: true if the file does not say how thick the copper is, nets: [net] }
 * net: { name, pads: [{ part: which footprint, ref, number, layers, polygons }], tracks: [{ a, b, width, layer }], vias: [{ at, radius, drill, layers }],
 *        fills: [{ layer, polygon }], unfilled: true if an area of it is not filled in the file }. A layer is its place in layers.
 */
export function readCopper(text) {
  const board = parse(text);
  if (board?.[0] !== 'kicad_pcb') throw new Error('This is not a whole KiCad board file.');
  const about = layersOf(board);
  const order = about.layers.map((l) => l.name);
  const names = new Map(all(board, 'net').map(([, number, name]) => [number, name]));
  const nets = new Map();
  /** (net "GND") since KiCad 10. Before, (net 3 "GND") in a pad and (net 3) in a track, with a list of names */
  const netOf = (item) => {
    const [, first, second] = one(item, 'net');
    const name = second ?? names.get(first) ?? first;
    if (!name) return null;
    if (!nets.has(name)) nets.set(name, { name, pads: [], tracks: [], vias: [], fills: [], unfilled: false });
    return nets.get(name);
  };

  for (const [part, footprint] of all(board, 'footprint').entries()) {
    const place = placed(list(footprint, 'at'));
    const ref = (all(footprint, 'property').find((p) => p[1] === 'Reference') ?? all(footprint, 'fp_text').find((t) => t[1] === 'reference'))?.[2] ?? '';
    for (const pad of all(footprint, 'pad')) {
      const said = one(pad, 'layers');
      const layers = order.flatMap((name, i) => (said.includes(name) || said.includes('*.Cu') || (said.includes('F&B.Cu') && !name.startsWith('In')) ? [i] : []));
      if (!layers.length) continue;
      const [x, y, angle = 0] = list(pad, 'at');
      const [ox = 0, oy = 0] = list(one(pad, 'drill'), 'offset');
      const turn = placed([...place([x, y]), angle]);
      netOf(pad)?.pads.push({ part, ref, number: pad[1], layers, polygons: padShapes(pad).map((points) => points.map(([px, py]) => turn([px + ox, py + oy]))) });
    }
  }
  for (const item of [...all(board, 'segment'), ...all(board, 'arc')]) {
    const layer = order.indexOf(layerOf(item));
    if (layer === -1) continue;
    const points = item[0] === 'arc' ? arc(list(item, 'start'), list(item, 'mid'), list(item, 'end')) : [list(item, 'start'), list(item, 'end')];
    netOf(item)?.tracks.push(...points.slice(1).map((b, i) => ({ a: points[i], b, width: list(item, 'width')[0], layer })));
  }
  for (const via of all(board, 'via')) {
    const [from, to] = one(via, 'layers').slice(1).map((name) => order.indexOf(name)).sort((a, b) => a - b);
    netOf(via)?.vias.push({ at: list(via, 'at'), radius: list(via, 'size')[0] / 2, drill: list(via, 'drill')[0], layers: order.map((_, i) => i).slice(from, to + 1) });
  }
  // until KiCad 5 an area was drawn with a wide pen around its polygons, so they alone are too small
  const penned = list(board, 'version')[0] < 20210606;
  for (const zone of all(board, 'zone')) {
    const net = one(zone, 'keepout').length ? null : netOf(zone);
    if (!net) continue;
    const fills = penned && one(zone, 'filled_areas_thickness')[1] !== 'no' ? [] : all(zone, 'filled_polygon');
    if (!fills.length) net.unfilled = true;
    net.fills.push(...fills.map((fill) => ({ layer: order.indexOf(layerOf(fill) || layerOf(zone)), polygon: pointsIn(fill) })));
  }
  return { ...about, nets: [...nets.values()] };
}
