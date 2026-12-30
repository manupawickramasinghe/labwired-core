// What an oscilloscope works out from a wave: { t: [seconds], v: [values] }. Between two samples the wave is a straight line.

const HYSTERESIS = 0.1; // of peak to peak: a wave has to go so far beyond a level before it counts as crossed, or noise would count
const STILL = 1e-4; // V or A: a smaller wobble has no frequency

/** 1-2-5 steps from low to high */
export const stepsBetween = (low, high) => Array.from({ length: 40 }, (_, i) => Number(`${[1, 2, 5][i % 3]}e${Math.floor(i / 3) - 7}`)).filter((s) => s >= low * 0.999 && s <= high * 1.001);

/** The times at which the wave goes up through a level (or down, with slope 'falling') */
export function crossings({ t, v }, level, slope = 'rising', by = 0) {
  const sign = slope === 'falling' ? -1 : 1;
  const over = (i) => sign * (v[i] - level);
  const found = [];
  let [armed, last] = [false, null];
  for (let i = 0; i < v.length; i++) {
    if (i && over(i - 1) < 0 && over(i) >= 0) last = t[i - 1] + ((t[i] - t[i - 1]) * over(i - 1)) / (over(i - 1) - over(i));
    if (over(i) < -by) [armed, last] = [true, null];
    if (armed && last !== null && over(i) >= by) {
      found.push(last);
      armed = false;
    }
  }
  return found;
}

const range = (v) => v.reduce(([low, high], x) => [Math.min(low, x), Math.max(high, x)], [Infinity, -Infinity]);

/** Where the screen starts, so that a crossing stands in its middle. level: null for halfway up -> { from, level, at: the crossing, or null if there is none and the latest moment is shown } */
export function startOfScreen(wave, { level = null, slope = 'rising' }, seconds) {
  const end = wave.t.at(-1);
  const [low, high] = range(wave.v);
  const set = level ?? (low + high) / 2;
  const at = high - low < STILL ? undefined : crossings(wave, set, slope, HYSTERESIS * 0.5 * (high - low)).findLast((time) => time + seconds / 2 <= end + 1e-12);
  return at === undefined ? { from: end - seconds, level: set, at: null } : { from: at - seconds / 2, level: set, at };
}

/** The value at a time, or null outside the wave */
export function valueAtTime({ t, v }, time) {
  const i = t.findIndex((x) => x >= time);
  if (i === -1 || (i === 0 && t[0] > time)) return null;
  return i === 0 ? v[0] : v[i - 1] + ((v[i] - v[i - 1]) * (time - t[i - 1])) / (t[i] - t[i - 1]);
}

/**
 * -> { low, high, peak: from low to high, mean, rms, hz, duty: the part of the time above halfway }. Over whole periods if two or
 * more crossings are in the wave; otherwise over all of it, and hz and duty are null. null without a wave
 */
export function measure(wave) {
  if (wave.v.length < 2) return null;
  const [low, high] = range(wave.v);
  const peak = high - low;
  const middle = (low + high) / 2;
  const ups = peak < STILL ? [] : crossings(wave, middle, 'rising', HYSTERESIS * peak);
  const [from, to] = ups.length > 1 ? [ups[0], ups.at(-1)] : [wave.t[0], wave.t.at(-1)];
  let [sum, squares, above] = [0, 0, 0];
  for (let i = 1; i < wave.v.length; i++) {
    const [t1, t2] = [Math.max(from, wave.t[i - 1]), Math.min(to, wave.t[i])];
    if (t2 <= t1) continue;
    const at = (time) => wave.v[i - 1] + ((wave.v[i] - wave.v[i - 1]) * (time - wave.t[i - 1])) / (wave.t[i] - wave.t[i - 1]);
    const [a, b] = [at(t1), at(t2)];
    const long = t2 - t1;
    sum += ((a + b) / 2) * long;
    squares += ((a * a + a * b + b * b) / 3) * long; // of a straight line
    if (a >= middle && b >= middle) above += long;
    else if (a > middle || b > middle) above += (long * (Math.max(a, b) - middle)) / Math.abs(a - b);
  }
  const long = to - from;
  return { low, high, peak, mean: sum / long, rms: Math.sqrt(squares / long), hz: ups.length > 1 ? (ups.length - 1) / long : null, duty: ups.length > 1 ? above / long : null };
}

/** What two cursors say: places a and b in seconds -> { seconds, hz: 1 / that, value: the difference, or null } */
export function between(wave, a, b) {
  const [first, second] = [valueAtTime(wave, a), valueAtTime(wave, b)];
  return { seconds: b - a, hz: b === a ? null : 1 / Math.abs(b - a), value: first === null || second === null ? null : second - first };
}

/** The samples as a table for a spreadsheet. channels: [{ name, unit, t, v }] with the same times, cut to from..to */
export function csvOf(channels, from, to) {
  const word = (text) => (/[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
  const digits = (v) => String(Number(v.toPrecision(7)));
  const rows = [['Time (s)', ...channels.map(({ name, unit }) => `${name} (${unit})`)].map(word).join(',')];
  channels[0]?.t.forEach((t, i) => { if (t >= from && t <= to) rows.push([t, ...channels.map(({ v }) => v[i])].map(digits).join(',')); });
  return `${rows.join('\n')}\n`;
}

/** 0.0021 -> '2.1 ms' */
export function timeText(seconds, digits = 3) {
  const size = Math.abs(seconds);
  const [by, unit] = size >= 1 || size === 0 ? [1, 's'] : size >= 1e-3 ? [1e3, 'ms'] : [1e6, 'µs'];
  return `${digits ? (seconds * by).toPrecision(digits) : Number((seconds * by).toPrecision(3))} ${unit}`;
}
export function hzText(hz) {
  if (hz === null) return '–';
  const [by, unit] = hz >= 1e6 ? [1e-6, 'MHz'] : hz >= 1000 ? [1e-3, 'kHz'] : [1, 'Hz'];
  const shown = hz * by;
  return `${shown.toFixed(shown >= 100 ? 1 : shown >= 10 ? 2 : 3)} ${unit}`;
}
