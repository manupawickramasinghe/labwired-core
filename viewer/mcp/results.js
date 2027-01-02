// The seven results that the page can show on a board, as numbers and as something to paint. The names are those of the
// page's commands: result.temperature and so on. Lengths are in mm with 0, 0 in the middle of the board, as in readShape().
import { gridOf, heatFlow, warmest } from '../src/board-heat.js';
import { steadyParts } from '../src/copper-loss.js';
import { crossSections } from '../src/copper-sections.js';
import { arrowsOf, lossesOf } from '../src/flow.js';
import { computeImpedanceOverlay } from '../src/lines/impedance-overlay.js';
import { isPlug } from '../src/kicad-parts.js';
import { warmBoard } from '../src/warm-board.js';
import { KEPT_SECONDS } from './session.js';

export { crossSections };

const POWER = `the power of the last ${KEPT_SECONDS} s`; // that is what heatOf() takes the average of
const STEADY = `Open board after some minutes with ${POWER}. Estimate`;
const PARTS = `Estimate, after some minutes with ${POWER}. The board under each part: an open board in still air, with the heat of all parts and of the copper. Tall parts such as a relay give heat to the air by their own surface, by their usual height. Not measured on a real board. The part alone: from datasheets, without its neighbours`;
const COPPER = 'Direct current resistance of the copper at 20 °C, over the last period';
export const RESULTS = {
  temperature: { title: 'Temperature of the board', unit: '°C', about: 'how warm the board gets, as a map', when: STEADY },
  'heat-flow': { title: 'Heat flow', unit: '°C', about: 'the same, with arrows that show which way the heat goes, and where the most of it goes', when: STEADY },
  'parts-temperature': { title: 'Temperature of the parts', unit: '°C', about: 'how warm the board gets under each part, and each part by itself from datasheet figures. The higher one counts', when: PARTS },
  'parts-heat': { title: 'Heat of the parts', unit: 'W', about: 'the power that each part turns into heat', when: `Average: ${POWER}` },
  'current-density': { title: 'Current density', unit: 'A/mm²', about: 'where the copper is narrow for its current', when: `${COPPER}, RMS, averaged over the whole width of a track or area` },
  'current-flow': { title: 'Current flow', unit: 'A', about: 'which way the current goes, and how much in and out of each part', when: `${COPPER}. Average; alternating current at the moment when it is strongest` },
  'voltage-drop': { title: 'Voltage drop', unit: 'V', about: 'the voltage lost in the copper of each net', when: `${COPPER}. Average; alternating current at the moment when it is strongest` },
  impedance: { title: 'Track impedance', unit: 'Ω', about: 'the characteristic impedance Z0 of each track segment around 50 Ω / 90 Ω differential', when: 'Stack-up and cross-section field solver' },
};

const pinsOf = ({ ref, pads }) => `${ref}.${pads.join('/')}`;
const sizeOf = ([x1, y1, x2, y2]) => (x2 - x1) * (y2 - y1);
/** The part at a place of the board, or the nearest one within 5 mm. Of two on top of each other, or on both sides, the smaller */
function nearest(parts, [x, y]) {
  const away = ({ box: [x1, y1, x2, y2] }) => Math.hypot(Math.max(x1 - x, 0, x - x2), Math.max(y1 - y, 0, y - y2));
  const [best] = parts.filter((p) => p.ref).map((p) => ({ ref: p.ref, away: away(p), size: sizeOf(p.box) })).sort((a, b) => a.away - b.away || a.size - b.size);
  return !best || best.away > 5 ? null : best.away ? `near ${best.ref}` : best.ref;
}

/** What is missing in a heat result: parts without a known power. Capacitors, connectors and buttons lose next to nothing */
function withoutPower(session, known) {
  const { parts, left } = session.project;
  const gone = (p) => left.some((l) => l.ref === p.ref && !l.fitted);
  return (parts ?? []).filter((p) => p.ref && p.pads.some((pad) => pad.net) && !gone(p) && !isPlug(p.ref) && !/^(C|SW|TP|H|MH|FID|G|LOGO)\d*$/i.test(p.ref) && !known.has(p.ref)).map((p) => p.ref);
}

