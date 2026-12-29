// What warms the parts of an own board, from their simulated voltage and current, and by how much, from datasheets.
// A part without a figure from a datasheet gets its power only, or is left out. Nothing is guessed.

const imperial = (size) => new RegExp(`(?<!\\d)${size}(?!\\d|Metric)`); // KiCad names both: R_0603_1608Metric, but R_0201_0603Metric

// Chip resistors: the degrees per watt that the rating assumes, (155 - 70 °C) / rated watts at 70 °C, from the Vishay
// CRCW datasheet 20035 of 14-Apr-2026. The lower values were measured on a test board: Vishay application note 28844.
const RESISTORS = [
  ['0402', [850, 850]], ['0603', [250, 680]], ['0805', [340, 340]], ['1206', [157, 340]], ['1210', [170, 170]], ['2010', [113, 113]], ['2512', [85, 85]],
].map(([size, perWatt]) => [imperial(size), perWatt]);
const LEDS = [[imperial('0603'), [550, 800]]]; // Vishay VLMW1300 (82435) and VLMW1320 (80506)
const DIODES = [
  [/SOD-?123(?!F)/i, [440, 440]], // Vishay 1N4448W (86362)
  [/D_SMA(?![a-z])|DO-214AC/i, [75, 88]], // Vishay S1 (88711) and SS12 to SS16 (88746), each pad on 5 x 5 mm of copper
];
const figureOf = (list, footprint) => list.find(([size]) => size.test(footprint))?.[1];

const RATED = 'How warm it gets for each watt depends on its size and the copper around it: figures from Vishay for parts of this size.';
const NO_FIGURE = 'There is no figure here for how warm a part of this kind and size gets, so only the power is shown.';
const byList = (list, footprint, note) => {
  const perWatt = figureOf(list, footprint);
  return { perWatt, note: `${note} ${perWatt ? RATED : NO_FIGURE}` };
};

/** [what the part number says, what warms it]. in and across are pairs of nodes */
const KNOWN = [
  [/ESP32-?C3/i, 'V', ([, rail], name) => ({
    causes: [{ across: [rail, '0'], wire: name }],
    note: 'Its supply voltage times its current. That is an estimate from the datasheet, for the time that the program runs and waits. Sleep modes are not simulated. Espressif gives no figure for how warm the chip gets per watt.',
  })],
  [/AMS1117/i, 'X', ([, input, output, ground], name) => ({
    causes: [{ across: [input, output], wire: `${name}#eo` }, { across: [input, ground], amps: [0.005, 0.011] }],
    perWatt: [55, 90],
    note: 'The voltage it takes away times the current it gives, and 5 to 11 mA for itself. The AMS datasheet gives 55 to 90 °C per watt, depending on the copper around it.',
  })],
  [/MCP1700/i, 'X', ([, input, output, ground], name) => ({
    causes: [{ across: [input, output], wire: `${name}#eo` }, { across: [input, ground], amps: [1.6e-6, 4e-6] }],
    perWatt: [212, 212],
    note: 'The voltage it takes away times the current it gives. The Microchip datasheet DS20001826F gives 212 °C per watt for the SOT-23 package.',
  })],
  [/SRD-05VDC/i, 'R', ([, a, b, ohms], name, number) => ({
    causes: [{ across: [a, b], ohms: number(ohms) }],
    perWatt: [70, 70],
    atLeast: true,
    note: 'The coil only: about 25 °C warmer at 0.36 W, from the graph in the Songle datasheet. The contacts add heat that is not worked out.',
  })],
  [/ACS712/i, 'V', (words, name) => ({
    causes: [{ wire: name, ohms: [0.0012, 0.0012] }, { watts: [0.05, 0.065] }],
    perWatt: [23, 23],
    atLeast: true,
    note: 'The measured current runs through 1.2 mΩ inside it, and it uses 10 to 13 mA at 5 V itself. The Allegro datasheet gives 23 °C per watt on a test board with much more copper than most boards.',
  })],
];
const KINDS = {
  // fuses, ferrite beads and jumpers stand in the circuit with a made-up resistance
  R: ([, a, b, value], name, number, { ref, footprint }) => (/^R\d/.test(ref) && number(value) >= 0.01
    ? { causes: [{ across: [a, b], ohms: number(value) }], ...byList(RESISTORS, footprint, 'Its voltage squared, over its resistance.') } : null),
  D: ([, a, k], name, number, { footprint, led }) => ({
    causes: [{ across: [a, k], wire: name }],
    ...(led ? byList(LEDS, footprint, 'Its voltage times its current. A part of that leaves as light, but counts as heat here.') : byList(DIODES, footprint, 'Its voltage times its current.')),
  }),
};

/**
 * parts: [{ ref, value, footprint, id: value and part number, led: is it one?, elements: [its names in the circuit] }] of the board
 * elements: from readCircuit(). number: reads a SPICE value. volts, wire: name of a waveform for a node or a wire
 * -> [{ ref, name, causes, perWatt?, atLeast?, note }] for heatOf() in heat.js
 */
export function heatParts(parts, elements, { number, volts, wire }) {
  const found = [];
  for (const part of parts) {
    const own = part.elements.map((name) => elements.get(name.toLowerCase())).filter(Boolean);
    const [, letter, known] = KNOWN.find(([name]) => name.test(part.id)) ?? [];
    const words = known ? own.find(([name]) => name[0].toUpperCase() === letter) : own.length === 1 ? own[0] : undefined;
    const build = known ?? KINDS[words?.[0][0].toUpperCase()];
    const heat = words && build?.(words, words[0], number, part);
    if (!heat) continue;
    found.push({
      ref: part.ref,
      name: `${part.ref} ${part.value}`,
      ...heat,
      causes: heat.causes.map((cause) => ({ ...cause, ...(cause.across ? { across: cause.across.map(volts) } : {}), ...(cause.wire ? { wire: wire(cause.wire) } : {}) })),
    });
  }
  const plain = (part) => /^R\d/.test(part.ref);
  return found.sort((a, b) => plain(a) - plain(b) || a.ref.localeCompare(b.ref, 'en', { numeric: true }));
}

/** The waveforms that a list of such parts needs */
export const wavesOf = (parts) => new Set(parts.flatMap((p) => p.causes.flatMap(({ across = [], wire }) => [...across, wire])).filter(Boolean));
