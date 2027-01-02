// Reads what a KiCad board looks like: outline, copper, lettering and where its parts are.
// Lengths are in mm, x to the right and y down as in KiCad, with 0, 0 in the middle of the board.
import { all, numbers, one, parse } from './sexpr.js';

const SMOOTH = 0.02; // mm between an arc and the lines that stand for it
const JOIN = 0.02; // mm between ends that belong together
const isSilk = (layer) => /^[FB]\.Silk/i.test(layer);
const sideOf = (layer) => (layer.startsWith('B') ? 'back' : 'front');
const list = (item, name) => numbers(one(item, name));
export const layerOf = (item) => one(item, 'layer')[1] ?? '';

/** A move and a turn, as KiCad means them: degrees against the clock on the screen, with y down */
export const placed = ([x = 0, y = 0, angle = 0]) => {
  const [c, s] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  return ([px, py]) => [x + px * c + py * s, y - px * s + py * c];
};

export function arc([ax, ay], [bx, by], [cx, cy]) {
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-9) return [[ax, ay], [cx, cy]];
  const [a, b, c] = [ax * ax + ay * ay, bx * bx + by * by, cx * cx + cy * cy];
  const x = (a * (by - cy) + b * (cy - ay) + c * (ay - by)) / d;
  const y = (a * (cx - bx) + b * (ax - cx) + c * (bx - ax)) / d;
  const from = Math.atan2(ay - y, ax - x);
  const past = (angle) => (angle - from + 4 * Math.PI) % (2 * Math.PI);
  const end = past(Math.atan2(cy - y, cx - x));
  const sweep = past(Math.atan2(by - y, bx - x)) < end ? end : end - 2 * Math.PI;
  return round(x, y, Math.hypot(ax - x, ay - y), from, sweep);
}
export function round(x, y, r, from = 0, sweep = 2 * Math.PI) {
  const steps = Math.max(2, Math.ceil(Math.abs(sweep) / (2 * Math.acos(Math.max(1 - SMOOTH / Math.max(r, SMOOTH), 0)))));
  return Array.from({ length: steps + 1 }, (_, i) => [x + r * Math.cos(from + (sweep * i) / steps), y + r * Math.sin(from + (sweep * i) / steps)]);
}
const box = ([x1, y1], [x2, y2]) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
export const pointsIn = (item) => one(item, 'pts').slice(1).flatMap((p) => (p[0] === 'arc' ? arc(list(p, 'start'), list(p, 'mid'), list(p, 'end')) : [numbers(p)]));

/** A line, arc, circle, box or polygon, wherever it stands -> { points, closed, fill, width }, or null for something else */
export function drawing(item) {
  const kind = item[0].replace(/^(gr|fp)_/, '');
  const width = list(one(item, 'stroke'), 'width')[0] ?? list(item, 'width')[0] ?? 0;
  const fill = /yes|solid/.test(one(item, 'fill')[1] ?? '');
  if (kind === 'line') return { points: [list(item, 'start'), list(item, 'end')], width };
  if (kind === 'arc' && one(item, 'mid').length) return { points: arc(list(item, 'start'), list(item, 'mid'), list(item, 'end')), width };
  if (kind === 'rect') return { points: box(list(item, 'start'), list(item, 'end')), closed: true, fill, width };
  if (kind === 'poly') return { points: pointsIn(item), closed: true, fill, width };
  if (kind === 'circle') {
    const [x, y] = list(item, 'center');
    const [ex, ey] = list(item, 'end');
    return { points: round(x, y, Math.hypot(ex - x, ey - y)).slice(0, -1), closed: true, fill, width };
  }
  if (kind === 'curve') {
    const [a, b, c, d] = pointsIn(item);
    return { points: Array.from({ length: 25 }, (_, i) => { const t = i / 24; const u = 1 - t; return [0, 1].map((k) => u ** 3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * d[k]); }), width };
  }
  return null;
}

const close = ([ax, ay], [bx, by]) => Math.hypot(ax - bx, ay - by) < JOIN;
const area = (points) => Math.abs(points.reduce((sum, [x, y], i) => { const [nx, ny] = points[(i + 1) % points.length]; return sum + x * ny - nx * y; }, 0)) / 2;

