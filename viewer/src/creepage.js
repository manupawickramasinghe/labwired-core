// Surface creepage and air clearance checker between mains and low-voltage copper (pure JS, Node & browser).
// Uses exact 2D primitive distances for clearance and 2-layer obstacle-aware Dijkstra with line-of-sight smoothing
// around milled Edge.Cuts slots/cutouts and board outer edges for surface creepage.
import { readCopper } from './kicad-copper.js';
import { readShape } from './kicad-shape.js';

export const DISCLAIMER = 'Not a safety certification; measure hardware and consult a safety engineer.';

/** Selectable creepage & clearance standards table (mm). */
export const STANDARDS = {
  'iec-62368-1-basic': {
    id: 'iec-62368-1-basic',
    name: 'IEC 62368-1 (Basic)',
    minClearanceMm: 2.5,
    minCreepageMm: 2.5,
  },
  'iec-62368-1-reinforced': {
    id: 'iec-62368-1-reinforced',
    name: 'IEC 62368-1 (Reinforced)',
    minClearanceMm: 5.0,
    minCreepageMm: 5.0,
  },
  'iec-60950-1-reinforced': {
    id: 'iec-60950-1-reinforced',
    name: 'IEC 60950-1 (Reinforced)',
    minClearanceMm: 5.0,
    minCreepageMm: 5.0,
  },
  'ipc-2221b-uncoated': {
    id: 'ipc-2221b-uncoated',
    name: 'IPC-2221B (Uncoated)',
    minClearanceMm: 2.5,
    minCreepageMm: 2.5,
  },
  'ipc-2221b-coated': {
    id: 'ipc-2221b-coated',
    name: 'IPC-2221B (Coated)',
    minClearanceMm: 1.25,
    minCreepageMm: 1.25,
  },
};

export const DEFAULT_STANDARD = 'iec-62368-1-reinforced';

/** Auto-detection pattern for mains/high-voltage net names (after stripping hierarchical sheet prefix). */
export const MAINS_NET_PATTERN = /^(?:L|N|AC_?L|AC_?N|[LN]_?AC|MAINS(?:_\w+)?|(?:110|120|220|230|240)V(?:_?\w*)?|LINE(?:_\w+)?|LIVE(?:_\w+)?|PHASE(?:_\w+)?|NEUTRAL(?:_\w+)?|HV_.*)$/i;

const EPS = 1e-7;
const LAYERS = ['F.Cu', 'B.Cu'];
const UNUSED_NET = /^unconnected-/i;

export function isMainsNet(name, explicitMains = [], autoDetect = true) {
  if (!name || UNUSED_NET.test(name)) return false;
  if (explicitMains.includes(name)) return true;
  if (!autoDetect) return false;
  return MAINS_NET_PATTERN.test(name.replace(/^.*\//, ''));
}

export function detectMainsNets(netNames, explicitMains = [], autoDetect = true) {
  return [...new Set(netNames)].filter((n) => isMainsNet(n, explicitMains, autoDetect));
}

// ---- 2D geometry helpers ----

const cross = (ax, ay, bx, by) => ax * by - ay * bx;
const dot = (ax, ay, bx, by) => ax * bx + ay * by;
const dist2 = (ax, ay, bx, by) => { const dx = bx - ax; const dy = by - ay; return dx * dx + dy * dy; };
const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);

function closestOnSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 1e-18) return [ax, ay, Math.hypot(px - ax, py - ay)];
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return [cx, cy, Math.hypot(px - cx, py - cy)];
}

function pointOnPolyBoundary(px, py, poly, tol = 1e-5) {
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    if (closestOnSeg(px, py, poly[j][0], poly[j][1], poly[i][0], poly[i][1])[2] <= tol) return true;
  }
  return false;
}

function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function pointInPolyInclusive(px, py, poly, tol = 1e-5) {
  return pointInPoly(px, py, poly) || pointOnPolyBoundary(px, py, poly, tol);
}

function pointInPolyStrict(px, py, poly, tol = 1e-5) {
  return pointInPoly(px, py, poly) && !pointOnPolyBoundary(px, py, poly, tol);
}

function segIntersectParams(ax, ay, bx, by, cx, cy, dx, dy) {
  const rx = bx - ax;
  const ry = by - ay;
  const sx = dx - cx;
  const sy = dy - cy;
  const denom = cross(rx, ry, sx, sy);
  if (Math.abs(denom) <= 1e-12) return null;
  const t = cross(cx - ax, cy - ay, sx, sy) / denom;
  const u = cross(cx - ax, cy - ay, rx, ry) / denom;
  if (t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS) {
    return { t: Math.max(0, Math.min(1, t)), u: Math.max(0, Math.min(1, u)) };
  }
  return null;
}

