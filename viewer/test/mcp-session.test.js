// What the MCP server may read, and how it judges, without the simulator.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Session, readInside } from '../mcp/session.js';
import { NoEngine } from './mcp-project.js';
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

/** seen: what extreme() finds out about a node */
const peaked = (seen, more = {}) => pretend({ extreme: () => ({ value: 361.3, held: 5, at_ms: 550.08, coil: null, since_ms: 0, whole: true, early: false, brief: true, ...seen }), ...more });
const LIMIT = { type: 'volts', red: 'LOW', mode: 'max', max: 30 };

test('the highest voltage of the run: a spike at a coil fails, elsewhere it is not checked, and never a pass', async () => {
  const [atCoil] = (await check(peaked({ coil: 'K1' }), LIMIT)).tests;
  assert.deepEqual([atCoil.result, atCoil.at_ms, atCoil.found], ['fail', 550.08, '361.3 V at 550.08 ms, for one or two steps, at the coil K1. A coil makes such peaks when its current is switched off']);
  const [elsewhere] = (await check(peaked({}), LIMIT)).tests;
  assert.equal(elsewhere.result, 'not checked');
  assert.match(elsewhere.why, /361\.3 V at 550\.08 ms for one or two steps/);
  assert.equal((await check(peaked({ held: 40 }), LIMIT)).result, 'fail', 'it lasted');
  assert.equal((await check(peaked({ value: 29, held: 29 }), LIMIT)).result, 'pass');
});

test('what was not watched is no pass, and an average does not hide the spike of a coil', async () => {
  const quiet = { value: 5, held: 5 };
  assert.equal((await check(peaked({ ...quiet, whole: false }), LIMIT)).result, 'not checked');
  assert.equal((await check(peaked({ coil: 'K1', early: true }), LIMIT)).result, 'not checked');
  assert.equal((await check(peaked({}), { ...LIMIT, max: undefined })).result, 'not checked');
  const average = { ...LIMIT, mode: 'dc' };
  assert.deepEqual([(await check(peaked({ coil: 'K1' }), average)).result, (await check(peaked({}), average)).result], ['fail', 'pass']);
  assert.equal((await check(peaked({ coil: 'K1', held: 31 }), average)).result, 'pass', 'pulses that last are what an average is for');
});

test('the lowest voltage, and one that has to be reached', async () => {
  const low = peaked({ value: -2, held: -1 });
  assert.equal((await check(low, { type: 'volts', red: 'A', mode: 'min', min: -1.5 })).result, 'not checked');
  assert.equal((await check(low, { type: 'volts', red: 'A', mode: 'min', min: -3 })).result, 'pass');
  assert.equal((await check(peaked({}), { type: 'volts', red: 'A', mode: 'max', min: 100 })).result, 'fail', 'a spike of one step has not reached it');
});

test('"never above" is looked at until its time is over, and stops at the first fail', async () => {
  let [ms, value] = [0, 5];
  const session = peaked({}, { run: async (more) => { ms += more; if (ms > 40) value = 50; return more; }, extreme: () => ({ value, held: value, at_ms: ms, coil: null, since_ms: 0, whole: true, early: false }) });
  assert.equal((await check(session, { ...LIMIT, within_ms: 100 })).result, 'fail');
  assert.equal(ms, 50);
});

test('a part without supply: its output is not checked, and the whole does not pass', async () => {
  const dead = (certain) => pretend({ project: { unpowered: [{ ref: 'U7', net: '+3.3V', certain, reach: new Set(['sense']) }] } });
  const { result, tests } = await check(dead(true), { type: 'volts', red: 'SENSE', min: 0 }, { type: 'volts', red: '3V3', min: 3 }, { type: 'watts_below', ref: 'U7', max: 1 });
  assert.deepEqual([result, tests.map((t) => t.result)], ['fail', ['not checked', 'pass', 'not checked', 'fail']]);
  assert.match(tests[0].why, /U7 decides the voltage there, and it has no supply on \+3\.3V/);
  assert.equal((await check(dead(false), { type: 'volts', red: '3V3', min: 3 })).result, 'not checked');
});

test('a short peak on the chip is not a pass', async () => {
  assert.equal((await check(pretend({ unsure: ['GPIO3: 9.00 V at 3.00 ms'] }), { type: 'serial_contains', text: 'hello' })).result, 'not checked');
});

test('Session opens an ESP32-S3 merged flash image with esp32s3_* ROM blobs and chip YAML', () => {
  const s3Dir = join(base, 's3');
  mkdirSync(s3Dir, { recursive: true });
  writeFileSync(join(s3Dir, 'board.cir'), '* chip ESP32-S3\nV1 3V3 0 3.3\nR1 GPIO48 0 1k\n');
  const flash = readFileSync(new URL('../../tests/fixtures/source-debug/esp32s3-arduino-flash.bin', import.meta.url));
  writeFileSync(join(s3Dir, 's3.bin'), flash);
  const session = new Session(NoEngine, s3Dir);
  session.open({ circuit: 'board.cir', firmware: 's3.bin' });
  assert.equal(session.project.read.chip.id, 'esp32s3');
  assert.match(session.project.program.chip, /^name: "esp32s3"/m);
  assert.deepEqual(Object.keys(session.project.program.blobs).sort(), ['esp32s3_drom', 'esp32s3_flash', 'esp32s3_irom']);
  assert.deepEqual(session.project.program.blobs.esp32s3_flash, new Uint8Array(flash));
});