/** Pieces in any order and direction -> { closed: [{ points, width }] (largest first), open: [{ points, width }] } */
function edgeLoops(pieces) {
  const closed = pieces.filter((p) => p.closed).map((p) => ({ points: p.points, width: p.width ?? 0 }));
  const pool = pieces.filter((p) => !p.closed).map((p) => ({ points: p.points, width: p.width ?? 0 }));
  const open = [];
  while (pool.length) {
    let { points: path, width } = pool.pop();
    for (let more = true; more && !close(path[0], path.at(-1));) {
      let i = pool.findIndex((p) => close(p.points[0], path.at(-1)) || close(p.points.at(-1), path.at(-1)));
      if (i !== -1) {
        const [next] = pool.splice(i, 1);
        path = path.concat((close(next.points[0], path.at(-1)) ? next.points : next.points.toReversed()).slice(1));
        width = Math.max(width, next.width);
        continue;
      }
      i = pool.findIndex((p) => close(p.points[0], path[0]) || close(p.points.at(-1), path[0]));
      more = i !== -1;
      if (more) {
        const [next] = pool.splice(i, 1);
        path = (close(next.points.at(-1), path[0]) ? next.points : next.points.toReversed()).slice(0, -1).concat(path);
        width = Math.max(width, next.width);
      }
    }
    if (path.length > 3 && close(path[0], path.at(-1))) closed.push({ points: path.slice(0, -1), width });
    else if (path.length >= 2) open.push({ points: path, width });
  }
  closed.sort((a, b) => area(b.points) - area(a.points));
  return { closed, open };
}

