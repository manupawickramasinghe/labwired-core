// Sensors and displays of a KiCad board, with real programs, in the engine that the page uses.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { devicesOf } from '../src/board-devices.js';
import { connectCircuit } from '../src/circuit.js';
import { isDot } from '../src/display.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { Machine } from '../src/machine.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });
const part = (ref, value, pads) => `(footprint "x:y" (layer "F.Cu") (at 0 0) (property "Reference" "${ref}") (property "Value" "${value}")
  ${Object.entries(pads).map(([n, [net, name]]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net "${net}") (pinfunction "${name}"))`).join(' ')})`;

/** A board with a SuperMini, pull-ups and one device -> a machine that runs this program */
function machineFor(flash, bus, device, pullUps = true) {
  const board = readBoard(`(kicad_pcb (version 20260206) ${[
    part('U1', 'ESP32-C3 SuperMini', { 2: ['GND', 'GND'], 3: ['+3V3', '3V3'], ...bus }),
    ...(pullUps ? [part('R1', '4k7', { 1: ['+3V3', '~'], 2: ['SDA', '~'] }), part('R2', '4k7', { 1: ['+3V3', '~'], 2: ['SCL', '~'] })] : []), device,
  ].join(' ')})`);
  const simulated = circuitFromBoard(board);
  const { lines, left } = devicesOf(board, simulated);
  assert.deepEqual(left, []);
  return new Machine(WasmSimulator, {
    system: connectCircuit(simulated.text.replace(/\.end$/, [...lines, '.end'].join('\n'))).system,
    chip: read('configs/chips/esp32c3.yaml').toString(),
    blobs: { esp32c3_flash: read(flash), esp32c3_irom: read('crates/core/roms/esp32c3/esp32c3_rom.bin'), esp32c3_drom: read('crates/core/roms/esp32c3/esp32c3_drom.bin') },
  }, [8]);
}
/** Runs until the text says so, at most 1.5 s of the chip's time */
function runUntil(machine, said) {
  let text = '';
  for (let ms = 0; ms < 1500 && !said.test(text); ms += 10) {
    text += machine.step(1_600_000).text;
    machine.waves();
  }
  return text;
}

const XIAO = { 10: ['SDA', 'IO6'], 11: ['SCL', 'IO7'] };
const bme = (sda, scl, sdo) => part('U2', 'BME280', { 1: ['GND', 'GND'], 2: ['+3V3', 'CSB'], 3: [sda, 'SDI'], 4: [scl, 'SCK'], 5: [sdo, 'SDO'], 8: ['+3V3', 'VDD'] });
const readsBme = (sda, scl, sdo, pullUps) => {
  const machine = machineFor('viewer/e2e/fixtures/xiao-bme280-flash.bin', XIAO, bme(sda, scl, sdo), pullUps);
  machine.measure([{ component: 'U2', channel: 'temperature', value: 31 }]);
  return runUntil(machine, /CENTI_C=.*\n|ERROR/);
};

test('an Arduino sketch reads 31.00 °C from the BME280 of the board', () => {
  const text = readsBme('SDA', 'SCL', '+3V3');
  assert.match(text, /BME280_ID=0x60\n/);
  assert.match(text, /BME280_TEMP_CENTI_C=3100\n/);
  assert.equal(text.match(/Disabling RNG/g).length, 1, 'what the program says on both consoles is shown once');
});

test('with SDA and SCL swapped, or with another address, the sketch does not find it', () => {
  assert.match(readsBme('SCL', 'SDA', '+3V3'), /BME280_I2C_ERROR/);
  assert.match(readsBme('SDA', 'SCL', 'GND'), /BME280_I2C_ERROR/);
});

test('missing pull-ups are not noticed by the simulator, which is why the page has to say so', () => {
  assert.match(readsBme('SDA', 'SCL', '+3V3', false), /CENTI_C=3100/);
});

test('an SSD1306 shows the picture that an ESP-IDF program draws', () => {
  const machine = machineFor('crates/wasm/tests/fixtures/esp32c3-oled-demo-flash.bin', { 4: ['SDA', 'IO4'], 9: ['SCL', 'IO5'] },
    part('J1', 'SSD1306 OLED', { 1: ['GND', 'GND'], 2: ['+3V3', 'VCC'], 3: ['SCL', 'SCL'], 4: ['SDA', 'SDA'] }));
  const empty = machine.display('J1', null);
  assert.ok(empty.bytes.every((b) => b === 0));
  assert.equal(machine.display('J1', empty.generation), null, 'nothing new');
  runUntil(machine, /OLED painted/);
  const picture = machine.display('J1', empty.generation);
  const rows = Array.from({ length: picture.height }, (_, y) => Array.from({ length: picture.width }, (_, x) => (isDot(picture, x, y) ? '#' : '.')).join(''));
  assert.equal(`${rows.join('\n')}\n`, read('viewer/e2e/fixtures/oled-picture.txt').toString());
});
