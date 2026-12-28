// The instruments panel: meters and an oscilloscope that the visitor points at the circuit.
import { MODES, Waves, drawScope, reading, withUnit } from './waves.js';

const COLORS = ['#6cb2ff', '#ffb454', '#7ee08a', '#ff8fb1'];
const TIMES = [[0.01, '1 ms'], [0.02, '2 ms'], [0.04, '4 ms'], [0.1, '10 ms']]; // whole screen, per division

const make = (tag, properties = {}, ...children) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(properties)) if (k.startsWith('aria-')) e.setAttribute(k, v); else e[k] = v;
  e.append(...children);
  return e;
};
const choice = (label, options, selected, onchange) => make('label', { className: 'pick' }, make('span', { textContent: label }),
  make('select', { 'aria-label': label, onchange: (e) => onchange(options[e.target.selectedIndex][0]) }, ...options.map(([value, text]) => make('option', { textContent: text, selected: value === selected }))));

export class Instruments {
  #count = { V: 0, A: 0 };
  #frozen = null;

  /** where: the elements { meters, scope, channels, freeze, time } */
  constructor(where) {
    this.where = where;
    this.seconds = 0.04;
    where.time.replaceChildren(...choice('Time per division', TIMES, this.seconds, (s) => { this.seconds = s; this.draw(); }).childNodes);
    where.freeze.onclick = () => {
      // a copy: the live waves go on underneath
      this.#frozen = this.#frozen ? null : Object.assign(new Waves(this.waves.channels), { samples: [...this.waves.samples] });
      where.freeze.setAttribute('aria-pressed', Boolean(this.#frozen));
      this.draw();
    };
  }

  /** A project's circuit: { nodes: [[name, label]], wires: [[name, label]], meters, scope } */
  open(circuit) {
    this.circuit = circuit;
    this.waves = null;
    this.#frozen = null;
    this.where.freeze.setAttribute('aria-pressed', false);
    this.#count = { V: 0, A: 0 };
    this.where.meters.replaceChildren();
    this.meters = [];
    this.traces = [];
    circuit.meters.forEach((m) => this.addMeter(m.unit, m));
    circuit.scope.forEach((t) => this.addTrace(t));
  }

  start(channels) {
    this.waves = new Waves(channels);
  }

  add(samples) {
    this.waves.add(samples);
  }

  #leads(unit, thing, changed) {
    const { nodes, wires } = this.circuit;
    if (unit === 'A') return [choice('Wire', wires, thing.red, (v) => { thing.red = v; changed(); })];
    return [
      choice('Red lead', nodes, thing.red, (v) => { thing.red = v; changed(); }),
      choice('Black lead', [['', 'Board ground'], ...nodes], thing.black ?? '', (v) => { thing.black = v; changed(); }),
    ];
  }

  addMeter(unit, from = {}) {
    const { nodes, wires } = this.circuit;
    const meter = { unit, red: (unit === 'A' ? wires : nodes)[0][0], black: '', mode: 'ac', ...from };
    const name = `${unit === 'A' ? 'Ammeter' : 'Voltmeter'} ${++this.#count[unit]}`;
    meter.output = make('output', { textContent: '–', 'aria-label': `${name} reading` });
    const box = make('section', { className: 'meter', 'aria-label': name },
      make('header', {}, make('b', { textContent: name }), make('button', { type: 'button', textContent: '×', 'aria-label': `Remove ${name}`, onclick: () => {
        box.remove();
        this.meters.splice(this.meters.indexOf(meter), 1);
      } })),
      meter.output, ...this.#leads(unit, meter, () => this.draw()),
      choice('Reading', Object.entries(MODES).filter(([, m]) => !m.hidden).map(([k, m]) => [k, m.label]), meter.mode, (v) => { meter.mode = v; this.draw(); }));
    this.meters.push(meter);
    this.where.meters.append(box);
    this.draw();
  }

  addTrace(from = {}) {
    if (this.traces.length >= COLORS.length) return;
    const color = COLORS.find((c) => !this.traces.some((t) => t.color === c));
    this.traces.push({ unit: 'V', red: this.circuit.nodes[0][0], black: '', ...from, color });
    this.#showTraces();
  }

  #showTraces() {
    const { nodes, wires } = this.circuit;
    this.where.channels.replaceChildren(...this.traces.map((trace, i) => {
      const all = [...nodes.map(([v, l]) => [v, l]), ...wires.map(([v, l]) => [v, `${l} (current)`])];
      trace.scale = make('span', { className: 'per' });
      const pick = choice(`Channel ${i + 1}`, all, trace.red, (v) => {
        trace.red = v;
        trace.unit = wires.some(([w]) => w === v) ? 'A' : 'V';
        if (trace.unit === 'A') trace.black = '';
        this.#showTraces();
      });
      return make('div', { className: 'channel', style: `--key: ${trace.color}` }, pick, trace.scale,
        make('button', { type: 'button', textContent: '×', 'aria-label': `Remove channel ${i + 1}`, onclick: () => { this.traces.splice(i, 1); this.#showTraces(); } }));
    }));
    this.where.more.disabled = this.traces.length >= COLORS.length;
    this.draw();
  }

  draw() {
    if (!this.waves) return;
    const { waves } = this;
    for (const m of this.meters) m.output.textContent = withUnit(waves.samples.length ? reading(waves, m, this.circuit.hz) : null, m.unit);
    const steps = drawScope(this.where.scope, this.#frozen ?? waves, this.traces, this.seconds);
    this.traces.forEach((t, i) => (t.scale.textContent = steps[i] ? `${withUnit(steps[i], t.unit).replace(/\.0+ /, ' ')}/div` : ''));
  }
}
