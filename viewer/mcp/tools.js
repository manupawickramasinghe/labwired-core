// What an AI agent can do with a board. Each tool answers with a short text, and with the same as data.
import { existsSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { labelOf, listOf, names } from '../src/chips.js';
import { degreesText, powerText } from '../src/heat.js';
import { brightness, lightOf, lightOfData } from '../src/own-board.js';
import { lenient, mistakes } from '../src/schema.js';
import { withUnit } from '../src/waves.js';
import { describe, findNets, findParts } from './board-info.js';
import { TESTS, judge, nameOf, verdict } from './checks.js';
import { EXAMPLES } from './examples.js';
import { TOPICS, topicText } from './guide.js';
import { drawBoard, toPng, toSvg } from './picture.js';
import { findProblems } from './problems.js';
import { RESULTS, heatRows, resultOf } from './results.js';
import { KEPT_SECONDS, MOST_REAL_MS, readInside } from './session.js';
import { impedanceToolsFor } from './impedance-tools.js';
import { analysisToolsFor } from './analysis-tools.js';
import { creepageToolsFor } from './creepage-tools.js';
import { overrideToolsFor } from './override-tools.js';
import { spiceToolsFor } from './spice-tools.js';
import { pdnThermalToolsFor } from './pdn-thermal-tools.js';
import { testToolsFor } from './test-tools.js';

export { verdict };

const SCAN = new URL('../../scan/scan.js', import.meta.url); // boardscan. The image of the viewer does not have it
const MOST_MS = 60_000;
const MOST_TEXT = 20_000;
const MOST_NEW = 1500; // characters that run shows by itself
const MOST_POINTS = 500;
const REST_MS = 15; // for the rest of a line, of about 150 letters
const FEW_PARTS = 3; // so many are shown with all their pads
const MODES = ['dc', 'ac', 'rms', 'pp', 'min', 'max'];
const NOT_PROOF = 'A simulation. It does not show that a real board works, or that it is safe on mains.';

// ---- how tools are described ----
const text = (description, more) => ({ type: 'string', description, ...more });
const number = (description, limits) => ({ type: 'number', description, ...limits });
const whole = (description, limits) => ({ type: 'integer', description, ...limits });
const flag = (description) => ({ type: 'boolean', description });
const oneOf = (choices, description) => ({ type: 'string', enum: choices, description });
const listing = (items, more) => ({ type: 'array', items, ...more });
const orNull = (type, description) => ({ type: [type, 'null'], description });
const schema = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
/** Of an answer. All that is named is there, and there may be more */
const answer = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const things = (properties, required) => listing(answer(properties, required));
const WORDS = listing({ type: 'string' });
const [LOOKS, RUNS] = [{ readOnlyHint: true, openWorldHint: false }, { readOnlyHint: false, destructiveHint: false, openWorldHint: false }];

const round = (v) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toPrecision(5)) : null);
/** All numbers of an answer with five digits, and null for what is not known */
const rounded = (v) => (typeof v === 'number' ? round(v) : Array.isArray(v) ? v.map(rounded) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, rounded(x)])) : v);
const say = (lines, structuredContent) => ({ text: lines.filter(Boolean).join('\n'), structuredContent });

// ---- the state of the chip ----
const status = (session) => {
  const { machine, warnings } = session;
  const supply = machine.supply();
  return {
    chip_ms: round(session.ms),
    ...(supply.routed ? { supply_volts: round(supply.vdd_volts), in_reset: Boolean(supply.held_in_reset), brown_outs: supply.brown_out_resets ?? 0 } : {}),
    warnings,
  };
};
const STATUS = { chip_ms: number('The chip\'s own time since its start'), supply_volts: orNull('number', 'Left out if the circuit does not feed the chip'), in_reset: flag('Held in reset by a low supply or its EN pin'), brown_outs: whole('Resets by a low supply'), warnings: { ...WORDS, description: 'Voltages that could damage a real chip' } };
const STATUS_OF = ['chip_ms', 'warnings'];
const statusText = (s) => [
  `The chip has run ${s.chip_ms} ms.${s.supply_volts === undefined ? '' : ` Supply ${s.supply_volts} V${s.in_reset ? ', held in reset' : ''}, ${s.brown_outs} brown-outs.`}`,
  ...s.warnings.map((w) => `TOO MUCH VOLTAGE ON THE CHIP: ${w}`),
];
/** After a run. until: the text that it waited for, and whether it came. held: a button that was down */
const ran = (session, ms, wanted, { until, found, held } = {}) => {
  const { text: all, next } = session.serial(session.told);
  session.told = next;
  const said = all.slice(-MOST_NEW);
  const now = status(session);
  const early = ms < wanted - 0.01 && !found;
  return say([
    early && `Stopped after ${round(ms)} of ${wanted} ms, because it took this computer ${Math.round(MOST_REAL_MS / 1000)} seconds. ${held ? `${held} was let go then. Hold it for less time.` : 'Nothing is wrong: call run again to go on.'}`,
    until !== undefined && `${JSON.stringify(until)} was ${found ? 'printed' : `not printed${early ? ' yet' : ''} in this run${session.serial().text.includes(until) ? ', only before it' : ''}`}.`,
    ...statusText(now), said ? `The program printed${said.length < all.length ? `, among other things (${all.length} characters, see read_serial)` : ''}:\n${said}` : 'The program printed nothing new.',
  ], { ran_ms: round(ms), finished: !early, ...(until === undefined ? {} : { found }), printed: said, ...now });
};
const RAN = answer({ ran_ms: number('How long it ran now'), finished: flag('false: it took too long for this computer. Call run again to go on'), found: flag('Whether until_text was printed'), printed: text('The end of what is new'), ...STATUS }, ['ran_ms', 'finished', 'printed', ...STATUS_OF]);
const time = (what) => number(`${what}, in ms of the chip's time`, { exclusiveMinimum: 0, maximum: MOST_MS });

// ---- descriptions of the project ----
const NOT_SIMULATED = things({ ref: text('Part'), value: text('Its value'), why: text('Reason'), on_the_board: flag('false: not fitted on the real board either') });
const STRIPS = things({ id: text('Name of its first LED'), data: text('Pin that sends the colours'), leds: whole('How many') });
const SENSORS = things({ id: text('For set_sensor'), type: text('Kind'), values: things({ channel: text('Name'), unit: text('Unit'), min: number('Lowest'), max: number('Highest') }) });
const PINS_OF = things({ pin: text('Of the chip, such as GPIO8'), net: text('Its net'), node: orNull('string', 'Its name for measure. null: no simulated part is on it'), on_it: { ...WORDS, description: 'The other parts on that net' } });
const shortList = (words, most = 12) => (words.length > most ? `${words.slice(0, most).join(', ')} and ${words.length - most} more` : words.join(', '));
const pinText = (p) => `${p.pin}: net ${p.net}${p.on_it.length ? `, with ${shortList(p.on_it, 6)}` : ', nothing else'}${p.node === null ? ' (no simulated part)' : ''}`;
const sensorText = (sensors) => sensors.map((s) => `${s.id} ${s.type}${s.values.length ? ` (${s.values.map((v) => `${v.channel} ${v.min} to ${v.max} ${v.unit}`.trim()).join(', ')})` : ''}`).join('; ');

