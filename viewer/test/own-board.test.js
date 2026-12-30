import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectCircuit } from '../src/circuit.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { brightness, lightOf, lightOfData, partsOf } from '../src/own-board.js';
import { Waves } from '../src/waves.js';

const word = (value, footprint = 'LED_SMD:LED_0603_1608Metric', fields = {}) => lightOf({ value, footprint, fields }).word;

test('the colour of an LED: from its value, a colour field, its footprint or its description', () => {
  assert.equal(word('LED_Blue'), 'blue');
  assert.equal(word('RED'), 'red');
  assert.equal(word('LED', 'x:LED_0603_Yellow'), 'yellow');
  assert.equal(word('19-217', 'x:LED_0603', { Color: 'Orange' }), 'orange');
  assert.equal(word('LED', undefined, { Description: 'Emerald 520 nm 0603 LED' }), 'emerald');
  assert.equal(word('Green', undefined, { Description: 'red LED' }), 'green'); // the value comes first
  assert.equal(lightOf({ value: 'red', footprint: '' }).colour, '#ff3b20');
});

test('no guess: without a colour word, or with two, it is plain white', () => {
  for (const value of ['LED', 'POWERED', 'Red/Green', 'Greenwich']) assert.deepEqual(lightOf({ value, footprint: 'LED_SMD:LED_0603' }), { word: null, colour: '#ffffff' }, value);
  assert.equal(word('red/green', undefined, { Description: 'blue' }), null);
  for (const value of ['IR LED', 'Infrared', 'infra-red 940nm']) assert.equal(word(value), 'infrared', value);
});

test('brightness follows the average current, and fast PWM is dim', () => {
  assert.equal(brightness(0), 0);
  assert.equal(brightness(-0.01), 0);
  assert.equal(brightness(5e-7), 0, 'leakage is no light');
  assert.equal(brightness(null), 0);
  assert.equal(brightness(0.02), 1);
  assert.equal(brightness(0.5), 1);
  assert.ok(Math.abs(brightness(0.005) - 0.5) < 1e-12); // a quarter of the current, half as bright
  // 10 mA for 1 ms of every 10 ms, seen over 50 ms: 1 mA
  const w = new Waves(['i']);
  w.add(Array.from({ length: 5000 }, (_, i) => ({ t: (i + 1) * 1e-5, values: [i % 1000 < 100 ? 0.01 : 0] })));
  assert.ok(Math.abs(w.average(['i'], (i) => i) - 0.001) < 1e-9);
  assert.ok(Math.abs(brightness(w.average(['i'], (i) => i)) - Math.sqrt(0.05)) < 1e-6);
});

test('an average takes only the samples since a moment, and ground is 0', () => {
  const w = new Waves(['a', 'b'], 10);
  w.add([1, 2, 3, 4].map((t) => ({ t, values: [t, 10] })));
  assert.equal(w.average(['a'], (a) => a, 2), 3.5);
  assert.equal(w.average(['a', null, 'b'], (a, none, b) => a - none + b, 3), 14);
  assert.equal(w.average(['a'], (a) => a, 4), null);
  assert.throws(() => w.average(['c'], (c) => c), /no waveform "c"/);
});

const footprint = (ref, value, nets, names = {}) => `(footprint "x:${value}" (layer "F.Cu") (at 0 0) (property "Reference" "${ref}") (property "Value" "${value}") ${Object.entries(nets).map(([n, net]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net "${net}") ${names[n] ? `(pinfunction "${names[n]}")` : ''})`).join(' ')})`;
const open = (...parts) => {
  const board = readBoard(`(kicad_pcb (version 20260206) ${footprint('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 6: 'unconnected-(U1-IO2-Pad6)', 9: 'unconnected-(U1-IO5-Pad9)', 12: 'LED' })} ${parts.join(' ')})`);
  const circuit = circuitFromBoard(board);
  return { ...circuit, ...partsOf(board, circuit.made, board.parts) };
};

test('the LEDs of a board are measured, also on a board with more nodes than there is room for', () => {
  const many = Array.from({ length: 80 }, (_, i) => footprint(`R${i + 1}`, '1k', { 1: `N${i}`, 2: `N${i + 1}` }));
  const { text, leds, parts } = open(...many, footprint('D1', 'LED red', { 1: 'GND', 2: 'N80' }), footprint('LED2', 'KT', { 1: 'GND', 2: 'N1' }));
  assert.deepEqual(leds, [{ ref: 'D1', element: 'D1', word: 'red' }, { ref: 'LED2', element: 'DLED2', word: null }]);
  assert.deepEqual(parts, { led_D1: { name: 'D1 LED red', color: '#ff3b20' }, led_LED2: { name: 'LED2 KT', color: '#ffffff' } });
  const { system, circuit } = connectCircuit(text, { leds });
  const { trace } = JSON.parse(system).cosim_models[0].config;
  assert.ok(trace.includes('i(D1)') && trace.includes('i(DLED2)'));
  assert.equal(trace.filter((w) => w !== 'i(Vlw_chip)').length, 64);
  assert.deepEqual(circuit.lamps.map((l) => l.wire), ['board.i(D1)', 'board.i(DLED2)']);
  // taken out of the circuit by hand: nothing to show
  assert.deepEqual(connectCircuit('R1 GPIO8 0 1k', { leds }).circuit.lamps, []);
});

test('an LED with more pads, such as one with a chip inside, is not taken for a simple one', () => {
  const rgb = open(footprint('D1', 'WS2812B LED', { 1: '+3V3', 2: 'OUT', 3: 'GND', 4: 'LED' }));
  assert.deepEqual([rgb.leds, rgb.left.map((p) => p.why)], [[], ['pins not known']]);
  assert.deepEqual(rgb.parts, { led_D1: { name: 'D1 WS2812B LED', kind: 'ws2812' } }, 'its colour comes with the data');
  const cooled = open(footprint('D1', 'LED', { 1: 'GND', 2: 'A', 3: 'GND' }, { 1: 'K', 2: 'A' }));
  assert.equal(cooled.leds.length, 1);
});

test('the light of an LED with a chip inside, from what it was told', () => {
  assert.deepEqual(lightOfData(null), { level: 0 });
  assert.deepEqual(lightOfData({ r: 0, g: 0, b: 0, w: 0 }), { level: 0 });
  assert.deepEqual(lightOfData({ r: 255, g: 0, b: 0, w: 0 }), { level: 1, rgb: [1, 0, 0] });
  // a quarter of the light looks half as bright, and is the same colour
  const dim = lightOfData({ r: 0, g: 64, b: 0, w: 0 });
  assert.ok(Math.abs(dim.level - 0.5) < 0.002 && dim.rgb[1] === 1);
  // the white LED of an SK6812 RGBW makes red pale: 127 + 128 and 128 of 255
  const pale = lightOfData({ r: 127, g: 0, b: 0, w: 128 });
  assert.equal(pale.level, 1);
  assert.ok(Math.abs(pale.rgb[1] - (128 / 255) ** (1 / 2.2)) < 1e-9 && pale.rgb[1] === pale.rgb[2]);
});
