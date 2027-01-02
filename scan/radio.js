// Rules for radio modules and antennas, from the board file alone. Nothing is simulated: they ask whether the maker's drawing was kept.
import { CopperMap } from '../viewer/src/lines/copper-map.js';
import { readShape, placed } from '../viewer/src/kicad-shape.js';
import { boxOf, isInside } from '../viewer/src/plane.js';
import { isGround, isRail } from './parts.js';
import { fit, moduleOf } from './radio-modules.js';

const FAULT = 0.3; // of the antenna's area with copper under it. Both limits are rules of thumb of this project
const WARNING = 0.02;
const MISSES = 0.6; // mm that the pads may be off the maker's drawing
const INSIDE = 5; // mm of board beyond the end of the antenna. A rule of thumb too
const SPOTS = 30; // in each direction of the area
const PLACE = 0.6; // mm around a pad or via, where the ground has to stay away
const THUMB = 'The limit is a rule of thumb of this project';

const ANTENNA = /(^|[^A-Z])(U\.?FL|W\.?FL|IPX|MHF\d?)([^A-Z]|$)|ANTENNA|(^|[^A-Z])ANT([^A-Z]|$)|(^|[^A-Z])RP-?SMA|(^|[^A-Z])SMA([^A-Z]|$)/i;
const round = (v) => Number(v.toPrecision(3));
const percent = (share) => `${Math.round(share * 100)} %`;
export const and = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join(''));

/** Antennas, and sockets for one -> [{ part, feed: net, or null if it is not clear }]. b: Parts of parts.js */
export function antennasOf(b, prints) {
  return [...new Set(b.all)].filter((p) => /^(AE|ANT)\d*$/i.test(p.ref) || (/^(J|X|CN|CON|P|E|A)\d+$/i.test(p.ref) && ANTENNA.test(`${p.value} ${(prints.get(p.ref) ?? '').replace(/^.*:/, '')}`))).map((part) => {
    const nets = [...new Set(part.pads.map((p) => p.net).filter((net) => net && !isGround(net) && !/^unconnected-/.test(net)))];
    return { part, feed: nets.length === 1 ? nets[0] : null };
  });
}
/** The nets from an antenna to its chip, through the matching parts */
export const pathOf = (b, feed) => [...b.reach(feed, (p) => ['resistor', 'capacitor', 'inductor'].includes(p.kind) && ![p.a, p.b].some(isRail))].filter((net) => !isRail(net));

/** How much of each layer is copper under the area, without the module's own -> [{ layer, share, nets: [name], by the largest first }] */
function copperUnder(map, spots, own) {
  const [x1, y1, x2, y2] = boxOf(spots);
  return map.layers.map((pieces) => pieces.filter((c) => (c.part === null || c.part !== own) && c.box[0] <= x2 && c.box[2] >= x1 && c.box[1] <= y2 && c.box[3] >= y1)).map((near, layer) => {
    const nets = new Map();
    let covered = 0;
    for (const p of spots) {
      const found = new Set(near.filter((c) => isInside(c.polygon, p)).map((c) => c.net ?? 'copper without a net'));
      if (found.size) covered += 1;
      for (const net of found) nets.set(net, (nets.get(net) ?? 0) + 1);
    }
    return { layer, share: covered / spots.length, nets: [...nets].sort((a, c) => c[1] - a[1]).map(([net]) => net) };
  }).filter(({ share }) => share > 0);
}

/** How much board there is beyond the end of the antenna, in mm: the middle one of some places along the end */
function boardBeyond(shape, place, [x1, y1, x2, y2]) {
  const [mx, my] = shape.middle;
  const onBoard = ([x, y]) => { const p = [x - mx, y - my]; return isInside(shape.outline, p) && !shape.holes.some((h) => isInside(h, p)); };
  const far = [0.1, 0.3, 0.5, 0.7, 0.9].map((share) => { let d = 0; while (d < 50 && onBoard(place([x1 + share * (x2 - x1), y1 - d + Math.min(0.5, y2 - y1)]))) d += 0.25; return Math.max(0, d - 0.5); });
  return far.sort((a, c) => a - c)[2];
}

/**
 * board: from readBoard(). b: Parts of it. text: of the board file. copper: from readCopper(), drawn and unfilled: from stackup.js
 * -> { findings, notChecked, assumptions, paths: [{ antenna, nets, feed }] }. Empty for a board without a radio
 */
