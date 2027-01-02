// Which chip a KiCad board has, and which of its pins is behind a pad. A wrong pin is worse than one that is not connected.
import { C3, CHIPS, ESP8266, S3, labelOf, listOf, names, pinCalled } from './chips.js';

/** gpio: { pad: GPIO }. ground, supply: pads that say whether a board really numbers its pads this way */
const column = (first, ...gpios) => Object.fromEntries(gpios.map((gpio, i) => [first + i, gpio]));
const PACKAGES = [
  {
    // Seeed's wiki, "Getting Started with Seeed Studio XIAO ESP32C3", table "Pin Map", says which GPIO D0 to D10 are.
    // Pads 1 to 11 are D0 to D10, 12 is 3V3 and 13 GND in Seeed's own KiCad library (Seeed-Studio/OPL_Kicad_Library)
    name: /XIAO|SEEED|113991054/i, // the last is Seeed's order number
    gpio: column(1, 2, 3, 4, 5, 6, 7, 21, 20, 8, 9, 10),
    supply: [12],
    ground: [13],
  },
  {
    // Espressif, ESP32-C3-WROOM-02 & WROOM-02U Datasheet v1.7, table 3-1
    name: /C3[-_ ]?WROOM[-_ ]?02/i,
    gpio: { ...column(3, 4, 5, 6, 7, 8, 9), ...column(10, 10, 20, 21, 18, 19, 3, 2, 1, 0) },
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
];
const S3_PACKAGES = [
  {
    // Espressif, ESP32-S3-WROOM-1 & WROOM-1U Datasheet, table 3-1 (Pin Definitions)
    // Pads 28-30 (IO35-37) are wired internally to Octal PSRAM on -R8/-R16V modules; pad 3 is EN.
    name: /S3[-_ ]?WROOM[-_ ]?1/i,
    gpio: {
      4: 4, 5: 5, 6: 6, 7: 7, 8: 15, 9: 16, 10: 17, 11: 18, 12: 8, 13: 19, 14: 20,
      15: 3, 16: 46, 17: 9, 18: 10, 19: 11, 20: 12, 21: 13, 22: 14, 23: 21, 24: 47, 25: 48, 26: 45, 27: 0,
      28: 35, 29: 36, 30: 37, 31: 38, 32: 39, 33: 40, 34: 41, 35: 42, 36: 44, 37: 43, 38: 2, 39: 1,
    },
    supply: [2],
    ground: [1, 40, 41],
  },
  {
    // Espressif, ESP32-S3-MINI-1 & MINI-1U Datasheet, table 3-1 (Pin Definitions)
    // Pad 26 (IO26) is excluded with GPIO26-32 flash/PSRAM pins; pad 45 is EN.
    name: /S3[-_ ]?MINI[-_ ]?1/i,
    gpio: {
      ...column(4, ...Array.from({ length: 22 }, (_, i) => i)),
      27: 47, 28: 33, 29: 34, 30: 48, 31: 35, 32: 36, 33: 37, 34: 38,
      35: 39, 36: 40, 37: 41, 38: 42, 39: 43, 40: 44, 41: 45, 44: 46,
    },
    supply: [3],
    ground: [1, 2, 42, 43, ...Array.from({ length: 20 }, (_, i) => 46 + i)],
  },
];
// the same tables name these pins by their first function
const FUNCTIONS = { XTAL_32K_P: 0, XTAL_32K_N: 1, MTMS: 4, MTDI: 5, MTCK: 6, MTDO: 7, U0RXD: 20, RXD0: 20, U0TXD: 21, TXD0: 21 };
// Espressif, ESP32-S3 Series Datasheet v1.9, table 2-1
const S3_FUNCTIONS = { XTAL_32K_P: 15, XTAL_32K_N: 16, 'USB_D-': 19, 'USB_D+': 20, MTCK: 39, MTDO: 40, MTDI: 41, MTMS: 42, U0TXD: 43, TXD0: 43, U0RXD: 44, RXD0: 44 };
// Ai-Thinker ESP-12E/12F (22 pads) and ESP-07 (16 pads, without bottom flash pads 9-14).
// Pad 2 is ADC (TOUT/A0, 0-1 V only), pad 3 is EN (CH_PD), pad 8 is VCC (3V3).
// Boot straps: GPIO0 HIGH for flash boot (LOW for UART download), GPIO2 HIGH, GPIO15 LOW.
export const ESP8266_BOOT_NOTES = { ...ESP8266.bootNotes };
const ESP8266_PACKAGES = [
  {
    name: /ESP[-_ ]?12[EF]?(?![\dA-Z])/i,
    gpio: {
      4: 16, 5: 14, 6: 12, 7: 13, 9: 11, 10: 7, 11: 9, 12: 10, 13: 8, 14: 6,
      16: 15, 17: 2, 18: 0, 19: 4, 20: 5, 21: 3, 22: 1,
    },
    extra: { 1: 'RST', 2: 'A0', 3: 'EN' },
    supply: [8],
    ground: [15],
  },
  {
    name: /ESP[-_ ]?07(?![\dA-Z])/i,
    gpio: {
      4: 16, 5: 14, 6: 12, 7: 13,
      10: 15, 11: 2, 12: 0, 13: 4, 14: 5, 15: 3, 16: 1,
    },
    extra: { 1: 'RST', 2: 'A0', 3: 'EN' },
    supply: [8],
    ground: [9],
  },
];
// ESP8266EX Datasheet v7.0, table 2-1
const ESP8266_FUNCTIONS = {
  U0TXD: 1, TXD0: 1, TXD: 1, U0RXD: 3, RXD0: 3, RXD: 3,
  SD_CLK: 6, SCLK: 6, SD_DATA0: 7, SD_DATA1: 8, SD_DATA2: 9, SD_DATA3: 10, SD_CMD: 11,
  MTDI: 12, MTCK: 13, MTMS: 14, MTDO: 15, XPD_DCDC: 16,
};
// tinyAVR 0/1-series numbered package pinouts (only applied when pads are unnamed and GND/VDD match)
const ATTINY_PACKAGES = [
  {
    // Microchip DS40002318: ATtiny402 SOIC-8
    chipId: 'attiny402',
    name: /SOIC[-_ ]?8|SOP[-_ ]?8|SSOP[-_ ]?8/i,
    pins: { 1: '3V3', 2: 'PA6', 3: 'PA7', 4: 'PA1', 5: 'PA2', 6: 'PA0', 7: 'PA3', 8: 'GND' },
    supply: [1],
    ground: [8],
  },
  {
    // Microchip DS40001934: ATtiny816 SOIC-20
    chipId: 'attiny816',
    name: /SOIC[-_ ]?20|SOP[-_ ]?20|SSOP[-_ ]?20/i,
    pins: {
      1: '3V3', 2: 'PA4', 3: 'PA5', 4: 'PA6', 5: 'PA7',
      6: 'PB5', 7: 'PB4', 8: 'PB3', 9: 'PB2', 10: 'PB1',
      11: 'PB0', 12: 'PC0', 13: 'PC1', 14: 'PC2', 15: 'PC3',
      16: 'PA3', 17: 'PA2', 18: 'PA1', 19: 'PA0', 20: 'GND',
    },
    supply: [1],
    ground: [20],
  },
];
const [XIAO] = PACKAGES;

// No maker's document says how the pads of a SuperMini are numbered, and people do it in many ways.
// Its two rows, from the USB socket on, are always the same, as printed on the board
const SUPERMINI = /Super[-_ ]?Mini/i;
const ROWS = [['5V', 'GND', '3V3', 'GPIO4', 'GPIO3', 'GPIO2', 'GPIO1', 'GPIO0'], ['GPIO5', 'GPIO6', 'GPIO7', 'GPIO8', 'GPIO9', 'GPIO10', 'GPIO20', 'GPIO21']];
const LAYOUTS = [ROWS, ROWS.toReversed()].flatMap(([a, b]) => [a, a.toReversed()].flatMap((first) => [b, b.toReversed()].map((second) => [...first, ...second])));

const NAMES_C3 = C3.part;
const NAMES_S3 = S3.part;
// "ESP32" alone does not say which one; ESP32-S3 is supported, while ESP32-S2/S31/etc. are not
const OTHER = /ESP32[-_ ]?(S[0-24-9]|S3\d|[HP]\d|C[24-9]|WROOM|WROVER|PICO|SOLO)|ESP8266|ESP-?(01|07|12)|STM32|CH32|GD32|RP2040|RP2350|NRF5|SAMD|ATMEGA|ATTINY/i;
const CHIP_PADS = 14; // the smallest board with this chip, the XIAO, has so many

const footprintOf = (part) => part.footprint.split(':').at(-1); // without the name of its library
/** The value says what is fitted. The footprint only counts if the value names no chip, because footprints are borrowed */
const valueOf = (part) => `${part.value} ${part.fields.MPN ?? ''}`;
const namesC3 = (part) => NAMES_C3.test(valueOf(part)) || (NAMES_C3.test(footprintOf(part)) && !OTHER.test(valueOf(part)) && !NAMES_S3.test(valueOf(part)));
const namesS3 = (part) => NAMES_S3.test(valueOf(part)) || (NAMES_S3.test(footprintOf(part)) && !OTHER.test(valueOf(part)) && !NAMES_C3.test(valueOf(part)));
const looksLikeChip = (part) => /^[UMA]/i.test(part.ref) || part.pads.length >= CHIP_PADS;

/** The chip that can run here in this part, alone or on a small board, see chips.js; or undefined. It can have any reference, but then it must look like one */
export function chipIn(part) {
  if (!looksLikeChip(part)) return undefined;
  if (namesC3(part)) return C3;
  if (namesS3(part)) return S3;
  return CHIPS.find((chip) => chip !== C3 && chip !== S3 && chip.part.test(valueOf(part)));
}

/** A chip on the board that cannot run programs here yet, or undefined */
export const findOtherChip = (parts) => parts.find((p) => looksLikeChip(p) && OTHER.test(valueOf(p)));

/** Why a board has no chip that can run here */
export function whyNoChip(parts) {
  const other = findOtherChip(parts);
  const only = `These chips can run here: ${listOf(names)}.`;
  if (!other) return `No chip that can run was found on this board. ${only}`;
  const borrowed = NAMES_C3.test(footprintOf(other))
    ? ', although its footprint is named after the ESP32-C3'
    : NAMES_S3.test(footprintOf(other))
      ? ', although its footprint is named after the ESP32-S3'
      : '';
  return `No chip that can run was found on this board: ${other.ref} is ${other.value || other.fields.MPN}${borrowed}. ${only}`;
}

const isGround = (net) => /GND|VSS/i.test(net);
const unused = (chip, pad) => /^unconnected-\((.*)-Pad/.exec(pad.net)?.[1].slice(chip.ref.length + 1);

/** The names of a pin: the pad's own, that in the net that KiCad makes for an unused pin, or a "number" such as IO3 */
export const namesOf = (chip, pad) => [pad.name, unused(chip, pad), ...(/[A-Z]/i.test(pad.number) ? [pad.number] : [])].filter(Boolean);

/** 'IO8', 'GPIO8/LED', 'G8', 'MTDO', and on a XIAO C3 also 'D5' -> 'GPIO8', '3V3', 'GND' or undefined */
export function pinByName(chip, said, kind = C3) {
  if (/^(VCC_)?\+?3[V.]3V?(_OUT)?(_\d+)?$/i.test(said)) return '3V3';
  if (/^G(ND)?(_\d+)?$/i.test(said)) return 'GND';
  const gpio = /(?:^|[^A-Z\d])(?:GPIO|IO|GP)_?(\d+)(?!\d)|^G(\d+)$/i.exec(said);
  const d = kind === C3 && XIAO.name.test(chip.id) && /(?:^|[/_ ])D(\d+)(?=$|[/_ ])/i.exec(said)?.[1];
  const fns = kind === S3 ? S3_FUNCTIONS : FUNCTIONS;
  // D0 to D10 are printed on the XIAO. A GPIO beside it can be that of another XIAO, such as GPIO1_A0_D0 of the one with an ESP32-S3
  const found = d ? XIAO.gpio[Number(d) + 1] : gpio ? Number(gpio[1] ?? gpio[2]) : fns[said.toUpperCase()];
  return kind.pins.includes(found) ? `GPIO${found}` : undefined;
}

/** A symbol of the XIAO that is in use on real boards calls both pad 4 and pad 5 D3. Then nobody knows, also about one that is alone in use */
export const isNamedTwice = (chip, pad, pin, kind = C3) => kind === C3 && XIAO.name.test(chip.id) && /^GPIO/.test(pin) && pad.number <= 14 // the pads below repeat some
  && chip.pads.some((p) => p !== pad && p.number <= 14 && namesOf(chip, p).some((said) => pinByName(chip, said, kind) === pin));

/** On many footprints of small boards, pads are called what is printed next to them: 5V, G, 3.3, and just 4 for GPIO4 */
function pinByPrint(chip, pad, kind = C3) {
  if (kind !== C3) return undefined;
  for (const label of [(p) => p.name?.replace(/_\d+$/, ''), (p) => p.number]) {
    const all = chip.pads.map(label);
    const has = (...names) => names.some((n) => all.includes(n));
    // plain counting would have 11 to 17, which this chip keeps for its flash memory
    if (!has('5V') || !has('3.3', '3.3V', '3V3') || !has('20', '21') || has('11', '12', '13', '14', '15', '16', '17')) continue;
    const said = label(pad);
    if (/^3[.V]3V?$/.test(said)) return '3V3';
    if (/^\d+$/.test(said) && kind.pins.includes(Number(said))) return `GPIO${Number(said)}`;
  }
  return undefined;
}

/** { pad number: pin } for a chip whose pads are only numbered, or undefined if it is not certain how */
function numbering(chip, kind = C3) {
  const said = chip.pads.map((p) => ({ number: Number(p.number), net: p.net, pin: namesOf(chip, p).map((name) => pinByName(chip, name, kind)).find((pin) => /^GPIO/.test(pin)) }));
  const named = said.filter((p) => p.pin);
  /** Ground is where it should be, and no name says otherwise */
  const fits = (pins) => named.every((p) => p.pin === pins[p.number])
    && said.some((p) => pins[p.number] === 'GND' && isGround(p.net)) && !said.some((p) => pins[p.number] === '3V3' && isGround(p.net));
  if (kind === C3 && SUPERMINI.test(chip.id)) {
    // ground and 3.3 V side by side show how one row runs. For the other, the board has to name at least one pin
    const possible = LAYOUTS.map((pins) => Object.fromEntries(pins.map((pin, i) => [i + 1, pin]))).filter(fits)
      .filter((pins) => named.length || said.some((p) => pins[p.number] === '3V3' && /3[V.]3|VCC|VDD/i.test(p.net)));
    // a pin counts if every way that is still possible has it on this pad
    return possible.length ? Object.fromEntries(Object.entries(possible[0]).filter(([pad, pin]) => possible.every((pins) => pins[pad] === pin))) : undefined;
  }
  const table = kind === S3 ? S3_PACKAGES : PACKAGES;
  const called = (text) => table.find((p) => p.name.test(text));
  const known = called(chip.footprint) ?? called(chip.value);
  if (!known) return undefined;
  const pins = Object.fromEntries([...known.supply.map((n) => [n, '3V3']), ...known.ground.map((n) => [n, 'GND']), ...Object.entries(known.gpio).map(([n, gpio]) => [n, `GPIO${gpio}`])]);
  return fits(pins) ? pins : undefined;
}

/** For pads without a name -> 'GPIO8', '3V3', 'GND', '5V' or undefined */
export const pinByNumber = (chip, pad, kind = C3) => pinByPrint(chip, pad, kind) ?? numbering(chip, kind)?.[pad.number];

/** 'PA5', 'GP0', 'P0.02', 'GPIO4', 'A0', '3V3', 'GND' or undefined, for chips other than ESP32-C3/S3 */
export function pinOfOther(chip, part, pad) {
  if (chip === ESP8266) {
    for (const said of namesOf(part, pad)) {
      if (/^(A0|TOUT|ADC(_?0)?)$/i.test(said)) return 'A0';
      if (/^(VCC|VDD|\+?3(V3|\.3V?))$/i.test(said)) return '3V3';
      if (/^(GND|VSS)(_\d+)?$/i.test(said)) return 'GND';
      if (/^(CH_?PD|CHIP_?EN|EN)$/i.test(said)) return 'EN';
      const gpio = /(?:^|[^A-Z\d])(?:GPIO|IO)_?(\d+)(?!\d)/i.exec(said);
      const num = gpio ? Number(gpio[1]) : ESP8266_FUNCTIONS[said.toUpperCase()];
      if (num !== undefined && chip.pins.includes(num)) return labelOf(num);
    }
    const called = (text) => ESP8266_PACKAGES.find((p) => p.name.test(text));
    const known = called(part.footprint) ?? called(part.value);
    if (!known) return undefined;
    const map = {
      ...Object.fromEntries(known.supply.map((n) => [n, '3V3'])),
      ...Object.fromEntries(known.ground.map((n) => [n, 'GND'])),
      ...known.extra,
      ...Object.fromEntries(Object.entries(known.gpio).map(([n, g]) => [n, `GPIO${g}`])),
    };
    const fits = part.pads.some((p) => map[Number(p.number)] === 'GND' && isGround(p.net))
      && !part.pads.some((p) => map[Number(p.number)] === '3V3' && isGround(p.net));
    return fits ? map[Number(pad.number)] : undefined;
  }
  // on the symbols of small boards, such as the Blue Pill, the pins are called as printed: A5, and G or 3.3
  const printed = !part.pads.some((p) => /^P[A-I]\d/i.test(p.name ?? ''));
  for (const said of namesOf(part, pad)) {
    const pin = pinCalled(chip, printed && /^[A-D]\d{1,2}$/.test(pad.name ?? '') ? `P${pad.name}` : said);
    if (pin !== undefined) return labelOf(pin);
    if (/^(VDD(A|IO|_\d+)?|VIO(_\d+)?|VCC|IOVDD|\+?3(V3|\.3V?))$/i.test(said)) return '3V3';
    if (/^(VSS(A|_\d+)?|GND(_\d+)?|G)$/i.test(said)) return 'GND';
  }
  const tiny = ATTINY_PACKAGES.find((p) => p.chipId === chip?.id && (p.name.test(part.footprint) || p.name.test(part.value)));
  if (tiny) {
    const fits = part.pads.some((p) => tiny.ground.includes(Number(p.number)) && isGround(p.net))
      && !part.pads.some((p) => tiny.supply.includes(Number(p.number)) && isGround(p.net));
    return fits ? tiny.pins[Number(pad.number)] : undefined;
  }
  return undefined;
}
