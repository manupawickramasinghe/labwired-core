// What an AI agent in the browser works with: window.labwired. It runs the same commands as the toolbar and the menus
// (see commands.js), and tells what a person would see, as plain JSON. An error is a sentence that says what to do next.
import { mistakes } from './schema.js';

const text = (description) => ({ type: 'string', description });
const maybe = (type, description) => ({ type: [type, 'null'], description });
const list = (properties, required, description) => ({ type: 'array', description, items: { type: 'object', properties, required } });
const place = { type: ['object', 'null'], properties: { value: { type: 'number' }, place: text('Such as U3, or the net +5V') }, required: ['value', 'place'] };

/** What state() has to give. The page checks nothing at run time; the tests of the page use stateMistakes() */
export const STATE = {
  type: 'object',
  required: ['project', 'simulation', 'selection', 'result', 'readings', 'serial', 'messages'],
  properties: {
    project: {
      type: ['object', 'null'], description: 'null on the start page', required: ['title', 'kind', 'chip', 'not_simulated'],
      properties: {
        title: text('As in the title bar'), kind: { type: 'string', enum: ['board', 'circuit', 'example'] }, chip: text('Such as ESP32-C3'),
        files: { type: 'array', items: { type: 'string' } }, not_simulated: list({ ref: text('Part'), why: text('Reason') }, ['ref', 'why']),
      },
    },
    simulation: {
      type: 'object', required: ['state', 'chip_ms'],
      properties: { state: { type: 'string', enum: ['idle', 'loading', 'running', 'paused', 'error'] }, chip_ms: { type: 'number', description: 'The chip\'s own time since its start' }, speed: maybe('number', 'Times real time'), supply_volts: maybe('number', 'Of the chip'), error: maybe('string', 'Why it stopped') },
    },
    selection: { type: ['object', 'null'], required: ['kind', 'name'], properties: { kind: { type: 'string', enum: ['part', 'net', 'pin'] }, name: text('Such as R1, +3V3 or GPIO8') } },
    result: {
      type: 'object', required: ['id'], description: 'What the board shows in colours',
      properties: {
        id: { type: 'string', enum: ['none', 'temperature', 'heat-flow', 'parts-temperature', 'parts-heat', 'current-density', 'current-flow', 'voltage-drop', 'impedance'] }, title: text('Of the legend'), unit: text('Such as °C'),
        range: { type: ['object', 'null'], description: 'null as long as nothing is known', required: ['min', 'max'], properties: { min: { type: 'number' }, max: { type: 'number' } } },
        highest: place, lowest: place, note: text('Such as: Steady state, still air. Estimate'),
      },
    },
    readings: list({ name: text('Such as Voltmeter 1, or Probe'), value: maybe('number', 'null if not known yet'), unit: text('V, A or A/mm²'), at: maybe('string', 'Where it measures'), mode: text('dc, ac, rms or pp'), why: text('Why there is no value') }, ['name', 'value', 'unit'], 'The meters and the probe'),
    serial: { type: 'object', required: ['text'], properties: { text: text('What the console shows') } },
    messages: list({ level: { type: 'string', enum: ['error', 'warning', 'info'] }, text: text('The message') }, ['level', 'text'], 'The list Messages'),
  },
};
/** What is wrong with a state, in sentences. Empty if it is right */
export const stateMistakes = (state) => mistakes(STATE, state);

const HELP = `LabWired simulates a circuit board with its program. You control this page with window.labwired; every answer is plain JSON.

labwired.state()                       what the page shows now: project, simulation, selection, result, readings, serial, messages
labwired.commands()                    everything that can be done: id, title, args, and disabled (why not, or null)
labwired.commands('heat')              only what fits these words
await labwired.run(id, args)           does it, such as run('sim.run') or run('measure.probe', { pad: 'R1.1' })
await labwired.waitFor(condition, ms)  waits at most ms of real time, 30000 if not given. Conditions, one or more together:
    { serial: 'ready' }                the console shows this text
    { chip_ms: 500 }                   the chip has run for so long by its own clock
    { reading: 'Voltmeter 1', min: 3.2, max: 3.4 }   a reading is within these limits

The usual way:
1. labwired.state().project says what is open and what is not simulated. If it is null, open something: labwired.commands('open').
2. await labwired.run('sim.run'), then await labwired.waitFor({ serial: 'text your program prints' }).
3. await labwired.run('result.temperature') or another result.… command, then read labwired.state().result.
4. Read labwired.state().messages before you say that all is well.

The chip runs slower than real time. A null means "not known", never zero. A failed call rejects with a sentence that says what to do.
A simulation does not show that a real board works, and never that a board is safe on mains.
In the page, controls have data-command with the id of their command, and docks and lists have data-region.
Without a browser, the MCP server in viewer/mcp does the same. Guide: llms.txt next to this page.`;

