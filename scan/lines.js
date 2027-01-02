// Fast tracks: impedance, length, pairs and the plane below them. Judged by what a wrong impedance does to the signal, not by the ohms:
// a short track may have any. Which nets are fast is said in the settings, or guessed from their names.
import { Way, piecesOf, slotsUnder } from '../viewer/src/lines/along.js';
import { chain, line, reflected, scattering } from '../viewer/src/lines/chain.js';
import { Impedances, statedStack, usualStacks, viaIn } from '../viewer/src/lines/stacks.js';
import { writeTouchstone } from '../viewer/src/lines/touchstone.js';
import { isRail } from './parts.js';

const WARNING = 0.5; // dB of power that comes back instead of getting through. Both are rules of thumb of this project
const FAULT = 1;
const DETOUR = 10; // mm: further than this the current in the plane should not have to go round a slot
const DIFFERS = 0.1; // between the settings and the board file
const THUMB = 'The limit is a rule of thumb of this project';
/** What nets are called -> ohms between the two, GHz up to which they matter, mm that the two may differ. The lengths are rules of thumb of this project */
const PAIRS = [
  [/PCIE|REFCLK|SATA/i, { kind: 'PCI Express', ohms: 85, ghz: 2.5, differ: 0.5 }],
  [/HDMI|TMDS/i, { kind: 'HDMI', ohms: 100, ghz: 1.5, differ: 1 }],
  [/USB.*[TR]X|(^|[^A-Z])SS_?[TR]X/i, { kind: 'USB 3', ohms: 90, ghz: 2.5, differ: 0.5 }],
  [/USB|(^|[^A-Z])D(\+|-|_?[PNM])\d?$/i, { kind: 'USB 2', ohms: 90, ghz: 0.24, differ: 3.8 }],
  [/MDI|TRD\d|ETH|LAN|PHY/i, { kind: 'Ethernet', ohms: 100, ghz: 0.125, differ: 2 }],
];
const MOBILE = /SIM[789]\d\d|\bA76\d\d|\bM95\b|\bEC2\d|GSM|LTE/i;
const LONG_WAVES = /SX12\d|RFM\d\d|\bRA-0\d|LORA/i;
const SATELLITE = /GPS|GNSS|\bNEO-|\bL76|\bMAX-M/i;

