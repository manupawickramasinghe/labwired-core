// Follows the load currents of the settings through the board: how warm it gets, whether tracks and vias are wide enough, the voltage
// lost, and the ratings of the parts on the way. No program runs, so any board will do. A relay on the way counts as on.
import { drawBoard, toPng } from '../viewer/mcp/picture.js';
import { gridOf, warmest } from '../viewer/src/board-heat.js';
import { NetCopper, warmer as degreesOf } from '../viewer/src/copper-loss.js';
import { PLATING } from '../viewer/src/copper-net.js';
import { readCopper } from '../viewer/src/kicad-copper.js';
import { readBoard } from '../viewer/src/kicad.js';
import { readShape } from '../viewer/src/kicad-shape.js';
import { warmBoard } from '../viewer/src/warm-board.js';
import { figureOf } from './figures.js';
import { Parts, isGround } from './parts.js';

const RISE = 60; // °C above the air
const MOST = 105; // °C, of the board itself
const LOST = 0.05; // of the voltage of the load
const LONG = 10; // mm: the copper beside a shorter narrow place cools it
const STILL_AIR = 10; // W/(m² K)
const HEATED = ['diode', 'mosfet', 'bipolar']; // their own heat can be large, and depends on a figure that is not here

const round = (v, digits = 3) => Number(v.toPrecision(digits));
const and = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join(''));
class Unknown extends Error {}

/** The parts that a current runs through on its way from one net to another -> nets on the other side */
function beyond(part, net) {
  const pair = ([a, b]) => (a === net ? [b] : b === net ? [a] : []);
  if (part.kind === 'relay') {
    if (part.named) return [[part.named.com, part.named.no], [part.named.com, part.named.nc]].filter(([, x]) => x).flatMap(pair);
    return part.contacts?.length === 2 ? pair(part.contacts) : [];
  }
  if (['fuse', 'inductor', 'sensor'].includes(part.kind) || (part.kind === 'resistor' && part.value !== null && part.value <= 1)) return part.a ? pair([part.a, part.b]) : [];
  if (part.kind === 'mosfet' || part.kind === 'bipolar') return pair([part.low, part.high]);
  if (part.kind === 'diode' && part.certain) return part.k === net ? [part.a] : [];
  return [];
}

/** A part that makes the voltage of this net: a regulator or a supply module */
const makerAt = (b, net) => b.at(net).find((p) => (p.kind === 'ac-dc' && p.plus === net) || (['other', 'ac-dc'].includes(p.kind) && p.pads.some((x) => x.net === net && /^(VO|VOUT|OUT|\+VO|VO\+)$/i.test(x.name ?? '')) && !p.pads.some((x) => /^(IN)?[+-]$|^IN[+-]$/.test(x.name ?? ''))));

