// The supplies of a KiCad board: which nets carry one, how many volts, and who feeds them. What comes from outside is put
// into the circuit as a source, and every line says where its number comes from. A voltage that nobody says gets no number.
import { number, partOf } from './circuit.js';
import { isPlug } from './kicad-parts.js';
import { isSupplyName, voltsOfNet, voltsSaid } from './net-names.js';

const JOINED = 1; // ohm: fuses, ferrite beads and jumpers feed what is behind them
const SOCKET = /^(J|P|CN|CON|X|USB|DC|TB)\d/i;
const BATTERY = /^(BT|BAT|BATT)\d/i;
const JACK = /barrel|DC[-_ ]?jack|jack[-_ ]?DC/i;
const VBUS = /^(VBUS|VUSB|\+?5V)(_\w+)?$/i;
const TYPE_C = /^(A4|A9|B4|B9)+$/i; // the pads of a USB-C socket that carry VBUS
const MAINS = /^(L|N|LINE|LIVE|NEUTRAL|AC|AC[-_ ]?(L|N|1|2|IN|LINE)|MAINS\w*|L_IN|N_IN|230V\w*|240V\w*|110V\w*)$/i;
/** [what a battery is called, its usual volts, in words] */
const CELLS = [
  [/CR\d{4}|CR123|coin/i, 3, 'a lithium coin cell or CR123 has about 3 V'],
  [/LiFePO|LFP/i, 3.2, 'a LiFePO4 cell has about 3.2 V'],
  [/Li-?(ion|po)|lipo|18650|14500|21700|1[06]340/i, 3.7, 'one lithium cell has about 3.7 V'],
];
const OUTPUT = /^(V?OUT\d?|VO\d?|OUTPUT|\+VO(UT)?|VOUT_\d)$/i;
const SWITCHED = /^(SW\d?|LX\d?|PH|PHASE|L[12]?|VSW)$/i;
const INPUT = /^(V?IN\d?|VI|PVIN\d?|VCC|\+VIN)$/i;

const key = (node) => (/^(0|gnd|ground)$/i.test(node) ? '0' : node.toLowerCase());
const unnamed = (net) => net.replace(/^.*\//, '');
const text = (volts) => `${Number(volts.toFixed(2))} V`;

/** Which nodes of a circuit have a supply, and what passes it on: sources, small resistors, coils, diodes and known regulators */
class Fed {
  constructor(lines) {
    this.volts = new Map([['0', 0]]);
    this.from = new Map(); // node -> the line that feeds it
    this.elements = [];
    this.add(lines);
  }

  add(lines) {
    for (const line of lines.map((l) => l.trim()).filter((l) => /^[a-z]/i.test(l))) {
      const tokens = line.replace(/[;$].*/, '').trim().split(/\s+/);
      this.elements.push({ name: tokens[0], letter: tokens[0][0].toUpperCase(), tokens, nodes: partOf(tokens).nodes.map(key) });
    }
    this.#spread();
  }

  #spread() {
    const learn = (node, volts, name) => {
      if (this.volts.has(node)) return false;
      this.volts.set(node, volts);
      this.from.set(node, name);
      return true;
    };
    for (let more = true; more;) {
      more = false;
      for (const { name, letter, tokens, nodes: [a, b, c, d] } of this.elements) {
        const [atA, atB] = [this.volts.has(a), this.volts.has(b)];
        if (letter === 'V') {
          const own = number(/^dc$/i.test(tokens[3]) ? tokens[4] : tokens[3]) ?? 0; // a sine or a pulse is a source too
          if (atB) more = learn(a, this.volts.get(b) + own, name) || more;
          else if (atA) more = learn(b, this.volts.get(a) - own, name) || more;
        } else if (letter === 'L' || (letter === 'R' && number(tokens[3]) <= JOINED)) {
          // ground passes on ground, and nothing else
          if (atB) more = learn(a, this.volts.get(b), this.from.get(b)) || more;
          else if (atA) more = learn(b, this.volts.get(a), this.from.get(a)) || more;
        } else if (letter === 'D' && !/^LED/i.test(tokens[3]) && a !== '0' && atA && this.volts.get(a) > 0) more = learn(b, this.volts.get(a), name) || more;
        else if (letter === 'X' && d === undefined && atA && this.volts.get(a) > 0) more = learn(b, Number(/-(\d\.\d)$/.exec(tokens.at(-1))?.[1] ?? 0), name) || more;
      }
    }
  }

  has(node) { return this.volts.has(key(node)); }
}

