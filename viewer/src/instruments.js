// The meters that the visitor points at the circuit, and the oscilloscope, on the same waves.
//
//   const instruments = new Instruments({ ...meterElements(container), scope: new Oscilloscope(scopeElements(dock)) });
//   instruments.open(circuit); instruments.start(waveforms); instruments.add(samples); instruments.draw();
//   instruments.addMeter('V' or 'A', { red, black, mode }); instruments.addTrace({ red, black });
//   instruments.state();   // the readings, as plain JSON
import { icon } from './icons.js';
import { iconButton, make } from './make.js';
import { Oscilloscope } from './oscilloscope.js';
import { Trend } from './trend.js';
import { MODES, Waves, reading, withUnit } from './waves.js';

const choice = (label, options, selected, onchange) => make('label', { className: 'pick' }, make('span', { textContent: label }),
  make('select', { 'aria-label': label, onchange: (e) => onchange(options[e.target.selectedIndex][0]) }, ...options.map(([value, text]) => make('option', { textContent: text, selected: value === selected }))));

/** The list of meters, and the buttons that add one */
export function meterElements(container) {
  const where = {
    meters: make('div', { className: 'meters' }),
    addVoltmeter: iconButton('voltmeter', 'Add a voltmeter', { text: 'Voltmeter' }),
    addAmmeter: iconButton('ammeter', 'Add an ammeter', { text: 'Ammeter' }),
  };
  where.addVoltmeter.dataset.command = 'measure.voltmeter';
  where.addAmmeter.dataset.command = 'measure.ammeter';
  container.dataset.region = 'meters';
  container.append(where.meters, make('div', { className: 'meter-tools' }, where.addVoltmeter, where.addAmmeter));
  return where;
}

/** '230.0 V' -> the number large, its unit small */
export function showReading(output, text) {
  if (output.dataset.said === text) return;
  output.dataset.said = text;
  const at = text.lastIndexOf(' ');
  output.replaceChildren(...(at === -1 ? [text] : [make('b', { textContent: text.slice(0, at) }), ' ', make('span', { textContent: text.slice(at + 1) })]));
}

export class Instruments {
  #count = { V: 0, A: 0 };

  /** where: from meterElements(), with scope: an Oscilloscope, or { meters, scope: canvas, channels, freeze, time, more } */
  constructor(where) {
    this.where = where;
    this.scope = where.scope instanceof Oscilloscope ? where.scope : new Oscilloscope(where);
    if (where.addVoltmeter) where.addVoltmeter.onclick = () => this.addMeter('V');
    if (where.addAmmeter) where.addAmmeter.onclick = () => this.addMeter('A');
  }

  /** A project's circuit: { nodes: [[name, label]], wires: [[name, label]], meters, scope } */
  open(circuit) {
    this.circuit = circuit;
    this.waves = null;
    this.#count = { V: 0, A: 0 };
    this.where.meters.replaceChildren();
    if (this.where.addAmmeter) this.where.addAmmeter.disabled = !circuit.wires.length;
    this.meters = [];
    circuit.meters.forEach((m) => this.addMeter(m.unit, m, false));
    this.scope.open(circuit);
  }

  start(channels) {
    this.waves = new Waves(channels);
    this.scope.start(channels);
    this.meters.forEach((m) => m.trend.clear());
  }

  add(samples) {
    this.waves.add(samples);
    this.scope.add(samples);
  }

  addTrace(from) { this.scope.addTrace(from); }

  #leads(unit, thing, changed) {
    const { nodes, wires } = this.circuit;
    if (unit === 'A') return [choice('Wire', wires, thing.red, (v) => { thing.red = v; changed(); })];
    return [
      choice('Red lead', nodes, thing.red, (v) => { thing.red = v; changed(); }),
      choice('Black lead', [['', 'Board ground'], ...nodes], thing.black ?? '', (v) => { thing.black = v; changed(); }),
    ];
  }

  /** What a meter is on: 'Mains live to Mains neutral' */
  #place({ unit, red, black }) {
    const name = (node) => (unit === 'A' ? this.circuit.wires : this.circuit.nodes).find(([n]) => n === node)?.[1] ?? node;
    return `${name(red)}${unit === 'V' ? ` to ${black ? name(black) : 'ground'}` : ''}`;
  }

  /** open: show the choice of its leads at once */
  addMeter(unit, from = {}, open = true) {
    const { nodes, wires } = this.circuit;
    const meter = { unit, red: (unit === 'A' ? wires : nodes)[0][0], black: '', mode: 'ac', ...from };
    const name = `${unit === 'A' ? 'Ammeter' : 'Voltmeter'} ${++this.#count[unit]}`;
    meter.name = name;
    meter.output = make('output', { className: 'meter-value', textContent: '–', 'aria-label': `${name} reading` });
    meter.trend = new Trend(unit);
    const place = make('span', { className: 'meter-place' });
    const changed = () => {
      place.textContent = place.title = this.#place(meter);
      meter.trend.clear();
      this.draw();
    };
    const leads = make('div', { className: 'meter-leads', hidden: !open }, ...this.#leads(unit, meter, changed));
    const settings = iconButton('settings', `Leads of ${name}`, { 'aria-expanded': open, onclick: () => {
      leads.hidden = !leads.hidden;
      settings.setAttribute('aria-expanded', !leads.hidden);
    } });
    const mode = choice('Reading', Object.entries(MODES).filter(([, m]) => !m.hidden).map(([k, m]) => [k, m.label]), meter.mode, (v) => { meter.mode = v; changed(); });
    const box = make('section', { className: 'meter', 'aria-label': name },
      make('header', {}, icon(unit === 'A' ? 'ammeter' : 'voltmeter'), make('b', { textContent: name }), place, settings, iconButton('close', `Remove ${name}`, { onclick: () => {
        box.remove();
        this.meters.splice(this.meters.indexOf(meter), 1);
      } })),
      make('div', { className: 'meter-row' }, meter.output, meter.trend.svg, mode), meter.trend.box, leads);
    this.meters.push(meter);
    this.where.meters.append(box);
    changed();
  }

  draw() {
    if (!this.waves) {
      this.scope.draw();
      return;
    }
    for (const m of this.meters) {
      const value = this.waves.samples.length ? reading(this.waves, m, this.circuit.hz) : null;
      showReading(m.output, withUnit(value, m.unit));
      m.trend.add(value, this.waves.end);
    }
    this.scope.draw();
  }

  /** The readings as plain JSON: values in V and A */
  state() {
    return (this.meters ?? []).map((m) => ({ name: m.name, at: this.#place(m), reading: MODES[m.mode].label, unit: m.unit, value: this.waves?.samples.length ? reading(this.waves, m, this.circuit.hz) : null, ...m.trend.values }));
  }
}
