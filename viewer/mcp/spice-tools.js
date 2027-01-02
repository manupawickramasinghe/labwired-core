// MCP tools wrapping `labwired-spice` (ac_sweep, part_sensitivity). Kept separate from tools.js to keep merge diffs minimal.
import { existsSync } from 'node:fs';
import { readInside } from './session.js';

const SPICE = new URL('../../scan/spice.js', import.meta.url); // absent in the standalone viewer image
const LOOKS = { readOnlyHint: true, openWorldHint: false };

const text = (description, more) => ({ type: 'string', description, ...more });
const number = (description, limits) => ({ type: 'number', description, ...limits });
const whole = (description, limits) => ({ type: 'integer', description, ...limits });
const flag = (description) => ({ type: 'boolean', description });
const oneOf = (choices, description) => ({ type: 'string', enum: choices, description });
const orNull = (type, description) => ({ type: [type, 'null'], description });
const schema = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const answer = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const things = (properties, required) => ({ type: 'array', items: answer(properties, required) });
const WORDS = { type: 'array', items: { type: 'string' } };
const NOT_CHECKED = {
  type: ['object', 'null'],
  description: 'Reason the check could not run, when ok is false',
  properties: { check: text('Check name'), why: text('Why it could not run'), important: flag('Whether this blocks a verdict') },
};

const fmt = (v) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toPrecision(5)) : 'n/a');
const deckOf = (session, { netlist, circuit }) => {
  if (netlist !== undefined && circuit !== undefined) throw new Error('Give "netlist" or "circuit", not both.');
  if (netlist !== undefined) return netlist;
  if (circuit !== undefined) return readInside(session.root, circuit).toString('utf8');
  throw new Error('Give inline SPICE text as "netlist", or a file path inside the allowed folder as "circuit".');
};
const notCheckedText = (name, nc, notes) => [
  `${name}: NOT CHECKED (${nc.why}).`,
  ...(notes ?? []).map((n) => `note: ${n}`),
].join('\n');

const say = (lines, structuredContent) => ({ text: lines.filter(Boolean).join('\n'), structuredContent });