function warmth(session, air, wind) {
  const { shape, project, machine, waves } = session;
  // the same moment is asked for by more than one tool
  if (project.warm?.machine === machine && project.warm.end === waves.end && project.warm.wind === wind) return project.warm.found;
  const { nets, squares, copper } = session.currents();
  const grid = (project.grid ??= gridOf(shape, copper));
  const known = new Map(session.heat(air).filter((p) => p.watts).map((p) => [p.ref, p.watts[1]]));
  const found = { grid, missing: withoutPower(session, known), ...warmBoard({ shape, grid, copper, nets, squares, watts: known, wind }) };
  project.warm = { machine, end: waves.end, wind, found };
  return found;
}

/** The mean and the highest of the map under each part, the warmest first */
function underParts({ parts }, { size, columns, rows, from, on }, warmer, air) {
  return parts.filter((p) => p.ref).map(({ ref, box: [x1, y1, x2, y2] }) => {
    let [sum, count, most] = [0, 0, -Infinity];
    for (let r = Math.max(0, Math.floor((y1 - from[1]) / size)); r < Math.min(rows, (y2 - from[1]) / size); r++) {
      for (let c = Math.max(0, Math.floor((x1 - from[0]) / size)); c < Math.min(columns, (x2 - from[0]) / size); c++) if (on[r * columns + c]) { sum += warmer[r * columns + c]; count += 1; most = Math.max(most, warmer[r * columns + c]); }
    }
    return { ref, celsius: count ? air + sum / count : null, highest: air + most };
  }).filter((p) => p.celsius !== null).sort((a, b) => b.celsius - a.celsius);
}

/**
 * How warm the board gets under each part, in °C -> { parts: Map(ref -> { highest, average }), missing: parts whose heat is not in it, why: the reason if nothing is
 * known }. An estimate for an open board; wind: see resultOf()
 */
export function boardUnder(session, { air = 25, wind = 10 } = {}) {
  if (!session.project.file) return { parts: new Map(), missing: [], why: 'This project is a circuit without a board.' };
  try {
    const { grid, warmer, missing } = warmth(session, air, wind);
    return { parts: new Map(underParts(session.shape, grid, warmer, air).map((p) => [p.ref, { highest: p.highest, average: p.celsius }])), missing, why: null };
  } catch (error) {
    if (error.constructor !== Error) throw error; // a mistake in this program
    return { parts: new Map(), missing: [], why: error.message };
  }
}

/**
 * Each part with a known power -> { rows: [{ ref, watts, celsius: [low, high] of the warmer of the next two, on_board: { highest, average } of the board under it, alone: [low, high]
 * from datasheets, at_least: it may be warmer, note }], missing, why: see boardUnder() }. on_board and alone are null if they are not known
 */
export function heatRows(session, conditions) {
  const { parts, missing, why } = boardUnder(session, conditions);
  const rows = session.heat(conditions.air).map(({ ref, watts, celsius: alone, atLeast, note }) => {
    const board = parts.get(ref) ?? null;
    const byBoard = board && !(alone?.[1] > board.highest);
    // a part gives heat to its board, so it is warmer than that. By how much is only known from the figure for the part alone
    return { ref, watts, celsius: byBoard ? [board.average, board.highest] : alone, on_board: board, alone, at_least: atLeast || (!alone && Boolean(board)), note };
  });
  return { rows, missing, why };
}

/** The temperature of the board; arrows: with the way of its heat */
function mapOf(session, { air, wind }, arrows) {
  const { grid, warmer, missing, watts } = warmth(session, air, wind);
  const { at, warmer: most } = warmest(grid, warmer);
  const least = warmer.reduce((low, t, i) => (grid.on[i] && t < low ? t : low), Infinity);
  const { parts } = session.shape;
  const cells = arrows ? heatFlow(grid, warmer) : [];
  const best = cells.length && cells.reduce((a, b) => (b.density > a.density ? b : a));
  return {
    range: { min: air + least, max: air + most }, highest: { value: air + most, place: nearest(parts, at), at_mm: at }, watts, missing,
    ...(best ? { strongest_flow: { w_per_mm: best.density, place: nearest(parts, best.at), at_mm: best.at } } : {}),
    rows: underParts(session.shape, grid, warmer, air), paint: { map: { grid, values: Float64Array.from(warmer, (t) => t + air) }, ...(arrows ? { arrows: arrowsOf({ tracks: [], cells }, 1) } : {}) },
  };
}

