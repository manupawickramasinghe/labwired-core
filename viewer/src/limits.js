// Finds out when a circuit puts more voltage on a pin of the ESP32-C3 than the chip can take.
//
// From the ESP32-C3 datasheet v2.5. Table 5-1, absolute maximum ratings: -0.3 V to 3.6 V on the supply pins; beyond
// that "may cause permanent damage". It gives no line for the other pins. Table 5-4 lets an input go from -0.3 V to
// 0.3 V above the supply, which is the same 3.6 V at 3.3 V.
import { STEPS, Side } from './stress.js';

export const LOWEST = -0.3;
export const HIGHEST = 3.6;
const MARGIN = 0.001; // so that 3.6 V itself, give or take a rounding, is no alarm
export { STEPS };

export class Limits {
  #sides;
  #last;

  /** channels: the names of the waveforms. pins: [[name of a waveform, name of the pin]] */
  constructor(channels, pins) {
    this.#sides = pins.flatMap(([wave, pin]) => {
      const at = channels.indexOf(wave);
      if (at === -1) throw new Error(`the circuit has no waveform "${wave}"`);
      return [new Side(1, HIGHEST, MARGIN), new Side(-1, LOWEST, MARGIN)].map((side) => ({ at, pin, wave, side }));
    });
  }

  add(samples) {
    for (const { t, values } of samples) {
      for (const { at, side } of this.#sides) side.add(t, values[at], this.#last);
      this.#last = t;
    }
  }

  #of(judged) {
    return this.#sides.filter(({ side }) => side.judge() === judged);
  }

  /** What was too much since the start: [{ pin, volts, limit, seconds, now }]
   * volts: the worst that lasted for three steps. now: it still goes on */
  get found() {
    return this.#of('over').map(({ pin, side }) => ({ pin, volts: side.held, limit: side.limit, seconds: side.seconds, now: side.run >= STEPS }));
  }

  /** What was too much for one or two steps only: it may be the calculation or real, so it is neither a fail nor a pass. [{ pin, wave, volts, limit, at: seconds, steps }] */
  get brief() {
    return this.#of('unsure').map(({ pin, wave, side }) => ({ pin, wave, volts: side.value, limit: side.limit, at: side.at, steps: side.longest }));
  }
}

export function timeText(seconds) {
  const [value, unit] = seconds >= 1 ? [seconds, 's'] : seconds >= 1e-3 ? [seconds * 1e3, 'ms'] : [seconds * 1e6, 'µs'];
  return `${Number(value.toPrecision(3))} ${unit}`;
}

export function limitText({ pin, volts, limit, seconds, now }) {
  const reached = limit > 0 ? `up to ${volts.toFixed(2)} V` : `down to ${volts.toFixed(2)} V`;
  return `${pin}: ${reached}, for ${timeText(seconds)}${now ? ' so far' : ' in all'}. The limit is ${limit} V.`;
}

export const briefText = ({ pin, volts, limit, at, steps }) => `${pin}: ${volts.toFixed(1)} V for ${steps === 1 ? 'one step' : `${steps} steps`} of the calculation, at ${(at * 1e3).toFixed(3)} ms. The limit is ${limit} V. So short a peak may be a rounding of the calculation or real: look at it with waveform.`;
