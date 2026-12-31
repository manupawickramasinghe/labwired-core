// Joins the copper of a KiCad board to its circuit: how much current goes in and out where, and the resistors that
// put the copper into the circuit.
//
// A terminal is where a net meets a part. The pads of one part on one net count as joined inside the part, except in
// a connector. net, from copper-loss.js: { name, terminals: [{ ref, pads }], ohms: between each two terminals, or Infinity }
import { COPPER_NODE, number, partOf, readCircuit } from './circuit.js';
import { isPlug } from './kicad-parts.js';

const MOST_UNKNOWNS = 128; // with the copper in it. The simulator could solve more, but each step would take much longer
export const LEAST_VOLTS = 0.001; // a net goes into the circuit when its copper lost this much
const TOUCHING = 1e-6; // ohm: pads that lie on each other are one node
const TURNS = 0.05; // a current that also flows the other way with this share of its strength alternates
const LEAST_OHMS = 1; // a smaller resistor drops too little voltage to tell its current from

const isGround = (node) => /^(0|gnd|ground)$/i.test(node);
const keyOf = (node) => (isGround(node) ? '0' : node.toLowerCase());
const isAmplifier = (e) => e.letter === 'X' && e.nodes.length === 5;

/** Where current flows through a part: [[from, to], ...] as positions in its nodes. Gates and inputs take next to none */
function pathsOf(e) {
  if (e.letter === 'K') return [];
  if (isAmplifier(e)) return [[4, 3]]; // the simulator takes its output current from ground, not from its supply
  if (e.letter === 'M' || e.letter === 'J') return [[0, 2]];
  // three pins and no more known than that their currents add up to zero
  if (e.letter === 'X' || e.letter === 'Q') return e.nodes.slice(1).map((_, i) => [i + 1, 0]);
  return [[0, 1]];
}

export class CopperCircuit {
  /** board: { nodes: { net: node }, owners: { line: ref }, chip: ref } from circuitFromBoard(). nets: from copper-loss.js */
  constructor(text, board, nets) {
    const { lines, nodes, pins, supply } = readCircuit(text);
    Object.assign(this, { lines, nodes, pins, supply, elements: [], models: new Map(), nets: new Map() });
    lines.forEach((said, line) => {
      const tokens = said.startsWith('*') ? [''] : said.replace(/[;$].*/, '').trim().split(/\s+/);
      if (/^\.model$/i.test(tokens[0])) this.models.set(tokens[1].toLowerCase(), tokens.slice(2).join(' '));
      if (/^[a-z]/i.test(tokens[0])) this.elements.push({ name: tokens[0], letter: tokens[0][0].toUpperCase(), tokens, nodes: partOf(tokens).nodes, line });
    });
    for (const net of nets) {
      const node = board.nodes[net.name];
      if (!node) continue;
      const plugs = net.terminals.flatMap(({ ref }, i) => (isPlug(ref) ? [i] : []));
      const chip = net.terminals.findIndex(({ ref }) => ref === board.chip);
      // the net's own node stays at the chip, or else at the first connector
      this.nets.set(keyOf(node), { ...net, node, plugs, home: chip !== -1 ? chip : plugs[0] ?? 0, at: new Map(), added: 0 });
    }
    for (const e of this.elements) {
      for (const key of new Set(e.nodes.map(keyOf))) {
        const net = this.nets.get(key);
        net?.at.set(e, this.#terminal(net, board.owners[e.name.toLowerCase()]));
      }
    }
  }

  /** What the visitor added is plugged in: the first line on a net at its first connector pin, the next at the next */
  #terminal(net, ref) {
    const own = net.terminals.findIndex((t) => t.ref === ref);
    if (own !== -1) return own;
    net.added += 1;
    return net.plugs[Math.min(net.added, net.plugs.length) - 1] ?? net.home;
  }

