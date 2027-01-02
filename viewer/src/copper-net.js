// The resistance of the copper between the pads of a net, for direct current at 20 °C.
//
// Tracks, vias and filled areas become a network of small resistors. Taking away one inner point after another,
// each time with new resistors between its neighbours, leaves the exact resistance between the pads. Lengths are in mm.
import { round } from './kicad-shape.js';
import { areaOf, boxOf, boxesMeet, crossing, edgeIndex, isInside, nearest, polygonTester, stretchIndex } from './plane.js';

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

const KEY_BIAS = 0x40000;
const KEY_STRIDE = 0x80000;
const cellKey = (column, row) => {
  const c = column + KEY_BIAS, r = row + KEY_BIAS;
  return c >= 0 && c < KEY_STRIDE && r >= 0 && r < KEY_STRIDE ? c * KEY_STRIDE + r : `${column} ${row}`;
};

/**
 * A grid of square cells over the filled areas of one layer. Two neighbours conduct by the length of their common
 * edge that lies on copper, so that a strip narrower than a cell comes out right too, in any direction.
 */
class Grid {
  cells = new Map(); // numeric key -> { point, at, links: [left, right, up, down] }
  cuts = []; // straight cuts across the copper: { line, width, links }
  #pairs = []; // [cell, cell, siemens]
  #under = new Map(); // cell -> the polygon of the pad or via that it belongs to

  constructor(polygons, layer, thickness, size, points) {
    Object.assign(this, { polygons, layer, thickness, size, points });
    this.testers = polygons.map((polygon) => polygonTester(polygon));
    this.edgeIndex = edgeIndex(polygons);
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (let i = 0; i < this.testers.length; i++) {
      const b = this.testers[i].box;
      if (b[0] < left) left = b[0];
      if (b[1] < top) top = b[1];
      if (b[2] > right) right = b[2];
      if (b[3] > bottom) bottom = b[3];
    }
    const high = [right, bottom];
    this.from = [left - size * 0.4871, top - size * 0.5237]; // no grid line runs along an edge of the copper
    for (const axis of [0, 1]) {
      const getStretches = stretchIndex(polygons, axis);
      for (let n = 1, at; (at = this.from[axis] + n * size) < high[axis]; n++) {
        const list = getStretches(at);
        for (let i = 0; i < list.length; i++) this.#cut(axis, n, at, list[i][0], list[i][1]);
      }
    }
  }

