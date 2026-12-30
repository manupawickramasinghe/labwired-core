// The probe: two leads that the visitor puts on the 3D board, and what a multimeter would show there.
//
//   const probe = new ProbePanel({ ...probeElements(container), toggle, label, view }, bench);
//   toggle: the button that switches it on, label: an element over the 3D view for the text at the pointer, view: the canvas
import { pinPosition } from './board.js';
import { showReading } from './instruments.js';
import { iconButton, make } from './make.js';
import { reading, withUnit } from './waves.js';

const PIN_REACH = 1.3; // mm around the middle of a header pin
const REFRESH_MS = 700;
const SOME_AC = 0.01; // V
const NAMES = { red: 'Red lead', black: 'Black lead' };
const KINDS = { pad: 'pad', track: 'Track', via: 'Via', area: 'Copper area' };
const isGround = (node) => /^(0|gnd|ground)$/i.test(node);

/** 'R1 pad 2', 'Track, 0.50 mm wide' */
const what = (place) => {
  if (place.kind === 'pin') return `Pin ${place.name}`;
  if (place.kind === 'pad') return `${place.ref} pad ${place.number}`;
  return place.kind === 'track' ? `Track, ${place.width.toFixed(2)} mm wide` : KINDS[place.kind];
};

/** The list of what the probe shows, for a container of any width */
export function probeElements(container) {
  const [leads, note] = [make('dl', { className: 'probe-leads' }), make('p', { className: 'hint', role: 'status' })];
  const readings = Object.fromEntries([['dc', 'DC'], ['ac', 'AC, RMS'], ['pp', 'Peak to peak'], ['amps', 'Current, RMS'], ['density', 'Density']].map(([key, name]) => [key, { name, output: make('output', { className: 'meter-value', textContent: '–', 'aria-label': `Probe, ${name}` }) }]));
  const where = {
    box: container, leads, note, readings,
    black: make('button', { type: 'button', textContent: 'Place the black lead', title: 'Or hold Shift and click', 'aria-pressed': false }),
    keep: iconButton('add', 'Add to the instruments', { text: 'Add to the instruments' }),
    clear: iconButton('clear', 'Remove the leads', { text: 'Remove' }),
  };
  container.classList.add('probe-box');
  container.dataset.region = 'probe';
  container.append(
    make('p', { className: 'hint', textContent: 'Click a pad, a track or an area. Shift and click puts the black lead there.' }), leads,
    make('dl', { className: 'probe-values' }, ...Object.values(readings).map(({ name, output }) => make('div', {}, make('dt', { textContent: name }), make('dd', {}, output)))),
    note, make('div', { className: 'probe-buttons' }, where.black, where.keep, where.clear),
  );
  return where;
}

export class ProbePanel {
  #next = 'red';
  #leads = {}; // colour -> { place, wave: name, null for ground, undefined if it has none, why }
  #turn = 0; // of the hovering: a late answer must not replace a newer one
  #busy = false;
  #due = 0;
  #current = null;
  #missed = ''; // why the last touch gave nothing; it stays until the next one
  on = false;

  /**
   * where: from probeElements() with { toggle, label, view }, or elements { toggle, box, leads, volts, current, note, black, clear, keep, label, view }
   * bench: { copper: CopperPanel, scene: () => BoardScene or null while a board loads, model(), program(), waves(), keep(red, black) }
   */
  constructor(where, bench) {
    Object.assign(this, { where, bench });
    where.toggle.onclick = () => this.turn(!this.on);
    where.black.onclick = () => this.#choose(this.#next === 'red' ? 'black' : 'red');
    where.clear.onclick = () => this.#clear();
    where.keep.onclick = () => bench.keep(this.#leads.red.wave, this.#leads.black?.wave ?? '');
  }

  turn(on) {
    this.on = on;
    this.where.toggle.setAttribute('aria-pressed', on);
    this.where.box.hidden = !on;
    this.where.view.classList.toggle('probing', on);
    if (!on) {
      this.where.label.hidden = true;
      this.#turn += 1;
    }
    this.#choose('red');
    this.#needles();
    this.draw();
  }

  /** Another project: the leads belonged to the board before */
  open() {
    this.#leads = {};
    this.#current = null;
    this.#missed = '';
    this.turn(false);
    this.where.toggle.hidden = !this.bench.program().circuit;
  }

  #choose(colour) {
    this.#next = colour;
    this.where.black.setAttribute('aria-pressed', colour === 'black');
  }

