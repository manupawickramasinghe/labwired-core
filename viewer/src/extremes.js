// The highest and lowest value of every waveform over a whole run, and when it was: Waves keeps only the last moments.
import { number } from './circuit.js';

// A wrong value of the calculation lasts one step, and ringing jumps to the other side at every step. Three steps in a row
// on the same side are neither. A shorter peak may still be real, so nobody may call it a pass.
const STEPS = 3;
const FIELDS = 4; // for each side: the furthest value, when, the furthest that lasted for three steps, when
const MOST_PIECES = 2000; // then two neighbours become one
const ROUNDED = 5e-5; // a time that a tool gave has five digits, so the one that comes back is off by as much

export class Extremes {
  #pieces = []; // { from, to: seconds, sides: [high, low], each FIELDS numbers for every channel. The low side counts upside down }
  #before = []; // the last two samples, for what lasts from one piece into the next
  #missed = 0;

  /** channels: names of the waveforms. step: seconds between two samples, to notice any that are missing */
  constructor(channels, step = Infinity, most = MOST_PIECES) {
    Object.assign(this, { channels, step, most });
  }

  get start() { return this.#pieces[0]?.from ?? null; }

  /** samples: what came since the last call. A question can start where such a call ended */
  add(samples) {
    if (!samples.length) return;
    const last = this.#before.at(-1);
    const from = last?.t ?? samples[0].t;
    const count = this.channels.length;
    const sides = [1, -1].map((sign) => {
      const side = new Float64Array(FIELDS * count).fill(-Infinity);
      const row = [...this.#before, ...samples];
      for (let k = this.#before.length; k < row.length; k++) {
        const { t, values } = row[k];
        for (let c = 0; c < count; c++) {
          const v = sign * values[c];
          if (v > side[FIELDS * c]) { side[FIELDS * c] = v; side[FIELDS * c + 1] = t; }
          if (k < STEPS - 1) continue;
          const least = Math.min(v, sign * row[k - 1].values[c], sign * row[k - 2].values[c]);
          if (least > side[FIELDS * c + 2]) { side[FIELDS * c + 2] = least; side[FIELDS * c + 3] = t; }
        }
      }
      return side;
    });
    let previous = last?.t;
    for (const { t } of samples) {
      if (previous !== undefined && t - previous > 1.5 * this.step) this.#missed = t;
      previous = t;
    }
    this.#before = [...this.#before, ...samples].slice(1 - STEPS);
    this.#pieces.push({ from, to: samples.at(-1).t, sides });
    if (this.#pieces.length > this.most) this.#halve();
  }

  #halve() {
    const joined = [];
    for (let i = 0; i < this.#pieces.length; i += 2) {
      const [a, b] = [this.#pieces[i], this.#pieces[i + 1]];
      if (b) b.sides.forEach((side, s) => { for (let k = 0; k < side.length; k += 2) if (side[k] > a.sides[s][k]) { a.sides[s][k] = side[k]; a.sides[s][k + 1] = side[k + 1]; } });
      joined.push(b ? { ...a, to: b.to } : a);
    }
    this.#pieces = joined;
  }

  /**
   * The furthest value of a waveform. sign: 1 for the highest, -1 for the lowest. since: seconds
   * -> { value, at, held: the furthest that lasted for three steps, heldAt, early: true if the furthest may be from just before `since`, whole: no step is
   *      missing } or null without samples
   */
  of(name, sign, since = 0) {
    const c = FIELDS * this.channels.indexOf(name);
    if (c < 0) throw new Error(`the circuit has no waveform "${name}"`);
    const found = { value: -Infinity, at: null, held: -Infinity, heldAt: null, early: false };
    for (const { to, sides } of this.#pieces) {
      if (since && to <= since * (1 + ROUNDED)) continue;
      const [value, at, held, heldAt] = sides[sign > 0 ? 0 : 1].subarray(c, c + FIELDS);
      if (value > found.value) Object.assign(found, { value, at, early: at < since });
      if (held > found.held) Object.assign(found, { held, heldAt });
    }
    if (found.at === null) return null;
    const { value, held, ...more } = found;
    return { ...more, value: sign * value, held: found.heldAt === null ? null : sign * held, whole: this.#missed <= since };
  }
}

/** The same for a list of values, such as the difference of two waveforms */
export function furthest(t, v, sign) {
  const own = new Extremes(['v']);
  own.add(t.map((time, i) => ({ t: time, values: [v[i]] })));
  return own.of('v', sign);
}

const same = (node) => (/^(0|gnd|ground)$/i.test(node) ? '0' : node.toLowerCase());
const SMALL = 10; // ohm: behind such a resistor a coil's voltage is still nearly the same

/**
 * The nodes where a coil makes the voltage jump when its current is cut off: there a peak of one step is real.
 * elements: from readCircuit(). ownerOf: the part of the board that a line belongs to -> Map(node in lower case -> that part)
 */
export function coilNodes(elements, ownerOf = (name) => name) {
  const found = new Map();
  const lines = [...elements.values()];
  const reach = (node, ref) => { if (same(node) !== '0' && !found.has(same(node))) found.set(same(node), ref); };
  for (const [name, a, b] of lines) if (/^L/i.test(name)) for (const node of [a, b]) reach(node, ownerOf(name));
  for (let size = -1; size !== found.size;) {
    size = found.size;
    for (const [name, a, b, value] of lines) {
      if (!/^R/i.test(name)) continue;
      // the resistance of the winding belongs to the coil, whatever its size
      for (const [from, to] of [[a, b], [b, a]]) { const ref = found.get(same(from)); if (ref && (ownerOf(name) === ref || number(value) <= SMALL)) reach(to, ref); }
    }
  }
  return found;
}