function segToSegClosest(ax, ay, bx, by, cx, cy, dx, dy) {
  const hit = segIntersectParams(ax, ay, bx, by, cx, cy, dx, dy);
  if (hit) {
    const px = ax + hit.t * (bx - ax);
    const py = ay + hit.t * (by - ay);
    return { ax: px, ay: py, bx: px, by: py, d: 0 };
  }
  const c1 = closestOnSeg(ax, ay, cx, cy, dx, dy);
  const c2 = closestOnSeg(bx, by, cx, cy, dx, dy);
  const c3 = closestOnSeg(cx, cy, ax, ay, bx, by);
  const c4 = closestOnSeg(dx, dy, ax, ay, bx, by);
  let best = { ax, ay, bx: c1[0], by: c1[1], d: c1[2] };
  if (c2[2] < best.d) best = { ax: bx, ay: by, bx: c2[0], by: c2[1], d: c2[2] };
  if (c3[2] < best.d) best = { ax: c3[0], ay: c3[1], bx: cx, by: cy, d: c3[2] };
  if (c4[2] < best.d) best = { ax: c4[0], ay: c4[1], bx: dx, by: dy, d: c4[2] };
  return best;
}

function polyEdges(poly) {
  const edges = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (dist2(a[0], a[1], b[0], b[1]) > 1e-16) edges.push([a[0], a[1], b[0], b[1]]);
  }
  return edges;
}

function bboxOfPoints(points, pad = 0) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const [x, y] of points) {
    if (x < x1) x1 = x;
    if (y < y1) y1 = y;
    if (x > x2) x2 = x;
    if (y > y2) y2 = y;
  }
  return [x1 - pad, y1 - pad, x2 + pad, y2 + pad];
}

function bboxGap(a, b) {
  const dx = Math.max(0, a[0] - b[2], b[0] - a[2]);
  const dy = Math.max(0, a[1] - b[3], b[1] - a[3]);
  return Math.hypot(dx, dy);
}

function pointToBboxDist(px, py, b) {
  const dx = Math.max(0, b[0] - px, px - b[2]);
  const dy = Math.max(0, b[1] - py, py - b[3]);
  return Math.hypot(dx, dy);
}

function closestOnPrim(px, py, prim) {
  if (prim.kind === 'circle') {
    const d = dist(px, py, prim.x, prim.y);
    if (d <= prim.r) return { x: px, y: py, d: 0 };
    const k = prim.r / d;
    return { x: prim.x + (px - prim.x) * k, y: prim.y + (py - prim.y) * k, d: d - prim.r };
  }
  if (prim.kind === 'seg') {
    const [cx, cy, d] = closestOnSeg(px, py, prim.ax, prim.ay, prim.bx, prim.by);
    if (d <= prim.r) return { x: px, y: py, d: 0 };
    const k = prim.r / d;
    return { x: cx + (px - cx) * k, y: cy + (py - cy) * k, d: d - prim.r };
  }
  if (pointInPoly(px, py, prim.poly)) return { x: px, y: py, d: 0 };
  let best = { x: px, y: py, d: Infinity };
  for (const [ax, ay, bx, by] of prim.edges) {
    const [cx, cy, d] = closestOnSeg(px, py, ax, ay, bx, by);
    if (d < best.d) best = { x: cx, y: cy, d };
  }
  return best;
}

