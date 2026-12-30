// What each part can take, from its maker's datasheet, and which values of a circuit have to stay below it.
//
// Every figure has its source. A part that is not here, or a limit that its datasheet does not give, is "not checked":
// it is never guessed. All of these are absolute maximum ratings at 25 °C unless the source says otherwise.
import { HIGHEST, LOWEST } from './limits.js';

/** How much of a limit a design should use at most, before there is a warning. Usual practice, and not from a datasheet */
export const DERATING = { volts: 0.8, watts: 0.5 };

const LIMITS = [
  { name: /AO3400A/i, kind: 'mosfet', vds: 30, vgs: 12, amps: 5.7, watts: 1.4, source: 'Alpha & Omega AO3400A datasheet, Rev 3.1, July 2023' },
  { name: /SI2302CDS/i, kind: 'mosfet', vds: 20, vgs: 8, amps: 2.6, source: 'Vishay Si2302CDS datasheet 68645, Rev D' },
  { name: /MMBT3904/i, kind: 'bipolar', vceo: 40, vcbo: 60, vebo: 6, amps: 0.2, source: 'Diodes Incorporated MMBT3904 datasheet DS30036, Rev 27' },
  { name: /MMBT2222A/i, kind: 'bipolar', vceo: 40, vcbo: 75, vebo: 6, amps: 0.6, source: 'Diodes Incorporated MMBT2222A datasheet DS30041, Rev 18' },
  { name: /1N4148W(?!S|T)/i, kind: 'diode', reverse: 100, amps: 0.3, source: 'Diodes Incorporated 1N4148W datasheet DS30086, Rev 32' },
  { name: /BAV199DW/i, kind: 'diode', reverse: 85, amps: 0.16, source: 'Diodes Incorporated BAV199DW datasheet DS30417, Rev 11, page 2' },
  { name: /BAV199(?!DW)/i, kind: 'diode', reverse: 85, amps: 0.16, source: 'Diodes Incorporated BAV199 datasheet DS30232, Rev 12' },
  { name: /MCP6001/i, kind: 'amplifier', supply: 7, least: 1.8, source: 'Microchip MCP6001 datasheet DS20001733L, page 3' },
  { name: /ACS712/i, kind: 'acs712', supply: 8, below: -0.1, source: 'Allegro ACS712 datasheet, absolute maximum ratings' },
  { name: /AMS1117/i, kind: 'regulator', input: 15, watts: { 'SOT-?223': 1.2 }, source: 'Advanced Monolithic Systems AMS1117 datasheet, page 3 (1.2 W in SOT-223: note 2)' },
  { name: /MCP1700/i, kind: 'regulator', input: 6.5, source: 'Microchip MCP1700 datasheet DS20001826F, page 3' },
];

// Vishay D/CRCW e3 datasheet 20035 of 14-Apr-2026: rated dissipation at 70 °C and the highest working voltage (RMS or DC),
// in standard operation where the datasheet has two figures (page 2), else from page 1.
const RESISTORS = [
  ['0402', 0.063, 50], ['0603', 0.1, 75], ['0805', 0.125, 150], ['1206', 0.25, 200], ['1210', 0.5, 200], ['1218', 1, 200], ['2010', 0.75, 400], ['2512', 1, 500],
].map(([size, watts, volts]) => ({ size: new RegExp(`(?<!\\d)${size}(?!\\d|Metric)`), name: size, watts, volts }));
const RESISTOR_SOURCE = (size) => `Vishay D/CRCW datasheet 20035 of 14-Apr-2026, for size ${size}. Resistors of other makers can differ`;

export const PIN_SOURCE = 'ESP32-C3 datasheet v2.5, tables 5-1 and 5-4: 0.3 V beyond a supply of 3.3 V';

/** "22u 10V" or "100n/50V" -> 10 or 50; null without a voltage, or with two */
export function ratedVolts(value) {
  const found = [...value.matchAll(/(?<![\w.])(\d+(?:\.\d+)?)\s*(k?)V(?:DC|AC)?(?![\w])/gi)].map(([, v, k]) => Number(v) * (k ? 1000 : 1));
  return found.length === 1 ? found[0] : null;
}

/** "T1A 250V" or "500mA" -> amps; null if the value does not say it */
export function ratedAmps(value) {
  const [, amps, milli] = /(?<![\d.])(\d+(?:\.\d+)?)\s*(m?)A(?![a-z\d])/i.exec(value) ?? [];
  return amps ? Number(amps) * (milli ? 1e-3 : 1) : null;
}

const volts = (what, a, b, high, more) => ({ id: 'limit.voltage', unit: 'V', what, across: [a, b], high, low: null, derate: DERATING.volts, ...more });
/** The ratings are for a steady current, so the highest RMS value over one period counts. count: the paths of the line, see Currents */
const amps = (what, name, node, count, high) => ({ id: 'limit.current', unit: 'A', what, into: [name, node, count], high, low: null, mean: 'rms', derate: null });
/** of: [line, node, node], voltage times current. ohms: from the voltage across. heat: as own-heat.js works it out */
const watts = (what, high, how) => ({ id: 'limit.power', unit: 'W', what, high, low: null, mean: 'average', derate: DERATING.watts, ...how });

