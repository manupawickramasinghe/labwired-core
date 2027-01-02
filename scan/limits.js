// Each part against its limits, over a whole run. No program is needed: the circuit runs alone, its supplies are on, the loads of the
// settings are plugged in, and every output of the chip that switches something goes on and off once. A relay lets go then, and a
// coil without a diode shows what it does.
import { readFileSync } from 'node:fs';
import { CopperCircuit } from '../viewer/src/copper-circuit.js';
import { NO_CHIP } from '../viewer/src/chips.js';
import { connectCircuit, number, readCircuit } from '../viewer/src/circuit.js';
import { circuitFromBoard, isPlug } from '../viewer/src/kicad-parts.js';
import { readBoard } from '../viewer/src/kicad.js';
import { Machine } from '../viewer/src/machine.js';
import { idle } from '../viewer/src/no-chip.js';
import { loadsOf, pinLoads, ratedVolts } from '../viewer/src/part-limits.js';
import { Currents, Stress, coilNodes } from '../viewer/src/stress.js';
import { suppliesOf } from '../viewer/src/supplies.js';
import { withUnit } from '../viewer/src/waves.js';
import { engine } from './circuit.js';
import { routeOf } from './loads.js';
import { Parts, isRail } from './parts.js';

const STEP = 20e-6; // s
const ON = 0.04; // s that an output is on, and off again before the next: two periods of mains
const PIN_OHMS = 30; // of an output, as in the ESP32-C3 datasheet
const PIN_LEAK = 1e7; // ohm
const MOST_OUTPUTS = 24;
const PERIOD = 0.02; // s, for averages
const HOLDS = 1e6; // ohm

/** ESP32-C3 Series Datasheet v2.5, Table 5-6: "ATTEN3, effective measurement range of 0 ~ 2500" mV. Its converter 1 is on GPIO0 to GPIO4 */
const READS = { most: 2.5, pins: /^GPIO[0-4]$/, basis: 'ESP32-C3 Series Datasheet v2.5, Table 5-6: 0 to 2500 mV at its highest setting' };
const AT_RAIL = 0.03; // V: an output this near to its supply is at its end
const CUT = 0.02; // of the time

const plain = (value, unit) => withUnit(value, unit).replace(/(\.\d*?)0+(?= )/, '$1').replace(/\.(?= )/, '');
const and = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join(''));
const key = (node) => (/^(0|gnd|ground)$/i.test(node) ? '0' : node.toLowerCase());
const FIX = { V: 'Keep the voltage away from it, or use a part for more volts.', A: 'Limit the current, or use a part for more.', W: 'Use a larger part, or change the circuit so that it takes less.' };
const KIND = { V: 'voltage', A: 'current', W: 'power' };

/** Why a part has no limits, in words that fit a list of parts */
const WHY = [[/not simulated/, 'not simulated'], [/no datasheet/, 'no figures from a datasheet here'], [/how many volts/, 'the board does not say how many volts it can take'], [/how many amperes/, 'the board does not say how many amperes it can take']];

/** A capacitor often has its volts in its description only. Volts of alternating current are for the peak that goes with them */
function withRating({ ref, value, fields = {} }) {
  if (!/^C\d/i.test(ref) || ratedVolts(value) !== null) return { value };
  const text = fields.Description ?? '';
  const volts = ratedVolts(text);
  if (volts === null) return { value };
  const mains = /\d\s*VAC/i.test(text); // made for mains: then being on mains is as it should be
  return { value: `${value} ${mains ? Math.round(volts * Math.SQRT2) : volts}V`, mains, said: `Its description on the board, "${text.length > 60 ? `${text.slice(0, 57)}...` : text}"` };
}

