import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Commands, keysOf } from '../src/commands.js';

const some = () => {
  const commands = new Commands();
  const ran = [];
  let board = false;
  commands.add(
    { id: 'sim.run', title: 'Run', group: 'Simulation', keys: 'F5', run: () => ran.push('run') },
    { id: 'result.temperature', title: 'Temperature', group: 'Results', hint: 'How warm the board gets', keys: 'T', enabled: () => board || 'Open a board first.', checked: () => board, run: () => 26 },
    { id: 'measure.probe', title: 'Probe', group: 'Measure', args: { pad: 'such as U1.10', black: 'optional: where the black lead goes' }, run: ({ pad }) => `probed ${pad}` },
  );
  return { commands, ran, open: () => { board = true; } };
};

test('a command runs, gives its result, and says why it cannot run', async () => {
  const { commands, open } = some();
  await assert.rejects(commands.run('result.temperature'), /Open a board first/);
  await assert.rejects(commands.run('nothing.here'), /no command "nothing.here"/);
  open();
  assert.equal(await commands.run('result.temperature'), 26);
  assert.deepEqual(commands.list().map(({ id, checked, disabled }) => [id, checked, disabled]), [['sim.run', undefined, null], ['result.temperature', true, null], ['measure.probe', undefined, null]]);
});

test('a command that needs something says what', async () => {
  const { commands } = some();
  await assert.rejects(commands.run('measure.probe'), /measure\.probe needs pad: such as U1\.10\./);
  assert.equal(await commands.run('measure.probe', { pad: 'R1.1' }), 'probed R1.1');
});

test('keys: one command each, and nothing happens while it cannot run', () => {
  const { commands, ran, open } = some();
  assert.equal(commands.press({ key: 'F5' }), true);
  assert.deepEqual(ran, ['run']);
  assert.equal(commands.press({ key: 't' }), false);
  open();
  assert.equal(commands.press({ key: 't' }), true);
  assert.equal(commands.press({ key: 't', ctrlKey: true }), false, 'Ctrl+T belongs to the browser');
  assert.equal(keysOf({ key: 'k', metaKey: true }), 'Mod+K');
  assert.equal(keysOf({ key: 'F5', shiftKey: true }), 'Shift+F5');
  assert.throws(() => commands.add({ id: 'view.top', title: 'Top', keys: 'T', run() {} }), /both use T/);
  assert.throws(() => commands.add({ id: 'sim.run', title: 'Run', run() {} }), /exists already/);
  assert.throws(() => commands.add({ id: 'Run', title: 'Run', run() {} }), /not a name/);
});

test('the search finds by title first, then by group and hint', () => {
  const { commands } = some();
  assert.deepEqual(commands.search('r').map((c) => c.id)[0], 'sim.run');
  assert.deepEqual(commands.search('warm board').map((c) => c.id), ['result.temperature']);
  assert.deepEqual(commands.search('xyz'), []);
  assert.equal(commands.search('').length, 3);
});

test('listeners hear about changes until they stop listening', async () => {
  const { commands } = some();
  let heard = 0;
  const stop = commands.watch(() => { heard += 1; });
  await commands.run('sim.run');
  stop();
  commands.changed();
  assert.equal(heard, 1);
});