  #cut(axis, n, at, start, end) {
    const { size, from } = this;
    const other = 1 - axis;
    const base = from[other];
    const cond = this.thickness / (RHO * size);
    const links = [];
    for (let k = Math.floor((start - base) / size); base + k * size < end; k++) {
      const lo = start > base + k * size ? start : base + k * size;
      const hi = end < base + (k + 1) * size ? end : base + (k + 1) * size;
      const edge = hi - lo;
      if (edge < 1e-6) continue;
      const a = axis ? this.#cell(k, n - 1) : this.#cell(n - 1, k);
      const b = axis ? this.#cell(k, n) : this.#cell(n, k);
      const idx = this.#pairs.push([a, b, cond * edge]) - 1;
      links.push(idx);
      a.links[axis * 2 + 1] = b.links[axis * 2] = idx;
    }
    this.cuts.push({ line: axis ? [[start, at], [end, at]] : [[at, start], [at, end]], width: end - start, links });
  }

  #cell(column, row) {
    const key = cellKey(column, row);
    let cell = this.cells.get(key);
    if (!cell) {
      cell = { point: this.points.add(), at: [this.from[0] + (column + 0.5) * this.size, this.from[1] + (row + 0.5) * this.size], links: [-1, -1, -1, -1] };
      this.cells.set(key, cell);
    }
    return cell;
  }

  /** Visits the cells whose middle is at most so far from p in x and in y */
  #eachAround(p, rx, ry, visit) {
    const c0 = Math.floor((p[0] - rx - this.from[0]) / this.size);
    const c1 = Math.floor((p[0] + rx - this.from[0]) / this.size);
    const r0 = Math.floor((p[1] - ry - this.from[1]) / this.size);
    const r1 = Math.floor((p[1] + ry - this.from[1]) / this.size);
    for (let c = c0; c <= c1; c++) {
      for (let r = r0; r <= r1; r++) {
        const cell = this.cells.get(cellKey(c, r));
        if (cell) visit(cell);
      }
    }
  }

  /** The copper under a pad or via belongs to it */
  cover({ polygon, point, box: [x1, y1, x2, y2] }) {
    const middle = [(x1 + x2) / 2, (y1 + y2) / 2];
    const rx = (x2 - x1) / 2, ry = (y2 - y1) / 2;
    let found = 0;
    this.#eachAround(middle, rx, ry, (cell) => {
      if (isInside(polygon, cell.at)) {
        this.#under.set(cell, polygon);
        this.points.join(point, cell.point);
        found++;
      }
    });
    // smaller than a cell
    if (!found && this.has(middle)) {
      this.#eachAround(middle, 0, 0, (cell) => {
        this.#under.set(cell, polygon);
        this.points.join(point, cell.point);
      });
    }
  }

  has(p, reach = 0) {
    for (let i = 0; i < this.testers.length; i++) {
      if (reach ? this.testers[i].near(p, reach) : this.testers[i].has(p)) return true;
    }
    return false;
  }

  /** The end of a track joins the cells along a line across the track, or else the nearest one */
  meet({ p, point }, { a, b, width }) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const dx = (b[0] - a[0]) / length, dy = (b[1] - a[1]) / length;
    const reach = width / 2 + this.size;
    const near = [];
    this.#eachAround(p, reach, reach, (cell) => {
      const x = cell.at[0] - p[0], y = cell.at[1] - p[1];
      near.push({ cell, away: Math.hypot(x, y), across: Math.abs(x * dx + y * dy) <= this.size / 2 && Math.abs(x * dy - y * dx) <= width / 2 });
    });
    near.sort((one, other) => one.away - other.away);
    for (let i = 0; i < near.length; i++) if (!i || near[i].across) this.points.join(point, near[i].cell.point);
  }

  /** Gives every pair of neighbours to link(). On the way out of a pad only the part outside it counts */
  connect(link) {
    const mid = [0, 0];
    const outside = (cell, other) => {
      const polygon = this.#under.get(cell);
      if (!polygon || polygon === this.#under.get(other)) return 1;
      const ax = cell.at[0], ay = cell.at[1];
      const dx = other.at[0] - ax, dy = other.at[1] - ay;
      let low = 0, high = 1;
      for (let i = 0; i < 6; i++) {
        const t = (low + high) / 2;
        mid[0] = ax + t * dx;
        mid[1] = ay + t * dy;
        if (isInside(polygon, mid)) low = t; else high = t;
      }
      return 1 - high;
    };
    const place = new Int32Array(this.#pairs.length);
    for (let i = 0; i < this.#pairs.length; i++) {
      const pair = this.#pairs[i];
      const a = pair[0], b = pair[1], siemens = pair[2];
      const frac = Math.max(0.05, outside(a, b) + outside(b, a) - 1);
      place[i] = link(a.point, b.point, siemens / frac);
    }
    for (let i = 0; i < this.cuts.length; i++) {
      const links = this.cuts[i].links;
      for (let k = 0; k < links.length; k++) links[k] = links[k] >= 0 ? place[links[k]] : -1;
    }
    for (const cell of this.cells.values()) {
      const links = cell.links;
      for (let k = 0; k < 4; k++) links[k] = links[k] >= 0 ? place[links[k]] : -1;
    }
  }
}

function landsInXRange(sortedLands, maxX2, x1, x2, visit) {
  // binary search first index where maxX2[i] >= x1
  let lo = 0, hi = sortedLands.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (maxX2[mid] < x1) lo = mid + 1; else hi = mid;
  }
  for (let i = lo; i < sortedLands.length; i++) {
    const l = sortedLands[i];
    if (l.box[0] > x2) break;
    visit(l);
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
  const lands = []; // { polygon, box, tester, point, layer }
  const land = (polygon, point, layer) => {
    const tester = polygonTester(polygon);
    lands.push({ polygon, box: tester.box, tester, point, layer });
  };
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
  const landsOn = layers.map((_, layer) => {
    const own = lands.filter((l) => l.layer === layer);
    own.sort((a, b) => a.box[0] - b.box[0]);
    return own;
  });
  const landsMaxX2 = landsOn.map((own) => {
    const max = new Float64Array(own.length);
    let m = -Infinity;
    for (let i = 0; i < own.length; i++) {
      if (own[i].box[2] > m) m = own[i].box[2];
      max[i] = m;
    }
    return max;
  });
  // Sweep-and-prune overlap join between pads/vias on the same layer
  for (const own of landsOn) {
    for (let i = 0; i < own.length; i++) {
      const a = own[i], ax2 = a.box[2];
      for (let j = i + 1; j < own.length; j++) {
        const b = own[j];
        if (b.box[0] > ax2) break;
        if (a.point !== b.point && boxesMeet(a.box, b.box) && (b.polygon.some((p) => a.tester.has(p)) || a.polygon.some((p) => b.tester.has(p)))) {
          points.join(a.point, b.point);
        }
      }
    }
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
      const px = track.a[0] + t * (track.b[0] - track.a[0]);
      const py = track.a[1] + t * (track.b[1] - track.a[1]);
      for (let i = 0; i < marks.length; i++) {
        if (Math.hypot(marks[i].p[0] - px, marks[i].p[1] - py) < 1e-6) return marks[i];
      }
      const created = { t, p: [px, py], point: points.add() };
      marks.push(created);
      return created;
    };
    const box = boxOf([track.a, track.b]);
    const half = track.width / 2;
    return { track, box, loX: box[0] - half, hiX: box[2] + half, marks, mark, ends: [mark(0), mark(1)] };
  });
  const join = (end, other, most) => {
    const { t, away } = nearest(other.track.a, other.track.b, end.p);
    if (away <= most) points.join(other.mark(t).point, end.point);
  };
  // Group and sweep-index tracks by layer for O(T log T + overlaps) beside() queries
  const tracksOn = layers.map((_, layer) => {
    const own = tracks.filter((t) => t.track.layer === layer);
    own.sort((a, b) => a.loX - b.loX);
    return own;
  });
  const tracksMaxHiX = tracksOn.map((own) => {
    const max = new Float64Array(own.length);
    let m = -Infinity;
    for (let i = 0; i < own.length; i++) {
      if (own[i].hiX > m) m = own[i].hiX;
      max[i] = m;
    }
    return max;
  });
  const forEachBeside = (one, visit) => {
    const layer = one.track.layer;
    const own = tracksOn[layer];
    const maxHiX = tracksMaxHiX[layer];
    const x1 = one.box[0], y1 = one.box[1], x2 = one.box[2], y2 = one.box[3];
    // binary search first index where maxHiX[i] >= x1
    let lo = 0, hi = own.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (maxHiX[mid] < x1) lo = mid + 1; else hi = mid;
    }
    for (let i = lo; i < own.length; i++) {
      const other = own[i];
      if (other.loX > x2) break;
      if (other.track === one.track) continue;
      const reach = other.track.width / 2;
      if (other.box[2] + reach >= x1 && other.box[0] - reach <= x2 && other.box[3] + reach >= y1 && other.box[1] - reach <= y2) {
        visit(other);
      }
    }
  };
  for (let i = 0; i < tracks.length; i++) {
    const one = tracks[i];
    const layer = one.track.layer;
    forEachBeside(one, (other) => {
      for (let e = 0; e < 2; e++) join(one.ends[e], other, TOUCH);
      const cross = crossing(one.track.a, one.track.b, other.track.a, other.track.b);
      if (cross) points.join(one.mark(cross.t).point, other.mark(cross.u).point);
    });
    const ownLands = landsOn[layer];
    const maxX2 = landsMaxX2[layer];
    for (let e = 0; e < 2; e++) {
      const end = one.ends[e];
      const ex = end.p[0], ey = end.p[1];
      landsInXRange(ownLands, maxX2, ex, ex, (l) => {
        if (ey >= l.box[1] && ey <= l.box[3] && l.tester.has(end.p)) points.join(l.point, end.point);
      });
    }
  }
  // an end that is on nothing yet may still touch something with its round tip
  for (let i = 0; i < tracks.length; i++) {
    const one = tracks[i];
    const { track, ends: own } = one;
    const tip = track.width / 2, grid = grids[track.layer];
    const ownLands = landsOn[track.layer];
    const maxX2 = landsMaxX2[track.layer];
    for (let e = 0; e < 2; e++) {
      const end = own[e];
      if (!points.isAlone(end.point) || grid?.has(end.p)) continue;
      let touched = null;
      landsInXRange(ownLands, maxX2, end.p[0] - tip, end.p[0] + tip, (l) => {
        if (!touched && end.p[1] >= l.box[1] - tip && end.p[1] <= l.box[3] + tip && l.tester.near(end.p, tip)) touched = l;
      });
      if (touched) points.join(touched.point, end.point);
      else if (grid?.has(end.p, tip)) grid.meet(end, track);
      else forEachBeside(one, (other) => join(end, other, other.track.width / 2));
    }
  }

  const pieces = new Map();
  for (let ti = 0; ti < tracks.length; ti++) {
    const { track, box, marks, mark } = tracks[ti];
    const { a, b, width, layer } = track;
    const grid = grids[layer];
    const under = [];
    landsInXRange(landsOn[layer], landsMaxX2[layer], box[0], box[2], (l) => {
      if (boxesMeet(box, l.box)) under.push(l);
    });
    for (let u = 0; u < under.length; u++) {
      const poly = under[u].polygon;
      for (let i = 0, n = poly.length, j = n - 1; i < n; j = i++) {
        const cross = crossing(a, b, poly[j], poly[i]);
        if (cross) mark(cross.t);
      }
    }
    if (grid) grid.edgeIndex.forEachCrossing(a, b, box, (t) => mark(t));
    marks.sort((one, other) => one.t - other.t);
    for (let i = 1; i < marks.length; i++) {
      const from = marks[i - 1], to = marks[i];
      const middle = [(from.p[0] + to.p[0]) / 2, (from.p[1] + to.p[1]) / 2];
      let inLand = false;
      for (let u = 0; u < under.length; u++) {
        const l = under[u];
        if (l.tester.has(middle)) {
          points.join(l.point, from.point);
          points.join(l.point, to.point);
          inLand = true;
        }
      }
      if (inLand) continue;
      if (grid?.has(middle)) {
        grid.meet(from, track);
        grid.meet(to, track);
        continue; // part of the filled area
      }
      // of two tracks on top of each other only the wider counts
      const key = `${layer} ${middle[0].toFixed(3)} ${middle[1].toFixed(3)} ${Math.hypot(to.p[0] - from.p[0], to.p[1] - from.p[1]).toFixed(3)}`;
      if (!(pieces.get(key)?.width >= width)) pieces.set(key, { layer, width, line: [from.p, to.p], ends: [from.point, to.point] });
    }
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

const EXACT_LIMIT = 500;
const PCG_TOL = 1e-9;
const PCG_MAX_ITER = 500;
const MAX_COARSE = 250;
const BASIS_CACHE_BYTES = 64 * 1024 * 1024;
const BATCH_MAX = 39;

function checkAbort(signal) {
  if (signal?.aborted) {
    const error = new Error('Copper solve cancelled');
    error.name = 'AbortError';
    throw error;
  }
}

function solveExact(points, links, terminals, { onProgress, signal } = {}) {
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
  checkAbort(signal);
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
    checkAbort(signal);
    const v = volts(terminals.map((_, i) => (i === k) - (i === end)));
    return terminals.map((p) => v[p] - v[terminals[end]]);
  });
  onProgress?.({ phase: 'solve', done: terminals.length, total: terminals.length });
  const ohms = terminals.map((_, i) => terminals.map((__, k) => (last[i] === last[k] ? Math.max(0, seen[i][i] + seen[k][k] - 2 * seen[i][k]) : Infinity)));
  return { ohms, volts };
}

