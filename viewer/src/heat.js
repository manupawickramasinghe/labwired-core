// Where the temperature of each part settles, from the power it uses. All values are [lowest, highest].
import { reading } from './waves.js';

const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const times = (a, k) => [a[0] * k, a[1] * k];

/** Power of one cause of heat in watts, or null while it is not known yet */
function watts(cause, waves, level) {
  if (cause.gpio !== undefined && level(cause.gpio) !== 1) return [0, 0];
  if (cause.wire) {
    const amps = waves.samples.length ? reading(waves, { red: cause.wire, mode: 'rms' }) : null;
    return amps === null ? null : times(cause.ohms, amps * amps);
  }
  return cause.watts;
}

/**
 * part: { causes: [{ watts } or { wire, ohms }, either with gpio: only while that pin is high], perWatt?, atLeast? }
 * perWatt: degrees above the air for each watt. Without it, only the power is known.
 * -> { watts, celsius } with null for what is not known
 */
export function heatOf(part, waves, level, air) {
  let sum = [0, 0];
  for (const cause of part.causes) {
    const w = watts(cause, waves, level);
    if (!w) return { watts: null, celsius: null };
    sum = add(sum, w);
  }
  return { watts: sum, celsius: part.perWatt ? [air + sum[0] * part.perWatt[0], air + sum[1] * part.perWatt[1]] : null };
}

const span = ([low, high], digits) => (low.toFixed(digits) === high.toFixed(digits) ? low.toFixed(digits) : `${low.toFixed(digits)} to ${high.toFixed(digits)}`);

export const powerText = (w) => (w ? (w[1] < 1 ? `${span(times(w, 1000), 0)} mW` : `${span(w, 2)} W`) : '–');
export const degreesText = (part, c) => (c ? `${part.atLeast ? `${c[0].toFixed(0)} °C or more` : `${span(c, 0)} °C`}` : part.perWatt ? '–' : 'not known');
