// How heat spreads through a board: a map of its temperature, and which way the heat goes.
//
// The model: the board after a long time, as one layer of square cells, equally warm through its thickness. Between two
// cells heat flows through the copper of all layers and the glass fibre between them: conductance = sum of k t over both,
// for copper times the share of the cell that it covers. Each cell gives heat to the air from both sides, h W for each m²
// and degree. The power of a part goes into the cells under it, that of the copper into the cells where it is lost.
// Lengths are in mm, with 0, 0 in the middle of the board, as in readShape().
import { boxOf, isInside, stretches } from './plane.js';

const COPPER = 0.39; // W/(mm K)
const FIBRE = 0.0003; // FR-4, across and along it differ; this is a usual value for the direction along the board
const CELLS = 120; // along the longer side
const FINEST = 0.25; // mm
const ROWS = 3; // lines through each cell on which the copper is measured

/** A track as a polygon, with square ends */
function strip({ a, b, width }) {
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const [x, y] = [((b[0] - a[0]) / long) * (width / 2), ((b[1] - a[1]) / long) * (width / 2)];
  return [[a[0] - x - y, a[1] - y + x], [b[0] + x - y, b[1] + y + x], [b[0] + x + y, b[1] + y - x], [a[0] - x + y, a[1] - y - x]];
}
const round = ([x, y], r) => Array.from({ length: 8 }, (_, i) => [x + r * Math.cos((i * Math.PI) / 4), y + r * Math.sin((i * Math.PI) / 4)]);

/**
 * shape: from readShape(). copper: from readCopper(), in the place of the file.
 * -> { size, columns, rows, from: [left, top], on: 1 where there is board, conducts: W/K from one side of a cell to the other }
 */
export function gridOf(shape, copper, size = Math.max(FINEST, Math.max(shape.width, shape.height) / CELLS)) {
  const [columns, rows] = [shape.width, shape.height].map((v) => Math.max(1, Math.round(v / size)));
  const from = [(-columns * size) / 2, (-rows * size) / 2];
  const on = new Uint8Array(columns * rows);
  const conducts = new Float64Array(columns * rows).fill(FIBRE * shape.thickness);
  const holes = [...shape.holes, ...shape.drills.filter((d) => Math.min(d.w, d.h) > size).map((d) => round([d.x, d.y], Math.min(d.w, d.h) / 2))];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const middle = [from[0] + (c + 0.5) * size, from[1] + (r + 0.5) * size];
      on[r * columns + c] = isInside(shape.outline, middle) && !holes.some((h) => isInside(h, middle)) ? 1 : 0;
    }
  }
  const [mx, my] = shape.middle;
  copper.layers.forEach(({ thickness }, layer) => {
    const polygons = copper.nets.flatMap((net) => [
      ...net.fills.filter((f) => f.layer === layer).map((f) => f.polygon),
      ...net.tracks.filter((t) => t.layer === layer).map(strip),
      ...net.pads.filter((p) => p.layers.includes(layer)).flatMap((p) => p.polygons),
      ...net.vias.filter((v) => v.layers.includes(layer)).map((v) => round(v.at, v.radius)),
    ]).map((polygon) => ({ polygon, box: boxOf(polygon) }));
    for (let line = 0; line < rows * ROWS; line++) {
      const y = from[1] + ((line + 0.5) * size) / ROWS + my;
      const row = Math.floor(line / ROWS) * columns;
      for (const [start, end] of stretches(polygons.filter(({ box }) => box[1] <= y && box[3] >= y).map((p) => p.polygon), 1, y)) {
        const [x1, x2] = [start, end].map((x) => (x - mx - from[0]) / size);
        for (let c = Math.max(0, Math.floor(x1)); c < Math.min(columns, x2); c++) conducts[row + c] += (COPPER * thickness * (Math.min(x2, c + 1) - Math.max(x1, c))) / ROWS;
      }
    }
  });
  return { size, columns, rows, from, on, conducts };
}

/** The cells of a box [x1, y1, x2, y2] that are board, or the nearest one */
function cellsIn({ size, columns, rows, from, on }, [x1, y1, x2, y2]) {
  const range = (low, high, k, most) => [low, high].map((v) => Math.min(most - 1, Math.max(0, Math.floor((v - from[k]) / size))));
  const [[c1, c2], [r1, r2]] = [range(x1, x2 - 1e-9, 0, columns), range(y1, y2 - 1e-9, 1, rows)];
  const found = [];
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (on[r * columns + c]) found.push(r * columns + c);
  if (found.length) return found;
  let [best, away] = [-1, Infinity]; // a part over a cut-out, or beside the board
  on.forEach((is, i) => {
    const d = Math.hypot((i % columns) - (c1 + c2) / 2, Math.floor(i / columns) - (r1 + r2) / 2);
    if (is && d < away) [best, away] = [i, d];
  });
  return best === -1 ? [] : [best];
}

