// The parts of a board by what they do and with their nets, for the rules in protection.js. Unlike the converter for the simulator,
// this needs no model: a transistor of any make is a transistor, if its pins have names. What cannot be read is listed.
import { all, numbers, one, parse } from '../viewer/src/sexpr.js';
import { circuitFromBoard, isLed, isPlug, pinsOf, readValue } from '../viewer/src/kicad-parts.js';

const MCU = /ESP-?(01|07|12)|ESP(8266|8285|8684|32)|STM(32|8)|CH32|GD32|AT32|RP2[03]\d0|NRF5|AT(MEGA|TINY|SAMD)|\bPIC\d|MSP430/i;
const CLAMP = /TVS|ZENER|\bSM[ABCF]J|\bSMF\d|\bP[46]KE|ESD|USBLC|PRTR|SRV05|\bTPD\d|RCLAMP|\bSP05|\bBZ[XTV]|VARISTOR|BAV?99|BAV199|BAT54S/i;
const CONNECTOR = /TERMINAL|SCREW|HEADER|PINHD|CONN|SOCKET|JST|(^|[^\d])\dX\d/i;
export const BUTTON = /\bSW_|SW_?PUSH|TACT(ILE)?|PUSH_?BUTTON/i;
const AC_DC = /\bHLK-|\bIRM-\d|AC[-_/]?DC/i;
const GROUND = /^(GND\w*|[ADP]GND|VSS\w*|0V|EARTH)$/i;
const SUPPLY = /^(\+.*|\d+V\d*|V(CC|DD|BUS|BAT|IN|SYS|USB)\w*|3V3\w*|VDD\w*)$/i;