// ---- results ----
const RESULT_NAMES = Object.keys(RESULTS);
const RESULT_WORDS = Object.entries(RESULTS).map(([id, { about }]) => `${id}: ${about}`).join('; ');
const SINCE = number('Only for the modes min and max: count from this time of the chip on, in ms, such as "chip_ms" of the last run. Without it: the whole run', { minimum: 0 });
const CONDITIONS = { air: number('Temperature of the air in °C. 25 if not given', { minimum: -40, maximum: 125 }), draught: flag('true: a light draught cools the board, false: still air. It changes nothing for a part alone') };
const conditionsOf = ({ air = 25, draught = false }) => ({ air, wind: draught ? 25 : 10 });
/** Unlike a meter, which shows 0.00 for next to nothing */
const small = (value, unit) => { const least = /^A$/.test(unit) ? 1e-5 : 1e-4; return value > 0 && value < least ? `under ${withUnit(least, unit)}` : withUnit(value, unit); };
const unitText = (value, unit) => (unit === '°C' ? `${value.toFixed(1)} °C` : small(value, unit));
const flowText = (pads) => shortList(pads.map((p) => `${p.pad} (${small(p.amps, 'A')})`), 4);
const UNDER = (r) => `${r.ref}: board under it ${r.celsius.toFixed(1)} °C`;
const ALONE = (r) => (r.alone ? degreesText({ atLeast: r.at_least, perWatt: true }, r.alone) : 'not known');
const EACH = (r) => `${r.ref}: ${powerText(r.watts)}, ${r.on_board ? `board under it up to ${r.on_board.highest.toFixed(1)} °C, average ${r.on_board.average.toFixed(1)} °C; the part alone: ${ALONE(r)}`
  : r.alone ? ALONE(r) : 'temperature not known'}`;
const ROW_TEXT = {
  temperature: UNDER, 'heat-flow': UNDER,
  'parts-temperature': EACH, 'parts-heat': EACH,
  'current-density': (r) => `${r.net}: ${withUnit(r.a_per_mm2, 'A/mm²')}, ${small(r.amps, 'A')} through ${r.kind === 'track' ? 'a track' : 'an area'} ${r.width_mm.toFixed(2)} mm wide on ${r.layer}${r.near ? ` ${r.near.startsWith('near') ? r.near : `at ${r.near}`}` : ''}`,
  'current-flow': (r) => `${r.net}: ${withUnit(r.amps, 'A')}${r.alternating ? ' alternating' : ''}${r.from.length ? `, from ${flowText(r.from)} to ${flowText(r.to)}` : ''}`,
  'voltage-drop': (r) => `${r.net}: ${small(r.volts, 'V')} lost, ${small(r.watts, 'W')}`,
  impedance: (r) => `${r.net} (${r.layer}, ${r.mode}): ${r.ohms} Ω [${r.status}]`,
};
/** The highest single cell of the calculation is no figure for a designer, and says so */
const peakOf = (r) => {
  const [top] = r.rows.filter((row) => row.local_peak).sort((a, b) => b.local_peak - a.local_peak);
  return top && `Next to a pad the calculation shows a local peak, up to ${withUnit(top.local_peak, 'A/mm²')} on ${top.net}. That comes from counting pads as perfect conductors and is not the load of the copper.`;
};
/** What a result does not know, in sentences */
const gapsOf = (r) => [
  peakOf(r),
  r.missing.length && `Power not known, so not counted: ${shortList(r.missing)}. The real board may be warmer.`,
  r.rows.some((row) => row.without?.length) && `The current of ${shortList([...new Set(r.rows.flatMap((row) => row.without ?? []))])} is missing, because it is not simulated. On the real board more flows in ${shortList(r.rows.filter((row) => row.without?.length).map((row) => row.net), 6)}.`,
  r.not_known.length && `Not known: ${shortList(r.not_known.map((n) => `${n.net} (no current for ${n.why.join(', ')})`), 6)}.`,
];
const topText = (r) => (r.range ? `${r.title}: ${unitText(r.range.min, r.unit)} to ${unitText(r.range.max, r.unit)}, highest ${r.highest.place ? `${r.highest.place.startsWith('near') ? '' : 'at '}${r.highest.place}` : 'away from any part'}.` : `${r.title}: nothing is known.`);

