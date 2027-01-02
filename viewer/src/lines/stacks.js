// From the layers of a board to the cross-section of a track on it, and the stack-ups that board makers usually sell.
import { impedance } from './section.js';

const MASK = { thickness: 0.015, er: 3.8, loss: 0.02 }; // over the copper, if the file does not say: a usual figure
const COPPER = 0.035;
const LOSS = 0.02; // of FR-4, a usual figure

/** stack: from readStackup() -> the same, ready to calculate with, or null if the file does not say enough */
export const statedStack = (stack) => (stack.stated ? { name: 'the stack-up of the board file', layers: stack.layers, mask: maskOf(stack), gaps: stack.gaps.map((g) => ({ ...g, loss: g.loss ?? LOSS })) } : null);
const maskOf = ({ mask }) => { const said = mask?.front ?? mask?.back; return { ...MASK, ...(said ? { thickness: said.thickness, er: said.er ?? MASK.er } : {}) }; };

/**
 * What a board of this many layers can be made of, from the thinnest to the thickest first gap. The figures are usual ones for boards with
 * two sheets of glass cloth, 3313 and 7628. No maker has confirmed them -> [{ name, layers, gaps, mask }]
 */
export function usualStacks(count, board = 1.6) {
  const layers = Array.from({ length: count }, () => ({ thickness: COPPER }));
  const inside = board - count * COPPER;
  const make = (name, gaps) => ({ name, layers, mask: MASK, gaps: gaps.map(([thickness, er]) => ({ thickness, er, loss: LOSS })) });
  if (count === 2) return [make(`${board} mm between the layers' outsides`, [[inside, 4.5]])];
  const alternate = (thin, er) => {
    const cores = Math.floor((count - 1) / 2);
    const core = (inside - thin * (count - 1 - cores)) / cores;
    return Array.from({ length: count - 1 }, (_, i) => (i % 2 ? [core, 4.5] : [thin, er]));
  };
  return [[0.0994, 4.1], [0.2104, 4.4]].map(([thin, er]) => [thin, alternate(thin, er)]).filter(([, gaps]) => gaps.every(([t]) => t > 0.05)).map(([thin, gaps]) => make(`${thin.toFixed(2)} mm to the next layer`, gaps))
    .concat(make(`${(inside / (count - 1)).toFixed(2)} mm between all layers`, Array.from({ length: count - 1 }, () => [inside / (count - 1), 4.5])));
}

/** How long a via between two layers is, with their copper, as KiCad counts it. A distance that the stack-up does not say has to be filled in before */
export const viaIn = ({ layers, gaps }) => (a, b) => { const [from, to] = [Math.min(a, b), Math.max(a, b)]; return gaps.slice(from, to).reduce((sum, g) => sum + g.thickness, 0) + layers.slice(from, to + 1).reduce((sum, l) => sum + l.thickness, 0); };

/** The sheets from a layer to the next plane on one side, or to the surface of the board if there is none. step: -1 up, 1 down */
function towards(stack, layer, step, plane) {
  const sheets = [];
  const end = plane ?? (step < 0 ? 0 : stack.layers.length - 1);
  for (let k = layer; k !== end; k += step) {
    const gap = stack.gaps[step < 0 ? k - 1 : k];
    sheets.push(gap);
    if (k + step !== end || plane === null) sheets.push({ ...gap, thickness: stack.layers[k + step].thickness }); // a layer without copper here is filled
  }
  return { sheets, plane: plane !== null };
}

/** piece: from piecesOf() -> what impedance() of section.js takes */
export function trackOn(stack, piece) {
  const last = stack.layers.length - 1;
  const outer = piece.layer === 0 || piece.layer === last;
  const [up, down] = [[-1, piece.up], [1, piece.down]].map(([step, plane]) => towards(stack, piece.layer, step, plane));
  const [below, above] = !outer ? [down, up] : [piece.layer === 0 ? down : up, null];
  return { width: piece.width, thick: stack.layers[piece.layer].thickness, below, above, mask: outer ? stack.mask : null, left: piece.near, right: piece.gap === null ? piece.far : null, pair: piece.gap === null ? null : { gap: piece.gap } };
}

/** Impedances of many pieces, each cross-section only once. ohms of a pair is between its two tracks; a piece of a pair whose halves are apart counts twice */
export class Impedances {
  #known = new Map();
  /** -> { ohms, eps, loss, width } or { why } */
  of(stack, piece, pair, ghz) {
    const key = JSON.stringify([stack.name, piece.layer, piece.width, piece.near, piece.far, piece.gap, piece.up, piece.down, ghz]);
    if (!this.#known.has(key)) {
      try { const { ohms, eps, loss, pair: both } = impedance(trackOn(stack, piece), ghz); this.#known.set(key, { one: ohms, both: both ?? 2 * ohms, eps, loss, width: piece.width }); } catch (error) { this.#known.set(key, { why: error.message }); }
    }
    const found = this.#known.get(key);
    return found.why ? found : { ohms: pair ? found.both : found.one, eps: found.eps, loss: found.loss, width: pair ? found.width / 2 : found.width };
  }
  get count() { return this.#known.size; }
}
