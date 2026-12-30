// The temperature of the whole board and which way its heat goes, while a program runs.
//
//   const heat = new BoardHeat(copper);          // the CopperPanel, which has the worker and the board
//   heat.look((found) => ...); heat.look(null);  // hears about once a second
//   heat.start(); heat.update(waves, circuit, level, left); heat.set({ air: 25, wind: 10 });
import { heatOf } from './heat.js';
import { isPlug } from './kicad-parts.js';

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
