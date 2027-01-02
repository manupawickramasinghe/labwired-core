// Follows the tracks of a net from one part to another, and says what is beside and below them on the way. Lengths are in mm.
import { boxesMeet, edgesOf, isInside, nearest, stretches } from '../plane.js';

const STEP = 0.25; // between two places that are looked at
const FAR = 2; // copper further to the side does not count
const TOUCH = 0.005;
const PULL = 20; // the way follows a track to its end, instead of cutting a corner where copper overlaps
const SHORT = 0.3; // a shorter piece with another cross-section counts as its neighbour, and so does
const SMALL = 1 / 60; // a smaller share of the whole way

const between = ([ax, ay], [bx, by], t) => [ax + t * (bx - ax), ay + t * (by - ay)];
const distance = ([ax, ay], [bx, by]) => Math.hypot(bx - ax, by - ay);
const middleOf = (polygon) => [0, 1].map((k) => (Math.min(...polygon.map((p) => p[k])) + Math.max(...polygon.map((p) => p[k]))) / 2);

/** The tracks, vias and pads of a net as a network. net: from readCopper() */
export class Way {
  #points = []; // { layer, at, reach: half of the widest track that ends here }
  #links = []; // for each point: [{ to, long, track: place in net.tracks or undefined, from, till: shares of the track }]
  #pads = []; // { ref, number, points: one on each of its layers }