/** Shunts are also written R005 */
const ohmsOf = (text) => { const [, part] = /^R(\d+)\b/i.exec(text.trim()) ?? []; return part ? Number(`0.${part}`) : readValue(text); };
const lastOf = (net) => net.replace(/^.*\//, '');
export const isGround = (net) => GROUND.test(lastOf(net));
/** A net with a steady voltage */
export const isRail = (net) => isGround(net) || (!/^(Net|unconnected)-/.test(net) && SUPPLY.test(lastOf(net)));

/** Some libraries put the name of a pin where its number belongs */
const byName = (part, names) => part.pads.filter((p) => (names.test(p.name ?? '') || names.test(p.number)) && p.net).map((p) => p.net);
/** The nets of some pins, if each role is there exactly once */
function roles(part, wanted) {
  const found = Object.entries(wanted).map(([role, names]) => [role, [...new Set(byName(part, names))]]);
  return found.every(([, nets]) => nets.length === 1) ? Object.fromEntries(found.map(([role, [net]]) => [role, net])) : null;
}

/**
 * The end with the printed bar of each part with two pads, from the drawing. The numbers of the pads are no help: even footprints that
 * are called like KiCad's own number them the other way round. text: of the board file -> Map(reference -> number of the pad)
 */
export function markedPads(text) {
  const found = new Map();
  for (const print of all(parse(text) ?? [], 'footprint')) {
    const ref = (all(print, 'property').find((p) => p[1] === 'Reference') ?? all(print, 'fp_text').find((p) => p[1] === 'reference'))?.[2];
    const pads = all(print, 'pad').map((p) => ({ number: p[1], at: numbers(one(p, 'at')) }));
    if (!ref || pads.length !== 2) continue;
    const [[x1, y1], [x2, y2]] = pads.map((p) => p.at);
    const [dx, dy] = [x2 - x1, y2 - y1];
    const long = Math.hypot(dx, dy);
    if (!long) continue;
    // where along the way from the first pad to the second, and how far to the side
    const place = ([x, y]) => [((x - x1) * dx + (y - y1) * dy) / long ** 2, ((y - y1) * dx - (x - x1) * dy) / long];
    const lines = [...all(print, 'fp_line').map((l) => [numbers(one(l, 'start')), numbers(one(l, 'end')), l]),
      ...all(print, 'fp_poly').flatMap((l) => { const points = all(one(l, 'pts'), 'xy').map(numbers); return points.map((p, i) => [p, points[(i + 1) % points.length], l]); })];
    const ends = new Set();
    for (const [a, b, l] of lines) {
      if (!/SilkS/.test(one(l, 'layer')[1] ?? '')) continue;
      const [[t1, s1], [t2, s2]] = [place(a), place(b)];
      if (Math.abs(t1 - t2) < 0.02 && Math.abs(s1 - s2) > 0.1 * long && Math.abs(t1 - 0.5) > 0.05) ends.add(t1 < 0.5 ? 0 : 1);
    }
    if (ends.size === 1) found.set(ref, pads[[...ends][0]].number); // a box around the part marks no end
  }
  return found;
}

/** -> { kind, ... } with the nets by role, or { kind, unread: true } */
function read(part, id, marked) {
  const letters = /^[A-Z]*/i.exec(part.ref)[0].toUpperCase();
  const nets = [...new Set(part.pads.map((p) => p.net).filter(Boolean))];
  const two = part.pads.length === 2 && nets.length === 2 ? { a: nets[0], b: nets[1] } : { unread: true };
  if (MCU.test(id) && /^(U|A|M|IC|MOD)$/.test(letters)) return { kind: 'chip' };
  if (AC_DC.test(id)) {
    const { ac1: a, ac2: b } = pinsOf(part, 'hlk') ?? {};
    const named = [...new Set(byName(part, /^(AC\d?|~\d?|L|N|AC[_/]?[LN])$/i))];
    const { plus } = pinsOf(part, 'hlk') ?? {};
    return a ? { kind: 'ac-dc', a, b, plus } : named.length === 2 ? { kind: 'ac-dc', a: named[0], b: named[1] } : { kind: 'ac-dc', unread: true };
  }
  if (isPlug(part.ref) || (/^(JP|CON|CONN|X|TB|HDR)$/.test(letters) && CONNECTOR.test(`${part.value} ${part.footprint}`))) return { kind: 'plug' };
  if (/^(RV|MOV|TVS|Z|ZD)$/.test(letters) || (/^(D|U|IC|CR)$/.test(letters) && CLAMP.test(id))) return { kind: 'clamp' };
  if (letters === 'R') return { kind: 'resistor', value: ohmsOf(part.value), ...two };
  if (letters === 'C') return { kind: 'capacitor', value: readValue(part.value), ...two };
  if (['L', 'FB', 'F'].includes(letters)) return { kind: letters === 'F' ? 'fuse' : 'inductor', ...two };
  if (isLed(part)) return { kind: 'led' };
  if (/^(D|CR)$/.test(letters)) {
    if (nets.length !== 2 || part.pads.length !== 2) return { kind: 'diode', unread: true };
    const named = roles(part, { a: /^(A|ANODE)$/i, k: /^(K|CATHODE)$/i });
    const k = part.pads.find((p) => p.number === marked)?.net;
    return { kind: 'diode', certain: Boolean(named || k), ...(named ?? { k: k ?? nets[0], a: nets.find((net) => net !== (k ?? nets[0])) }) };
  }
  if (/^(SW|S|BTN|PB|KEY)$/.test(letters) || BUTTON.test(`${part.value} ${part.footprint}`)) return { kind: 'button' };
  if (/^(K|RL|RLY|RELAY)$/.test(letters)) {
    const known = pinsOf(part, 'relay');
    const coil = known ? [known.coil1, known.coil2] : [...new Set(byName(part, /^(A[12]|COIL.*)$/i))];
    const named = known ?? roles(part, { com: /^(COM|COMMON|C|11)$/i, no: /^(NO|OPEN|14)$/i, nc: /^(NC|CLOSED|12)$/i }) ?? roles(part, { com: /^(COM|COMMON|C|11)$/i, no: /^(NO|OPEN|14)$/i });
    return coil.length === 2 ? { kind: 'relay', coil, contacts: nets.filter((net) => !coil.includes(net)), named } : { kind: 'relay', unread: true };
  }
  if (/^(Q|T|M)$/.test(letters) && !/TEMT|PHOTO/i.test(id)) {
    // two transistors in one case: each gate counts. Which drain belongs to which is not certain by the names alone
    const [gates, lows] = [/^G\d?$/i, /^S\d?$/i].map((names) => [...new Set(byName(part, names))]);
    if (part.pads.filter((p) => /^G\d?$/i.test(p.name ?? '')).length === 2) return lows.length === 1 ? { kind: 'mosfet', halves: gates.map((gate) => ({ gate, low: lows[0], high: null })) } : { kind: 'transistor', unread: true };
    const known = /AO340|SI230|2N7002|BSS138|IRLML/i.test(id) ? 'mosfet' : /MMBT|S8050|S8550|BC8[0145]7/i.test(id) ? 'bipolar' : null;
    const m = roles(part, { gate: /^G\d?$/i, low: /^S\d?$/i, high: /^D\d?$/i }) ?? (known === 'mosfet' ? roleNames(pinsOf(part, 'mosfet'), { gate: 'g', low: 's', high: 'd' }) : null);
    if (m) return { kind: 'mosfet', ...m };
    const q = roles(part, { gate: /^B\d?$/i, low: /^E\d?$/i, high: /^C\d?$/i }) ?? (known === 'bipolar' ? roleNames(pinsOf(part, 'bipolar'), { gate: 'b', low: 'e', high: 'c' }) : null);
    return q ? { kind: 'bipolar', ...q } : { kind: 'transistor', unread: true };
  }
  if (/ACS7[12]\d/i.test(id)) {
    const s = pinsOf(part, 'acs712');
    if (s) return { kind: 'sensor', a: s.in1, b: s.out1 };
  }
  return { kind: 'other' };
}
const roleNames = (pins, names) => pins && Object.fromEntries(Object.entries(names).map(([role, own]) => [role, pins[own]]));

export class Parts {
  /** board: from readBoard(). marks: from markedPads() */
  constructor(board, marks = new Map()) {
    const absent = new Set(board.parts.filter((p) => p.dnp).map((p) => p.ref));
    try {
      // a board for one of two chips says with its fields which parts belong to which
      const made = circuitFromBoard(board);
      for (const l of made.left) if (!l.fitted) absent.add(l.ref);
      absent.delete(made.chip);
    } catch { /* a chip that cannot be simulated: then "do not fit" is all there is to know */ }
    this.absent = absent;
    this.all = board.parts.filter((p) => !absent.has(p.ref) && p.pads.some((pad) => pad.net)).flatMap((p) => {
      const id = `${p.value} ${p.fields?.MPN ?? ''}`;
      // some libraries write D_2 for pin 2 called D
      const twice = p.pads.length > 1 && p.pads.every((pad) => pad.name?.endsWith(`_${pad.number}`));
      const pads = p.pads.map((pad) => ({ ...pad, node: pad.net, ...(twice ? { name: pad.name.slice(0, -pad.number.length - 1) } : {}) }));
      const { halves = [{}], ...found } = read({ ...p, pads, id }, id, marks.get(p.ref));
      return halves.map((half) => ({ ref: p.ref, value: p.value, id, pads, ...found, ...half }));
    });
    // a relay without names: its coil is between a supply and the transistor that switches it
    for (const k of this.of('relay').filter((r) => r.unread)) {
      const nets = [...new Set(k.pads.map((p) => p.net).filter(Boolean))];
      const switched = nets.filter((net) => this.of('mosfet', 'bipolar').some((q) => q.high === net));
      const supplies = nets.filter((net) => isRail(net) && !isGround(net));
      if (switched.length === 1 && supplies.length === 1) Object.assign(k, { unread: false, named: null, coil: [supplies[0], switched[0]], contacts: nets.filter((net) => net !== supplies[0] && net !== switched[0]) });
    }
    this.onNet = new Map();
    for (const part of new Set(this.all)) for (const net of new Set(part.pads.map((p) => p.net).filter(Boolean))) this.onNet.set(net, [...(this.onNet.get(net) ?? []), part]);
  }

  of(...kinds) { return this.all.filter((p) => kinds.includes(p.kind)); }
  at(net, ...kinds) { return (this.onNet.get(net) ?? []).filter((p) => !kinds.length || kinds.includes(p.kind)); }

  /**
   * The nets that a net reaches through some parts. It arrives at a rail or a net of `stop`, but does not go on from there
   * -> Set of nets with the first
   */
  reach(net, through, stop = new Set()) {
    const found = new Set([net]);
    for (const now of found) {
      if (now !== net && (isRail(now) || stop.has(now))) continue;
      for (const part of this.at(now)) if (part.a && through(part)) for (const to of [part.a, part.b]) if (part.a === now || part.b === now) found.add(to);
    }
    return found;
  }
}
