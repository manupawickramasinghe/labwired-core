// The last moments of a circuit's waveforms, and what instruments show for them.

export class Waves {
  constructor(channels, keepSeconds = 0.1) {
    this.channels = channels;
    this.keep = keepSeconds;
    this.samples = []; // { t: seconds, values: [one per channel] }
  }

  add(samples) {
    this.samples.push(...samples);
    const from = this.samples.findIndex((s) => s.t >= this.end - this.keep);
    if (from > 0) this.samples.splice(0, from);
  }

  get end() {
    return this.samples.at(-1)?.t ?? 0;
  }

  /** The samples of the last `seconds`, or null as long as there are not so many */
  last(seconds) {
    const first = this.samples.findIndex((s) => s.t > this.end - seconds);
    return first > 0 && this.samples.length - first > 2 ? this.samples.slice(first) : null;
  }

  /** Values over the last `seconds` between two leads. Without a second lead: against the board's ground */
  between(red, black, seconds = this.keep) {
    const a = this.#place(red);
    const b = black ? this.#place(black) : -1;
    const first = Math.max(0, this.samples.findIndex((s) => s.t > this.end - seconds));
    const t = [];
    const v = [];
    for (const s of this.samples.slice(first)) {
      t.push(s.t);
      v.push(s.values[a] - (b === -1 ? 0 : s.values[b]));
    }
    return { t, v };
  }

  /** The average of f(value, value, ...) of these channels over the samples after `from`; null without samples. A channel null is ground */
  average(channels, f, from = -Infinity) {
    const [a, b, c] = channels.map((name) => (name === null ? -1 : this.#place(name)));
    let sum = 0;
    let count = 0;
    for (let i = this.samples.length - 1; i >= 0 && this.samples[i].t > from; i--, count++) {
      const { values } = this.samples[i];
      sum += f(values[a] ?? 0, values[b] ?? 0, values[c] ?? 0);
    }
    return count ? sum / count : null;
  }

  #place(name) {
    const i = this.channels.indexOf(name);
    if (i === -1) throw new Error(`the circuit has no waveform "${name}"`);
    return i;
  }
}

const mean = (v) => v.reduce((sum, x) => sum + x, 0) / v.length;

/** How a meter turns a wave into one number. Each looks at one mains period */
export const MODES = {
  ac: { label: 'AC, RMS', read: (v) => { const m = mean(v); return Math.sqrt(mean(v.map((x) => (x - m) ** 2))); } },
  dc: { label: 'DC, average', read: mean },
  rms: { hidden: true, read: (v) => Math.sqrt(mean(v.map((x) => x * x))) }, // steady part included: what heats a resistance
  pp: { label: 'Peak to peak', read: (v) => Math.max(...v) - Math.min(...v) },
};

/** null until a whole period has been seen */
export function reading(waves, { red, black, mode }, hz = 50) {
  const { t, v } = waves.between(red, black, 1 / hz);
  if (!t.length || t.at(-1) - t[0] < 0.98 / hz) return null;
  return MODES[mode].read(v);
}

/** 0.0123, 'V' -> "12.3 mV". Below what a good hand-held meter can see, it reads zero, as that meter would */
export function withUnit(value, unit) {
  if (value === null) return '–';
  if (Math.abs(value) < (unit === 'A' ? 1e-5 : 1e-4)) return `0.00 ${unit}`;
  const [scale, prefix] = Math.abs(value) >= 1000 ? [1e-3, 'k'] : Math.abs(value) >= 1 ? [1, ''] : Math.abs(value) >= 1e-3 ? [1e3, 'm'] : [1e6, 'µ'];
  const shown = value * scale;
  const digits = Math.abs(shown) >= 100 ? 1 : Math.abs(shown) >= 10 ? 2 : 3;
  return `${shown.toFixed(digits)} ${prefix}${unit}`;
}

/** A 1-2-5 step for each of 8 divisions, and the value in the middle of the screen, so that low..high fits in 6 */
export function scale(low, high) {
  const need = Math.max((high - low) / 6, 1e-6);
  const power = 10 ** Math.floor(Math.log10(need));
  const step = [1, 2, 5, 10].map((n) => n * power).find((s) => s >= need * 0.999);
  return { step, middle: Math.round((low + high) / 2 / step) * step };
}

/** At most `most` points that keep the shape: the lowest and highest value of each stretch, in order */
export function thin(values, most) {
  const step = Math.max(1, Math.ceil((2 * values.length) / most));
  const points = [];
  for (let from = 0; from < values.length; from += step) {
    let [low, high] = [from, from];
    for (let i = from; i < Math.min(from + step, values.length); i++) {
      if (values[i] < values[low]) low = i;
      if (values[i] > values[high]) high = i;
    }
    points.push(Math.min(low, high));
    if (low !== high) points.push(Math.max(low, high));
  }
  return points; // positions in `values`
}

/** Draws traces like an oscilloscope: 10 by 8 divisions. -> the step per division of each trace */
export function drawScope(canvas, waves, traces, seconds) {
  const ratio = globalThis.devicePixelRatio ?? 1;
  const [w, h] = [canvas.clientWidth, canvas.clientHeight];
  if (!w || !h) return [];
  const size = [Math.round(w * ratio), Math.round(h * ratio)];
  if (canvas.width !== size[0] || canvas.height !== size[1]) [canvas.width, canvas.height] = size;
  const g = canvas.getContext('2d', { willReadFrequently: true }); // short lines: quicker without the graphics card
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#ffffff1c';
  for (let i = 1; i < 10; i++) g.fillRect((w * i) / 10, 0, i === 5 ? 2 : 1, h);
  for (let i = 1; i < 8; i++) g.fillRect(0, (h * i) / 8, w, i === 4 ? 2 : 1);
  return traces.map(({ red, black, color }) => {
    const { t, v } = waves.between(red, black, seconds);
    if (v.length < 2) return null;
    const { step, middle } = scale(Math.min(...v), Math.max(...v));
    g.strokeStyle = color;
    g.lineWidth = 1.6;
    g.beginPath();
    thin(v, w).forEach((i, n) => {
      const x = w - ((waves.end - t[i]) / seconds) * w;
      const y = h / 2 - (((v[i] - middle) / step) * h) / 8;
      if (n) g.lineTo(x, y); else g.moveTo(x, y);
    });
    g.stroke();
    return step;
  });
}
