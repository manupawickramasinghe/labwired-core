// Impedance of a track, or of a pair of tracks, from its cross-section: the electric field between the copper, on a grid that is fine
// at the edges of the copper. From the energy in the field comes the capacitance, once with the materials (C) and once with air
// instead (C0): impedance = 1 / (c √(C C0)), and the wave is √(C / C0) times slower than light. Lengths are in mm.
//
// It holds for waves much longer than the cross-section, and for tracks with straight sides: etched ones are a little narrower at the top.

const EPS0 = 8.8541878128e-12; // F/m
export const LIGHT = 299792458; // m/s
const AWAY = 1e-9; // mm, places that are one
const GROWS = 1.3; // each cell to the next, away from an edge
const SMOOTH = 4; // times larger cells where there is no edge of copper
const PER_EDGE = 11; // cells across the narrowest track or gap, on the coarser of the two grids
const TENTH = 0.1; // of a wavelength: the most that a cross-section may measure

/** Grid lines that hit every edge, with cells that grow from there. edges: [[place, size of the cell beside it]] */
function gridLines(edges, coarse) {
  const sizes = new Map();
  for (const [place, size] of edges) { const key = Number(place.toFixed(9)); sizes.set(key, Math.min(size, sizes.get(key) ?? Infinity)); }
  const at = [...sizes.keys()].sort((a, b) => a - b);
  const lines = [at[0]];
  for (let i = 1; i < at.length; i++) {
    const long = at[i] - at[i - 1];
    // from both edges towards each other, always on the side with the smaller cells
    const sides = [[], []];
    const next = [sizes.get(at[i - 1]), sizes.get(at[i])];
    for (let sum = 0; sum < long;) { const k = next[0] <= next[1] ? 0 : 1; sides[k].push(next[k]); sum += next[k]; next[k] = Math.min(next[k] * GROWS, coarse); }
    const steps = [...sides[0], ...sides[1].toReversed()];
    const all = steps.reduce((sum, s) => sum + s, 0);
    let x = at[i - 1];
    for (const step of steps) lines.push(x += (step * long) / all);
    lines[lines.length - 1] = at[i];
  }
  return lines;
}

