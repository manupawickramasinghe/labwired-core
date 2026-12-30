// The range of a result: from which value to which it is coloured, and the round values on its legend.
import { rgbAt } from './colour-scales.js';

const STEPS = [1, 2, 5, 10];
const MOST_TICKS = 9;
const clean = (v) => Number(v.toPrecision(12)); // 0.30000000000000004 is 0.3

/** The smallest 1-2-5 step of which at most 9 marks fit: count(step) says how many there are */
function stepFor(span, count) {
  const power = 10 ** Math.floor(Math.log10(span / 10));
  return [power, power * 10, power * 100].flatMap((p) => STEPS.slice(0, 3).map((n) => clean(n * p))).find((step) => count(step) <= MOST_TICKS);
}

/** Widens low..high to round values with 5 to 9 marks. least: the smallest span that is shown */
export function niceRange(low, high, least = 0) {
  const top = Math.max(high, low + least, low + 1e-12);
  const ends = (step) => [Math.floor(low / step + 1e-9), Math.ceil(top / step - 1e-9)];
  const step = stepFor(top - low, (s) => { const [a, b] = ends(s); return b - a + 1; });
  const [a, b] = ends(step);
  return { low: clean(a * step), high: clean(b * step) };
}

/** The range for a new result: the one before, while the result fits and still uses half of it, so that the colours do not jump */
export function steadyRange(before, low, high, least = 0) {
  const span = before && before.high - before.low;
  if (before && low >= before.low && high <= before.high && (Math.max(high - low, least) >= span * 0.45)) return before;
  return niceRange(low, high, least);
}

/** 5 to 9 round values from low to high, whatever these two are */
export function ticksOf(low, high) {
  if (!(high > low)) return [];
  const marks = (step) => {
    const [a, b] = [Math.ceil(low / step - 1e-9), Math.floor(high / step + 1e-9)];
    return Array.from({ length: b - a + 1 }, (_, i) => clean((a + i) * step));
  };
  const step = stepFor(high - low, (s) => marks(s).length);
  const found = marks(step);
  return found.length < 5 ? marks(step / 2) : found; // 2.5 instead of 5
}

/** Values up to `most` read best with this factor and unit: 0.004 'V' -> { by: 1000, unit: 'mV' }. A unit such as A/mm² has no m or µ */
export function prefixFor(most, unit) {
  if (!/^[VAW]$/.test(unit) || !(most > 0) || most >= 1) return { by: 1, unit };
  return most >= 1e-3 ? { by: 1e3, unit: `m${unit}` } : { by: 1e6, unit: `µ${unit}` };
}

/**
 * What the drawings need to know: { low, high, scale: a name in colour-scales.js, unit, ticks: round values from low to
 * high, by: the factor to the shown unit, bands: null for smooth colours, else the values between two colours, text(value): the number as the legend writes it }
 */
export function rangeOf({ low, high, scale, unit, stepped = false }) {
  const ticks = ticksOf(low, high);
  const { by, unit: shown } = prefixFor(Math.max(Math.abs(low), Math.abs(high)), unit);
  const step = ticks.length > 1 ? (ticks[1] - ticks[0]) * by : 1;
  const digits = [0, 1, 2, 3, 4, 5, 6].find((n) => Math.abs(step * 10 ** n - Math.round(step * 10 ** n)) < 1e-6) ?? 6;
  return { low, high, scale, unit: shown, ticks, by, bands: stepped ? ticks : null, text: (value, more = 0) => (value * by).toFixed(digits + more) };
}

/** Where a value is in a range, 0 to 1. With bands all values between two marks are at one place */
export function placeIn({ low, high, bands }, value) {
  const part = (v) => Math.min(1, Math.max(0, (v - low) / (high - low)));
  if (!bands) return part(value);
  const edges = [low, ...bands.filter((b) => b > low && b < high)];
  const band = Math.max(0, edges.findLastIndex((edge) => value >= edge));
  return edges.length === 1 ? 0.5 : band / (edges.length - 1); // from the darkest colour to the brightest
}

/** [red, green, blue], each 0 to 255 */
export const rgbOf = (range, value) => rgbAt(range.scale, placeIn(range, value));
export const cssOf = (range, value) => `rgb(${rgbOf(range, value).join(' ')})`;
