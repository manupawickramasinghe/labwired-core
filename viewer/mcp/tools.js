// What an AI agent can do with a board. Each tool answers with a short text, and with the same as data.
import { labelOf, listOf, names } from '../src/chips.js';
import { degreesText, powerText } from '../src/heat.js';
import { withUnit } from '../src/waves.js';
import { KEPT_SECONDS } from './session.js';

const MOST_MS = 60_000;
const MOST_TEXT = 20_000;
const MOST_NEW = 1500; // characters that run shows by itself
const MOST_POINTS = 500;
const MODES = ['dc', 'ac', 'rms', 'pp', 'min', 'max'];

const text = (description) => ({ type: 'string', description });
const number = (description, limits) => ({ type: 'number', description, ...limits });
const schema = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const round = (v) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toPrecision(5)) : null);
const say = (lines, structuredContent) => ({ text: lines.filter(Boolean).join('\n'), structuredContent });

// ---- checks ----
/** The test cannot be judged. Different from a fail: nothing was found to be wrong */
class NotChecked extends Error {}
const limit = (t, name) => { if (!Number.isFinite(t[name])) throw new NotChecked(`the test says no "${name}"`); return t[name]; };
const between = (t, value, unit) => {
  if (t.min === undefined && t.max === undefined) throw new NotChecked('the test says no "min" and no "max"');
  return { ok: value >= (t.min ?? -Infinity) && value <= (t.max ?? Infinity), found: withUnit(value, unit) };
};
/** A part without a model is missing in the simulation, so its net may behave differently on the real board */
function complete(session, t, names) {
  const missing = names.flatMap((name) => session.missingAt(session.nodeOf(name))).filter((ref) => !(t.ignore ?? []).includes(ref));
  if (missing.length) throw new NotChecked(`${[...new Set(missing)].join(', ')} on this net ${missing.length > 1 ? 'are' : 'is'} not simulated`);
}
function heatOf(session, t) {
  const part = session.heat(t.air).find((p) => p.ref === t.ref);
  if (!part?.watts) throw new NotChecked(`the power of ${t.ref} is not known`);
  return part;
}
const TESTS = {
  serial_contains: (session, t) => ({ ok: session.serial().text.includes(t.text), found: 'the text did not come' }),
  serial_matches: (session, t) => {
    const hit = new RegExp(t.text, 'm').exec(session.serial().text);
    return { ok: Boolean(hit), found: hit ? hit[0].slice(0, 200) : 'the text did not come' };
  },
  volts: (session, t) => {
    complete(session, t, [t.red, t.black].filter((name) => name !== undefined));
    return between(t, session.measure({ red: t.red, black: t.black, mode: t.mode }), 'V');
  },
  amps: (session, t) => between(t, session.measure({ wire: t.wire, mode: t.mode }), 'A'),
  level: (session, t) => {
    const pin = session.pins.find((p) => p.pin.toLowerCase() === String(t.pin).toLowerCase());
    if (!pin) throw new NotChecked(`${t.pin} is not connected, and the program did not move it`);
    return { ok: pin.level === t.is, found: pin.level };
  },
  watts_below: (session, t) => {
    const { watts } = heatOf(session, t);
    return { ok: watts[1] < limit(t, 'max'), found: powerText(watts) };
  },
  degrees_below: (session, t) => {
    const part = heatOf(session, t);
    if (!part.celsius) throw new NotChecked(`only the power of ${t.ref} is known, not its temperature`);
    const ok = part.celsius[1] < limit(t, 'max');
    if (ok && part.atLeast) throw new NotChecked(`${t.ref} gets ${degreesText(part, part.celsius)}, so it may be hotter`);
    return { ok, found: degreesText(part, part.celsius) };
  },
};
const PART_MS = 10;