/** Each part by itself. value(row): what the result is about, the higher end of an estimate, or undefined */
function partsOf(session, conditions, value, least) {
  const rows = heatRows(session, conditions).rows.sort((a, b) => (value(b) ?? -1e3) - (value(a) ?? -1e3) || (b.watts?.[1] ?? -1) - (a.watts?.[1] ?? -1));
  const known = rows.filter((r) => value(r) !== undefined);
  const missing = withoutPower(session, new Set(rows.filter((r) => r.watts).map((r) => r.ref)));
  return {
    range: known.length ? { min: least, max: value(known[0]) } : null, highest: known.length ? { value: value(known[0]), place: known[0].ref } : null, missing,
    watts: rows.reduce((sum, r) => sum + (r.watts?.[1] ?? 0), 0), rows, paint: { parts: new Map(known.map((r) => [r.ref, value(r)])) },
  };
}

const HEAT = {
  temperature: (session, conditions) => mapOf(session, conditions, false),
  'heat-flow': (session, conditions) => mapOf(session, conditions, true),
  'parts-temperature': (session, conditions) => partsOf(session, conditions, (r) => r.celsius?.[1], conditions.air),
  'parts-heat': (session, conditions) => partsOf(session, conditions, (r) => r.watts?.[1], 0),
};

/** The nets whose currents do not follow from the simulation, with the parts that are the reason */
const unknownNets = (currents) => [...currents.nets.values()].filter((net) => net.unknown.length).map((net) => ({ net: net.name, why: net.unknown }));
const COPPERS = {
  'current-density': ({ nets, squares, last }) => {
    const [rows, lines] = [[], []];
    for (const [name, own] of squares) {
      const [best] = crossSections(nets.get(name), steadyParts(own));
      let peak = 0;
      for (const { layer, line, width, density, cell } of nets.get(name).under(own, true).lines) {
        if (cell) peak = Math.max(peak, density);
        if (density > 1e-6 && (layer === 0 || layer === last)) lines.push(layer && 1, ...line.flat(), width, density);
      }
      if (best?.amps) rows.push({ net: name, a_per_mm2: best.density, kind: best.kind, layer: nets.get(name).board.layers[best.layer].name, width_mm: best.width, amps: best.amps, local_peak: peak > best.density ? peak : null, at: [0, 1].map((k) => (best.line[0][k] + best.line[1][k]) / 2) });
    }
    rows.sort((a, b) => b.a_per_mm2 - a.a_per_mm2);
    return { rows, value: (r) => r.a_per_mm2, paint: { lines } };
  },
  'current-flow': ({ nets, moments, last }) => {
    const rows = [...moments].map(([name, { amps, steady }]) => {
      const pins = nets.get(name).terminals.map((t, i) => ({ pad: pinsOf(t), amps: amps[i] })).filter((p) => Math.abs(p.amps) > 1e-7).sort((a, b) => Math.abs(b.amps) - Math.abs(a.amps));
      return { net: name, amps: pins.reduce((sum, p) => sum + Math.max(0, p.amps), 0), alternating: !steady, from: pins.filter((p) => p.amps > 0), to: pins.filter((p) => p.amps < 0).map((p) => ({ ...p, amps: -p.amps })) };
    }).sort((a, b) => b.amps - a.amps);
    const arrows = [...moments].flatMap(([name, { amps }]) => arrowsOf(nets.get(name).flow(amps), last));
    const densest = Math.max(0, ...[...moments].map(([name, { amps }]) => crossSections(nets.get(name), [amps])[0]?.density ?? 0));
    return { rows, value: (r) => r.amps, paint: { arrows, scale: { min: 0, max: densest, unit: 'A/mm²' } } };
  },
  'voltage-drop': ({ nets, moments, squares, last }) => {
    const lines = []; // one list for each net: there can be more numbers than a call can take
    const rows = [...moments].map(([name, { amps }]) => {
      const net = nets.get(name);
      const flow = net.flow(amps);
      lines.push(lossesOf(flow, last));
      const { ohms, most: [a, b], terminals } = net.summary;
      const volts = flow.tracks.reduce((top, t) => Math.max(top, ...t.volts), flow.cells.reduce((top, c) => Math.max(top, c.volts), 0));
      return { net: name, volts, watts: net.under(squares.get(name)).watts, highest_ohms: { ohms: ohms[a][b], from: pinsOf(terminals[a]), to: pinsOf(terminals[b]) } };
    }).sort((x, y) => y.volts - x.volts);
    return { rows, value: (r) => r.volts, paint: { lines: lines.flat() } };
  },
};