/** What to watch for each kind: (its limits, the words of its line in the circuit, the part) */
const KINDS = {
  mosfet: (l, [name, d, g, s]) => [
    volts('drain to source', d, s, l.vds), volts('gate to source', g, s, l.vgs, { low: -l.vgs }),
    amps('drain current', name, d, 1, l.amps), ...(l.watts ? [watts('power', l.watts, { of: [name, d, s] })] : []),
  ],
  bipolar: (l, [name, c, b, e]) => [
    volts('collector to emitter', c, e, l.vceo), volts('collector to base', c, b, l.vcbo), volts('emitter to base', e, b, l.vebo), amps('collector current', name, c, 2, l.amps),
  ],
  diode: (l, [name, a, k]) => [volts('reverse voltage', k, a, l.reverse), amps('forward current', name, a, 1, l.amps)],
  amplifier: (l, [, , , high, low]) => [volts('supply', high, low, l.supply)],
  regulator: (l, [, input, , ground], { footprint }) => {
    const [, most] = Object.entries(l.watts ?? {}).find(([size]) => new RegExp(size, 'i').test(footprint)) ?? [];
    return [volts('input voltage', input, ground, l.input), ...(most ? [watts('power', most, { heat: true })] : [])];
  },
  acs712: (l, [, , , supply, ground]) => [volts('supply', supply, ground, l.supply, { low: l.below })],
};
const LETTER = { mosfet: 'M', bipolar: 'Q', diode: 'D', amplifier: 'X', regulator: 'X', acs712: 'E' };
/** What a datasheet limits as well, and nobody looked up here */
const MISSING = { bipolar: ['power'], diode: ['power'], amplifier: ['output current', 'input voltage'], acs712: ['voltage at its output'] };

const not = (why) => ({ loads: [], why, partly: [] });

/**
 * part: { ref, value, footprint, id: value and part number }. lines: its lines in the circuit, as words. number: reads a SPICE value
 * -> { loads: [{ id, unit, what, high, low, across | into | of | heat, mean?, derate, line, source }], why: the reason if there are none,
 *      partly: other limits that were not looked up }
 */
export function loadsOf({ ref, value, footprint = '', id = value }, lines, number) {
  if (!lines.length) return not('it is not simulated');
  const from = (source, loads, partly = []) => ({ loads: loads.map((load) => ({ source, line: lines[0][0], ...load })), partly });
  const known = LIMITS.find(({ name }) => name.test(id));
  if (known) {
    const own = lines.filter(([name]) => name[0].toUpperCase() === LETTER[known.kind]);
    if (!own.length) return not('its model has not the lines that are needed');
    const used = known.kind === 'acs712' ? own.slice(0, 1) : own;
    const partly = [...(MISSING[known.kind] ?? []), ...(['mosfet', 'regulator'].includes(known.kind) && !known.watts ? ['power'] : [])];
    return from(known.source, used.flatMap((words) => KINDS[known.kind](known, words, { footprint }).map((load) => ({ ...load, line: words[0] }))), partly);
  }
  const [[name, a, b, said]] = lines;
  if (/^C/i.test(ref) && lines.length === 1) {
    const rated = ratedVolts(value);
    return rated === null ? not(`its value "${value}" does not say how many volts it can take`) : from(`Its own value on the board, "${value}"`, [volts('voltage', a, b, rated, { low: -rated })]);
  }
  if (/^R\d/i.test(ref) && lines.length === 1) {
    const size = RESISTORS.find((r) => r.size.test(footprint));
    const ohms = number(said);
    if (!size) return not('its size is not one that is known here');
    if (!(ohms >= 0.01)) return not('it has next to no resistance');
    return from(RESISTOR_SOURCE(size.name), [watts('power', size.watts, { across: [a, b], ohms }), volts('voltage', a, b, size.volts, { mean: 'rms' })]);
  }
  if (/^F\d/i.test(ref) && lines.length === 1) {
    const rated = ratedAmps(value);
    return rated === null ? not(`its value "${value}" does not say how many amperes it can take`) : from(`Its own value on the board, "${value}"`, [amps('current', name, a, 1, rated)]);
  }
  return not('there is no datasheet of it here');
}

/** The same for the pins of the chip and its supply. pins: [[node, name]]. Without a derating: 3.3 V of 3.6 V is as it should be */
export const pinLoads = (pins) => pins.map(([node, what]) => ({ ...volts(what, node, '0', HIGHEST, { low: LOWEST, derate: null }), source: PIN_SOURCE }));

/** The least supply that a part works with, from its datasheet, or null */
export const leastSupply = (id) => LIMITS.find(({ name }) => name.test(id))?.least ?? null;