/** Exact zero-fill-in degree-1 (leaf) and degree-2 (series) elimination over flat adjacency arrays */
function reduceSeriesParallel(points, links) {
  const nbrs = Array.from({ length: points }, () => []);
  const conds = Array.from({ length: points }, () => []);
  const addEdge = (a, b, g) => {
    const na = nbrs[a], ca = conds[a];
    for (let i = 0; i < na.length; i++) {
      if (na[i] === b) { ca[i] += g; return; }
    }
    na.push(b); ca.push(g);
  };
  const delEdge = (a, b) => {
    const na = nbrs[a], ca = conds[a];
    for (let i = 0; i < na.length; i++) {
      if (na[i] === b) {
        const last = na.length - 1;
        if (i !== last) { na[i] = na[last]; ca[i] = ca[last]; }
        na.pop(); ca.pop();
        return;
      }
    }
  };
  const group = new Points();
  for (let i = 0; i < points; i++) group.add();
  for (let k = 0; k < links.length; k++) {
    const link = links[k];
    const a = link[0], b = link[1], g = link[2];
    if (a === b || !(g > 0)) continue;
    addEdge(a, b, g);
    addEdge(b, a, g);
    group.join(a, b);
  }
  const alive = new Uint8Array(points).fill(1);
  const queued = new Uint8Array(points);
  const queue = [];
  for (let i = 0; i < points; i++) {
    const d = nbrs[i].length;
    if (d === 1 || d === 2) { queue.push(i); queued[i] = 1; }
  }
  const elimNode = [];
  const elimSum = [];
  const elimA = [];
  const elimGa = [];
  const elimB = [];
  const elimGb = [];
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    queued[i] = 0;
    if (!alive[i]) continue;
    const ni = nbrs[i], ci = conds[i];
    const d = ni.length;
    if (d === 1) {
      const a = ni[0], ga = ci[0];
      alive[i] = 0;
      ni.length = 0; ci.length = 0;
      delEdge(a, i);
      elimNode.push(i); elimSum.push(ga); elimA.push(a); elimGa.push(ga); elimB.push(-1); elimGb.push(0);
      const da = nbrs[a].length;
      if (alive[a] && !queued[a] && (da === 1 || da === 2)) { queue.push(a); queued[a] = 1; }
    } else if (d === 2) {
      const a = ni[0], ga = ci[0];
      const b = ni[1], gb = ci[1];
      const sum = ga + gb;
      alive[i] = 0;
      ni.length = 0; ci.length = 0;
      delEdge(a, i);
      delEdge(b, i);
      if (a !== b) {
        const gNew = (ga * gb) / sum;
        addEdge(a, b, gNew);
        addEdge(b, a, gNew);
      }
      elimNode.push(i); elimSum.push(sum); elimA.push(a); elimGa.push(ga); elimB.push(b); elimGb.push(gb);
      const da = nbrs[a].length;
      if (alive[a] && !queued[a] && (da === 1 || da === 2)) { queue.push(a); queued[a] = 1; }
      const db = nbrs[b].length;
      if (alive[b] && !queued[b] && (db === 1 || db === 2)) { queue.push(b); queued[b] = 1; }
    }
  }
  return {
    group, nbrs, conds, alive,
    nElim: elimNode.length,
    elimNode: Int32Array.from(elimNode),
    elimSum: Float64Array.from(elimSum),
    elimA: Int32Array.from(elimA),
    elimGa: Float64Array.from(elimGa),
    elimB: Int32Array.from(elimB),
    elimGb: Float64Array.from(elimGb),
  };
}