/** Looks at once, and again until the test passes or its time is over. -> { result: 'pass' | 'fail' | 'not checked', found or why } */
async function judge(session, t) {
  const look = () => {
    try {
      const { ok, found } = TESTS[t.type](session, t);
      return { result: ok ? 'pass' : 'fail', found: ok && t.type === 'serial_contains' ? t.text : found };
    } catch (error) {
      // a mistake in this program is not an answer about the board
      if (error.constructor !== Error && !(error instanceof NotChecked) && !(error instanceof SyntaxError)) throw error;
      return { result: 'not checked', why: error.message };
    }
  };
  let seen = look();
  for (let left = t.within_ms ?? 0; left > 0 && seen.result !== 'pass'; left -= PART_MS) {
    const ran = await session.run(Math.min(PART_MS, left));
    seen = look();
    if (!ran) break;
  }
  return seen;
}

/** The whole passes only if every test did. A fail counts more than what was not checked */
export const verdict = (results) => ['fail', 'not checked', 'pass'].find((r) => results.some(({ result }) => result === r)) ?? 'not checked';

const nameOf = (t) => t.name ?? [t.type, t.ref ?? t.pin ?? t.wire ?? t.red ?? JSON.stringify(t.text ?? ''), t.black && `to ${t.black}`].filter(Boolean).join(' ');

const status = (session) => {
  const { machine, warnings } = session;
  const supply = machine.supply();
  return {
    chip_ms: round(session.ms),
    ...(supply.routed ? { supply_volts: round(supply.vdd_volts), in_reset: Boolean(supply.held_in_reset), brown_outs: supply.brown_out_resets ?? 0 } : {}),
    warnings,
  };
};
const statusText = (s) => [
  `The chip has run ${s.chip_ms} ms.${s.supply_volts === undefined ? '' : ` Supply ${s.supply_volts} V${s.in_reset ? ', held in reset' : ''}, ${s.brown_outs} brown-outs.`}`,
  ...s.warnings.map((w) => `TOO MUCH VOLTAGE ON THE CHIP: ${w}`),
];
const ran = (session, ms, wanted) => {
  const { text: all, next } = session.serial(session.told);
  session.told = next;
  const said = all.slice(-MOST_NEW);
  const now = status(session);
  return say([
    ...(ms < wanted - 0.01 ? [`Stopped after ${round(ms)} of ${wanted} ms, because it took too long. Call run again to go on.`] : []),
    ...statusText(now), said ? `The program printed${said.length < all.length ? `, among other things (${all.length} characters, see read_serial)` : ''}:\n${said}` : 'The program printed nothing new.',
  ], { ran_ms: round(ms), ...now });
};
const time = (what) => number(`${what}, in ms of the chip's time`, { exclusiveMinimum: 0, maximum: MOST_MS });

