// Finds out when a circuit puts more voltage on a pin of the ESP32-C3 than the chip can take.
//
// From the ESP32-C3 datasheet v2.5. Table 5-1, absolute maximum ratings: -0.3 V to 3.6 V on the supply pins; beyond
// that "may cause permanent damage". It gives no line for the other pins. Table 5-4 lets an input go from -0.3 V to
// 0.3 V above the supply, which is the same 3.6 V at 3.3 V.
export const LOWEST = -0.3;
export const HIGHEST = 3.6;
const MARGIN = 0.001; // so that 3.6 V itself, give or take a rounding, is no alarm
// One wrong value of the calculation lasts one step, and ringing jumps to the other side at every step. Three steps in
// a row on the same side are neither. The simulator cannot say anything about shorter events in any case.
export const STEPS = 3;

export class Limits {
  #sides;
  #last;

  /** channels: the names of the waveforms. pins: [[name of a waveform, name of the pin]] */
  constructor(channels, pins) {
    this.#sides = pins.flatMap(([wave, pin]) => {
      const at = channels.indexOf(wave);
      if (at === -1) throw new Error(`the circuit has no waveform "${wave}"`);
      return [1, -1].map((sign) => ({ at, pin, sign, limit: sign > 0 ? HIGHEST : LOWEST, seconds: 0, worst: null, run: null }));
    });
  }

  add(samples) {
    for (const { t, values } of samples) {
      for (const side of this.#sides) {
        const volts = values[side.at];
        if ((volts - side.limit) * side.sign <= MARGIN) {
          side.run = null;
          continue;
        }
        const run = (side.run ??= { counted: this.#last ?? t, latest: [] });
        run.latest = [...run.latest, volts].slice(-STEPS);
        if (run.latest.length < STEPS) continue;
        side.seconds += t - run.counted;
        run.counted = t;
        const lasted = side.sign > 0 ? Math.min(...run.latest) : Math.max(...run.latest);
        if (side.worst === null || lasted * side.sign > side.worst * side.sign) side.worst = lasted;
      }
      this.#last = t;
    }
  }

  /** What was too much since the start: [{ pin, volts, limit, seconds, now }]
   * volts: the worst that lasted for three steps. now: it still goes on */
  get found() {
    return this.#sides.filter((s) => s.worst !== null).map(({ pin, worst, limit, seconds, run }) => ({ pin, volts: worst, limit, seconds, now: run?.latest.length === STEPS }));
  }
}

function timeText(seconds) {
  const [value, unit] = seconds >= 1 ? [seconds, 's'] : seconds >= 1e-3 ? [seconds * 1e3, 'ms'] : [seconds * 1e6, 'µs'];
  return `${Number(value.toPrecision(3))} ${unit}`;
}

export function limitText({ pin, volts, limit, seconds, now }) {
  const reached = limit > 0 ? `up to ${volts.toFixed(2)} V` : `down to ${volts.toFixed(2)} V`;
  return `${pin}: ${reached}, for ${timeText(seconds)}${now ? ' so far' : ' in all'}. The limit is ${limit} V.`;
}

/**
 * A peak beyond the limits of the chip that was too short for `found` above. sign: 1 for too high, -1 for too low. seen: from Extremes
 * -> a sentence, or null
 */
export function peakText(pin, sign, seen) {
  const limit = sign > 0 ? HIGHEST : LOWEST;
  const beyond = (volts) => volts !== null && (volts - limit) * sign > MARGIN;
  if (!seen || !beyond(seen.value) || beyond(seen.held)) return null;
  return `${pin}: ${seen.value.toFixed(2)} V at ${(seen.at * 1000).toFixed(2)} ms, for one or two steps of the calculation. The limit is ${limit} V.`;
}
