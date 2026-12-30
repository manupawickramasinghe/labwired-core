import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { C3 } from '../src/chips.js';
import { connectCircuit } from '../src/circuit.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { coloursOf, externalStrips, isStripLed, readStrips, stripsOf } from '../src/strips.js';

/** pads: { 1: 'GND', 2: ['OUT', 'its name'] } */
const part = (ref, value, pads, footprint = 'x', more = '') => `(footprint "lib:${footprint}" (layer "F.Cu") (at 0 0) ${more} (property "Reference" "${ref}") (property "Value" "${value}")
  ${Object.entries(pads).map(([n, net]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") ${[net].flat()[0] ? `(net "${[net].flat()[0]}")` : ''} ${Array.isArray(net) ? `(pinfunction "${net[1]}")` : ''})`).join(' ')})`;
const chip = part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 4: 'SDA', 6: 'unconnected-(U1-IO2-Pad6)', 9: ['X5', 'IO5'], 10: 'X6', 11: 'SCL' }); // GPIO4, 5, 6 and 7
const found = (...parts) => {
  const board = readBoard(`(kicad_pcb (version 20260206) ${[chip, ...parts].join(' ')})`);
  return stripsOf(board, circuitFromBoard(board));
};
const led = (ref, din, dout = '', value = 'WS2812B', names = ['DIN', 'DOUT'], footprint = 'x', more = '') => part(
  ref,
  value,
  { 1: ['+3V3', 'VDD'], 2: names ? [dout, names[1]] : dout, 3: ['GND', 'VSS'], 4: names ? [din, names[0]] : din },
  footprint,
  more,
);
const why = (...parts) => Object.fromEntries(found(...parts).left.map((l) => [l.ref, l.why]));

test('single-wire strip LEDs are recognised by value, MPN or footprint name, and clocked ones are left out', () => {
  for (const name of ['WS2811', 'WS2812', 'WS2812B', 'WS2813', 'WS2815', 'SK6812', 'SK6805', 'XL-5050RGBC-WS2812B', 'XL-3535RGBC', 'NeoPixel']) {
    assert.equal(isStripLed({ value: name, fields: {}, footprint: 'lib:x' }), true, name);
  }
  assert.equal(isStripLed({ value: 'LED', fields: { MPN: 'SK6812MINI-E' }, footprint: 'lib:x' }), true);
  assert.equal(isStripLed({ value: 'LED', fields: {}, footprint: 'LED_SMD:LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm' }), true);
  assert.equal(isStripLed({ value: 'LED', fields: {}, footprint: 'WS2812:LED_0603' }), false, 'library name before ":" does not count');
  for (const other of ['SK9822', 'APA102', 'Red LED', 'BME280']) {
    assert.equal(isStripLed({ value: other, fields: {}, footprint: 'lib:x' }), false, other);
  }
});

test('pins are found by their names, or by Worldsemi pad numbers on an unnamed 5050 WS2812B only', () => {
  assert.deepEqual(
    found(
      led('D1', 'X5', 'N1', 'WS2812B', ['~{data_in}', ' do ']),
      led('D2', 'N1', 'N2', 'WS2812B', ['DI', 'DATA_OUT']),
      led('D3', 'N2', 'N3', 'WS2812B', ['D_IN', 'd_out']),
      led('D4', 'N3', '', 'WS2812B', ['in', '~{OUT}']),
    ),
    { lines: ['* leds D1 D2 D3 D4 = ws2812 data=GPIO5'], left: [] },
  );
  assert.deepEqual(
    found(
      part('D1', 'WS2812B', { 1: '+3V3', 2: 'N1', 3: 'GND', 4: 'X5' }, 'LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm'),
      part('D2', 'WS2812B', { 1: '+3V3', 2: '', 3: 'GND', 4: 'N1' }, 'WS2812B-5050'),
    ),
    { lines: ['* leds D1 D2 = ws2812 data=GPIO5'], left: [] },
  );
  assert.equal(why(part('D1', 'WS2812B', { 1: '+3V3', 2: '', 3: 'GND', 4: 'X5' }, 'PLCC4')).D1, 'its data pin is not known');
  assert.equal(why(part('D1', 'SK6812', { 1: '+3V3', 2: '', 3: 'GND', 4: 'X5' }, 'LED_5050')).D1, 'its data pin is not known');
  assert.equal(why(part('D1', 'WS2812B', { 1: ['+3V3', 'VDD'], 2: '', 3: 'GND', 4: 'X5' }, 'LED_5050')).D1, 'its data pin is not known');
});

test('a chain follows DOUT to DIN, also through resistors up to 1 kohm, without visiting a part twice', () => {
  assert.deepEqual(
    found(
      part('R1', '330', { 1: 'X5', 2: 'IN1' }),
      led('D1', 'IN1', 'OUT1'),
      part('R2', '1k', { 1: 'OUT1', 2: 'IN2' }),
      led('D2', 'IN2', 'IN1'), // loop back to D1
    ),
    { lines: ['* leds D1 D2 = ws2812 data=GPIO5'], left: [] },
  );
  assert.equal(why(part('R1', '2k2', { 1: 'X5', 2: 'IN1' }), led('D1', 'IN1')).D1, 'its data pin is not connected to a pin of the chip');
  assert.equal(why(part('R1', '330', { 1: 'X5', 2: 'IN1' }, 'x', '(attr dnp)'), led('D1', 'IN1')).D1, 'its data pin is not connected to a pin of the chip');
});

test('unfitted LEDs, shared data pins, mixed RGBW types and broken chains stay in left with their reasons', () => {
  const dnp = found(led('D1', 'X5', 'N1', 'WS2812B', ['DIN', 'DOUT'], 'x', '(attr dnp)'), led('D2', 'N1'));
  assert.deepEqual(dnp.lines, []);
  assert.deepEqual(Object.fromEntries(dnp.left.map((l) => [l.ref, l.why])), { D1: 'not fitted (DNP)', D2: 'its data pin is not connected to a pin of the chip' });

  const shared = found(led('D1', 'X5', 'N1'), led('D2', 'N1', ''), led('D3', 'N1', 'N3'), led('D4', 'N3', ''), led('D5', 'X5', ''));
  assert.deepEqual(shared.lines, ['* leds D1 D2 = ws2812 data=GPIO5']);
  assert.deepEqual(Object.fromEntries(shared.left.map((l) => [l.ref, l.why])), {
    D3: 'its data pin is shared with D2, which is not simulated',
    D4: 'the LED before it in the chain is not simulated',
    D5: 'its data pin is shared with D1, which is not simulated',
  });

  const mixed = found(
    led('D1', 'X5', 'N1', 'SK6812'),
    led('D2', 'N1', 'N2', 'SK6812RGBW'),
    led('D3', 'N2', '', 'SK6812RGBW'),
    led('D4', 'X6', 'N4', 'SK6812-W'),
    led('D5', 'N4', '', 'NeoPixel RGBW'),
  );
  assert.deepEqual(mixed.lines, ['* leds D1 = ws2812 data=GPIO5', '* leds D4 D5 = sk6812 data=GPIO6']);
  assert.deepEqual(Object.fromEntries(mixed.left.map((l) => [l.ref, l.why])), {
    D2: 'a different kind of LED than the one before it in the chain',
    D3: 'the LED before it in the chain is not simulated',
  });
});

test('readStrips and externalStrips build simulator entries and refuse mistakes with their line number', () => {
  const strips = readStrips(['R1 GPIO4 0 1k', '* leds D1 D2 D3 = WS2812 data=io8', '* leds D4 = sk6812 data=gpio5'], C3.pins);
  assert.deepEqual(strips, [
    { id: 'D1', type: 'ws2812', data: 'GPIO8', leds: ['D1', 'D2', 'D3'] },
    { id: 'D4', type: 'sk6812', data: 'GPIO5', leds: ['D4'] },
  ]);
  assert.deepEqual(externalStrips(strips), [
    { id: 'D1', type: 'ws2812', connection: 'gpio', config: { data_pin: 'GPIO8', num_pixels: 3 } },
    { id: 'D4', type: 'sk6812', connection: 'gpio', config: { data_pin: 'GPIO5', num_pixels: 1 } },
  ]);
  const full = Array.from({ length: 256 }, (_, i) => `D${i + 1}`);
  assert.equal(readStrips([`* leds ${full.join(' ')} = ws2812 data=GPIO8`], C3.pins)[0].leds.length, 256);

  const says = (lines, pattern) => assert.throws(() => readStrips(lines, C3.pins), pattern);
  says(['* leds D1 = apa102 data=GPIO8'], /Line 1: .*apa102/);
  says(['R1 1 0 1k', '* leds = ws2812 data=GPIO8'], /Line 2: /);
  says(['* leds D1 D2 D1 = ws2812 data=GPIO8'], /Line 1: .*D1/);
  says(['* leds D1 = ws2812 data=GPIO8', '* leds D2 D1 = ws2812 data=GPIO5'], /Line 2: .*D1/);
  says(['* leds D1 = ws2812'], /Line 1: .*data=/);
  says(['* leds D1 = ws2812 data=GPIO12'], /Line 1: .*gpio12/i);
  says(['* leds D1 = ws2812 data=GPIO8', '* leds D2 = sk6812 data=io8'], /Line 2: .*GPIO8/);
  says([`* leds ${full.join(' ')} D257 = ws2812 data=GPIO8`], /Line 1: .*256/);
});

test('coloursOf turns wire bytes into RGBW colours for ws2812 (GRB) and sk6812 (RGBW)', () => {
  const ws = { id: 'D1', type: 'ws2812', data: 'GPIO8', leds: ['D1', 'D2', 'D3'] };
  assert.deepEqual(coloursOf(ws, new Uint8Array([10, 20, 30, 40, 50, 60, 99])), [
    { r: 20, g: 10, b: 30, w: 0 },
    { r: 50, g: 40, b: 60, w: 0 },
    null,
  ]);
  const sk = { id: 'D1', type: 'sk6812', data: 'GPIO8', leds: ['D1', 'D2'] };
  assert.deepEqual(coloursOf(sk, [10, 20, 30, 40]), [{ r: 10, g: 20, b: 30, w: 40 }, null]);
  assert.deepEqual(coloursOf(sk, []), [null, null]);
});

test('the example board: eight LEDs behind a resistor, as the simulator gets them', () => {
  const board = readBoard(readFileSync(new URL('../projects/rgb-strip/board.kicad_pcb', import.meta.url), 'utf8'));
  const made = circuitFromBoard(board);
  const { lines, left } = stripsOf(board, made);
  assert.deepEqual([lines, left], [['* leds D1 D2 D3 D4 D5 D6 D7 D8 = ws2812 data=GPIO8'], []]);
  const { system, circuit } = connectCircuit([made.text, ...lines].join('\n'));
  assert.deepEqual(JSON.parse(system).external_devices, [{ id: 'D1', type: 'ws2812', connection: 'gpio', config: { data_pin: 'GPIO8', num_pixels: 8 } }]);
  assert.equal(circuit.strips[0].leds.length, 8);
  assert.throws(() => connectCircuit('* chip STM32F103C8\n* leds D1 = ws2812 data=GPIO8\nR1 PA5 0 1k'), /work with the ESP32-C3 only for now, not with the STM32F103C8/);
});
