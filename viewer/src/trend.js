// The lowest, highest and average reading since the program started, and a small line of the last ones.
import { make } from './make.js';
import { withUnit } from './waves.js';

const POINTS = 90; // of the line

/** The readings so far: lowest, highest, average, and the last ones */
export class History {
  constructor(points = POINTS) {
    this.points = points;
    this.clear();
  }

  clear() {
    this.last = [];
    this.count = this.sum = 0;
    this.min = this.max = null;
  }

  add(value) {
    this.count += 1;
    this.sum += value;
    this.min = Math.min(value, this.min ?? value);
    this.max = Math.max(value, this.max ?? value);
    this.last.push(value);
    if (this.last.length > this.points) this.last.shift();
  }

  get average() { return this.count ? this.sum / this.count : null; }

  /** The last readings as the points of a line in a box of w by h, the newest at the right. A line that hardly moves lies in the middle */
  line(w, h) {
    const [low, high] = [Math.min(...this.last), Math.max(...this.last)];
    const span = Math.max(high - low, 0.002 * Math.max(Math.abs(low), Math.abs(high)), 1e-9);
    const middle = (low + high) / 2;
    return this.last.map((v, i) => [w - ((this.last.length - 1 - i) / (this.points - 1)) * w, h / 2 - ((v - middle) / span) * (h - 2)].map((x) => Number(x.toFixed(1))));
  }
}

const [WIDTH, HEIGHT] = [96, 22];

export class Trend {
  #at = null; // the chip's time of the last reading: while it stands still, nothing is added

  constructor(unit) {
    this.unit = unit;
    this.history = new History();
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [k, v] of Object.entries({ viewBox: `0 0 ${WIDTH} ${HEIGHT}`, class: 'trend', preserveAspectRatio: 'none', 'aria-hidden': 'true' })) this.svg.setAttribute(k, v);
    this.path = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    this.svg.append(this.path);
    this.said = Object.fromEntries(['min', 'max', 'average'].map((k) => [k, make('dd', { textContent: '–' })]));
    this.box = make('div', { className: 'meter-trend' }, make('dl', {}, ...[['min', 'Min'], ['max', 'Max'], ['average', 'Avg']].map(([k, text]) => make('div', {}, make('dt', { textContent: text }), this.said[k]))));
  }

  clear() {
    this.#at = null;
    this.history.clear();
    this.#draw();
  }

  /** at: the time of the reading, in seconds */
  add(value, at) {
    if (value === null || at === this.#at) return;
    this.#at = at;
    this.history.add(value);
    this.#draw();
  }

  get values() {
    const { min, max, average } = this.history;
    return { min, max, average };
  }

  #draw() {
    for (const [k, v] of Object.entries(this.values)) this.said[k].textContent = withUnit(v, this.unit);
    this.path.setAttribute('points', this.history.last.length > 1 ? this.history.line(WIDTH, HEIGHT).map((p) => p.join(',')).join(' ') : '');
  }
}