/** -> { steps: [{ net, from, to }] in the way of the current: references of parts, through: [part] } */
export function routeOf(b, { from, to, feed, volts_ac: ac }) {
  for (const net of [from, to]) if (!b.onNet.has(net)) throw new Unknown(`there is no net ${net} on this board`);
  if (feed && !b.all.some((p) => p.ref === feed)) throw new Unknown(`there is no part ${feed} on this board`);
  const plugs = (net) => b.at(net, 'plug').map((p) => p.ref);
  const ends = (net) => {
    if (feed) return b.at(net).some((p) => p.ref === feed) ? feed : null;
    return makerAt(b, net)?.ref ?? (net === from ? null : plugs(net)[0] ?? null);
  };
  const came = new Map([[from, null]]);
  const passed = (net) => { const list = []; for (let c = came.get(net); c; c = came.get(c.net)) list.push(c.part); return list; };
  let found = [];
  for (const net of came.keys()) {
    if (ends(net)) { found.push(net); continue; }
    // the ground of a circuit at mains may be on the way of an AC load. A current runs through each part once: not in at one contact of a relay and out at the other
    for (const part of b.at(net)) if (!passed(net).includes(part)) for (const next of beyond(part, net)) if (!came.has(next) && next !== to && (ac || !isGround(next))) came.set(next, { net, part });
  }
  // where the ground of the circuit is at mains, a plug for programming is on it too
  if (found.some((net) => !isGround(net))) found = found.filter((net) => !isGround(net));
  if (found.length > 1) throw new Unknown(`the current for ${from} can come from ${and(found.map((net) => `${ends(net)} at ${net}`))}. Name the right part as "feed", such as feed: ${ends(found[0])}`);
  const last = found[0] ?? null;
  if (last === null) {
    const near = [...came.keys()].flatMap((net) => b.at(net)).filter((p) => !['resistor', 'capacitor', 'plug', 'clamp', 'led'].includes(p.kind) && ![...came.values()].some((c) => c?.part === p)).map((p) => p.ref);
    throw new Unknown(`it is not known what feeds ${from}${near.length ? `. The current was not followed through ${and([...new Set(near)])}` : ''}. Name the part that it comes from as "feed", such as feed: J1`);
  }
  const source = ends(last);
  const load = plugs(from).find((ref) => ref !== source) ?? plugs(from)[0];
  if (!load) throw new Unknown(`there is no connector on ${from} where the load could be`);
  const [steps, through] = [[], []];
  let enters = source;
  for (let net = last; net !== null; net = came.get(net)?.net ?? null) {
    const next = came.get(net);
    steps.push({ net, from: enters, to: next ? next.part.ref : load });
    if (next) { through.push(next.part); enters = next.part.ref; }
  }
  // back: from the load to where it came from, or to another connector if the supply comes in by two
  const on = (ref) => b.at(to).some((p) => p.ref === ref);
  const home = on(source) ? source : plugs(to).find((ref) => ref !== load) ?? plugs(to)[0];
  if (!home || (!on(source) && !plugs(last).includes(source))) throw new Unknown(`${source}, where the current comes from, is not on ${to}, so its way back is not known`);
  const back = [load, ...plugs(to).filter((ref) => ref !== home), home].find(on);
  steps.push({ net: to, from: back, to: home });
  return { steps, through, way: [load, from, ...through.toReversed().flatMap((p, i) => [p.ref, steps[through.length - 1 - i].net]), source, to, back] };
}

/** Where the current goes in and out of the copper of a net, as amps for each terminal */
function ampsOf(net, { from, to }, amps) {
  if (net.net.unfilled) throw new Unknown(`the areas of ${net.net.name} are not filled in the board file. Press B in KiCad and save`);
  const at = (ref) => net.terminals.flatMap((t, i) => (t.ref === ref ? [i] : []));
  const pairs = at(from).flatMap((i) => at(to).filter((k) => k !== i).map((k) => [i, k]));
  if (!pairs.length) return null; // one pad for both: no copper on the way
  // of several pins of a connector the pair with the longest way
  const joined = pairs.filter(([i, k]) => net.ohms[i][k] < Infinity);
  if (!joined.length) throw new Unknown(`${from} and ${to} are not joined by the copper of ${net.net.name}`);
  const [i, k] = joined.reduce((best, p) => (net.ohms[p[0]][p[1]] > net.ohms[best[0]][best[1]] ? p : best));
  return net.terminals.map((_, n) => (n === i ? amps : n === k ? -amps : 0));
}

/** The width in mm at which IPC-2221 allows RISE degrees */
const widthFor = (amps, thickness, inside) => { let [low, high] = [0.01, 200]; while (high - low > 0.005) { const w = (low + high) / 2; if (degreesOf(amps, w, thickness, inside) > RISE) low = w; else high = w; } return Math.ceil(high * 20) / 20; };
const lengthOf = ([[x1, y1], [x2, y2]]) => Math.hypot(x2 - x1, y2 - y1);

/**
 * text: of the board file. loads, air: from readSettings(). marks: from markedPads() -> { findings, notChecked, assumptions } as in kicad.js, with
 * loads: [{ way: [parts and nets], lost: volts }] and pictures: Map(name -> () => bytes of a .png)
 */