/** What a connector or battery says about the net on it -> { volts or null, why } or null, if it says nothing */
function saidBy(part, net) {
  const about = `${part.value} ${part.fields.MPN ?? ''} ${part.footprint.replace(/^[^:]*:/, '')}`;
  const others = [...new Set(part.pads.map((p) => p.net).filter((n) => n && !n.startsWith('unconnected-')))];
  const only = others.length === 2; // this net, and the way back
  if (/USB/i.test(`${part.ref} ${about}`) && part.pads.some((p) => p.net === net && (p.name ? VBUS.test(p.name) : TYPE_C.test(p.number)))) return { volts: 5, why: `${part.ref} is a USB socket` };
  if ((BATTERY.test(part.ref) && !/SW_|PUSH|TACT|BUTTON/i.test(about)) || /battery|18650|\bCR\d{4}/i.test(about)) {
    if (!only) return null;
    const [, volts, why] = CELLS.find(([name]) => name.test(about)) ?? [];
    const own = voltsSaid(part.value);
    if (own !== null) return { volts: own, why: `${part.ref} is called ${part.value}` };
    return volts ? { volts, why: `${part.ref} is ${part.value}, and ${why}` } : { volts: null, why: `${part.ref} is a battery, and the board does not say which` };
  }
  const own = voltsSaid(part.value);
  if (own !== null && only) return { volts: own, why: `${part.ref} is called ${part.value}` };
  return JACK.test(about) && only ? { volts: null, why: `it comes from the socket ${part.ref}, which does not say how many volts` } : null;
}

/** The part that makes this net out of another one, such as a regulator without a model -> { ref, value } or undefined */
function makerOf(net, parts) {
  const chips = parts.filter((p) => !SOCKET.test(p.ref) && p.pads.length >= 3 && p.pads.some((pad) => INPUT.test(pad.name ?? '')));
  const with_ = (name, on) => chips.find((p) => p.pads.some((pad) => pad.net === on && name.test(pad.name ?? '')));
  const coils = parts.filter((p) => /^L\d/i.test(p.ref) && p.pads.some((pad) => pad.net === net)).flatMap((p) => p.pads.map((pad) => pad.net).filter((n) => n && n !== net));
  return with_(OUTPUT, net) ?? coils.map((other) => with_(SWITCHED, other) ?? with_(OUTPUT, other)).find(Boolean);
}
/** 'AP2112K-3.3' -> 3.3, for the output of a regulator whose net has no name */
const voltsOfPart = ({ value, fields }) => { const v = /-(\d)[.V](\d)(?!\d)/i.exec(`${value} ${fields.MPN ?? ''}`); return v ? Number(`${v[1]}.${v[2]}`) : null; };

/**
 * board: from readBoard(). text, nodes, owners, left: from circuitFromBoard(). add: lines of a circuit that somebody plugs in, which win
 * -> { lines: [text for the circuit], owners: { line in lower case: the part where it is fed },
 *      feeds: [{ net, node, volts, at: the part where it comes in or that makes it, or null, why }], made: [{ net, volts, by: a simulated part }], unread: [{ net, node, why }] }
 */