/** The nets on pins of the chip that switch a transistor or an LED -> [net] */
export function outputsOf(b) {
  const found = [];
  for (const chip of b.of('chip')) {
    for (const net of new Set(chip.pads.map((p) => p.net))) {
      if (!net || isRail(net) || /^unconnected-/.test(net)) continue;
      const near = [...b.reach(net, (p) => p.kind === 'resistor' && !(p.value > HOLDS))].filter((n) => !isRail(n));
      if (near.some((n) => b.at(n).some((p) => (['mosfet', 'bipolar'].includes(p.kind) && p.gate === n) || p.kind === 'led'))) found.push(net);
    }
  }
  return [...new Set(found)];
}

/** The nodes that a node reaches through resistors, and capacitors if wanted, without going on from a rail */
function along(elements, from, letters) {
  const found = new Set([key(from)]);
  for (const now of found) {
    if (now === '0') continue;
    for (const [name, a, b] of elements.values()) if (letters.test(name)) for (const [x, y] of [[a, b], [b, a]]) if (key(x) === now && key(y) !== '0') found.add(key(y));
  }
  return found;
}
/** Amplifiers with feedback, which should follow their input: [{ ref, out, high, low }]. One without feedback is a comparator */
const amplifiersIn = (elements, owners) => [...elements.values()].filter((e) => /^X/i.test(e[0]) && e.length === 7).map(([name, , minus, high, low, out]) => ({ ref: owners[name.toLowerCase()], minus, high, low, out })).filter((a) => along(elements, a.minus, /^[RC]/i).has(key(a.out)));

/** What is plugged in, as lines of a circuit */
export function pluggedIn(b, loads, nodes) {
  const [lines, failed, fed] = [[], [], new Set()];
  loads.forEach((load, i) => {
    let route;
    try { route = routeOf(b, load); } catch (error) { failed.push(`${load.amps} A from ${load.from} to ${load.to}: ${error.message}`); return; }
    const [from, to, source] = [load.from, load.to, route.steps[0].net].map((net) => nodes[net]);
    const volts = load.volts_ac ? `SIN(0 ${(load.volts_ac * Math.SQRT2).toFixed(3)} 50)` : load.volts_dc;
    const made = b.all.find((p) => p.ref === route.steps[0].from)?.kind !== 'plug';
    if (!made && !fed.has(source)) { lines.push(`Vplugged_${i} ${source} ${to} ${volts}`); fed.add(source); }
    lines.push(`Rload_${i} ${from} ${to} ${(load.volts_ac ?? load.volts_dc) / load.amps}`);
    if (to !== '0') lines.push(`Rearth_${i} ${to} 0 1meg`); // mains has a way to earth
  });
  return { lines, failed };
}

/** Reads one value out of each sample of the run, or null if the simulator does not show it */
function readerOf(load, place, currents) {
  const volt = (node) => { const i = key(node) === '0' ? -1 : place.get(`board.v(${key(node)})`); return i === undefined ? null : (v) => (i === -1 ? 0 : v[i]); };
  const across = ([a, b]) => { const [x, y] = [volt(a), volt(b)]; return x && y && ((v) => x(v) - y(v)); };
  if (load.heat) return null;
  if (load.of) { const [name, a, b] = load.of; const [u, i] = [across([a, b]), currents.into(name, key(a), 1)]; return u && i && ((v) => Math.abs(u(v) * i())); }
  if (load.ohms) { const u = across(load.across); return u && ((v) => u(v) ** 2 / load.ohms); }
  if (load.into) { const [name, node, count] = load.into; const i = currents.into(name, key(node), count); return i && (() => Math.abs(i())); }
  return load.across ? across(load.across) : null;
}

/**
 * text: of the board file. loads: from readSettings(). marks: from markedPads()
 * -> { findings, notChecked, assumptions } as in kicad.js, with checked: [{ ref, what, limit, found, unit, percent, source }], the fullest first
 */