const round = (v) => Number(v.toPrecision(3));
const mm = (v) => Number(v.toFixed(2));
const ohms = ([least, most]) => (Math.round(least) === Math.round(most) ? `${Math.round(least)} ohm` : `${Math.round(least)} to ${Math.round(most)} ohm`);
const lastOf = (net) => net.replace(/^.*\//, '');
class Unknown extends Error {}
/** A name for a file. Two nets on different sheets may be called alike */
const fileOf = (names, files) => { const name = names.map(lastOf).join('_').replace(/[^\w+-]/g, '_'); let n = 1; while (files.has(`${name}${n > 1 ? `-${n}` : ''}.s2p`)) n += 1; return `${name}${n > 1 ? `-${n}` : ''}.s2p`; };

/** The other half of a pair, by its name: USB_D+ and USB_D-, HDMI_TX1P and HDMI_TX1N, DP_CON and DM_CON */
export function mateOf(net, names) {
  const tries = [[/\+(?=[^+]*$)/, ['-']], [/P(?=\d?(_[A-Z\d]+)*$)/, ['N', 'M']]].flatMap(([end, others]) => (end.test(net) ? others.map((x) => net.replace(end, x)) : []));
  return tries.find((name) => name !== net && names.has(name)) ?? null;
}

/** The stack-up to count with. said: `stackup` of the settings -> { stated: stack or null, cases: [stack], notes, wrong: [what differs] } */
function stackOf(file, said) {
  const own = statedStack(file);
  if (!said) {
    if (own) return { stated: own, cases: [own], wrong: [], notes: [`Impedances count for the stack-up in the board file: ${own.gaps.map((g) => `${round(g.thickness)} mm of ${round(g.er)}`).join(', ')}. KiCad fills in such figures by itself, so compare them with what the board maker says.`] };
    return { stated: null, cases: usualStacks(file.layers.length, file.board ?? 1.6), wrong: [], notes: [] };
  }
  if (said.gaps_mm.length !== file.layers.length - 1) throw new Unknown(`the settings give ${said.gaps_mm.length} gaps between copper layers, and this board has ${file.layers.length - 1}`);
  const gaps = said.gaps_mm.map((thickness, i) => ({ thickness, er: said.er[i], loss: said.loss?.[i] ?? 0.02 }));
  const wrong = file.gaps.flatMap((g, i) => [['thickness', 'mm'], ['er', 'as constant of the material']].filter(([key]) => g[key] && Math.abs(g[key] / gaps[i][key] - 1) > DIFFERS).map(([key, unit]) => `${file.layers[i].name} to ${file.layers[i + 1].name}: ${round(gaps[i][key])} in the settings and ${round(g[key])} in the board file, ${unit}`));
  const stated = { ...(own ?? usualStacks(file.layers.length, file.board ?? 1.6)[0]), layers: file.layers, name: 'the stack-up of the settings', gaps };
  return { stated, cases: [stated], wrong, notes: [`Impedances count for the stack-up in the settings (${said.source}): ${gaps.map((g) => `${round(g.thickness)} mm of ${round(g.er)}`).join(', ')}.`] };
}

/** The strongest reflection of a row of pieces up to `ghz` -> dB */
const worst = (row, target, [low, high]) => Math.max(...Array.from({ length: 12 }, (_, i) => low + ((high - low) * i) / 11).map((ghz) => reflected(scattering(chain(...row.map((r) => line(r, r.long, ghz * 1e9))), target).s11)));
const classOf = (db) => (db >= FAULT ? 2 : db >= WARNING ? 1 : 0);

/**
 * board, b, copper, map, unfilled, paths: as in radio.js. stack: from readStackup(). settings: stackup, matched and radio of readSettings()
 * -> { findings, notChecked, assumptions, lines: [what was found for each net], files: Map(name -> text of a Touchstone file) }
 */
export function lineChecks({ board, b, copper, map, unfilled, paths, stack: file, settings = {} }) {
  const { stackup: said = null, matched = [], radio = [] } = settings;
  const [findings, notChecked, assumptions, lines, files] = [[], [], [], [], new Map()];
  const parts = new Map(board.parts.map((p) => [p.ref, p]));
  const nets = new Map(copper.nets.map((n) => [n.name, n]));
  const drawn = new Set(copper.nets.filter((n) => n.tracks.length).map((n) => n.name));
  const gap = (check, why, important = false) => notChecked.push({ check, why, important });
  const add = (result, rule, refs, own, at, found, limit, why, fix, basis) => findings.push({
    rule, result, severity: result === 'fail' ? 'high' : 'medium', parts: [...new Set(refs)].sort(), nets: [...own].sort(), found, limit, why, fix, basis, image: null, count: 1,
    places: at ? [{ x_mm: at[0], y_mm: at[1], what: `on ${own[0]}` }] : refs.map((ref) => parts.get(ref)).filter(Boolean).map((p) => ({ x_mm: p.at[0], y_mm: p.at[1], what: `${p.ref} ${p.value}`, ref: p.ref })),
  });

  // ---- which nets ----
  const tasks = [];
  const known = (list, where) => { const none = list.filter((n) => !nets.has(n)); if (none.length) gap(`settings/${where}`, `there is no net ${none.join(', ')} on this board`, true); return !none.length; };
  for (const m of matched) {
    if (!known(m.nets, 'matched')) continue;
    const guess = PAIRS.find(([name]) => name.test(m.nets[0]))?.[1];
    if (m.nets.length === 2) tasks.push({ pair: m.nets, kind: 'pair', ohms: m.ohms, ghz: [0, m.ghz ?? guess?.ghz ?? 1], differ: m.max_difference_mm, said: true });
    else tasks.push({ group: m.nets, ohms: m.ohms, ghz: [0, m.ghz ?? 1], differ: m.max_difference_mm, said: true });
  }
  const chipOf = (list) => list.flatMap((net) => b.at(net)).filter((p) => !['resistor', 'capacitor', 'inductor'].includes(p.kind)).map((p) => p.id).join(' ');
  for (const r of radio) {
    if (r.net === undefined) { gap('radio/antenna', `${r.antenna}: its match and efficiency need a field simulation, which is not here yet`, true); continue; }
    if (!known([r.net], 'radio')) continue;
    tasks.push({ path: paths.find((p) => p.nets.includes(r.net))?.nets ?? [r.net], ohms: r.ohms, ghz: r.ghz, said: true });
  }
  for (const { nets: path, antenna } of paths) {
    if (tasks.some((t) => t.path?.some((n) => path.includes(n)))) continue;
    const chips = `${chipOf(path)} ${parts.get(antenna)?.value ?? ''}`;
    const ghz = MOBILE.test(chips) ? [0.82, 1.99] : LONG_WAVES.test(chips) ? [0.86, 0.93] : SATELLITE.test(chips) ? [1.56, 1.61] : [2.4, 2.48];
    tasks.push({ path, ohms: 50, ghz, said: false });
    if (path.some((n) => drawn.has(n))) assumptions.push(`${path.filter((n) => drawn.has(n)).join(', ')}: taken as a radio track for 50 ohm at ${ghz.join(' to ')} GHz, because it leads to ${antenna}. Say it under "radio" in the settings if that is wrong.`);
  }
  const guessed = new Map();
  for (const net of drawn) {
    const mate = mateOf(net, drawn);
    const kind = mate && !/SBUS/i.test(net) && PAIRS.find(([name]) => name.test(lastOf(net)) || name.test(net))?.[1];
    if (!kind || matched.some((m) => m.nets.includes(net) || m.nets.includes(mate))) continue;
    tasks.push({ pair: [net, mate], ...kind, ghz: [0, kind.ghz], said: false });
    guessed.set(kind, [...(guessed.get(kind) ?? []), `${net} and ${lastOf(mate)}`]);
  }
  for (const [kind, list] of guessed) assumptions.push(`Taken as ${kind.kind} by their names, so as pairs for ${kind.ohms} ohm: ${list.join('; ')}.`);
  if (!tasks.length) return { findings, notChecked, assumptions, lines, files };

  // ---- the stack-up ----
  let stack;
  try { stack = stackOf(file, said); } catch (error) {
    if (!(error instanceof Unknown)) throw error;
    gap('settings/stackup', error.message, true);
    stack = stackOf(file, null);
  }
  assumptions.push(...stack.notes);
  if (stack.wrong.length) add('fail', 'lines/stackup-differs', [], [], null, `The settings and the board file do not agree about the layers. ${stack.wrong.join('; ')}.`, '10 %', 'Every impedance was calculated for the settings, and the board may be ordered with the other.', 'Ask the board maker which is right, and write the same into both.', 'the board file and the settings');
  const impedances = new Impedances();
  const planes = { map, isPlane: isRail };
  const emptyOn = new Set(unfilled.filter((u) => isRail(u.net)).map((u) => u.layer));
  const ways = new Map();
  const wayOf = (net) => { if (!ways.has(net)) ways.set(net, new Way(nets.get(net), viaIn(stack.cases.at(-1)))); return ways.get(net); };

  /** pieces of a line -> what it does to the signal, in each stack-up that is possible */
  const judge = (pieces, task, names) => {
    const total = pieces.reduce((sum, p) => sum + p.long, 0);
    const cases = stack.cases.map((s) => {
      const row = pieces.map((p) => ({ ...impedances.of(s, p, Boolean(task.pair), task.ghz[1]), long: p.long, piece: p }));
      const good = row.filter((r) => !r.why);
      const open = total - good.reduce((sum, r) => sum + r.long, 0);
      if (!good.length) return { s, why: row[0].why, open };
      const main = good.filter((r) => r.long >= Math.min(1, 0.1 * total)).map((r) => r.ohms);
      // the piece that is furthest off, for its length
      const off = good.reduce((a, r) => (Math.abs(Math.log(r.ohms / task.ohms)) * r.long > Math.abs(Math.log(a.ohms / task.ohms)) * a.long ? r : a));
      return { s, row: good, open, off, ohms: [Math.min(...main), Math.max(...main)], db: worst(good, task.ohms, task.ghz) };
    });
    const bad = cases.find((c) => c.why);
    if (bad) { gap('lines/impedance', `${names.join(' and ')}: ${bad.why}`, task.said || task.ghz[1] >= 1); return {}; }
    const [first] = cases;
    // a rest without any ground cannot be calculated. It counts only if it is a part that matters
    if (first.open > 0.2 * total) gap('lines/impedance', `${names.join(' and ')}: ${mm(first.open)} of ${mm(total)} mm have no ground near them, so they have no impedance of their own`, task.said || task.ghz[1] >= 1);
    const classes = new Set(cases.map((c) => classOf(c.db)));
    const range = [Math.min(...cases.map((c) => c.ohms[0])), Math.max(...cases.map((c) => c.ohms[1]))];
    const db = Math.max(...cases.map((c) => c.db));
    const each = () => cases.map((c) => `${ohms(c.ohms)}, ${round(c.db)} dB lost, with ${c.s.name}`).join('; ');
    if (classes.size > 1) gap('lines/impedance', `${names.join(' and ')} should have ${task.ohms} ohm, and whether it is good enough depends on the layers of the board, which the file does not state: ${each()}. Enter them in KiCad's board setup, or under "stackup" in the settings`, task.said || task.ghz[1] >= 1);
    else if (db >= WARNING) {
      const { off } = cases.reduce((a, c) => (c.db > a.db ? c : a));
      add(db >= FAULT && task.said ? 'fail' : 'warning', 'lines/impedance', [], names, off.piece.at, `${names.join(' and ')} should have ${task.ohms} ohm, and ${mm(off.long)} of ${mm(total)} mm have ${Math.round(off.ohms)} ohm, on ${copper.layers[off.piece.layer].name}.`, `${WARNING} dB is a warning, ${FAULT} dB a fault`,
        `At up to ${task.ghz[1]} GHz, ${round(db)} dB of the power comes back instead of getting through.`, off.ohms > task.ohms ? (off.piece.up === null && off.piece.down === null ? 'Lay a plane of ground under this piece, or move it to a layer beside one.' : 'Make the track wider there, or the distance to the plane below it smaller.') : 'Make the track narrower there, or the distance to the plane below it larger.', `2D field calculation for ${stack.stated ? stack.stated.name : 'every usual stack-up'}, within 2 % of known formulas. ${THUMB}`);
    }
    if (stack.stated && first.row) files.set(fileOf(names, files), writeTouchstone(Array.from({ length: 201 }, (_, i) => { const hz = Math.max(1e6, (i / 200) * Math.max(3, 2 * task.ghz[1]) * 1e9); return { hz, ...scattering(chain(...first.row.map((r) => line(r, r.long, hz))), task.ohms) }; }), task.ohms, [`${names.join(', ')}: calculated by boardscan from its tracks alone, ${mm(total - first.open)} mm`, `with ${stack.stated.name}. Pads, vias, bends and matching parts are not in it. Not measured.`]));
    return { ohms: range.map(round), reflected_db: round(db), stack: stack.stated ? 'stated' : 'usual ones' };
  };
  const slots = (list, names) => {
    const found = list.flatMap(({ way, net }) => slotsUnder(way, net, planes)).filter((f) => f.round === null || f.round > DETOUR);
    if (!found.length) return;
    if (found.some((f) => emptyOn.has(f.layer))) { gap('lines/plane-gap', `${names.join(' and ')}: an area on ${copper.layers[found[0].layer].name} is not filled in the board file. Press B in KiCad and save`); return; }
    const most = found.reduce((a, f) => (f.long > a.long ? f : a));
    add('warning', 'lines/plane-gap', [], names, most.at, `${names.join(' and ')} ${names.length > 1 ? 'cross' : 'crosses'} a slot of ${mm(most.long)} mm in the plane on ${copper.layers[most.layer].name}.`, `${DETOUR} mm for the way round it`, `The current that flows back below the track has to go round the slot${most.round === null ? '' : `, over about ${Math.round(most.round)} mm`}. That loop sends and picks up interference.`,
      'Close the slot below the track, or lead the track round it.', `rule of design, from the board file. ${THUMB}`);
  };

  // ---- one after another ----
  let vias = 0;
  for (const task of tasks) {
    if (task.path) {
      const names = task.path.filter((n) => drawn.has(n));
      const steps = names.map((name) => ({ net: nets.get(name), way: wayOf(name).longest() }));
      const lost = names.filter((_, i) => !steps[i].way);
      if (lost.length) gap('lines/impedance', `${lost.join(', ')}: no track leads from one part to another, perhaps because an area does`, true);
      const good = steps.filter((s) => s.way?.steps.length);
      if (!good.length) continue;
      const pieces = good.flatMap(({ way, net }) => piecesOf(way, net, planes));
      vias += good.reduce((sum, s) => sum + s.way.vias, 0);
      lines.push({ nets: names, length_mm: mm(good.reduce((sum, s) => sum + s.way.long, 0)), target_ohms: task.ohms, ...judge(pieces, task, names) });
      slots(good, names);
      continue;
    }
    if (task.pair) {
      const [p, n] = task.pair;
      const [one, two] = [wayOf(p), wayOf(n)];
      const way = one.longest();
      const alike = (x, y) => x === y || (parts.get(x)?.value === parts.get(y)?.value && parts.get(x)?.footprint === parts.get(y)?.footprint);
      const other = way && two.parts.flatMap((from) => two.parts.filter((to) => to !== from && alike(from, way.from) && alike(to, way.to)).map((to) => ({ from, to, exact: (from === way.from) + (to === way.to) }))).sort((x, y) => y.exact - x.exact).map(({ from, to }) => ({ from, to, ...two.between(from, to) })).find((w) => w.long !== undefined);
      if (!way?.steps.length || !other) { gap('lines/pair-length', `${p} and ${n}: ${!way?.steps.length ? 'no track leads from one part to another' : `the two do not lead to the same parts, such as from ${way.from} to ${way.to}`}`, task.said); if (!way?.steps.length) continue; }
      const net = nets.get(p);
      const pieces = piecesOf(way, net, { ...planes, partner: n });
      vias += way.vias;
      const differ = other ? Math.abs(way.long - other.long) : null;
      const bare = pieces.filter((x) => x.up === null && x.down === null).reduce((sum, x) => sum + x.long, 0);
      const found = { nets: [p, n], from: way.from, to: way.to, length_mm: mm(way.long), all_tracks_mm: mm(one.copper), ...(other ? { other_mm: mm(other.long), difference_mm: mm(differ) } : {}) };
      if (task.differ !== undefined && differ !== null && differ > task.differ) {
        add(task.said ? 'fail' : 'warning', 'lines/pair-length', [way.from, way.to], [p, n], null, `${p} is ${mm(way.long)} mm long from ${way.from} to ${way.to}, and ${lastOf(n)} ${mm(other.long)} mm: a difference of ${mm(differ)} mm.`, `${task.differ} mm`,
          `The two halves of the signal then arrive at different times.${task.kind === 'USB 2' ? ' At 480 Mbit/s that counts. At 12 Mbit/s, which most microcontrollers use, it does little.' : ''}`, `Add a small detour to ${way.long < other.long ? p : n}, close to where the difference arises.`, task.said ? 'the settings' : THUMB);
      }
      if (task.ohms !== undefined) {
        Object.assign(found, { target_ohms: task.ohms }, judge(pieces, task, [p, n]));
        const total = pieces.reduce((sum, x) => sum + x.long, 0);
        // between the transformer of a network socket and the cable there should be no plane
        const cable = task.kind === 'Ethernet' && ![way.from, way.to].some((ref) => /^(U|IC)\d/.test(ref));
        if (bare > total / 2 && bare > 5 && !cable) {
          if (emptyOn.size) gap('lines/plane-missing', `${p} and ${n}: areas of this board are not filled in the board file. Press B in KiCad and save`);
          else add('warning', 'lines/plane-missing', [], [p, n], pieces.find((x) => x.up === null && x.down === null).at, `${p} and ${lastOf(n)} have no plane above or below them along ${mm(bare)} of ${mm(total)} mm.`, 'half of the length', 'The pair then has a higher impedance, and sends and picks up more interference.', 'Fill the layer below the pair with ground.', `rule of design, from the board file. ${THUMB}`);
        }
      }
      slots([{ way, net }], [p, n]);
      lines.push(found);
      continue;
    }
    // a group, such as the data lines of a memory: only its lengths, and the impedance of each if it is asked for
    const list = task.group.map((name) => ({ name, net: nets.get(name), way: wayOf(name).longest() }));
    const lost = list.filter((l) => !l.way?.steps.length);
    if (lost.length) { gap('lines/pair-length', `${lost.map((l) => l.name).join(', ')}: no track leads from one part to another`, true); if (lost.length === list.length) continue; }
    const good = list.filter((l) => l.way?.steps.length).sort((x, y) => x.way.long - y.way.long);
    const [short, long] = [good[0], good.at(-1)];
    const differ = long.way.long - short.way.long;
    if (task.differ !== undefined && differ > task.differ) add('fail', 'lines/pair-length', [], [short.name, long.name], null, `${short.name} is ${mm(short.way.long)} mm long and ${long.name} ${mm(long.way.long)} mm: a difference of ${mm(differ)} mm.`, `${task.differ} mm`, 'The signals of this group then arrive at different times.', `Add a detour to ${short.name}, or shorten ${long.name}.`, 'the settings');
    for (const { name, net, way } of good) { vias += way.vias; lines.push({ nets: [name], from: way.from, to: way.to, length_mm: mm(way.long), ...(task.ohms === undefined ? {} : { target_ohms: task.ohms, ...judge(piecesOf(way, net, planes), task, [name]) }) }); }
  }
  if (!stack.stated && lines.some((l) => l.ohms)) assumptions.push(`The board file does not state ${file.missing.join(', ')}. So impedances were calculated for ${stack.cases.length > 1 ? `${stack.cases.length} usual stack-ups: ${stack.cases.map((s) => s.name).join(', ')}` : 'a usual one'}. These are usual figures that no maker has confirmed.`);
  gap('lines/details', `pads, bends${vias ? `, ${vias} vias` : ' and vias'}, side branches and parts on the fast tracks, and crosstalk between them, are not in the calculated impedances`);
  return { findings, notChecked, assumptions, lines, files };
}