/** Strict ray-casting point-in-polygon check */
function insidePoly([px, py], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const bounds = (points) => points.reduce(([x1, y1, x2, y2], [x, y]) => [Math.min(x1, x), Math.min(y1, y), Math.max(x2, x), Math.max(y2, y)], [Infinity, Infinity, -Infinity, -Infinity]);

/** The corners of a pad around its own middle, before it is turned */
export function padShapes(pad) {
  const [w, h = w] = list(pad, 'size');
  const kind = pad[3];
  const corner = { circle: Math.min(w, h) / 2, oval: Math.min(w, h) / 2, roundrect: Math.min(w, h) * (list(pad, 'roundrect_rratio')[0] ?? 0.25) }[kind] ?? 0;
  const [x, y] = [w / 2 - corner, h / 2 - corner];
  const plain = corner
    ? [[x, y, 0], [-x, y, 1], [-x, -y, 2], [x, -y, 3]].flatMap(([cx, cy, q]) => round(cx, cy, corner, (q * Math.PI) / 2, Math.PI / 2))
    : box([-w / 2, -h / 2], [w / 2, h / 2]);
  if (kind !== 'custom') return [plain];
  return [plain, ...one(pad, 'primitives').slice(1).map(drawing).filter((d) => d?.closed && d.points.length > 2).map((d) => d.points)];
}

const isHidden = (item) => [item, one(item, 'effects')].some((x) => x.includes('hide') || one(x, 'hide')[1] === 'yes');

function lettering(item, text, at) {
  const effects = one(item, 'effects');
  const font = one(effects, 'font');
  const [h = 1, w = h] = list(font, 'size');
  const said = one(effects, 'justify').slice(1);
  return { text, at, size: [w, h], width: list(font, 'thickness')[0] ?? h * 0.15, mirror: said.includes('mirror'), justify: said.find((x) => x === 'left' || x === 'right') ?? 'center' };
}

/** The 3D models that a footprint names, with their place: mm and degrees as KiCad writes them. Before KiCad 5 the place was in inches */
const modelsOf = (footprint) => all(footprint, 'model').filter((m) => !m.includes('hide') && one(m, 'hide')[1] !== 'yes').map((m) => {
  const three = (name, usual) => { const [x, y, z] = numbers(one(one(m, name), 'xyz')); return z === undefined ? usual : [x, y, z]; };
  return {
    name: `${m[1]}`.replace(/^.*[/\\]/, '').replace(/\.[a-z]+$/i, ''),
    offset: three('offset', three('at', [0, 0, 0]).map((v) => v * 25.4)), rotate: three('rotate', [0, 0, 0]), scale: three('scale', [1, 1, 1]),
  };
});

/** What the board house was asked for: { mask, silk: colour words or #rrggbb, finish: 'ENIG' }, each only if the file says so */
function looks(board) {
  const setup = one(board, 'setup');
  const layers = all(one(setup, 'stackup'), 'layer');
  const colour = (name) => one(layers.find((l) => name.test(l[1])) ?? [], 'color')[1];
  const said = { mask: colour(/^F\.Mask/), silk: colour(/^F\.Silk/), finish: one(one(setup, 'stackup'), 'copper_finish')[1] };
  return Object.fromEntries(Object.entries(said).filter(([, v]) => v && !/^(none|not specified|user)$/i.test(v)));
}

/** Are vias under the solder mask? They are, unless the board says otherwise */
function viasCovered(board) {
  const setup = one(board, 'setup');
  if (one(one(setup, 'pcbplotparams'), 'viasonmask')[1] === 'true') return () => false;
  const usual = one(setup, 'tenting');
  return (via, side) => {
    const own = one(via, 'tenting');
    const said = [one(own, side)[1], own.length > 1 && !own.some(Array.isArray) ? (own.includes(side) ? 'yes' : 'no') : undefined].find((v) => v);
    return said ? said === 'yes' : usual.length <= 1 || usual.includes(side) || one(usual, side)[1] === 'yes';
  };
}

/**
 * -> { width, height, thickness, middle: where 0, 0 is in the file, looks, outline, holes, drills: [{ x, y, w, h, angle }], vias, front, back, parts }
 * front and back: { copper: [{ points, width }], pads: [polygon], zones: [polygon], silk: [{ points, width, closed, fill } or { text, at, size, ... }] }
 * vias: those of the drills that solder mask covers, { x, y, w, front, back }
 * parts: [{ ref, value, footprint, side, box: [x1, y1, x2, y2], at: [x, y, degrees], models: [{ name, offset, rotate, scale }],
 *   own: { box, drawn: is the box from the drawing of the body?, all: the box around everything that is drawn, pads: [{ number, name, kind, shape, at: [x, y], size: [w, h], turn, drill: [w, h] or null }] } in the footprint's own place }]
 */
export function readShape(text) {
  const board = parse(text);
  if (board?.[0] !== 'kicad_pcb') throw new Error('This is not a whole KiCad board file.');
  const sides = { front: { copper: [], pads: [], zones: [], silk: [] }, back: { copper: [], pads: [], zones: [], silk: [] } };
  const edges = [];
  const drills = [];
  const parts = [];

  const draw = (items, place = (p) => p) => {
    for (const item of items) {
      const layer = layerOf(item);
      if (layer !== 'Edge.Cuts' && !isSilk(layer)) continue;
      const found = drawing(item);
      if (!found) continue;
      found.points = found.points.map(place);
      if (layer === 'Edge.Cuts') edges.push(found);
      else sides[sideOf(layer)].silk.push(found);
    }
  };
  const lists = (from) => from.filter(Array.isArray);

  draw(lists(board));
  for (const item of all(board, 'gr_text')) if (isSilk(layerOf(item)) && !isHidden(item)) sides[sideOf(layerOf(item))].silk.push(lettering(item, item[1], list(item, 'at')));
  for (const item of [...all(board, 'segment'), ...all(board, 'arc')]) {
    if (!/^[FB]\.Cu$/.test(layerOf(item))) continue;
    const points = item[0] === 'arc' ? arc(list(item, 'start'), list(item, 'mid'), list(item, 'end')) : [list(item, 'start'), list(item, 'end')];
    sides[sideOf(layerOf(item))].copper.push({ points, width: list(item, 'width')[0] });
  }
  const covered = viasCovered(board);
  const vias = [];
  for (const via of all(board, 'via')) {
    const [[x, y], [size], [drill]] = [list(via, 'at'), list(via, 'size'), list(via, 'drill')];
    for (const [name, side] of Object.entries(sides)) {
      if (covered(via, name)) side.zones.push(round(x, y, size / 2).slice(0, -1)); // copper under the mask
      else side.pads.push(round(x, y, size / 2).slice(0, -1));
    }
    if (drill) drills.push({ x, y, w: drill, h: drill, angle: 0 });
    if (drill) vias.push({ x, y, w: drill, front: covered(via, 'front'), back: covered(via, 'back') });
  }
  for (const zone of all(board, 'zone')) {
    for (const filled of all(zone, 'filled_polygon')) {
      const layer = layerOf(filled) || layerOf(zone);
      if (/^[FB]\.Cu$/.test(layer)) sides[sideOf(layer)].zones.push(pointsIn(filled));
    }
  }

  for (const footprint of all(board, 'footprint')) {
    const at = list(footprint, 'at');
    const place = placed(at);
    const fields = Object.fromEntries(all(footprint, 'property').map((p) => [p[1], p[2]]));
    const texts = Object.fromEntries(all(footprint, 'fp_text').map((t) => [t[1], t[2]]));
    const ref = fields.Reference ?? texts.reference ?? '';
    const value = fields.Value ?? texts.value ?? '';
    draw(lists(footprint), place);
    for (const item of [...all(footprint, 'property'), ...all(footprint, 'fp_text')]) {
      if (!isSilk(layerOf(item)) || isHidden(item)) continue;
      const [x, y, angle = 0] = list(item, 'at'); // the angle is the board's already
      const words = item[2].replace(/\$\{REFERENCE\}|%R/g, ref).replace(/\$\{VALUE\}|%V/g, value);
      sides[sideOf(layerOf(item))].silk.push(lettering(item, words, [...place([x, y]), angle]));
    }
    const corners = [];
    const own = [];
    for (const pad of all(footprint, 'pad')) {
      const [px, py, angle = 0] = list(pad, 'at'); // as for texts
      const [x, y] = place([px, py]);
      const [hole] = [one(pad, 'drill')];
      const drill = numbers(hole.filter((v) => v !== 'oval'));
      if (drill.length) drills.push({ x, y, w: drill[0], h: drill[1] ?? drill[0], angle });
      const [ox = 0, oy = 0] = list(hole, 'offset');
      const layers = one(pad, 'layers').slice(1);
      const [w, h = w] = list(pad, 'size');
      if (pad[2] === 'np_thru_hole' && drill.length && Math.min(w, h) <= drill[0]) continue;
      if (layers.some((l) => /\.Cu$/.test(l))) own.push({ number: pad[1], name: one(pad, 'pinfunction')[1] ?? '', kind: pad[2], shape: pad[3], at: placed([px, py, angle - (at[2] ?? 0)])([ox, oy]), size: [w, h], turn: angle - (at[2] ?? 0), drill: drill.length ? [drill[0], drill[1] ?? drill[0]] : null });
      const turn = placed([x, y, angle]);
      const shapes = padShapes(pad).map((points) => points.map(([a, b]) => turn([a + ox, b + oy])));
      corners.push(...shapes.flat());
      for (const [side, copper] of [['front', /^(F|\*|F&B)\.Cu$/], ['back', /^(B|\*|F&B)\.Cu$/]]) if (layers.some((l) => copper.test(l))) sides[side].pads.push(...shapes);
    }
    if (!corners.length) continue;
    const outer = (name) => lists(footprint).filter((i) => name.test(layerOf(i))).map(drawing).filter(Boolean).flatMap((d) => d.points);
    const [body, yard] = [outer(/^[FB]\.Fab$/), outer(/^[FB]\.CrtYd$/)];
    const drawn = body.length ? body : yard;
    const every = outer(/^[FB]\.(Fab|CrtYd|Silk\w*)$/);
    const padCorners = own.flatMap(({ at: [x, y], size: [w, h], turn }) => box([-w / 2, -h / 2], [w / 2, h / 2]).map(placed([x, y, turn])));
    parts.push({
      ref, value, footprint: footprint[1], side: sideOf(layerOf(footprint)), box: bounds(drawn.length ? drawn.map(place) : corners), at: [at[0], at[1], at[2] ?? 0], models: modelsOf(footprint),
      own: { box: bounds(drawn.length ? drawn : padCorners), drawn: body.length > 0, all: bounds([...every, ...padCorners]), pads: own },
    });
  }

  if (!edges.length) throw new Error('This board has no outline. Draw one on the layer Edge.Cuts in KiCad.');
  const [x1, y1, x2, y2] = bounds(edges.flatMap((e) => e.points));
  const { closed: closedEdges, open: openEdges } = edgeLoops(edges);
  const [outlineItem, ...holeItems] = closedEdges;
  const outline = outlineItem?.points ?? box([x1, y1], [x2, y2]);
  const holes = holeItems.map((h) => h.points);
  const middle = [(x1 + x2) / 2, (y1 + y2) / 2];
  const move = ([x, y, ...rest]) => [x - middle[0], y - middle[1], ...rest];
  const interiorOpen = openEdges.filter(({ points }) => {
    const mid = points[Math.floor(points.length / 2)];
    const [mx, my] = points.length === 2 ? [(points[0][0] + points[1][0]) / 2, (points[0][1] + points[1][1]) / 2] : mid;
    return insidePoly([mx, my], outline);
  });
  const side = ({ copper, pads, zones, silk }) => ({
    copper: copper.map((c) => ({ ...c, points: c.points.map(move) })),
    pads: pads.map((p) => p.map(move)),
    zones: zones.map((p) => p.map(move)),
    silk: silk.map((s) => (s.points ? { ...s, points: s.points.map(move) } : { ...s, at: move(s.at) })),
  });
  return {
    width: x2 - x1,
    height: y2 - y1,
    thickness: list(one(board, 'general'), 'thickness')[0] ?? 1.6,
    middle,
    looks: looks(board),
    vias: vias.map((v) => ({ ...v, x: v.x - middle[0], y: v.y - middle[1] })),
    outline: outline.map(move),
    holes: holes.map((h) => h.map(move)),
    cutouts: holes.map((h) => h.map(move)),
    slots: [
      ...holeItems.map((h) => ({ points: h.points.map(move), width: h.width, closed: true })),
      ...interiorOpen.map((s) => ({ points: s.points.map(move), width: s.width, closed: false })),
    ],
    drills: drills.map((d) => ({ ...d, x: d.x - middle[0], y: d.y - middle[1] })),
    front: side(sides.front),
    back: side(sides.back),
    parts: parts.map((p) => ({ ...p, at: move(p.at), box: [p.box[0] - middle[0], p.box[1] - middle[1], p.box[2] - middle[0], p.box[3] - middle[1]] })),
  };
}