function buildComponentCsr(nodes, refNode, nbrs, conds, toLocal) {
  let m = 0;
  for (let i = 0; i < nodes.length; i++) {
    const u = nodes[i];
    if (u !== refNode) toLocal[u] = m++;
  }
  const rowPtr = new Int32Array(m + 1);
  const diag = new Float64Array(m);
  const invDiag = new Float64Array(m);
  const diagStart = new Int32Array(m);
  const colList = [];
  const valList = [];
  const seen = new Int32Array(m).fill(-1);
  for (let li = 0, idx = 0; idx < nodes.length; idx++) {
    const u = nodes[idx];
    if (u === refNode) continue;
    rowPtr[li] = colList.length;
    const nu = nbrs[u], cu = conds[u];
    const start = colList.length;
    let d = 0;
    for (let k = 0; k < nu.length; k++) {
      const g = cu[k];
      d += g;
      const lb = toLocal[nu[k]];
      if (lb < 0) continue;
      if (seen[lb] >= start) valList[seen[lb]] -= g;
      else { seen[lb] = colList.length; colList.push(lb); valList.push(-g); }
    }
    const end = colList.length;
    for (let a = start + 1; a < end; a++) {
      const ca = colList[a], va = valList[a];
      let b = a - 1;
      while (b >= start && colList[b] > ca) { colList[b + 1] = colList[b]; valList[b + 1] = valList[b]; b--; }
      colList[b + 1] = ca; valList[b + 1] = va;
    }
    let ds = start;
    for (let a = start; a < end; a++) if (colList[a] < li) ds = a + 1;
    diag[li] = d;
    invDiag[li] = 1 / d;
    diagStart[li] = ds;
    li++;
  }
  rowPtr[m] = colList.length;
  return { m, rowPtr, diag, invDiag, diagStart, colIdx: Int32Array.from(colList), vals: Float64Array.from(valList) };
}

function factorDenseCholesky(level) {
  const { m, rowPtr, diag, diagStart, colIdx, vals } = level;
  const L = new Float64Array(m * m);
  for (let i = 0; i < m; i++) {
    L[i * m + i] = diag[i];
    for (let p = rowPtr[i], ds = diagStart[i]; p < ds; p++) L[i * m + colIdx[p]] = vals[p];
  }
  for (let i = 0; i < m; i++) {
    const rowI = i * m;
    for (let j = 0; j < i; j++) {
      const rowJ = j * m;
      let s = L[rowI + j];
      for (let k = 0; k < j; k++) s -= L[rowI + k] * L[rowJ + k];
      L[rowI + j] = s / L[rowJ + j];
    }
    let d = L[rowI + i];
    for (let k = 0; k < i; k++) { const v = L[rowI + k]; d -= v * v; }
    L[rowI + i] = d > 0 ? Math.sqrt(d) : 1e-12;
  }
  return L;
}

