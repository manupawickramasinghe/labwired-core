// The temperature of the whole board and which way its heat goes, while a program runs.
//
//   const heat = new BoardHeat(copper);          // the CopperPanel, which has the worker and the board
//   heat.look((found) => ...); heat.look(null);  // hears about once a second
//   heat.start(); heat.update(waves, circuit, level, left); heat.set({ air: 25, wind: 10 });
import { heatOf } from './heat.js';
import { isPlug } from './kicad-parts.js';
import { withUnit } from './waves.js';

const REFRESH_MS = 1000;

export class BoardHeat {
  #busy = false;
  #due = 0;
  #last = null;
  #hear = null;
  air = 25; // °C
  wind = 10; // W/(m² K) from each side: 10 in still air, 25 in a light draught

  constructor(copper) {
    this.copper = copper;
  }

  /**
   * hear: gets what copper.worker.js found, { columns, rows, on, degrees: above the air, most, near, watts, arrows }, with air
   * and missing: [the parts whose power is not known]. null for no more
   */
  look(hear) {
    this.#hear = hear;
    this.#again();
  }

  set(values) {
    Object.assign(this, values);
    this.#again();
  }

  /** Another project, or its program started: what was seen before does not count any more */
  start() { this.#last = null; }

  #again() {
    this.#due = 0;
    if (this.#last) this.update(...this.#last);
  }

  /** circuit: with { heat, hz }, left: parts that are not simulated */
  async update(waves, circuit, level, left = []) {
    this.#last = [waves, circuit, level, left];
    const { air, wind } = this;
    if (!this.#hear || this.#busy || performance.now() < this.#due || !Number.isFinite(air)) return;
    const samples = waves?.last(1 / circuit.hz);
    if (!samples) return;
    this.#due = performance.now() + REFRESH_MS;
    this.#busy = true;
    const known = (circuit.heat ?? []).map((part) => ({ ref: part.ref, watts: heatOf(part, waves, level, air).watts?.[1] }));
    const found = await this.copper.boardHeat(known.filter(({ watts }) => watts > 0), samples, wind);
    this.#busy = false;
    if (air !== this.air || wind !== this.wind) return this.#again(); // changed meanwhile, and the program may be paused
    if (!found || !this.#hear) return;
    const missing = [...left.filter((l) => l.fitted && !isPlug(l.ref)).map((l) => l.ref), ...known.filter(({ watts }) => watts === undefined).map(({ ref }) => ref)];
    this.#hear({ ...found, air, missing });
  }
}

/** Rounded up to 1, 2, 5, 10, 20, 50, ... degrees */
const roundUp = (v) => { const power = 10 ** Math.floor(Math.log10(v)); return [1, 2, 5, 10].map((n) => n * power).find((n) => n >= v * 0.999); };

/** The switch, the scale and the sentence of a page without results.js */
export class BoardHeatPanel {
  on = false;

  /**
   * where: elements { toggle, key, low, high, said, wind, air }. copper: the CopperPanel
   * show(map or null, degrees at the end of the scale, arrows): paints the board. others(): switches the other views off
   */
  constructor(where, { copper, show, others }) {
    Object.assign(this, { where, show, others, heat: new BoardHeat(copper) });
    where.toggle.onclick = () => this.turn(!this.on);
    where.wind.onchange = () => this.heat.set({ wind: Number(where.wind.value) });
    where.air.addEventListener('input', () => this.heat.set({ air: where.air.valueAsNumber }));
  }

  turn(on) {
    if (on) this.others();
    this.on = on;
    this.where.toggle.setAttribute('aria-pressed', on);
    this.where.key.hidden = !on;
    if (!on) {
      this.heat.look(null);
      return this.show(null);
    }
    this.where.said.textContent = 'Run the program to see the heat.';
    this.where.low.textContent = this.where.high.textContent = '–';
    this.show({}, 1); // the bare board, until there is something to show
    this.heat.air = this.where.air.valueAsNumber;
    this.heat.look((found) => this.#hear(found));
  }

  open(project) {
    if (this.on) this.turn(false);
    this.heat.start();
    this.where.toggle.hidden = !project.copper || !project.ownBoard;
  }

  start() { this.heat.start(); }

  update(...now) { return this.heat.update(...now); }

  #hear(found) {
    const { air, missing } = found;
    const high = roundUp(Math.max(found.most, 1));
    this.where.low.textContent = `${air.toFixed(0)} °C`;
    this.where.high.textContent = `${(air + high).toFixed(0)} °C`;
    this.where.said.textContent = [
      `Warmest: ${(air + found.most).toFixed(0)} °C${found.near ? ` at ${found.near}` : ''}, from ${withUnit(found.watts, 'W')}`,
      missing.length ? `. Without ${missing.length > 4 ? `${missing.length} parts` : missing.join(', ')}, whose power is not known` : '', '.',
    ].join('');
    this.show(found, high, found.arrows);
  }
}
