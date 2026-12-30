// The oscilloscope: up to four channels on a screen of 10 by 8 divisions, with a trigger, two cursors, measurements of what is
// on the screen, and files of it. It fits a wide, low dock as well as a column of 280 px.
//
//   const scope = new Oscilloscope(scopeElements(container));
//   scope.open(circuit); scope.start(waveforms); scope.add(samples); scope.draw();
//   scope.addTrace({ red, black, unit }); scope.state();
import { CHANNELS } from './colour-scales.js';
import { iconButton, make } from './make.js';
import { between, csvOf, hzText, measure, startOfScreen, stepsBetween, timeText, valueAtTime } from './scope-maths.js';
import { Waves, scale, thin, withUnit } from './waves.js';

const TIMES = stepsBetween(50e-6, 20e-3); // per division
const VOLTS = stepsBetween(1e-3, 200);
const AMPS = stepsBetween(1e-5, 20);
const [ACROSS, DOWN] = [10, 8];
const KEEP = 1.7; // screens of waves are kept, so that a crossing with half a screen on both sides is among them
const VALUES = [['peak', 'Pk-Pk', 'Peak to peak'], ['mean', 'Mean', 'Mean'], ['rms', 'RMS', 'RMS, with the steady part'], ['hz', 'Freq', 'Frequency'], ['duty', 'Duty', 'Part of the time above halfway']];
const short = (text) => text.replace(/(\.\d*?)0+(?= )/, '$1').replace(/\.(?= )/, ''); // 200.0 mV -> 200 mV

const option = (value, textContent, selected) => make('option', { value, textContent, selected });
const choice = (label, options, selected, onchange) => make('select', { 'aria-label': label, title: label, onchange: (e) => onchange(options[e.target.selectedIndex][0]) }, ...options.map(([value, text]) => option(value ?? '', text, value === selected)));

/** Everything that the oscilloscope needs, in a container of its own */
export function scopeElements(container) {
  const where = {
    scope: make('canvas', { className: 'scope-screen', tabIndex: 0, 'aria-label': 'Oscilloscope screen' }),
    status: make('span', { className: 'scope-status', role: 'status' }),
    time: make('label', { className: 'scope-field' }),
    trigger: make('div', { className: 'scope-field', role: 'group', 'aria-label': 'Trigger' }),
    cursors: iconButton('cursors', 'Two cursors: time and value between them', { text: 'Cursors', 'aria-pressed': false }),
    freeze: iconButton('freeze', 'Freeze', { text: 'Freeze', 'aria-pressed': false }),
    csv: iconButton('download', 'Save the samples on the screen as a table (CSV)', { text: 'CSV' }),
    picture: iconButton('download', 'Save a picture of the screen (PNG)', { text: 'PNG' }),
    channels: make('div', { className: 'scope-channels' }),
    more: iconButton('add', 'Add a channel', { text: 'Channel', className: 'scope-more' }),
    cursorText: make('output', { className: 'scope-cursors', hidden: true }),
  };
  container.classList.add('scope');
  container.dataset.region = 'scope';
  container.append(
    make('div', { className: 'scope-bar' }, where.time, where.trigger, make('span', { className: 'scope-buttons' }, where.cursors, where.freeze, where.csv, where.picture)),
    make('div', { className: 'scope-body' }, make('div', { className: 'scope-view' }, where.scope, where.status, where.cursorText), make('div', { className: 'scope-side' }, where.channels, where.more)),
  );
  return where;
}

export class Oscilloscope {
  #frozen = null;
  #view = null; // what is on the screen: { from, seconds, traces }
  #held = null; // the cursor that is dragged: 0 or 1
  traces = [];
  per = 5e-3; // seconds in a division
  trigger = { channel: 0, slope: 'rising', level: null }; // channel: -1 for none, level: null for halfway up
  cursors = null; // [part of the screen, part of the screen]
  active = 0; // the channel of the cursors