const plain = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));
const LOOK_MS = 50;
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

/** The names of commands most like a wrong one: 'temperature' or 'results.temp' -> ['result.temperature'] */
function alike(all, id) {
  const words = String(id).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  return all.map((c) => [c.id, words.filter((w) => `${c.id} ${c.title}`.toLowerCase().includes(w.replace(/s$/, ''))).length]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name);
}

const CONDITIONS = {
  type: 'object', additionalProperties: false,
  properties: { serial: { type: 'string' }, chip_ms: { type: 'number', minimum: 0 }, reading: { type: 'string' }, min: { type: 'number' }, max: { type: 'number' } },
};
/** Is it true yet? -> null, or what is still missing, as a sentence */
function missing(condition, { serial, simulation, readings }) {
  if (condition.serial !== undefined && !serial.text.includes(condition.serial)) return `The console does not show ${JSON.stringify(condition.serial)}. Its end is ${JSON.stringify(serial.text.slice(-200))}.`;
  if (condition.chip_ms !== undefined && simulation.chip_ms < condition.chip_ms) return `The chip has run ${simulation.chip_ms} of ${condition.chip_ms} ms.`;
  if (condition.reading === undefined) return null;
  const found = readings.find((r) => r.name.toLowerCase() === condition.reading.toLowerCase());
  if (!found) return `There is no reading "${condition.reading}". ${readings.length ? `There are: ${readings.map((r) => r.name).join(', ')}.` : 'Add a meter first, see labwired.commands(\'measure\').'}`;
  if (found.value === null) return `${found.name} has no value yet${found.why ? `: ${found.why}` : '.'}`;
  return found.value >= (condition.min ?? -Infinity) && found.value <= (condition.max ?? Infinity) ? null : `${found.name} shows ${found.value} ${found.unit}.`;
}

/**
 * Puts window.labwired on the page. commands: from commands.js. state: () => what STATE describes. target: for tests
 */
export function installAgentApi({ commands, state, target = globalThis }) {
  const api = {
    help: () => HELP,
    state: () => plain(state()),
    commands: (words) => plain((words ? commands.search(words) : commands.list())
      .map(({ id, title, group, hint, keys, args, checked, disabled }) => ({ id, title, group, hint, keys, args: args ?? {}, checked, disabled }))),
    async run(id, args = {}) {
      const all = commands.list();
      if (!all.some((c) => c.id === id)) {
        const near = alike(all, id);
        throw new Error(`There is no command "${id}". ${near.length ? `Did you mean ${near.join(' or ')}? ` : ''}labwired.commands() lists them all.`);
      }
      const known = Object.keys(all.find((c) => c.id === id).args ?? {});
      const strange = Object.keys(args).filter((name) => !known.includes(name));
      if (strange.length) throw new Error(`${id} has no "${strange[0]}". ${known.length ? `It takes ${known.join(', ')}.` : 'It takes nothing.'}`);
      return plain(await commands.run(id, args));
    },
    async waitFor(condition, timeout = 30_000) {
      const wrong = mistakes(CONDITIONS, condition);
      if (!wrong.length && !['serial', 'chip_ms', 'reading'].some((key) => condition[key] !== undefined)) wrong.push('say what to wait for');
      if (!wrong.length && condition.reading !== undefined && condition.min === undefined && condition.max === undefined) wrong.push('"reading" needs "min" or "max"');
      if (wrong.length) throw new Error(`waitFor: ${wrong.join('; ')}. Such as { serial: 'ready' }, { chip_ms: 500 } or { reading: 'Voltmeter 1', min: 3.2 }.`);
      const started = performance.now();
      for (;;) {
        const now = state();
        const why = missing(condition, now);
        const waited = Math.round(performance.now() - started);
        if (!why) return { waited_ms: waited, chip_ms: now.simulation.chip_ms };
        const { state: doing, error } = now.simulation;
        if (doing === 'error') throw new Error(`${why} The simulation stopped with an error${error ? `: ${error}` : ''}. See labwired.state().messages.`);
        if (['idle', 'paused'].includes(doing)) throw new Error(`${why} The simulation is ${doing === 'idle' ? 'not started' : 'paused'}, so this would never come. Use labwired.run('sim.run') first.`);
        if (waited >= timeout) throw new Error(`Not within ${timeout} ms. ${why} The chip runs slower than real time: call waitFor again to go on, or look at labwired.state().`);
        await wait(Math.min(LOOK_MS, Math.max(1, timeout - waited)));
      }
    },
  };
  target.labwired = Object.freeze(api);
  return target.labwired;
}
