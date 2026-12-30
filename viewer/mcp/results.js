// The six results that the page can show on a board, as numbers and as something to paint. The names are those of the
// page's commands: result.temperature and so on. Lengths are in mm with 0, 0 in the middle of the board, as in readShape().
import { gridOf, heatFlow, powerOn, spread, warmest } from '../src/board-heat.js';
import { steadyParts } from '../src/copper-loss.js';
import { RHO } from '../src/copper-net.js';
import { arrowsOf, lossesOf } from '../src/flow.js';
import { isPlug } from '../src/kicad-parts.js';
import { KEPT_SECONDS } from './session.js';

const POWER = `the power of the last ${KEPT_SECONDS} s`; // that is what heatOf() takes the average of
const STEADY = `Open board after some minutes with ${POWER}. Estimate`;
const COPPER = 'Direct current resistance of the copper at 20 °C, over the last period';
export const RESULTS = {
  temperature: { title: 'Temperature', unit: '°C', about: 'how warm the board gets, as a map', when: STEADY },
  'parts-heat': { title: 'Heat of the parts', unit: '°C', about: 'power and temperature of each part by itself', when: `Each part alone in still air, after some minutes with ${POWER}. Estimate from datasheets` },
  'heat-flow': { title: 'Heat flow', unit: 'W/mm', about: 'which way the heat goes through the board', when: STEADY },
  'current-density': { title: 'Current density', unit: 'A/mm²', about: 'where the copper is narrow for its current', when: `${COPPER}, RMS, averaged over the whole width of a track or area` },
  'current-flow': { title: 'Current flow', unit: 'A', about: 'which way the current goes, and how much in and out of each part', when: `${COPPER}. Average; alternating current at the moment when it is strongest` },
  'voltage-drop': { title: 'Voltage drop', unit: 'V', about: 'the voltage lost in the copper of each net', when: `${COPPER}. Average; alternating current at the moment when it is strongest` },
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

function warmBoard(session, air, wind) {
  const { shape, project } = session;
  const { nets, squares, copper } = session.currents();
  const grid = (project.grid ??= gridOf(shape, copper));
  const known = new Map(session.heat(air).filter((p) => p.watts).map((p) => [p.ref, p.watts[1]]));
  const [mx, my] = shape.middle;
  const sources = shape.parts.filter((p) => known.get(p.ref) > 0).map((p) => ({ box: p.box, watts: known.get(p.ref) }));
  for (const [name, own] of squares) {
    for (const { layer, line: [[x1, y1], [x2, y2]], width, density } of nets.get(name).under(own, true).lines) {
      // R I² with I = density x width x thickness
      const watts = RHO * density ** 2 * Math.hypot(x2 - x1, y2 - y1) * width * copper.layers[layer].thickness;
      if (watts > 1e-9) sources.push({ watts, box: [Math.min(x1, x2) - mx, Math.min(y1, y2) - my, Math.max(x1, x2) - mx, Math.max(y1, y2) - my] });
    }
  }
  const warmer = spread(grid, powerOn(grid, sources), wind);
  const missing = withoutPower(session, known);
  return { grid, warmer, missing, watts: sources.reduce((sum, s) => sum + s.watts, 0) };
}

/** The mean of the map under each part, the warmest first */
function underParts({ parts }, { size, columns, rows, from, on }, warmer, air) {
  return parts.filter((p) => p.ref).map(({ ref, box: [x1, y1, x2, y2] }) => {
    let [sum, count] = [0, 0];
    for (let r = Math.max(0, Math.floor((y1 - from[1]) / size)); r < Math.min(rows, (y2 - from[1]) / size); r++) {
      for (let c = Math.max(0, Math.floor((x1 - from[0]) / size)); c < Math.min(columns, (x2 - from[0]) / size); c++) if (on[r * columns + c]) { sum += warmer[r * columns + c]; count += 1; }
    }
    return { ref, celsius: count ? air + sum / count : null };
  }).filter((p) => p.celsius !== null).sort((a, b) => b.celsius - a.celsius);
}

/** heatFlow() leaves out the cells without board */
function densities({ on }, cells) {
  let next = 0;
  return Float64Array.from(on, (is) => (is ? cells[next++].density : 0));
}

const HEAT = {
  temperature: (session, { air, wind }) => {
    const { grid, warmer, missing, watts } = warmBoard(session, air, wind);
    const { at, warmer: most } = warmest(grid, warmer);
    const least = warmer.reduce((low, t, i) => (grid.on[i] && t < low ? t : low), Infinity);
    return {
      range: { min: air + least, max: air + most }, highest: { value: air + most, place: nearest(session.shape.parts, at), at_mm: at }, watts, missing,
      rows: underParts(session.shape, grid, warmer, air), paint: { map: { grid, values: Float64Array.from(warmer, (t) => t + air) } },
    };
  },
  'heat-flow': (session, options) => {
    const { grid, warmer, missing, watts } = warmBoard(session, options.air, options.wind);
    const cells = heatFlow(grid, warmer);
    const best = cells.reduce((a, b) => (b.density > a.density ? b : a));
    return {
      range: { min: 0, max: best.density }, highest: { value: best.density, place: nearest(session.shape.parts, best.at), at_mm: best.at }, watts, missing,
      rows: [], paint: { map: { grid, values: densities(grid, cells) }, arrows: arrowsOf({ tracks: [], cells }, 1) },
    };
  },
  'parts-heat': (session, { air }) => {
    const all = session.heat(air);
    const rows = all.map(({ ref, watts, celsius, atLeast, note }) => ({ ref, watts, celsius, at_least: atLeast, note })).sort((a, b) => (b.celsius?.[1] ?? -1e3) - (a.celsius?.[1] ?? -1e3) || (b.watts?.[1] ?? -1) - (a.watts?.[1] ?? -1));
    const warm = rows.filter((r) => r.celsius);
    const missing = withoutPower(session, new Set(rows.filter((r) => r.watts).map((r) => r.ref)));
    return {
      range: warm.length ? { min: air, max: warm[0].celsius[1] } : null, highest: warm.length ? { value: warm[0].celsius[1], place: warm[0].ref } : null, missing,
      watts: rows.reduce((sum, r) => sum + (r.watts?.[1] ?? 0), 0), rows, paint: { parts: new Map(warm.map((r) => [r.ref, r.celsius[1]])) },
    };
  },
};

/** The nets whose currents do not follow from the simulation, with the parts that are the reason */
const unknownNets = (currents) => [...currents.nets.values()].filter((net) => net.unknown.length).map((net) => ({ net: net.name, why: net.unknown }));
const SHARE = 0.1; // of the net's current: a cut across less of it is only a corner of an area
/**
 * The current through whole cross-sections: every track, and the straight cuts across the areas. net: a NetCopper. parts: from steadyParts(), or
 * one list of steady currents. -> [{ kind: 'track' or 'area', layer, line, width, amps, density }], the densest first.
 * One cell of an area is no cross-section: next to a pad, which counts as a perfect conductor, it shows a peak that gets higher with smaller cells.
 */
export function crossSections({ network: { tracks, cuts, links }, volts, board: { layers } }, parts) {
  const flows = parts.map((amps) => { const v = volts(amps); return links.map(([a, b, siemens]) => (v[a] - v[b]) * siemens); });
  const of = (kind) => ({ layer, line, width, links: own }) => {
    const amps = Math.hypot(...flows.map((flow) => own.reduce((sum, i) => sum + (flow[i] ?? 0), 0)));
    return { kind, layer, line, width, amps, density: amps / width / layers[layer].thickness };
  };
  const all = Math.max(0, ...(parts[0] ?? []).map((_, i) => Math.hypot(...parts.map((amps) => amps[i]))));
  return [...tracks.map(of('track')), ...cuts.map(of('area')).filter((cut) => cut.amps >= SHARE * all)].sort((a, b) => b.density - a.density);
}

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
  if (HEAT[id]) return { id, title, unit, when, not_known: [], ...HEAT[id](session, { air, wind }) };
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