export function loadChecks(text, { loads = [], air = 25, marks } = {}) {
  const [findings, notChecked, assumptions, pictures] = [[], [], [], new Map()];
  const none = (why) => { for (const check of ['current', 'heat']) notChecked.push({ check, why, important: true }); return { findings, notChecked, assumptions, loads: [], pictures }; };
  if (!loads.length) return none('no load current is given. Add "loads" to boardscan.yaml, such as {from: NO, to: NEUTRAL, volts_ac: 230, amps: 5}');
  const read = readBoard(text);
  const b = new Parts(read, marks);
  const copper = readCopper(text);
  const places = new Map(read.parts.map((p) => [p.ref, p]));
  const plugged = new Set(b.of('plug').map((p) => p.ref));
  const nets = new Map();
  const netOf = (name) => {
    if (!nets.has(name)) nets.set(name, new NetCopper(copper.nets.find((n) => n.name === name), copper, (ref) => (b.absent.has(ref) ? 'none' : plugged.has(ref) ? 'pin' : 'net')));
    return nets.get(name);
  };
  const total = new Map(); // net -> amps for each terminal, of all loads together
  const through = new Map(); // part -> amps
  const routes = [];
  for (const load of loads) {
    const name = `${load.amps} A from ${load.from} to ${load.to}`;
    try {
      const route = routeOf(b, load);
      const own = route.steps.map((step) => [step.net, ampsOf(netOf(step.net), step, load.amps)]);
      let lost = 0;
      for (const [net, amps] of own) {
        if (!amps) continue;
        lost += nets.get(net).under(amps.map((x) => amps.map((y) => x * y))).volts;
        total.set(net, amps.map((x, i) => x + (total.get(net)?.[i] ?? 0)));
      }
      for (const part of route.through) through.set(part, (through.get(part) ?? 0) + load.amps);
      routes.push({ load, name, way: route.way, lost });
    } catch (error) {
      if (!(error instanceof Unknown)) throw error;
      for (const check of ['current', 'heat']) notChecked.push({ check, why: `${name}: ${error.message}`, important: true });
    }
  }
  if (!routes.length) return { findings, notChecked, assumptions, loads: [], pictures };
  const add = (result, severity, rule, parts, own, found, limit, why, fix, basis, image) => findings.push({
    rule, result, severity, parts, nets: own, found, limit, why, fix, basis, image: image ? `images/${image}.png` : null, count: 1,
    places: parts.map((ref) => places.get(ref)).filter(Boolean).map((p) => ({ x_mm: p.at[0], y_mm: p.at[1], what: `${p.ref} ${p.value}`, ref: p.ref })),
  });

  // ---- tracks, vias and the voltage lost ----
  const layers = copper.layers;
  const inside = (layer) => layer > 0 && layer < layers.length - 1;
  for (const [name, amps] of total) {
    const net = nets.get(name);
    const most = Math.max(...amps.map(Math.abs));
    const flow = net.flow(amps);
    const hot = flow.tracks.map((t) => ({ ...t, degrees: degreesOf(Math.abs(t.amps), t.width, layers[t.layer].thickness, inside(t.layer)) })).filter((t) => t.degrees > RISE);
    const worst = hot.reduce((a, c) => (c.degrees > (a?.degrees ?? 0) ? c : a), null);
    const { degrees, width } = net.under(amps.map((x) => amps.map((y) => x * y)));
    const long = hot.reduce((sum, t) => sum + lengthOf(t.line), 0);
    if (degrees > RISE) {
      const need = worst ? widthFor(Math.abs(worst.amps), layers[worst.layer].thickness, inside(worst.layer)) : null;
      add(...(long >= LONG ? ['fail', 'high'] : ['warning', 'medium']), 'current/track', [], [name],
        `${round(most)} A through copper ${round(width, 2)} mm wide makes it about ${Math.min(999, Math.round(degrees))} °C warmer than the board${long >= LONG ? `, over ${Math.round(long)} mm` : ''}.`, `${RISE} °C`,
        long >= LONG ? 'A long track this narrow gets too hot by itself.' : 'The place is short, and the copper beside it cools it, so it stays cooler than that. The heat map shows by how much.',
        need && long >= LONG ? `Make it at least ${need} mm wide, or use thicker copper.` : `Make the narrow place wider than ${round(width, 2)} mm, or use thicker copper.`, 'IPC-2221, a rule of thumb for long tracks in still air', 'current');
    }
    const vias = flow.vias.map((v) => ({ ...v, degrees: degreesOf(v.amps, Math.PI * (v.drill + PLATING), PLATING) }));
    const via = vias.reduce((a, c) => (c.degrees > (a?.degrees ?? 0) ? c : a), null);
    if (via?.degrees > RISE) {
      add('warning', 'medium', 'current/via', [], [name], `${round(via.amps)} A runs through one via with a hole of ${via.drill} mm.`, `${RISE} °C by IPC-2221`, 'Its thin wall gets hot, and can crack after some time.', 'Put more vias beside it.', `IPC-2221 for a wall of ${PLATING * 1000} µm. An estimate`, 'current');
    }
  }
  for (const { load, name, lost } of routes) {
    const volts = load.volts_ac ?? load.volts_dc;
    if (lost > LOST * volts) add('warning', 'medium', 'current/voltage-lost', [], [load.from, load.to], `The copper loses ${round(lost * 1000)} mV of ${volts} V at ${name}.`, `${LOST * 100} % of ${volts} V`, 'The load gets less voltage than it should.', 'Use wider or shorter tracks.', 'resistance of the copper at 20 °C', 'current');
  }

  // ---- the parts on the way ----
  const heats = new Map(); // part -> [watts at any load, watts at the full one that go with the square of the current]
  const [warm, small] = [[], []];
  for (const [part, amps] of through) {
    const figure = figureOf(part);
    const peak = amps * (routes.some((r) => r.load.volts_ac) ? Math.SQRT2 : 1);
    if (figure.amps && amps > figure.amps) add('fail', 'high', 'current/part-rating', [part.ref], [], `${round(amps)} A runs through ${part.ref}, ${part.value}.`, `${figure.amps} A`, 'It gets too hot, and a contact can weld shut.', 'Use a part for more current, or lower the rated load.', figure.basis, null);
    if (figure.peak && peak > figure.peak) add('fail', 'medium', 'current/measuring-range', [part.ref], [], `${part.ref}, ${part.value}, sees up to ${round(peak)} A.`, `${figure.peak} A`, 'Above its range it shows too little, so the program does not notice an overload.', 'Use a type with a larger range, or lower the rated load.', figure.basis, null);
    const own = [(figure.watts ?? 0) + (figure.coil ?? 0), (part.kind === 'resistor' ? part.value : figure.ohms ?? 0) * amps ** 2];
    if (own[0] + own[1]) heats.set(part.ref, own);
    if (HEATED.includes(part.kind) || (part.kind === 'relay' && !figure.coil)) warm.push(part.ref);
    else if (part.kind !== 'resistor') small.push(part.kind === 'relay' ? `the contact of ${part.ref}` : figure.ohms ? null : part.ref);
  }
  if (warm.length) notChecked.push({ check: 'heat', why: `there is no figure for the heat of ${and(warm)} on the way of the load, so the board may get warmer than calculated`, important: true });

  // ---- heat ----
  const all = readShape(text);
  const shape = { ...all, parts: all.parts.filter((p) => !b.absent.has(p.ref)) };
  const grid = gridOf(shape, copper);
  const at = (share, before) => {
    const squares = new Map([...total].map(([name, amps]) => [name, amps.map((x) => amps.map((y) => x * y * share ** 2))]));
const watts = new Map([...heats].map(([ref, [always, load]]) => [ref, always + load * share ** 2]));
    return warmBoard({ shape, grid, copper, nets, squares, watts, wind: STILL_AIR, before });
  };
  const heat = at(1);
  const loss = [...total].reduce((sum, [name, amps]) => sum + nets.get(name).under(amps.map((x) => amps.map((y) => x * y))).watts, 0);
  const top = warmest(grid, heat.warmer);
  const limit = Math.min(RISE, MOST - air);
  const [x, y] = top.at;
  const away = ({ box: [x1, y1, x2, y2] }) => Math.hypot(Math.max(x1 - x, 0, x - x2), Math.max(y1 - y, 0, y - y2));
  const size = ({ box: [x1, y1, x2, y2] }) => (x2 - x1) * (y2 - y1);
  const near = shape.parts.filter((p) => p.ref).sort((p, q) => away(p) - away(q) || size(p) - size(q))[0];
  const spot = near && away(near) <= 5 ? near.ref : null;
  if (top.warmer > limit) {
    let [low, high, before] = [0, 1, heat.warmer];
    for (let i = 0; i < 7; i++) { const share = (low + high) / 2; const t = at(share, before); before = t.warmer; if (warmest(grid, t.warmer).warmer > limit) high = share; else low = share; }
    const largest = routes.reduce((a, r) => (r.load.amps > a.load.amps ? r : a));
    const can = Math.floor(low * largest.load.amps * 10) / 10;
    add('fail', 'high', 'heat/hot-spot', spot ? [spot] : [], [...total.keys()].filter((net) => spot && b.at(net).some((p) => p.ref === spot)),
      `The board gets ${Math.round(top.warmer)} °C warmer than the air at its hottest place${spot ? `, at ${spot}` : ''}: ${Math.round(air + top.warmer)} °C.`, limit === RISE ? `${RISE} °C above the air` : `${MOST} °C for the board, ${round(limit)} °C above air of ${air} °C`,
      `The copper on the way of the load turns ${round(loss)} W into heat, and the parts on it ${round(heat.watts - heat.copper)} W.`,
      `Use thicker copper, such as 70 µm, or wider areas${spot ? ` at ${spot}` : ''}, or lower the rated load${can > 0 ? `. At about ${can} A it would stay within the limit` : ''}.`, 'estimate', 'heat');
  }
  assumptions.push(
    `Current and heat count for these loads, all on for a long time: ${routes.map((r) => `${r.name}${r.load.volts_ac ? `, ${r.load.volts_ac} V AC` : ''}, by way of ${r.way.join(' - ')}`).join('; ')}. Currents of other nets were not looked at.`,
    `The heat is an estimate for an open board in still air of ${air} °C, with ${[...heats.keys()].some((ref) => b.all.find((p) => p.ref === ref).kind === 'relay') ? `${and([...through.keys()].filter((p) => p.kind === 'relay').map((p) => p.ref))} on, ` : ''}${round(layers[0].thickness * 1000)} µm of copper outside, and without the heat of other parts, such as regulators and chips. Nobody has compared it with a measured board.`,
  );
  if (small.filter(Boolean).length) notChecked.push({ check: 'heat/small-parts', why: `the heat of ${and(small.filter(Boolean))} is not known and not counted`, important: false });

  // ---- pictures ----
  const picture = (result, side) => () => toPng(drawBoard(shape, { result, side, title: read.title ?? '' }));
  pictures.set('heat', picture({ title: 'Temperature of the board', unit: '°C', when: `${routes.map((r) => r.name).join(', ')}. Still air of ${air} °C, estimate`, range: { min: air, max: air + Math.max(top.warmer, 10) }, highest: { value: air + top.warmer, place: spot, at_mm: top.at }, paint: { map: { grid, values: Float64Array.from(heat.warmer, (t) => t + air) } } }, 'top'));
  const [mx, my] = shape.middle;
  const lines = [];
  let densest = 0;
  for (const [name, amps] of total) {
    for (const { layer, line: [[x1, y1], [x2, y2]], width, density } of nets.get(name).under(amps.map((p) => amps.map((q) => p * q)), true).lines) {
      if (layer !== 0 && layer !== layers.length - 1) continue;
      lines.push(layer && 1, x1 - mx, y1 - my, x2 - mx, y2 - my, width, density);
      densest = Math.max(densest, density);
    }
  }
  for (const side of ['top', 'bottom']) pictures.set(side === 'top' ? 'current' : 'current-bottom', picture({ title: 'Current density', unit: 'A/mm²', when: `${routes.map((r) => r.name).join(', ')}. The brightest places are the narrowest`, range: { min: 0, max: densest || 1 }, highest: null, paint: { lines } }, side));
  return { findings, notChecked, assumptions, loads: routes.map(({ way, lost }) => ({ way, lost })), pictures, summary: { rise: top.warmer, copper: loss, watts: loss + heat.watts - heat.copper, spot } };
}