/** Watts for each cell. sources: [{ box, watts }], spread evenly over the box */
export function powerOn(grid, sources) {
  const power = new Float64Array(grid.on.length);
  for (const { box, watts } of sources) {
    const cells = cellsIn(grid, box);
    for (const i of cells) power[i] += watts / cells.length;
  }
  return power;
}

/** Conductance from a cell to its neighbour, W/K: half a cell of each, one after the other */
const between = ({ on, conducts }, a, b) => (on[a] && on[b] ? (2 * conducts[a] * conducts[b]) / (conducts[a] + conducts[b]) : 0);

/**
 * How much warmer than the air each cell gets, in degrees. h: W/(m² K) for each side. start: an earlier answer, to be quicker.
 * Conjugate gradients: the matrix is symmetric and positive, because every cell gives heat to the air.
 */
export function spread(grid, power, h, start) {
  const { columns, rows, size, on } = grid;
  const count = on.length;
  const air = 2 * h * 1e-6 * size * size;
  const right = Float64Array.from({ length: count }, (_, i) => (i % columns < columns - 1 ? between(grid, i, i + 1) : 0));
  const down = Float64Array.from({ length: count }, (_, i) => (i < columns * (rows - 1) ? between(grid, i, i + columns) : 0));
  const own = Float64Array.from({ length: count }, (_, i) => air + right[i] + down[i] + (i % columns ? right[i - 1] : 0) + (i >= columns ? down[i - columns] : 0));
  const apply = (x, into) => {
    for (let i = 0; i < count; i++) into[i] = own[i] * x[i];
    for (let i = 0; i < count; i++) {
      if (right[i]) { into[i] -= right[i] * x[i + 1]; into[i + 1] -= right[i] * x[i]; }
      if (down[i]) { into[i] -= down[i] * x[i + columns]; into[i + columns] -= down[i] * x[i]; }
    }
  };
  const dot = (a, b) => { let sum = 0; for (let i = 0; i < count; i++) sum += a[i] * b[i]; return sum; };
  const t = start?.length === count ? Float64Array.from(start) : new Float64Array(count);
  const [left, ap] = [new Float64Array(count), new Float64Array(count)];
  apply(t, ap);
  for (let i = 0; i < count; i++) left[i] = power[i] - ap[i];
  const z = Float64Array.from(left, (v, i) => v / own[i]);
  const p = Float64Array.from(z);
  const enough = 1e-14 * dot(power, power);
  let rz = dot(left, z);
  for (let n = 0; n < 5000 && dot(left, left) > enough; n++) {
    apply(p, ap);
    const step = rz / dot(p, ap);
    for (let i = 0; i < count; i++) { t[i] += step * p[i]; left[i] -= step * ap[i]; z[i] = left[i] / own[i]; }
    const next = dot(left, z);
    for (let i = 0; i < count; i++) p[i] = z[i] + (next / rz) * p[i];
    rz = next;
  }
  return t;
}

/** Which way the heat goes through each cell, as cells for arrowsOf() in flow.js: vector in W for each mm across it */
export function heatFlow(grid, warmer) {
  const { columns, rows, size, from, on } = grid;
  const cells = [];
  on.forEach((is, i) => {
    if (!is) return;
    const [c, r] = [i % columns, Math.floor(i / columns)];
    const to = (k, inside) => (inside ? between(grid, i, k) * (warmer[i] - warmer[k]) : 0);
    const vector = [(to(i + 1, c < columns - 1) - to(i - 1, c > 0)) / 2 / size, (to(i + columns, r < rows - 1) - to(i - columns, r > 0)) / 2 / size];
    cells.push({ layer: 0, at: [from[0] + (c + 0.5) * size, from[1] + (r + 0.5) * size], size, vector, density: Math.hypot(...vector) });
  });
  return cells;
}

/** The warmest place: { at: [x, y], warmer } */
export function warmest({ size, columns, from, on }, warmer) {
  let best = -1;
  warmer.forEach((t, i) => { if (on[i] && (best === -1 || t > warmer[best])) best = i; });
  return { at: [from[0] + ((best % columns) + 0.5) * size, from[1] + (Math.floor(best / columns) + 0.5) * size], warmer: warmer[best] };
}
