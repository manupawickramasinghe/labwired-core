// The MCP server as an agent starts it: a program of its own, spoken to over standard input and output.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'labwired-mcp-'));
const server = spawn(process.execPath, [here('../mcp/server.js'), '--root', root], { stdio: ['pipe', 'pipe', 'ignore'] });
after(() => { server.kill(); rmSync(root, { recursive: true }); });
const waiting = new Map();
const strange = [];
createInterface({ input: server.stdout }).on('line', (line) => {
  try {
    const { id, result, error } = JSON.parse(line);
    waiting.get(id)({ result, error });
  } catch { strange.push(line); }
});
let count = 0;
const ask = (method, params) => new Promise((done) => {
  waiting.set((count += 1), done);
  server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: count, method, params })}\n`);
});
/** -> the data of the answer, or the error as text */
const use = async (name, args = {}) => {
  const { result, error } = await ask('tools/call', { name, arguments: args });
  assert.equal(error, undefined, JSON.stringify(error));
  return result.isError ? result.content[0].text : result.structuredContent;
};
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);

const part = (ref, value, pads, at) => `(footprint "x:y" (layer "F.Cu") (at ${at}) (property "Reference" "${ref}") (property "Value" "${value}")
  ${Object.entries(pads).map(([n, net], i) => `(pad "${n}" smd rect (at ${i * 2} 0) (size 1 1) (layers "F.Cu") (net "${net}")${/^U1$/.test(ref) ? ` (pinfunction "${{ 2: 'GND', 3: '3V3', 7: 'IO3', 12: 'IO8' }[n]}")` : ''})`).join(' ')})`;
writeFileSync(join(root, 'board.kicad_pcb'), `(kicad_pcb (version 20260206) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (2 "B.Cu" signal)) (setup)
  ${part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 7: 'MID', 12: 'LED' }, '0 0')} ${part('R1', '10k', { 1: '+3V3', 2: 'MID' }, '0 10')} ${part('R2', '20k', { 1: 'MID', 2: 'GND' }, '0 20')}
  ${part('R3', '330', { 1: 'LED', 2: 'GND' }, '0 30')} ${part('U7', 'XYZ1234', { 1: 'LED', 2: 'GND' }, '0 40')} ${part('J1', 'plug', { 1: 'MID', 2: 'GND' }, '0 50')}
  (segment (start 2 10) (end 4 0) (width 0.2) (layer "F.Cu") (net "MID")) (segment (start 2 10) (end 0 20) (width 0.2) (layer "F.Cu") (net "MID")))`);
copyFileSync(here('../../examples/esp32c3-blinky/firmware/esp32c3_blinky.elf'), join(root, 'blink.elf'));
writeFileSync(join(root, 'mains.kicad_pcb'), `(kicad_pcb (version 20260206) (layers (0 "F.Cu" signal) (2 "B.Cu" signal)) (setup) ${part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3' }, '0 0')} ${part('J1', 'mains', { 1: 'LINE', 2: 'GND' }, '0 10')} ${part('R1', '1M', { 1: 'LINE', 2: 'GND' }, '0 20')})`);
writeFileSync(join(root, 'button.cir'), '* button\nV1 3V3 0 3.3\nS1 GPIO9 0 press_BOOT ron=0.05 roff=1e9\nS2 3V3 lamp lamp_on ron=1 roff=1e9\nR1 lamp 0 1k\nR2 five GPIO3 100\nV5 five 0 dc 0\n.tran 10u\n');

test('a board is opened, run, measured and probed', async () => {
  const { result } = await ask('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(result.serverInfo.name, 'labwired-local');
  for (const [name, args] of [['run', { ms: 5 }], ['restart'], ['measure', { red: 'MID' }], ['waveform', { nodes: ['MID'], ms: 5 }], ['probe', { ref: 'R1', pad: '1' }], ['pins'], ['press', { control: 'x', ms: 1 }],
    ['set_control', { control: 'x', on: true }], ['set_sensor', { id: 'U2', channel: 'x', value: 1 }], ['copper'], ['heat'], ['check', { tests: [{ type: 'pins' }] }]]) assert.match(await use(name, args), /No project is open/, name);
  const open = await use('open_project', { board: 'board.kicad_pcb', firmware: 'blink.elf' });
  assert.deepEqual(open.pins, [{ pin: 'GPIO3', node: 'MID' }, { pin: 'GPIO8', node: 'LED' }]);
  assert.deepEqual(open.not_simulated.map((p) => p.ref).sort(), ['J1', 'U7']);
  assert.match(await use('measure', { red: 'MID' }), /Run at least/);
  assert.equal((await use('run', { ms: 20 })).ran_ms, 20);
  near((await use('measure', { red: 'GPIO3' })).value, 2.2, 0.002); // 3.3 V x 20 / 30
  near((await use('measure', { red: 'GND', black: 'MID' })).value, -2.2, 0.002);
  near((await use('measure', { wire: 'chip' })).value, 0.028, 0.001);
  const probe = await use('probe', { ref: 'R2', pad: '1' });
  assert.equal(probe.net, 'MID');
  near(probe.volts, 2.2, 0.002);
  near(probe.amps, 110e-6, 1e-6); // 3.3 V on 30 kohm
  assert.match(await use('probe', { ref: 'R9', pad: '1' }), /There is no part "R9"/);
  const { waves: [wave] } = await use('waveform', { nodes: ['MID'], ms: 5, points: 20 });
  assert.ok(wave.volts.length <= 20 && wave.volts.every((v) => Math.abs(v - 2.2) < 0.01));
  // two tracks of 10.2 mm, 0.2 mm wide and 35 um thick: 25 mohm each, from their middles to the edge of the pads
  const mid = (await use('copper')).nets.find((net) => net.net === 'MID');
  near(mid.ohms, 0.047, 0.006);
  near((await use('heat')).parts.find((p) => p.ref === 'R2').watts[0], 2.2 ** 2 / 20e3, 2e-6);
});

test('check says pass, fail and not checked', async () => {
  const { result, tests } = await use('check', { tests: [
    { type: 'serial_contains', text: 'LED ON', within_ms: 200 },
    { type: 'volts', red: 'MID', min: 2.19, max: 2.21 },
    { type: 'volts', red: 'MID', max: 1 },
    { type: 'volts', red: 'LED', min: 0 },
    { type: 'volts', red: 'NOWHERE', min: 0 },
  ] });
  assert.equal(result, 'fail');
  assert.deepEqual(tests.map((t) => t.result), ['pass', 'pass', 'fail', 'not checked', 'not checked']);
  assert.match(tests[3].why, /U7/);
});

test('an STM32: its pins by name, its own clock, and a program that is asked for', async () => {
  copyFileSync(here('../projects/blue-pill/board.kicad_pcb'), join(root, 'blue-pill.kicad_pcb'));
  copyFileSync(here('../../tests/fixtures/stm32f103-blinky.elf'), join(root, 'arm.elf'));
  assert.match(await use('open_project', { board: 'blue-pill.kicad_pcb' }), /Give a program for the STM32F103C8 too/);
  assert.match(await use('open_project', { board: 'blue-pill.kicad_pcb', firmware: 'blink.elf' }), /not a program for the STM32F103C8/);
  const open = await use('open_project', { board: 'blue-pill.kicad_pcb', firmware: 'arm.elf' });
  assert.deepEqual([open.chip, open.pins], ['STM32F103C8', [{ pin: 'PA5', node: 'LED' }]]);
  const { result, chip_ms: ms } = await use('check', { tests: [
    { type: 'serial_contains', text: 'LED ON\n', within_ms: 400 },
    { type: 'level', pin: 'PA5', is: 'high', within_ms: 20 },
    { type: 'volts', red: 'PA5', min: 3, max: 3.2, within_ms: 20 },
  ] });
  assert.equal(result, 'pass');
  assert.ok(ms < 440, `${ms} ms`);
  near((await use('probe', { ref: 'R1', pad: '1' })).amps, 0.0037, 0.0003);
});

test('a probe on mains says that it is mains, and run tells only what is new', async () => {
  await use('open_project', { board: 'mains.kicad_pcb', add: 'VMAINS LINE 0 SIN(0 325.27 50)' });
  await use('run', { ms: 21 });
  const { volts, volts_ac: ac } = await use('probe', { ref: 'R1', pad: '1' });
  near(volts, 0, 1.5);
  near(ac, 230, 0.5);
  const say = async () => (await ask('tools/call', { name: 'run', arguments: { ms: 5 } })).result.content[0].text;
  assert.doesNotMatch(await say(), /BOOT/, 'that was in the first answer');
  await use('restart');
  assert.match(await say(), /BOOT/);
});

test('buttons and switches, a restart, and a bad file that does not harm the open project', async () => {
  const { controls } = await use('open_project', { circuit: 'button.cir' });
  assert.deepEqual(controls.sort(), ['lamp_on', 'press_BOOT', 'wifi_burst']);
  await use('run', { ms: 5 });
  near((await use('measure', { red: 'lamp' })).value, 0, 0.001);
  await use('set_control', { control: 'lamp_on', on: true });
  await use('press', { control: 'press_BOOT', ms: 5 });
  near((await use('measure', { red: 'lamp' })).value, 3.3, 0.01);
  near((await use('measure', { red: 'GPIO9', mode: 'max' })).value, 0, 0.01);
  await use('run', { ms: 5 });
  near((await use('measure', { red: 'GPIO9', mode: 'min' })).value, 3.3, 0.01);
  assert.equal((await use('restart')).chip_ms, 0);
  writeFileSync(join(root, 'bad.cir'), 'V1 3V3 0 3.3\nR1 3V3 0 zero\n');
  assert.match(await use('open_project', { circuit: 'bad.cir' }), /[Ll]ine 2/);
  assert.match(await use('open_project', { circuit: '../../etc/hostname' }), /outside the folder|no file/);
  await use('run', { ms: 5 });
  near((await use('measure', { red: 'lamp' })).value, 3.3, 0.01);
  assert.deepEqual(strange, [], 'nothing but messages on standard output');
});
