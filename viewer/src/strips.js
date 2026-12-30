// Chains of LEDs with a chip inside (WS2812, SK6812 and relatives) on a KiCad board, and their colours from the simulator.
//
// One chain is one line of the circuit, so it can be changed, removed or added by hand:
// * leds D1 D2 D3 = ws2812 data=GPIO8
import { readValue } from './kicad-parts.js';

const STRIP_LED = /WS281\d|SK68(12|05)|XL-?\d{4}RGB[CW]|NEOPIXEL/i;
const CLOCKED_LED = /SK9822|APA102/i;
// An RGB SK6812 uses three bytes per LED, like a WS2812; only RGBW and white SK6812 variants use four.
const RGBW_LED = /RGB(?:W|[CNW]W)|SK6812(?:[-_ ]?(?:MINI|SIDE|\d{4}))?[-_ ]?(?:[CNW]?W|WWA|WHITE)(?![A-Z\d])/i;
const TYPES = new Set(['ws2812', 'sk6812']);
const DATA_IN = new Set(['DIN', 'DI', 'DATA_IN', 'IN', 'D_IN']);
const DATA_OUT = new Set(['DOUT', 'DO', 'DATA_OUT', 'OUT', 'D_OUT']);
const RAILS = new Set(['GND', '3V3', 'EN']);

const short = (name) => name?.toUpperCase().replace(/[~{}\s]/g, '') ?? '';
const footprintOf = (part) => (part.footprint ?? '').replace(/^[^:]*:/, '');
const saysPart = (part) => `${part.value ?? ''} ${part.fields?.MPN ?? ''} ${footprintOf(part)}`;
const typeOf = (part) => (RGBW_LED.test(saysPart(part)) ? 'sk6812' : 'ws2812');
const cleanNet = (net) => (net && !net.startsWith('unconnected-') ? net : null);

/** Is this part a single-wire LED with a chip inside? Clocked ones (SK9822, APA102) are not */
export const isStripLed = (part) => STRIP_LED.test(saysPart(part)) && !CLOCKED_LED.test(saysPart(part));

/** Data in and data out pads by pin name, or Worldsemi's 5050 WS2812B datasheet numbers when no pin is named */
function pinsOf(part) {
  if (part.pads.some((p) => p.name?.trim())) return { din: part.pads.find((p) => DATA_IN.has(short(p.name))), dout: part.pads.find((p) => DATA_OUT.has(short(p.name))) };
  if (/WS2812B/i.test(part.value ?? '') && /5\.0x5\.0|5050/i.test(footprintOf(part))) {
    return { din: part.pads.find((p) => String(p.number) === '4'), dout: part.pads.find((p) => String(p.number) === '2') };
  }
  return {};
}

/**
 * board: from readBoard(). left, wired: from circuitFromBoard()
 * -> { lines: [text for the circuit], left: without the simulated LEDs, and with reasons for the ones that stay }
 */