  // ---- the option: copper in the circuit ----
  /** The terminals with something on them that the copper joins to the net's own node, which is first. places: Map(terminal -> place in the list) */
  #used(net) {
    const list = [];
    const places = new Map();
    for (const t of new Set([net.home, ...net.at.values()])) {
      if (net.ohms[net.home][t] === Infinity) continue;
      const same = list.findIndex((other) => net.ohms[other][t] < TOUCHING);
      places.set(t, same === -1 ? list.push(t) - 1 : same);
    }
    return { list, places };
  }

  /** How many unknowns the simulator has to solve for this circuit */
  get unknowns() {
    const inside = (e) => {
      if (/[VLEH]/.test(e.letter)) return 1; // its current
      if (e.letter === 'D') return /\brs=/i.test(this.models.get(e.tokens.at(-1).toLowerCase()) ?? '') ? 1 : 0;
      return e.letter === 'X' ? (isAmplifier(e) ? 1 : 16) : 0;
    };
    return this.nodes.length + this.elements.reduce((sum, e) => sum + inside(e), 0) + this.pins.size + 2;
  }

  /**
   * Only nets that lost 1 mV or more so far are put in, the largest loss first, because each part on a net adds an
   * unknown. lost: Map(net name -> volts). -> { text, included: [net name], full: [net name for which there is no room] }
   */
  withCopper(lost) {
    const lines = [...this.lines];
    const [included, full] = [[], []];
    let room = MOST_UNKNOWNS - this.unknowns;
    const volts = (net) => lost.get(net.name) ?? 0;
    const wanted = [...this.nets.values()].filter((net) => volts(net) >= LEAST_VOLTS).sort((a, b) => volts(b) - volts(a));
    for (const net of wanted) {
      const { list: used, places } = this.#used(net);
      if (used.length === 1) continue;
      if (used.length - 1 > room) {
        full.push(net.name);
        continue;
      }
      room -= used.length - 1;
      included.push(net.name);
      const nodes = used.map((_, i) => (i ? `${COPPER_NODE}${net.node}_${i}` : net.node));
      for (const [e, at] of net.at) {
        if (!places.has(at)) continue;
        e.nodes.forEach((node, i) => { if (keyOf(node) === keyOf(net.node)) e.tokens = e.tokens.with(i + 1, nodes[places.get(at)]); });
        lines[e.line] = e.tokens.join(' ');
      }
      conductances(used.map((i) => used.map((j) => net.ohms[i][j]))).forEach((row, i) => row.forEach((siemens, j) => {
        if (j > i && siemens > 1e-6 * Math.max(...row)) lines.push(`R${COPPER_NODE}${net.node}_${i}_${j} ${nodes[i]} ${nodes[j]} ${(1 / siemens).toPrecision(6)}`);
      }));
    }
    return { text: lines.join('\n'), included, full };
  }

  // ---- how much current flows ----
  /**
   * Which currents follow from what the simulator shows. It gives the current of sources, coils and diodes. Those of
   * capacitors and resistors follow from their voltage, and the rest from the rule that at each node all currents
   * add up to zero. channels: the names of the waveforms
   */
  follow(channels) {
    const place = new Map(channels.map((name, i) => [name.toLowerCase(), i]));
    const volts = (node) => (isGround(node) ? -1 : place.get(`board.v(${node.toLowerCase()})`));
    const paths = []; // { e: the part, ends: [{ key, net, terminal, sign }], channel, from, to, farads or ohms }
    const add = (from, to, e, more = {}) => {
      // two contacts side by side, as in the relay: only their sum can be known
      if (e?.letter === 'S' && paths.some((p) => p.e?.letter === 'S' && p.e.nodes[0] === from && p.e.nodes[1] === to && p.ends[0].terminal === this.nets.get(keyOf(from))?.at.get(e))) return;
      const end = (node, sign) => ({ key: keyOf(node), terminal: this.nets.get(keyOf(node))?.at.get(e) ?? this.nets.get(keyOf(node))?.home, sign });
      paths.push({ e, ends: [end(from, 1), end(to, -1)], ...more });
    };
    for (const e of this.elements) {
      const [a, b] = e.nodes;
      const value = number(e.tokens[3]);
      const seen = volts(a) !== undefined && volts(b) !== undefined && value > 0;
      for (const [from, to] of pathsOf(e)) {
        add(e.nodes[from], e.nodes[to], e, {
          channel: place.get(`board.i(${e.name.toLowerCase()})`),
          ...(seen && e.letter === 'C' ? { farads: value, volts: [volts(a), volts(b)] } : {}),
          ...(seen && e.letter === 'R' && value >= LEAST_OHMS ? { ohms: value, volts: [volts(a), volts(b)] } : {}),
        });
      }
    }
    // the chip takes its current from its supply and lets it out at ground; a pin that is high or low does either
    if (this.supply) add(this.supply, '0', null, { channel: place.get('board.i(vlw_chip)') });
    for (const node of this.pins.values()) add(node, '0', null);

    const at = new Map();
    for (const path of paths) for (const end of path.ends) at.set(end.key, [...(at.get(end.key) ?? []), { path, sign: end.sign }]);
    const steps = [];
    const known = new Set();
    const learn = (path, step) => { known.add(path); steps.push([path, step]); };
    const deduce = () => {
      for (let more = true; more;) {
        more = false;
        for (const [key, all] of at) {
          const open = all.filter(({ path }) => !known.has(path));
          if (key === '0' || open.length !== 1) continue;
          learn(open[0].path, { others: all.filter((one) => one !== open[0]), sign: open[0].sign });
          more = true;
        }
      }
    };
    for (const path of paths) if (path.ends[0].key === path.ends[1].key) learn(path, { zero: true }); // both ends on one node
    for (const path of paths) if (!known.has(path) && path.channel !== undefined) learn(path, { channel: path.channel });
    for (const path of paths) if (!known.has(path) && path.farads) learn(path, path);
    deduce();
    for (const path of paths.filter((p) => p.ohms).sort((a, b) => b.ohms - a.ohms)) {
      if (known.has(path)) continue;
      learn(path, path);
      deduce();
    }
    this.steps = steps;
    for (const [key, net] of this.nets) {
      net.flows = paths.flatMap((path) => path.ends.filter((end) => end.key === key).map((end) => ({ path, ...end })));
      net.unknown = [...new Set(net.flows.filter(({ path }) => !known.has(path)).map(({ terminal }) => net.terminals[terminal].ref))];
    }
  }

  /** -> Map(net name -> the current out of the copper into the part, for each terminal at each sample), without the nets where some current is not known */
  #flows(samples) {
    const n = samples.length;
    const step = (samples.at(-1).t - samples[0].t) / (n - 1);
    const amps = new Map();
    const volt = (s, i) => (i === -1 ? 0 : s.values[i]);
    for (const [path, how] of this.steps) {
      const { channel, others, sign, volts: [a, b] = [], farads, ohms } = how;
      const drop = (k) => volt(samples[k], a) - volt(samples[k], b);
      amps.set(path, Float64Array.from({ length: n }, (_, k) => {
        if (channel !== undefined) return samples[k].values[channel];
        if (others) return -sign * others.reduce((sum, o) => sum + o.sign * amps.get(o.path)[k], 0);
        if (farads) return k ? (farads * (drop(k) - drop(k - 1))) / step : 0;
        return ohms ? drop(k) / ohms : 0;
      }));
    }
    const found = new Map();
    for (const net of this.nets.values()) {
      if (net.unknown.length) continue;
      const flows = net.terminals.map(() => new Float64Array(n));
      for (const { path, terminal, sign } of net.flows) amps.get(path).forEach((x, k) => { flows[terminal][k] += sign * x; });
      found.set(net.name, flows);
    }
    return found;
  }

  /**
   * samples: one or more whole periods. -> Map(net name -> the average of current i times current j for each two
   * terminals, in A²), without the nets where some current is not known
   */
  squares(samples) {
    return new Map([...this.#flows(samples)].map(([name, flows]) => [name, flows.map((f) => flows.map((g) => f.reduce((sum, x, k) => sum + x * g[k], 0) / samples.length))]));
  }

  /**
   * One picture of the currents, with their direction. Those that never turn are averaged. The others are taken at the
   * moment when they are strongest, the same for all nets, so that the arrows of mains live and neutral fit together.
   * -> Map(net name -> { amps: from the part into the copper, for each terminal, as NetCopper.flow() wants them, steady })
   */
  moment(samples) {
    const flows = this.#flows(samples);
    const turns = (f) => { const [low, high] = [Math.min(...f), Math.max(...f)]; return Math.min(-low, high) > TURNS * Math.max(-low, high); };
    const alternating = new Set([...flows].filter(([, own]) => own.some(turns)).map(([name]) => name));
    let [strongest, most] = [0, -1];
    for (let k = 0; k < samples.length; k++) {
      let sum = 0;
      for (const name of alternating) for (const f of flows.get(name)) sum += Math.abs(f[k]);
      if (sum > most) [strongest, most] = [k, sum];
    }
    return new Map([...flows].map(([name, own]) => {
      const steady = !alternating.has(name);
      return [name, { steady, amps: own.map((f) => -(steady ? f.reduce((sum, x) => sum + x, 0) / samples.length : f[strongest])) }];
    }));
  }
}

/** The resistances between each two of some points -> the conductances that make them, one between each two */
export function conductances(ohms) {
  const last = ohms.length - 1;
  const m = ohms.slice(0, last).map((row, i) => row.slice(0, last).map((r, j) => (ohms[i][last] + ohms[j][last] - r) / 2));
  const inverse = invert(m);
  const full = inverse.map((row) => [...row, -row.reduce((sum, x) => sum + x, 0)]);
  full.push(full.reduce((sum, row) => sum.map((x, j) => x - row[j]), Array(last + 1).fill(0)));
  return full.map((row, i) => row.map((x, j) => (i === j ? 0 : Math.max(0, -x))));
}

/** Of a symmetric positive matrix */
function invert(m) {
  const n = m.length;
  const a = m.map((row, i) => [...row, ...row.map((_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    const pivot = a[c][c];
    a[c] = a[c].map((x) => x / pivot);
    for (let r = 0; r < n; r++) if (r !== c && a[r][c]) { const by = a[r][c]; a[r] = a[r].map((x, j) => x - by * a[c][j]); }
  }
  return a.map((row) => row.slice(n));
}
