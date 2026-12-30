// window.labwired, with a page that is only pretended.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installAgentApi, stateMistakes } from '../src/agent-api.js';
import { Commands } from '../src/commands.js';

/** What the page would give. The real one has to pass stateMistakes() too */
const pageState = () => ({
  project: { title: 'Blue Pill', kind: 'example', chip: 'STM32F103C8', files: ['board.kicad_pcb'], not_simulated: [{ ref: 'J1', why: 'connector' }] },
  simulation: { state: 'running', chip_ms: 12.5, speed: 0.02, supply_volts: null, error: null },
  selection: { kind: 'part', name: 'R1' },
  result: { id: 'temperature', title: 'Temperature', unit: '°C', range: { min: 25, max: 30 }, highest: { value: 29.1, place: 'D1' }, lowest: null, note: 'Estimate' },
  readings: [{ name: 'Voltmeter 1', value: 3.1, unit: 'V', mode: 'dc' }, { name: 'Probe', value: null, unit: 'V', why: 'Run the program to measure.' }],
  serial: { text: 'LED ON\n' },
  messages: [{ level: 'warning', text: 'J1 is not simulated' }],
});
function page() {
  const [now, commands, target] = [pageState(), new Commands(), {}];
  commands.add(
    { id: 'sim.run', title: 'Run', group: 'Simulation', icon: 'play', run: () => { now.simulation.state = 'running'; } },
    { id: 'result.temperature', title: 'Temperature', group: 'Results', enabled: () => now.project !== null || 'Open a board first.', run: () => ({ max: 30, none: undefined }) },
    { id: 'measure.probe', title: 'Probe', group: 'Measure', args: { pad: 'such as U1.10', black: 'optional: the other lead' }, run: ({ pad }) => `probed ${pad}` },
  );
  return { now, target, api: installAgentApi({ commands, state: () => now, target }) };
}

test('the state of the page has one shape, also with nothing open', () => {
  assert.deepEqual(stateMistakes(pageState()), []);
  assert.deepEqual(stateMistakes({ project: null, simulation: { state: 'idle', chip_ms: 0 }, selection: null, result: { id: 'none' }, readings: [], serial: { text: '' }, messages: [] }), []);
  assert.deepEqual(stateMistakes({ ...pageState(), result: { id: 'heat' }, selection: undefined }).length, 2);
});

test('help, commands and state are plain JSON on window.labwired', () => {
  const { now, target, api } = page();
  assert.equal(target.labwired, api);
  for (const word of ['state()', 'commands()', 'run(', 'waitFor(', 'mains']) assert.ok(api.help().includes(word), word);
  now.project = null;
  assert.deepEqual(api.commands().map(({ id, disabled }) => [id, disabled]), [['sim.run', null], ['result.temperature', 'Open a board first.'], ['measure.probe', null]]);
  assert.deepEqual(api.commands('probe').map((c) => c.args), [{ pad: 'such as U1.10', black: 'optional: the other lead' }]);
  const seen = api.state();
  seen.readings.length = 0;
  assert.equal(now.readings.length, 2, 'an agent cannot change the page by its copy');
});

test('a command gives plain JSON, and a mistake says what to do next', async () => {
  const { api } = page();
  assert.deepEqual(await api.run('result.temperature'), { max: 30 });
  assert.equal(await api.run('sim.run'), null);
  assert.equal(await api.run('measure.probe', { pad: 'R1.1' }), 'probed R1.1');
  await assert.rejects(api.run('results.temp'), /no command "results\.temp"\. Did you mean result\.temperature/);
  await assert.rejects(api.run('xyz'), /labwired\.commands\(\) lists them all/);
  await assert.rejects(api.run('measure.probe'), /needs pad: such as U1\.10/);
  await assert.rejects(api.run('measure.probe', { part: 'R1' }), /has no "part"\. It takes pad, black\./);
});

test('waitFor sees text, chip time and readings, and says why nothing came', async () => {
  const { now, api } = page();
  assert.equal((await api.waitFor({ serial: 'LED ON', chip_ms: 10 })).chip_ms, 12.5);
  setTimeout(() => { now.simulation.chip_ms = 600; now.readings[0].value = 3.31; }, 20);
  assert.equal((await api.waitFor({ chip_ms: 500, reading: 'voltmeter 1', min: 3.2, max: 3.4 }, 2000)).chip_ms, 600);
  await assert.rejects(api.waitFor({ serial: 'ready' }, 60), /Not within 60 ms\. The console does not show "ready"\. Its end is "LED ON\\n"/);
  await assert.rejects(api.waitFor({ reading: 'Probe', min: 1 }, 10), /Probe has no value yet: Run the program/);
  await assert.rejects(api.waitFor({ reading: 'Meter 9', min: 1 }, 10), /There are: Voltmeter 1, Probe/);
  now.simulation.state = 'paused';
  await assert.rejects(api.waitFor({ serial: 'ready' }), /paused, so this would never come\. Use labwired\.run\('sim\.run'\)/);
  now.simulation = { state: 'error', chip_ms: 0, error: 'the program stopped' };
  await assert.rejects(api.waitFor({ serial: 'ready' }), /stopped with an error: the program stopped/);
  for (const wrong of [{}, { text: 'ready' }, { reading: 'Probe' }, undefined, 'ready']) await assert.rejects(api.waitFor(wrong), /waitFor: .*Such as \{ serial/, JSON.stringify(wrong));
});