export function stripsOf(board, { left, wired }) {
  const fitted = board.parts.filter((p) => !p.dnp && !left.some((l) => l.ref === p.ref && !l.fitted));
  const isRail = (net) => RAILS.has(wired.get(net)) || /^\/?(GND|\+?(3V3|3\.3V|5V|VCC|VDD))$/i.test(net);
  const resistors = fitted.filter((p) => /^R\d/i.test(p.ref) && p.pads.length === 2)
    .map((p) => ({ nets: p.pads.map((pad) => cleanNet(pad.net)), ohms: readValue(p.value) }))
    .filter((r) => r.nets[0] && r.nets[1] && r.nets[0] !== r.nets[1] && r.ohms !== null && r.ohms <= 1000);
  const beyond = (net) => resistors.filter((r) => r.nets.includes(net)).map((r) => r.nets.find((n) => n !== net)).filter((n) => !isRail(n));
  const near = (net) => (net ? [net, ...beyond(net)] : []);
  const gpio = (net) => near(net).map((n) => wired.get(n)).find((pin) => /^GPIO/.test(pin));

  const leds = board.parts.filter((p) => left.some((l) => l.ref === p.ref && l.fitted) && isStripLed(p)).map((part) => {
    const { din, dout } = pinsOf(part);
    const [dinNet, doutNet] = [cleanNet(din?.net), cleanNet(dout?.net)];
    return { ref: part.ref, type: typeOf(part), din, dinNet, doutNets: near(doutNet), pin: gpio(dinNet) };
  });

  const [reasons, starters, onPin] = [new Map(), [], new Map()];
  for (const led of leds.filter((l) => l.pin)) {
    if (onPin.has(led.pin)) reasons.set(led.ref, `its data pin is shared with ${onPin.get(led.pin)}, which is not simulated`);
    else { onPin.set(led.pin, led.ref); starters.push(led); }
  }

  const [lines, inChain] = [[], new Set()];
  for (const first of starters) {
    const chain = [first];
    inChain.add(first.ref);
    for (let cur = first; cur.doutNets.length;) {
      const [next, ...others] = leds.filter((l) => !inChain.has(l.ref) && !reasons.has(l.ref) && !starters.includes(l) && l.dinNet && cur.doutNets.includes(l.dinNet));
      if (!next) break;
      for (const other of others) reasons.set(other.ref, `its data pin is shared with ${next.ref}, which is not simulated`);
      if (next.type !== first.type) { reasons.set(next.ref, 'a different kind of LED than the one before it in the chain'); break; }
      chain.push(next);
      inChain.add(next.ref);
      cur = next;
    }
    lines.push(`* leds ${chain.map((l) => l.ref).join(' ')} = ${first.type} data=${first.pin}`);
  }

  for (const led of leds.filter((l) => !inChain.has(l.ref) && !reasons.has(l.ref))) {
    const afterUnsimulated = led.dinNet && leds.some((prev) => prev !== led && !inChain.has(prev.ref) && prev.doutNets.includes(led.dinNet));
    reasons.set(led.ref, !led.din ? 'its data pin is not known' : afterUnsimulated ? 'the LED before it in the chain is not simulated' : 'its data pin is not connected to a pin of the chip');
  }
  return { lines, left: left.filter((l) => !inChain.has(l.ref)).map((l) => (reasons.has(l.ref) ? { ...l, why: reasons.get(l.ref) } : l)) };
}

/**
 * The LED chains that a circuit names, one a line. lines: of the circuit. pins: the GPIOs that a circuit can use (numbers)
 * -> [{ id, type, data: 'GPIO8', leds: ['D1', 'D2'] }]
 */
export function readStrips(lines, pins) {
  const [strips, seen] = [[], new Set()];
  lines.forEach((line, i) => {
    const refuse = (why) => { throw new Error(`Line ${i + 1}: ${why}`); };
    const match = /^\s*\*\s*leds\b([^=]*)(?:=\s*(\S*)\s*(.*))?$/i.exec(line);
    if (!match || match[2] === undefined) return;
    const leds = match[1].trim().split(/\s+/).filter(Boolean);
    if (!leds.length) refuse('name the LEDs of the chain before "=", such as "* leds D1 D2 = ws2812 data=GPIO8".');
    if (leds.length > 256) refuse('a chain can have at most 256 LEDs.');
    const type = match[2].toLowerCase();
    if (!TYPES.has(type)) refuse(`"${match[2]}" is not an LED strip type that is known here. Known are ws2812 and sk6812.`);
    for (const led of leds) {
      if (seen.has(led)) refuse(`${led} is named twice: each LED can appear once only.`);
      seen.add(led);
    }
    const said = Object.fromEntries(match[3].split(/\s+/).filter(Boolean).map((word) => word.toLowerCase().split('=')));
    if (!said.data) refuse('say which pin of the chip sends the data, such as data=GPIO8.');
    const gpio = /^(?:gpio|io)(\d+)$/i.exec(said.data);
    if (!gpio || !pins.includes(Number(gpio[1]))) refuse(`"${said.data}" is not a GPIO pin of this chip that a circuit can use, such as data=GPIO8.`);
    const data = `GPIO${Number(gpio[1])}`;
    if (strips.some((s) => s.data === data)) refuse(`two LED chains cannot use the same pin (${data}).`);
    strips.push({ id: leds[0], type, data, leds });
  });
  return strips;
}

/** For the simulator's description of the system */
export const externalStrips = (strips) => strips.map(({ id, type, data, leds }) => ({ id, type, connection: 'gpio', config: { data_pin: data, num_pixels: leds.length } }));

/** Wire bytes from the simulator -> [{ r, g, b, w } | null], one for each LED of the chain */
export function coloursOf(strip, bytes) {
  const [seen, wide] = [bytes ?? [], strip.type === 'sk6812' ? 4 : 3];
  return strip.leds.map((_, i) => {
    const at = i * wide;
    if (seen.length < at + wide) return null;
    return wide === 4 ? { r: seen[at], g: seen[at + 1], b: seen[at + 2], w: seen[at + 3] } : { r: seen[at + 1], g: seen[at], b: seen[at + 2], w: 0 };
  });
}
