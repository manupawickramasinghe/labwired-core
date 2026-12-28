// The last moments of a circuit's waveforms, and what a meter would show for them.

export class Waves {
  constructor(channels, keepSeconds = 0.04) {
    this.channels = channels;
    this.keep = keepSeconds;
    this.samples = []; // { t: seconds, values: [one per channel] }
  }

  add(samples) {
    this.samples.push(...samples);
    const last = this.samples.at(-1)?.t ?? 0;
    const from = this.samples.findIndex((s) => s.t >= last - this.keep);
    if (from > 0) this.samples.splice(0, from);
  }

  /** Values of "name", or of "name - other" */
  series(expression) {
    const [a, b] = expression.split(' - ').map((name) => {
      const i = this.channels.indexOf(name);
      if (i === -1) throw new Error(`the circuit has no waveform "${name}"`);
      return i;
    });
    return this.samples.map(({ values }) => values[a] - (b === undefined ? 0 : values[b]));
  }

  /** What an ordinary AC meter shows: the RMS over the last whole period. null until there is one */
  rms(expression, hz = 50) {
    const last = this.samples.at(-1)?.t ?? 0;
    if (!this.samples.length || last - this.samples[0].t < 1 / hz) return null;
    const all = this.series(expression);
    const from = this.samples.findIndex((s) => s.t > last - 1 / hz);
    const part = all.slice(from);
    return Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length);
  }
}

/** At most `most` points that keep the shape: the lowest and highest value of each stretch, in order */
export function thin(values, most) {
  const step = Math.ceil((2 * values.length) / most);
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

/** Draws waves on a canvas, like an oscilloscope. traces: [{ show, color }] */
export function drawScope(canvas, waves, traces, [low, high]) {
  const ratio = globalThis.devicePixelRatio ?? 1;
  const [w, h] = [canvas.clientWidth, canvas.clientHeight];
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * ratio)) [canvas.width, canvas.height] = [Math.round(w * ratio), Math.round(h * ratio)];
  const g = canvas.getContext('2d', { willReadFrequently: true }); // short lines: quicker without the graphics card
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  g.strokeStyle = '#ffffff1c';
  g.beginPath();
  for (let i = 1; i < 4; i++) g.rect((w * i) / 4, -1, 0, h + 2);
  for (let i = 1; i < 4; i++) g.rect(-1, (h * i) / 4, w + 2, 0);
  g.stroke();
  const end = waves.samples.at(-1)?.t ?? 0;
  for (const { show, color } of traces) {
    g.strokeStyle = color;
    g.lineWidth = 1.6;
    g.beginPath();
    const values = waves.series(show);
    thin(values, w).forEach((i, n) => {
      const x = w - ((end - waves.samples[i].t) / waves.keep) * w;
      const y = h - ((values[i] - low) / (high - low)) * h;
      if (n) g.lineTo(x, y); else g.moveTo(x, y);
    });
    g.stroke();
  }
}