/** Returns `[ac_sweep, part_sensitivity]` when `scan/spice.js` is available, or `[]` otherwise. */
export const spiceToolsFor = (session) => (existsSync(SPICE) ? [
  {
    name: 'ac_sweep',
    title: 'AC frequency sweep',
    description: 'Run a small-signal AC sweep via labwired-spice (or LABWIRED_SPICE) on an inline SPICE netlist or a circuit file. Returns magnitude, dB, phase, and a Bode summary with DC/passband gain and -3 dB crossings. Reports "not checked" if the binary is unavailable or fails.',
    inputSchema: schema({
      netlist: text('Inline SPICE netlist text'),
      circuit: text('Path to a .cir file inside the allowed root folder, instead of "netlist"'),
      node: text('Node name to measure, such as "out" or "AD"'),
      frequencies: { type: 'array', items: number('Frequency in Hz', { exclusiveMinimum: 0 }), minItems: 1, description: 'Explicit list of frequencies in Hz' },
      sweep: schema({
        kind: oneOf(['dec', 'oct', 'lin'], 'Sweep spacing: decade, octave or linear'),
        start_hz: number('Start frequency in Hz', { exclusiveMinimum: 0 }),
        stop_hz: number('Stop frequency in Hz', { exclusiveMinimum: 0 }),
        points: whole('Points per decade/octave, or total points for lin', { minimum: 1, maximum: 10_000 }),
      }, ['kind', 'start_hz', 'stop_hz', 'points']),
    }, ['node']),
    outputSchema: answer({
      ok: flag('true if labwired-spice ran and returned valid data'),
      node: text('Measured node'),
      points: things({ hz: number('Frequency in Hz'), mag: number('Magnitude in V'), db: orNull('number', 'Magnitude in dB'), phase_deg: number('Phase in degrees') }),
      bode: {
        type: ['object', 'null'],
        description: 'Gain and -3 dB corner/bandwidth summary',
        properties: {
          dc_gain: orNull('number', 'Magnitude at lowest swept frequency'),
          dc_db: orNull('number', 'dB at lowest swept frequency'),
          passband_gain: orNull('number', 'Peak magnitude'),
          passband_db: orNull('number', 'Peak dB'),
          peak_hz: orNull('number', 'Frequency of peak magnitude'),
          low_3db_hz: orNull('number', 'Lower -3 dB crossing frequency in Hz'),
          high_3db_hz: orNull('number', 'Upper -3 dB crossing frequency in Hz'),
          bandwidth_3db_hz: orNull('number', '-3 dB bandwidth in Hz'),
        },
      },
      not_checked: NOT_CHECKED,
      notes: WORDS,
    }, ['ok', 'node', 'points', 'bode', 'not_checked', 'notes']),
    annotations: LOOKS,
    example: { netlist: 'V1 in 0 AC 1\nR1 in out 1k\nC1 out 0 1u\n', node: 'out', sweep: { kind: 'dec', start_hz: 10, stop_hz: 10_000, points: 10 } },
    free: true,
    handler: async (args) => {
      const deck = deckOf(session, args);
      const { node, frequencies, sweep } = args;
      if (frequencies !== undefined && sweep !== undefined) throw new Error('Give "frequencies" or "sweep", not both.');
      if (frequencies === undefined && sweep === undefined) throw new Error('Give either "frequencies" or "sweep".');
      const { acSweep } = await import(SPICE);
      const res = await acSweep(deck, node, frequencies ?? sweep);
      const notes = res.notes ?? [];
      if (!res.ok) {
        return {
          text: notCheckedText('ac_sweep', res.notChecked, notes),
          structuredContent: { ok: false, node, points: [], bode: null, not_checked: res.notChecked, notes },
        };
      }
      const { bode, points } = res;
      return say([
        `AC sweep of ${res.node}: ${points.length} point${points.length === 1 ? '' : 's'}.`,
        bode.passband_gain !== null && `Passband ${fmt(bode.passband_gain)} V (${fmt(bode.passband_db)} dB) at ${fmt(bode.peak_hz)} Hz; DC/low ${fmt(bode.dc_gain)} V.`,
        bode.low_3db_hz !== null && `Lower -3 dB corner: ${fmt(bode.low_3db_hz)} Hz.`,
        bode.high_3db_hz !== null && `Upper -3 dB corner: ${fmt(bode.high_3db_hz)} Hz.`,
        bode.bandwidth_3db_hz !== null && `-3 dB bandwidth: ${fmt(bode.bandwidth_3db_hz)} Hz.`,
        ...notes.map((n) => `note: ${n}`),
      ], { ok: true, node: res.node, points, bode, not_checked: null, notes });
    },
  },
  {
    name: 'part_sensitivity',
    title: 'Passive part sensitivity',
    description: 'Rank resistors, capacitors and inductors by how much +1% of each part moves a node voltage (at "dc") or AC magnitude (at a frequency in Hz) using labwired-spice (or LABWIRED_SPICE). Reports "not checked" if the binary is unavailable or fails.',
    inputSchema: schema({
      netlist: text('Inline SPICE netlist text'),
      circuit: text('Path to a .cir file inside the allowed root folder, instead of "netlist"'),
      node: text('Node name to inspect, such as "out" or "AD"'),
      frequency: { type: ['number', 'string'], description: '"dc" (default) or frequency in Hz above 0' },
    }, ['node']),
    outputSchema: answer({
      ok: flag('true if labwired-spice ran and returned valid data'),
      node: text('Measured node'),
      frequency: { type: ['number', 'string'], description: '"dc" or frequency in Hz' },
      base_value: orNull('number', 'Node voltage (DC) or AC magnitude in V'),
      sensitivities: things({ part: text('Part designator'), delta_pct: number('Percent change in node value for +1% part value') }),
      not_checked: NOT_CHECKED,
      notes: WORDS,
    }, ['ok', 'node', 'frequency', 'base_value', 'sensitivities', 'not_checked', 'notes']),
    annotations: LOOKS,
    example: { netlist: 'V1 in 0 AC 1\nR1 in out 1k\nC1 out 0 1u\n', node: 'out', frequency: 1000 },
    free: true,
    handler: async (args) => {
      const deck = deckOf(session, args);
      const { node, frequency = 'dc' } = args;
      let freq = frequency;
      if (typeof frequency === 'string') {
        if (frequency.toLowerCase() === 'dc') freq = 'dc';
        else if (frequency.trim() !== '' && Number.isFinite(Number(frequency)) && Number(frequency) > 0) freq = Number(frequency);
        else throw new Error(`part_sensitivity: "frequency" must be "dc" or a positive number in Hz, not ${JSON.stringify(frequency)}.`);
      } else if (!(Number.isFinite(frequency) && frequency > 0)) {
        throw new Error(`part_sensitivity: "frequency" must be "dc" or a positive number in Hz, not ${JSON.stringify(frequency)}.`);
      }
      const { partSensitivity } = await import(SPICE);
      const res = await partSensitivity(deck, node, freq);
      const notes = res.notes ?? [];
      if (!res.ok) {
        return {
          text: notCheckedText('part_sensitivity', res.notChecked, notes),
          structuredContent: { ok: false, node, frequency: freq, base_value: null, sensitivities: [], not_checked: res.notChecked, notes },
        };
      }
      return say([
        `Sensitivity of ${res.node} at ${res.frequency === 'dc' ? 'DC' : `${res.frequency} Hz`} (base ${fmt(res.base_value)} V):`,
        ...res.sensitivities.map((s) => `- ${s.part}: +1% moves it ${s.delta_pct >= 0 ? '+' : ''}${fmt(s.delta_pct)}%`),
        ...notes.map((n) => `note: ${n}`),
      ], { ok: true, node: res.node, frequency: res.frequency, base_value: res.base_value, sensitivities: res.sensitivities, not_checked: null, notes });
    },
  },
] : []);
