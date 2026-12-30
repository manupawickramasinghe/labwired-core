// How fast the simulated chip runs, compared with a real one.
const WINDOW_MS = 2000;

export class Pace {
  #seen = []; // [{ now: ms, chip: seconds }]

  add(now, chip) {
    if (this.#seen.length && chip < this.#seen.at(-1).chip) this.#seen = []; // started again
    this.#seen.push({ now, chip });
    while (this.#seen.length > 2 && now - this.#seen[1].now >= WINDOW_MS) this.#seen.shift();
  }

  forget() { this.#seen = []; }

  /** 0.02 means that the chip needs 50 seconds for what a real one does in one. null until it is known */
  get times() {
    const [first, last] = [this.#seen[0], this.#seen.at(-1)];
    if (!first || last.now - first.now < WINDOW_MS / 4) return null;
    return (last.chip - first.chip) / ((last.now - first.now) / 1000);
  }
}

export function paceText(times) {
  if (times === null) return '';
  if (times < 0.0001) return times ? 'under 0.0001 × real time' : 'standing still';
  return `${times >= 0.095 ? times.toFixed(2) : Number(times.toPrecision(1))} × real time`;
}
