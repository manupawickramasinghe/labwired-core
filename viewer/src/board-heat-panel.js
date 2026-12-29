// The heat flow view: a temperature map of the whole board, with arrows that show where the heat goes.
import { heatOf } from './heat.js';
import { isPlug } from './kicad-parts.js';
import { withUnit } from './waves.js';

const REFRESH_MS = 1000;
/** Rounded up to 5, 10, 20, 50, 100, ... degrees */
const roundUp = (v) => { const power = 10 ** Math.floor(Math.log10(v)); return [1, 2, 5, 10].map((n) => n * power).find((n) => n >= v * 0.999); };

export class BoardHeatPanel {
  #busy = false;
  #due = 0;
  #last = null;
  on = false;

  /**
   * where: elements { toggle, key, low, high, said, wind, air }. copper: the CopperPanel, which has the worker and the board
   * show(map or null, degrees at the end of the scale, arrows): paints the board. others(): switches the other views off
   */
  constructor(where, { copper, show, others }) {
    Object.assign(this, { where, copper, show, others });
    where.toggle.onclick = () => this.turn(!this.on);
    where.wind.onchange = () => this.#again();
    where.air.addEventListener('input', () => this.#again());
  }

  turn(on) {
    if (on) this.others();
    this.on = on;
    this.where.toggle.setAttribute('aria-pressed', on);
    this.where.key.hidden = !on;
    if (!on) return this.show(null);
    this.where.said.textContent = 'Run the program to see the heat.';
    this.where.low.textContent = this.where.high.textContent = '–';
    this.show({}, 1); // the bare board, until there is something to show
    this.#again();
  }

  open(project) {
    if (this.on) this.turn(false);
    this.#last = null;
    this.where.toggle.hidden = !project.copper || !project.ownBoard;
  }

  /** A program started: what was seen before does not count any more */
  start() { this.#last = null; }

  #again() {
    this.#due = 0;
    if (this.#last) this.update(...this.#last);
  }

  /** circuit: with { heat, hz }, left: parts that are not simulated */
  async update(waves, circuit, level, left = []) {
    this.#last = [waves, circuit, level, left];
    const air = this.where.air.valueAsNumber;
    if (!this.on || this.#busy || performance.now() < this.#due || !Number.isFinite(air)) return;
    const samples = waves?.last(1 / circuit.hz);
    if (!samples) return;
    this.#due = performance.now() + REFRESH_MS;
    this.#busy = true;
    const known = (circuit.heat ?? []).map((part) => ({ ref: part.ref, watts: heatOf(part, waves, level, air).watts?.[1] }));
    const found = await this.copper.boardHeat(known.filter(({ watts }) => watts > 0), samples, Number(this.where.wind.value));
    this.#busy = false;
    if (!found || !this.on) return;
    const high = roundUp(Math.max(found.most, 1));
    const missing = [...left.filter((l) => l.fitted && !isPlug(l.ref)).map((l) => l.ref), ...known.filter(({ watts }) => watts === undefined).map(({ ref }) => ref)];
    this.where.low.textContent = `${air.toFixed(0)} °C`;
    this.where.high.textContent = `${(air + high).toFixed(0)} °C`;
    this.where.said.textContent = [
      `Warmest: ${(air + found.most).toFixed(0)} °C${found.near ? ` at ${found.near}` : ''}, from ${withUnit(found.watts, 'W')}`,
      missing.length ? `. Without ${missing.length > 4 ? `${missing.length} parts` : missing.join(', ')}, whose power is not known` : '', '.',
    ].join('');
    this.show(found, high, found.arrows);
  }
}