function solveDenseBatch(L, m, b, x, kLen) {
  for (let i = 0; i < m; i++) {
    const rowI = i * m, base = i * kLen, inv = 1 / L[rowI + i];
    for (let k = 0; k < kLen; k++) x[base + k] = b[base + k];
    for (let j = 0; j < i; j++) {
      const lij = L[rowI + j], jBase = j * kLen;
      for (let k = 0; k < kLen; k++) x[base + k] -= lij * x[jBase + k];
    }
    for (let k = 0; k < kLen; k++) x[base + k] *= inv;
  }
  for (let i = m - 1; i >= 0; i--) {
    const rowI = i * m, base = i * kLen, inv = 1 / L[rowI + i];
    for (let k = 0; k < kLen; k++) x[base + k] *= inv;
    for (let j = 0; j < i; j++) {
      const lij = L[rowI + j], jBase = j * kLen;
      for (let k = 0; k < kLen; k++) x[jBase + k] -= lij * x[base + k];
    }
  }
}

function aggregatePairwise(level) {
  const { m, rowPtr, diag, colIdx, vals } = level;
  const agg = new Int32Array(m).fill(-1);
  let nCoarse = 0;
  for (let i = 0; i < m; i++) {
    if (agg[i] >= 0) continue;
    let bestJ = -1, bestW = 0;
    const di = diag[i];
    for (let p = rowPtr[i], end = rowPtr[i + 1]; p < end; p++) {
      const j = colIdx[p];
      if (agg[j] >= 0) continue;
      const g = -vals[p];
      if (g > bestW && g >= 0.02 * Math.min(di, diag[j])) { bestW = g; bestJ = j; }
    }
    const id = nCoarse++;
    agg[i] = id;
    if (bestJ >= 0) agg[bestJ] = id;
  }
  return { agg, nCoarse };
}

function buildCoarseLevel(fine, agg, nCoarse) {
  const { m, rowPtr, diag, colIdx, vals } = fine;
  const cDiag = new Float64Array(nCoarse);
  const cEdges = Array.from({ length: nCoarse }, () => []);
  const cGs = Array.from({ length: nCoarse }, () => []);
  for (let i = 0; i < m; i++) {
    const ci = agg[i];
    let d = diag[i];
    for (let p = rowPtr[i], end = rowPtr[i + 1]; p < end; p++) {
      const cj = agg[colIdx[p]];
      if (cj === ci) d += vals[p];
      else { cEdges[ci].push(cj); cGs[ci].push(vals[p]); }
    }
    cDiag[ci] += d;
  }
  const cRowPtr = new Int32Array(nCoarse + 1);
  const cInvDiag = new Float64Array(nCoarse);
  const cDiagStart = new Int32Array(nCoarse);
  const colList = [], valList = [];
  const seen = new Int32Array(nCoarse).fill(-1);
  for (let ci = 0; ci < nCoarse; ci++) {
    cRowPtr[ci] = colList.length;
    cInvDiag[ci] = 1 / cDiag[ci];
    const start = colList.length;
    const nbrs = cEdges[ci], gs = cGs[ci];
    for (let k = 0; k < nbrs.length; k++) {
      const cj = nbrs[k];
      if (seen[cj] >= start) valList[seen[cj]] += gs[k];
      else { seen[cj] = colList.length; colList.push(cj); valList.push(gs[k]); }
    }
    const end = colList.length;
    for (let a = start + 1; a < end; a++) {
      const ca = colList[a], va = valList[a];
      let b = a - 1;
      while (b >= start && colList[b] > ca) { colList[b + 1] = colList[b]; valList[b + 1] = valList[b]; b--; }
      colList[b + 1] = ca; valList[b + 1] = va;
    }
    let ds = start;
    for (let a = start; a < end; a++) if (colList[a] < ci) ds = a + 1;
    cDiagStart[ci] = ds;
  }
  cRowPtr[nCoarse] = colList.length;
  return { m: nCoarse, rowPtr: cRowPtr, diag: cDiag, invDiag: cInvDiag, diagStart: cDiagStart, colIdx: Int32Array.from(colList), vals: Float64Array.from(valList) };
}

function buildAmgHierarchy(fine) {
  const levels = [fine];
  for (let depth = 0; depth < 12; depth++) {
    const cur = levels[depth];
    if (cur.m <= MAX_COARSE) break;
    const p1 = aggregatePairwise(cur);
    let agg = p1.agg, nCoarse = p1.nCoarse;
    if (nCoarse > MAX_COARSE) {
      const c1 = buildCoarseLevel(cur, p1.agg, p1.nCoarse);
      const p2 = aggregatePairwise(c1);
      const merged = new Int32Array(cur.m);
      for (let i = 0; i < cur.m; i++) merged[i] = p2.agg[p1.agg[i]];
      agg = merged; nCoarse = p2.nCoarse;
    }
    if (nCoarse >= cur.m * 0.85) break;
    cur.agg = agg;
    levels.push(buildCoarseLevel(cur, agg, nCoarse));
  }
  levels[levels.length - 1].chol = factorDenseCholesky(levels[levels.length - 1]);
  return levels;
}

function ensureAmgBuffers(levels, kLen) {
  for (let d = 1; d < levels.length; d++) {
    const lv = levels[d];
    const need = lv.m * kLen;
    if (!lv.b || lv.b.length < need) {
      lv.b = new Float64Array(need);
      lv.x = new Float64Array(need);
    }
  }
  const fine = levels[0];
  const need = fine.m * kLen;
  if (!fine.x || fine.x.length < need) fine.x = new Float64Array(need);
}

