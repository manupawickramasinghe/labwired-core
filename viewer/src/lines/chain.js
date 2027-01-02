// Lines and parts one after another, as 2 x 2 matrices [A, B, C, D] that are multiplied, and what a network analyser would show of them.
// Frequencies are in Hz, lengths in mm, impedances in ohm. Complex numbers as in complex.js.
import { abs, add, cosh, div, mul, sinh, sub } from './complex.js';
import { LIGHT } from './section.js';

const ONE = [1, 0];
const NONE = [0, 0];
const RHO = 1.724e-8; // ohm m, copper
const MU0 = 4e-7 * Math.PI;

/** Loss and turn of a wave for each metre. line: { ohms, eps, loss: share of the field's energy, width: mm of copper } */
function gamma({ ohms, eps, loss = 0, width }, f) {
  const turns = (2 * Math.PI * f * Math.sqrt(eps)) / LIGHT;
  // the current runs in a thin skin of the copper, here on the side of the track that faces the plane, and in the plane as wide again
  const skin = width ? Math.sqrt(Math.PI * f * MU0 * RHO) / (ohms * width * 1e-3) : 0;
  return [skin + (turns * loss) / 2, turns];
}

/** A piece of line, `long` mm */
export function line(l, long, f) {
  const g = mul(gamma(l, f), [long * 1e-3, 0]);
  const [c, s] = [cosh(g), sinh(g)];
  return [c, mul(s, [l.ohms, 0]), div(s, [l.ohms, 0]), c];
}
/** The impedance of a side branch with an open end */
export function openBranch(l, long, f) { const [A, , C] = line(l, long, f); return div(A, C); }

/** A part in the line, or from the line to ground. z: its impedance */
export const series = (z) => [ONE, z, NONE, ONE];
export const shunt = (z) => [ONE, NONE, div(ONE, z), ONE];
export const chain = (...list) => list.reduce(([a, b, c, d], [e, f, g, h]) => [add(mul(a, e), mul(b, g)), add(mul(a, f), mul(b, h)), add(mul(c, e), mul(d, g)), add(mul(c, f), mul(d, h))], [ONE, NONE, NONE, ONE]);

/** Impedance of a part. Real ones are never pure: esr in ohm and esl in H, 0 if not given */
export const part = {
  resistor: (ohms, f, { esl = 0 } = {}) => [ohms, 2 * Math.PI * f * esl],
  inductor: (henry, f, { esr = 0 } = {}) => [esr, 2 * Math.PI * f * henry],
  capacitor: (farad, f, { esr = 0, esl = 0 } = {}) => [esr, 2 * Math.PI * f * esl - 1 / (2 * Math.PI * f * farad)],
};

/** What comes back and what goes through between two ends of `ohms` -> { s11, s21, s12, s22 } */
export function scattering([A, B, C, D], ohms) {
  const [b, c] = [div(B, [ohms, 0]), mul(C, [ohms, 0])];
  const all = add(A, b, c, D);
  return {
    s11: div(sub(add(A, b), add(c, D)), all), s21: div([2, 0], all),
    s12: div(mul([2, 0], sub(mul(A, D), mul(B, C))), all), s22: div(sub(add(b, D), add(A, c)), all),
  };
}
/** Decibels of power that do not get in, because they come back */
export const reflected = (s11) => -10 * Math.log10(Math.max(1e-12, 1 - abs(s11) ** 2));