// ---- the tools ----
/** example: shown when the arguments are wrong. free: works without a project. hidden: an older name, not listed */
const listFor = (session) => [
  {
    name: 'help',
    title: 'How to use this simulator',
    description: `A short guide by topic. Read "start" if you have not used this server before. ${Object.entries(TOPICS).map(([id, t]) => `${id}: ${t.about}`).join('; ')}.`,
    inputSchema: schema({ topic: oneOf(Object.keys(TOPICS), '"start" if not given') }),
    outputSchema: answer({ topic: text('Its name'), topics: WORDS }),
    annotations: LOOKS, example: { topic: 'start' }, free: true,
    handler: ({ topic = 'start' }) => ({ text: topicText(topic), structuredContent: { topic, topics: Object.keys(TOPICS) } }),
  },
  {
    name: 'open_project',
    title: 'Open a board or circuit',
    description: `Start here. Opens a KiCad board (.kicad_pcb), a SPICE circuit or an example, together with the program for its chip. Says what is simulated, what is not, and the names to use in the other tools. The chip is then at 0 ms: call run next. Known chips: ${listOf(names)}.`,
    inputSchema: schema({
      board: text('Path of a .kicad_pcb file'),
      circuit: text('Path of a SPICE circuit, instead of a board. Nodes called GPIO8 or 3V3 are pins of the chip. A line "* chip STM32F103C8" chooses another chip than the ESP32-C3, and then pins are called PA5'),
      example: oneOf(Object.keys(EXAMPLES), `A project that comes with this server, with its program, instead of files. ${Object.entries(EXAMPLES).map(([id, e]) => `${id}: ${e.about}`).join('; ')}`),
      firmware: text('Path of the program: for an ESP32-C3 one merged .bin or a bare .elf, for the others an .elf, .hex or .bin. Without it, a blink example runs on the ESP32-C3'),
      add: text('Lines of a SPICE circuit for what is plugged into the board from outside, such as "VPLUG VBUS 0 5" for 5 V on the net VBUS'),
    }),
    outputSchema: answer({
      chip: text('Its name'), pins: things({ pin: text('Such as GPIO8'), node: text('Its node') }), nodes: { ...WORDS, description: 'For measure and waveform' }, wires: { ...WORDS, description: 'For measure, as "wire"' },
      controls: { ...WORDS, description: 'Buttons and switches, for press and set_control' }, sensors: SENSORS, strips: STRIPS, not_simulated: NOT_SIMULATED, period_ms: number('Run at least so long before you measure'), notes: WORDS,
      connection_summary: answer({
        connected_pins: whole('How many chip pins are connected to simulated parts'),
        modeled_parts: whole('How many fitted parts have a model'),
        unmodeled_on_supplies_or_pins: things({ ref: text('Part'), value: text('Its value'), why: text('Reason'), on: WORDS }),
        chip_found: { type: ['object', 'null'], description: 'The chip on the board, if any', properties: { ref: text('Part'), name: text('Chip name'), runnable: flag('true: can run programs here') } },
        why_no_program: orNull('string', 'Why no program can run, or null when a known chip is present'),
        warning: orNull('string', 'Set when 0 chip pins are connected'),
      }),
    }, ['chip', 'pins', 'nodes', 'wires', 'controls', 'sensors', 'strips', 'not_simulated', 'period_ms', 'notes']),
    annotations: RUNS, example: { board: 'board.kicad_pcb', firmware: 'build/merged-binary.bin', add: 'VPLUG VBUS 0 5' }, free: true,
    handler: (args) => {
      session.open(args);
      const { read, around, notes, summary } = session.project;
      const { controls, sensors, strips, not_simulated: left } = describe(session.project);
      const connection_summary = summary && {
        connected_pins: summary.connectedPins,
        modeled_parts: summary.modeledParts,
        unmodeled_on_supplies_or_pins: summary.unmodeledOnSuppliesOrPins,
        chip_found: summary.chipFound,
        why_no_program: summary.whyNoProgram,
        warning: summary.warning,
      };
      const data = {
        chip: read.chip.name,
        pins: [...read.pins].map(([pin, node]) => ({ pin: labelOf(pin), node })),
        nodes: read.nodes,
        wires: around.wires.map(([, name]) => (name === 'The chip' ? 'chip' : name)),
        controls, sensors, strips, not_simulated: left,
        period_ms: round(session.project.period * 1000),
        notes,
        ...(connection_summary ? { connection_summary } : {}),
      };
      const [gone, absent] = [left.filter((l) => l.on_the_board), left.filter((l) => !l.on_the_board)];
      return say([
        `Opened, with the chip ${data.chip}. Pins that are connected: ${data.pins.map((p) => `${p.pin} (${p.node})`).join(', ') || 'none'}.`,
        `Nodes: ${data.nodes.join(', ')}.${session.project.parts ? ' The names of the nets on the board work too.' : ''}`,
        data.wires.length && `Currents can be measured in the wires ${data.wires.join(', ')}.`,
        controls.length && `Buttons and switches: ${controls.join(', ')}.`,
        sensors.length && `Sensors: ${sensorText(sensors)}.`,
        strips.length && `LEDs with a chip inside: ${strips.map((s) => `${s.leds} from ${s.id} on, data from ${s.data}`).join('; ')}. See strips.`,
        gone.length && `NOT simulated: ${gone.map((l) => `${l.ref} ${l.value} (${l.why})`).join('; ')}.`,
        absent.length && `Not on the board: ${shortList(absent.map((l) => l.ref))}.`,
        ...notes,
        'The chip is at its start. Next: describe or find_problems, then run.',
      ], data);
    },
  },
  {
    name: 'describe',
    title: 'What is this board?',
    description: 'All about the open project in one answer: the board, what is on each pin of the chip, LEDs, buttons, sensors, what is not simulated, and what the chip does now. Use it instead of reading the board file.',
    inputSchema: schema(),
    outputSchema: answer({
      name: text('What was opened'), title: orNull('string', 'From the board file'), kind: oneOf(['board', 'circuit', 'example'], 'What it is'), files: WORDS, size_mm: { type: ['array', 'null'], items: { type: 'number' }, description: 'Width and height' },
      chip: answer({ name: text('Such as ESP32-C3'), ref: orNull('string', 'Its name on the board'), own_program: flag('false: it runs the blink example') }), supply_node: orNull('string', 'What feeds the chip'),
      pins: PINS_OF, parts: answer({ all: whole('All'), simulated: whole('Those with a model'), data_only: { ...WORDS, description: 'Sensors and LEDs of which only the data is simulated, not the current' } }), leds: things({ ref: text('Part'), colour: text('In words') }), strips: STRIPS, controls: WORDS, sensors: SENSORS,
      not_simulated: NOT_SIMULATED, never_simulated: { ...WORDS, description: 'In no project of this chip' }, notes: WORDS, simulation: answer(STATUS, STATUS_OF),
    }),
    annotations: LOOKS, example: {},
    handler: () => {
      try { session.shape; } catch { /* a circuit, or a board without an outline: then the size is not known */ }
      const about = { ...describe(session.project), simulation: status(session) };
      const missing = about.not_simulated.filter((l) => l.on_the_board);
      return say([
        `${about.title ?? about.name}: a ${session.project.parts ? 'board' : 'circuit'}${about.size_mm ? ` of ${about.size_mm.join(' x ')} mm` : ''} with ${about.chip.ref ? `${about.chip.ref}, ` : ''}${about.chip.name}. ${about.parts.simulated} of ${about.parts.all} parts are simulated.`,
        about.pins.length ? `Pins of the chip:\n${about.pins.map((p) => `- ${pinText(p)}`).join('\n')}` : 'No pin of the chip is connected to a known part.',
        about.leds.length && `LEDs: ${about.leds.map((l) => `${l.ref} (${l.colour})`).join(', ')}.`,
        about.strips.length && `LEDs with a chip inside: ${about.strips.map((s) => `${s.leds} from ${s.id} on, data from ${s.data}`).join('; ')}.`,
        about.controls.length && `Buttons and switches: ${about.controls.join(', ')}.`,
        about.sensors.length && `Sensors: ${sensorText(about.sensors)}.`,
        missing.length ? `On the board but NOT simulated: ${missing.map((l) => `${l.ref} ${l.value} (${l.why})`).join('; ')}.` : `Every part of this ${session.project.parts ? 'board' : 'circuit'} has a model.`,
        about.parts.data_only.length && `Only the data is simulated, not the current: ${shortList(about.parts.data_only)}.`,
        `Never simulated: ${about.never_simulated.join('; ')}.`,
        ...about.notes.filter((n) => !n.startsWith('This is ')), ...statusText(about.simulation),
      ], about);
    },
  },
  {
    name: 'find_problems',
    title: 'Look for mistakes before running',
    description: 'Plain checks of the circuit, without running it: LEDs without a resistor, missing pull-up resistors of the I2C bus, floating enable and boot pins of the ESP32-C3, 5 V on a pin, and a data level too low for WS2812 LEDs on 5 V. Each finding says what it rests on and what to do. What could not be checked is listed, and is no sign that all is well.',
    inputSchema: schema(),
    outputSchema: answer({
      findings: things({ problem: text('Kind'), severity: oneOf(['error', 'warning', 'advice'], 'error: it will not work or may break. warning: it may not work. advice: the datasheet recommends it'), refs: WORDS, net: orNull('string', 'Where'), pin: orNull('string', 'Of the chip'), says: text('What is wrong'), do: text('What to do'), rests_on: text('Why this is known') }),
      checks: things({ check: text('What was looked for'), found: whole('How many'), not_checked: { ...WORDS, description: 'Where it could not look, and why' } }),
    }),
    annotations: LOOKS, example: {},
    handler: () => {
      const { findings, checks } = findProblems(session.project);
      const open = checks.filter((c) => c.not_checked.length);
      return say([
        findings.length ? `${findings.length} ${findings.length === 1 ? 'finding' : 'findings'}:` : 'Nothing found.',
        ...findings.map((f) => `- ${f.severity.toUpperCase()}: ${f.says} ${f.do} (Rests on: ${f.rests_on}.)`),
        `Looked for: ${checks.map((c) => c.check).join(', ')}.`,
        open.length && `Not checked:\n${open.map((c) => `- ${c.check}: ${c.not_checked.join('; ')}`).join('\n')}`,
        'These are a few plain rules, not a review of the whole board.',
      ], { findings, checks });
    },
  },
  ...(existsSync(SCAN) ? [{
    name: 'scan_board',
    title: 'Scan a board for faults',
    description: 'Run this before you call a KiCad board finished, and again after each change. No project has to be open. Looks for faults with KiCad\'s own checks, rules for protection and supply, the current and heat of the loads, and each part against its datasheet. Takes up to a minute. verdict is "faults found", "not checked" or "no fault found". Only the last one lets a board through, and "not checked" never counts as good. What is plugged in stands in boardscan.yaml beside the board, such as loads: [{from: NO, to: NEUTRAL, volts_ac: 230, amps: 5}]. Do not use "ignore" there to get rid of a fault: repair it, or ask the person.',
    inputSchema: schema({ board: text('Path of the .kicad_pcb file'), firmware: text('Path of the program, if there is one') }, ['board']),
    outputSchema: answer({
      verdict: oneOf(['no fault found', 'faults found', 'not checked'], 'What came out'), exit_code: whole('0, 1 or 2, as from the command'),
      findings: things({ rule: text('Which rule'), result: oneOf(['fail', 'warning'], 'fail: has to be repaired'), severity: oneOf(['high', 'medium', 'low'], 'How bad'), parts: WORDS, nets: WORDS, found: text('What is wrong'), why: text('Why it matters'), fix: text('What to do'), basis: text('What this is known from') }),
      ignored: things({ rule: text('Which rule'), found: text('What was found'), ignored_by: text('Who hides it'), reason: text('The reason given') }), not_checked: things({ check: text('What'), why: text('Why not'), important: flag('true: the board does not get through because of it') }), assumptions: WORDS,
    }),
    annotations: LOOKS, example: { board: 'board.kicad_pcb' }, free: true,
    handler: async ({ board, firmware }) => {
      for (const path of [board, firmware]) if (path !== undefined) readInside(session.root, path); // only from the folder that the person allowed
      const at = (path) => (path === undefined ? undefined : realpathSync(resolve(session.root, path)));
      if (!/\.kicad_pcb$/i.test(board)) throw new Error('scan_board looks at .kicad_pcb files.');
      const [{ scan }, { textOf }] = await Promise.all([import(SCAN), import(new URL('result.js', SCAN))]);
      const result = await scan(at(board), { firmware: at(firmware), kicad: { program: process.env.KICAD_CLI || undefined } });
      const { verdict: said, exit_code, findings, ignored, not_checked, assumptions } = result;
      return { text: textOf(result), structuredContent: { verdict: said, exit_code, findings: findings.map(({ wave, places, image, ...f }) => f), ignored: ignored.map(({ wave, places, image, ...f }) => f), not_checked, assumptions } };
    },
  }] : []),
  {
    name: 'list_parts',
    title: 'Find parts',
    description: `The parts of the project: value, footprint, nets, and whether they are simulated. If at most ${FEW_PARTS} fit, their connected pads are shown too, and if one fits, all its pads.`,
    inputSchema: schema({ filter: text('Only parts with this text in their name, value, footprint or nets, such as "R1", "100n" or "+3V3"'), simulated: flag('true or false: only parts that are, or are not, simulated'), limit: whole('How many. 30 if not given', { minimum: 1, maximum: 500 }) }),
    outputSchema: answer({ all: whole('How many fit'), parts: things({ ref: text('Such as R1'), value: text('Such as 330'), footprint: orNull('string', 'Package'), side: orNull('string', 'front or back'), simulated: flag('Has a model'), why: orNull('string', 'Why it is not simulated'), nets: WORDS, pads: things({ pad: orNull('string', 'Number'), name: orNull('string', 'Of the pin'), net: orNull('string', 'null: not connected') }) }, ['ref', 'value', 'footprint', 'side', 'simulated', 'why', 'nets']) }),
    annotations: LOOKS, example: { filter: 'LED', limit: 10 },
    handler: ({ filter, simulated, limit = 30 }) => {
      const found = findParts(session.project, { filter, simulated });
      const parts = found.slice(0, limit).map(({ pads, ...p }) => ({ ...p, nets: [...new Set(pads.map((pad) => pad.net).filter(Boolean))], ...(found.length <= FEW_PARTS ? { pads: pads.filter((pad) => pad.net || found.length === 1) } : {}) }));
      return say([
        ...parts.map((p) => `${p.ref} ${p.value}${p.footprint ? `, ${p.footprint}, ${p.side}` : ''}${p.why ? `, NOT simulated: ${p.why}` : ''}. ${p.pads ? p.pads.map((x) => `${x.pad === null ? x.net : `${x.pad}${x.name ? ` ${x.name}` : ''}: ${x.net ?? 'open'}`}`).join(', ') : `Nets: ${shortList(p.nets, 8) || 'none'}`}`),
        !found.length && `No part fits.${filter ? ' Leave out "filter" to see all.' : ''}`,
        found.length > limit && `${found.length - limit} more. Give a "filter", or a larger "limit".`,
      ], { all: found.length, parts });
    },
  },
  {
    name: 'list_nets',
    title: 'Find nets',
    description: 'The nets of the project: the pads on each, the pin of the chip, and the voltage now. "node" is the name for measure and waveform; the name of the net works there too.',
    inputSchema: schema({ filter: text('Only nets with this text in their name, their pin or their pads, such as "GPIO", "3V3" or "U1."'), limit: whole('How many. 30 if not given', { minimum: 1, maximum: 500 }) }),
    outputSchema: answer({ all: whole('How many fit'), nets: things({ net: text('Name on the board'), node: orNull('string', 'null: no simulated part is on it'), pin: orNull('string', 'Of the chip'), pads: { ...WORDS, description: 'Such as R1.1' }, volts: orNull('number', 'Average now. null: not known, or not run yet') }) }),
    annotations: LOOKS, example: { filter: 'GPIO' },
    handler: ({ filter, limit = 30 }) => {
      const found = findNets(session.project, { filter });
      const volts = (node) => { try { return round(session.measure({ red: node })); } catch { return null; } };
      const nets = found.slice(0, limit).map((n) => ({ ...n, volts: n.node === null ? null : volts(n.node) }));
      return say([
        ...nets.map((n) => `${n.net}${n.pin ? ` (${n.pin})` : ''}: ${n.volts === null ? '' : `${withUnit(n.volts, 'V')}, `}${shortList(n.pads)}${n.node === null ? ', no simulated part' : n.node === n.net ? '' : `, node ${n.node}`}`),
        !found.length && `No net fits.${filter ? ' Leave out "filter" to see all.' : ''}`,
        found.length > limit && `${found.length - limit} more. Give a "filter", or a larger "limit".`,
      ], { all: found.length, nets });
    },
  },
  {
    name: 'run',
    title: 'Let the chip run',
    description: `Let the chip and its circuit run for some time. An ESP-IDF or Arduino program needs about 300 ms or more to start. The chip runs slower than real time, 100 ms may take seconds, and one call stops after ${Math.round(MOST_REAL_MS / 1000)} seconds of real time: "finished" is then false, and the next call goes on from there.`,
    inputSchema: schema({ ms: time('How long'), until_text: text('Stop as soon as the program prints this. Only what is printed in this run counts') }, ['ms']),
    outputSchema: RAN, annotations: RUNS, example: { ms: 500, until_text: 'ready' },
    handler: async ({ ms, until_text: until }) => {
      const from = session.serial().next;
      const at = () => (until === undefined ? -1 : session.serial(from).text.indexOf(until));
      let done = await session.run(ms, () => at() !== -1);
      const found = at() !== -1;
      // half a line would be hard to read
      if (found) done += await session.run(Math.min(REST_MS, ms - done), () => session.serial(from).text.indexOf('\n', at()) !== -1);
      return ran(session, done, ms, { until, found });
    },
  },
  {
    name: 'restart',
    title: 'Start again',
    description: 'Start the chip and the circuit again from 0 ms. Switches and sensor values stay as they are.',
    inputSchema: schema(), outputSchema: answer(STATUS, STATUS_OF), annotations: RUNS, example: {},
    handler: () => { session.restart(); return say(['Started again, at 0 ms.'], status(session)); },
  },
  {
    name: 'read_serial',
    title: 'What the program printed',
    description: 'What the program printed since its start, also on the USB port of the chip. Give the "next" of the answer as "since" to get only what is new.',
    inputSchema: schema({ since: whole('Position to read from. 0 if not given', { minimum: 0 }) }),
    outputSchema: answer({ text: text('What was printed'), next: whole('For "since"'), missed: whole('Characters that are no longer kept') }), annotations: LOOKS, example: { since: 0 },
    handler: ({ since = 0 }) => {
      const { text: said, next, missed } = session.serial(since, MOST_TEXT);
      return { text: `${missed ? `(${missed} characters before this are no longer kept)\n` : ''}${said || '(nothing new)'}`, structuredContent: { text: said, next, missed } };
    },
  },
  {
    name: 'measure',
    title: 'Voltmeter and ammeter',
    description: 'A voltmeter between two nodes, or an ammeter in a wire, over the last period. mode: dc is the average, ac the RMS without the average, rms with it, pp from peak to peak. min and max are the furthest values of the whole run since the start, or since a time "since", and say when it was. Mains reads about 0 V in dc: use ac.',
    inputSchema: schema({ red: text('Node, net of the board, or pin such as GPIO4'), black: text('The other lead. Without it: ground'), wire: text('Measure the current in this wire instead. The names are in the answer of open_project'), mode: oneOf(MODES, 'dc if not given'), since: SINCE }),
    outputSchema: answer({ value: orNull('number', 'In V or A'), unit: oneOf(['V', 'A'], 'Unit'), mode: text('As asked'), at_ms: number('For min and max: when it was'), since_ms: number('For min and max: from when on it is known'), brief: flag('For min and max: it lasted one or two steps of the calculation only'), not_simulated_here: { ...WORDS, description: 'Parts on this net whose current is not simulated: the real value may differ' } }, ['value', 'unit', 'mode', 'not_simulated_here']),
    annotations: LOOKS, example: { red: 'GPIO4', mode: 'dc' },
    handler: (args) => {
      const peak = ['min', 'max'].includes(args.mode) ? session.extreme(args) : null;
      const [value, unit] = [peak ? peak.value : session.measure(args), args.wire === undefined ? 'V' : 'A'];
      const ends = args.wire === undefined ? [args.red, args.black].filter((n) => n !== undefined).map((n) => session.nodeOf(n)) : session.endsOf(args.wire);
      const missing = [...new Set(ends.flatMap((node) => session.missingAt(node)))];
      return say([`${withUnit(value, unit)} (${args.mode ?? 'dc'})${peak ? ` at ${peak.at_ms.toFixed(2)} ms, of all since ${round(peak.since_ms)} ms` : ''}`,
        peak?.brief && `It lasted one or two steps of the calculation only: ${peak.coil ? `the coil ${peak.coil} is there, which makes such peaks when its current is switched off. So it counts as real, but its height depends on the step` : 'a rounding, or real'}.${peak.held === null ? '' : ` For three steps it was ${withUnit(peak.held, unit)}.`}`,
        peak?.early && 'It may have been just before "since". Use a time at which a run ended.', missing.length && `Careful: the current of ${missing.join(', ')} on this net is not simulated.`], { value: round(value), unit, mode: args.mode ?? 'dc', ...(peak ? { at_ms: round(peak.at_ms), since_ms: round(peak.since_ms), brief: peak.brief } : {}), not_simulated_here: missing });
    },
  },
  {
    name: 'waveform',
    title: 'Oscilloscope',
    description: `The last moments of up to 4 nodes, at most ${KEPT_SECONDS * 1000} ms. The highest and lowest value of each stretch are kept.`,
    inputSchema: schema({ nodes: listing({ type: 'string' }, { minItems: 1, maxItems: 4, description: 'As for measure' }), ms: number('How much', { exclusiveMinimum: 0, maximum: KEPT_SECONDS * 1000 }), points: whole('For each node. 100 if not given', { minimum: 4, maximum: MOST_POINTS }) }, ['nodes', 'ms']),
    outputSchema: answer({ waves: things({ name: text('Node'), ms: listing({ type: 'number' }), volts: listing({ type: ['number', 'null'] }) }) }), annotations: LOOKS, example: { nodes: ['GPIO8'], ms: 20, points: 50 },
    handler: ({ nodes, ms, points = 100 }) => {
      const waves = session.waveform(nodes, ms, points).map(({ name, t, v }) => ({ name, ms: t.map((x) => Number(x.toFixed(4))), volts: v.map(round) }));
      return say(waves.map((w) => `${w.name}, [ms, volts]: ${JSON.stringify(w.ms.map((t, i) => [t, w.volts[i]]))}`), { waves });
    },
  },
  {
    name: 'probe',
    title: 'Touch a pad',
    description: 'Touch a pad of the board, as with a multimeter: its net, its voltage to ground (DC average, and AC as RMS), and the RMS current into that pad if the simulator can tell. "why" says why something is not known. Only for a board; for a circuit use measure.',
    inputSchema: schema({ ref: text('Part, such as U1'), pad: text('Number of the pad, such as 3. Or both together, without "ref": "U1.3"') }, ['pad']),
    outputSchema: answer({ ref: text('Part'), pad: text('Number'), name: orNull('string', 'Of the pin'), net: orNull('string', 'null: not connected'), node: orNull('string', 'For measure'), volts: orNull('number', 'DC'), volts_ac: orNull('number', 'RMS'), amps: orNull('number', 'RMS'), missing: { ...WORDS, description: 'Parts on this net whose current is not simulated' }, why: orNull('string', 'Why something is not known') }),
    annotations: LOOKS, example: { ref: 'R1', pad: '1' },
    handler: ({ ref: said, pad }) => {
      const dot = said === undefined ? pad.lastIndexOf('.') : -1;
      if (said === undefined && dot < 1) throw new Error('Say which part too, such as {"ref":"R1","pad":"1"} or {"pad":"R1.1"}.');
      const p = said === undefined ? session.probe(pad.slice(0, dot), pad.slice(dot + 1)) : session.probe(said, pad);
      return say([
        `${p.ref} pad ${p.pad}${p.name ? ` (${p.name})` : ''}: ${p.net ? `net ${p.net}` : 'no net'}${p.volts === null ? '' : `, ${withUnit(p.volts, 'V')} DC, ${withUnit(p.volts_ac, 'V')} AC`}${p.amps === null ? '' : `, ${withUnit(p.amps, 'A')} RMS`}.`,
        p.why, p.missing.length && `Careful: the current of ${p.missing.join(', ')} on this net is not simulated.`,
      ], { ...p, volts: round(p.volts), volts_ac: round(p.volts_ac), amps: round(p.amps) });
    },
  },
  {
    name: 'pins',
    title: 'Levels of the pins',
    description: 'The level of each pin of the chip that is connected or that the program moved, at this moment: high, low or not driven.',
    inputSchema: schema(), outputSchema: answer({ pins: things({ pin: text('Such as GPIO8'), level: oneOf(['high', 'low', 'not driven'], 'Now'), node: orNull('string', 'null: not connected') }) }), annotations: LOOKS, example: {},
    handler: () => say(session.pins.length ? session.pins.map((p) => `${p.pin}: ${p.level}${p.node ? `, node ${p.node}` : ''}`) : ['No pin is connected, and the program moved none so far.'], { pins: session.pins }),
  },
  {
    name: 'strips',
    title: 'Colours of LEDs with a chip inside',
    description: 'What colour each WS2812 or SK6812 LED was told by the program, red, green, blue and white from 0 to 255. null: no data came yet. The LEDs show the bits on the data pin; their current and supply are not simulated.',
    inputSchema: schema(),
    outputSchema: answer({ strips: things({ id: text('Name of its first LED'), type: text('ws2812 or sk6812'), data: text('Pin that sends the colours'), leds: things({ ref: text('Part'), colour: { type: ['object', 'null'], properties: { r: whole('Red'), g: whole('Green'), b: whole('Blue'), w: whole('White') } } }) }) }), annotations: LOOKS, example: {},
    handler: () => {
      const strips = session.strips();
      const said = (c, type) => (c ? `red ${c.r} green ${c.g} blue ${c.b}${type === 'sk6812' ? ` white ${c.w}` : ''}` : 'no data yet');
      return say(strips.length ? strips.map((s) => `${s.type} on ${s.data}:\n${s.leds.map((l) => `- ${l.ref}: ${said(l.colour, s.type)}`).join('\n')}`) : ['No simulated LED with a chip inside is in this project. A plain LED lights by its current: measure its wire.'], { strips });
    },
  },
  {
    name: 'press',
    title: 'Hold a button',
    description: 'Hold a button of the circuit down while the chip runs for this time, and then let it go. Run a little more afterwards to see what the program does.',
    inputSchema: schema({ control: text('Its name, from "controls" in open_project or describe, such as press_SW1'), ms: time('How long it is held. 80 is a usual press') }, ['control', 'ms']),
    outputSchema: RAN, annotations: RUNS, example: { control: 'press_SW1', ms: 80 },
    handler: async ({ control, ms }) => ran(session, await session.press(control, ms), ms, { held: control }),
  },
  {
    name: 'set_control',
    title: 'Turn a switch',
    description: 'Turn a switch of the circuit on or off. It stays that way, also after a restart. The chip does not run meanwhile: call run to see what changes.',
    inputSchema: schema({ control: text('Its name, from "controls" in open_project or describe'), on: flag('true: closed') }, ['control', 'on']),
    outputSchema: answer({ control: text('Its name'), on: flag('As it is now') }), annotations: RUNS, example: { control: 'heavy_load', on: true },
    handler: ({ control, on }) => { session.switch(control, on); return say([`${control} is ${on ? 'on' : 'off'}.`], { control, on }); },
  },
  {
    name: 'set_sensor',
    title: 'Set what a sensor measures',
    description: 'What a sensor of the board measures, such as its temperature. It stays that way, also after a restart. Call run, so that the program can read it.',
    inputSchema: schema({ id: text('From "sensors" in open_project or describe, such as U2'), channel: text('One of its values, such as temperature'), value: number('In the unit that is given there') }, ['id', 'channel', 'value']),
    outputSchema: answer({ id: text('Sensor'), channel: text('Value'), value: number('As it is now') }), annotations: RUNS, example: { id: 'U2', channel: 'temperature', value: 31 },
    handler: ({ id, channel, value }) => { session.setSensor(id, channel, value); return say([`${id} ${channel} is ${value}.`], { id, channel, value }); },
  },
  {
    name: 'result',
    title: 'Heat and current on the board',
    description: `One of the seven results that the page shows in colours, as numbers, the highest first. ${RESULT_WORDS}. All need a KiCad board and one period of running, except parts-temperature and parts-heat, which also work for a circuit with known parts. Estimates: "missing" and "not_known" say what they leave out.`,
    inputSchema: schema({ show: oneOf(RESULT_NAMES, 'Which result'), ...CONDITIONS, most: whole('How many parts or nets. 12 if not given', { minimum: 1, maximum: 200 }) }, ['show']),
    outputSchema: answer({
      id: oneOf(RESULT_NAMES, 'As asked'), title: text('Its name'), unit: text('Of range and highest'), when: text('What the values stand for'), range: { type: ['object', 'null'], description: 'null: nothing is known', properties: { min: number('Lowest'), max: number('Highest') } },
      highest: { type: ['object', 'null'], properties: { value: number('In "unit"'), place: orNull('string', 'Part or net'), at_mm: listing({ type: 'number' }, { description: 'From the middle of the board, to the right and down' }) } }, watts: number('Heat that was counted, together'), strongest_flow: { type: 'object', description: 'Only heat-flow: where the most heat goes through the board', properties: { w_per_mm: number('W for each mm across it'), place: orNull('string', 'Part'), at_mm: listing({ type: 'number' }, { description: 'As in highest' }) } },
      rows: listing({ type: 'object' }, { description: 'Parts with "ref", or nets with "net", the highest first' }), all: whole('How many there are'), missing: { ...WORDS, description: 'Parts whose power is not known' }, not_known: things({ net: text('Net'), why: { ...WORDS, description: 'Parts whose current is not known' } }),
    }, ['id', 'title', 'unit', 'when', 'range', 'highest', 'rows', 'all', 'missing', 'not_known']),
    annotations: LOOKS, example: { show: 'temperature', air: 25 },
    handler: ({ show, most = 12, ...conditions }) => {
      const { paint, ...r } = resultOf(session, show, conditionsOf(conditions));
      const { rows } = r;
      const shown = rows.slice(0, most);
      return say([
        topText(r), `${r.when}.`, ...shown.map((row) => `- ${ROW_TEXT[show](row)}`), rows.length > most && `${rows.length - most} more, see "most".`, ...gapsOf(r),
        r.strongest_flow && `The most heat goes through the board ${r.strongest_flow.place ? `${r.strongest_flow.place.startsWith('near') ? '' : 'at '}${r.strongest_flow.place}` : 'away from any part'}: ${withUnit(r.strongest_flow.w_per_mm, 'W')} for each mm across it.`,
        r.watts !== undefined && `Heat that was counted: ${withUnit(r.watts, 'W')}.`, session.project.assumed && !show.startsWith('parts-') && 'The file does not say how thick the copper is, so it counts as 35 µm.',
      ], { ...rounded(r), rows: rounded(shown), all: rows.length });
    },
  },
  {
    name: 'picture',
    title: 'Picture of the board',
    description: `A flat picture of the board from above or below, with the names of the parts, as PNG. With "show" it has the colours of a result and a scale: ${RESULT_NAMES.join(', ')}. Without it, LEDs that are lit shine. Use it to see where something is; use result for the numbers. Needs a KiCad board.`,
    inputSchema: schema({ show: oneOf(['none', ...RESULT_NAMES], 'none if not given'), side: oneOf(['top', 'bottom'], 'top if not given. The bottom is shown as seen from below'), ...CONDITIONS, width: whole('In pixels. 1000 if not given', { minimum: 400, maximum: 2000 }), format: oneOf(['png', 'svg'], 'png if not given. svg comes as text') }),
    outputSchema: answer({ show: text('As asked'), side: text('As asked'), format: text('As asked'), width: whole('Pixels'), height: whole('Pixels'), unit: orNull('string', 'Of the scale'), range: { type: ['object', 'null'], properties: { min: number('Lowest'), max: number('Highest') } } }),
    annotations: LOOKS, example: { show: 'temperature', side: 'top' },
    handler: ({ show = 'none', side = 'top', width = 1000, format = 'png', ...conditions }) => {
      const { shape, project } = session;
      const result = show === 'none' ? null : resultOf(session, show, conditionsOf(conditions));
      const drawn = drawBoard(shape, { result, side, width, title: project.title || project.name, note: result ? gapsOf(result).find(Boolean) ?? '' : '', lit: result ? [] : litOf(session) });
      const scale = result?.paint.scale ?? result?.range ?? null;
      const caption = [result ? topText(result) : `${project.title || project.name}, seen from ${side === 'top' ? 'above' : 'below'}.`, ...(result ? [`${result.when}.`, ...gapsOf(result)] : [])].filter(Boolean).join('\n');
      return {
        content: [{ type: 'text', text: caption }, format === 'svg' ? { type: 'text', text: toSvg(drawn) } : { type: 'image', data: toPng(drawn).toString('base64'), mimeType: 'image/png' }],
        structuredContent: { show, side, format, width: drawn.width, height: drawn.height, unit: scale?.unit ?? result?.unit ?? null, range: scale ? rounded({ min: scale.min, max: scale.max }) : null },
      };
    },
  },
  {
    name: 'check',
    title: 'Run tests',
    description: 'Run tests on the open project and get "pass", "fail" or "not checked" for each and for the whole. A test looks at once, and with "within_ms" again and again while the chip runs on, until it passes. "not checked" means that the simulator cannot tell, for example because a part on that net has no model. It is never a pass. The whole passes only if every test passes. '
      + 'Tests: serial_contains and serial_matches need "text". volts needs "red" and "min" or "max". amps needs "wire" and "min" or "max". level needs "pin" and "is". watts_below and degrees_below need "ref" and "max".',
    inputSchema: schema({
      tests: listing(schema({
        type: oneOf(Object.keys(TESTS), 'What is tested'),
        name: text('What the result calls it'), text: text('Text, or a regular expression for serial_matches'), red: text('Node, net or pin, as for measure'), black: text('The other lead, if not ground'), wire: text('Name of a wire, as for measure'), mode: oneOf(MODES, 'dc if not given'),
        pin: text('Such as GPIO8'), is: oneOf(['high', 'low', 'not driven'], 'The level that it must have'), ref: text('Part, such as U2'), min: number('Lowest value that passes, in V or A'), max: number('Highest value that passes, in V, A, W or °C'), since: SINCE, air: number('°C, for degrees_below. 25 if not given'),
        within_ms: number('Let the chip run up to this long until the test passes', { minimum: 0, maximum: MOST_MS }),
        ignore: listing({ type: 'string' }, { description: 'Parts without a model that do not matter for this test. The result says so' }),
      }, ['type']), { minItems: 1, maxItems: 50 }),
    }, ['tests']),
    outputSchema: answer({
      result: oneOf(['pass', 'fail', 'not checked'], 'Of the whole'), ...STATUS,
      tests: things({ name: text('Test'), result: oneOf(['pass', 'fail', 'not checked'], 'Of this test'), found: text('What was seen'), at_ms: number('When the highest or lowest value was'), why: text('Why it was not checked'), ignored: WORDS }, ['name', 'result']),
    }, ['result', 'tests', ...STATUS_OF]),
    annotations: RUNS, example: { tests: [{ type: 'serial_contains', text: 'ready', within_ms: 1000 }, { type: 'volts', red: '3V3', min: 3.2, max: 3.4 }] },
    handler: async ({ tests }) => {
      const until = performance.now() + MOST_REAL_MS;
      const results = [];
      for (const t of tests) results.push({ name: nameOf(t), ...await judge(session, t, until), ...(t.ignore?.length ? { ignored: t.ignore } : {}) });
      const now = status(session);
      // a chip that would be destroyed has not passed, whatever else it did
      if (now.warnings.length) results.push({ name: 'voltage on the chip', result: 'fail', found: now.warnings.join(' ') });
      if (session.unsure?.length) results.push({ name: 'short peaks on the chip', result: 'not checked', why: session.unsure.join(' ') });
      for (const { ref, net, certain } of session.project.unpowered ?? []) results.push({ name: `supply of ${ref}`, ...(certain ? { result: 'fail', found: `nothing feeds ${net}` } : { result: 'not checked', why: `nothing in this circuit feeds ${net}` }) });
      const all = verdict(results);
      return say([
        `${all.toUpperCase()}: ${['pass', 'fail', 'not checked'].map((r) => `${results.filter((x) => x.result === r).length} ${r}`).join(', ')}.`,
        ...results.map((r) => `- ${r.result}: ${r.name}${r.found ?? r.why ? ` (${r.found ?? r.why})` : ''}${r.ignored ? `, without ${r.ignored.join(', ')}` : ''}`),
        NOT_PROOF,
      ], { result: all, tests: results, ...now });
    },
  },
  ...creepageToolsFor(session),
  ...overrideToolsFor(session),
  ...spiceToolsFor(session),
  ...impedanceToolsFor(session),
  ...pdnThermalToolsFor(session),
  ...testToolsFor(session),
  ...analysisToolsFor(session),
  // ---- names from before the page and this server used the same words ----
  {
    name: 'copper', hidden: true,
    description: 'Older name. Use result with voltage-drop.',
    inputSchema: schema({ most: whole('How many nets. 12 if not given', { minimum: 1, maximum: 200 }) }), example: { most: 12 },
    handler: ({ most = 12 }) => {
      const nets = session.copper();
      const shown = nets.slice(0, most).map((n) => ({ ...n, ohms: round(n.ohms), watts: round(n.watts), volts: round(n.volts), degrees: round(n.degrees) }));
      return say([
        ...shown.map((n) => `${n.net}: ${n.from === n.to ? 'no copper between its pads' : `${withUnit(n.ohms, 'Ω')} from ${n.from} to ${n.to}`}${n.watts === null ? `, loss not known${n.unknown.length ? ` (no current for ${n.unknown.join(', ')})` : ''}` : `, loses ${withUnit(n.volts, 'V')} and ${withUnit(n.watts, 'W')}, warmest place ${n.degrees < 1 ? 'under 1' : `about ${Math.round(n.degrees)}`} °C above the board`}${n.without.length ? `, without the current of ${shortList(n.without)}` : ''}${n.unfilled ? ', an area of it is not filled in the file' : ''}`),
        nets.length > most && `${nets.length - most} more nets.`, session.project.assumed && 'The file does not say how thick the copper is, so it counts as 35 µm.',
      ], { nets: shown, all: nets.length });
    },
  },
  {
    name: 'heat', hidden: true,
    description: 'Older name. Use result with parts-temperature or parts-heat.',
    inputSchema: schema({ air: CONDITIONS.air }), example: { air: 25 },
    handler: ({ air = 25 }) => {
      const { rows, missing, why } = heatRows(session, { air });
      return say(rows.length ? [...rows.map(EACH), why ? `The temperature of the board is not known: ${why}` : `${RESULTS['parts-temperature'].when}.`, gapsOf({ rows: [], missing, not_known: [] }).filter(Boolean).join(' ')] : ['No part of this project has a known power.'], { air, missing, parts: rounded(rows) });
    },
  },
];