/** Symmetric V-cycle with exact -Ux residual after initial forward GS and over-relaxed coarse correction (Notay's AGMG) */
function amgCycleBatch(levels, depth, kLen, alphaC) {
  const lv = levels[depth];
  const { m, rowPtr, invDiag, diagStart, colIdx, vals, b, x } = lv;
  if (depth === levels.length - 1) {
    solveDenseBatch(lv.chol, m, b, x, kLen);
    return;
  }
  const coarse = levels[depth + 1];
  const cb = coarse.b, cx = coarse.x, agg = lv.agg;
  // Pre-smooth: 1 forward Gauss-Seidel sweep starting from x = 0
  for (let i = 0; i < m; i++) {
    const base = i * kLen, invD = invDiag[i];
    for (let k = 0; k < kLen; k++) x[base + k] = b[base + k];
    for (let p = rowPtr[i], ds = diagStart[i]; p < ds; p++) {
      const v = vals[p], jBase = colIdx[p] * kLen;
      for (let k = 0; k < kLen; k++) x[base + k] -= v * x[jBase + k];
    }
    for (let k = 0; k < kLen; k++) x[base + k] *= invD;
  }
  // Exact identity after forward GS from x = 0: r = b - (D + L + U)x = -U x
  cb.fill(0, 0, coarse.m * kLen);
  for (let i = 0; i < m; i++) {
    const cBase = agg[i] * kLen;
    for (let p = diagStart[i], end = rowPtr[i + 1]; p < end; p++) {
      const v = vals[p], jBase = colIdx[p] * kLen;
      for (let k = 0; k < kLen; k++) cb[cBase + k] -= v * x[jBase + k];
    }
  }
  amgCycleBatch(levels, depth + 1, kLen, alphaC);
  // Over-relaxed piecewise-constant prolongation restores coarse energy scaling
  if (alphaC === 1) {
    for (let i = 0; i < m; i++) {
      const base = i * kLen, cBase = agg[i] * kLen;
      for (let k = 0; k < kLen; k++) x[base + k] += cx[cBase + k];
    }
  } else {
    for (let i = 0; i < m; i++) {
      const base = i * kLen, cBase = agg[i] * kLen;
      for (let k = 0; k < kLen; k++) x[base + k] += alphaC * cx[cBase + k];
    }
  }
  // Post-smooth: 1 backward Gauss-Seidel sweep
  for (let i = m - 1; i >= 0; i--) {
    const base = i * kLen, invD = invDiag[i];
    for (let k = 0; k < kLen; k++) x[base + k] = b[base + k];
    for (let p = rowPtr[i], end = rowPtr[i + 1]; p < end; p++) {
      const v = vals[p], jBase = colIdx[p] * kLen;
      for (let k = 0; k < kLen; k++) x[base + k] -= v * x[jBase + k];
    }
    for (let k = 0; k < kLen; k++) x[base + k] *= invD;
  }
}

/** Multi-RHS PCG over CSR typed arrays with AMG V-cycle preconditioner (tolerance 1e-9) */
function pcgSolveBatch(levels, rhsPacked, kLen, { signal, onIter } = {}, alphaC = 1.65) {
  const fine = levels[0];
  const { m, rowPtr, diag, colIdx, vals } = fine;
  ensureAmgBuffers(levels, kLen);
  const size = m * kLen;
  const x = new Float64Array(size);
  const r = new Float64Array(rhsPacked);
  const p = new Float64Array(size);
  const Ap = new Float64Array(size);
  const active = new Uint8Array(kLen);
  const rz = new Float64Array(kLen);
  const pAp = new Float64Array(kLen);
  const alpha = new Float64Array(kLen);
  const r2 = new Float64Array(kLen);
  const stop2 = new Float64Array(kLen);
  const rzNew = new Float64Array(kLen);
  const beta = new Float64Array(kLen);
  let nActive = 0;
  for (let i = 0; i < m; i++) {
    const base = i * kLen;
    for (let k = 0; k < kLen; k++) r2[k] += r[base + k] * r[base + k];
  }
  const tol2 = PCG_TOL * PCG_TOL;
  for (let k = 0; k < kLen; k++) {
    if (r2[k] > 0) { active[k] = 1; stop2[k] = tol2 * r2[k]; nActive++; }
  }
  if (!nActive) return x;
  fine.b = r;
  amgCycleBatch(levels, 0, kLen, alphaC);
  p.set(fine.x.subarray(0, size));
  for (let i = 0; i < m; i++) {
    const base = i * kLen;
    for (let k = 0; k < kLen; k++) rz[k] += r[base + k] * p[base + k];
  }
  for (let k = 0; k < kLen; k++) {
    if (active[k] && !(rz[k] > 0) && alphaC !== 1) return pcgSolveBatch(levels, rhsPacked, kLen, { signal, onIter }, 1);
  }
  for (let iter = 0; iter < PCG_MAX_ITER && nActive > 0; iter++) {
    if ((iter & 7) === 0) checkAbort(signal);
    pAp.fill(0);
    for (let i = 0; i < m; i++) {
      const base = i * kLen, d = diag[i];
      for (let k = 0; k < kLen; k++) Ap[base + k] = d * p[base + k];
      for (let q = rowPtr[i], end = rowPtr[i + 1]; q < end; q++) {
        const v = vals[q], jBase = colIdx[q] * kLen;
        for (let k = 0; k < kLen; k++) Ap[base + k] += v * p[jBase + k];
      }
      for (let k = 0; k < kLen; k++) pAp[k] += p[base + k] * Ap[base + k];
    }
    for (let k = 0; k < kLen; k++) alpha[k] = active[k] && pAp[k] !== 0 ? rz[k] / pAp[k] : 0;
    r2.fill(0);
    for (let i = 0; i < m; i++) {
      const base = i * kLen;
      for (let k = 0; k < kLen; k++) {
        x[base + k] += alpha[k] * p[base + k];
        const ri = r[base + k] - alpha[k] * Ap[base + k];
        r[base + k] = ri;
        r2[k] += ri * ri;
      }
    }
    for (let k = 0; k < kLen; k++) if (active[k] && r2[k] <= stop2[k]) { active[k] = 0; nActive--; }
    if (!nActive) break;
    amgCycleBatch(levels, 0, kLen, alphaC);
    const fx = fine.x;
    rzNew.fill(0);
    for (let i = 0; i < m; i++) {
      const base = i * kLen;
      for (let k = 0; k < kLen; k++) rzNew[k] += r[base + k] * fx[base + k];
    }
    for (let k = 0; k < kLen; k++) {
      if (active[k] && !(rzNew[k] > 0) && alphaC !== 1) return pcgSolveBatch(levels, rhsPacked, kLen, { signal, onIter }, 1);
      beta[k] = active[k] && rz[k] !== 0 ? rzNew[k] / rz[k] : 0;
      rz[k] = rzNew[k];
    }
    for (let i = 0; i < m; i++) {
      const base = i * kLen;
      for (let k = 0; k < kLen; k++) p[base + k] = fx[base + k] + beta[k] * p[base + k];
    }
    onIter?.(iter);
  }
  return nActive > 0 && alphaC !== 1 ? pcgSolveBatch(levels, rhsPacked, kLen, { signal, onIter }, 1) : x;
}

