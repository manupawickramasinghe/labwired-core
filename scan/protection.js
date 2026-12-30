// Rules for protection and supply, from the board file alone. Each one is short, and says "not checked" where it cannot tell.
import { voltsOfNet } from '../viewer/src/net-names.js';
import { Parts, isGround, isRail } from './parts.js';

const HOLDS = 1e6; // ohm: a larger resistor does not hold a gate
const PIN_MOST = 5.5; // V: more than any pin of a usual microcontroller takes
const PULLS = 1e5; // ohm: a larger one is no pull-up
const MAINS = /^(AC_?)?(LINE|LIVE|PHASE|NEUTRAL|MAINS)(_\w+)?$|^AC_?[LN]$|^[LN]_?AC$/i;
const OPTO = /PC8[1-5]7|TLP\d|LTV-?\d|EL8[1-5]7|H11AA|MOC30|6N13|ISO\d/i;
/** Pins with a job of their own at the start. Other rules look at them */
const START = /RST|RESET|^EN$|CHIP_(PU|EN)|BOOT|XTAL|OSC|GND|VSS|VDD|VCC|3V3|USB/i;
/** The capacitance in farad that a datasheet asks for at the output */
const REGULATORS = [
  [/AMS1117/i, 22e-6, 'AMS1117 datasheet, Stability: 22 µF tantalum at the output ensures stability for all operating conditions'],
  [/LM1117/i, 10e-6, 'TI LM1117 datasheet SNOS412Q, 9.2.2.1: at least 10 µF tantalum at the output'],
  [/AP2112/i, 1e-6, 'Diodes AP2112 datasheet DS39724 Rev. 2, Typical Applications Circuit'],
  [/MCP1700/i, 1e-6, 'Microchip MCP1700 datasheet DS20001826F: a minimum of 1 µF at the output'],
];

const sorted = (list) => [...new Set(list)].sort();
const and = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join(''));
const farad = (c) => (c >= 1e-6 ? `${Number((c * 1e6).toPrecision(3))} µF` : `${Number((c * 1e9).toPrecision(3))} nF`);
const RULE = 'rule of design, from the board file';

