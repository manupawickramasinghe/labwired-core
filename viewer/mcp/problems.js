// Plain checks of a circuit before it runs. Each finding says what it rests on. Where a figure or a part is not known,
// a check says nothing about the board, and is listed as not checked instead.
import { C3, labelOf } from '../src/chips.js';
import { number, partOf } from '../src/circuit.js';
import { namesOf, pinByName } from '../src/kicad-chip.js';
import { isPlug } from '../src/kicad-parts.js';
import { isStripLed } from '../src/strips.js';

const LEAST_SERIES = 10; // ohm: less does not limit the current of an LED
const JOINED = 1; // ohm: fuses, ferrite beads and jumpers, nearly the same voltage on both sides
const HIGHEST = 3.6; // V on a pin, see limits.js
const DATASHEET = 'ESP32-C3 Series Datasheet v2.5';
const DATA_HIGH = 0.7; // of its supply: "VIH" in Worldsemi's WS2812B datasheet
/** Small boards that hold the chip have their own resistors on these pins, and a bare chip or a plain module has not */
const PLAIN = /WROOM[-_ ]?02|C3[-_ ]?MINI[-_ ]?1|QFN[-_ ]?32|ESP32-?C3(FH4|FN4)/i;
/** Which pad is EN if the pads have no names: WROOM-02 datasheet v1.7 and MINI-1 datasheet v2.3, both table 3-1, and the chip's own, table 2-8 */
const EN_PADS = [[/WROOM[-_ ]?02/i, '2'], [/MINI[-_ ]?1/i, '8'], [/QFN[-_ ]?32/i, '7']];
const CARRIER = /Super[-_ ]?Mini|XIAO|SEEED|DEV[-_ ]?KIT|WEMOS|LOLIN/i;

const isGround = (node) => /^(0|gnd|ground)$/i.test(node);
const key = (node) => (isGround(node) ? '0' : node.toLowerCase());
const volt = (v) => `${Number(v.toFixed(2))} V`;
const list = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join(''));

