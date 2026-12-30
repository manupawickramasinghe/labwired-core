// Watches a circuit at every step of a whole run: how far each voltage, current and power went, when, and for how long.
// It keeps no waveforms, only the extremes and a few samples around the worst, so a run may be as long as it likes.

// One wrong value of the calculation lasts one step, and ringing jumps to the other side at every step. Three steps in a
// row on the same side are neither. A shorter one may still be real, so it is never a pass.
export const STEPS = 3;
const AROUND = 40; // samples before and after the worst one, for a picture

/** One direction of a value: sign 1 for "how high", -1 for "how low", with or without a limit */
export class Side {
  value = null; // the furthest, in a single step
  at = null; // when, in s
  held = null; // the furthest that lasted for three steps
  heldAt = null;
  seconds = 0; // beyond the limit, in runs of three steps or more
  run = 0; // steps beyond the limit until now
  longest = 0;
  first = null; // when it went beyond the limit for the first time
  #a = null; #b = null; // the two values before
  #counted = 0;

  /** margin: so that the limit itself, give or take a rounding, is no alarm */
  constructor(sign, limit = null, margin = 0) {
    Object.assign(this, { sign, limit, margin });
  }

  /** last: the time of the step before. -> whether this is the furthest so far */
  add(t, value, last = t) {
    const further = (a, b) => (a - b) * this.sign > 0;
    const isTop = this.value === null || further(value, this.value);
    if (isTop) [this.value, this.at] = [value, t];
    if (this.#a !== null) {
      const three = [this.#a, this.#b, value];
      const least = this.sign > 0 ? Math.min(...three) : Math.max(...three);
      if (this.held === null || further(least, this.held)) [this.held, this.heldAt] = [least, t];
    }
    [this.#a, this.#b] = [this.#b, value];
    if (this.limit === null) return isTop;
    if ((value - this.limit) * this.sign <= this.margin) {
      this.run = 0;
      return isTop;
    }
    if (!this.run) this.#counted = last;
    this.first ??= t;
    this.run += 1;
    this.longest = Math.max(this.longest, this.run);
    if (this.run >= STEPS) {
      this.seconds += t - this.#counted;
      this.#counted = t;
    }
    return isTop;
  }

  /**
   * coil: is a coil on this node? Then a spike of one step is what the coil really does
   * -> 'within', 'over', or 'unsure': beyond the limit for one or two steps only, which may be the calculation
   */
  judge(coil = false) {
    if (!this.longest) return 'within';
    return this.longest >= STEPS || coil ? 'over' : 'unsure';
  }

  /** The value that counts: what lasted, or the spike where a spike is real or all there is */
  worst(coil = false) {
    return !coil && this.longest >= STEPS ? { value: this.held, at: this.heldAt } : { value: this.value, at: this.at };
  }
}

/** The highest average over one period of a value, or of its square: for power, and for currents that heat */
class Mean {
  value = null;
  at = null;
  #sum = 0;
  #time = 0;

  constructor(seconds, squared) { Object.assign(this, { seconds, squared }); }

  add(t, value, dt) {
    this.#sum += (this.squared ? value * value : value) * dt;
    this.#time += dt;
    if (this.#time < this.seconds * 0.999) return;
    const mean = this.squared ? Math.sqrt(this.#sum / this.#time) : this.#sum / this.#time;
    if (this.value === null || mean > this.value) [this.value, this.at] = [mean, t];
    [this.#sum, this.#time] = [0, 0];
  }
}

/**
 * Currents that the simulator does not record, from those it does, by the rule that at each node all add up to zero.
 * copper: a CopperCircuit after follow(). Works on one sample at a time
 */
export class Currents {
  #steps;
  #place = new Map();
  #amps;
  #last = null;

  constructor(copper) {
    copper.steps.forEach(([path], i) => this.#place.set(path, i));
    this.#steps = copper.steps.map(([, how]) => (how.others ? { others: how.others.map((o) => [this.#place.get(o.path), o.sign]), sign: how.sign } : how));
    this.#amps = new Float64Array(this.#steps.length);
    this.paths = copper.steps.map(([path]) => path);
  }

  add(values, dt) {
    const volt = (all, i) => (i === -1 ? 0 : all[i]);
    const drop = (all, [a, b]) => volt(all, a) - volt(all, b);
    this.#steps.forEach(({ zero, channel, others, sign, volts, farads, ohms }, i) => {
      let amps = 0;
      if (channel !== undefined) amps = values[channel];
      else if (others) for (const [k, s] of others) amps -= sign * s * this.#amps[k];
      else if (farads) amps = this.#last && dt ? (farads * (drop(values, volts) - drop(this.#last, volts))) / dt : 0;
      else if (!zero) amps = drop(values, volts) / ohms;
      this.#amps[i] = amps;
    });
    this.#last = values;
  }

  /** How to read the current into a line of the circuit at one of its nodes -> () => amps, or null if it cannot be known. count: its paths */
  into(name, node, count) {
    const own = this.paths.map((path, i) => [path, i]).filter(([path]) => path.e?.name.toLowerCase() === name.toLowerCase());
    if (!own.length || own.length < count) return null;
    const ends = own.flatMap(([path, i]) => path.ends.filter((end) => end.key === node).map((end) => [i, end.sign]));
    return () => ends.reduce((sum, [i, sign]) => sum + sign * this.#amps[i], 0);
  }
}

/** Watches many values. add() takes the samples of Machine.waves(), in order */
export class Stress {
  steps = 0;
  missing = 0; // steps that never came
  tracks = [];
  #recent = []; // samples, shared by all tracks
  #last = null;

  /** step: seconds between two samples. currents: from Currents, or null */
  constructor({ step = null, currents = null } = {}) {
    Object.assign(this, { step, currents });
  }

  /**
   * read: (values) => number. high, low: limits, or null. mean: 'rms' or 'average' over `period` seconds, for `limit`
   * -> the track. The rest of what is given stays in it
   */
  watch({ read, high = null, low = null, margin = 0, mean = null, period = 0.02, ...about }) {
    const track = { ...about, read, high: new Side(1, high, margin), low: new Side(-1, low, margin), mean: mean && new Mean(period, mean === 'rms'), shape: null, due: null };
    this.tracks.push(track);
    return track;
  }

  add(samples) {
    for (const sample of samples) {
      const { t, values } = sample;
      const last = this.#last ?? t;
      const dt = t - last;
      if (this.step && dt > 1.5 * this.step) this.missing += Math.round(dt / this.step) - 1;
      this.currents?.add(values, dt);
      this.#recent.push(sample);
      if (this.#recent.length > 2 * AROUND + 1) this.#recent.shift();
      for (const track of this.tracks) {
        const value = track.read(values);
        if (!Number.isFinite(value)) { track.broken = true; continue; }
        const [up, down] = [track.high.add(t, value, last), track.low.add(t, value, last)];
        track.mean?.add(t, value, dt);
        if (track.keep && ((up && worse(track, track.high, track.low)) || (down && worse(track, track.low, track.high)))) track.due = { step: this.steps + AROUND };
        if (track.due?.step === this.steps) this.#draw(track);
      }
      this.#last = t;
      this.steps += 1;
    }
  }

  /** A shape can only be taken from voltages and recorded currents: other values need the step before */
  #draw(track) {
    track.shape = this.#recent.map(({ t, values }) => [t, track.read(values)]);
    track.due = null;
  }

  /** Call it at the end of a run, or before looking at shapes: the worst may be only a few steps old */
  settle() {
    for (const track of this.tracks) if (track.due) { const { due } = track; this.#draw(track); track.due = due; }
    return this;
  }
}

/** Is the furthest value on this side nearer to its limit, or further beyond it, than on the other? Without limits the larger one counts */
function worse(track, side, other) {
  const share = (s) => (s.value === null ? 0 : s.limit ? s.value / s.limit : track.high.limit || track.low.limit ? 0 : Math.abs(s.value));
  return share(side) >= share(other);
}

const same = (node) => (/^(0|gnd|ground)$/i.test(node) ? '0' : node.toLowerCase());
const ONE = 10; // ohm: a coil's voltage is on the other side of such a resistor too

/** The nodes where a coil makes the voltage jump when its current is switched off -> Map(node -> name of the line in the circuit that is the coil) */
export function coilNodes(elements, { number, ownerOf = (name) => name }) {
  const found = new Map();
  const all = [...elements.values()];
  const coils = all.filter(([name]) => /^L/i.test(name));
  for (const [name, a, b] of coils) for (const node of [a, b]) if (same(node) !== '0' && !found.has(same(node))) found.set(same(node), name);
  for (let size = -1; size !== found.size;) {
    size = found.size;
    for (const [name, a, b, value] of all) {
      if (!/^R/i.test(name)) continue;
      const [x, y] = [same(a), same(b)];
      for (const [from, to] of [[x, y], [y, x]]) {
        const coil = found.get(from);
        // the resistance of the winding itself is part of the coil, whatever its size
        if (coil && !found.has(to) && to !== '0' && (number(value) <= ONE || ownerOf(name) === ownerOf(coil))) found.set(to, coil);
      }
    }
  }
  return found;
}
