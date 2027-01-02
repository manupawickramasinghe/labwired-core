// The board's own program on the board: does it start, does it keep running, and does it use the pins that the board has?
import { basename } from 'node:path';
import { circuitFromBoard } from '../viewer/src/kicad-parts.js';
import { readBoard } from '../viewer/src/kicad.js';
import { suppliesOf } from '../viewer/src/supplies.js';
import { Session } from '../viewer/mcp/session.js';
import { engine } from './circuit.js';
import { outputsOf, pluggedIn } from './limits.js';
import { Parts, isRail } from './parts.js';

const WANTED = 600; // ms of the chip: an ESP-IDF or Arduino program needs about 300 to start
const LONGEST = 90_000; // ms of this computer
const PULLS = 1e5; // ohm
const BUTTON = /BTN|BUTTON|KEY|SWITCH|(^|_)SW\d*(_|$)/i;
const TROUBLE = [/Guru Meditation Error[^\n]*/, /abort\(\) was called[^\n]*/, /assert failed[^\n]*/, /\*\*\*ERROR\*\*\*[^\n]*/, /Stack smashing[^\n]*/i, /[^\n]*(?:Task|Interrupt) watchdog got triggered[^\n]*/, /HardFault[^\n]*/];

/** What the text of a program says about trouble -> words, or null */
export function troubleIn(text) {
  const said = TROUBLE.map((what) => what.exec(text)?.[0]).find(Boolean);
  if (said) return `it printed "${said.trim().slice(0, 160)}"`;
  const starts = text.split('ESP-ROM:').length - 1;
  return starts > 1 ? `it started ${starts} times` : null;
}

/** Pins of the chip with nothing but a button on them -> [{ chip, net, by: [part] }] */
function buttonsOf(b) {
  const found = [];
  for (const chip of b.of('chip')) {
    for (const net of new Set(chip.pads.map((p) => p.net))) {
      if (!net || isRail(net) || /^unconnected-/.test(net)) continue;
      const near = [...b.reach(net, (p) => p.kind === 'resistor' && !(p.value > PULLS))].filter((n) => !isRail(n));
      const others = [...new Set(near.flatMap((n) => b.at(n)))].filter((p) => p !== chip && !['resistor', 'capacitor', 'clamp'].includes(p.kind));
      if (!others.length || others.some((p) => !['button', 'plug'].includes(p.kind))) continue;
      const own = others.filter((p) => p.kind === 'button');
      if (own.length || BUTTON.test(near.join(' '))) found.push({ chip, net, by: own.length ? own : others });
    }
  }
  return found;
}

/**
 * board: path. text: of that file. firmware: path, or undefined. loads: from readSettings(). marks: from markedPads(). wanted: ms to run
 * -> { findings, notChecked, assumptions } as in kicad.js
 */