  /** height: (layer, other layer) -> mm that a via between them is long, its copper included. A plated pad is one too */
  constructor(net, height = () => 0) {
    this.net = net;
    this.height = height;
    const point = (layer, at, reach = TOUCH) => {
      let i = this.#points.findIndex((p) => p.layer === layer && distance(p.at, at) < TOUCH);
      if (i === -1) { i = this.#points.push({ layer, at, reach }) - 1; this.#links.push([]); }
      this.#points[i].reach = Math.max(this.#points[i].reach, reach);
      return i;
    };
    const link = (a, b, long, more = {}) => { if (a !== b) { this.#links[a].push({ to: b, long, ...more }); this.#links[b].push({ to: a, long, ...more, from: more.till, till: more.from }); } };
    for (const t of net.tracks) { point(t.layer, t.a, t.width / 2); point(t.layer, t.b, t.width / 2); }
    for (const via of net.vias) {
      const all = via.layers.map((layer) => point(layer, via.at));
      for (const [k, p] of all.slice(1).entries()) link(all[k], p, height(via.layers[k], via.layers[k + 1]));
      // a track may end beside the middle of a via, and touch it with its rim only
      for (const [i, p] of this.#points.entries()) { const long = distance(p.at, via.at); if (long >= TOUCH && long <= via.radius + p.reach && via.layers.includes(p.layer)) link(all[via.layers.indexOf(p.layer)], i, PULL * long, { beside: long }); }
    }
    for (const pad of net.pads) {
      const at = middleOf(pad.polygons[0]);
      const own = pad.layers.map((layer) => point(layer, at));
      for (const [k, p] of own.slice(1).entries()) link(own[k], p, height(pad.layers[k], pad.layers[k + 1]));
      this.#pads.push({ ref: pad.ref, number: pad.number, points: own });
      // the same for a pad
      for (const [i, p] of this.#points.entries()) if (pad.layers.includes(p.layer) && !own.includes(i) && pad.polygons.some((polygon) => isInside(polygon, p.at) || edgesOf(polygon).some(([a, b]) => nearest(a, b, p.at).away <= p.reach))) link(own[pad.layers.indexOf(p.layer)], i, PULL * distance(at, p.at));
    }
    for (const [track, t] of net.tracks.entries()) {
      const long = distance(t.a, t.b);
      const on = this.#points.flatMap((p, i) => { if (p.layer !== t.layer) return []; const { t: share, away } = nearest(t.a, t.b, p.at); return away <= t.width / 2 ? [{ i, share, away }] : []; }).sort((a, b) => a.share - b.share);
      // a track that ends beside the middle of another is joined to it all the same
      for (const { i, share, away } of on.filter((p) => p.away >= TOUCH)) { const foot = point(t.layer, between(t.a, t.b, share)); link(i, foot, PULL * away); if (!on.some((p) => p.i === foot)) on.push({ i: foot, share, away: 0 }); }
      const line = on.filter((p) => p.away < TOUCH).sort((a, b) => a.share - b.share);
      for (const [k, p] of line.slice(1).entries()) link(line[k].i, p.i, (p.share - line[k].share) * long, { track, from: line[k].share, till: p.share });
    }
  }

  /** Length of all tracks together */
  get copper() { return this.net.tracks.reduce((sum, t) => sum + distance(t.a, t.b), 0); }
  get parts() { return [...new Set(this.#pads.map((p) => p.ref))]; }

  /**
   * The shortest way over the copper between two parts -> { long, vias, steps: [{ track, from, till }] } in order, or null. As in KiCad, the length
   * is that of the tracks and vias, without the last bit from the end of a track to the middle of its pad
   */
  between(from, to) {
    const long = this.#points.map(() => Infinity);
    const came = [];
    const open = new Set();
    for (const p of this.#pads) if (p.ref === from) for (const i of p.points) { long[i] = 0; open.add(i); }
    while (open.size) {
      const now = [...open].reduce((a, b) => (long[b] < long[a] ? b : a));
      open.delete(now);
      for (const l of this.#links[now]) if (long[now] + l.long < long[l.to] - 1e-12) { long[l.to] = long[now] + l.long; came[l.to] = { now, l }; open.add(l.to); }
    }
    const end = this.#pads.filter((p) => p.ref === to).flatMap((p) => p.points).reduce((a, b) => (a === null || long[b] < long[a] ? b : a), null);
    if (end === null || long[end] === Infinity) return null;
    const steps = [];
    let [sum, vias] = [0, 0];
    let deep = null; // the layers that a via leads through, from the end
    for (let c = came[end], at = end; c; at = c.now, c = came[c.now]) {
      const [from, to] = [this.#points[c.now].layer, this.#points[at].layer];
      if (from !== to) { if (deep) deep.from = from; else { deep = { from, to }; vias += 1; } continue; }
      if (deep) { sum += this.height(deep.from, deep.to); deep = null; }
      if (c.l.track !== undefined) { steps.unshift({ track: c.l.track, from: c.l.from, till: c.l.till }); sum += c.l.long; } else sum += c.l.beside ?? 0;
    }
    if (deep) sum += this.height(deep.from, deep.to);
    return { long: sum, vias, steps };
  }

  /** The two parts with the longest way between them, among some -> { from, to, ...way } or null */
  longest(among = this.parts) {
    let best = null;
    for (const [i, from] of among.entries()) for (const to of among.slice(i + 1)) { const way = this.between(from, to); if (way && (!best || way.long > best.long)) best = { from, to, ...way }; }
    return best;
  }
}

/** The further away, the less it matters how far */
const DISTANCES = [0.05, 0.075, 0.1, 0.125, 0.15, 0.175, 0.2, 0.25, 0.3, 0.4, 0.5, 0.7, 1, 1.5, 2];
const rounded = (v) => (v === null ? null : DISTANCES.reduce((a, d) => (Math.abs(Math.log(d / Math.max(v, 0.01))) < Math.abs(Math.log(a / Math.max(v, 0.01))) ? d : a)));
const same = (a, b) => ['layer', 'width', 'near', 'far', 'gap', 'up', 'down'].every((key) => a[key] === b[key]);

/**
 * Cuts a way into pieces with the same cross-section. map: CopperMap. isPlane: (name of a net) -> does an area of it count as ground for signals?
 * partner: name of the other net of a pair
 * -> [{ long, layer, width, near, far: mm to other copper on both sides (null: more than 2), gap: mm to the partner or null,
 *       up, down: the nearest layer with a plane over and under it, or null, at: a point in it }]
 */
export function piecesOf(way, net, { map, isPlane, partner = null }) {
  const pieces = [];
  const plane = (c) => c.kind === 'area' && isPlane(c.net);
  for (const { track, from, till } of way.steps) {
    const t = net.tracks[track];
    const [a, b] = [between(t.a, t.b, from), between(t.a, t.b, till)];
    const long = distance(a, b);
    if (long < 1e-6) continue;
    const [nx, ny] = [-(b[1] - a[1]) / long, (b[0] - a[0]) / long];
    const covered = map.layers.map((_, layer) => (layer === t.layer ? [] : map.under(layer, a, b, plane)));
    const count = Math.max(1, Math.ceil(long / STEP));
    for (let i = 0; i < count; i++) {
      const share = (i + 0.5) / count;
      const p = between(a, b, share);
      const beside = [1, -1].map((side) => {
        const [out, end] = [t.width / 2, t.width / 2 + FAR].map((d) => [p[0] + side * nx * d, p[1] + side * ny * d]);
        return map.next(t.layer, out, end, (c) => c.net !== net.name);
      });
      const other = partner === null ? -1 : beside.findIndex((x) => x?.piece.net === partner && x.piece.kind === 'track');
      const away = beside.map((x) => rounded(x?.away ?? null));
      const has = (layer) => covered[layer].some(([x, y]) => share >= x && share <= y);
      const first = (step) => { for (let layer = t.layer + step; layer >= 0 && layer < covered.length; layer += step) if (has(layer)) return layer; return null; };
      const [near, far] = other === -1 ? away.sort((x, y) => (x ?? Infinity) - (y ?? Infinity)) : [away[1 - other], null];
      const piece = { long: long / count, layer: t.layer, width: t.width, near, far, gap: other === -1 ? null : away[other], up: first(-1), down: first(1), at: p };
      if (pieces.length && same(pieces.at(-1), piece)) pieces.at(-1).long += piece.long;
      else pieces.push(piece);
    }
  }
  // short pieces, such as beside a via, count with the longer neighbour
  const least = Math.max(SHORT, SMALL * pieces.reduce((sum, p) => sum + p.long, 0));
  const next = () => pieces.reduce((a, p, i) => (p.long < least && (a === -1 || p.long < pieces[a].long) ? i : a), -1);
  for (let i = next(); i !== -1 && pieces.length > 1; i = next()) {
    const [before, after] = [pieces[i - 1], pieces[i + 1]];
    const into = !before || (after && after.long > before.long) ? after : before;
    into.long += pieces[i].long;
    pieces.splice(i, 1);
    const k = pieces.indexOf(into);
    for (const [x, y] of [[k, k + 1], [k - 1, k]]) if (pieces[x] && pieces[y] && same(pieces[x], pieces[y])) { pieces[x].long += pieces[y].long; pieces.splice(y, 1); break; }
  }
  return pieces;
}

const CELL = 0.05; // mm, of the raster in which the way round a slot is searched. A slot narrower than this does not count
const ROUND = 6; // mm around the slot that are searched

/** The shortest way over a plane from one point to another, both at the edge of a slot: mm, or null if there is none within ROUND */
function wayRound(map, layer, plane, from, to) {
  const corner = [0, 1].map((k) => (from[k] + to[k]) / 2 - ROUND);
  const n = Math.round((2 * ROUND) / CELL);
  const box = [...corner, corner[0] + 2 * ROUND, corner[1] + 2 * ROUND];
  const near = map.layers[layer].filter((c) => plane(c) && boxesMeet(c.box, box)).map((c) => c.polygon);
  const copper = new Uint8Array(n * n);
  for (let k = 0; k < n; k++) {
    for (const [x1, x2] of stretches(near, 1, corner[1] + (k + 0.5) * CELL)) {
      for (let i = Math.max(0, Math.ceil((x1 - corner[0]) / CELL - 0.5)); i < n && corner[0] + (i + 0.5) * CELL <= x2; i++) copper[k * n + i] = 1;
    }
  }
  /** The cell with copper that is nearest to a point at the edge */
  const cellAt = (p) => {
    const [i, k] = [0, 1].map((d) => Math.floor((p[d] - corner[d]) / CELL));
    let best = null;
    for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) if (copper[(k + y) * n + i + x] && (best === null || x * x + y * y < best.away)) best = { cell: (k + y) * n + i + x, away: x * x + y * y };
    return best?.cell;
  };
  const [start, end] = [cellAt(from), cellAt(to)];
  if (start === undefined || end === undefined) return null;
  // cells by their distance, the nearest first. Straight steps count 5 and slanted ones 7, about their real lengths
  const far = new Int32Array(n * n).fill(2 ** 30);
  far[start] = 0;
  const rings = [[start]];
  const free = (i, k) => i >= 0 && k >= 0 && i < n && k < n && copper[k * n + i];
  for (let r = 0; r < rings.length; r++) {
    for (const cell of rings[r] ?? []) {
      if (far[cell] !== r) continue; // reached by a shorter way
      if (cell === end) return (r / 5) * CELL;
      const [i, k] = [cell % n, Math.floor(cell / n)];
      for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        if (!free(i + x, k + y) || (x && y && !(free(i + x, k) && free(i, k + y)))) continue; // not slantwise through a slot
        const next = cell + y * n + x;
        const d = r + (x && y ? 7 : 5);
        if (d < far[next]) { far[next] = d; (rings[d] ??= []).push(next); }
      }
    }
  }
  return null;
}

/**
 * Places where a way crosses a slot in the plane that is under or over most of it, with no other plane on its other side
 * -> [{ layer: of the plane, long: mm without it, round: mm that a current in the plane has to go to the other side, or null for more than about 12, at }]
 */
export function slotsUnder(way, net, { map, isPlane }) {
  const plane = (c) => c.kind === 'area' && isPlane(c.net);
  const steps = way.steps.map(({ track, from, till }) => { const t = net.tracks[track]; const [a, b] = [between(t.a, t.b, from), between(t.a, t.b, till)]; return { t, a, b, long: distance(a, b) }; }).filter((s) => s.long > 1e-6);
  const found = [];
  for (const layer of new Set(steps.map((s) => s.t.layer))) {
    const own = steps.filter((s) => s.t.layer === layer);
    const total = own.reduce((sum, s) => sum + s.long, 0);
    const sides = [-1, 1].map((step) => {
      // the first layer on this side that is there for most of the way
      let best = null;
      for (let k = layer + step; k >= 0 && k < map.layers.length && !best; k += step) {
        const under = own.map((s) => map.under(k, s.a, s.b, plane));
        if (own.reduce((sum, s, i) => sum + s.long * under[i].reduce((x, [f, e]) => x + e - f, 0), 0) > 0.6 * total) best = { k, under };
      }
      return best;
    });
    for (const [side, best] of sides.entries()) {
      if (!best) continue;
      const other = sides[1 - side];
      // one row of places along the whole way, so that a slot at a corner of the track counts too
      const row = [];
      let sofar = 0;
      for (const [i, s] of own.entries()) { for (const [f, e] of best.under[i]) row.push({ from: sofar + f * s.long, to: sofar + e * s.long, a: between(s.a, s.b, f), b: between(s.a, s.b, e) }); sofar += s.long; }
      for (const [i, next] of row.slice(1).entries()) {
        const long = next.from - row[i].to;
        if (long < 0.05 || distance(row[i].b, next.a) > long + 0.05) continue; // two tracks that are not one after the other
        const at = between(row[i].b, next.a, 0.5);
        if (other && map.at(other.k, at, plane).length) continue; // a plane on the other side of the track takes the current over
        found.push({ layer: best.k, long, round: wayRound(map, best.k, plane, row[i].b, next.a), at });
      }
    }
  }
  return found;
}
