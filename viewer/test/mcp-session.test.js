// What the MCP server may read, and how it judges, without the simulator.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { readInside } from '../mcp/session.js';
import { toolsFor, verdict } from '../mcp/tools.js';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'labwired-mcp-')));
after(() => rmSync(base, { recursive: true }));
const root = join(base, 'project');
mkdirSync(join(root, 'boards'), { recursive: true });
writeFileSync(join(root, 'boards', 'a.cir'), 'inside');
writeFileSync(join(root, '..hidden'), 'a name with dots');
writeFileSync(join(base, 'secret.txt'), 'outside');
mkdirSync(join(base, 'project-two'));
writeFileSync(join(base, 'project-two', 'b.cir'), 'outside too');
symlinkSync(join(base, 'secret.txt'), join(root, 'link.cir'));
symlinkSync(base, join(root, 'up'));

test('files inside the folder are read, by any path that stays there', () => {
  for (const path of ['boards/a.cir', join(root, 'boards/a.cir'), 'boards/../boards/a.cir']) assert.equal(readInside(root, path).toString(), 'inside');
  assert.equal(readInside(root, '..hidden').toString(), 'a name with dots');
});

test('nothing outside the folder is read', () => {
  for (const path of ['../secret.txt', join(base, 'secret.txt'), 'link.cir', 'up/secret.txt', '../project-two/b.cir', '/etc/hostname', '..']) assert.throws(() => readInside(root, path), /outside the folder/, path);
  assert.throws(() => readInside(root, 'boards'), /not a file/);
  assert.throws(() => readInside(root, 'nothing.cir'), /There is no file/);
});

test('the whole passes only if every test does', () => {
  const of = (...results) => verdict(results.map((result) => ({ result })));
  assert.equal(of('pass', 'pass'), 'pass');
  assert.equal(of('pass', 'not checked'), 'not checked');
  assert.equal(of('not checked', 'fail', 'pass'), 'fail');
  assert.equal(of(), 'not checked');
});

/** A project in which U5 on node OUT has no model */
const pretend = (more = {}) => ({
  project: {}, warnings: [], machine: { supply: () => ({ routed: false }) }, ms: 10, pins: [{ pin: 'GPIO8', level: 'high' }], run: async (ms) => ms,
  nodeOf: (name) => name, missingAt: (node) => (node === 'OUT' ? ['U5'] : []), measure: () => 3.3, serial: () => ({ text: 'hello\n', next: 6 }),
  heat: () => [{ ref: 'R1', watts: [1, 1], celsius: [60, 90] }, { ref: 'Q1', watts: [1, 1], celsius: [50, 50], atLeast: true }, { ref: 'U3', watts: [1, 2], celsius: null }],
  ...more,
});
const check = async (session, ...tests) => (await toolsFor(session).find((t) => t.name === 'check').handler({ tests })).structuredContent;

test('a part without a model gives "not checked", unless the test says that it does not matter', async () => {
  const supply = { type: 'volts', red: '3V3', min: 3.2, max: 3.4 };
  const out = { ...supply, red: 'OUT' };
  assert.equal((await check(pretend(), supply)).result, 'pass');
  const both = await check(pretend(), supply, out);
  assert.deepEqual([both.result, both.tests[1].result], ['not checked', 'not checked']);
  assert.match(both.tests[1].why, /U5 on this net is not simulated/);
  assert.deepEqual((await check(pretend(), { ...out, ignore: ['U5'] })).tests[0].ignored, ['U5']);
});

test('what cannot be told is not checked, and a test without limits is no pass', async () => {
  const of = async (t) => (await check(pretend(), t)).result;
  assert.equal(await of({ type: 'volts', red: '3V3' }), 'not checked');
  assert.equal(await of({ type: 'degrees_below', ref: 'R1', max: 80 }), 'fail', 'its warm end counts');
  assert.equal(await of({ type: 'degrees_below', ref: 'R1', max: 100 }), 'pass');
  assert.equal(await of({ type: 'degrees_below', ref: 'Q1', max: 80 }), 'not checked', 'it says 50 °C or more');
  assert.equal(await of({ type: 'degrees_below', ref: 'Q1', max: 40 }), 'fail');
  assert.equal(await of({ type: 'degrees_below', ref: 'U3', max: 80 }), 'not checked');
  assert.equal(await of({ type: 'watts_below', ref: 'U9', max: 80 }), 'not checked');
  assert.equal(await of({ type: 'level', pin: 'GPIO5', is: 'high' }), 'not checked');
  assert.equal(await of({ type: 'serial_matches', text: '^hel+o$' }), 'pass');
  assert.equal(await of({ type: 'serial_contains', text: 'bye' }), 'fail');
});

test('too much voltage on the chip fails the whole', async () => {
  const { result, tests } = await check(pretend({ warnings: ['GPIO3: up to 4.95 V'] }), { type: 'serial_contains', text: 'hello' });
  assert.equal(result, 'fail');
  assert.equal(tests.length, 2);
});

test('a mistake in this program is an error, not "not checked"', async () => {
  await assert.rejects(check(pretend({ measure: () => undefined.volts }), { type: 'volts', red: '3V3', min: 1 }), TypeError);
  assert.equal((await check(pretend(), { type: 'serial_matches', text: '(' })).result, 'not checked', 'a broken pattern is the agent\'s');
});
