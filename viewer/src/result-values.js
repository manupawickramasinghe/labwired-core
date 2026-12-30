// The highest and lowest values of a result, and the value at a place. Lines are 7 numbers each: back (0 or 1), x1, y1, x2, y2, width, value.
import { nearest } from './plane.js';

const REACH = 0.15; // mm: how far beside a track still counts as on it

/** The line with the highest value: { value, at: [x, y] its middle, back }, or null */
export function highestOf(lines) {
  let best = -1;
  for (let i = 0; i < (lines?.length ?? 0); i += 7) if (best === -1 || lines[i + 6] > lines[best + 6]) best = i;
  return best === -1 ? null : { value: lines[best + 6], at: [(lines[best + 1] + lines[best + 3]) / 2, (lines[best + 2] + lines[best + 4]) / 2], back: Boolean(lines[best]) };
}

/** The value of the line at a place, or null. A track lies on an area, so the narrowest line that is there counts */
export function currentOn(lines, at, back) {
  let best = null;
  for (let i = 0; i < (lines?.length ?? 0); i += 7) {
    if (Boolean(lines[i]) !== back) continue;
    const reach = lines[i + 5] / 2 + REACH;
    if (at[0] < Math.min(lines[i + 1], lines[i + 3]) - reach || at[0] > Math.max(lines[i + 1], lines[i + 3]) + reach || at[1] < Math.min(lines[i + 2], lines[i + 4]) - reach || at[1] > Math.max(lines[i + 2], lines[i + 4]) + reach) continue;
    const { away } = nearest([lines[i + 1], lines[i + 2]], [lines[i + 3], lines[i + 4]], at);
    const beside = Math.max(0, away - lines[i + 5] / 2);
    if (beside > REACH) continue;
    if (!best || beside < best.beside || (beside === best.beside && lines[i + 5] < best.width)) best = { beside, width: lines[i + 5], value: lines[i + 6] };
  }
  return best && best.value;
}

/** map: { columns, rows, on, degrees } -> { highest, lowest }, each { value, at: [x, y] from 0, 0 to 1, 1 } */
export function mapExtremes({ columns, rows, on, degrees }) {
  let [low, high] = [-1, -1];
  on.forEach((is, i) => {
    if (!is) return;
    if (low === -1 || degrees[i] < degrees[low]) low = i;
    if (high === -1 || degrees[i] > degrees[high]) high = i;
  });
  const [highest, lowest] = [high, low].map((i) => (i === -1 ? null : { value: degrees[i], at: [((i % columns) + 0.5) / columns, (Math.floor(i / columns) + 0.5) / rows] }));
  return { highest, lowest };
}