/** Solves A x = b in place, for a symmetric positive A of which each row holds the `band` values before the diagonal, then the diagonal */
function solve(A, b, band) {
  const w = band + 1;
  const n = b.length;
  for (let i = 0; i < n; i++) {
    const row = i * w + band - i;
    const first = Math.max(0, i - band);
    for (let j = first; j <= i; j++) {
      const other = j * w + band - j;
      let sum = A[row + j];
      for (let k = Math.max(first, j - band); k < j; k++) sum -= A[row + k] * A[other + k];
      A[row + j] = i === j ? Math.sqrt(sum) : sum / A[other + j];
    }
    let sum = b[i];
    for (let k = first; k < i; k++) sum -= A[row + k] * b[k];
    b[i] = sum / A[row + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    const row = i * w + band - i;
    b[i] /= A[row + i];
    for (let k = Math.max(0, i - band); k < i; k++) b[k] -= A[row + k] * b[i];
  }
}

/**
 * The energy of the field for 1 V, as capacitance in F/m. conductors: [{ x1, x2, y1, y2, v }], v in volts; a height of 0 is allowed.
 * slabs: [{ y1, y2, er, loss }] from side to side, and air elsewhere. box: [x1, y1, x2, y2], walls at 0 V.
 * -> { C, loss: the share of the energy that is lost in each turn of the wave }
 */
function field({ conductors, slabs, box: [x1, y1, x2, y2], fine, air }) {
  const coarse = Math.max(x2 - x1, y2 - y1) / 25;
  const from = (size, places) => places.map((place) => [place, size]);
  const X = gridLines([...from(coarse, [x1, x2]), ...from(fine, conductors.flatMap((c) => [c.x1, c.x2]).filter((x) => x > x1 && x < x2))], coarse);
  const Y = gridLines([...from(fine * SMOOTH, [y1, y2, ...slabs.flatMap((s) => [s.y1, s.y2])]), ...from(fine, conductors.flatMap((c) => [c.y1, c.y2]))], coarse);
  const [nx, ny] = [X.length, Y.length];
  const slabOf = Y.slice(1).map((y, j) => slabs.findLast((s) => (y + Y[j]) / 2 > s.y1 && (y + Y[j]) / 2 < s.y2));
  const er = slabOf.map((s) => (air ? 1 : s?.er ?? 1));
  // the points: fixed on copper and walls, unknown elsewhere, numbered along the shorter side
  const V = new Float64Array(nx * ny);
  const id = new Int32Array(nx * ny).fill(-1);
  const at = (i, j) => i * ny + j;
  const known = (i, j) => conductors.find((c) => X[i] >= c.x1 - AWAY && X[i] <= c.x2 + AWAY && Y[j] >= c.y1 - AWAY && Y[j] <= c.y2 + AWAY)?.v ?? (i === 0 || j === 0 || i === nx - 1 || j === ny - 1 ? 0 : null);
  let n = 0;
  const visit = (i, j) => { const v = known(i, j); if (v === null) id[at(i, j)] = n++; else V[at(i, j)] = v; };
  if (ny <= nx) for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) visit(i, j);
  else for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) visit(i, j);
  // the links between neighbours: how well the material beside each conducts the field, and how much of that is loss
  const links = [];
  const tall = (j) => Y[j + 1] - Y[j];
  const wide = (i) => X[i + 1] - X[i];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      if (i + 1 < nx) {
        let [g, lost] = [0, 0];
        for (const k of [j - 1, j]) if (k >= 0 && k + 1 < ny) { const part = (er[k] * tall(k)) / 2 / wide(i); g += part; lost += part * (slabOf[k]?.loss ?? 0); }
        links.push([at(i, j), at(i + 1, j), g, lost]);
      }
      if (j + 1 < ny) {
        const g = (er[j] * ((i > 0 ? wide(i - 1) : 0) + (i + 1 < nx ? wide(i) : 0))) / 2 / tall(j);
        links.push([at(i, j), at(i, j + 1), g, g * (slabOf[j]?.loss ?? 0)]);
      }
    }
  }
  const band = Math.min(nx, ny) + 1;
  const A = new Float64Array(n * (band + 1));
  const b = new Float64Array(n);
  for (const [p, q, g] of links) {
    const [i, k] = [id[p], id[q]];
    if (i >= 0) A[i * (band + 1) + band] += g;
    if (k >= 0) A[k * (band + 1) + band] += g;
    if (i >= 0 && k >= 0) A[Math.max(i, k) * (band + 1) + band - Math.abs(i - k)] -= g;
    else if (i >= 0) b[i] += g * V[q];
    else if (k >= 0) b[k] += g * V[p];
  }
  solve(A, b, band);
  for (let k = 0; k < id.length; k++) if (id[k] >= 0) V[k] = b[id[k]];
  let [energy, lost] = [0, 0];
  for (const [p, q, g, l] of links) { const d = (V[p] - V[q]) ** 2; energy += g * d; lost += l * d; }
  return { C: energy * EPS0, loss: lost / energy };
}

/**
 * shape: { conductors, slabs, box } as above. fine: mm of the coarser grid at the edges. mode: 1 for one track at 1 V, 2 for two at ±1 V or both at 1 V
 * -> { ohms: of each track, eps: how much slower than light, squared, loss, C, L: per metre, step: how much the finer grid changed the
 *      impedance, as a share }. Two grids, then the value for cells of size zero, as the error at the edges falls about with the cell.
 */
export function sectionOf(shape, fine, tracks = 1) {
  const on = (size) => {
    const [real, empty] = [false, true].map((air) => field({ ...shape, fine: size, air }));
    const [C, C0] = [real.C / tracks, empty.C / tracks];
    return { ohms: 1 / (LIGHT * Math.sqrt(C * C0)), eps: C / C0, loss: real.loss };
  };
  const [coarse, better] = [on(fine), on(fine / 2)];
  const [ohms, eps, loss] = ['ohms', 'eps', 'loss'].map((key) => 2 * better[key] - coarse[key]);
  const slow = Math.sqrt(eps) / LIGHT;
  return { ohms, eps, loss, C: slow / ohms, L: slow * ohms, step: Math.abs(better.ohms / coarse.ohms - 1) };
}