/**
 * Takes the points away, the one with the fewest neighbours first. One with conductances g1, g2, ... leaves behind
 * gi * gk / sum between each two of its neighbours. For large networks (> 500 points), performs exact zero-fill-in
 * degree-1/degree-2 reduction first, then solves each connected component with CSR typed-array AMG-PCG (tolerance 1e-9).
 * -> { ohms: [[between terminals i and j, or Infinity]], volts(amps into each terminal) -> volts at each point }
 */
export function solve({ points, links, terminals }, options = {}) {
  if (points <= EXACT_LIMIT) return solveExact(points, links, terminals, options);
  const { onProgress, signal } = options;
  checkAbort(signal);

  const reduced = reduceSeriesParallel(points, links);
  const { group, nbrs, conds, alive, nElim, elimNode, elimSum, elimA, elimGa, elimB, elimGb } = reduced;

  const forwardElim = (into) => {
    for (let k = 0; k < nElim; k++) {
      const i = elimNode[k], val = into[i];
      if (val === 0) continue;
      const inv = val / elimSum[k];
      into[elimA[k]] += inv * elimGa[k];
      const b = elimB[k];
      if (b >= 0) into[b] += inv * elimGb[k];
    }
  };
  const backElim = (into, v) => {
    for (let k = nElim - 1; k >= 0; k--) {
      const i = elimNode[k];
      let s = into[i] + elimGa[k] * v[elimA[k]];
      const b = elimB[k];
      if (b >= 0) s += elimGb[k] * v[b];
      v[i] = s / elimSum[k];
    }
  };

  // Group surviving active nodes (deg >= 1) by connected component root
  const compOfRoot = new Map();
  const components = [];
  const toLocal = new Int32Array(points).fill(-1);
  const nodeComp = new Int32Array(points).fill(-1);
  for (let i = 0; i < points; i++) {
    if (!alive[i] || nbrs[i].length === 0) continue;
    const r = group.find(i);
    let cid = compOfRoot.get(r);
    if (cid === undefined) {
      cid = components.length;
      compOfRoot.set(r, cid);
      components.push({ root: r, nodes: [], refNode: i, csr: null, levels: null, chol: null });
    }
    components[cid].nodes.push(i);
    nodeComp[i] = cid;
  }

  // Group terminals by connected component (matching exact elimination's last[] semantics)
  const last = terminals.map((p) => terminals.findLastIndex((q) => group.find(p) === group.find(q)));
  const termGroups = new Map();
  for (let k = 0; k < terminals.length; k++) {
    const end = last[k];
    let list = termGroups.get(end);
    if (!list) { list = []; termGroups.set(end, list); }
    list.push(k);
  }
  // Prefer the reference terminal's node as the component reference when it survives reduction
  for (const [end] of termGroups) {
    const p = terminals[end];
    const cid = compOfRoot.get(group.find(p));
    if (cid !== undefined && alive[p] && nbrs[p].length > 0) components[cid].refNode = p;
  }

  for (let cid = 0; cid < components.length; cid++) {
    const comp = components[cid];
    if (comp.nodes.length <= 1) continue;
    checkAbort(signal);
    const csr = buildComponentCsr(comp.nodes, comp.refNode, nbrs, conds, toLocal);
    comp.csr = csr;
    if (csr.m <= EXACT_LIMIT) {
      comp.chol = factorDenseCholesky(csr);
    } else {
      comp.levels = buildAmgHierarchy(csr);
    }
  }

  const solveComponentVectors = (comp, rhsPacked, kLen) => {
    if (!comp.csr || comp.csr.m === 0) return new Float64Array(0);
    if (comp.chol) {
      const x = new Float64Array(comp.csr.m * kLen);
      solveDenseBatch(comp.chol, comp.csr.m, rhsPacked, x, kLen);
      return x;
    }
    return pcgSolveBatch(comp.levels, rhsPacked, kLen, { signal });
  };

  // Solve directly for an arbitrary `amps` vector (used as fallback if basis cache is skipped or unbalanced amps)
  const solveDirect = (amps) => {
    const into = new Float64Array(points);
    const v = new Float64Array(points);
    for (let k = 0; k < terminals.length; k++) into[terminals[k]] += amps[k];
    forwardElim(into);
    for (let cid = 0; cid < components.length; cid++) {
      const comp = components[cid];
      if (!comp.csr || comp.csr.m === 0) continue;
      const m = comp.csr.m;
      const rhs = new Float64Array(m);
      for (let i = 0; i < comp.nodes.length; i++) {
        const u = comp.nodes[i];
        const li = toLocal[u];
        if (li >= 0) rhs[li] = into[u];
      }
      const x = solveComponentVectors(comp, rhs, 1);
      for (let i = 0; i < comp.nodes.length; i++) {
        const u = comp.nodes[i];
        const li = toLocal[u];
        v[u] = li >= 0 ? x[li] : 0;
      }
    }
    backElim(into, v);
    return v;
  };

  // Compute exact ohms & cache unit-terminal basis vectors (when within memory cap)
  const seen = Array.from({ length: terminals.length }, () => new Float64Array(terminals.length));
  const nonRefTerms = [];
  for (let k = 0; k < terminals.length; k++) if (k !== last[k]) nonRefTerms.push(k);
  const uniqueBasis = new Map(); // terminalPoint -> Float64Array(points) | null
  const termBasis = new Array(terminals.length).fill(null);
  const canCacheAll = nonRefTerms.length * points * 8 <= BASIS_CACHE_BYTES;

  // Group non-reference terminals by component so all RHS of a component solve together in one batched PCG call
  const compTerms = new Map(); // cid (or -1 for fully-reduced components) -> unique terminal indices
  for (const [end, list] of termGroups) {
    if (list.length <= 1) continue;
    const cid = compOfRoot.get(group.find(terminals[end])) ?? -1;
    let unique = compTerms.get(cid);
    if (!unique) { unique = []; compTerms.set(cid, unique); }
    const seenNode = new Set([terminals[end]]);
    for (const k of list) {
      const p = terminals[k];
      if (!seenNode.has(p)) {
        seenNode.add(p);
        unique.push({ k, end, p });
      }
    }
  }

  let solvedCount = 0;
  const totalWork = Math.max(1, [...compTerms.values()].reduce((s, l) => s + l.length, 0));
  for (const [cid, list] of compTerms) {
    const comp = cid >= 0 ? components[cid] : null;
    for (let start = 0; start < list.length; start += BATCH_MAX) {
      checkAbort(signal);
      const chunk = list.slice(start, start + BATCH_MAX);
      const kLen = chunk.length;
      const intos = chunk.map(({ k, end }) => {
        const into = new Float64Array(points);
        into[terminals[k]] += 1;
        into[terminals[end]] -= 1;
        forwardElim(into);
        return into;
      });
      let solPacked = null;
      if (comp && comp.csr && comp.csr.m > 0) {
        const m = comp.csr.m;
        const rhsPacked = new Float64Array(m * kLen);
        for (let i = 0; i < comp.nodes.length; i++) {
          const u = comp.nodes[i];
          const li = toLocal[u];
          if (li < 0) continue;
          const base = li * kLen;
          for (let j = 0; j < kLen; j++) rhsPacked[base + j] = intos[j][u];
        }
        solPacked = solveComponentVectors(comp, rhsPacked, kLen);
      }
      for (let j = 0; j < kLen; j++) {
        const { end, p } = chunk[j];
        const v = new Float64Array(points);
        if (comp && solPacked) {
          for (let i = 0; i < comp.nodes.length; i++) {
            const u = comp.nodes[i];
            const li = toLocal[u];
            v[u] = li >= 0 ? solPacked[li * kLen + j] : 0;
          }
        }
        backElim(intos[j], v);
        const vRef = v[terminals[end]];
        if (canCacheAll) {
          for (let q = 0; q < points; q++) v[q] -= vRef;
          uniqueBasis.set(`${end}:${p}`, v);
        }
        // Populate seen row for all terminals sharing node `p`
        const row = termGroups.get(end);
        for (const tk of row) {
          if (terminals[tk] !== p) continue;
          const out = seen[tk];
          for (const ti of row) out[ti] = canCacheAll ? v[terminals[ti]] : v[terminals[ti]] - vRef;
          if (canCacheAll) termBasis[tk] = v;
        }
      }
      solvedCount += kLen;
      onProgress?.({ phase: 'solve', done: solvedCount, total: totalWork });
    }
  }
  // Ensure duplicate terminals at the same node share the same cached basis vector
  if (canCacheAll) {
    for (let k = 0; k < terminals.length; k++) {
      if (k !== last[k] && !termBasis[k]) termBasis[k] = uniqueBasis.get(`${last[k]}:${terminals[k]}`) ?? null;
    }
  }

  const volts = (amps) => {
    if (canCacheAll) {
      // Check per-component current balance so superposition matches pinned reference exactly
      let balanced = true;
      for (const [, list] of termGroups) {
        let sum = 0;
        for (let i = 0; i < list.length; i++) sum += amps[list[i]];
        if (Math.abs(sum) > 1e-12) { balanced = false; break; }
      }
      if (balanced) {
        const v = new Float64Array(points);
        for (let k = 0; k < terminals.length; k++) {
          const a = amps[k];
          if (a === 0 || k === last[k]) continue;
          const basis = termBasis[k];
          if (!basis) return solveDirect(amps);
          for (let q = 0; q < points; q++) v[q] += a * basis[q];
        }
        return v;
      }
    }
    return solveDirect(amps);
  };

  const ohms = terminals.map((_, i) => terminals.map((__, k) => (last[i] === last[k] ? Math.max(0, seen[i][i] + seen[k][k] - 2 * seen[i][k]) : Infinity)));
  return { ohms, volts };
}