export const toolsFor = (session) => [
  {
    name: 'open_project',
    description: 'Open a KiCad board (.kicad_pcb) or a SPICE circuit, and a program for its chip. Says what is simulated, what is not, and the names to use in the other tools. Start here.',
    inputSchema: schema({
      board: text('Path of a .kicad_pcb file'), circuit: text(`Path of a SPICE circuit, instead of a board. Nodes called GPIO8 or 3V3 are pins of the chip. A line "* chip STM32F103C8" chooses another chip than the ESP32-C3, and then pins are called PA5. Known are ${listOf(names)}`), firmware: text('Path of the program: for an ESP32-C3 one merged .bin or a bare .elf, for the others an .elf, .hex or .bin. Without it, a blink example runs on the ESP32-C3'),
      add: text('Lines of a SPICE circuit for what is plugged into the board from outside, such as "VPLUG VBUS 0 5"'),
    }),
    handler: (args) => {
      session.open(args);
      const { read, around, controls, sensors, left, notes } = session.project;
      const data = {
        chip: read.chip.name,
        pins: [...read.pins].map(([pin, node]) => ({ pin: labelOf(pin), node })),
        nodes: read.nodes,
        wires: around.wires.map(([, name]) => (name === 'The chip' ? 'chip' : name)),
        controls: [...controls.keys()],
        sensors: sensors.map(({ id, type, inputs }) => ({ id, type, values: inputs.map(({ key, unit, min, max }) => ({ channel: key, unit, min, max })) })),
        not_simulated: left.map(({ ref, value, why, fitted }) => ({ ref, value, why, on_the_board: fitted })),
        period_ms: round(session.project.period * 1000),
        notes,
      };
      return say([
        `Opened, with the chip ${data.chip}. ${data.pins.length} of its pins are connected: ${data.pins.map((p) => `${p.pin} (${p.node})`).join(', ') || 'none'}.`,
        `Nodes: ${data.nodes.join(', ')}.`,
        data.wires.length && `Currents can be measured in: ${data.wires.join(', ')}.`,
        data.controls.length && `Buttons and switches: ${data.controls.join(', ')}.`,
        data.sensors.length && `Sensors: ${data.sensors.map((s) => `${s.id} ${s.type} (${s.values.map((v) => v.channel).join(', ')})`).join('; ')}.`,
        data.not_simulated.length && `NOT simulated: ${data.not_simulated.map((l) => `${l.ref} ${l.value} (${l.why})`).join('; ')}.`,
        ...notes,
        'The chip is at its start. Use run.',
      ], data);
    },
  },
  {
    name: 'run',
    description: 'Let the chip and its circuit run for some time. An ESP-IDF or Arduino program needs about 300 ms or more to start.',
    inputSchema: schema({ ms: time('How long') }, ['ms']),
    handler: async ({ ms }) => ran(session, await session.run(ms), ms),
  },
  {
    name: 'restart',
    description: 'Start the chip and the circuit again from the beginning. Switches and sensor values stay as they are.',
    inputSchema: schema(),
    handler: () => { session.restart(); return say(['Started again, at 0 ms.'], status(session)); },
  },
  {
    name: 'read_serial',
    description: 'What the program printed. Give the "next" of the answer as "since" to get only what is new.',
    inputSchema: schema({ since: { type: 'integer', minimum: 0, description: 'Position to read from' } }),
    handler: ({ since = 0 }) => {
      const { text: said, next, missed } = session.serial(since, MOST_TEXT);
      return { text: `${missed ? `(${missed} characters before this are no longer kept)\n` : ''}${said || '(nothing new)'}`, structuredContent: { text: said, next, missed } };
    },
  },
  {
    name: 'measure',
    description: 'A voltmeter between two nodes, or an ammeter in a wire, over the last period. dc is the average, ac the RMS without the average, rms with it, pp from peak to peak.',
    inputSchema: schema({ red: text('Node, net of the board, or pin such as GPIO4'), black: text('The other lead. Without it: ground'), wire: text('Measure the current here instead'), mode: { type: 'string', enum: MODES } }),
    handler: (args) => {
      const [value, unit] = [session.measure(args), args.wire === undefined ? 'V' : 'A'];
      const missing = args.wire === undefined ? [args.red, args.black].filter(Boolean).flatMap((n) => session.missingAt(session.nodeOf(n))) : [];
      return say([`${withUnit(value, unit)} (${args.mode ?? 'dc'})`, missing.length && `Careful: ${missing.join(', ')} on this net is not simulated.`], { value: round(value), unit, mode: args.mode ?? 'dc', not_simulated_here: missing });
    },
  },
  {
    name: 'waveform',
    description: `The last moments of up to 4 nodes, at most ${KEPT_SECONDS * 1000} ms. The highest and lowest value of each stretch are kept.`,
    inputSchema: schema({ nodes: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 4 }, ms: number('How much', { exclusiveMinimum: 0, maximum: KEPT_SECONDS * 1000 }), points: { type: 'integer', minimum: 4, maximum: MOST_POINTS, description: 'For each node. 100 if not given' } }, ['nodes', 'ms']),
    handler: ({ nodes, ms, points = 100 }) => {
      const waves = session.waveform(nodes, ms, points).map(({ name, t, v }) => ({ name, ms: t.map((x) => Number(x.toFixed(4))), volts: v.map(round) }));
      return say(waves.map((w) => `${w.name}, [ms, volts]: ${JSON.stringify(w.ms.map((t, i) => [t, w.volts[i]]))}`), { waves });
    },
  },
  {
    name: 'probe',
    description: 'Touch a pad of the board, as with a multimeter: its net, its voltage to ground (DC average, and AC as RMS), and the RMS current into that pad if the simulator can tell.',
    inputSchema: schema({ ref: text('Part, such as U1'), pad: text('Number of the pad, such as 3') }, ['ref', 'pad']),
    handler: ({ ref, pad }) => {
      const p = session.probe(ref, pad);
      return say([
        `${p.ref} pad ${p.pad}${p.name ? ` (${p.name})` : ''}: ${p.net ? `net ${p.net}` : 'no net'}${p.volts === null ? '' : `, ${withUnit(p.volts, 'V')} DC, ${withUnit(p.volts_ac, 'V')} AC`}${p.amps === null ? '' : `, ${withUnit(p.amps, 'A')} RMS`}.`,
        p.why, p.missing.length && `Careful: ${p.missing.join(', ')} on this net is not simulated.`,
      ], { ...p, volts: round(p.volts), volts_ac: round(p.volts_ac), amps: round(p.amps) });
    },
  },
  {
    name: 'pins',
    description: 'The level of each pin of the chip that is connected or that the program moved.',
    inputSchema: schema(),
    handler: () => say(session.pins.map((p) => `${p.pin}: ${p.level}${p.node ? `, node ${p.node}` : ''}`), { pins: session.pins }),
  },
  {
    name: 'press',
    description: 'Hold a button of the circuit down while the chip runs, and then let it go.',
    inputSchema: schema({ control: text('Its name, from open_project'), ms: time('How long it is held') }, ['control', 'ms']),
    handler: async ({ control, ms }) => ran(session, await session.press(control, ms), ms),
  },
  {
    name: 'set_control',
    description: 'Turn a switch of the circuit on or off. It stays that way, also after a restart. The chip does not run meanwhile.',
    inputSchema: schema({ control: text('Its name, from open_project'), on: { type: 'boolean' } }, ['control', 'on']),
    handler: ({ control, on }) => { session.switch(control, on); return say([`${control} is ${on ? 'on' : 'off'}.`], { control, on }); },
  },
  {
    name: 'set_sensor',
    description: 'What a sensor of the board measures, such as its temperature.',
    inputSchema: schema({ id: text('Such as U2'), channel: text('Such as temperature'), value: { type: 'number' } }, ['id', 'channel', 'value']),
    handler: ({ id, channel, value }) => { session.setSensor(id, channel, value); return say([`${id} ${channel} is ${value}.`], { id, channel, value }); },
  },
  {
    name: 'copper',
    description: 'What the tracks and areas of the board resist and lose, net by net, the greatest loss first. Direct current resistance only, and an estimate of how warm the narrowest place gets.',
    inputSchema: schema({ most: { type: 'integer', minimum: 1, maximum: 200, description: 'How many nets. 12 if not given' } }),
    handler: ({ most = 12 }) => {
      const nets = session.copper();
      const shown = nets.slice(0, most).map((n) => ({ ...n, ohms: round(n.ohms), watts: round(n.watts), volts: round(n.volts), degrees: round(n.degrees) }));
      return say([
        ...shown.map((n) => `${n.net}: ${n.from === n.to ? 'no copper between its pads' : `${withUnit(n.ohms, 'Ω')} from ${n.from} to ${n.to}`}${n.watts === null ? `, loss not known${n.unknown.length ? ` (no current for ${n.unknown.join(', ')})` : ''}` : `, loses ${withUnit(n.volts, 'V')} and ${withUnit(n.watts, 'W')}, warmest place ${n.degrees < 1 ? 'under 1' : `about ${Math.round(n.degrees)}`} °C above the board`}${n.unfilled ? ', an area of it is not filled in the file' : ''}`),
        nets.length > most && `${nets.length - most} more nets.`, session.project.assumed && 'The file does not say how thick the copper is, so it counts as 35 µm.',
      ], { nets: shown, all: nets.length });
    },
  },
  {
    name: 'heat',
    description: 'The power of each part, and an estimate of its temperature in still air. Parts do not warm each other here.',
    inputSchema: schema({ air: number('Temperature of the air in °C. 25 if not given', { minimum: -40, maximum: 125 }) }),
    handler: ({ air = 25 }) => {
      const parts = session.heat(air);
      return say(parts.length ? parts.map((p) => `${p.name}: ${powerText(p.watts)}, ${degreesText({ ...p, perWatt: p.celsius }, p.celsius)}`) : ['No part of this project has a known power.'],
        { parts: parts.map(({ ref, watts, celsius, atLeast, note }) => ({ ref, watts: watts?.map(round) ?? null, celsius: celsius?.map(round) ?? null, at_least: atLeast, note })) });
    },
  },
  {
    name: 'check',
    description: 'Run tests on the open project and get "pass", "fail" or "not checked" for each and for the whole. "not checked" means that the simulator cannot tell, for example because a part on that net has no model. It is never a pass. The whole passes only if every test passes.',
    inputSchema: schema({
      tests: {
        type: 'array', minItems: 1, maxItems: 50,
        items: schema({
          type: { type: 'string', enum: Object.keys(TESTS), description: 'serial_contains and serial_matches need "text". volts needs "red" and "min" or "max". amps needs "wire" and "min" or "max". level needs "pin" and "is". watts_below and degrees_below need "ref" and "max"' },
          name: text('What the result calls it'), text: text('Text, or a regular expression for serial_matches'), red: text('Node'), black: text('Node, if not ground'), wire: text('Name of a wire'), mode: { type: 'string', enum: MODES },
          pin: text('Such as GPIO8'), is: { type: 'string', enum: ['high', 'low', 'not driven'] }, ref: text('Part, such as U2'), min: { type: 'number' }, max: { type: 'number' }, air: { type: 'number' },
          within_ms: number('Let the chip run up to this long until the test passes', { minimum: 0, maximum: MOST_MS }),
          ignore: { type: 'array', items: { type: 'string' }, description: 'Parts without a model that do not matter for this test. The result says so' },
        }, ['type']),
      },
    }, ['tests']),
    handler: async ({ tests }) => {
      if (!session.project) throw new Error('No project is open. Use open_project first.');
      if (!Array.isArray(tests) || !tests.length) throw new Error('Give at least one test.');
      const results = [];
      for (const t of tests) {
        if (!Object.hasOwn(TESTS, t.type)) throw new Error(`"${t.type}" is not a test. Use ${Object.keys(TESTS).join(', ')}.`);
        results.push({ name: nameOf(t), ...await judge(session, t), ...(t.ignore?.length ? { ignored: t.ignore } : {}) });
      }
      const now = status(session);
      // a chip that would be destroyed has not passed, whatever else it did
      if (now.warnings.length) results.push({ name: 'voltage on the chip', result: 'fail', found: now.warnings.join(' ') });
      const whole = verdict(results);
      return say([
        `${whole.toUpperCase()}: ${['pass', 'fail', 'not checked'].map((r) => `${results.filter((x) => x.result === r).length} ${r}`).join(', ')}.`,
        ...results.map((r) => `- ${r.result}: ${r.name}${r.found ?? r.why ? ` (${r.found ?? r.why})` : ''}${r.ignored ? `, without ${r.ignored.join(', ')}` : ''}`),
        'A simulation. It does not show that a real board works, or that it is safe on mains.',
      ], { result: whole, tests: results, ...now });
    },
  },
];