  #clear() {
    this.#leads = {};
    this.#current = null;
    this.#missed = '';
    this.#choose('red');
    this.#needles();
    this.draw();
  }

  #needles() {
    for (const colour of ['red', 'black']) this.bench.scene()?.setNeedle(colour, (this.on && this.#leads[colour]?.place.spot) || null);
  }

  /** What is at a point of the 3D view: { place, wave, why }, or null for nothing to measure */
  async #lookAt(x, y) {
    const scene = this.bench.scene();
    const spot = scene?.pointAt(x, y);
    if (!spot) return null;
    const { copper, ownBoard, circuit, files } = this.bench.program();
    if (!copper || !ownBoard) return this.#pinAt(spot);
    const [mx, my] = ownBoard.middle;
    const found = await this.bench.copper.find([spot.at[0] + mx, spot.at[1] + my], spot.side, spot.ref);
    if (!found) return null;
    const place = { ...found, spot };
    const node = copper.nodes[found.net];
    if (node !== undefined && isGround(node)) return { place, wave: null };
    const wave = circuit.nodes.find(([name]) => name.toLowerCase() === `board.v(${node})`.toLowerCase())?.[0];
    if (wave) return { place, wave };
    const missing = files.circuit.left?.filter(({ ref }) => found.parts.includes(ref)).map(({ ref }) => ref) ?? [];
    return { place, why: missing.length ? `Nothing on this net is simulated: ${missing.join(', ')} ${missing.length > 1 ? 'have' : 'has'} no model.` : 'No simulated part is on this net, so it has no voltage here.' };
  }

  /** The CAD models have no copper data, only the names and places of their header pins */
  #pinAt({ at, side }) {
    const model = this.bench.model();
    const pins = model.pins.map((pin) => ({ pin, at: pinPosition(model, pin).filter((_, i) => i !== 1).map((v) => v * 1000) }))
      .map((p) => ({ ...p, away: Math.hypot(p.at[0] - at[0], p.at[1] - at[1]) })).filter((p) => p.away <= PIN_REACH).sort((a, b) => a.away - b.away);
    if (!pins.length) return { why: 'This 3D model has no copper data. Open the board\'s .kicad_pcb file to probe its tracks.' };
    const [{ pin, at: middle }] = pins;
    const place = { kind: 'pin', net: pin.name, name: pin.name, spot: { at: middle, side } };
    if (/^G(ND)?$/i.test(pin.name)) return { place, wave: null };
    const { pins: known = [] } = this.bench.program().circuit;
    const wave = known.find(([, name]) => name === (/^3V3$/i.test(pin.name) ? 'Supply of the chip' : `GPIO${pin.gpio}`))?.[0];
    return { place, wave, why: wave ? undefined : 'Nothing of the circuit is connected to this pin.' };
  }

  /** Volts between two leads, null if not known yet */
  #volts(red, black, mode) {
    const waves = this.bench.waves();
    if (!waves || red === undefined || black === undefined) return null;
    if (red === null && black === null) return 0;
    const value = reading(waves, red === null ? { red: black, mode } : { red, black, mode }, this.bench.program().circuit.hz);
    return value === null ? null : red === null && mode === 'dc' ? -value : value;
  }

  async hover(x, y) { // only the newest question counts
    const turn = (this.#turn += 1);
    const found = await this.#lookAt(x, y);
    if (turn !== this.#turn || !this.on) return;
    const { label } = this.where;
    label.hidden = !found?.place;
    if (!found?.place) return;
    // the average alone would say 0 V on mains
    const [dc, ac] = ['dc', 'ac'].map((mode) => this.#volts(found.wave, null, mode));
    const volts = dc === null ? '' : ac < SOME_AC ? `, ${withUnit(dc, 'V')}` : `, ${withUnit(dc, 'V')} DC and ${withUnit(ac, 'V')} AC`;
    label.textContent = [found.place.kind === 'pin' ? '' : `${found.place.net}: `, what(found.place), volts].join('');
  }

  leave() {
    this.#turn += 1;
    this.where.label.hidden = true;
  }

  /** A click on the board. black: put the black lead there, whichever is next */
  async put(x, y, black) {
    const colour = black ? 'black' : this.#next;
    const found = await this.#lookAt(x, y);
    if (!this.on) return;
    this.#missed = found?.place ? '' : found?.why ?? 'There is no copper at this place.';
    if (!found?.place) return this.draw();
    this.#leads[colour] = found;
    if (colour === 'red') this.#current = null;
    this.#choose('red');
    this.#due = 0;
    this.#needles();
    this.draw();
  }

  /** While the program runs: new numbers now and then */
  update() {
    if (!this.on || performance.now() < this.#due) return;
    this.#due = performance.now() + REFRESH_MS;
    this.draw();
    this.#measureCurrent();
  }

  async #measureCurrent() {
    const lead = this.#leads.red;
    const { copper, circuit } = this.bench.program();
    if (!lead || lead.place.kind === 'pin' || !copper || this.#busy) return;
    const samples = this.bench.waves()?.last(1 / circuit.hz);
    if (!samples) return;
    this.#busy = true;
    const found = await this.bench.copper.through(lead.place, samples);
    this.#busy = false;
    if (lead !== this.#leads.red) return; // it was moved meanwhile
    this.#current = found;
    this.draw();
  }

  /** The leads and what they read, as plain JSON: V, A and A/mm² */
  state() {
    const { red, black } = this.#leads;
    const place = (lead) => lead && { net: lead.place.net, at: what(lead.place) };
    const volts = (mode) => (red ? this.#volts(red.wave, black ? black.wave : null, mode) : null);
    return { on: this.on, red: place(red) ?? null, black: place(black) ?? null, dc: volts('dc'), ac: volts('ac'), peakToPeak: volts('pp'), amps: this.#current?.amps ?? null, density: this.#current?.density ?? null, note: this.#missed || red?.why || this.#current?.why || '' };
  }

  draw() {
    const { leads, volts, current, readings, note, clear, keep } = this.where;
    const { red, black } = this.#leads;
    leads.replaceChildren(...Object.entries(NAMES).flatMap(([colour, name]) => {
      const lead = this.#leads[colour];
      const said = lead ? `${lead.place.kind === 'pin' ? '' : `${lead.place.net}, `}${what(lead.place)}` : colour === 'red' ? 'Click on the board' : 'Board ground';
      return [Object.assign(document.createElement('dt'), { textContent: name, className: colour }), Object.assign(document.createElement('dd'), { textContent: said })];
    }));
    const against = black ? black.wave : null;
    const read = (mode) => withUnit(red ? this.#volts(red.wave, against, mode) : null, 'V');
    const amps = this.#current;
    const through = { pad: () => `into ${red.place.ref} pad ${amps.pads?.join(' and ') ?? red.place.number}`, track: () => 'through this track', area: () => `across ${amps.width?.toFixed(2)} mm of this area` }[red?.place.kind];
    if (readings) {
      for (const mode of ['dc', 'ac', 'pp']) showReading(readings[mode].output, read(mode));
      showReading(readings.amps.output, withUnit(amps?.amps ?? null, 'A'));
      showReading(readings.density.output, amps?.density === undefined ? '–' : `${amps.density.toPrecision(2)} A/mm²`);
    } else {
      volts.textContent = `${read('dc')} DC, ${read('ac')} AC, ${read('pp')} peak to peak`;
      current.textContent = amps?.why ?? [amps?.amps === undefined ? '' : `${withUnit(amps.amps, 'A')} RMS ${through?.() ?? ''}`, amps?.density === undefined ? '' : `${amps.density.toPrecision(2)} A/mm²`].filter(Boolean).join(', ');
    }
    note.textContent = this.#missed || (red?.why ?? black?.why
      ?? (red && black && red.place.net === black.place.net && red.place.kind !== 'pin' ? 'Both leads are on the same net. It counts as one point here; the Copper list says what is lost in it.'
        : red && !this.bench.waves()?.samples.length ? 'Run the program to measure.' : (readings && amps?.why) || (amps?.width ? `Average over the ${amps.width.toFixed(2)} mm of copper across. At this place ${amps.here.toPrecision(2)} A/mm²${amps.here > amps.density * 1.02 ? ', a local peak' : ''}.` : '')));
    clear.disabled = !red && !black;
    keep.disabled = !red?.wave || (black && black.wave === undefined);
  }
}
