// Circuits and boards with an STM32 or a CH32V.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { devicesOf } from '../src/board-devices.js';
import { CHIPS, chipCalled, labelOf, pinCalled, routeOf, wireOf } from '../src/chips.js';
import { connectCircuit, readCircuit } from '../src/circuit.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const chip = (id) => CHIPS.find((c) => c.id === id);

test("every pin and ADC pin of the list is in LabWired's own file for that chip, and its clock is the same", () => {
  for (const c of CHIPS.filter(({ id }) => !['esp32c3', 'esp32s3', 'esp8266', 'nrf52840', 'attiny402', 'attiny816'].includes(id))) {
    const file = read(`configs/chips/${c.file}.yaml`);
    const [pins, analog] = [file.slice(file.search(/^pins:/m)), file.slice(file.search(/^analog_pins:/m))];
    for (const pin of c.pins) assert.match(pins, new RegExp(`^  ${pin}: `, 'm'), `${c.name} ${pin}`);
    for (const pin of c.adc) assert.ok(c.pins.includes(pin) && new RegExp(`^  ${pin}: `, 'm').test(analog), `${c.name} ADC ${pin}`);
    assert.equal(Number(/^cpu_hz: ([\d_]+)/m.exec(file)[1].replaceAll('_', '')), c.clockHz, c.name);
    const ram = /^ram:\s*(?:\n\s+(?:base:.*|#.*))*\n\s+size: "?(\d+) ?K/m.exec(file);
    assert.equal(Number(ram[1]) * 1024, c.mainRam ?? c.ram, c.name);
  }
  for (const id of ['attiny402', 'attiny816']) {
    const t = chip(id);
    const tFile = read(`configs/chips/${t.file}.yaml`);
    const tPins = tFile.slice(tFile.search(/^pins:/m));
    for (const pin of t.pins) assert.match(tPins, new RegExp(`^  ${pin}: `, 'm'), `${t.name} ${pin}`);
    for (const pin of t.adc) assert.match(tPins, new RegExp(`^  ${pin}:.*type: adc`, 'm'), `${t.name} ADC ${pin}`);
    assert.equal(Number(/^cpu_hz: ([\d_]+)/m.exec(tFile)[1].replaceAll('_', '')), t.clockHz, t.name);
    const ram = /^ram:\s*(?:\n\s+(?:base:.*|#.*))*\n\s+size: "?(\d+) ?B/m.exec(tFile);
    assert.equal(Number(ram[1]), t.ram, t.name);
  }
  const esp8266 = chip('esp8266');
  const espFile = read(`configs/chips/${esp8266.file}.yaml`);
  for (const pin of esp8266.pins) assert.match(espFile, new RegExp(`^  GPIO${pin}: `, 'm'), `ESP8266 GPIO${pin}`);
  assert.match(espFile, /^  A0: /m, 'ESP8266 A0');
  assert.equal(Number(/^cpu_hz: ([\d_]+)/m.exec(espFile)[1].replaceAll('_', '')), esp8266.clockHz, 'ESP8266 clockHz');
  const nrf = chip('nrf52840');
  const nrfFile = read(`configs/chips/${nrf.file}.yaml`);
  for (const pin of nrf.adc) assert.ok(nrf.pins.includes(pin) && new RegExp(`^  ${pin.replace('.', '\\.')}: `, 'm').test(nrfFile), `nRF52840 ADC ${pin}`);
  assert.equal(Number(/^cpu_hz: ([\d_]+)/m.exec(nrfFile)[1].replaceAll('_', '')), nrf.clockHz, 'nRF52840 clockHz');
  const s3 = chip('esp32s3');
  const s3File = read(`configs/chips/${s3.file}.yaml`);
  const s3Analog = s3File.slice(s3File.search(/^analog_pins:/m));
  for (const pin of s3.adc) assert.ok(s3.pins.includes(pin) && new RegExp(`^  GPIO${pin}: `, 'm').test(s3Analog), `ESP32-S3 ADC GPIO${pin}`);
  assert.equal(Number(/^cpu_hz: ([\d_]+)/m.exec(s3File)[1].replaceAll('_', '')), s3.clockHz, 'ESP32-S3 clockHz');
  assert.equal(s3.pull, 45_000);
  assert.deepEqual([s3.drive(17), s3.drive(18), s3.drive(19), s3.drive(20), s3.drive(48)], [68, 68, 17, 17, 34]);
  for (const flashPin of [22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]) assert.equal(s3.pins.includes(flashPin), false, `GPIO${flashPin}`);
  assert.equal(s3.pins.includes(0) && s3.pins.includes(21) && s3.pins.includes(33) && s3.pins.includes(48), true);
});

test('names of pins and parts', () => {
  assert.deepEqual([labelOf(8), labelOf('PA5'), routeOf(8), routeOf('PA5')], ['GPIO8', 'PA5', 'gpio8', 'pa5']);
  assert.deepEqual(wireOf('PC13'), { kind: 'gpio', peripheral: 'gpioc', pin: 13 });
  assert.equal(pinCalled(chip('stm32f103c8'), 'PC13/TAMPER_RTC'), 'PC13');
  assert.equal(pinCalled(chip('stm32f401cc'), 'PB11'), undefined, 'this package has none');
  assert.equal(pinCalled(CHIPS[0], 'GPIO12'), undefined);
  assert.equal(pinCalled(chip('esp32s3'), 'GPIO48'), 48);
  assert.equal(pinCalled(chip('esp32s3'), 'GPIO26'), undefined);
  for (const [value, id] of [['STM32F103C8T6', 'stm32f103c8'], ['BluePill_STM32F103C', 'stm32f103c8'], ['STM32F401CCUx', 'stm32f401cc'], ['CH32V003F4P6', 'ch32v003f4'], ['CH32V203C8T6', 'ch32v203c8'], ['XIAO-ESP32-C3', 'esp32c3'], ['ESP32-S3', 'esp32s3'], ['ESP32-S3-WROOM-1-N16R8', 'esp32s3'], ['XIAO_ESP32S3', 'esp32s3']]) assert.equal(chipCalled(value)?.id, id, value);
  for (const value of ['STM32F407VG', 'STM32F103RB', 'CH32V307', 'ESP32-S2', 'ESP32-S31', 'S32K388']) assert.equal(chipCalled(value), undefined, value);
});

test('a circuit says its chip, connects PA5 by name, and gets the resistances of that chip', () => {
  const { chip: found, system, circuit } = connectCircuit('* chip STM32F103C8T6\nV1 3V3 0 3.3\nR1 PA5 out 330\nC1 out 0 1u\nR2 PC13 0 1k\n');
  assert.equal(found.id, 'stm32f103c8');
  const { chip: id, cosim_models: [board] } = JSON.parse(system);
  assert.equal(id, 'stm32f103c8');
  assert.equal(board.inputs.lw_levelPA5, 'board.gpio_pad.pa5');
  assert.equal(board.outputs.lw_adcPA5, 'board.analog.pa5_volts');
  assert.equal(board.outputs.lw_adcPC13, undefined, 'PC13 cannot measure');
  assert.match(board.config.netlist_text, /Slw_highPA5 3V3 lw_outPA5 lw_levelPA5 ron=50 /);
  assert.match(board.config.netlist_text, /Slw_highPC13 3V3 lw_outPC13 lw_levelPC13 ron=133 /);
  assert.match(board.config.netlist_text, /Slw_upPA5 3V3 PA5 lw_pullupPA5 ron=40000 /);
  assert.equal(board.outputs.lw_vdd, undefined, 'its supply is not followed yet');
  assert.deepEqual([circuit.limits, circuit.supply], [[], undefined]);
  assert.deepEqual(circuit.pins.map(([, name]) => name), ['Supply of the chip', 'PA5', 'PC13']);
});

test('without a "* chip" line it is an ESP32-C3, or the chip of the program', () => {
  assert.equal(readCircuit('R1 GPIO8 0 1k').chip.id, 'esp32c3');
  assert.equal(readCircuit('R1 PC0 0 1k', chip('ch32v003f4')).pins.get('PC0'), 'PC0');
  assert.equal(readCircuit('* chip ESP32-C3\nR1 GPIO8 0 1k', chip('ch32v003f4')).chip.id, 'esp32c3');
});

test('what is wrong is said in words', () => {
  const why = (text) => { try { connectCircuit(text); } catch (error) { return error.message; } return 'accepted'; };
  assert.equal(why('R1 a 0 1k\n* chip STM32H743'), 'Line 2: "STM32H743" cannot be simulated here yet. These can: ESP32-C3, ESP32-S3, STM32F103C8, STM32F401CC, STM32F401CE, CH32V203C8, CH32V003F4, ESP8266, STM32F407VE, RP2040, nRF52840, CH32V003J4, STM32F105RB, ATtiny402 and ATtiny816.');
  assert.match(why('* chip CH32V003F4\nR1 PA5 0 1k'), /^The CH32V003F4 has no pin PA5 for a circuit\. It has PA1, PA2, PC0/);
  assert.equal(why('* chip CH32V003F4\n* pin EN = a\nR1 a 0 1k'), 'Line 2: "EN" is not a pin. Use PA1 or 3V3.');
  assert.match(why('* chip STM32F103C8\n* device U2 = bme280 sda=GPIO6 scl=GPIO7\nR1 PA5 0 1k'), /^Sensors and displays work with the ESP32-C3 only for now/);
});

test('the example boards: pins by the names of their pads', () => {
  for (const [name, id, pin] of [['blue-pill', 'stm32f103c8', 'PA5'], ['ch32v003', 'ch32v003f4', 'PC0']]) {
    const made = circuitFromBoard(readBoard(read(`viewer/projects/${name}/board.kicad_pcb`)));
    assert.equal(made.kind.id, id);
    assert.deepEqual(made.left.map((l) => l.ref), ['J1']);
    const circuit = readCircuit(made.text);
    assert.deepEqual([circuit.chip.id, [...circuit.pins], circuit.supply], [id, [[pin, 'LED']], '+3V3']);
  }
});

const part = (ref, value, pads) => `(footprint "x:y" (layer "F.Cu") (at 0 0) (property "Reference" "${ref}") (property "Value" "${value}") ${pads.map(([n, net, name]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net "${net}")${name ? ` (pinfunction "${name}")` : ''})`).join(' ')})`;
const boardOf = (...parts) => readBoard(`(kicad_pcb (version 20260206) ${parts.join(' ')})`);

test('a Blue Pill as a module has its pins as printed. Numbers alone connect nothing', () => {
  const module = (names) => circuitFromBoard(boardOf(part('U1', 'BluePill', [[1, 'LED', names && 'A5'], [2, 'GND', names && 'G'], [3, '+3V3', names && '3.3']]), part('R1', '1k', [[1, 'LED'], [2, 'GND']]), part('R2', '1k', [[1, '+3V3'], [2, 'GND']])));
  assert.deepEqual([...readCircuit(module(true).text).pins], [['PA5', 'LED']]);
  assert.equal(readCircuit(module(false).text).pins.size, 0);
  // a ball called A5 is a place under the chip, not the pin PA5
  const ball = circuitFromBoard(boardOf(part('U1', 'STM32F103C8', [['A5', 'LED', 'PB7'], ['B1', 'GND', 'VSS']]), part('R1', '1k', [[1, 'LED'], [2, 'GND']])));
  assert.deepEqual([...readCircuit(ball.text).pins], [['PB7', 'LED']]);
});

test('a chip on 5 V is refused, and a sensor stays in the list with the reason', () => {
  assert.throws(() => circuitFromBoard(boardOf(part('U1', 'CH32V003F4P6', [[9, '+5V', 'VDD'], [7, 'GND', 'VSS'], [10, 'LED', 'PC0']]), part('R1', '1k', [[1, 'LED'], [2, '+5V']]))), /U1, is supplied by \+5V\. For now it can be simulated at 3\.3 V only/);
  const board = boardOf(part('U1', 'STM32F103C8T6', [[42, 'SCL', 'PB6'], [43, 'SDA', 'PB7'], [48, '+3V3', 'VDD'], [47, 'GND', 'VSS']]), part('U2', 'BME280', [[1, 'GND', 'GND'], [3, 'SDA', 'SDI'], [4, 'SCL', 'SCK'], [8, '+3V3', 'VDD']]));
  assert.equal(devicesOf(board, circuitFromBoard(board)).left.find((l) => l.ref === 'U2').why, 'sensors and displays work with the ESP32-C3 only for now, not with the STM32F103C8');
});