function primToPrimClosest(a, b) {
  if (a.kind === 'circle' && b.kind === 'circle') {
    const d = dist(a.x, a.y, b.x, b.y);
    const gap = Math.max(0, d - a.r - b.r);
    if (d <= 1e-12) return { ax: a.x, ay: a.y, bx: b.x, by: b.y, d: 0 };
    const ux = (b.x - a.x) / d;
    const uy = (b.y - a.y) / d;
    return gap === 0
      ? { ax: a.x + ux * (d / 2), ay: a.y + uy * (d / 2), bx: a.x + ux * (d / 2), by: a.y + uy * (d / 2), d: 0 }
      : { ax: a.x + ux * a.r, ay: a.y + uy * a.r, bx: b.x - ux * b.r, by: b.y - uy * b.r, d: gap };
  }
  if (a.kind === 'circle') {
    const c = closestOnPrim(a.x, a.y, b);
    if (c.d <= a.r) return { ax: c.x, ay: c.y, bx: c.x, by: c.y, d: 0 };
    const ux = (c.x - a.x) / c.d;
    const uy = (c.y - a.y) / c.d;
    return { ax: a.x + ux * a.r, ay: a.y + uy * a.r, bx: c.x, by: c.y, d: c.d - a.r };
  }
  if (b.kind === 'circle') {
    const r = primToPrimClosest(b, a);
    return { ax: r.bx, ay: r.by, bx: r.ax, by: r.ay, d: r.d };
  }
  if (a.kind === 'seg' && b.kind === 'seg') {
    const s = segToSegClosest(a.ax, a.ay, a.bx, a.by, b.ax, b.ay, b.bx, b.by);
    const gap = Math.max(0, s.d - a.r - b.r);
    if (s.d <= 1e-12 || gap === 0) return { ax: (s.ax + s.bx) / 2, ay: (s.ay + s.by) / 2, bx: (s.ax + s.bx) / 2, by: (s.ay + s.by) / 2, d: 0 };
    const ux = (s.bx - s.ax) / s.d;
    const uy = (s.by - s.ay) / s.d;
    return { ax: s.ax + ux * a.r, ay: s.ay + uy * a.r, bx: s.bx - ux * b.r, by: s.by - uy * b.r, d: gap };
  }
  if (a.kind === 'seg' && b.kind === 'poly') {
    if (pointInPoly(a.ax, a.ay, b.poly)) return { ax: a.ax, ay: a.ay, bx: a.ax, by: a.ay, d: 0 };
    if (pointInPoly(a.bx, a.by, b.poly)) return { ax: a.bx, ay: a.by, bx: a.bx, by: a.by, d: 0 };
    let best = { ax: a.ax, ay: a.ay, bx: a.ax, by: a.ay, d: Infinity };
    for (const [cx, cy, dx, dy] of b.edges) {
      const s = segToSegClosest(a.ax, a.ay, a.bx, a.by, cx, cy, dx, dy);
      if (s.d < best.d) best = s;
      if (best.d === 0) break;
    }
    const gap = Math.max(0, best.d - a.r);
    if (best.d <= 1e-12 || gap === 0) return { ax: (best.ax + best.bx) / 2, ay: (best.ay + best.by) / 2, bx: (best.ax + best.bx) / 2, by: (best.ay + best.by) / 2, d: 0 };
    const ux = (best.bx - best.ax) / best.d;
    const uy = (best.by - best.ay) / best.d;
    return { ax: best.ax + ux * a.r, ay: best.ay + uy * a.r, bx: best.bx, by: best.by, d: gap };
  }
  if (a.kind === 'poly' && b.kind === 'seg') {
    const r = primToPrimClosest(b, a);
    return { ax: r.bx, ay: r.by, bx: r.ax, by: r.ay, d: r.d };
  }
  // poly vs poly
  for (const [px, py] of a.poly) if (pointInPoly(px, py, b.poly)) return { ax: px, ay: py, bx: px, by: py, d: 0 };
  for (const [px, py] of b.poly) if (pointInPoly(px, py, a.poly)) return { ax: px, ay: py, bx: px, by: py, d: 0 };
  let best = { ax: 0, ay: 0, bx: 0, by: 0, d: Infinity };
  for (const [ax, ay, bx, by] of a.edges) {
    for (const [cx, cy, dx, dy] of b.edges) {
      const s = segToSegClosest(ax, ay, bx, by, cx, cy, dx, dy);
      if (s.d < best.d) {
        best = s;
        if (best.d === 0) return best;
      }
    }
  }
  return best;
}

function closestPairBetweenPrims(primsA, primsB) {
  let best = { ax: 0, ay: 0, bx: 0, by: 0, d: Infinity };
  for (const a of primsA) {
    for (const b of primsB) {
      if (bboxGap(a.bbox, b.bbox) >= best.d) continue;
      const r = primToPrimClosest(a, b);
      if (r.d < best.d) {
        best = r;
        if (best.d === 0) return best;
      }
    }
  }
  return best;
}

function closestPrimToPoint(px, py, prims) {
  let best = { x: px, y: py, d: Infinity };
  for (const p of prims) {
    if (pointToBboxDist(px, py, p.bbox) >= best.d) continue;
    const c = closestOnPrim(px, py, p);
    if (c.d < best.d) {
      best = c;
      if (best.d === 0) return best;
    }
  }
  return best;
}

// ---- Board obstacle model (outline + closed cutouts + open milled slots) ----