/** The voltage that the name of a net promises: '+5V', '/3V3', '12V', 'VBUS' -> number, or null */
export function voltsOfName(net) {
  const name = net?.replace(/^.*\//, '') ?? '';
  if (/^(VBUS|VUSB|USB_VBUS|\+?5V_USB|USB_5V)$/i.test(name)) return 5;
  const [, whole, part] = /^\+?(\d{1,2})V(\d?)$/i.exec(name) ?? /^\+?(\d{1,2})\.(\d)V$/i.exec(name) ?? [];
  return whole === undefined ? null : Number(`${whole}.${part || 0}`);
}

class Circuit {
  /** project: of a Session */
  constructor({ read, made, parts, left, around, leds = [] }) {
    Object.assign(this, { read, made, parts, left, around, chip: read.chip });
    this.elements = [...read.elements.values()].map((tokens) => ({ name: tokens[0], letter: tokens[0][0].toUpperCase(), tokens, nodes: partOf(tokens).nodes.map(key), ref: made?.owners[tokens[0].toLowerCase()] ?? tokens[0] }));
    const lamps = new Set(leds.map((led) => led.element.toLowerCase()));
    for (const e of this.elements) e.led = e.letter === 'D' && (parts ? lamps.has(e.name.toLowerCase()) : /LED/i.test(e.tokens[3] ?? ''));
    this.pins = new Map([...read.pins].map(([pin, node]) => [key(node), pin]));
    // a pin may be on a net of the board without any simulated part
    this.wired = new Map(this.pins);
    if (this.chip === C3) for (const [net, pin] of made?.wired ?? []) if (/^GPIO/.test(pin) && made.nodes[net]) this.wired.set(key(made.nodes[net]), Number(pin.slice(4)));
    // the board's names are better known to a person than those of the circuit
    this.names = new Map([['0', 'GND'], ...read.nodes.map((node) => [key(node), node]), ...Object.entries(made?.nodes ?? {}).filter(([, node]) => node).map(([net, node]) => [key(node), net])]);
    this.volts = this.#rails();
  }

  nameOf(node) { return this.names.get(node) ?? node; }
  at(node) { return this.elements.filter((e) => e.nodes.includes(node)); }
  /** Parts on this node that are on the board but have no model. A connector does nothing by itself */
  unknownAt(node) {
    if (!this.parts) return [];
    return this.left.filter((l) => l.fitted && !isPlug(l.ref) && this.parts.some((p) => p.ref === l.ref && p.pads.some((pad) => pad.net && key(this.made.nodes[pad.net] ?? '') === node))).map((l) => l.ref);
  }

  /** The nodes with a steady voltage that is known -> Map(node -> { volts, from: how it is known }). unfed: the nets whose voltage only their name tells */
  #rails() {
    const known = new Map([['0', { volts: 0, from: 'ground' }]]);
    const learn = (node, volts, from) => !known.has(node) && Boolean(known.set(node, { volts, from }));
    const source = ({ tokens }) => (/\b(sin|pulse|pwl|exp|sffm|am)\b/i.test(tokens.slice(3).join(' ').replace(/\(/g, ' (')) ? null : number(/^dc$/i.test(tokens[3]) ? tokens[4] : tokens[3]));
    const spread = () => {
      for (let more = true; more;) {
        more = false;
        for (const e of this.elements) {
          const [a, b] = e.nodes;
          if (e.letter === 'V') {
            const v = source(e);
            if (v === null) continue;
            if (known.has(b)) more = learn(a, known.get(b).volts + v, `the source ${e.ref}`) || more;
            else if (known.has(a)) more = learn(b, known.get(a).volts - v, `the source ${e.ref}`) || more;
          } else if (e.letter === 'L' || (e.letter === 'R' && number(e.tokens[3]) <= JOINED)) {
            if (known.has(b)) more = learn(a, known.get(b).volts, known.get(b).from) || more;
            else if (known.has(a)) more = learn(b, known.get(a).volts, known.get(a).from) || more;
          } else if (e.letter === 'X' && known.has(e.nodes[2])) {
            const v = /-(3\.3|5\.0)$/.exec(e.tokens.at(-1))?.[1];
            if (v) more = learn(e.nodes[1], known.get(e.nodes[2]).volts + Number(v), `the regulator ${e.ref}`) || more;
          }
        }
      }
    };
    spread();
    const named = Object.entries(this.made?.nodes ?? {}).filter(([net, node]) => node && voltsOfName(net) !== null);
    this.unfed = named.filter(([, node]) => !known.has(key(node)) && this.read.nodes.includes(node)).map(([net, node]) => ({ net, node, volts: voltsOfName(net) }));
    for (const [net, node] of named) learn(key(node), voltsOfName(net), `the name of the net ${net}`);
    spread();
    return known;
  }

  /** The nodes that can give or take a large current: supplies, pins, and what is behind a switch, a coil or a very small resistor */
  get strong() {
    if (this.reached) return this.reached;
    const found = new Set([...this.volts.keys(), ...this.pins.keys(), ...(this.read.supply ? [key(this.read.supply)] : [])]);
    for (let size = -1; size !== found.size;) {
      size = found.size;
      for (const { letter, nodes, tokens, led } of this.elements) {
        const through = (from, to) => { if (found.has(from)) found.add(to); };
        const [a, b, c] = nodes;
        if (['V', 'L', 'S'].includes(letter) || (letter === 'R' && number(tokens[3]) < LEAST_SERIES)) { through(a, b); through(b, a); }
        if (letter === 'D' && !led) { through(a, b); through(b, a); }
        if (letter === 'M' || letter === 'Q') through(c, a); // from its source or emitter
      }
    }
    return (this.reached = found);
  }
}

// ---- the checks. Each gives { findings, skipped: [why it could not look, or not everywhere] } ----

function ledsWithoutResistor(c) {
  const lamps = c.elements.filter((e) => e.led);
  /** The strong node that current reaches from here through other LEDs in a row, and those LEDs */
  const follow = (node, side, seen) => {
    if (c.strong.has(node)) return { node, through: [] };
    for (const e of lamps) {
      if (seen.has(e) || e.nodes[1 - side] !== node) continue;
      const found = follow(e.nodes[side], side, new Set([...seen, e]));
      if (found) return { ...found, through: [e, ...found.through] };
    }
    return null;
  };
  const [findings, skipped, told] = [[], [], new Set()];
  for (const lamp of lamps) {
    if (told.has(lamp)) continue;
    const [plus, minus] = [follow(lamp.nodes[0], 0, new Set([lamp])), follow(lamp.nodes[1], 1, new Set([lamp]))];
    // an end that leads nowhere, without a resistor there
    const loose = [plus, minus].map((end, i) => (end ? null : lamp.nodes[i])).filter((node) => node && !c.at(node).some((e) => e.letter === 'R'));
    const unsure = [...new Set(loose.flatMap((node) => c.unknownAt(node)))];
    if (unsure.length) skipped.push(`${lamp.ref}: it is not known what ${list(unsure)} next to it ${unsure.length > 1 ? 'do' : 'does'}`);
    if (!plus || !minus || plus.node === minus.node || plus.node === '0') continue;
    const [high, low] = [plus, minus].map(({ node }) => c.volts.get(node)?.volts);
    if (high - low < 1) continue; // no light either way
    const chain = [lamp, ...plus.through, ...minus.through];
    chain.forEach((e) => told.add(e));
    const refs = [...new Set(chain.map((e) => e.ref))].sort();
    const pin = [plus.node, minus.node].map((node) => c.pins.get(node)).find((p) => p !== undefined);
    const ends = [plus.node, minus.node].map((node) => `${c.nameOf(node)}${c.pins.has(node) ? ` (${labelOf(c.pins.get(node))})` : ''}`);
    findings.push({
      problem: 'led-without-resistor', severity: pin === undefined ? 'error' : 'warning', refs, net: c.nameOf(lamp.nodes[0]), pin: pin === undefined ? null : labelOf(pin),
      says: `${list(refs)} ${refs.length > 1 ? 'have' : 'has'} no resistor in series, from ${ends.join(' to ')}. ${pin === undefined ? 'Nothing limits the current.' : `Only the pin itself limits the current, with about ${c.chip.drive(pin)} ohm.`}`,
      do: 'Put a resistor in series. Its ohms are the supply minus the voltage of the LED, divided by the current that the LED may have.',
      rests_on: `The circuit of the board: no resistor of ${LEAST_SERIES} ohm or more on that way`,
    });
  }
  const dark = c.left.filter((l) => l.fitted && /^(LED|D)\d/i.test(l.ref) && /LED/i.test(l.value) && !c.parts.some((p) => p.ref === l.ref && isStripLed(p))).map((l) => l.ref);
  if (dark.length) skipped.push(`${list(dark)}: not simulated, so the way of the current is not known`);
  return { findings, skipped };
}

function pullUpsOfI2c(c) {
  const [findings, skipped] = [[], []];
  for (const said of c.around.bare) {
    const [, line, pin] = /^(\w+) \((\w+)\)$/.exec(said);
    const node = [...c.wired].find(([, own]) => labelOf(own) === pin)?.[0];
    const unsure = node === undefined ? [] : c.unknownAt(node).filter((ref) => /^R/i.test(ref));
    if (unsure.length) skipped.push(`${said}: ${list(unsure)} on this line ${unsure.length > 1 ? 'have' : 'has'} no known value`);
    else {
      findings.push({
        problem: 'i2c-without-pull-up', severity: 'warning', refs: c.around.devices.filter((d) => [d.sda, d.scl].includes(pin)).map((d) => d.id), net: node === undefined ? null : c.nameOf(node), pin,
        says: `No resistor pulls up ${line} on ${pin}. The simulation cannot notice that: it takes the bus as pulled up.`,
        do: 'Add a resistor to 3.3 V, 4.7 kohm is usual. Not needed if a module on the bus has them itself; look at its circuit diagram.',
        rests_on: 'The circuit of the board: no resistor of 1 k to 100 k from this line to a supply. I2C parts only pull their lines low',
      });
    }
  }
  if (!c.around.devices.length) skipped.push('no simulated part on an I2C bus');
  return { findings, skipped };
}

/** What holds the net of a pad when nobody drives it -> { up, down: [refs], unsure: [refs] } */
function held(c, chip, pad) {
  const found = { up: [], down: [], unsure: [] };
  if (!pad.net || pad.net.startsWith('unconnected-')) return found;
  const own = c.volts.get(key(c.made.nodes[pad.net] ?? ''))?.volts;
  if (own !== undefined) return { ...found, [own > 2.4 ? 'up' : 'down']: [`the net ${pad.net}`] };
  // pin headers are often marked as not fitted, and soldered on all the same
  const on = (net, but) => c.parts.filter((p) => p !== but && (isPlug(p.ref) || !c.left.some((l) => l.ref === p.ref && !l.fitted)) && p.pads.some((x) => x.net === net));
  const lets = (part) => /^(C|SW?|BTN?|KEY|PB|TP)\d/i.test(part.ref); // capacitors and buttons hold nothing for long
  for (const part of on(pad.net, chip).filter((p) => !lets(p))) {
    const [other, ...more] = part.pads.filter((p) => p.net && p.net !== pad.net);
    const resistor = /^R\d/i.test(part.ref) && other && !more.length;
    const volts = resistor ? c.volts.get(key(c.made.nodes[other.net] ?? ''))?.volts : undefined;
    if (volts !== undefined) (volts > 2.4 ? found.up : found.down).push(part.ref);
    else if (!resistor || !on(other.net, part).every(lets)) found.unsure.push(part.ref);
  }
  return found;
}

function startPins(c) {
  if (c.chip !== C3) return { findings: [], skipped: [`the pins that decide how a chip starts are only known for the ESP32-C3, not for the ${c.chip.name}`] };
  if (!c.parts) return { findings: [], skipped: ['a circuit does not say what the chip has on its enable and boot pins'] };
  const chip = c.parts.find((p) => p.ref === c.made.chip);
  const said = `${chip.value} ${chip.fields.MPN ?? ''} ${chip.footprint}`;
  if (CARRIER.test(said)) return { findings: [], skipped: [`${chip.ref} is a small board of its own, ${chip.value}, with its own resistors on these pins`] };
  if (!PLAIN.test(said)) return { findings: [], skipped: [`it is not known whether ${chip.ref}, ${chip.value}, is a bare chip or has resistors on these pins`] };
  // a pin that is tied to a supply is on the same net as the supply pins, so its name counts first
  const called = (pad) => namesOf(chip, pad).map((name) => (/(^|\/)(CHIP_)?(EN|PU)([/_]|$)/i.test(name) ? 'EN' : pinByName({ ...chip, id: said }, name))).find(Boolean);
  const pins = [...c.made.wired.values()];
  const en = EN_PADS.find(([name]) => name.test(said))?.[1];
  const padOf = (wanted) => chip.pads.find((pad) => called(pad) === wanted) ?? chip.pads.find((pad) => pad.net && c.made.wired.get(pad.net) === wanted)
    // the number only counts if the numbers of the other pads were found to be right too
    ?? (wanted === 'EN' && pins.some((pin) => /^GPIO/.test(pin)) && !chip.pads.some((pad) => pad.name) ? chip.pads.find((pad) => pad.number === en) : undefined);
  const [findings, skipped] = [[], []];
  const look = (pin, judge) => {
    const pad = padOf(pin);
    if (!pad) return void skipped.push(`${pin}: it is not certain which pad of ${chip.ref} this is`);
    const has = held(c, chip, pad);
    if (has.unsure.length) return void skipped.push(`${pin}: it is not known what ${list(has.unsure)} ${has.unsure.length > 1 ? 'do' : 'does'} to it`);
    const found = judge(has);
    if (found) findings.push({ problem: 'start-pin', refs: [chip.ref, ...has.up, ...has.down], net: pad.net?.startsWith('unconnected-') ? null : pad.net, pin, ...found });
  };
  look('EN', ({ up }) => !up.length && {
    severity: 'error', says: `Nothing pulls up EN of ${chip.ref}, so the chip may not start, or start at random.`,
    do: 'Add 10 kohm from EN to 3.3 V, and 1 µF from EN to ground.', rests_on: `${DATASHEET}, Table 2-8: "Do not leave the CHIP_EN pin floating"`,
  });
  look('GPIO9', ({ up, down }) => down.length && !up.length && {
    severity: 'error', says: `${list(down)} pulls GPIO9 low, so the chip waits for a download and does not start its program.`,
    do: 'Take that resistor out, or use another pin.', rests_on: `${DATASHEET}, Table 3-3: GPIO9 must be high at the start for the program to run`,
  });
  look('GPIO2', ({ up, down }) => !up.length && !down.length && {
    severity: 'advice', says: 'Nothing pulls up GPIO2.', do: 'Add 10 kohm from GPIO2 to 3.3 V.', rests_on: `${DATASHEET}, Table 3-3, note 2: "it is recommended to pull this pin up due to glitches"`,
  });
  look('GPIO8', ({ up }) => !up.length && {
    severity: 'advice', says: 'Nothing pulls up GPIO8. The program starts, but loading a new one with GPIO9 held low may fail.', do: 'Add 10 kohm from GPIO8 to 3.3 V.', rests_on: `${DATASHEET}, Tables 3-1 and 3-3: GPIO8 floats at the start, and must be high for a download`,
  });
  return { findings, skipped };
}

function tooMuchOnPins(c) {
  if (c.chip !== C3) return { findings: [], skipped: [`what the pins of the ${c.chip.name} can take is not known here`] };
  const [findings, skipped] = [[], []];
  const add = (node, pin, volts, why, refs = []) => findings.push({
    problem: 'too-much-voltage', severity: 'error', refs, net: c.nameOf(node), pin, says: `${pin} gets ${volt(volts)}: ${why}. It can take ${HIGHEST} V.`,
    do: refs.length ? 'Pull up to 3.3 V instead, or divide the voltage.' : 'Use 3.3 V, a divider or a level shifter.', rests_on: `${DATASHEET}, Tables 5-1 and 5-4: at most 0.3 V above a supply of 3.3 V. The voltage is known from ${why.split(': ').at(-1)}`,
  });
  for (const [node, pin] of c.wired) {
    const rail = c.volts.get(node);
    if (rail) {
      if (rail.volts > HIGHEST) add(node, labelOf(pin), rail.volts, `it is on ${c.nameOf(node)}, known from ${rail.from}`);
      continue;
    }
    const near = c.at(node).filter((e) => !['C', 'S'].includes(e.letter) && !(e.letter === 'M' && e.nodes[1] === node && e.nodes[0] !== node && e.nodes[2] !== node));
    const resistors = near.filter((e) => e.letter === 'R').map((e) => ({ ref: e.ref, ohms: number(e.tokens[3]), rail: c.volts.get(e.nodes.find((n) => n !== node)) }));
    const high = resistors.filter((r) => r.rail?.volts > HIGHEST);
    if (!high.length) continue;
    const unsure = [...c.unknownAt(node), ...near.filter((e) => e.letter !== 'R').map((e) => e.ref), ...resistors.filter((r) => !r.rail || !r.ohms).map((r) => r.ref)];
    if (unsure.length) {
      skipped.push(`${labelOf(pin)}: ${high[0].ref} joins it to ${volt(high[0].rail.volts)}, but it is not known what ${list([...new Set(unsure)])} ${unsure.length > 1 ? 'do' : 'does'} there`);
      continue;
    }
    const sum = (f) => resistors.reduce((total, r) => total + f(r), 0);
    const volts = sum((r) => r.rail.volts / r.ohms) / sum((r) => 1 / r.ohms);
    if (volts > HIGHEST) add(node, labelOf(pin), volts, `${list(high.map((r) => r.ref))} ${high.length > 1 ? 'pull' : 'pulls'} it up to ${volt(high[0].rail.volts)} while nothing drives it low, known from ${high[0].rail.from}`, resistors.map((r) => r.ref));
  }
  const supply = c.read.supply && c.volts.get(key(c.read.supply));
  if (supply?.volts > HIGHEST) add(key(c.read.supply), '3V3', supply.volts, `the supply of the chip is on ${c.nameOf(key(c.read.supply))}, known from ${supply.from}`);
  return { findings, skipped };
}

const VDD = /^(VDD|VCC|\+?5V|V\+)$/i;
function dataOfStrips(c) {
  const [findings, skipped] = [[], []];
  if (!c.around.strips.length) skipped.push('no simulated chain of LEDs with a chip inside');
  for (const { leds: [first], data, type } of c.around.strips) {
    const part = c.parts?.find((p) => p.ref === first);
    if (!part) { skipped.push(`${first}: a circuit does not say what supplies it`); continue; }
    if (type !== 'ws2812' || !/WS2812/i.test(`${part.value} ${part.fields.MPN ?? ''}`)) { skipped.push(`${first}: no figure for the data input of ${part.value}`); continue; }
    const named = part.pads.some((p) => p.name?.trim());
    const pad = part.pads.find((p) => (named ? VDD.test(p.name ?? '') : String(p.number) === '1')); // as in pinsOf() in strips.js
    const rail = pad?.net ? c.volts.get(key(c.made.nodes[pad.net] ?? '')) : undefined;
    if (!rail) { skipped.push(`${first}: its supply voltage is not known`); continue; }
    const least = DATA_HIGH * rail.volts;
    if (least <= 3.3 + 1e-9) continue;
    findings.push({
      problem: 'led-data-too-low', severity: 'warning', refs: [first], net: pad.net, pin: data,
      says: `The data of ${first} comes from ${data} with 3.3 V at most, but on a supply of ${volt(rail.volts)} it asks for ${volt(least)}. Many work all the same, some do not, or only when warm or cold.`,
      do: 'Add a level shifter such as a 74AHCT1G125, or supply the first LED with less voltage.',
      rests_on: `Worldsemi's WS2812B datasheet: a high level is at least 0.7 times the supply. The supply is known from ${rail.from}`,
    });
  }
  return { findings, skipped };
}

/** The nets with the name of a supply, such as +5V, that nothing in this circuit feeds: they are at 0 V -> [{ net, node, volts }], those at a connector first */
export function unfedRails(project) {
  const atPlug = ({ net }) => project.parts.some((p) => isPlug(p.ref) && p.pads.some((pad) => pad.net === net));
  return project.parts ? new Circuit(project).unfed.sort((a, b) => atPlug(b) - atPlug(a)) : [];
}

const CHECKS = [
  ['LEDs without a resistor', ledsWithoutResistor],
  ['pull-up resistors of the I2C bus', pullUpsOfI2c],
  ['enable and boot pins', startPins],
  ['too much voltage on a pin', tooMuchOnPins],
  ['data level of WS2812 LEDs', dataOfStrips],
];
const ORDER = ['error', 'warning', 'advice'];

/** project: of a Session -> { findings: [{ problem, severity, refs, net, pin, says, do, rests_on }], checks: [{ check, found, not_checked: [why] }] } */
export function findProblems(project) {
  const circuit = new Circuit(project);
  const done = CHECKS.map(([check, look]) => ({ check, ...look(circuit) }));
  return {
    findings: done.flatMap((d) => d.findings).sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity)),
    checks: done.map(({ check, findings, skipped }) => ({ check, found: findings.length, not_checked: skipped })),
  };
}