/** The LEDs that shine now, for the picture */
function litOf(session) {
  const { project: { around, parts, period }, waves } = session;
  const plain = around.lamps.filter((l) => l.visible && l.wire).map((l) => ({ ref: l.led, colour: lightOf(parts.find((p) => p.ref === l.led)).colour, level: brightness(waves.average([l.wire], (i) => Math.max(i, 0), waves.end - period)) }));
  const smart = session.strips().flatMap((s) => s.leds).map(({ ref, colour }) => ({ ref, ...lightOfData(colour) })).filter((l) => l.level)
    .map(({ ref, level, rgb }) => ({ ref, level, colour: `#${rgb.map((v) => Math.round(255 * v).toString(16).padStart(2, '0')).join('')}` }));
  return [...plain, ...smart];
}

/** The arguments are checked before a tool sees them, so that a mistake gets an answer that says how to do it right */
export const toolsFor = (session) => listFor(session).map(({ example, free, ...tool }) => ({
  ...tool,
  handler: async (args = {}) => {
    if (!free && !session.project) throw new Error('No project is open. Use open_project first, such as {"example":"blue-pill"}.');
    const given = lenient(tool.inputSchema, args);
    const wrong = mistakes(tool.inputSchema, given);
    if (wrong.length) throw new Error(`${tool.name}: ${wrong.join('; ')}. Such as ${JSON.stringify(example)}.`);
    return tool.handler(given);
  },
}));