function makeSurface(shape) {
  const outline = shape.outline;
  const outlineEdges = polyEdges(outline);
  const cutouts = (shape.cutouts ?? shape.holes ?? []).filter((p) => p.length >= 3);
  const cutoutEdges = cutouts.map(polyEdges);
  const openSlots = [];
  for (const slot of shape.slots ?? []) {
    if (slot.closed) continue;
    const pts = slot.points ?? [];
    const halfW = (slot.width ?? 0) / 2;
    for (let i = 1; i < pts.length; i++) {
      openSlots.push({ ax: pts[i - 1][0], ay: pts[i - 1][1], bx: pts[i][0], by: pts[i][1], halfW });
    }
  }
  const allPolyEdges = [...outlineEdges, ...cutoutEdges.flat()];
  const allBoundaryEdges = [...allPolyEdges, ...openSlots.map((s) => [s.ax, s.ay, s.bx, s.by])];
  const bounds = bboxOfPoints(outline);

  const isWalkable = (x, y) => {
    if (!pointInPolyInclusive(x, y, outline, 1e-4)) return false;
    for (const c of cutouts) if (pointInPolyStrict(x, y, c, 1e-4)) return false;
    for (const s of openSlots) {
      if (s.halfW > 0 && closestOnSeg(x, y, s.ax, s.ay, s.bx, s.by)[2] < s.halfW - 1e-4) return false;
    }
    return true;
  };

  /** True if the straight surface segment stays on the board without crossing any cutout, open slot, or outside air. */
  const isClearSegment = (ax, ay, bx, by) => {
    // Open slots block any crossing or penetration within halfW
    for (const s of openSlots) {
      const gap = segToSegClosest(ax, ay, bx, by, s.ax, s.ay, s.bx, s.by).d;
      if (s.halfW > 0 ? gap < s.halfW - 1e-4 : gap <= 1e-5) {
        // Allow grazing the very endpoint if it doesn't cross properly
        const hit = segIntersectParams(ax, ay, bx, by, s.ax, s.ay, s.bx, s.by);
        if (s.halfW > 0 || (hit && hit.t > EPS && hit.t < 1 - EPS)) return false;
        if (gap === 0 && !hit) return false;
      }
    }
    // Check all polygon edge intersections to split into intervals and test midpoints
    const ts = [0, 1];
    for (const [cx, cy, dx, dy] of allPolyEdges) {
      const hit = segIntersectParams(ax, ay, bx, by, cx, cy, dx, dy);
      if (hit) {
        if (hit.t > EPS && hit.t < 1 - EPS && hit.u > EPS && hit.u < 1 - EPS) return false;
        ts.push(hit.t);
      }
    }
    ts.sort((u, v) => u - v);
    for (let i = 1; i < ts.length; i++) {
      if (ts[i] - ts[i - 1] < 1e-6) continue;
      const tm = (ts[i - 1] + ts[i]) / 2;
      const mx = ax + tm * (bx - ax);
      const my = ay + tm * (by - ay);
      if (!pointInPolyInclusive(mx, my, outline, 1e-4)) return false;
      for (const c of cutouts) if (pointInPolyStrict(mx, my, c, 1e-4)) return false;
    }
    return true;
  };

  /** Closest point on the outer outline, cutout edge, or open slot edge (where F.Cu meets B.Cu). */
  const closestBoundary = (x, y) => {
    let best = { x, y, d: Infinity };
    for (const [ax, ay, bx, by] of allBoundaryEdges) {
      const [cx, cy, d] = closestOnSeg(x, y, ax, ay, bx, by);
      if (d < best.d) best = { x: cx, y: cy, d };
    }
    return best;
  };

  return { outline, cutouts, openSlots, allBoundaryEdges, bounds, isWalkable, isClearSegment, closestBoundary };
}

function smoothPath(points, isClear) {
  if (points.length <= 2) return points;
  const out = [points[0]];
  let i = 0;
  while (i < points.length - 1) {
    let j = points.length - 1;
    while (j > i + 1 && !isClear(points[i][0], points[i][1], points[j][0], points[j][1])) j--;
    out.push(points[j]);
    i = j;
  }
  return out;
}