export function suppliesOf(board, { text: circuit, nodes, owners, left }, add = '') {
  const parts = board.parts.filter((p) => p.ref && !left.some((l) => l.ref === p.ref && !l.fitted));
  const outside = parts.filter((p) => isPlug(p.ref) || SOCKET.test(p.ref) || BATTERY.test(p.ref));
  const nets = Object.keys(nodes).filter((net) => net && nodes[net] && nodes[net] !== '0' && !/^unconnected-/.test(net));
  const on = Map.groupBy(outside.flatMap((part) => [...new Set(part.pads.map((p) => p.net))].map((net) => ({ part, net }))), ({ net }) => net);
  const fed = new Fed([...circuit.split('\n'), ...add.split('\n')]);
  const [feeds, unread, wanted] = [[], [], []];
  for (const net of nets) {
    const plugs = (on.get(net) ?? []).map(({ part }) => part);
    const said = plugs.map((part) => ({ part, ...saidBy(part, net) })).filter((s) => s.why);
    const named = voltsOfNet(net);
    const sure = said.find((s) => s.volts !== null);
    const maker = makerOf(net, parts);
    if (plugs.some(() => MAINS.test(unnamed(net)))) unread.push({ net, node: nodes[net], why: 'by its name it is mains, which is never switched on by itself' });
    else if (named !== null) wanted.push({ net, volts: named, at: (sure ?? { part: plugs[0] ?? maker })?.part?.ref ?? null, order: sure ? 0 : plugs.length ? 1 : 2, why: sure ? sure.why : `its name says so${plugs.length ? `, and it is on ${plugs[0].ref}` : maker ? `. ${maker.ref} ${maker.value} makes it and has no model` : ''}` });
    else if (sure) wanted.push({ net, volts: sure.volts, at: sure.part.ref, order: 0, why: sure.why });
    else if (maker && OUTPUT.test(maker.pads.find((p) => p.net === net)?.name ?? '') && voltsOfPart(maker) !== null && !parts.some((p) => /^L\d/i.test(p.ref) && p.pads.some((pad) => pad.net === net))) wanted.push({ net, volts: voltsOfPart(maker), at: maker.ref, order: 2, why: `${maker.ref} is ${maker.value}. It has no model` });
    else if (isSupplyName(net) || said.length) unread.push({ net, node: nodes[net], why: said[0]?.why ?? 'its name does not say how many volts', order: plugs.length ? 0 : 1 });
  }
  // what comes in from outside first, then the highest, because the others are made from it
  wanted.sort((a, b) => a.order - b.order || Math.abs(b.volts) - Math.abs(a.volts));
  const own = {};
  const hasGround = Object.values(nodes).includes('0');
  const taken = new Set(Object.keys(owners));
  for (const { net, volts, at, why } of hasGround ? wanted : []) {
    const node = nodes[net];
    if (fed.has(node)) continue;
    let name = `Vfeed_${node.replace(/\W/g, '')}`;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `Vfeed_${node.replace(/\W/g, '')}_${n}`;
    taken.add(name.toLowerCase());
    const line = `${name} ${node} 0 ${volts}`;
    feeds.push({ net, node, volts, at, why, line });
    if (at) own[name.toLowerCase()] = at;
    fed.add([line]);
  }
  const open = unread.filter(({ node }) => !fed.has(node)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map(({ order, ...u }) => u);
  const made = wanted.filter(({ net }) => fed.has(nodes[net]) && !feeds.some((f) => f.net === net)).map(({ net, volts }) => {
    const from = fed.from.get(key(nodes[net]));
    return { net, volts, by: owners[from?.toLowerCase()] ?? own[from?.toLowerCase()] ?? null, fed_by: feeds.find((f) => f.line.startsWith(`${from} `))?.net ?? null };
  });
  const lines = [
    ...(feeds.length ? ['* Supplies from outside, and those that a part without a model makes. Change the volts here, or put a star in front to switch one off'] : []),
    ...feeds.flatMap(({ net, volts, why, line }) => [`* ${net} gets ${text(volts)}: ${why}`, line]),
    ...open.flatMap(({ net, node, why }) => [`* ${net} is not fed: ${why}. To feed it, write its volts and take the star away:`, `* Vfeed_${node.replace(/\W/g, '')} ${node} 0 ?`]),
  ];
  return { lines, owners: own, feeds: feeds.map(({ line, ...f }) => f), made, unread: open, no_ground: !hasGround };
}
