// Which pin of an ESP32-C3 is behind a pad of a KiCad board. A wrong pin is worse than one that is not connected.
import { PINS } from './circuit.js';

/** gpio: { pad: GPIO }. ground, supply: pads that say whether a board really numbers its pads this way */
const column = (first, ...gpios) => Object.fromEntries(gpios.map((gpio, i) => [first + i, gpio]));
const PACKAGES = [
  {
    // Seeed's wiki, "Getting Started with Seeed Studio XIAO ESP32C3", table "Pin Map", says which GPIO D0 to D10 are.
    // Pads 1 to 11 are D0 to D10, 12 is 3V3 and 13 GND in Seeed's own KiCad library (Seeed-Studio/OPL_Kicad_Library)
    name: /XIAO/i,
    gpio: column(1, 2, 3, 4, 5, 6, 7, 21, 20, 8, 9, 10),
    supply: [12],
    ground: [13],
  },
  {
    // Espressif, ESP32-C3-WROOM-02 & WROOM-02U Datasheet v1.7, table 3-1
    name: /C3[-_ ]?WROOM[-_ ]?02/i,
    gpio: column(3, 4, 5, 6, 7, 8, 9, undefined, 10, 20, 21, 18, 19, 3, 2, 1, 0),
    supply: [1],
    ground: [9, 19],
  },
  {
    // Espressif, ESP32-C3-MINI-1 & MINI-1U Datasheet v2.3, table 3-1
    name: /C3[-_ ]?MINI[-_ ]?1/i,
    gpio: { 5: 2, 6: 3, 12: 0, 13: 1, 16: 10, ...column(18, 4, 5, 6, 7, 8, 9), 26: 18, 27: 19, 30: 20, 31: 21 },
    supply: [3],
    ground: [1, 2, 11, 14, ...Array.from({ length: 18 }, (_, i) => 36 + i)],
  },
  {
    // Espressif, ESP32-C3 Series Datasheet v2.5, table 2-1 and the consolidated pin overview
    name: /QFN[-_ ]?32/i,
    gpio: { 4: 0, 5: 1, 6: 2, 8: 3, 9: 4, 10: 5, 12: 6, 13: 7, 14: 8, 15: 9, 16: 10, 25: 18, 26: 19, 27: 20, 28: 21 },
    supply: [2, 3, 11, 17],
    ground: [33],
  },
  {
    // No maker's document, and people number this board in at least five ways: see `sure` below
    name: /Super[-_ ]?Mini/i,
    gpio: { ...column(4, 4, 3, 2, 1, 0), ...column(9, 5, 6, 7, 8, 9, 10, 20, 21) },
    supply: [3],
    ground: [2],
    sure: [[4, 8], [9, 16]], // only if the board itself names a pin in each of its two rows
  },
];
// the same tables name these pins by their first function
const FUNCTIONS = { XTAL_32K_P: 0, XTAL_32K_N: 1, MTMS: 4, MTDI: 5, MTCK: 6, MTDO: 7, U0RXD: 20, RXD0: 20, U0TXD: 21, TXD0: 21 };
const [XIAO] = PACKAGES;

const C3 = /(ESP(32)?|XIAO|WEMOS|LOLIN)[-_ ]?C3/i;
// "ESP32" alone does not say which one
const OTHER = /ESP32[-_ ]?([SHP]\d|C[24-9]|WROOM|WROVER|PICO|SOLO)|ESP8266|ESP-?(01|07|12)|STM32|RP2040|RP2350|NRF5|SAMD|ATMEGA|ATTINY/i;
const CHIP_PADS = 14; // the smallest board with this chip, the XIAO, has so many

/** The value says what is fitted. The footprint only counts if the value names no chip, because footprints are borrowed */
const valueOf = (part) => `${part.value} ${part.fields.MPN ?? ''}`;
const namesC3 = (part) => C3.test(valueOf(part)) || (C3.test(part.footprint) && !OTHER.test(valueOf(part)));
const looksLikeChip = (part) => /^[UMA]/i.test(part.ref) || part.pads.length >= CHIP_PADS;

/** Is this part an ESP32-C3, alone or on a small board? It can have any reference, but then it must look like one */
export const isC3 = (part) => namesC3(part) && looksLikeChip(part);

/** Why a board has no chip that can run here */
export function whyNoChip(parts) {
  const other = parts.find((p) => looksLikeChip(p) && OTHER.test(valueOf(p)));
  const only = 'For now, only boards with that chip can run.';
  if (!other) return `No ESP32-C3 was found on this board. ${only}`;
  const borrowed = C3.test(other.footprint) ? ', although its footprint is named after the ESP32-C3' : '';
  return `No ESP32-C3 was found on this board: ${other.ref} is ${other.value || other.fields.MPN}${borrowed}. ${only}`;
}

/** The name of a pin, from the pad or from the net that KiCad makes for an unused pin */
export const namesOf = (chip, pad) => [pad.name, /^unconnected-\((.*)-Pad/.exec(pad.net)?.[1].slice(chip.ref.length + 1)].filter(Boolean);

/** 'IO8', 'GPIO8/LED', 'MTDO', and on a XIAO also 'D5' -> 'GPIO8', or undefined */
export function pinByName(chip, said = '') {
  if (/^\+?3V3_OUT$/i.test(said)) return '3V3'; // Seeed's name for it
  const gpio = /(?:^|[^A-Z\d])(?:GP)?IO_?(\d+)(?!\d)/i.exec(said)?.[1];
  const d = XIAO.name.test(chip.id) && /(?:^|[/_ ])D(\d+)(?=$|[/_ ])/i.exec(said)?.[1];
  const found = gpio !== undefined ? Number(gpio) : d ? XIAO.gpio[Number(d) + 1] : FUNCTIONS[said.toUpperCase()];
  return PINS.includes(found) ? `GPIO${found}` : undefined;
}

/**
 * The same by the number of the pad, also '3V3' and 'GND', for pads without a name.
 * Only if the board has ground where the table has it, and no name on it says otherwise
 */
export function pinByNumber(chip, pad) {
  const named = (text) => PACKAGES.find((p) => p.name.test(text));
  const known = named(chip.footprint) ?? named(chip.value);
  const nets = (numbers) => chip.pads.filter((p) => p.net && numbers.includes(Number(p.number))).map((p) => p.net);
  const isGround = (net) => /GND|VSS/i.test(net);
  if (!known || !nets(known.ground).some(isGround) || nets(known.supply).some(isGround)) return undefined;
  const said = chip.pads.map((p) => ({ number: Number(p.number), pin: namesOf(chip, p).map((name) => pinByName(chip, name)).find((pin) => /^GPIO/.test(pin)) })).filter((p) => p.pin);
  if (said.some((p) => p.pin !== `GPIO${known.gpio[p.number]}`)) return undefined;
  if (known.sure?.some(([from, to]) => !said.some((p) => p.number >= from && p.number <= to))) return undefined;
  const number = Number(pad.number);
  if (known.supply.includes(number)) return '3V3';
  return known.ground.includes(number) ? 'GND' : known.gpio[number] === undefined ? undefined : `GPIO${known.gpio[number]}`;
}