function polyLength(points) {
  let sum = 0;
  for (let i = 1; i < points.length; i++) sum += dist(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
  return sum;
}

// ---- Binary Min-Heap for Dijkstra ----

class MinHeap {
  #nodes = [];
  #dists = [];
  get size() { return this.#nodes.length; }
  push(node, d) {
    const nodes = this.#nodes;
    const dists = this.#dists;
    let i = nodes.length;
    nodes.push(node);
    dists.push(d);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (dists[p] <= d) break;
      nodes[i] = nodes[p];
      dists[i] = dists[p];
      i = p;
    }
    nodes[i] = node;
    dists[i] = d;
  }
  pop() {
    const nodes = this.#nodes;
    const dists = this.#dists;
    const topNode = nodes[0];
    const topDist = dists[0];
    const lastNode = nodes.pop();
    const lastDist = dists.pop();
    if (nodes.length > 0) {
      let i = 0;
      const n = nodes.length;
      while (true) {
        const l = (i << 1) + 1;
        const r = l + 1;
        let smallest = i;
        if (l < n && dists[l] < (smallest === i ? lastDist : dists[smallest])) smallest = l;
        if (r < n && dists[r] < (smallest === i ? lastDist : dists[smallest])) smallest = r;
        if (smallest === i) break;
        nodes[i] = nodes[smallest];
        dists[i] = dists[smallest];
        i = smallest;
      }
      nodes[i] = lastNode;
      dists[i] = lastDist;
    }
    return [topNode, topDist];
  }
}

// ---- 2-layer grid construction ----

const DIRS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

function buildGrid(surface, thickness, requestedStep) {
  const [x1, y1, x2, y2] = surface.bounds;
  const w = x2 - x1;
  const h = y2 - y1;
  const step = requestedStep ?? Math.max(0.25, Math.min(1.0, Math.ceil((Math.max(w, h) / 160) * 4) / 4));
  const nx = Math.max(2, Math.floor(w / step) + 1);
  const ny = Math.max(2, Math.floor(h / step) + 1);
  const ox = x1 + (w - (nx - 1) * step) / 2;
  const oy = y1 + (h - (ny - 1) * step) / 2;
  const perLayer = nx * ny;

  const walkable = new Uint8Array(perLayer);
  const edgeCost = new Float64Array(perLayer); // vertical transition cost across board edge or cutout wall
  const edgePtX = new Float64Array(perLayer);
  const edgePtY = new Float64Array(perLayer);
  edgeCost.fill(-1);

  for (let iy = 0; iy < ny; iy++) {
    const y = oy + iy * step;
    for (let ix = 0; ix < nx; ix++) {
      const x = ox + ix * step;
      if (surface.isWalkable(x, y)) walkable[iy * nx + ix] = 1;
    }
  }

  // Build adjacency lists once for reuse across all mains nets.
  // For each cell, store packed neighbors (only within one layer); vertical F<->B edges use edgeCost[cell].
  const nbrCount = new Uint8Array(perLayer);
  const nbrIdx = new Int32Array(perLayer * 8);
  const nbrDist = new Float32Array(perLayer * 8);
  const diag = step * Math.SQRT2;

  for (let iy = 0; iy < ny; iy++) {
    const y = oy + iy * step;
    for (let ix = 0; ix < nx; ix++) {
      const cell = iy * nx + ix;
      if (!walkable[cell]) continue;
      const x = ox + ix * step;
      let count = 0;
      let isBoundary = false;
      for (const [dx, dy] of DIRS) {
        const jx = ix + dx;
        const jy = iy + dy;
        if (jx < 0 || jx >= nx || jy < 0 || jy >= ny) {
          isBoundary = true;
          continue;
        }
        const nCell = jy * nx + jx;
        if (!walkable[nCell]) {
          isBoundary = true;
          continue;
        }
        const nxPos = ox + jx * step;
        const nyPos = oy + jy * step;
        if (!surface.isClearSegment(x, y, nxPos, nyPos)) {
          isBoundary = true;
          continue;
        }
        nbrIdx[cell * 8 + count] = nCell;
        nbrDist[cell * 8 + count] = dx !== 0 && dy !== 0 ? diag : step;
        count++;
      }
      nbrCount[cell] = count;
      if (isBoundary) {
        const cb = surface.closestBoundary(x, y);
        edgeCost[cell] = thickness + 2 * cb.d;
        edgePtX[cell] = cb.x;
        edgePtY[cell] = cb.y;
      }
    }
  }

  const cellX = (cell) => ox + (cell % nx) * step;
  const cellY = (cell) => oy + Math.floor(cell / nx) * step;

  return { nx, ny, ox, oy, step, perLayer, walkable, edgeCost, edgePtX, edgePtY, nbrCount, nbrIdx, nbrDist, cellX, cellY, thickness };
}

function seedCellsForPrims(grid, surface, prims, layerIdx, distArr, prevArr, heap) {
  const { nx, ny, ox, oy, step, perLayer, walkable } = grid;
  const pad = step * 1.5;
  const seen = new Uint8Array(perLayer);
  const offset = layerIdx * perLayer;

  for (const prim of prims) {
    const ixMin = Math.max(0, Math.floor((prim.bbox[0] - pad - ox) / step));
    const ixMax = Math.min(nx - 1, Math.ceil((prim.bbox[2] + pad - ox) / step));
    const iyMin = Math.max(0, Math.floor((prim.bbox[1] - pad - oy) / step));
    const iyMax = Math.min(ny - 1, Math.ceil((prim.bbox[3] + pad - oy) / step));
    for (let iy = iyMin; iy <= iyMax; iy++) {
      const y = oy + iy * step;
      for (let ix = ixMin; ix <= ixMax; ix++) {
        const cell = iy * nx + ix;
        if (!walkable[cell]) continue;
        const x = ox + ix * step;
        const c = closestOnPrim(x, y, prim);
        if (c.d > pad) continue;
        if (c.d > 0 && !surface.isClearSegment(c.x, c.y, x, y)) continue;
        const node = offset + cell;
        if (c.d < distArr[node]) {
          distArr[node] = c.d;
          prevArr[node] = -1;
          heap.push(node, c.d);
          seen[cell] = 1;
        }
      }
    }
  }
  return seen;
}

function findTargetCells(grid, surface, prims) {
  const { nx, ny, ox, oy, step, walkable } = grid;
  const pad = step * 1.5;
  const map = new Map(); // cell -> { d, x, y }
  for (const prim of prims) {
    const ixMin = Math.max(0, Math.floor((prim.bbox[0] - pad - ox) / step));
    const ixMax = Math.min(nx - 1, Math.ceil((prim.bbox[2] + pad - ox) / step));
    const iyMin = Math.max(0, Math.floor((prim.bbox[1] - pad - oy) / step));
    const iyMax = Math.min(ny - 1, Math.ceil((prim.bbox[3] + pad - oy) / step));
    for (let iy = iyMin; iy <= iyMax; iy++) {
      const y = oy + iy * step;
      for (let ix = ixMin; ix <= ixMax; ix++) {
        const cell = iy * nx + ix;
        if (!walkable[cell]) continue;
        const x = ox + ix * step;
        const c = closestOnPrim(x, y, prim);
        if (c.d > pad) continue;
        if (c.d > 0 && !surface.isClearSegment(x, y, c.x, c.y)) continue;
        const prev = map.get(cell);
        if (!prev || c.d < prev.d) map.set(cell, c);
      }
    }
  }
  return map;
}

function reconstructPath(grid, surface, prevArr, endNode, startPrims, endInfo, startLayerIdx, endLayerIdx) {
  const { perLayer, cellX, cellY, edgePtX, edgePtY, thickness } = grid;
  const raw = [];
  for (let n = endNode; n !== -1; n = prevArr[n]) {
    const layerIdx = n >= perLayer ? 1 : 0;
    const cell = layerIdx ? n - perLayer : n;
    raw.push([cellX(cell), cellY(cell), layerIdx, cell]);
  }
  raw.reverse();
  if (!raw.length) return { lengthMm: Infinity, path: [] };

  const startPt = closestPrimToPoint(raw[0][0], raw[0][1], startPrims);
  const startNode = [startPt.x, startPt.y];
  const endNodePt = [endInfo.x, endInfo.y];

  // Find any F.Cu <-> B.Cu transition indices
  const flipIndices = [];
  for (let i = 1; i < raw.length; i++) {
    if (raw[i][2] !== raw[i - 1][2]) flipIndices.push(i);
  }

  if (flipIndices.length === 0) {
    const poly = [startNode, ...raw.map((r) => [r[0], r[1]]), endNodePt];
    const smooth = smoothPath(poly, surface.isClearSegment);
    return {
      lengthMm: polyLength(smooth),
      path: smooth.map(([x, y]) => ({ x, y, layer: LAYERS[startLayerIdx] })),
    };
  }

  // Split at layer transitions, snap transition points onto exact boundary edge, and smooth each segment
  const path = [];
  let total = 0;
  let segStart = 0;
  let curStartPt = startNode;
  for (const fi of flipIndices) {
    const cell = raw[fi - 1][3];
    const layerIdx = raw[fi - 1][2];
    const edgePt = [edgePtX[cell], edgePtY[cell]];
    const sub = [curStartPt, ...raw.slice(segStart, fi).map((r) => [r[0], r[1]]), edgePt];
    const smooth = smoothPath(sub, surface.isClearSegment);
    total += polyLength(smooth) + thickness;
    for (const [x, y] of smooth) path.push({ x, y, layer: LAYERS[layerIdx] });
    curStartPt = edgePt;
    segStart = fi;
  }
  const tailLayerIdx = raw.at(-1)[2];
  const tail = [curStartPt, ...raw.slice(segStart).map((r) => [r[0], r[1]]), endNodePt];
  const smoothTail = smoothPath(tail, surface.isClearSegment);
  total += polyLength(smoothTail);
  for (const [x, y] of smoothTail) path.push({ x, y, layer: LAYERS[endLayerIdx] });

  return { lengthMm: total, path };
}

function collectLayerPrims(copper, middle) {
  const [mx, my] = middle;
  const move = ([x, y]) => [x - mx, y - my];
  const layerIndices = LAYERS.map((name) => copper.layers.findIndex((l) => l.name === name));
  const byNet = new Map(); // netName -> [F.Cu prims[], B.Cu prims[]]

  for (const net of copper.nets) {
    if (!net.name || UNUSED_NET.test(net.name)) continue;
    const perSide = [[], []];
    for (let s = 0; s < 2; s++) {
      const li = layerIndices[s];
      if (li === -1) continue;
      for (const pad of net.pads) {
        if (!pad.layers.includes(li)) continue;
        for (const rawPoly of pad.polygons) {
          if (rawPoly.length < 3) continue;
          const poly = rawPoly.map(move);
          perSide[s].push({ kind: 'poly', poly, edges: polyEdges(poly), bbox: bboxOfPoints(poly) });
        }
      }
      for (const tr of net.tracks) {
        if (tr.layer !== li) continue;
        const a = move(tr.a);
        const b = move(tr.b);
        const r = (tr.width ?? 0) / 2;
        perSide[s].push({ kind: 'seg', ax: a[0], ay: a[1], bx: b[0], by: b[1], r, bbox: bboxOfPoints([a, b], r) });
      }
      for (const via of net.vias) {
        if (!via.layers.includes(li)) continue;
        const p = move(via.at);
        const r = via.radius ?? 0;
        perSide[s].push({ kind: 'circle', x: p[0], y: p[1], r, bbox: [p[0] - r, p[1] - r, p[0] + r, p[1] + r] });
      }
      for (const fill of net.fills) {
        if (fill.layer !== li) continue;
        if (fill.polygon.length < 3) continue;
        const poly = fill.polygon.map(move);
        perSide[s].push({ kind: 'poly', poly, edges: polyEdges(poly), bbox: bboxOfPoints(poly) });
      }
    }
    if (perSide[0].length || perSide[1].length) byNet.set(net.name, perSide);
  }
  return byNet;
}

const round3 = (n) => (Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null);

/**
 * Check air clearance and surface creepage between mains and low-voltage copper on a KiCad board.
 * @param {string|{shape: object, copper: object}} input - KiCad `.kicad_pcb` text or pre-parsed `{ shape, copper }`
 * @param {object} [options]
 * @param {string[]} [options.mains] - Explicit mains net names
 * @param {boolean} [options.autoDetect=true] - Auto-detect mains nets via MAINS_NET_PATTERN
 * @param {string} [options.standard='iec-62368-1-reinforced'] - Key in STANDARDS
 * @param {number} [options.gridStepMm] - Override Dijkstra grid step in mm
 */
export function checkCreepage(input, { mains = [], autoDetect = true, standard = DEFAULT_STANDARD, gridStepMm } = {}) {
  const std = STANDARDS[standard];
  if (!std) throw new Error(`Unknown creepage standard "${standard}". Choose one of: ${Object.keys(STANDARDS).join(', ')}.`);

  const base = {
    standard: std,
    standards: STANDARDS,
    disclaimer: DISCLAIMER,
  };

  let shape, copper;
  try {
    if (typeof input === 'string') {
      shape = readShape(input);
      copper = readCopper(input);
    } else {
      ({ shape, copper } = input);
    }
  } catch (error) {
    return {
      ok: false,
      checked: false,
      reason: `Could not read board geometry: ${error.message}`,
      thicknessMm: null,
      gridStepMm: null,
      mainsNets: [],
      lowVoltageNets: [],
      slotsCount: 0,
      cutoutsCount: 0,
      minClearanceMm: null,
      minCreepageMm: null,
      worst: null,
      pairs: [],
      violations: [],
      ...base,
    };
  }

  if (!shape?.outline || shape.outline.length < 3) {
    return {
      ok: false,
      checked: false,
      reason: 'Board has no closed Edge.Cuts outline.',
      thicknessMm: shape?.thickness ?? null,
      gridStepMm: null,
      mainsNets: [],
      lowVoltageNets: [],
      slotsCount: 0,
      cutoutsCount: 0,
      minClearanceMm: null,
      minCreepageMm: null,
      worst: null,
      pairs: [],
      violations: [],
      ...base,
    };
  }

  const byNet = collectLayerPrims(copper, shape.middle);
  const allNetNames = [...byNet.keys()];
  const mainsNets = detectMainsNets(allNetNames, mains, autoDetect);
  const mainsSet = new Set(mainsNets);
  const lowVoltageNets = allNetNames.filter((n) => !mainsSet.has(n));
  const cutoutsCount = (shape.cutouts ?? shape.holes ?? []).length;
  const slotsCount = (shape.slots ?? []).length;
  const thicknessMm = shape.thickness ?? 1.6;

  if (!mainsNets.length) {
    return {
      ok: true,
      checked: false,
      reason: 'No mains nets detected on F.Cu or B.Cu.',
      thicknessMm,
      gridStepMm: null,
      mainsNets: [],
      lowVoltageNets,
      slotsCount,
      cutoutsCount,
      minClearanceMm: null,
      minCreepageMm: null,
      worst: null,
      pairs: [],
      violations: [],
      ...base,
    };
  }

  if (!lowVoltageNets.length) {
    return {
      ok: true,
      checked: false,
      reason: 'No low-voltage copper nets found on F.Cu or B.Cu to measure against mains.',
      thicknessMm,
      gridStepMm: null,
      mainsNets,
      lowVoltageNets: [],
      slotsCount,
      cutoutsCount,
      minClearanceMm: null,
      minCreepageMm: null,
      worst: null,
      pairs: [],
      violations: [],
      ...base,
    };
  }

  const surface = makeSurface(shape);
  const grid = buildGrid(surface, thicknessMm, gridStepMm);
  const { perLayer, nbrCount, nbrIdx, nbrDist, edgeCost } = grid;
  const totalNodes = perLayer * 2;

  // Precompute target cell sets per (lvNet, layerIdx)
  const lvTargets = new Map(); // `${lvNet}\0${layerIdx}` -> Map<cell, { x, y, d }>
  for (const lvNet of lowVoltageNets) {
    const sides = byNet.get(lvNet);
    for (let s = 0; s < 2; s++) {
      if (!sides[s].length) continue;
      lvTargets.set(`${lvNet}\0${s}`, findTargetCells(grid, surface, sides[s]));
    }
  }

  const pairs = [];
  const distArr = new Float64Array(totalNodes);
  const prevArr = new Int32Array(totalNodes);

  for (const mNet of mainsNets) {
    const mSides = byNet.get(mNet);
    for (let ms = 0; ms < 2; ms++) {
      const mPrims = mSides[ms];
      if (!mPrims.length) continue;

      // Single multi-source Dijkstra from (mNet, ms) across both layers
      distArr.fill(Infinity);
      prevArr.fill(-1);
      const heap = new MinHeap();
      seedCellsForPrims(grid, surface, mPrims, ms, distArr, prevArr, heap);

      while (heap.size > 0) {
        const [u, d] = heap.pop();
        if (d > distArr[u]) continue;
        const uLayer = u >= perLayer ? 1 : 0;
        const uCell = uLayer ? u - perLayer : u;
        const uBase = uLayer * perLayer;
        const deg = nbrCount[uCell];
        const rowOff = uCell * 8;
        for (let k = 0; k < deg; k++) {
          const v = uBase + nbrIdx[rowOff + k];
          const nd = d + nbrDist[rowOff + k];
          if (nd < distArr[v]) {
            distArr[v] = nd;
            prevArr[v] = u;
            heap.push(v, nd);
          }
        }
        const vc = edgeCost[uCell];
        if (vc >= 0) {
          const other = (1 - uLayer) * perLayer + uCell;
          const nd = d + vc;
          if (nd < distArr[other]) {
            distArr[other] = nd;
            prevArr[other] = u;
            heap.push(other, nd);
          }
        }
      }

      // Evaluate shortest creepage + exact clearance to each (lvNet, ls)
      for (const lvNet of lowVoltageNets) {
        const lvSides = byNet.get(lvNet);
        for (let ls = 0; ls < 2; ls++) {
          const lvPrims = lvSides[ls];
          if (!lvPrims.length) continue;
          const sameSide = ms === ls;

          let clearanceMm = Infinity;
          let airLine = [];
          let straightClear = false;
          if (sameSide) {
            const c = closestPairBetweenPrims(mPrims, lvPrims);
            clearanceMm = c.d;
            airLine = [{ x: c.ax, y: c.ay, layer: LAYERS[ms] }, { x: c.bx, y: c.by, layer: LAYERS[ls] }];
            straightClear = c.d === 0 || surface.isClearSegment(c.ax, c.ay, c.bx, c.by);
          }

          let creepageMm = Infinity;
          let path = [];
          if (sameSide && straightClear) {
            creepageMm = clearanceMm;
            path = airLine;
          } else {
            const tMap = lvTargets.get(`${lvNet}\0${ls}`);
            let bestNode = -1;
            let bestEnd = null;
            let bestApprox = Infinity;
            const offset = ls * perLayer;
            for (const [cell, info] of tMap) {
              const cand = distArr[offset + cell] + info.d;
              if (cand < bestApprox) {
                bestApprox = cand;
                bestNode = offset + cell;
                bestEnd = info;
              }
            }
            if (bestNode !== -1 && Number.isFinite(bestApprox)) {
              const rec = reconstructPath(grid, surface, prevArr, bestNode, mPrims, bestEnd, ms, ls);
              creepageMm = rec.lengthMm;
              path = rec.path;
            }
            if (sameSide) {
              if (creepageMm < clearanceMm) creepageMm = clearanceMm;
            } else {
              // Opposite sides: air clearance around the board edge/slot follows the same blocked-air geometry
              clearanceMm = creepageMm;
              airLine = path.length >= 2 ? [path[0], path.at(-1)] : [];
            }
          }

          if (!Number.isFinite(creepageMm) && !Number.isFinite(clearanceMm)) continue;
          const passesClearance = clearanceMm >= std.minClearanceMm - 1e-6;
          const passesCreepage = creepageMm >= std.minCreepageMm - 1e-6;
          pairs.push({
            mainsNet: mNet,
            lvNet,
            mainsLayer: LAYERS[ms],
            lvLayer: LAYERS[ls],
            sameSide,
            clearanceMm: round3(clearanceMm),
            creepageMm: round3(creepageMm),
            throughInsulationMm: sameSide ? null : round3(thicknessMm),
            passesClearance,
            passesCreepage,
            pass: passesClearance && passesCreepage,
            usedSlotOrEdge: !sameSide || !straightClear,
            path: path.map((p) => ({ x: round3(p.x), y: round3(p.y), layer: p.layer })),
            airLine: airLine.map((p) => ({ x: round3(p.x), y: round3(p.y), layer: p.layer })),
          });
        }
      }
    }
  }

  pairs.sort((a, b) => a.creepageMm - b.creepageMm || a.clearanceMm - b.clearanceMm);
  const violations = pairs.filter((p) => !p.pass);
  const worst = pairs[0] ?? null;
  const minClearanceMm = pairs.length ? Math.min(...pairs.map((p) => p.clearanceMm)) : null;
  const minCreepageMm = pairs.length ? Math.min(...pairs.map((p) => p.creepageMm)) : null;

  return {
    ok: violations.length === 0,
    checked: pairs.length > 0,
    reason: pairs.length > 0 ? null : 'No measurable mains-to-low-voltage copper pairs found.',
    thicknessMm: round3(thicknessMm),
    gridStepMm: grid.step,
    mainsNets,
    lowVoltageNets,
    slotsCount,
    cutoutsCount,
    minClearanceMm,
    minCreepageMm,
    worst,
    pairs,
    violations,
    ...base,
  };
}
