// The Copper list: what the tracks of the board resist and lose. It also has the worker that answers all questions about
// the copper: for the results on the board (look), the probe (find, through) and the heat of the board (boardHeat).
//
//   const copper = new CopperPanel(copperElements(container));
//   copper.open(program.copper); copper.start(waveforms); copper.update(waves, hz);
//   copper.look('density', ({ lines, arrows, most }) => ...); copper.look(null);
import { CopperCircuit, LEAST_VOLTS } from './copper-circuit.js';
import { connectCircuit } from './circuit.js';
import { make } from './make.js';
import { withUnit } from './waves.js';

const FEW = 6; // nets shown at first
const REFRESH_MS = 700;
const ABOUT = {
  density: 'Current in the copper',
  flow: 'Arrows go from plus to minus. Alternating current is shown at the moment when it is strongest',
  lost: 'Voltage lost since the highest place of each net. Alternating current: at the moment when it is strongest',
};

const cell = (tag, text, className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
const pinsOf = ({ ref, pads }) => (pads.length === 1 && pads[0] ? `${ref}.${pads[0]}` : ref);
const degrees = (d) => (d > 100 ? 'over 100 °C' : d < 1 ? 'under 1 °C' : `about ${d.toFixed(0)} °C`);
const size = (v) => `${v < 1 ? v.toFixed(2) : v.toFixed(1)} mm`;

/** The list for a container of any width: the elements that the panel needs */
export function copperElements(container) {
  const where = {
    section: container,
    rows: make('tbody'),
    more: make('button', { type: 'button', className: 'link', hidden: true }),
    note: make('p', { className: 'hint', role: 'status' }),
    put: make('input', { type: 'checkbox', autocomplete: 'off' }),
    said: make('p', { className: 'hint', role: 'status' }),
  };
  container.classList.add('copper-list');
  container.dataset.region = 'copper';
  container.append(
    make('table', {}, make('thead', {}, make('tr', {}, ...['Net', 'Resists', 'Loses', 'Heat'].map((textContent) => make('th', { textContent, scope: 'col' })))), where.rows),
    where.more, where.note,
    make('label', { className: 'tick' }, where.put, ' Put this copper into the circuit'), where.said,
    make('details', { className: 'about' }, make('summary', { textContent: 'About these numbers' }), make('p', { textContent: ESTIMATE })),
  );
  return where;
}
const ESTIMATE = 'The highest resistance between two pads of a net, and what the net loses now: an estimate from the board file, for steady current in copper at 20 °C, averaged over the last period. Solder is left out, and so is copper that is warm or thinner than it should be. What you connected counts as on the net\'s connector: the first line on its first pin, the next on its next. The warming is a rule of thumb (IPC-2221) for one long track in still air. This cannot show that a board is safe.';

/** What to say about a net in small letters */
function about(net, loss) {
  if (net.unfilled && !net.area) return 'It has a copper area that is not filled in the file. Press B in KiCad, save, and open the board again.';
  const made = [net.length && `${net.length.toFixed(0)} mm of track`, net.area && `${net.area.toFixed(0)} mm² of area`].filter(Boolean).join(' and ');
  const [from, to] = net.most.map((i) => pinsOf(net.terminals[i]));
  return [
    from === to ? 'No copper between its pads.' : `${from} to ${to}. ${made || 'Pads and vias'}${net.narrowest ? `, ${size(net.narrowest)} at the narrowest place on that way` : ''}.`,
    net.unfilled && 'One of its areas is not filled in the file and does not count.',
    net.apart && 'Not all its pads are joined by copper.',
    loss?.unknown?.length && `Its currents are not known: the simulator does not show them for ${loss.unknown.join(', ')}.`,
    loss?.degrees > 0.5 && `Its warmest place, ${size(loss.width)} wide, gets ${degrees(loss.degrees)} warmer than the board.`,
  ].filter(Boolean).join(' ');
}

/** Rounded up to 1, 2 or 5 with zeros */
const roundUp = (v) => { const power = 10 ** Math.floor(Math.log10(v)); return [1, 2, 5, 10].map((n) => n * power).find((n) => n >= v * 0.999); };

export class CopperPanel {
  #worker = null;
  #id = 0;
  #nets = []; // from copper.worker.js
  #losses = new Map(); // net name -> { watts, volts, degrees, width } or { unknown }
  #worst = new Map(); // net name -> the most volts lost since the project was opened
  #circuit = null;
  #busy = false;
  #next = 0;
  #all = false;
  #looking = null; // { what: 'density', 'flow' or 'lost', hear } of a result that is on the board
  #asked = new Map(); // question of the probe -> what to do with the answer
  #turn = 0;

  /**
   * where: from copperElements(), or elements { section, rows, more, put, said, note }. With { toggle, view, key, full, what,
   * flow, about } too, and paint(lines or null, full) and arrows(list or null, full), it has its own switches: see OwnView
   */
  constructor(where, paint, arrows) {
    this.where = where;
    this.view = where.view && new OwnView(this, where, paint, arrows);
    where.more.onclick = () => { this.#all = !this.#all; this.#draw(); };
    where.put.onchange = () => this.#say('');
  }

  /**
   * Hear again and again what the copper does, also while the program is paused. what: 'density' (RMS over the last period),
   * 'flow' or 'lost' (at the moment when alternating current is strongest), or null for no more
   * hear: gets { lines: 7 numbers each, see drawCopper() in kicad-draw.js, arrows: see flow.js, or null, most: the highest value in lines,
   * top: the densest cross-section { net, side, line, width, amps, density }, or null. A cell at a pad can have more, which means nothing }
   */
  look(what, hear) {
    this.#looking = what && { what, hear };
    this.#next = 0;
    if (what && this.last) this.update(...this.last);
  }

  /** The nets of the board, and what each loses now: Map(name -> { watts, volts, degrees, width } or { unknown }) */
  get nets() { return this.#nets; }
  get losses() { return this.#losses; }

  /** source: { file, nodes, owners, chip, joins, text } of a project from a KiCad board, or undefined */
  open(source) {
    this.where.section.hidden = !source;
    this.where.put.checked = false;
    this.#looking = null;
    this.view?.open(source);
    const same = source && source.file === this.source?.file && this.#nets.length;
    this.source = source;
    this.last = null;
    this.channels = null; // of the program that runs
    this.#circuit = null;
    this.#losses.clear();
    this.#worst.clear();
    this.#busy = false;
    if (!source) return;
    this.#id += 1; // answers for the project before are too late
    if (same) return this.#draw();
    this.#nets = [];
    this.where.rows.replaceChildren();
    this.where.more.hidden = true;
    this.where.note.textContent = 'Working out the copper…';
    this.#worker ??= Object.assign(new Worker(new URL('./copper.worker.js', import.meta.url), { type: 'module' }), { onmessage: ({ data }) => this.#hear(data) });
    this.#worker.postMessage({ type: 'open', id: this.#id, text: source.file, joins: source.joins });
  }

  #hear(data) {
    if (data.type === 'found') {
      this.#asked.get(data.turn)?.(data.id === this.#id ? data.place : null);
      this.#asked.delete(data.turn);
      return;
    }
    if (data.id !== this.#id) return;
    this.#busy = false;
    if (data.type === 'error') this.where.note.textContent = `The copper could not be worked out: ${data.message}`;
    if (data.type === 'nets') {
      this.#nets = data.nets.filter((net) => !net.name.startsWith('unconnected-'));
      this.where.note.textContent = data.assumed ? 'The file does not say how thick the copper is, so it counts as 35 µm.' : '';
      if (this.channels) this.start(this.channels);
    }
    if (data.type === 'losses') {
      for (const [name, loss] of data.losses) {
        this.#losses.set(name, loss);
        this.#worst.set(name, Math.max(loss.volts, this.#worst.get(name) ?? 0));
      }
      if (data.lines && data.shows === this.#looking?.what) {
        let most = 0;
        for (let i = 6; i < data.lines.length; i += 7) most = Math.max(most, data.lines[i]);
        this.#looking.hear({ lines: data.lines, arrows: data.arrows, most, top: data.top });
      } else if (this.#looking && this.last) { // another view was chosen while the worker was busy, and the program may be paused
        this.#next = 0;
        this.update(...this.last);
      }
    }
    if (data.type !== 'error') this.#draw();
  }

  /** The circuit for the simulator, with the copper if that is chosen; otherwise null */
  system() {
    const { put } = this.where;
    this.channels = null;
    this.#circuit = null;
    if (!this.source || !put.checked) return null;
    const { text, included, full } = new CopperCircuit(this.source.text, this.source, this.#nets).withCopper(this.#worst);
    if (!included.length) {
      this.#say(`No net has lost ${LEAST_VOLTS * 1000} mV yet. Run the program with everything switched on, and then press Restart.`);
      return null;
    }
    this.#say(`In the circuit now: ${included.join(', ')}.${full.length ? ` No room for ${full.join(', ')}: the simulator solves at most 128 unknowns.` : ''}`);
    return connectCircuit(text, this.source).system;
  }

  #say(text) {
    this.where.said.textContent = text || (this.where.put.checked ? `From the next start. Only nets that have lost ${LEAST_VOLTS * 1000} mV or more by then.` : '');
  }

  /** A program started. channels: the names of its waveforms */
  start(channels) {
    this.channels = channels;
    this.last = null;
    if (!this.source || !this.#nets.length) return;
    this.#circuit = new CopperCircuit(this.source.text, this.source, this.#nets);
    this.#circuit.follow(channels);
    this.#losses = new Map([...this.#circuit.nets.values()].filter((net) => net.unknown.length).map((net) => [net.name, { unknown: net.unknown }]));
  }

  /** Looks at the last period of the waves, now and then */
  update(waves, hz) {
    this.last = [waves, hz];
    if (!this.#circuit || this.#busy || performance.now() < this.#next || !(this.#isSeen || this.#looking)) return;
    const samples = waves.last(1 / hz);
    if (!samples) return;
    this.#next = performance.now() + REFRESH_MS;
    this.#busy = true;
    const what = this.#looking?.what;
    this.#worker.postMessage({ type: 'currents', id: this.#id, squares: this.#circuit.squares(samples), lines: Boolean(what), shows: what, moments: what && what !== 'density' ? this.#circuit.moment(samples) : null });
  }

  /** Nobody looks into a list that is folded, or behind another tab */
  get #isSeen() {
    const { section } = this.where;
    return section.open ?? section.offsetParent !== null;
  }

  // ---- for the probe ----
  #ask(question) { // an answer for a project that was closed meanwhile is null
    return new Promise((answer) => {
      this.#asked.set((this.#turn += 1), answer);
      this.#worker.postMessage({ ...question, id: this.#id, turn: this.#turn });
    });
  }

  /** at: [x, y] in the file. side: 'front' or 'back'. ref: the part that was touched. -> see placeAt() in probe.js */
  find(at, side, ref) {
    return this.source && this.#worker ? this.#ask({ type: 'find', at, side, ref }) : Promise.resolve(null);
  }

  /** A temperature map of the board, see copper.worker.js. parts: [{ ref, watts }]. wind: W/(m² K) */
  boardHeat(parts, samples, wind) {
    return this.source && this.#circuit ? this.#ask({ type: 'heat', parts, wind, squares: this.#circuit.squares(samples) }) : Promise.resolve(null);
  }

  /** The current at a place of the copper over these samples -> { amps?, density? } in A and A/mm², or { why } */
  async through(place, samples) {
    const net = [...(this.#circuit?.nets.values() ?? [])].find(({ name }) => name === place.net);
    if (!net) return { why: 'No simulated part is on this net.' };
    if (net.unknown.length) return { why: `The simulator does not show the current of ${net.unknown.join(', ')}.` };
    const squares = this.#circuit.squares(samples).get(net.name);
    if (place.kind === 'pad') {
      const i = net.terminals.findIndex(({ ref, pads }) => ref === place.ref && pads.includes(place.number));
      return i === -1 ? { why: 'The current into this pad is not known.' } : { amps: Math.sqrt(Math.max(0, squares[i][i])), pads: net.terminals[i].pads };
    }
    if (place.kind === 'via') return { why: 'The current through a single via is not worked out. Try the track next to it.' };
    return (await this.#ask({ type: 'through', place, squares })) ?? { why: 'The current here is not known.' };
  }

  #draw() {
    const { rows, more } = this.where;
    const lost = (net) => this.#losses.get(net.name)?.watts ?? 0;
    const ohms = (net) => net.ohms[net.most[0]][net.most[1]];
    const sorted = this.#nets.toSorted((a, b) => lost(b) - lost(a) || ohms(b) - ohms(a));
    rows.replaceChildren(...sorted.slice(0, this.#all ? undefined : FEW).flatMap((net) => {
      const loss = this.#losses.get(net.name);
      const row = cell('tr', '');
      const known = loss?.watts !== undefined;
      row.append(cell('th', net.name), cell('td', withUnit(ohms(net), 'Ω')), cell('td', known ? withUnit(loss.volts, 'V') : '–'), cell('td', known ? withUnit(loss.watts, 'W') : '–'));
      const small = cell('tr', '', 'small');
      small.append(Object.assign(cell('td', about(net, loss)), { colSpan: 4 }));
      return [row, small];
    }));
    more.hidden = this.#nets.length <= FEW;
    more.textContent = this.#all ? 'Show fewer nets' : `Show all ${this.#nets.length} nets`;
  }
}

/** The switches of a page without results.js: a tick, a choice of three views and a button for the arrows */
class OwnView {
  #shows = 'density';

  constructor(panel, where, paint, arrows) {
    Object.assign(this, { panel, where, paint, arrows });
    where.what.onchange = () => this.show(where.what.value);
    where.flow.onclick = () => {
      const off = where.view.checked && this.#shows === 'flow';
      where.view.checked = !off;
      this.show('flow');
    };
    where.view.onchange = () => this.show(this.#shows);
  }

  /** what: 'density', 'flow' or 'lost', if the view of the copper is on */
  show(what) {
    const { view, key, flow, full, about } = this.where;
    this.#shows = this.where.what.value = what;
    key.hidden = !view.checked;
    flow.setAttribute('aria-pressed', view.checked && what === 'flow');
    full.textContent = '–';
    about.textContent = ABOUT[what];
    this.arrows(null);
    if (view.checked) this.paint(new Float32Array(), 1); // the bare copper, until there are currents
    else this.paint(null);
    this.panel.look(view.checked ? what : null, ({ lines, arrows, most, top }) => {
      const lost = what === 'lost';
      const end = roundUp(lost ? Math.max(most, 1e-4) : Math.max(top?.density ?? 0, 0.1));
      full.textContent = lost ? withUnit(end, 'V') : `${end} A/mm²`;
      this.paint(lines, end);
      this.arrows(arrows, end);
    });
  }

  open(source) {
    const { toggle, view, key, flow } = this.where;
    toggle.hidden = flow.hidden = !source;
    view.checked = false;
    key.hidden = true;
    flow.setAttribute('aria-pressed', false);
    this.arrows(null);
  }
}