  /** where: from scopeElements(), or only { scope: canvas, channels, freeze, time, more } */
  constructor(where) {
    this.where = where;
    where.time.replaceChildren(make('span', { textContent: 'Time/div' }), make('select', { 'aria-label': 'Time per division', onchange: (e) => { this.per = TIMES[e.target.selectedIndex]; this.#keep(); this.draw(); } }, ...TIMES.map((t) => option(t, timeText(t, 0), t === this.per))));
    where.freeze.onclick = () => this.freeze(!this.#frozen);
    if (where.status) where.more.onclick = () => this.addTrace(); // a page with only the few elements has its own button
    if (where.cursors) where.cursors.onclick = () => this.#setCursors(this.cursors ? null : [0.25, 0.5]);
    if (where.csv) where.csv.onclick = () => this.#save('csv');
    if (where.picture) where.picture.onclick = () => this.#save('png');
    const { scope } = where;
    const part = (e) => Math.min(1, Math.max(0, e.offsetX / scope.clientWidth));
    scope.addEventListener('pointerdown', (e) => {
      if (!this.cursors || e.button) return;
      this.#held = Math.abs(part(e) - this.cursors[0]) <= Math.abs(part(e) - this.cursors[1]) ? 0 : 1;
      scope.setPointerCapture(e.pointerId);
      this.#move(this.#held, part(e));
    });
    scope.addEventListener('pointermove', (e) => { if (this.#held !== null) this.#move(this.#held, part(e)); });
    for (const over of ['pointerup', 'pointercancel']) scope.addEventListener(over, () => { this.#held = null; });
    scope.addEventListener('keydown', (e) => {
      const by = { ArrowLeft: -0.005, ArrowRight: 0.005 }[e.key];
      if (!by || !this.cursors) return;
      e.preventDefault();
      const which = e.shiftKey ? 1 : 0;
      this.#move(which, Math.min(1, Math.max(0, this.cursors[which] + by)));
    });
    this.resize = new ResizeObserver(() => this.draw());
    this.resize.observe(scope);
  }

  /** circuit: { nodes: [[name, label]], wires: [[name, label]], scope: [{ red, black }] } */
  open(circuit) {
    this.circuit = circuit;
    this.waves = null;
    this.freeze(false);
    this.traces = [];
    this.active = 0;
    this.trigger = { channel: 0, slope: 'rising', level: null };
    this.#setCursors(null);
    circuit.scope.forEach((t) => this.addTrace(t));
    this.#show();
  }

  start(channels) {
    this.waves = new Waves(channels);
    this.#keep();
    this.freeze(false);
  }

  add(samples) { this.waves.add(samples); }

  /** Only as much as the screen needs: at 20 ms in a division that is a lot */
  #keep() { if (this.waves) this.waves.keep = Math.max(0.1, KEEP * ACROSS * this.per); }

  freeze(on) {
    // a copy: the live waves go on underneath
    this.#frozen = on && this.waves ? Object.assign(new Waves(this.waves.channels), { samples: [...this.waves.samples] }) : null;
    this.where.freeze.setAttribute('aria-pressed', Boolean(this.#frozen));
    this.draw();
  }

  addTrace(from = {}) {
    if (this.traces.length >= CHANNELS.length) return;
    const color = CHANNELS.find((c) => !this.traces.some((t) => t.color === c));
    // per: units in a division, null for automatic. middle: the value in the middle of the screen
    this.traces.push({ unit: 'V', red: this.circuit.nodes[0][0], black: '', per: null, middle: 0, ...from, color });
    this.#show();
  }

  #name({ red, black }) {
    const all = [...this.circuit.nodes, ...this.circuit.wires];
    const label = (name) => all.find(([n]) => n === name)?.[1] ?? name;
    return `${label(red)}${black ? ` to ${label(black)}` : ''}`;
  }

  // ---- the settings ----
  #show() {
    const { nodes, wires } = this.circuit;
    this.where.channels.replaceChildren(...this.traces.map((trace, i) => {
      const name = `channel ${i + 1}`;
      const all = [...nodes.map(([v, l]) => [v, l]), ...wires.map(([v, l]) => [v, `${l} (current)`])];
      const source = choice(`Channel ${i + 1}`, all, trace.red, (v) => {
        trace.red = v;
        trace.unit = wires.some(([w]) => w === v) ? 'A' : 'V';
        trace.per = null;
        if (trace.unit === 'A') trace.black = '';
        this.#show();
      });
      const against = choice(`Measured against, ${name}`, [['', 'Board ground'], ...nodes], trace.black ?? '', (v) => { trace.black = v; this.draw(); });
      against.disabled = trace.unit === 'A';
      trace.said = make('dd', { className: 'per' });
      trace.offset = make('input', { type: 'number', step: 'any', title: 'Value in the middle of the screen', 'aria-label': `Middle of the screen, ${name}`, onchange: () => { if (Number.isFinite(trace.offset.valueAsNumber)) trace.middle = trace.offset.valueAsNumber; this.draw(); } });
      const steps = [[null, 'Auto'], ...(trace.unit === 'A' ? AMPS : VOLTS).map((s) => [s, short(withUnit(s, trace.unit))])];
      const per = choice(`${trace.unit === 'A' ? 'Current' : 'Voltage'} per division, ${name}`, steps, trace.per, (v) => { trace.per = v; this.draw(); });
      trace.values = Object.fromEntries(VALUES.map(([key]) => [key, make('dd', { textContent: '–' })]));
      return make('section', { className: 'channel', style: `--key: ${trace.color}`, 'aria-label': `Channel ${i + 1} settings` },
        make('button', { type: 'button', className: 'channel-key', textContent: i + 1, title: 'Use this channel for the cursors', 'aria-label': `Use channel ${i + 1} for the cursors`, 'aria-pressed': i === this.active, onclick: () => { this.active = i; this.#show(); } }),
        source, iconButton('close', `Remove channel ${i + 1}`, { onclick: () => this.#remove(i) }),
        make('div', { className: 'channel-scale' }, against, per, trace.offset),
        make('dl', { className: 'channel-values' }, make('div', { title: 'Scale' }, make('dt', { textContent: 'Scale' }), trace.said), ...VALUES.map(([key, text, title]) => make('div', { title }, make('dt', { textContent: text }), trace.values[key]))));
    }));
    if (this.where.more) this.where.more.disabled = this.traces.length >= CHANNELS.length;
    this.#showTrigger();
    this.draw();
  }

  #remove(i) {
    this.traces.splice(i, 1);
    if (this.active >= i) this.active = Math.max(0, this.active - 1);
    if (this.trigger.channel === i) this.trigger = { ...this.trigger, channel: this.traces.length ? 0 : -1, level: null };
    else if (this.trigger.channel > i) this.trigger.channel -= 1;
    this.#show();
  }

  #showTrigger() {
    const { trigger } = this.where;
    if (!trigger) return;
    const set = (more) => { Object.assign(this.trigger, more); this.#showTrigger(); this.draw(); };
    const { channel, slope, level } = this.trigger;
    this.levelInput = make('input', { type: 'number', step: 'any', className: 'scope-level', value: level ?? '', 'aria-label': 'Trigger level', title: 'Trigger level; empty: halfway up', disabled: channel === -1, onchange: (e) => { this.trigger.level = Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : null; this.draw(); } });
    trigger.replaceChildren(make('span', { textContent: 'Trigger' }),
      choice('Trigger source', [[-1, 'Off'], ...this.traces.map((_, i) => [i, `Ch ${i + 1}`])], channel, (v) => set({ channel: v, level: null })),
      Object.assign(choice('Trigger slope', [['rising', 'Rising'], ['falling', 'Falling']], slope, (v) => set({ slope: v })), { disabled: channel === -1 }), this.levelInput);
  }

  #setCursors(cursors) {
    this.cursors = cursors;
    this.where.cursors?.setAttribute('aria-pressed', Boolean(cursors));
    if (this.where.cursorText) this.where.cursorText.hidden = !cursors;
    this.draw();
  }

  #move(which, to) {
    this.cursors[which] = to;
    this.draw();
  }

  // ---- the screen ----
  /** What the screen shows now, worked out from the waves */
  #look() {
    const waves = this.#frozen ?? this.waves;
    if (!waves?.samples.length) return null;
    const seconds = ACROSS * this.per;
    const by = this.traces[this.trigger.channel];
    const start = by ? startOfScreen(waves.window(by.red, by.black, waves.samples[0].t, waves.end), this.trigger, seconds) : { from: waves.end - seconds, at: null, level: null };
    const traces = this.traces.map((trace) => {
      const wave = waves.window(trace.red, trace.black, start.from, start.from + seconds);
      const seen = measure({ t: wave.t, v: wave.v });
      if (trace.per) return { trace, wave, seen, step: trace.per, middle: trace.middle };
      if (!seen) return { trace, wave, seen, step: null, middle: 0 };
      const { step, middle } = this.#auto(trace, seen);
      return { trace, wave, seen, step, middle };
    });
    return { ...start, seconds, traces };
  }

  /** An automatic scale stays while the wave fits and still fills a quarter of the screen */
  #auto(trace, seen) {
    // a steady voltage is no reason for µV in a division: then the scale starts at 0
    const steady = seen.peak < 0.005 * Math.max(Math.abs(seen.low), Math.abs(seen.high));
    const [low, high] = steady ? [Math.min(0, seen.low), Math.max(0, seen.high)] : [seen.low, seen.high];
    const wide = Math.max(high - low, trace.unit === 'A' ? 1e-4 : 1e-2);
    const [bottom, top] = [(low + high - wide) / 2, (low + high + wide) / 2];
    const { fit } = trace;
    if (!fit || fit.of !== `${trace.red} ${trace.black}` || low < fit.middle - 3.6 * fit.step || high > fit.middle + 3.6 * fit.step || wide < 2 * fit.step) trace.fit = { ...scale(bottom, top), of: `${trace.red} ${trace.black}` };
    return trace.fit;
  }

  draw() {
    const { scope, status, cursorText } = this.where;
    if (!this.circuit) return;
    const ratio = globalThis.devicePixelRatio ?? 1;
    const [w, h] = [scope.clientWidth, scope.clientHeight];
    if (!w || !h) return;
    const size = [Math.round(w * ratio), Math.round(h * ratio)];
    if (scope.width !== size[0] || scope.height !== size[1]) [scope.width, scope.height] = size;
    const g = scope.getContext('2d', { willReadFrequently: true }); // short lines: quicker without the graphics card
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.#view = this.#look();
    const view = this.#view;
    paintScreen(g, w, h, view, this.#marks(), this.#colours());
    this.traces.forEach((trace, i) => {
      const seen = view?.traces[i];
      trace.said.textContent = seen?.step ? `${short(withUnit(seen.step, trace.unit))}/div` : '';
      trace.offset.disabled = !trace.per;
      if (document.activeElement !== trace.offset) trace.offset.value = seen?.step ? Number((trace.per ? trace.middle : seen.middle).toPrecision(4)) : '';
      if (!trace.per && seen?.step) trace.middle = seen.middle; // by hand it goes on from here
      for (const [key] of VALUES) trace.values[key].textContent = valueText(key, seen?.seen, trace.unit);
    });
    if (this.levelInput) this.levelInput.placeholder = view?.level == null ? 'auto' : Number(view.level.toFixed(5)) && Number(view.level.toPrecision(3));
    if (status) status.textContent = !view ? 'Run the program' : this.#frozen ? 'Frozen' : view.at !== null ? 'Triggered' : this.trigger.channel === -1 ? 'Free running' : 'No trigger';
    if (cursorText) cursorText.replaceChildren(...this.#cursorValues().map(([name, value]) => make('span', {}, make('i', { textContent: name }), ` ${value}`)));
  }

  /** What the cursors say: [[name, text]] */
  #cursorValues() {
    const found = this.#cursors();
    const trace = this.traces[this.active];
    if (!found || !trace) return [];
    return [['Δt', timeText(found.seconds)], ['1/Δt', hzText(found.hz)], [trace.unit === 'A' ? 'ΔI' : 'ΔV', withUnit(found.value, trace.unit)]];
  }
  #cursors() {
    if (!this.cursors || !this.#view) return null;
    const { from, seconds, traces } = this.#view;
    const wave = traces[this.active]?.wave;
    return wave ? between(wave, ...this.cursors.map((c) => from + c * seconds)) : null;
  }
  #marks() { return { cursors: this.cursors, active: this.active, trigger: this.trigger.channel }; }

  #colours() {
    const style = getComputedStyle(this.where.scope);
    const colour = (name, otherwise) => style.getPropertyValue(name).trim() || otherwise;
    return { screen: colour('--screen', '#10141a'), grid: colour('--screen-grid', '#2a323c'), text: colour('--screen-text', '#d6dee6'), mono: colour('--mono', 'monospace') };
  }

  // ---- files ----
  /** kind: 'csv' or 'png' -> a Blob of what is on the screen, or null */
  async file(kind) {
    const view = this.#view;
    if (!view) return null;
    if (kind === 'csv') return new Blob([csvOf(view.traces.map(({ trace, wave }) => ({ name: this.#name(trace), unit: trace.unit, ...wave })), view.from, view.from + view.seconds)], { type: 'text/csv' });
    const [w, h, ratio, line] = [1000, 560, 2, 22];
    const foot = 14 + line * (this.traces.length + 1);
    const canvas = make('canvas', { width: w * ratio, height: (h + foot) * ratio });
    const g = canvas.getContext('2d');
    const colours = this.#colours();
    g.scale(ratio, ratio);
    g.fillStyle = colours.screen;
    g.fillRect(0, 0, w, h + foot);
    paintScreen(g, w, h, view, this.#marks(), colours);
    g.font = `13px ${colours.mono}`;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    const say = (text, row, colour) => { g.fillStyle = colour; g.fillText(text, 12, h + 8 + line * (row + 0.5)); };
    say([`${timeText(this.per, 0)}/div`, ...this.#cursorValues().map((v) => v.join(' '))].join('   '), 0, colours.text);
    view.traces.forEach(({ trace, seen, step }, i) => say([`${i + 1}  ${this.#name(trace)}`, step ? `${short(withUnit(step, trace.unit))}/div` : '', ...VALUES.map(([key, text]) => `${text} ${valueText(key, seen, trace.unit)}`)].join('   '), i + 1, trace.color));
    return new Promise((done) => canvas.toBlob(done, 'image/png'));
  }

  async #save(kind) {
    const file = await this.file(kind);
    if (!file) return;
    const href = URL.createObjectURL(file);
    make('a', { href, download: `oscilloscope.${kind}` }).click();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  }

  /** What a person sees, as plain JSON: values in V, A, seconds and Hz */
  state() {
    const view = this.#view;
    const found = this.#cursors();
    return {
      secondsPerDivision: this.per, frozen: Boolean(this.#frozen),
      trigger: { channel: this.trigger.channel + 1 || null, slope: this.trigger.slope, level: view?.level ?? this.trigger.level, found: Boolean(view && view.at !== null) },
      cursors: found && { channel: this.active + 1, seconds: found.seconds, hz: found.hz, difference: found.value },
      channels: this.traces.map((trace, i) => ({ channel: i + 1, name: this.#name(trace), unit: trace.unit, perDivision: view?.traces[i].step ?? null, ...(({ peak, mean, rms, hz, duty } = {}) => ({ peakToPeak: peak ?? null, mean: mean ?? null, rms: rms ?? null, hz: hz ?? null, duty: duty ?? null }))(view?.traces[i].seen ?? undefined) })),
    };
  }
}

function valueText(key, seen, unit) {
  if (!seen) return '–';
  if (key === 'hz') return hzText(seen.hz);
  if (key === 'duty') return seen.duty === null ? '–' : `${(seen.duty * 100).toFixed(1)} %`;
  return withUnit(seen[key], unit);
}

/** view: { from, seconds, at, level, traces: [{ trace: { color, unit }, wave, step, middle }] }, or null for an empty screen */
function paintScreen(g, w, h, view, { cursors, active, trigger }, colours) {
  g.fillStyle = colours.screen;
  g.fillRect(0, 0, w, h);
  const [dx, dy] = [w / ACROSS, h / DOWN];
  // lines on whole pixels, so that they are sharp
  g.fillStyle = colours.grid;
  for (let i = 1; i < ACROSS; i++) if (i !== ACROSS / 2) g.fillRect(Math.round(i * dx), 0, 1, h);
  for (let i = 1; i < DOWN; i++) if (i !== DOWN / 2) g.fillRect(0, Math.round(i * dy), w, 1);
  g.globalAlpha = 0.45;
  g.fillStyle = colours.text;
  const [cx, cy] = [Math.round(w / 2), Math.round(h / 2)];
  g.fillRect(cx, 0, 1, h);
  g.fillRect(0, cy, w, 1);
  for (let i = 1; i < ACROSS * 5; i++) g.fillRect(Math.round((i * dx) / 5), cy - 2, 1, 5);
  for (let i = 1; i < DOWN * 5; i++) g.fillRect(cx - 2, Math.round((i * dy) / 5), 5, 1);
  g.globalAlpha = 1;
  if (!view) return;
  const { from, seconds, traces, level, at } = view;
  g.lineJoin = 'round';
  g.font = `600 10px ${colours.mono}`;
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  const heightOf = ({ step, middle }, v) => h / 2 - ((v - middle) / step) * dy;
  // the channel of the cursors last, on top
  const order = traces.map((_, i) => i).sort((a, b) => (a === active) - (b === active));
  for (const i of order) {
    const seen = traces[i];
    const { trace: { color }, wave: { t, v }, step } = seen;
    if (!step || v.length < 2) continue;
    g.strokeStyle = g.fillStyle = color;
    g.lineWidth = 1.6;
    g.beginPath();
    thin(v, w * 2).forEach((k, n) => {
      const x = ((t[k] - from) / seconds) * w;
      if (n) g.lineTo(x, heightOf(seen, v[k])); else g.moveTo(x, heightOf(seen, v[k]));
    });
    g.stroke();
    // where 0 is, at the left edge: an arrow with the number of the channel
    const zero = heightOf(seen, 0);
    const y = Math.min(h - 8, Math.max(8, zero));
    g.beginPath();
    if (zero === y) for (const [px, py] of [[0, y - 7], [11, y - 7], [17, y], [11, y + 7], [0, y + 7]]) g.lineTo(px, py);
    else for (const [px, py] of zero < y ? [[0, 14], [0, 6], [7, 0], [14, 6], [14, 14]] : [[0, h - 14], [0, h - 6], [7, h], [14, h - 6], [14, h - 14]]) g.lineTo(px + i * 16, py);
    g.fill();
    g.fillStyle = colours.screen;
    g.fillText(i + 1, zero === y ? 6 : 7 + i * 16, zero === y ? y + 0.5 : zero < y ? 9 : h - 8);
  }
  const by = traces[trigger];
  if (by?.step) {
    g.fillStyle = by.trace.color;
    const y = Math.min(h - 5, Math.max(5, heightOf(by, level)));
    g.beginPath();
    for (const [px, py] of [[w, y - 5], [w - 9, y], [w, y + 5]]) g.lineTo(px, py);
    g.fill();
    if (at !== null) {
      g.beginPath();
      for (const [px, py] of [[cx - 5, 0], [cx + 5, 0], [cx, 8]]) g.lineTo(px, py);
      g.fill();
    }
  }
  if (cursors) {
    g.strokeStyle = g.fillStyle = colours.text;
    g.lineWidth = 1;
    cursors.forEach((c, i) => {
      const x = Math.round(c * w) + 0.5;
      g.setLineDash([5, 3]);
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, h);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = colours.text;
      g.fillRect(Math.min(w - 13, Math.max(0, x - 6.5)), h - 14, 13, 14);
      g.fillStyle = colours.screen;
      g.fillText('AB'[i], Math.min(w - 6.5, Math.max(6.5, x)), h - 6.5);
      const wave = traces[active]?.wave;
      const v = wave ? valueAtTime(wave, from + c * seconds) : null;
      if (v === null || !traces[active].step) return;
      g.fillStyle = traces[active].trace.color;
      g.beginPath();
      g.arc(x, heightOf(traces[active], v), 3.5, 0, 2 * Math.PI);
      g.fill();
    });
  }
}
