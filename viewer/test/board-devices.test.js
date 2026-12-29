import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { DEVICES, deviceNote, devicesOf, externalDevices, inputsOf, readDevices } from '../src/board-devices.js';
import { connectCircuit } from '../src/circuit.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';

/** pads: { 1: 'GND', 2: ['OUT', 'its name'] } */
const part = (ref, value, pads, footprint = 'x') => `(footprint "lib:${footprint}" (layer "F.Cu") (at 0 0) (property "Reference" "${ref}") (property "Value" "${value}")
  ${Object.entries(pads).map(([n, net]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") ${[net].flat()[0] ? `(net "${[net].flat()[0]}")` : ''} ${Array.isArray(net) ? `(pinfunction "${net[1]}")` : ''})`).join(' ')})`;
const chip = part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 4: 'SDA', 6: 'unconnected-(U1-IO2-Pad6)', 9: ['X5', 'IO5'], 10: 'X6', 11: 'SCL' }); // GPIO4, 5, 6 and 7
const found = (...parts) => {
  const board = readBoard(`(kicad_pcb (version 20260206) ${[chip, ...parts].join(' ')})`);
  return devicesOf(board, circuitFromBoard(board));
};
const bme = (more = {}) => part('U2', 'BME280', { 1: ['GND', 'GND'], 2: ['+3V3', 'CSB'], 3: ['SDA', 'SDI'], 4: ['SCL', 'SCK'], 5: ['GND', 'SDO'], 8: ['+3V3', 'VDD'], ...more });
const pulls = [part('R1', '4k7', { 1: '+3V3', 2: 'SDA' }), part('R2', '4k7', { 1: '+3V3', 2: 'SCL' })];

test('a sensor: its pins through the nets of the board, and its address from the address pin', () => {
  assert.deepEqual(found(bme(), ...pulls), { lines: ['* device U2 = bme280 sda=GPIO4 scl=GPIO7 address=0x76'], left: [] });
  assert.match(found(bme({ 5: ['+3V3', 'SDO'] }), ...pulls).lines[0], /address=0x77/);
  // through a resistor
  assert.match(found(bme({ 5: ['A', 'SDO'] }), part('R3', '10k', { 1: 'A', 2: '+3V3' }), ...pulls).lines[0], /address=0x77/);
  // left open
  assert.deepEqual(found(bme({ 5: ['', 'SDO'] }), ...pulls).lines, ['* The board does not say the address of U2, so the usual one is taken', '* device U2 = bme280 sda=GPIO4 scl=GPIO7 address=0x76']);
});

test('a board with nothing but a sensor runs too', () => {
  const { lines } = found(bme());
  assert.deepEqual(lines.slice(1), ['V3V3 3V3 0 3.3']);
  assert.deepEqual(connectCircuit(lines.join('\n')).circuit.bare, ['SDA (GPIO4)', 'SCL (GPIO7)']);
});

test('swapped lines stay swapped, and a small resistor in the line does not hide the pin', () => {
  assert.match(found(bme({ 3: ['SCL', 'SDI'], 4: ['SDA', 'SCK'] }), ...pulls).lines[0], /sda=GPIO7 scl=GPIO4/);
  assert.match(found(bme({ 3: ['FAR', 'SDI'] }), part('R3', '33', { 1: 'FAR', 2: 'SDA' }), ...pulls).lines[0], /sda=GPIO4 scl=GPIO7/);
});

test('a missing pull-up is seen in the circuit, also after a change by hand', () => {
  const bare = (parts, more = '') => {
    const board = readBoard(`(kicad_pcb (version 20260206) ${[chip, bme(), ...parts].join(' ')})`);
    const simulated = circuitFromBoard(board);
    return connectCircuit([simulated.text, ...devicesOf(board, simulated).lines, more].join('\n')).circuit.bare;
  };
  assert.deepEqual(bare(pulls), []);
  assert.deepEqual(bare([pulls[0]]), ['SCL (GPIO7)']);
  assert.deepEqual(bare([pulls[0], part('R2', '4k7', { 1: 'GND', 2: 'SCL' })]), ['SCL (GPIO7)'], 'pulled down is not pulled up');
  assert.deepEqual(bare([pulls[0], part('R2', '1k', { 1: 'SCL', 2: 'GND' })], 'R9 +3V3 SCL 10k'), []);
  assert.deepEqual(connectCircuit('R1 GPIO8 0 1k\n* device U2 = bme280 sda=GPIO4 scl=GPIO7').circuit.bare, ['SDA (GPIO4)', 'SCL (GPIO7)']);
  assert.equal(deviceNote(readDevices(['* device U2 = bme280 sda=GPIO4 scl=GPIO7'], [4, 7])[0]), 'SDA on GPIO4, SCL on GPIO7, address 0x76.');
});

test('a module without pin names, by the nets on its pins', () => {
  assert.deepEqual(found(part('J3', 'SSD1306 OLED', { 1: 'GND', 2: '+3V3', 3: 'SCL', 4: 'SDA' }), ...pulls).lines, ['* The board does not say the address of J3, so the usual one is taken', '* device J3 = oled-ssd1306 sda=GPIO4 scl=GPIO7 address=0x3C']);
});

test('what cannot be simulated stays in the list, with the reason', () => {
  const why = (...parts) => Object.fromEntries(found(...parts).left.map((l) => [l.ref, l.why]));
  assert.match(why(part('U3', 'LIS3DH', { 1: 'SDA', 2: 'SCL' })).U3, /motion sensor .* no model yet/);
  assert.match(why(part('D1', 'WS2812B', { 1: '+3V3', 2: '', 3: 'GND', 4: 'X5' })).D1, /does not send its data signal yet/);
  assert.match(why(part('J3', 'OLED', { 1: 'GND', 2: '+3V3', 3: 'SCL', 4: 'SDA' })).J3, /does not say which kind\. .*: \* device J3 = oled-ssd1306 sda=GPIO4 scl=GPIO7$/);
  assert.match(why(part('J3', 'OLED', { 1: 'GND', 2: '+3V3' })).J3, /does not say which kind$/);
  assert.match(why(bme({ 2: ['X5', 'CSB'] })).U2, /by SPI/);
  assert.match(why(bme({ 4: ['LOOSE', 'SCK'] })).U2, /^SCL not connected to a pin of the chip/);
  assert.match(why(part('U2', 'BME280', { 1: 'A', 2: 'B' })).U2, /SDA and SCL are not known/);
  assert.equal(why(part('U9', 'XYZ', { 1: 'A' })).U9, 'type of part not known');
});

test('the line in the circuit becomes a device of the simulator, and mistakes in it are said', () => {
  const { system, circuit } = connectCircuit('* device U2 = BME280 sda=GPIO4 scl=io7\nR1 GPIO8 0 1k\n');
  assert.deepEqual(JSON.parse(system).external_devices, [{ id: 'U2', type: 'bme280', connection: 'i2c0', route: { sda: 'GPIO4', scl: 'GPIO7' }, config: { i2c_address: 0x76 } }]);
  assert.deepEqual(circuit.devices.map((d) => d.id), ['U2']);
  const says = (line, why) => assert.throws(() => connectCircuit(`R1 GPIO8 0 1k\n* device ${line}\n`), why);
  says('U2 = bme999 sda=GPIO4 scl=GPIO7', /Line 2: "bme999" is not a sensor or display that is known here/);
  says('U2 = bme280 sda=GPIO4', /Line 2: say which pin of the chip is SCL/);
  says('U2 = bme280 sda=GPIO4 scl=GPIO12', /which pin of the chip is SCL/);
  says('U2 = bme280 sda=GPIO4 scl=GPIO4', /two different pins/);
  says('U2 = bme280 sda=GPIO4 scl=GPIO7 address=300', /0x08 to 0x77/);
  assert.deepEqual(externalDevices([]), []);
});

test('every type here is one that LabWired describes, with the same usual address and values that can be set', () => {
  const folder = new URL('../../configs/devices/', import.meta.url);
  const described = new Map(readdirSync(folder).map((name) => readFileSync(new URL(name, folder), 'utf8')).map((text) => [/^type:\s*(\S+)/m.exec(text)?.[1], text]));
  for (const [, type, address] of DEVICES) {
    const text = described.get(type);
    assert.ok(text, type);
    const usual = Number(/default_address:\s*(0x[0-9a-f]+)/i.exec(text)[1]);
    assert.ok([address, address.low].includes(usual) || type === 'sht40', `${type}: ${usual}`);
    const inputs = inputsOf(text);
    assert.equal(inputs.length > 0, !type.startsWith('oled-'), type);
    for (const i of inputs) assert.ok(i.key && i.label && i.min < i.max && i.value >= i.min && i.value <= i.max, `${type}: ${JSON.stringify(i)}`);
  }
  assert.deepEqual(inputsOf(described.get('bme280'))[0], { key: 'temperature', label: 'Temperature', unit: '°C', min: -40, max: 85, value: 25 });
});