/**
 * id: of RESULTS. air: °C. wind: W/(m² K), 10 in still air and 25 in a light draught
 * -> { id, title, unit, when, range: { min, max } or null, highest: { value, place, at_mm? } or null, watts?, rows, missing: [ref], not_known: [{ net, why: [ref] }],
 *      paint: { map: { grid, values }, parts: Map(ref -> value), lines, arrows, scale: if the colours mean something else than the range } with only
 *      what the result has; lines and arrows as in flow.js, around the middle of the board }
 */
export function resultOf(session, id, { air = 25, wind = 10 } = {}) {
  const { title, unit, when } = RESULTS[id];
  if (id === 'impedance') {
    const file = session.project?.copper?.file;
    if (!file) throw new Error('Track impedance needs a KiCad board.');
    const overlay = computeImpedanceOverlay(file);
    const { stats } = overlay;
    const rows = overlay.segments.filter((s) => s.ohms !== null).sort((a, b) => Math.abs(b.deviation ?? 0) - Math.abs(a.deviation ?? 0))
      .map((s) => ({ net: s.net, ohms: s.ohms, target_ohms: s.targetOhms, mode: s.mode, layer: s.layerName, status: s.status }));
    return {
      id, title, unit, when: overlay.assumedStackup ? `${when} (${overlay.stackupName}, assumed)` : `${when} (${overlay.stackupName})`,
      range: stats.minOhms !== null ? { min: stats.minOhms, max: stats.maxOhms } : null,
      highest: rows[0] ? { value: rows[0].ohms, place: rows[0].net } : null,
      rows, missing: overlay.missing, not_known: [], paint: {},
    };
  }
  if (HEAT[id]) return { id, title, unit, when: wind > 10 ? when.replace('still air', 'a light draught') : when, not_known: [], ...HEAT[id](session, { air, wind }) };
  const { nets, currents, samples, squares, copper } = session.currents();
  const { rows, value, paint } = COPPERS[id]({ nets, squares, moments: currents.moment(samples), last: copper.layers.length - 1 });
  const [mx, my] = session.shape.middle;
  const moved = (numbers) => { for (let i = 0; i < numbers.length; i += 7) for (const k of [1, 3]) { numbers[i + k] -= mx; numbers[i + k + 1] -= my; } return numbers; };
  for (const key of ['lines', 'arrows']) if (paint[key]) moved(paint[key]);
  const [top] = rows;
  const at = top?.at && [top.at[0] - mx, top.at[1] - my];
  return {
    id, title, unit, when, missing: [], not_known: unknownNets(currents), rows: rows.map(({ at: place, ...row }) => ({ ...row, ...(place ? { near: nearest(session.shape.parts, [place[0] - mx, place[1] - my]) } : {}), without: session.withoutCurrent(row.net) })),
    range: top ? { min: 0, max: value(top) } : null, highest: top ? { value: value(top), place: top.net, ...(at ? { at_mm: at } : {}) } : null, paint,
  };
}
