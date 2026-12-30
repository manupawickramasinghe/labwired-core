// A board that breaks must not pass: the spike of a relay without its diode, and a part that its board makes hot.
// The boards here are made up. With PLANTED=<folder of planted faults> the same is looked at on a real board, which cannot be
// kept here because it has no licence.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { Session } from '../mcp/session.js';
import { toolsFor } from '../mcp/tools.js';
import { board, part } from '../test/mcp-project.js';

const ours = (path) => new URL(`../../${path}`, import.meta.url);
initSync({ module: readFileSync(ours('viewer/public/engine/labwired_wasm_bg.wasm')) });
const root = realpathSync(mkdtempSync(join(tmpdir(), 'labwired-no-false-pass-')));
after(() => rmSync(root, { recursive: true }));
copyFileSync(ours('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf'), join(root, 'blink.elf'));

/** -> use(tool, arguments): the data of its answer, on a new session with this folder */
const start = (folder) => {
  const tools = new Map(toolsFor(new Session(WasmSimulator, folder)).map((t) => [t.name, t]));
  return async (name, args = {}) => (await tools.get(name).handler(args)).structuredContent;
};
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not within ${by} of ${b}`);

const CHIP = part('U1', 'ESP32-C3 SuperMini', { 2: ['GND', 'GND'], 3: ['+3V3', '3V3'] }, 'x', '0 0');
const RELAY = [CHIP, part('SW1', 'Push', { 1: '+3V3', 2: 'GATE' }, 'x', '0 10'), part('R1', '10k', { 1: 'GATE', 2: 'GND' }, 'x', '10 10'), part('Q1', 'AO3400A', { 1: 'GATE', 2: 'GND', 3: 'LOW' }, 'SOT-23', '0 20'),
  part('K1', 'SRD-05VDC-SL-C', { 1: 'COM', 2: '+5V', 3: 'NO', 4: 'NC', 5: 'LOW' }, 'Relay_SRD_05', '0 30')];
const DIODE = part('D1', '1N4148W', { 1: ['+5V', 'K'], 2: ['LOW', 'A'] }, 'D_SOD-123', '0 40');

/** A button switches the transistor of a relay on and off again, and then nothing happens for a while */
async function switchRelay(...more) {
  writeFileSync(join(root, 'relay.kicad_pcb'), board(...RELAY, ...more));
  const use = start(root);
  await use('open_project', { board: 'relay.kicad_pcb', firmware: 'blink.elf', add: 'VPLUG +5V 0 5\n.tran 20u' });
  await use('run', { ms: 5 });
  await use('press', { control: 'press_SW1', ms: 30 });
  await use('run', { ms: 50 });
  return use;
}
const UNDER_30 = { type: 'volts', red: 'LOW', mode: 'max', max: 30 };

test('a relay without its diode fails at the transistor, though the spike is long over', async () => {
  const use = await switchRelay();
  const { result, tests: [test_] } = await use('check', { tests: [UNDER_30] });
  assert.deepEqual([result, test_.result], ['fail', 'fail']);
  assert.match(test_.found, / V at 35\.\d+ ms/);
  assert.equal((await use('check', { tests: [{ ...UNDER_30, mode: 'dc' }] })).result, 'fail', 'its average alone is no pass either');
});

test('the same relay with its diode passes', async () => {
  const use = await switchRelay(DIODE);
  assert.equal((await use('check', { tests: [UNDER_30] })).result, 'pass');
});

test('a part on a board that gets hot is as hot as the board under it', async () => {
  const track = (net, ...points) => points.slice(1).map((p, i) => `(segment (start ${points[i]}) (end ${p}) (width 1) (layer "F.Cu") (net "${net}"))`).join(' ');
  writeFileSync(join(root, 'hot.kicad_pcb'), board(CHIP.replace('(at 0 0)', '(at 0 30)'),
    part('U2', 'ACS712-20A', { 1: 'IN', 2: 'IN', 3: 'OUT', 4: 'OUT', 5: 'GND', 6: 'FILTER', 7: 'SENSE', 8: '+5V' }, 'SOIC-8', '0 0'),
    part('J1', 'load', { 1: 'IN', 2: 'OUT', 3: 'GND', 4: '+5V' }, 'plug', '0 10'), track('IN', '0 10', '0 0', '2 0'), track('OUT', '2 10', '4 0', '6 0')));
  const use = start(root);
  await use('open_project', { board: 'hot.kicad_pcb', firmware: 'blink.elf', add: 'VPLUG +5V 0 5\nILOAD 0 IN 10\nVBACK OUT 0 0' });
  await use('run', { ms: 20 });
  const map = await use('result', { show: 'temperature' });
  const { parts } = await use('heat');
  const sensor = parts.find((p) => p.ref === 'U2');
  // by itself 1.2 mohm x (10 A)² and 65 mW make it 4 °C warmer. 10 A in tracks of 1 mm make far more
  near(sensor.alone[1], 25 + (0.12 + 0.065) * 23, 0.2, 'alone');
  assert.ok(sensor.on_board.average > sensor.alone[1] + 10 && sensor.on_board.highest >= sensor.on_board.average && sensor.on_board.highest <= map.range.max + 1e-3, JSON.stringify(sensor));
  const limit = Math.round(sensor.alone[1] + 5);
  assert.equal((await use('check', { tests: [{ type: 'degrees_below', ref: 'U2', max: limit }] })).result, 'fail', 'the higher of the two counts');
  const row = (await use('result', { show: 'parts-temperature' })).rows.find((r) => r.ref === 'U2');
  assert.deepEqual(row.on_board, sensor.on_board);
});

const PLANTED = process.env.PLANTED;
const skip = !PLANTED && 'the board has no licence, so it is not here: set PLANTED to its folder';
const plugged = (ohms) => `VMAINS LINE NEUTRAL SIN(0 325.269 50)\nVHEATER NO HEATER 0\nRHEATER HEATER NEUTRAL ${ohms}\nREARTH NEUTRAL 0 1meg\nSWALL BTN_IN 0 press_wall ron=1 roff=1e9`;

test('ESPurna v2 without D1: 361 V at Q1 when the relay is switched off', { skip }, async () => {
  const use = start(PLANTED);
  await use('open_project', { board: 'boards/04-D1-not-fitted/espurna-v2.kicad_pcb', firmware: 'firmware.bin', add: `${plugged(57.5)}\n.tran 20u` });
  await use('run', { ms: 340 });
  await use('press', { control: 'press_wall', ms: 100 });
  await use('run', { ms: 100 });
  await use('press', { control: 'press_wall', ms: 100 });
  await use('run', { ms: 60 });
  const { tests: [spike] } = await use('check', { tests: [{ type: 'volts', red: 'REL_D', mode: 'max', max: 30 }] });
  assert.equal(spike.result, 'fail', JSON.stringify(spike));
  near(spike.at_ms, 550.08, 0.05, 'when');
});

test('ESPurna v2 at 10 A: U2 is on the hottest place of its board, about 69 °C above the air', { skip }, async () => {
  const use = start(PLANTED);
  await use('open_project', { board: 'boards/00-good/espurna-v2.kicad_pcb', firmware: 'firmware.bin', add: plugged(23) });
  await use('run', { ms: 255 });
  await use('set_control', { control: 'press_wall', on: true });
  // the heat is the average of the last 200 ms. At 120 ms the coil was still half cold, and the figure 15 degrees too low
  await use('run', { ms: 300 });
  const sensor = (await use('heat', { air: 25 })).parts.find((p) => p.ref === 'U2');
  near(sensor.on_board.highest - 25, 69, 4, 'U2 above the air');
  assert.ok(sensor.alone[0] < 32, 'the figure of the part alone says nothing about this board');
});