export async function limitChecks(text, { loads = [], marks } = {}) {
  const [findings, notChecked, assumptions] = [[], [], []];
  const gap = (why, important = true) => notChecked.push({ check: 'part-limits', why, important });
  const done = (more = {}) => ({ findings, notChecked, assumptions, checked: [], ...more });
  const WasmSimulator = await engine();
  if (!WasmSimulator) { gap('the simulator is not built yet. Run "npm run fetch-engine" in the folder viewer'); return done(); }

  // ---- the circuit ----
  const read = readBoard(text);
  const b = new Parts(read, marks);
  const made = circuitFromBoard(read, { chip: false });
  // a part that belongs to the other of two chips is not on the board
  const gone = new Set(made.left.filter((l) => !l.fitted).map((l) => l.ref));
  const lines = made.text.split('\n').filter((l) => !b.absent.has(made.owners[l.split(' ')[0].toLowerCase()]) && l !== '.end');
  const plugged = pluggedIn(b, loads, made.nodes);
  for (const why of plugged.failed) gap(`${why}. So this load is not plugged in`);
  const supplies = suppliesOf(read, { ...made, text: lines.join('\n') }, plugged.lines.join('\n'));
  if (supplies.no_ground) { gap('no net of this board is called GND or the like, so the circuit cannot be calculated'); return done(); }
  const used = new Set([...lines, ...supplies.lines, ...plugged.lines].filter((l) => /^[a-z]/i.test(l)).flatMap((l) => l.split(/\s+/).slice(1).map(key)));
  const outputs = outputsOf(b).filter((net) => used.has(key(made.nodes[net] ?? '')));
  const driven = outputs.slice(0, MOST_OUTPUTS);
  if (outputs.length > driven.length) gap(`only ${MOST_OUTPUTS} of ${outputs.length} outputs were switched`);
  const chipVolts = 3.3;
  const at = (i) => PERIOD + 2 * ON * i; // when output i goes on
  const pulses = driven.flatMap((net, i) => {
    const [on, off] = [at(i), at(i) + ON];
    return [`Vpin_${i} pin_${i}_out 0 PWL(0 0 ${on} 0 ${on + 1e-5} ${chipVolts} ${off} ${chipVolts} ${off + 1e-5} 0)`, `Rpin_${i} pin_${i}_out ${made.nodes[net]} ${PIN_OHMS}`];
  });
  // an open pin takes a little current, so that the leakage of a diode does not lift it to a voltage that is not there
  const open = [...new Set(b.of('chip').flatMap((c) => c.pads.map((p) => p.net)))].filter((net) => net && !isRail(net) && !driven.includes(net) && used.has(key(made.nodes[net] ?? '')));
  const pulls = open.map((net, i) => `Ropen_${i} ${made.nodes[net]} 0 ${PIN_LEAK}`);
  const seconds = at(driven.length) + PERIOD;
  const circuit = [...lines, ...supplies.lines, ...plugged.lines, ...pulses, ...pulls, `.tran ${STEP}`, '.end'].join('\n');
  if (!lines.some((l) => /^[a-z]/i.test(l))) { gap('no part of this board can be simulated'); return done(); }

  // ---- what to watch ----
  const { elements } = readCircuit(circuit, NO_CHIP);
  let machine;
  try {
    const { system } = connectCircuit(circuit, { fallback: NO_CHIP });
    machine = new Machine(WasmSimulator, { system, ...idle(readFileSync(new URL(`../configs/chips/${NO_CHIP.file}.yaml`, import.meta.url), 'utf8')) }, []);
  } catch (error) {
    gap(`the circuit could not be started: ${error.message ?? error}`);
    return done();
  }
  try {
    const channels = machine.waveforms.map((name) => name.toLowerCase());
    const place = new Map(channels.map((name, i) => [name, i]));
    const copper = new CopperCircuit(circuit, { nodes: {}, owners: {}, chip: null }, []);
    copper.follow(channels);
    const currents = new Currents(copper);
    const stress = new Stress({ step: STEP, currents });
    const coils = coilNodes(elements, { number, ownerOf: (name) => made.owners[name.toLowerCase()] ?? name });
    const without = new Map(); // why -> [ref]
    const lacks = (ref, why) => without.set(why, [...(without.get(why) ?? []), ref]);
    const watch = (ref, load) => {
      const reads = readerOf(load, place, currents);
      if (!reads) { lacks(ref, `${load.what} cannot be read from this run`); return; }
      stress.watch({ ...load, ref, read: reads, keep: !load.mean, period: PERIOD, margin: 1e-3 * Math.max(load.high ?? 0, 0.1) });
    };
    const chips = new Set(b.of('chip').map((c) => c.ref));
    const amplifiers = amplifiersIn(elements, made.owners);
    // what gives a voltage that somebody wants to measure: amplifiers, and the output of a current sensor
    const measured = [...amplifiers.map((a) => a.out), ...[...elements.values()].filter(([name]) => /^RU.*_OUT$/i.test(name)).map((e) => e[2])];
    let pinOf = new Map();
    try { pinOf = circuitFromBoard(read).wired; } catch { /* a chip that cannot be simulated: then its pins are not known */ }
    for (const part of read.parts) {
      if (!part.ref || b.absent.has(part.ref) || (gone.has(part.ref) && !chips.has(part.ref)) || isPlug(part.ref) || !part.pads.some((p) => p.net) || /^(TP|H|MH|FID|SW)\d*$/i.test(part.ref)) continue;
      if (chips.has(part.ref)) {
        if (!/ESP32-?C3/i.test(`${part.value} ${part.fields.MPN ?? ''}`)) { lacks(part.ref, 'what its pins can take is not known here'); continue; }
        const pins = [...new Set(part.pads.map((p) => p.net))].filter((net) => net && made.nodes[net] !== '0' && used.has(key(made.nodes[net] ?? '')) && !/^(\/?VBUS|\+?5V)$/i.test(net));
        for (const net of pins) {
          if (!READS.pins.test(pinOf.get(net) ?? '')) continue;
          const near = along(elements, made.nodes[net], /^R/i);
          if (measured.some((node) => near.has(key(node)))) watch(part.ref, { id: 'converter', unit: 'V', what: `voltage to measure on ${net}`, across: [made.nodes[net], '0'], high: READS.most, low: null, derate: null, source: READS.basis, line: null });
        }
        for (const load of pinLoads(pins.map((net) => [made.nodes[net], `voltage on ${net}`]))) watch(part.ref, load);
        continue;
      }
      const own = (made.made.get(part.ref) ?? []).map((name) => elements.get(name.toLowerCase())).filter(Boolean);
      const { value, said, mains } = withRating(part);
      const { loads: limits, why, partly } = loadsOf({ ...part, value, id: `${part.value} ${part.fields.MPN ?? ''}` }, own, number);
      if (why) lacks(part.ref, WHY.find(([is]) => is.test(why))?.[1] ?? why);
      for (const load of limits) watch(part.ref, { ...load, ...(said ? { source: said } : {}), ...(mains ? { derate: null } : {}) });
      if (partly.length) lacks(part.ref, `${and(partly)} not looked up`);
    }

    // ---- the run ----
    const ends = amplifiers.map((a) => ({ ...a, at: [a.out, a.high, a.low].map((node) => (key(node) === '0' ? -1 : place.get(`board.v(${key(node)})`))), cut: 0, steps: 0 })).filter((a) => a.at.every((i) => i !== undefined));
    const nodeRange = new Map(b.of('mosfet').map((q) => [q, { i: place.get(`board.v(${key(made.nodes[q.gate] ?? '')})`), low: Infinity, high: -Infinity }]));
    while (machine.cycles / NO_CHIP.clockHz < seconds) {
      machine.step(5000);
      const samples = machine.waves();
      stress.add(samples);
      for (const { t, values } of samples) {
        if (t < PERIOD) continue; // the first moments are not a signal yet
        for (const a of ends) { const [out, high, low] = a.at.map((i) => (i === -1 ? 0 : values[i])); a.steps += 1; if (high - low > 1 && (high - out < AT_RAIL || out - low < AT_RAIL)) a.cut += 1; }
      }
      for (const { values } of samples) for (const r of nodeRange.values()) if (r.i !== undefined) { r.low = Math.min(r.low, values[r.i]); r.high = Math.max(r.high, values[r.i]); }
    }
    if (stress.missing) gap(`${stress.missing} steps of the run are missing`);

    // ---- the answers ----
    stress.settle();
    const moment = (t) => {
      const i = driven.findIndex((_, k) => t >= at(k) - 1e-4 && t < at(k) + 2 * ON - 1e-4);
      if (i === -1) return '';
      const [on, off] = [at(i), at(i) + ON];
      return t - off >= -1e-4 ? (t - off < 2e-3 ? `, when ${driven[i]} switches off` : `, after ${driven[i]} was on`) : t - on < 2e-3 ? `, when ${driven[i]} switches on` : `, while ${driven[i]} is on`;
    };
    const checked = [];
    const said = new Set();
    for (const track of stress.tracks) {
      const { ref, what, unit, source, derate } = track;
      const part = read.parts.find((p) => p.ref === ref);
      const coil = (track.across ?? []).map((node) => coils.get(key(node))).find(Boolean);
      const sides = track.mean ? [{ limit: track.high.limit, value: track.mean.value, at: track.mean.at, verdict: track.mean.value > track.high.limit * 1.001 ? 'over' : 'within' }]
        : [track.high, track.low].filter((s) => s.limit !== null).map((s) => ({ limit: s.limit, ...s.worst(Boolean(coil)), verdict: s.judge(Boolean(coil)) }));
      for (const { limit, value, at: when, verdict } of sides) {
        if (value === null || track.broken) { lacks(ref, `${what} not seen long enough`); continue; }
        const percent = limit ? Math.max(0, Math.round((100 * value) / limit)) : null; // of a limit on the other side of 0: none
        checked.push({ ref, what, limit, found: value, unit, percent, source });
        const words = `${ref}, ${part.value}, gets ${withUnit(value, unit)}${what === 'voltage' ? '' : ` ${unit === 'V' ? '' : 'of '}${what.replace(/^voltage /, '')}`}${moment(when)}`;
        const nets = [...new Set(part.pads.map((p) => p.net).filter((net) => net && (track.across ?? track.of?.slice(1) ?? track.into?.slice(1, 2) ?? []).map(key).includes(key(made.nodes[net] ?? ''))))].sort();
        const add = (result, severity, rule, why, fix) => {
          if (said.has(`${rule} ${ref} ${what}`)) return;
          said.add(`${rule} ${ref} ${what}`);
          findings.push({ rule, result, severity, parts: [ref], nets, found: `${words}.`, limit: plain(limit, unit), why, fix, basis: `${source}. Simulated without a program`, image: null, count: 1, ...(result === 'fail' && track.shape ? { wave: { ref, what, unit, limit, t: track.shape.map(([t]) => Number(t.toPrecision(7))), v: track.shape.map(([, v]) => Number(v.toPrecision(5))) } } : {}), places: [{ x_mm: part.at[0], y_mm: part.at[1], what: `${ref} ${part.value}`, ref }] });
        };
        if (verdict === 'over') {
          if (track.id === 'converter') add('fail', 'medium', 'limits/converter-range', 'All above that reads the same, so the program gets a wrong value.', 'Divide the voltage before the pin. Check that both resistors of the divider are there.');
          else add('fail', 'high', `limits/${KIND[unit]}`, coil ? 'The coil next to it drives the voltage up when its current is cut off.' : `More than its maker allows can break it, at once or after some time.`, coil ? 'Give the current of the coil a way, such as a diode across it.' : FIX[unit]);
        } else if (verdict === 'unsure') gap(`${words} for one or two steps of the calculation only. The limit is ${plain(limit, unit)}. That may be a rounding or real`);
        else if (derate && limit > 0 && value > derate * limit) add('warning', 'low', 'limits/margin', `That is ${percent} % of its limit. Usual practice is ${derate * 100} % at most.`, FIX[unit]);
      }
    }
    for (const a of ends.filter((x) => x.cut > CUT * x.steps)) {
      const part = read.parts.find((p) => p.ref === a.ref);
      const [net] = part.pads.map((p) => p.net).filter((n) => key(made.nodes[n] ?? '') === key(a.out));
      findings.push({
        rule: 'limits/cut-off', result: 'fail', severity: 'medium', parts: [a.ref], nets: [net].filter(Boolean), found: `The output of ${a.ref}, ${part.value}, is at the end of its supply for ${Math.round((100 * a.cut) / a.steps)} % of the time.`, limit: null,
        why: 'It cannot follow its input any further, so the signal is cut off and what is measured from it is wrong.', fix: `Check the values of the parts that set its gain and its input: resistors and capacitors around ${a.ref}.`, basis: 'Simulated without a program', image: null, count: 1,
        places: [{ x_mm: part.at[0], y_mm: part.at[1], what: `${a.ref} ${part.value}`, ref: a.ref }],
      });
    }
    const still = [...nodeRange].filter(([q, r]) => r.i !== undefined && !isRail(q.gate) && r.high - r.low < 0.5);
    const unknown = [];
    for (const [q, r] of still) {
      const by = driven.find((net) => b.reach(net, (p) => p.kind === 'resistor').has(q.gate));
      const part = read.parts.find((p) => p.ref === q.ref);
      if (!by) { unknown.push(q.ref); continue; }
      findings.push({
        rule: 'limits/never-switches', result: 'fail', severity: 'high', parts: [q.ref], nets: [by, q.gate].filter((net, i, all) => all.indexOf(net) === i).sort(), found: `${q.ref}, ${part.value}, does not switch: its gate moves by ${withUnit(r.high - r.low, 'V')} only when ${by} goes on and off.`, limit: null,
        why: 'The resistors between the pin and the gate leave next to nothing of its voltage.', fix: `Check the values of the resistors between ${by} and the gate of ${q.ref}.`, basis: 'Simulated without a program', image: null, count: 1,
        places: [{ x_mm: part.at[0], y_mm: part.at[1], what: `${q.ref} ${part.value}`, ref: q.ref }],
      });
    }
    if (unknown.length) gap(`nothing here is known to switch ${and(unknown)}, so what happens then was not seen`);
    const mains = new Set(loads.flatMap((l) => [l.from, l.to]));
    const dark = supplies.unread.filter(({ net }) => !mains.has(net) && !plugged.lines.some((l) => l.split(' ').includes(made.nodes[net])));
    if (dark.length) gap(`there was no voltage on ${and(dark.map((u) => `${u.net} (${u.why})`))}. Parts there were not loaded`);
    for (const [why, refs] of without) notChecked.push({ check: 'part-limits/parts', why: `${and([...new Set(refs)])}: ${why}`, important: false });
    assumptions.push(
      `The limits of the parts were watched in a run of ${Math.round(seconds * 1000)} ms without a program: ${driven.length ? `${and(driven)} ${driven.length > 1 ? 'went on and off one after the other' : 'went on and off once'}` : 'no output was switched'}${supplies.feeds.length ? `, with ${and(supplies.feeds.map((f) => `${f.volts} V on ${f.net}`))}` : ''}${plugged.lines.length ? ', and with the loads plugged in' : ''}. Switching on the supply itself was not looked at.`,
    );
    return done({ checked: checked.sort((x, y) => Math.abs(y.percent ?? 0) - Math.abs(x.percent ?? 0)) });
  } finally {
    machine.free();
  }
}
