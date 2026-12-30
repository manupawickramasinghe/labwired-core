// The Selection tab: everything that is known about the part, net or pin that is selected. Without a selection: about the project.
import { $, make } from './dom.js';
import { levelSwitch, showLevel } from './explorer.js';
import { icon } from './icons.js';

const row = (name, value) => make('div', {}, make('dt', { textContent: name }), make('dd', {}, value));
const isUsed = ({ net }) => Boolean(net) && !net.startsWith('unconnected-');
const padName = ({ number, name }) => (name && name !== number ? `${number} ${name}` : number);
const ICONS = { part: 'part', net: 'net', pin: 'pin' };

export class Inspector {
  #live = []; // what changes while the program runs: [() => void]

  /**
   * bench: { contents(), about(): [[name, text]] of the project, volts(net): text, heat(part): { degrees, watts, note } or undefined,
   *          lamp(part): text or undefined, copper(net): { ohms, lost } or undefined, level(gpio), byHand(), set(gpio, level), measure(net), trace(net), control(part): is it in Controls }
   */
  constructor(selection, bench) {
    Object.assign(this, { selection, bench });
    selection.watch(() => this.draw());
    $('panel-selection').addEventListener('click', (e) => {
      const link = e.target.closest('[data-kind]');
      if (link) selection.choose(link.dataset.kind, link.dataset.id);
    });
  }

  draw() {
    const { current } = this.selection;
    const { parts, nets, pins } = this.bench.contents();
    this.#live = [];
    const thing = current && { part: parts, net: nets, pin: pins }[current.kind].find((t) => t.id === current.id);
    $('panel-selection').replaceChildren(...(thing ? this[current.kind](thing) : this.#project()));
    this.update();
  }

  /** While the program runs */
  update() {
    for (const show of this.#live) show();
  }

  /** A value that follows the simulation */
  #value(read) {
    const text = make('span', { className: 'number' });
    this.#live.push(() => { text.textContent = read() ?? '–'; });
    return text;
  }

  #head(kind, title, said) {
    return make('header', { className: 'thing' }, icon(ICONS[kind] ?? 'result'), make('h3', { textContent: title }), make('span', { textContent: said ?? '' }));
  }

  #link = (kind, id, text = id) => make('button', { type: 'button', className: 'link', textContent: text, 'data-kind': kind, 'data-id': id, 'data-command': `select.${kind}`, 'data-args': JSON.stringify({ [kind]: id }) });

  #project() {
    return [
      this.#head('project', 'Project'),
      make('dl', { className: 'facts' }, ...this.bench.about().map(([name, text]) => row(name, text))),
      make('p', { className: 'empty', textContent: 'Click a part, a net or a pin, on the board or in the Explorer, to see everything about it.' }),
    ];
  }

  part({ id, value, footprint, side, kind, pads, why, fitted }) {
    const heat = this.bench.heat(id);
    const lamp = this.bench.lamp(id);
    return [
      this.#head('part', id, value),
      ...(why ? [make('p', { className: 'notice' }, icon('warning'), make('span', { textContent: `${fitted ? 'Not simulated' : 'Not on this board'}: ${why}` }))] : []),
      make('dl', { className: 'facts' },
        ...(kind ? [row('Type', kind)] : []),
        ...(value ? [row('Value', value)] : []),
        ...(footprint ? [row('Footprint', footprint)] : []),
        ...(side ? [row('Side', side === 'front' ? 'Top' : 'Bottom')] : []),
        ...(lamp !== undefined ? [row('Light', this.#value(() => this.bench.lamp(id)))] : []),
        ...(heat ? [row('Power', this.#value(() => this.bench.heat(id)?.watts)), row('Temperature', this.#value(() => this.bench.heat(id)?.degrees))] : [])),
      ...(heat?.note ? [make('p', { className: 'hint', textContent: heat.note })] : []),
      ...(this.bench.control(id) ? [make('button', { type: 'button', textContent: 'Set its values in Controls', 'data-command': 'view.controls', onclick: () => this.bench.showControls() })] : []),
      ...(pads.some(isUsed) ? [this.#table(['Pin', 'Net', 'Voltage'], pads.filter(isUsed).map(({ number, name, net }) => [padName({ number, name }), this.#link('net', net), this.#value(() => this.bench.volts(net))]))] : pads.length ? [] : [make('p', { className: 'hint', textContent: 'The 3D model of this board does not say what the part is connected to.' })]),
      ...(pads.length && !pads.every(isUsed) ? [make('p', { className: 'hint', textContent: `Not connected: ${pads.filter((p) => !isUsed(p)).map(padName).join(', ')}.` })] : []),
    ];
  }

  net({ id, wave, pads }) {
    const pin = this.bench.contents().pins.find((p) => p.net === id);
    return [
      this.#head('net', id, wave === null ? 'Ground' : 'Net'),
      ...(wave === undefined ? [make('p', { className: 'notice' }, icon('warning'), make('span', { textContent: 'No simulated part is on this net, so it has no voltage here.' }))] : []),
      make('dl', { className: 'facts' },
        ...(wave === undefined ? [] : [row('Voltage', this.#value(() => this.bench.volts(id)))]),
        ...(this.bench.copper(id) ? [row('Copper resists', this.#value(() => this.bench.copper(id)?.ohms)), row('Loses now', this.#value(() => this.bench.copper(id)?.lost))] : []),
        ...(pin ? [row('Pin of the chip', this.#link('pin', pin.id))] : []),
        ...(pads.length ? [row('Pads', String(pads.length))] : [])),
      ...(wave ? [make('div', { className: 'row' },
        make('button', { type: 'button', 'data-command': 'measure.voltmeter', 'data-args': JSON.stringify({ net: id }), onclick: () => this.bench.measure(wave) }, icon('voltmeter'), 'Add a voltmeter'),
        make('button', { type: 'button', 'data-command': 'measure.scope-channel', 'data-args': JSON.stringify({ net: id }), onclick: () => this.bench.trace(wave) }, icon('scope'), 'Show on the oscilloscope'))] : []),
      ...(pads.length ? [this.#table(['Part', 'Pin'], pads.map(({ part, number }) => [this.#link('part', part), number]))] : []),
    ];
  }

  pin({ id, gpio, header, users, net }) {
    const levels = levelSwitch({ id }, this.bench.level(gpio), 'selected-pin', (level) => this.bench.set(gpio, level));
    this.#live.push(() => {
      showLevel(levels, this.bench.level(gpio));
      levels.disabled = !this.bench.byHand();
    });
    return [
      this.#head('pin', id, header && header !== id ? `${header} on the board` : 'Pin of the chip'),
      make('dl', { className: 'facts' },
        row('Level', levels),
        ...(net ? [row('Net', this.#link('net', net)), row('Voltage', this.#value(() => this.bench.volts(net)))] : []),
        ...(users.length ? [row('Used by', users.join(', '))] : [])),
      make('p', { className: 'hint', textContent: this.bench.byHand() ? 'Set the level by hand, as long as no program runs.' : 'The program drives the pin. Off means that nothing drives it.' }),
    ];
  }

  #table(heads, rows) {
    return make('table', { className: 'list' }, make('thead', {}, make('tr', {}, ...heads.map((h) => make('th', { scope: 'col', textContent: h })))),
      make('tbody', {}, ...rows.map((cells) => make('tr', {}, ...cells.map((c, i) => make(i ? 'td' : 'th', i ? {} : { scope: 'row' }, c))))));
  }
}