/** An answer of one rule: fail(), warn() and gap() add to it */
class Answer {
  findings = [];
  notChecked = [];
  assumptions = [];
  #add(result, severity, rule, parts, nets, found, why, fix, basis = RULE) { this.findings.push({ rule, result, severity, parts: sorted(parts), nets: sorted(nets), found, limit: null, why, fix, basis, image: null, count: 1 }); }
  fail(...words) { this.#add('fail', 'high', ...words); }
  warn(...words) { this.#add('warning', 'medium', ...words); }
  gap(check, why, important = true) { this.notChecked.push({ check, why, important }); }
}

/** A coil keeps its current going when it is switched off, and drives the voltage up until something gives way */
function coils(b, answer) {
  for (const k of b.of('relay')) {
    if (k.unread) { answer.gap('protection/coil', `${k.ref} ${k.value}: it is not known which pins are its coil, so a missing diode would not be noticed`); continue; }
    if (k.coil.every(isRail)) continue; // always on
    const drivers = k.coil.flatMap((net) => b.at(net, 'mosfet', 'bipolar').filter((q) => q.high === net).map((q) => ({ q, net })));
    const [driver] = drivers;
    const low = driver && isGround(driver.q.low);
    if (!driver || !isRail(driver.q.low)) {
      const near = sorted(k.coil.filter((net) => !isRail(net)).flatMap((net) => b.at(net)).filter((p) => p !== k).map((p) => `${p.ref} ${p.value}`));
      answer.gap('protection/coil', `${k.ref} ${k.value}: it is not known what switches its coil, or whether that has its own diode${near.length ? `: ${near.join(', ')}` : ''}`);
      continue;
    }
    const { q, net } = driver;
    const other = k.coil.find((n) => n !== net);
    const [plus, minus] = low ? [other, net] : [net, other];
    const across = b.of('diode').filter((d) => !d.unread && [d.a, d.k].includes(plus) && [d.a, d.k].includes(minus));
    const guess = across.find((d) => !d.certain);
    if (guess) { answer.gap('protection/coil', `${guess.ref} is across the coil of ${k.ref}, but its pins have no names and no end is marked. Its cathode has to be at ${plus}`); continue; }
    const wrong = across.find((d) => d.a === plus);
    if (!wrong && (across.length || b.at(net, 'clamp').length)) continue;
    const unsure = b.at(net).filter((p) => (p.kind === 'diode' && p.unread) || p.kind === 'capacitor');
    if (wrong) {
      answer.fail('protection/coil-diode-backwards', [wrong.ref, k.ref, q.ref], [plus, minus], `${wrong.ref} is the wrong way round at the coil of ${k.ref}.`,
        `Its anode is at ${plus}, so it shorts the coil as soon as ${q.ref} switches on, and does not help when it switches off.`, `Turn ${wrong.ref} round: cathode to ${plus}, anode to ${minus}.`);
    } else if (unsure.length) answer.gap('protection/coil', `${k.ref} ${k.value}: it is not known whether ${and(unsure.map((p) => p.ref))} at ${net} ${unsure.length > 1 ? 'take' : 'takes'} the energy of the coil`);
    else {
      answer.fail('protection/coil-without-diode', [k.ref, q.ref], [plus, minus], `Nothing takes the current of the coil of ${k.ref} when ${q.ref} switches it off.`,
        `The voltage at ${net} then rises far beyond what ${q.ref} can take, each time the relay lets go.`, `Fit a diode such as 1N4148W across the coil: cathode to ${plus}, anode to ${minus}.`);
    }
  }
}

/** While a chip starts or is held in reset, its pins do nothing, and a gate keeps any charge it happens to get */
function gates(b, answer) {
  for (const t of b.of('transistor')) answer.gap('protection/gate', `${t.ref} ${t.value}: it is not known which pin is which, so an open gate would not be noticed`);
  for (const q of b.of('mosfet')) {
    if (isRail(q.gate)) continue;
    const near = b.reach(q.gate, (p) => p.kind === 'resistor' && !(p.value > HOLDS));
    if (near.has(q.low) || [...near].some(isRail)) continue;
    const others = sorted([...near].flatMap((net) => b.at(net).filter((p) => p.ref !== q.ref && !(p.kind === 'mosfet' && p.gate === net) && !['resistor', 'capacitor', 'clamp', 'diode', 'led'].includes(p.kind))));
    const chip = others.find((p) => p.kind === 'chip');
    const unsure = others.filter((p) => p.kind !== 'chip');
    if (unsure.length) { answer.gap('protection/gate', `${q.ref} ${q.value}: it is not known whether ${and(unsure.map((p) => p.ref))} ${unsure.length > 1 ? 'hold' : 'holds'} its gate at all times`, false); continue; }
    // with nothing but a pull-up at its drain it only switches a signal
    const signal = q.high && !isRail(q.high) && b.at(q.high).every((p) => p === q || ['other', 'chip', 'capacitor'].includes(p.kind) || (p.kind === 'resistor' && p.value >= 1000));
    answer[signal ? 'warn' : 'fail']('protection/gate-floats', [q.ref], [q.gate], `Nothing holds the gate of ${q.ref} ${chip ? `while ${chip.ref} starts or is in reset` : 'at all'}.`,
      signal ? `${q.high} can then have any level.` : `${q.ref} can then switch on by itself or halfway, where it gets hot.`, `Add a resistor of about 10 kohm from the gate of ${q.ref} to its source, ${q.low}.`);
  }
}

/** An input that hangs on a wire or a button only reads whatever is in the air */
function inputs(b, answer) {
  for (const chip of b.of('chip')) {
    for (const pad of chip.pads) {
      const { net, name } = pad;
      if (!net || isRail(net) || /^unconnected-/.test(net) || START.test(name ?? '') || START.test(net)) continue;
      const near = b.reach(net, (p) => p.kind === 'resistor' && !(p.value > PULLS));
      if ([...near].some(isRail)) continue;
      const others = [...new Set([...near].flatMap((n) => b.at(n)))].filter((p) => p !== chip && !['resistor', 'capacitor', 'clamp'].includes(p.kind));
      if (!others.length || others.some((p) => !['button', 'plug'].includes(p.kind))) continue; // something else decides
      const wired = others.filter((p) => p.kind === 'button' && p.pads.some((x) => near.has(x.net)) && p.pads.some((x) => x.net && isRail(x.net)));
      const pull = wired.some((p) => p.pads.some((x) => x.net && isRail(x.net) && !isGround(x.net))) ? 'down' : 'up';
      const says = `Nothing pulls ${net} at ${chip.ref}${name ? ` (${name})` : ''} ${pull} while the button is open.`;
      const fix = pull === 'up' ? 'Add a resistor of about 10 kohm to the supply of the chip.' : 'Add a resistor of about 10 kohm to ground.';
      if (wired.length) {
        answer.warn('protection/input-floats', [chip.ref, ...wired.map((p) => p.ref)], [net], says, 'It only works if the program turns on the resistor inside the chip.', fix);
        answer.gap('protection/input', `${net}: whether the program turns on the resistor inside ${chip.ref} is not known`);
        continue;
      }
      // at a plug it may just as well be an output. A capacitor to ground and the name say that a button is meant
      const filtered = [...near].some((n) => b.at(n, 'capacitor').some((c) => !c.unread && [c.a, c.b].some(isGround)));
      const button = /BTN|BUTTON|KEY|SWITCH|(^|_)SW\d*(_|$)/i.test(`${[...near].join(' ')} ${others.map((p) => p.value).join(' ')}`);
      if (filtered && button) {
        answer.fail('protection/input-floats', [chip.ref], [net], says, 'The wire to the button works as an antenna, so the input changes by itself. The resistor inside a chip is weak for a wire, and only there if the program turns it on.', fix);
      } else if (filtered || button) answer.gap('protection/input', `${net}: whether something outside pulls this input up or down is not known`, false);
    }
  }
}

/** A pin on the output that a transistor switches for a load with more volts: when the transistor is off, the load pulls it up to them */
function pinsOnLoads(b, answer) {
  for (const chip of b.of('chip')) {
    for (const { net, name } of chip.pads) {
      if (!net || isRail(net)) continue;
      const by = b.at(net, 'mosfet', 'bipolar').find((q) => q.high === net && isGround(q.low));
      const high = by && b.at(net, 'diode').filter((d) => d.certain && d.a === net).map((d) => ({ d, volts: voltsOfNet(d.k) })).find(({ volts }) => volts > PIN_MOST);
      if (!high) continue;
      answer.fail('protection/pin-on-load', [chip.ref, by.ref, high.d.ref], [net, high.d.k], `${name ? `${name} of ` : ''}${chip.ref} is directly on ${net}, which ${by.ref} switches for a load at ${high.d.k}.`,
        `When ${by.ref} is off, a load that is plugged in pulls the pin up to ${high.volts} V.`, `Take the pin off ${net}, or put a divider before it.`, `${RULE}: ${high.d.ref} leads from ${net} to ${high.d.k}. A pin of such a chip takes ${PIN_MOST} V at most`);
    }
  }
}

/** Mains: which nets carry it, a fuse before a supply, and a clamp before a chip */
function mains(b, answer, named) {
  const start = new Set([...named, ...[...b.onNet.keys()].filter((net) => MAINS.test(net.replace(/^.*\//, ''))), ...b.of('ac-dc').filter((p) => !p.unread).flatMap((p) => [p.a, p.b])]);
  const joins = (p) => ['fuse', 'inductor', 'sensor'].includes(p.kind) || (p.kind === 'resistor' && p.value !== null && p.value <= 100);
  const live = new Set();
  for (let size = -1; size !== live.size + start.size;) {
    size = live.size + start.size;
    for (const net of start) for (const n of b.reach(net, joins)) if (!isRail(n) || named.includes(n)) { live.add(n); start.add(n); }
    for (const k of b.of('relay')) if (!k.unread && k.contacts.some((n) => live.has(n))) for (const n of k.contacts) start.add(n);
  }
  if (!live.size) return;
  const bridge = b.of('resistor', 'inductor', 'fuse').find((p) => p.a && joins(p) && [[p.a, p.b], [p.b, p.a]].some(([x, y]) => isGround(x) && live.has(y)));
  if (bridge) answer.assumptions.push(`The ground of this board is joined to mains through ${bridge.ref}, so every part of it can be at mains voltage.`);

  for (const supply of b.of('ac-dc')) {
    if (supply.unread) { answer.gap('protection/fuse', `${supply.ref} ${supply.value}: it is not known which pins are mains, so a missing fuse would not be noticed`); continue; }
    for (const plug of b.of('plug')) {
      const open = new Set(plug.pads.filter((p) => live.has(p.net)).flatMap((p) => [...b.reach(p.net, (x) => joins(x) && x.kind !== 'fuse')]));
      if (open.has(supply.a) && open.has(supply.b)) {
        answer.fail('protection/mains-without-fuse', [plug.ref, supply.ref], [supply.a, supply.b], `There is no fuse between ${plug.ref} and the mains supply ${supply.ref}.`,
          `If ${supply.ref} fails, the whole current of the house wiring flows through the board.`, `Put a fuse for mains in the line to ${supply.ref}. The datasheet of ${supply.ref} says which.`);
        break;
      }
    }
  }

  // a chip that measures mains through a resistor or a small capacitor, one finding for each chip. A resistor to the other side makes
  // a divider, which limits the voltage by itself. A capacitor lets every fast edge through
  const open = new Map();
  const inputsAt = (net) => b.at(net, 'other', 'chip').filter((p) => /^(U|IC|A)/i.test(p.ref) && !OPTO.test(p.id));
  const stop = new Set([...live, ...[...b.onNet.keys()].filter((net) => inputsAt(net).length)]);
  for (const part of b.of('resistor', 'capacitor')) {
    if (part.unread || live.has(part.a) === live.has(part.b)) continue;
    const first = live.has(part.a) ? part.b : part.a;
    if (isRail(first)) continue;
    const along = (p) => p.kind === 'resistor' && p !== part;
    if (part.kind === 'resistor' && (bridge || [...b.reach(first, along, live)].some((net) => isRail(net) || live.has(net)))) continue;
    const near = new Set([...b.reach(first, along, stop)].filter((net) => !live.has(net) && !isRail(net)));
    const chips = [...near].flatMap(inputsAt);
    if (!chips.length || [...near].some((net) => b.at(net, 'clamp', 'diode').length)) continue;
    for (const chip of new Set(chips)) { const at = open.get(chip) ?? { by: [], nets: [] }; at.by.push(part.ref); at.nets.push(first); open.set(chip, at); }
  }
  for (const [chip, { by, nets }] of open) {
    answer.fail('protection/mains-input-without-clamp', [...by, chip.ref], nets, `${chip.ref} measures mains through ${and(sorted(by))}, and nothing limits the voltage at its input.`,
      'A surge on mains, or the moment of plugging in, goes straight into the chip.', `Put a pair of clamp diodes such as BAV199 from ${and(sorted(nets))} to ground and to the supply of ${chip.ref}.`);
  }
}

/** A regulator with too little capacitance at its output can oscillate */
function regulators(b, answer) {
  for (const part of b.all) {
    const [, least, basis] = REGULATORS.find(([name]) => name.test(part.id)) ?? [];
    const out = least && [...new Set(part.pads.filter((p) => /^(VO|OUT|VOUT)$/i.test(p.name ?? '')).map((p) => p.net))][0];
    const net = out ?? (least && /1117/.test(part.id) ? part.pads.find((p) => p.number === '2')?.net : undefined);
    if (!net) continue;
    const at = b.at(net, 'capacitor').filter((c) => !c.unread && [c.a, c.b].some(isGround));
    const unknown = at.filter((c) => c.value === null);
    const total = at.reduce((sum, c) => sum + (c.value ?? 0), 0);
    if (total >= least * 0.8) continue; // as much as a usual part may lack
    if (unknown.length) answer.gap('supply/output-capacitor', `${part.ref}: the value of ${and(unknown.map((c) => c.ref))} is not known`, false);
    else answer.warn('supply/output-capacitor', [part.ref], [net], `${part.ref} has ${total ? farad(total) : 'no capacitor'} at its output, and its datasheet asks for ${farad(least)}.`, 'With less it may oscillate, or let the supply dip when the load changes.', `Fit at least ${farad(least)} close to the output of ${part.ref}.`, basis);
  }
}

/** Somebody touches a USB plug, and the spark goes into the chip */
function usb(b, answer) {
  for (const plug of b.of('plug').filter((p) => /USB/i.test(p.id) || p.pads.some((x) => /^D[+-]$/.test(x.name ?? '')))) {
    const nets = sorted(plug.pads.filter((p) => p.net && !/^unconnected-/.test(p.net) && /^D([+-]|[PNM])\d?$/i.test(p.name ?? '')).map((p) => p.net));
    const open = nets.filter((net) => { const near = [...b.reach(net, (p) => ['resistor', 'inductor'].includes(p.kind))].filter((n) => !isRail(n)); return near.some((n) => b.at(n, 'chip', 'other').length) && !near.some((n) => b.at(n, 'clamp', 'diode').length); });
    if (open.length) answer.warn('protection/usb-without-esd', [plug.ref], open, `Nothing protects the USB data lines at ${plug.ref} against static electricity.`, 'A spark from a finger or a cable goes straight into the chip.', 'Fit a protection part for USB, such as USBLC6-2, close to the plug.');
  }
}

/** board: from readBoard(). mains: nets that the settings call mains. marks: from markedPads() -> { findings, notChecked, assumptions } as in kicad.js */
export function protectionChecks(board, { mains: named = [], marks } = {}) {
  const b = new Parts(board, marks);
  const answer = new Answer();
  const places = new Map(board.parts.map((p) => [p.ref, p]));
  coils(b, answer);
  gates(b, answer);
  inputs(b, answer);
  pinsOnLoads(b, answer);
  mains(b, answer, named);
  regulators(b, answer);
  usb(b, answer);
  if (!b.of('chip').length) answer.gap('protection/input', 'no microcontroller was recognised, so inputs that float would not be noticed');
  answer.gap('protection/others', 'reverse polarity, inrush current, static electricity at plugs other than USB, and loads that are plugged in, such as motors, are not looked at yet', false);
  return {
    findings: answer.findings.map((f) => ({ ...f, places: f.parts.map((ref) => places.get(ref)).filter(Boolean).map((p) => ({ x_mm: p.at[0], y_mm: p.at[1], what: `${p.ref} ${p.value}`, ref: p.ref })) })),
    notChecked: answer.notChecked, assumptions: answer.assumptions,
  };
}