export async function programChecks(board, text, { firmware, loads = [], marks, wanted = WANTED } = {}) {
  const [findings, assumptions] = [[], []];
  const not = (why) => ({ findings, notChecked: [{ check: 'firmware', why, important: true }], assumptions });
  if (!firmware) return not('no program was given, so it is not known whether it starts and uses the pins of this board. Name it with --firmware');
  const WasmSimulator = await engine();
  if (!WasmSimulator) return not('the simulator is not built yet. Run "npm run fetch-engine" in the folder viewer');
  const read = readBoard(text);
  const b = new Parts(read, marks);
  const session = new Session(WasmSimulator, '/'); // the person named these files, so they may be anywhere
  const name = basename(firmware);
  try {
    let made;
    try {
      made = circuitFromBoard(read);
      const plugged = pluggedIn(b, loads, made.nodes).lines;
      const supplies = suppliesOf(read, made, plugged.join('\n')).lines.filter((l) => !l.startsWith('*'));
      session.open({ board, firmware, add: [...plugged, ...supplies].join('\n') });
    } catch (error) {
      return not(`${name} could not be run on this board: ${error.message}`);
    }
    const until = performance.now() + LONGEST;
    while (session.ms < wanted && performance.now() < until) await session.run(20);
    const ran = Math.round(session.ms);
    const said = session.serial().text;
    const places = new Map(read.parts.map((p) => [p.ref, p]));
    const add = (result, severity, rule, parts, nets, found, why, fix) => findings.push({
      rule: `program/${rule}`, result, severity, parts: [...new Set(parts)].sort(), nets, found, limit: null, why, fix, basis: `${name}, simulated on this board for ${ran} ms`, image: null, count: 1,
      places: parts.map((ref) => places.get(ref)).filter(Boolean).map((p) => ({ x_mm: p.at[0], y_mm: p.at[1], what: `${p.ref} ${p.value}`, ref: p.ref })),
    });
    const chip = made.chip;
    const supply = session.machine.supply();
    if (supply.routed && supply.held_in_reset) add('fail', 'high', 'never-starts', [chip], [], `${chip} does not start: its supply is ${supply.vdd_volts.toFixed(2)} V.`, 'With so little it stays in reset.', 'Check what feeds the chip.');
    else if (supply.brown_out_resets) add('fail', 'high', 'supply-dips', [chip], [], `${chip} was restarted ${supply.brown_out_resets === 1 ? 'once' : `${supply.brown_out_resets} times`} by a dip of its supply.`, 'Its supply cannot give what the chip takes when it works.', 'Use a stronger regulator, or more capacitance close to the chip.');
    const trouble = troubleIn(said);
    if (trouble && !supply.brown_out_resets) add('fail', 'high', 'crashes', [chip], [], `The program does not keep running on this board: ${trouble}.`, 'It stops or starts over, so the board does not do its work.', 'Look at the text that it prints. It may be a program for another board.');

    // ---- the pins ----
    const pinOf = (net) => { const [, pin] = /^GPIO(\d+)$/.exec(made.wired.get(net) ?? '') ?? []; return pin === undefined ? (/^P[A-I]\d+$/.test(made.wired.get(net) ?? '') ? made.wired.get(net) : null) : Number(pin); };
    const label = (net) => made.wired.get(net);
    const modeOf = (net) => { const pin = pinOf(net); return pin === null ? 'unknown' : session.machine.routing([pin])[0].mode; };
    const own = (list) => list.filter((net) => made.wired.has(net));
    for (const { chip: c, net, by } of buttonsOf(b).filter((x) => x.chip.ref === chip)) {
      if (modeOf(net) !== 'output') continue;
      add('fail', 'high', 'drives-a-button', [c.ref, ...by.map((p) => p.ref)], [net], `The program uses ${label(net)} as an output, but on this board ${net} is a button.`, 'The button does nothing then, and pressing it can short the pin.', 'Correct the pin in the program, or swap the nets on the board.');
    }
    for (const net of own(outputsOf(b))) {
      if (!['input', 'analog'].includes(modeOf(net))) continue;
      const near = [...b.reach(net, (p) => p.kind === 'resistor')].filter((n) => !isRail(n));
      const switched = near.flatMap((n) => b.at(n)).filter((p) => (['mosfet', 'bipolar'].includes(p.kind) && p.gate !== undefined && near.includes(p.gate)) || p.kind === 'led');
      add('warning', 'medium', 'pin-not-driven', [chip, ...switched.map((p) => p.ref)], [net], `The program does not use ${label(net)} as an output, but on this board ${net} switches ${[...new Set(switched.map((p) => p.ref))].join(', ')}.`, 'So it cannot switch it. A program may also set a pin up later than this.', 'Compare the pins in the program with the board.');
    }
    if (ran < wanted - 1) return { findings, assumptions, notChecked: [{ check: 'firmware', why: `${name} ran for ${ran} ms only, because this computer is too slow. An ESP-IDF or Arduino program needs about 300 ms to start`, important: true }] };
    assumptions.push(`${name} ran for ${ran} ms on this board, and nobody pressed a button. What it does after that was not looked at.`);
    return { findings, assumptions, notChecked: [{ check: 'firmware/what-it-does', why: 'whether the program does what it should is not known. It was only looked at whether it starts, keeps running and uses the pins of the board', important: false }] };
  } finally {
    session.machine?.free();
  }
}