/**
 * The cross-section of a track on a board.
 * width, thick: of the copper. below, above: { sheets: [{ thickness, er, loss }] from the track outwards, plane: is there copper at the end? }.
 * With no plane at the end there is air. mask: { thickness, er, loss } over an outer track, or null. left, right: mm to copper beside it, or null.
 * pair: { gap } if the other half of a pair is on the right, as wide as this one and with the same distance beyond it; then `right` is not used
 * -> { conductors, slabs, box, narrow: the smallest width or gap, span: mm across all of it }
 */
export function trackShape({ width, thick, below, above, mask = null, left = null, right = null, pair = null }, mode = 1) {
  const slabs = [];
  const stack = (sheets, from, sign) => sheets.reduce((y, s) => { const to = y + sign * s.thickness; slabs.push({ y1: Math.min(y, to), y2: Math.max(y, to), er: s.er, loss: s.loss ?? 0 }); return to; }, from);
  const [deep, high] = [(below?.sheets ?? []).reduce((sum, s) => sum + s.thickness, 0), (above?.sheets ?? []).reduce((sum, s) => sum + s.thickness, 0)];
  // the sheet beside an inner track fills the space between the copper
  if (above?.sheets.length) slabs.push({ y1: 0, y2: thick, er: above.sheets[0].er, loss: above.sheets[0].loss ?? 0 });
  else if (mask) slabs.push({ y1: 0, y2: thick + mask.thickness, er: mask.er, loss: mask.loss ?? 0 });
  stack(below?.sheets ?? [], 0, -1);
  stack(above?.sheets ?? [], thick, 1);
  const near = Math.min(...[below?.plane && deep, above?.plane && high].filter(Boolean), Infinity);
  const half = pair ? pair.gap / 2 + width : width / 2;
  const reach = Math.max(12 * (near === Infinity ? deep + high : near), 8 * width, 3 * Math.max(left ?? 0, right ?? 0), 2);
  const track = (x1, v) => ({ x1, x2: x1 + width, y1: 0, y2: thick, v });
  const conductors = pair ? [track(pair.gap / 2, mode), track(-pair.gap / 2 - width, 1)] : [track(-width / 2, 1)];
  const far = half + reach;
  if (left !== null) conductors.push({ x1: -far, x2: -half - left, y1: 0, y2: thick, v: 0 });
  const other = pair ? left : right;
  if (other !== null) conductors.push({ x1: half + other, x2: far, y1: 0, y2: thick, v: 0 });
  return {
    conductors, slabs, box: [-far, below?.plane ? -deep : -deep - reach, far, above?.plane ? thick + high : thick + high + reach],
    narrow: Math.min(width, ...[left, right, pair?.gap].filter((g) => g !== null && g !== undefined), near), span: 2 * half + 2 * Math.min(near, left ?? near, other ?? near),
  };
}

/**
 * -> { ohms, eps, loss, C, L, step }, for a pair { ...of one track in odd mode, pair: ohms between the two }. ghz: the highest frequency that matters.
 * Throws a sentence if the method does not hold for this track
 */
export function impedance(track, ghz = 0) {
  if (!track.below?.plane && !track.above?.plane && track.left === null && track.right === null) throw new Error('there is no ground near this track, so it has no impedance of its own');
  const shape = trackShape(track, track.pair ? -1 : 1);
  const er = Math.max(1, ...shape.slabs.map((s) => s.er));
  if (ghz && shape.span > (TENTH * LIGHT) / (ghz * 1e6 * Math.sqrt(er))) throw new Error(`the cross-section is ${Number(shape.span.toPrecision(3))} mm wide, more than a tenth of a wavelength at ${ghz} GHz, where this method no longer holds`);
  const found = sectionOf(shape, shape.narrow / PER_EDGE, track.pair ? 2 : 1);
  return track.pair ? { ...found, pair: 2 * found.ohms } : found;
}
