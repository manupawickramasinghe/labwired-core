// What the copper of a board does to its currents: the voltage and power lost, and how warm its narrowest place gets.
import { networkOf, solve, terminalsOf } from './copper-net.js';
import { areaOf } from './plane.js';

const SQUARE_MILS = 1550; // in a mm²
/**
 * IPC-2221: amps = k * degrees^0.44 * (square mils)^0.725, with k = 0.048 on the outside of a board and 0.024 inside.
 * A rule of thumb for long tracks in still air. A short narrow place stays cooler, because the copper beside it cools it
 */
export const warmer = (amps, width, thickness, inside = false) => (amps / (inside ? 0.024 : 0.048) / (width * thickness * SQUARE_MILS) ** 0.725) ** (1 / 0.44);

/**
 * The currents of a net are given by squares: the average of current i times current j for each two terminals, in A².
 * ohms: the resistance between each two. -> { watts, volts: the largest between two terminals (RMS) }
 */
export function lossOf(ohms, squares) {
  const n = ohms.length;
  let [watts, most] = [0, 0];
  const r = (i, j) => (ohms[i][j] === Infinity ? 0 : ohms[i][j]);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      watts -= r(i, j) * squares[i][j];
      if (ohms[i][j] === Infinity) continue;
      // the volts between i and j are the sum of these times the current at k
      const by = ohms.map((_, k) => (r(j, k) - r(i, k)) / 2);
      most = Math.max(most, by.reduce((sum, a, k) => sum + by.reduce((s, b, l) => s + a * b * squares[k][l], 0), 0));
    }
  }
  return { watts: Math.max(0, watts), volts: Math.sqrt(most) };
}

/** Splits squares into sets of steady currents that lose the same together: [[amps into each terminal], ...] */
export function steadyParts(squares) {
  const left = squares.map((row) => [...row]);
  const parts = [];
  const largest = () => left.reduce((best, row, i) => (row[i] > left[best][best] ? i : best), 0);
  const all = left.reduce((sum, row, i) => sum + row[i], 0);
  for (let i = largest(); parts.length < left.length && left[i][i] > 1e-6 * all; i = largest()) {
    const part = left[i].map((x) => x / Math.sqrt(left[i][i]));
    left.forEach((row, a) => row.forEach((_, b) => { row[b] -= part[a] * part[b]; }));
    parts.push(part);
  }
  return parts;
}

/** One net, ready to be asked. board: from readCopper(). joins: see terminalsOf(). options: { onProgress, signal } */
export class NetCopper {
  constructor(net, board, joins, options) {
    Object.assign(this, { net, board });
    this.terminals = terminalsOf(net, joins);
    this.network = networkOf(net, board, this.terminals);
    Object.assign(this, solve(this.network, options));
  }

  /** The current through every link for each of the steady parts */
  #flows(parts) {
    return parts.map((amps) => {
      const v = this.volts(amps);
      return this.network.links.map(([a, b, siemens]) => (v[a] - v[b]) * siemens);
    });
  }
  /** The tracks and the straight cuts across filled areas, each with its current: { layer, line, width, amps } */
  #places(flows) {
    return [...this.network.tracks, ...this.network.cuts].map((place) => ({ ...place, amps: Math.hypot(...flows.map((flow) => place.links.reduce((sum, i) => sum + (flow[i] ?? 0), 0))) }));
  }

  /** What there is to say without a current. most: the two terminals with the highest resistance between them */
  get summary() {
    const { net, ohms, terminals } = this;
    let most = [0, 0];
    ohms.forEach((row, i) => row.forEach((r, j) => { if (r < Infinity && r > ohms[most[0]][most[1]]) most = [i, j]; }));
    const amps = terminals.map((_, k) => (k === most[0]) - (k === most[1]));
    const narrow = most[0] === most[1] ? null : this.#places(this.#flows([amps])).reduce((worst, p) => (p.amps / p.width > (worst ? worst.amps / worst.width : 0) ? p : worst), null);
    return {
      name: net.name,
      terminals: terminals.map(({ ref, pads }) => ({ ref, pads })),
      ohms,
      most,
      narrowest: narrow?.width ?? null,
      length: this.network.tracks.reduce((sum, t) => sum + t.length, 0),
      area: net.fills.reduce((sum, f) => sum + areaOf(f.polygon), 0),
      unfilled: net.unfilled,
      apart: ohms.some((row) => row.includes(Infinity)),
    };
  }

  /** For each point the number of the piece of copper that it belongs to */
  get #pieces() {
    const { points, links } = this.network;
    const piece = Int32Array.from({ length: points }, (_, i) => i);
    const root = (i) => { while (piece[i] !== i) i = piece[i] = piece[piece[i]]; return i; };
    for (const [a, b] of links) piece[root(a)] = root(b);
    return piece.map((_, i) => root(i));
  }

  /** The currents with their direction, and the voltage lost up to each place, for steady currents into the terminals. See flow.js */
  flow(amps) {
    const { tracks, cells, vias, links } = this.network;
    const v = this.volts(amps);
    const [through] = this.#flows([amps]);
    const pieces = (this.pieces ??= this.#pieces);
    const high = new Map();
    v.forEach((volts, i) => high.set(pieces[i], Math.max(volts, high.get(pieces[i]) ?? -Infinity)));
    const lost = (point) => high.get(pieces[point]) - v[point];
    const thick = (layer) => this.board.layers[layer].thickness;
    const half = (i, k) => ((through[i] ?? 0) + (through[k] ?? 0)) / 2;
    return {
      tracks: tracks.map(({ layer, line, width, links: [i] }) => ({ layer, line, width, amps: through[i], density: Math.abs(through[i]) / width / thick(layer), volts: links[i].slice(0, 2).map(lost) })),
      vias: vias.map(({ at, drill, links: own }) => ({ at, drill, amps: Math.max(0, ...own.map((i) => Math.abs(through[i]))) })),
      // the links of a cell go from left to right and from up to down
      cells: cells.map(({ layer, at, size, links: [left, right, up, down], point }) => {
        const vector = [half(left, right) / size, half(up, down) / size];
        return { layer, at, size, vector, density: Math.hypot(...vector) / thick(layer), volts: lost(point) };
      }),
    };
  }

  /**
   * -> { watts, volts, degrees: how much warmer than the board the warmest place gets, width: of that place }
   * lines: true for { layer, line, width, density } of all copper too, with the density in A/mm²
   */
  under(squares, lines = false) {
    const flows = this.#flows(steadyParts(squares));
    const { layers } = this.board;
    const places = this.#places(flows);
    const warmest = places.reduce((worst, { amps, width, layer }) => {
      const degrees = warmer(amps, width, layers[layer].thickness, layer > 0 && layer < layers.length - 1);
      return degrees > worst.degrees ? { degrees, width } : worst;
    }, { degrees: 0, width: null });
    const found = { ...lossOf(this.ohms, squares), ...warmest };
    if (!lines) return found;
    const through = (i, k) => flows[k][i] ?? 0;
    return {
      ...found,
      lines: [
        ...this.network.cells.map(({ layer, at: [x, y], size, links: [left, right, up, down] }) => ({
          layer,
          line: [[x - size / 2, y], [x + size / 2, y]],
          width: size,
          cell: true,
          density: Math.hypot(...flows.flatMap((_, k) => [(through(left, k) + through(right, k)) / 2, (through(up, k) + through(down, k)) / 2])) / size / layers[layer].thickness,
        })),
        ...places.slice(0, this.network.tracks.length).map(({ layer, line, width, amps }) => ({ layer, line, width, density: amps / width / layers[layer].thickness })),
      ],
    };
  }
}