export function radioChecks({ board, b, text, copper, drawn, unfilled, map = new CopperMap(copper, drawn) }) {
  const [findings, notChecked, assumptions, paths] = [[], [], [], []];
  const parts = new Map(board.parts.map((p) => [p.ref, p]));
  const add = (result, rule, refs, nets, found, limit, why, fix, basis) => findings.push({
    rule, result, severity: result === 'fail' ? 'high' : 'medium', parts: refs, nets, found, limit, why, fix, basis, image: null, count: 1,
    places: refs.map((ref) => parts.get(ref)).filter(Boolean).map((p) => ({ x_mm: p.at[0], y_mm: p.at[1], what: `${p.ref} ${p.value}`, ref: p.ref })),
  });
  const gap = (check, why, important = true) => notChecked.push({ check, why, important });
  const name = (layer) => copper.layers[layer].name;

  // ---- modules with their own antenna ----
  const radios = board.parts.filter((p) => !b.absent.has(p.ref)).map((p) => ({ p, found: moduleOf(p) })).filter(({ found }) => found && !found.socket);
  let shape = null;
  if (radios.length) try { shape = readShape(text); } catch (error) { gap('radio/antenna', `${and(radios.map(({ p }) => p.ref))}: ${error.message}`); }
  for (const { p, found } of shape ? radios : []) {
    if (found.unknown) { gap('radio/antenna', `${p.ref} ${p.value}: there is no maker's drawing of this module here, so it is not known where its antenna is, or whether it has one. Copper under it would not be noticed`); continue; }
    const { module, by } = found;
    const print = shape.parts.find((s) => s.ref === p.ref);
    const at = print && placed([print.at[0] + shape.middle[0], print.at[1] + shape.middle[1], print.at[2]]);
    const laid = print && fit(module, new Map(print.own.pads.map((pad) => [pad.number, at(pad.at)])));
    if (!laid || laid.off > MISSES) { gap('radio/antenna', `${p.ref} ${p.value}: its pads do not fit the drawing of the ${module.name}${laid ? `, they are up to ${round(laid.off)} mm off` : ''}, so it is not known where its antenna is`); continue; }
    if (by === 'footprint') assumptions.push(`${p.ref} counts as an ${module.name}, by the name of its footprint. Its value, "${p.value}", does not say it.`);
    const [x1, y1, x2, y2] = module.area;
    const spots = Array.from({ length: SPOTS ** 2 }, (_, i) => laid.place([x1 + (((i % SPOTS) + 0.5) / SPOTS) * (x2 - x1), y1 + ((Math.floor(i / SPOTS) + 0.5) / SPOTS) * (y2 - y1)]));
    const own = copper.nets.flatMap((n) => n.pads).find((pad) => pad.ref === p.ref)?.part ?? drawn.find((d) => d.ref === p.ref)?.part ?? null;
    const under = copperUnder(map, spots, own);
    const most = Math.max(0, ...under.map((u) => u.share));
    const limit = `${percent(FAULT)} of the area is a fault, ${percent(WARNING)} a warning`;
    if (most > WARNING) {
      const counted = under.filter((u) => u.share > WARNING);
      add(most > FAULT ? 'fail' : 'warning', 'radio/copper-under-antenna', [p.ref], [...new Set(counted.flatMap((u) => u.nets.slice(0, 2)))].filter((n) => n !== 'copper without a net').sort(),
        `Copper lies under the antenna of ${p.ref}, ${module.name}: ${and(counted.map((u) => `${percent(u.share)} of its area on ${name(u.layer)} (${u.nets.slice(0, 2).join(', ')})`))}.`, limit,
        most > FAULT ? 'Copper this close detunes the antenna and takes up what it sends, so the range gets much shorter.' : 'Copper at the rim of the antenna can cost some range.',
        `Keep every layer free of copper there: add a rule area without tracks, vias and copper over the antenna end of ${p.ref}, and fill the areas again.`, `${module.basis}. ${THUMB}`);
    }
    // an area that was not filled in the file may cover it once it is
    if (most <= FAULT) {
      const empty = unfilled.filter((u) => spots.some((s) => isInside(u.polygon, s)));
      if (empty.length) gap('radio/copper-under-antenna', `${p.ref}: ${and([...new Set(empty.map((u) => `the area of ${u.net || 'no net'} on ${name(u.layer)}`))])} reaches under its antenna and is not filled in the board file. Press B in KiCad and save`);
    }
    const beyond = boardBeyond(shape, laid.place, module.area);
    if (beyond > INSIDE) {
      add('warning', 'radio/antenna-inside-board', [p.ref], [], `The antenna of ${p.ref} does not reach the edge: ${beyond >= 49 ? 'more than 49' : round(beyond)} mm of board follow beyond its end.`, `${INSIDE} mm`,
        'Board material and copper beside an antenna take up a part of what it sends.', `Move ${p.ref} so that its antenna end is at the edge or beyond it, or cut the board away around the antenna.`,
        `Espressif Hardware Design Guidelines, PCB Layout Design: place the antenna outside the board or its feed point close to the edge. ${THUMB}`);
    }
  }

  // ---- antennas and sockets on the board ----
  const prints = new Map(board.parts.map((p) => [p.ref, p.footprint]));
  for (const { part, feed } of antennasOf(b, prints)) {
    if (!feed) { gap('radio/antenna', `${part.ref} ${part.value}: it is not clear which net feeds this antenna`); continue; }
    const nets = pathOf(b, feed);
    paths.push({ antenna: part.ref, feed, nets });
    if (drawn.some((d) => d.ref === part.ref)) gap('radio/antenna', `${part.ref} is an antenna drawn on the board. Whether it is tuned, and how well it sends, needs a field simulation or a measurement`);
    // places that are not fitted count: they are what a later tuning needs
    if (!board.parts.some((p) => /^[RLC]\d/.test(p.ref) && p.pads.some((pad) => nets.includes(pad.net)))) {
      add('warning', 'radio/no-matching-place', [part.ref], [feed], `There is no place for matching parts between ${part.ref} and its chip.`, null, 'An antenna is hardly ever right the first time, and then nothing can be changed without a new board.',
        `Put three places for 0402 parts close to ${part.ref}: one in the line, and one to ground on each side of it.`, 'rule of design, from the board file');
    }
    const tracks = copper.nets.filter((n) => nets.includes(n.name)).flatMap((net) => net.tracks.map((t) => ({ ...t, net })));
    let [all, open] = [0, 0];
    for (const t of tracks) {
      const next = [t.layer - 1, t.layer + 1].filter((i) => i >= 0 && i < copper.layers.length);
      const long = Math.hypot(t.b[0] - t.a[0], t.b[1] - t.a[1]);
      const steps = Math.max(1, Math.ceil(long / 0.1));
      for (let i = 0; i < steps; i++) {
        const p = [0, 1].map((k) => t.a[k] + ((i + 0.5) / steps) * (t.b[k] - t.a[k]));
        // round its own pads and vias the ground has a hole, as it should
        if (map.at(t.layer, p, (c) => c.net === t.net.name && c.kind === 'pad').length || t.net.vias.some((v) => Math.hypot(v.at[0] - p[0], v.at[1] - p[1]) < v.radius + PLACE)) continue;
        all += long / steps;
        if (!next.some((layer) => map.at(layer, p, (c) => c.kind === 'area' && isGround(c.net)).length)) open += long / steps;
      }
    }
    const empty = unfilled.some((u) => isGround(u.net));
    if (open > all / 2 && open > 1 && empty) gap('radio/no-plane-under-track', `${and(nets)}: the ground areas of this board are not filled in the board file. Press B in KiCad and save`);
    else if (open > all / 2 && open > 1) {
      add('warning', 'radio/no-plane-under-track', [part.ref], nets.filter((n) => tracks.some((t) => t.net.name === n)).sort(), `The track to ${part.ref} has no ground on the next copper layer along ${round(open)} of ${round(all)} mm.`, 'half of its length',
        'Without ground close below it, the track has a much higher impedance, and works as an antenna itself.', 'Fill the layer below the whole track with ground, and join it to the ground above with vias.', `Espressif Hardware Design Guidelines, PCB Layout Design: the ground on the layer next to a radio track has to be complete. ${THUMB}`);
    }
  }
  return { findings, notChecked, assumptions, paths };
}
