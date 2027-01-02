// Where the copper of a board is, by layer: is there any at a point, how far is the next to the side, and what lies under a track.
// board: from readCopper(). drawn: from drawnCopper() in stackup.js. A point is [x, y] in mm, in the file's own place.
import { placed, round } from '../kicad-shape.js';
import { boxOf, boxesMeet, crossing, edgesOf, isInside } from '../plane.js';

const CELL = 1; // mm, of the squares that the edges are sorted into
const cellsOf = ([x1, y1, x2, y2]) => { const out = []; for (let i = Math.floor(x1 / CELL); i <= Math.floor(x2 / CELL); i++) for (let k = Math.floor(y1 / CELL); k <= Math.floor(y2 / CELL); k++) out.push(`${i} ${k}`); return out; };
const inBox = ([x1, y1, x2, y2], [x, y]) => x >= x1 && x <= x2 && y >= y1 && y <= y2;

/** Where the way from a to b crosses the edge of a polygon, as shares of the way in order. A corner on the way counts for one of its two edges */
function cutsOf(polygon, [ax, ay], [bx, by]) {
  const [dx, dy] = [bx - ax, by - ay];
  const cuts = [];
  let [px, py] = polygon.at(-1);
  let before = (px - ax) * dy - (py - ay) * dx;
  for (const [x, y] of polygon) {
    const side = (x - ax) * dy - (y - ay) * dx;
    if (side > 0 !== before > 0) {
      const u = before / (before - side);
      const t = ((px + u * (x - px) - ax) * dx + (py + u * (y - py) - ay) * dy) / (dx * dx + dy * dy);
      if (t > 0 && t < 1) cuts.push(t);
    }
    [px, py, before] = [x, y, side];
  }
  return cuts.sort((p, q) => p - q);
}

/** A piece of track as a closed shape with round ends */
export function strip([ax, ay], [bx, by], width) {
  const long = Math.hypot(bx - ax, by - ay);
  const turn = placed([0, 0, (-Math.atan2(by - ay, bx - ax) * 180) / Math.PI]);
  const half = round(0, 0, width / 2, -Math.PI / 2, Math.PI);
  return [...half.map(([x, y]) => [x + long, y]), ...half.map(([x, y]) => [-x, -y])].map(turn).map(([x, y]) => [x + ax, y + ay]);
}

export class CopperMap {
  /** One list for each layer: { polygon, box, net, kind: 'track', 'pad', 'via', 'area' or 'drawn', part } */
  layers;
  #edges;

  constructor(board, drawn = []) {
    this.layers = board.layers.map(() => []);
    const add = (layer, polygon, net, kind, part = null) => { if (polygon.length > 2) this.layers[layer]?.push({ polygon, box: boxOf(polygon), net, kind, part }); };
    for (const net of board.nets) {
      for (const pad of net.pads) for (const layer of pad.layers) for (const polygon of pad.polygons) add(layer, polygon, net.name, 'pad', pad.part);
      for (const t of net.tracks) add(t.layer, strip(t.a, t.b, t.width), net.name, 'track');
      for (const via of net.vias) for (const layer of via.layers) add(layer, round(via.at[0], via.at[1], via.radius).slice(0, -1), net.name, 'via');
      for (const fill of net.fills) add(fill.layer, fill.polygon, net.name, 'area');
    }
    for (const d of drawn) {
      if (d.closed && d.fill) add(d.layer, d.points, d.net, 'drawn', d.part);
      if (d.width) for (const [i, a] of d.points.entries()) { const b = d.points[i + 1] ?? (d.closed ? d.points[0] : null); if (b) add(d.layer, strip(a, b, d.width), d.net, 'drawn', d.part); }
    }
  }

  /** The pieces of copper at a point */
  at(layer, p, wanted = () => true) { return this.layers[layer].filter((c) => inBox(c.box, p) && wanted(c) && isInside(c.polygon, p)); }

  #near(layer, box) {
    this.#edges ??= this.layers.map((list) => {
      const cells = new Map();
      for (const piece of list) for (const line of edgesOf(piece.polygon)) for (const key of cellsOf(boxOf(line))) { if (!cells.has(key)) cells.set(key, []); cells.get(key).push({ line, piece }); }
      return cells;
    });
    return new Set(cellsOf(box).flatMap((key) => this.#edges[layer].get(key) ?? []));
  }

  /** The first edge of wanted copper on a straight way from a to b: { away: mm from a, piece }, or null */
  next(layer, a, b, wanted) {
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let best = null;
    for (const { line, piece } of this.#near(layer, boxOf([a, b]))) {
      if (!wanted(piece)) continue;
      const hit = crossing(a, b, ...line);
      if (hit && (!best || hit.t * long < best.away)) best = { away: hit.t * long, piece };
    }
    return best;
  }

  /** The stretches of the straight way from a to b, as shares from 0 to 1, that have wanted copper on this layer: [[from, to], ...] */
  under(layer, a, b, wanted) {
    const way = boxOf([a, b]);
    const found = [];
    for (const { polygon } of this.layers[layer].filter((c) => boxesMeet(c.box, way) && wanted(c))) {
      const cuts = cutsOf(polygon, a, b);
      // each cut leads into the copper or out of it
      let inside = isInside(polygon, a);
      let from = 0;
      for (const t of [...cuts, 1]) { if (inside && t > from) found.push([from, t]); inside = !inside; from = t; }
    }
    found.sort((p, q) => p[0] - q[0]);
    const joined = [];
    for (const [from, to] of found) {
      if (joined.length && from <= joined.at(-1)[1] + 1e-9) joined.at(-1)[1] = Math.max(joined.at(-1)[1], to);
      else joined.push([from, to]);
    }
    return joined;
  }
}
