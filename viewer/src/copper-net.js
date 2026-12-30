// The resistance of the copper between the pads of a net, for direct current at 20 °C.
//
// Tracks, vias and filled areas become a network of small resistors. Taking away one inner point after another,
// each time with new resistors between its neighbours, leaves the exact resistance between the pads. Lengths are in mm.
import { round } from './kicad-shape.js';
import { areaOf, boxOf, boxesMeet, crossing, edgesOf, isInside, isNear, nearest, stretches } from './plane.js';

export const RHO = 1.724e-5; // ohm mm, copper at 20 °C (IEC 60028). About 0.4 % more for each degree warmer
export const PLATING = 0.02; // mm of copper in a via, the average that IPC-6012 asks for in class 2
const MOST_CELLS = 30_000; // about, in the filled areas of one net
const FINEST = 0.1; // mm, the smallest cell
const TOUCH = 0.005; // mm between places that count as one

/** Points of the network. Those joined without resistance count as one */
class Points {
  #to = [];
  #size = [];
  add() {
    this.#size.push(1);
    return this.#to.push(this.#to.length) - 1;
  }
  find(i) {
    while (this.#to[i] !== i) i = this.#to[i] = this.#to[this.#to[i]];
    return i;
  }
  join(a, b) {
    const [to, from] = [this.find(a), this.find(b)];
    if (to === from) return;
    this.#to[from] = to;
    this.#size[to] += this.#size[from];
  }
  isAlone(i) { return this.#size[this.find(i)] === 1; }
  get length() { return this.#to.length; }
}

/**
 * The pads that are joined without the board's copper are one terminal. joins(ref) says what a part joins: 'net', all its
 * pads on one net; 'pin', only pads with one number, as in a connector; or nothing, when it is not on the board
 */
export function terminalsOf(net, joins = () => 'pin') {
  const found = new Map();
  net.pads.forEach((pad, i) => {
    const key = { net: `${pad.part}`, pin: `${pad.part} ${pad.number}` }[joins(pad.ref)] ?? i;
    if (!found.has(key)) found.set(key, { ref: pad.ref, pads: [], places: [] });
    const terminal = found.get(key);
    if (!terminal.pads.includes(pad.number)) terminal.pads.push(pad.number);
    terminal.places.push(i);
  });
  return [...found.values()];
}

export const cellOf = (net) => Math.max(FINEST, Math.sqrt(net.fills.reduce((sum, f) => sum + areaOf(f.polygon), 0) / MOST_CELLS));

/**
 * A grid of square cells over the filled areas of one layer. Two neighbours conduct by the length of their common
 * edge that lies on copper, so that a strip narrower than a cell comes out right too, in any direction.
 */
class Grid {
  cells = new Map(); // 'column row' -> { point, at, links: [left, right, up, down] }
  cuts = []; // straight cuts across the copper: { line, width, links }
  #pairs = []; // [cell, cell, siemens]
  #under = new Map(); // cell -> the polygon of the pad or via that it belongs to

  constructor(polygons, layer, thickness, size, points) {
    Object.assign(this, { polygons, layer, thickness, size, points });
    const [left, top, ...high] = boxOf(polygons.flat());
    this.from = [left - size * 0.4871, top - size * 0.5237]; // no grid line runs along an edge of the copper
    for (const axis of [0, 1]) {
      for (let n = 1, at; (at = this.from[axis] + n * size) < high[axis]; n++) {
        for (const [start, end] of stretches(polygons, axis, at)) this.#cut(axis, n, at, start, end);
      }
    }
  }

  #cut(axis, n, at, start, end) {
    const { size, from } = this;
    const links = [];
    for (let k = Math.floor((start - from[1 - axis]) / size); from[1 - axis] + k * size < end; k++) {
      const edge = Math.min(end, from[1 - axis] + (k + 1) * size) - Math.max(start, from[1 - axis] + k * size);
      if (edge < 1e-6) continue;
      const [a, b] = axis ? [this.#cell(k, n - 1), this.#cell(k, n)] : [this.#cell(n - 1, k), this.#cell(n, k)];
      links.push(this.#pairs.push([a, b, (this.thickness * edge) / (RHO * size)]) - 1);
      a.links[axis * 2 + 1] = b.links[axis * 2] = links.at(-1);
    }
    this.cuts.push({ line: axis ? [[start, at], [end, at]] : [[at, start], [at, end]], width: end - start, links });
  }

  #cell(column, row) {
    const key = `${column} ${row}`;
    if (!this.cells.has(key)) this.cells.set(key, { point: this.points.add(), at: [column, row].map((k, i) => this.from[i] + (k + 0.5) * this.size), links: [-1, -1, -1, -1] });
    return this.cells.get(key);
  }

  /** The cells whose middle is at most so far from p in x and in y */
  *#around(p, reach) {
    const [columns, rows] = [0, 1].map((k) => [p[k] - reach[k], p[k] + reach[k]].map((v) => Math.floor((v - this.from[k]) / this.size)));
    for (let c = columns[0]; c <= columns[1]; c++) for (let r = rows[0]; r <= rows[1]; r++) if (this.cells.has(`${c} ${r}`)) yield this.cells.get(`${c} ${r}`);
  }

  /** The copper under a pad or via belongs to it */
  cover({ polygon, point, box: [x1, y1, x2, y2] }) {
    const middle = [(x1 + x2) / 2, (y1 + y2) / 2];
    const within = [...this.#around(middle, [(x2 - x1) / 2, (y2 - y1) / 2])].filter((cell) => isInside(polygon, cell.at));
    // smaller than a cell
    if (!within.length && this.has(middle)) within.push(...this.#around(middle, [0, 0]));
    for (const cell of within) {
      this.#under.set(cell, polygon);
      this.points.join(point, cell.point);
    }
  }

  has(p, reach = 0) { return this.polygons.some((polygon) => isNear(polygon, p, reach)); }

  /** The end of a track joins the cells along a line across the track, or else the nearest one */
  meet({ p, point }, { a, b, width }) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [dx, dy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const near = [...this.#around(p, [width / 2 + this.size, width / 2 + this.size])].map((cell) => {
      const [x, y] = [cell.at[0] - p[0], cell.at[1] - p[1]];
      return { cell, away: Math.hypot(x, y), across: Math.abs(x * dx + y * dy) <= this.size / 2 && Math.abs(x * dy - y * dx) <= width / 2 };
    }).sort((one, other) => one.away - other.away);
    for (const { cell } of near.filter(({ across }, i) => !i || across)) this.points.join(point, cell.point);
  }

  /** Gives every pair of neighbours to link(). On the way out of a pad only the part outside it counts */
  connect(link) {
    const outside = (cell, other) => {
      const polygon = this.#under.get(cell);
      if (!polygon || polygon === this.#under.get(other)) return 1;
      let [low, high] = [0, 1];
      for (let i = 0; i < 6; i++) {
        const t = (low + high) / 2;
        if (isInside(polygon, [0, 1].map((k) => cell.at[k] + t * (other.at[k] - cell.at[k])))) low = t; else high = t;
      }
      return 1 - high;
    };
    const place = this.#pairs.map(([a, b, siemens]) => link(a.point, b.point, siemens / Math.max(0.05, outside(a, b) + outside(b, a) - 1)));
    for (const thing of [...this.cuts, ...this.cells.values()]) thing.links = thing.links.map((i) => place[i] ?? -1);
  }
}

/**
 * -> { points: how many, links: [[point, point, siemens]], terminals: [point], tracks, cuts, cells }
 * tracks: [{ layer, line, width, length, links }], cuts: [{ layer, line, width, links }] and cells: [{ layer, at, size, links }]
 * tell where the current is: a track has one link, a cut has all links that cross it, a cell those to its neighbours
 */
export function networkOf(net, { layers, gaps }, terminals = terminalsOf(net), size = cellOf(net)) {
  const points = new Points();
  const links = [];
  const link = (a, b, siemens) => links.push([a, b, siemens]) - 1;

  // pads and vias conduct perfectly, and so does all copper under them
  const lands = []; // { polygon, box, point, layer }
  const land = (polygon, point, layer) => lands.push({ polygon, box: boxOf(polygon), point, layer });
  const ends = terminals.map(({ places }) => {
    const point = points.add();
    for (const { polygons, layers: on } of places.map((i) => net.pads[i])) for (const layer of on) for (const polygon of polygons) land(polygon, point, layer);
    return point;
  });
  const vias = []; // { at, drill, links: one for each step from a layer to the next }
  for (const { at: [x, y], radius, drill, layers: on } of net.vias) {
    const own = vias[vias.push({ at: [x, y], drill, links: [] }) - 1].links;
    on.forEach((layer, i) => {
      const point = points.add();
      land(round(x, y, radius).slice(0, -1), point, layer);
      if (i) own.push(link(point - 1, point, (Math.PI * PLATING * (drill + PLATING)) / (RHO * gaps[layer - 1])));
    });
  }
  const landsOn = layers.map((_, layer) => lands.filter((l) => l.layer === layer));
  for (const own of landsOn) {
    own.forEach((a, i) => own.slice(i + 1).forEach((b) => {
      if (a.point !== b.point && boxesMeet(a.box, b.box) && (b.polygon.some((p) => isInside(a.polygon, p)) || a.polygon.some((p) => isInside(b.polygon, p)))) points.join(a.point, b.point);
    }));
  }
  const grids = layers.map(({ thickness }, layer) => {
    const polygons = net.fills.filter((f) => f.layer === layer).map((f) => f.polygon);
    if (!polygons.length) return null;
    const grid = new Grid(polygons, layer, thickness, size, points);
    landsOn[layer].forEach((l) => grid.cover(l));
    return grid;
  });

  // every track with its marks: the places where something joins it
  const tracks = net.tracks.filter(({ a, b }) => a[0] !== b[0] || a[1] !== b[1]).map((track) => {
    const marks = [];
    const mark = (t) => {
      const p = [0, 1].map((k) => track.a[k] + t * (track.b[k] - track.a[k]));
      const same = marks.find((m) => Math.hypot(m.p[0] - p[0], m.p[1] - p[1]) < 1e-6);
      return same ?? marks[marks.push({ t, p, point: points.add() }) - 1];
    };
    return { track, box: boxOf([track.a, track.b]), marks, mark, ends: [mark(0), mark(1)] };
  });
  const join = (end, other, most) => {
    const { t, away } = nearest(other.track.a, other.track.b, end.p);
    if (away <= most) points.join(other.mark(t).point, end.point);
  };
  /** The other tracks of its layer that an end of it may touch, or that cross it */
  const beside = ({ track, box: [x1, y1, x2, y2] }) => tracks.filter((other) => {
    const reach = other.track.width / 2;
    return other.track !== track && other.track.layer === track.layer && boxesMeet([x1 - reach, y1 - reach, x2 + reach, y2 + reach], other.box);
  });
  tracks.forEach((one) => {
    for (const other of beside(one)) {
      one.ends.forEach((end) => join(end, other, TOUCH));
      const cross = crossing(one.track.a, one.track.b, other.track.a, other.track.b);
      if (cross) points.join(one.mark(cross.t).point, other.mark(cross.u).point);
    }
    for (const end of one.ends) for (const l of landsOn[one.track.layer]) if (isInside(l.polygon, end.p)) points.join(l.point, end.point);
  });
  // an end that is on nothing yet may still touch something with its round tip
  for (const one of tracks) {
    const { track, ends: own } = one;
    const [tip, grid] = [track.width / 2, grids[track.layer]];
    for (const end of own) {
      if (!points.isAlone(end.point) || grid?.has(end.p)) continue;
      const touched = landsOn[track.layer].find((l) => isNear(l.polygon, end.p, tip));
      if (touched) points.join(touched.point, end.point);
      else if (grid?.has(end.p, tip)) grid.meet(end, track);
      else for (const other of beside(one)) join(end, other, other.track.width / 2);
    }
  }

  const pieces = new Map();
  for (const { track, box, marks, mark } of tracks) {
    const { a, b, width, layer } = track;
    const grid = grids[layer];
    const under = landsOn[layer].filter((l) => boxesMeet(box, l.box));
    for (const polygon of [...under.map((l) => l.polygon), ...(grid?.polygons ?? [])]) {
      for (const [c, d] of edgesOf(polygon)) {
        const cross = crossing(a, b, c, d);
        if (cross) mark(cross.t);
      }
    }
    marks.sort((one, other) => one.t - other.t);
    marks.slice(1).forEach((to, i) => {
      const from = marks[i];
      const middle = [0, 1].map((k) => (from.p[k] + to.p[k]) / 2);
      const own = under.filter((l) => isInside(l.polygon, middle));
      for (const l of own) for (const end of [from, to]) points.join(l.point, end.point);
      if (own.length) return;
      if (grid?.has(middle)) return void [from, to].forEach((end) => grid.meet(end, track)); // part of the filled area
      // of two tracks on top of each other only the wider counts
      const key = [layer, ...middle, Math.hypot(to.p[0] - from.p[0], to.p[1] - from.p[1])].map((v) => v.toFixed(3)).join(' ');
      if (!(pieces.get(key)?.width >= width)) pieces.set(key, { layer, width, line: [from.p, to.p], ends: [from.point, to.point] });
    });
  }
  for (const piece of pieces.values()) {
    const [[ax, ay], [bx, by]] = piece.line;
    piece.length = Math.hypot(bx - ax, by - ay);
    piece.links = [link(...piece.ends, (piece.width * layers[piece.layer].thickness) / (RHO * piece.length))];
  }
  for (const grid of grids) grid?.connect(link);
  const own = (kind) => grids.flatMap((grid, layer) => (grid ? [...grid[kind].values()].map((thing) => ({ layer, size, ...thing })) : []));
  return {
    points: points.length,
    links: links.map(([a, b, siemens]) => [points.find(a), points.find(b), siemens]),
    terminals: ends.map((point) => points.find(point)),
    tracks: [...pieces.values()],
    vias,
    cuts: own('cuts'),
    cells: own('cells').map((cell) => ({ ...cell, point: points.find(cell.point) })),
  };
}

/**
 * Takes the points away, the one with the fewest neighbours first. One with conductances g1, g2, ... leaves behind
 * gi * gk / sum between each two of its neighbours.
 * -> { ohms: [[between terminals i and j, or Infinity]], volts(amps into each terminal) -> volts at each point }
 */
export function solve({ points, links, terminals }) {
  const near = Array.from({ length: points }, () => new Map());
  const group = new Points();
  for (let i = 0; i < points; i++) group.add();
  const more = (a, b, siemens) => near[a].set(b, (near[a].get(b) ?? 0) + siemens);
  for (const [a, b, siemens] of links) {
    if (a === b) continue;
    more(a, b, siemens);
    more(b, a, siemens);
    group.join(a, b);
  }
  const taken = []; // { i, sum, to, siemens }
  const queue = []; // points by how many neighbours they had when last looked at
  const put = (i) => (queue[near[i].size] ??= []).push(i);
  near.forEach((_, i) => put(i));
  for (let size = 1; size < queue.length;) {
    const i = queue[size]?.pop();
    if (i === undefined) size += 1;
    if (i === undefined || near[i].size !== size) continue;
    const others = [...near[i]];
    const sum = others.reduce((total, [, g]) => total + g, 0);
    taken.push({ i, sum, to: others.map(([k]) => k), siemens: others.map(([, g]) => g) });
    near[i].clear();
    others.forEach(([a, ga], n) => {
      near[a].delete(i);
      for (let k = n + 1; k < others.length; k++) {
        const [b, gb] = others[k];
        more(a, b, (ga * gb) / sum);
        more(b, a, (ga * gb) / sum);
      }
    });
    for (const [a] of others) put(a);
    size = Math.max(1, size - 1);
  }
  const volts = (amps) => {
    const into = new Float64Array(points);
    const v = new Float64Array(points);
    terminals.forEach((p, k) => { into[p] += amps[k]; });
    for (const { i, sum, to, siemens } of taken) for (let k = 0; k < to.length; k++) into[to[k]] += (into[i] * siemens[k]) / sum;
    for (const { i, sum, to, siemens } of taken.toReversed()) v[i] = to.reduce((total, p, k) => total + siemens[k] * v[p], into[i]) / sum;
    return v;
  };
  // 1 A into each terminal, and out at the last one that it hangs together with
  const last = terminals.map((p) => terminals.findLastIndex((q) => group.find(p) === group.find(q)));
  const seen = last.map((end, k) => {
    const v = volts(terminals.map((_, i) => (i === k) - (i === end)));
    return terminals.map((p) => v[p] - v[terminals[end]]);
  });
  const ohms = terminals.map((_, i) => terminals.map((__, k) => (last[i] === last[k] ? Math.max(0, seen[i][i] + seen[k][k] - 2 * seen[i][k]) : Infinity)));
  return { ohms, volts };
}
