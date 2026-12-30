// The Copper part of the instruments panel: what the tracks of the board resist and lose.
import { CopperCircuit, LEAST_VOLTS } from './copper-circuit.js';
import { connectCircuit } from './circuit.js';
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
  #shows = 'density'; // or 'flow', 'lost'
  #asked = new Map(); // question of the probe -> what to do with the answer
  #turn = 0;

  /**
   * where: elements { section, rows, more, put, said, note, toggle, view, key, full, what, flow, about }
   * paint(lines or null, full) colours the board, and arrows(list or null, full) lets arrows run over it
   */
  constructor(where, paint, arrows) {
    Object.assign(this, { where, paint, arrows });
    where.what.onchange = () => this.show(where.what.value);
    where.flow.onclick = () => {
      const off = where.view.checked && this.#shows === 'flow';
      where.view.checked = !off;
      this.show('flow');
    };
    where.more.onclick = () => { this.#all = !this.#all; this.#draw(); };
    where.put.onchange = () => this.#say('');
    where.view.onchange = () => this.show(this.#shows);
  }

  /** what: 'density', 'flow' or 'lost', if the view of the copper is on */
  show(what) {
    const { view, key, flow, full, about } = this.where;
    this.#shows = this.where.what.value = what;
    this.#next = 0;
    key.hidden = !view.checked;
    flow.setAttribute('aria-pressed', view.checked && what === 'flow');
    full.textContent = '–';
    about.textContent = ABOUT[what];
    this.arrows(null);
    if (!view.checked) this.paint(null);
    else {
      this.paint(new Float32Array(), 1); // the bare copper, until there are currents
      if (this.last) this.update(...this.last); // also while the program is paused
    }
  }

  /** source: { file, nodes, owners, chip, joins, text } of a project from a KiCad board, or undefined */
  open(source) {
    const { section, put, view, key, toggle, flow } = this.where;
    section.hidden = toggle.hidden = !source;
    put.checked = view.checked = false;
    key.hidden = true;
    flow.hidden = !source;
    flow.setAttribute('aria-pressed', false);
    this.arrows(null);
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
      if (data.lines && this.where.view.checked && data.shows === this.#shows) {
        let most = 0;
        for (let i = 6; i < data.lines.length; i += 7) most = Math.max(most, data.lines[i]);
        const lost = data.shows === 'lost';
        const full = roundUp(Math.max(most, lost ? 1e-4 : 0.1));
        this.where.full.textContent = lost ? withUnit(full, 'V') : `${full} A/mm²`;
        this.paint(data.lines, full);
        this.arrows(data.arrows, full);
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
    if (!this.#circuit || this.#busy || performance.now() < this.#next || !(this.where.section.open || this.where.view.checked)) return;
    const samples = waves.last(1 / hz);
    if (!samples) return;
    this.#next = performance.now() + REFRESH_MS;
    this.#busy = true;
    const lines = this.where.view.checked;
    this.#worker.postMessage({ type: 'currents', id: this.#id, squares: this.#circuit.squares(samples), lines, shows: this.#shows, moments: lines && this.#shows !== 'density' ? this.#circuit.moment(samples) : null });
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
