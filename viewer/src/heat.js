// Where the temperature of each part settles, from the power it uses. All values are [lowest, highest].
import { reading } from './waves.js';

const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const times = (a, k) => [a[0] * k, a[1] * k];

/** Power of one cause of heat in watts, or null while it is not known yet. seconds: how much has to be seen for that */
function watts(cause, waves, level, seconds) {
  if (cause.gpio !== undefined && level(cause.gpio) !== 1) return [0, 0];
  if (cause.across) {
    if (!waves?.samples.length || waves.end - waves.samples[0].t < seconds * 0.98) return null;
    const { across: [a, b], ohms, wire, amps } = cause;
    if (amps) return times(amps, Math.max(0, waves.average([a, b], (x, y) => x - y)));
    const w = wire ? Math.abs(waves.average([a, b, wire], (x, y, i) => (x - y) * i)) : waves.average([a, b], (x, y) => (x - y) ** 2) / ohms;
    return [w, w];
  }
  if (cause.wire) {
    const amps = waves?.samples.length ? reading(waves, { red: cause.wire, mode: 'rms' }) : null;
    return amps === null ? null : times(cause.ohms, amps * amps);
  }
  return cause.watts;
}

/**
 * part: { causes, perWatt?, atLeast?, seconds? }. A cause is { watts } or { wire, ohms }, either with gpio: only while
 * that pin is high. Or, between two nodes, { across, ohms }, { across, wire } or { across, amps }
 * perWatt: degrees above the air for each watt. Without it, only the power is known.
 * -> { watts, celsius } with null for what is not known
 */
export function heatOf(part, waves, level, air) {
  let sum = [0, 0];
  for (const cause of part.causes) {
    const w = watts(cause, waves, level, part.seconds ?? 0.02);
    if (!w) return { watts: null, celsius: null };
    sum = add(sum, w);
  }
  return { watts: sum, celsius: part.perWatt ? [air + sum[0] * part.perWatt[0], air + sum[1] * part.perWatt[1]] : null };
}

const span = ([low, high], digits) => (low.toFixed(digits) === high.toFixed(digits) ? low.toFixed(digits) : `${low.toFixed(digits)} to ${high.toFixed(digits)}`);

export const powerText = (w) => (w ? w[1] > 0 && w[1] < 0.0005 ? 'under 1 mW' : (w[1] < 1 ? `${span(times(w, 1000), 0)} mW` : `${span(w, 2)} W`) : '–');
export const degreesText = (part, c) => (c ? `${part.atLeast ? `${c[0].toFixed(0)} °C or more` : `${span(c, 0)} °C`}` : part.perWatt ? '–' : 'not known');

// Dark to bright, so that it also reads without seeing colours: 20, 40, 60, 80 and 100 °C
export const SCALE = { low: 20, high: 100, colours: ['#2b1a6b', '#8c2981', '#de4968', '#fe9f6d', '#fcfdbf'] };

/** The colour of a temperature. A range takes its warm end */
export const heatColour = (celsius) => (celsius ? colourAt((celsius[1] - SCALE.low) / (SCALE.high - SCALE.low)) : null);

/** A colour of the scale: 0 is its dark end, 1 the bright one */
export function colourAt(part) {
  const { colours } = SCALE;
  const at = Math.min(1, Math.max(0, part)) * (colours.length - 1);
  const i = Math.min(Math.floor(at), colours.length - 2);
  const parts = (c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
  const [a, b] = [parts(colours[i]), parts(colours[i + 1])];
  return `#${a.map((v, k) => Math.round(v + (b[k] - v) * (at - i)).toString(16).padStart(2, '0')).join('')}`;
}
