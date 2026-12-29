import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectCircuit } from '../src/circuit.js';
import { heatOf, powerText } from '../src/heat.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { partsOf } from '../src/own-board.js';
import { Waves } from '../src/waves.js';

const part = (ref, value, footprint, nets) => `(footprint "x:${footprint}" (layer "F.Cu") (at 0 0) (property "Reference" "${ref}") (property "Value" "${value}") ${Object.entries(nets).map(([n, net]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net "${net}"))`).join(' ')})`;
const chip = part('U1', 'ESP32-C3 SuperMini', 'module', { 1: '+5V', 2: 'GND', 3: '+3V3', 6: 'unconnected-(U1-IO2-Pad6)', 9: 'unconnected-(U1-IO5-Pad9)', 14: 'OUT' });
const open = (...parts) => {
  const board = readBoard(`(kicad_pcb (version 20260206) ${[chip, ...parts].join(' ')})`);
  const { text, made } = circuitFromBoard(board);
  return { text, own: partsOf(board, made, board.parts) };
};
/** The parts that warm up, when the circuit has these voltages and currents for 0.1 s: { 'v(A)': 5 or (t) => volts } */
const hot = ({ text, own }, values, change = (t) => t) => {
  const { system, circuit } = connectCircuit(change(text), own);
  const { trace } = JSON.parse(system).cosim_models[0].config;
  const waves = new Waves(trace.map((name) => `board.${name}`));
  waves.add(Array.from({ length: 10_000 }, (_, i) => ({ t: (i + 1) * 1e-5, values: trace.map((name) => { const v = values[name] ?? 0; return typeof v === 'function' ? v(i * 1e-5) : v; }) })));
  return Object.fromEntries((circuit.heat ?? []).map((p) => [p.ref, { ...p, ...heatOf(p, waves, () => 0, 25) }]));
};
const near = (a, b) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-3 * Math.max(1e-6, Math.abs(b[i])), `${a} is not ${b}`));

test('a resistor: 5 V on 100 ohm is 0.25 W, and in size 1206 up to 85 degrees above the air', () => {
  const board = open(part('R1', '100', 'R_1206_3216Metric', { 1: '+5V', 2: 'GND' }), part('R2', '1k', 'R_0402_1005Metric', { 1: '+5V', 2: 'OUT' }));
  const { R1, R2 } = hot(board, { 'v(+5V)': 5, 'v(OUT)': 2 });
  near(R1.watts, [0.25, 0.25]);
  near(R1.celsius, [25 + 0.25 * 157, 25 + 0.25 * 340]);
  near(R2.watts, [0.009, 0.009]); // 3 V squared / 1000
  near(R2.celsius, [32.65, 32.65]);
});

test('mains on a resistor counts with its RMS value, and a value changed by hand counts too', () => {
  const board = open(part('R1', '100k', 'R_2512_6332Metric', { 1: 'OUT', 2: 'GND' }));
  const mains = { 'v(OUT)': (t) => 325.269 * Math.sin(2 * Math.PI * 50 * t) };
  near(hot(board, mains).R1.watts, [0.529, 0.529]); // 230 V squared / 100 kohm
  near(hot(board, mains, (t) => t.replace('R1 OUT 0 100000', 'R1 OUT 0 50000')).R1.watts, [1.058, 1.058]);
  assert.equal(hot(board, mains, (t) => t.replace('R1 OUT 0 100000', 'R7 OUT 0 100000')).R1, undefined, 'no longer in the circuit');
});

test('a regulator: what it takes away times its current, and its own', () => {
  const { U3 } = hot(open(part('U3', 'AMS1117-3.3', 'SOT-223', { 1: 'GND', 2: '+3V3', 3: '+5V' })), { 'v(+5V)': 5, 'v(+3V3)': 3.3, 'i(XU3#eo)': -0.1 });
  near(U3.watts, [1.7 * 0.1 + 5 * 0.005, 1.7 * 0.1 + 5 * 0.011]);
  near(U3.celsius, [25 + 0.195 * 55, 25 + 0.225 * 90]);
});

test('LEDs and diodes: volts times amps, moment by moment', () => {
  const pulsed = (high) => (t) => (Math.floor(t * 1000 + 1e-6) % 2 ? high : 0); // half of the time
  const { D1, D2, D3 } = hot(open(
    part('D1', 'LED', 'LED_0603_1608Metric', { 2: 'A', 1: 'GND' }), part('D2', '1N4148W', 'D_SOD-123', { 2: 'B', 1: 'GND' }), part('D3', 'LED', 'LED_D5.0mm', { 2: 'C', 1: 'GND' }),
  ), { 'v(A)': pulsed(2), 'i(D1)': pulsed(0.01), 'v(B)': 0.7, 'i(D2)': 0.1, 'v(C)': 2, 'i(D3)': 0.02 });
  near(D1.watts, [0.01, 0.01]); // 20 mW half of the time, not 1 V x 5 mA
  near(D1.celsius, [30.5, 33]);
  near(D2.watts, [0.07, 0.07]);
  near(D2.celsius, [55.8, 55.8]);
  near(D3.watts, [0.04, 0.04]);
  assert.equal(D3.celsius, null, 'no figure for this kind: the power only');
});

test('the relay coil, the current sensor and the chip', () => {
  const board = open(part('K1', 'SRD-05VDC-SL-C', 'Relay_SRD', { 1: 'COM', 2: '+5V', 3: 'NO', 4: 'NC', 5: 'GND' }), part('U2', 'ACS712-20A', 'SO-8', { 1: 'IN', 2: 'IN', 3: 'COM', 4: 'COM', 5: 'GND', 6: 'F', 7: 'OUT', 8: '+5V' }), part('R1', '1k', 'R_0201_0603Metric', { 1: '+3V3', 2: 'GND' }));
  const { K1, U2, U1, R1 } = hot(board, { 'v(+5V)': 5, 'v(K1_COIL)': 0, 'i(VU2)': (t) => 4 * Math.SQRT2 * Math.sin(2 * Math.PI * 50 * t), 'v(+3V3)': 3.3, 'i(Vlw_chip)': 0.028 });
  near(K1.watts, [25 / 70, 25 / 70]);
  near(K1.celsius, [50, 50]);
  near(U2.watts, [16 * 0.0012 + 0.05, 16 * 0.0012 + 0.065]);
  near(U1.watts, [0.0924, 0.0924]);
  assert.equal(U1.celsius, null);
  assert.equal(R1.celsius, null, '0603 in metric names is a much smaller part');
});

test('what is not known is left out: jumpers, fuses, ferrite beads, transistors', () => {
  const found = hot(open(part('R1', '0R', 'R_0603', { 1: '+5V', 2: 'A' }), part('F1', '1A', 'Fuse_1206', { 1: '+5V', 2: 'B' }), part('FB1', '600R', 'L_0603', { 1: '+5V', 2: 'C' }), part('Q1', 'AO3400A', 'SOT-23', { 1: 'OUT', 2: 'GND', 3: 'A' })), {});
  assert.deepEqual(Object.keys(found), []);
});

test('nothing is shown before enough has been seen, and tiny powers say so', () => {
  const { circuit } = connectCircuit(...(({ text, own }) => [text, own])(open(part('R1', '1k', 'R_0603', { 1: '+3V3', 2: 'GND' }))));
  const waves = new Waves(['board.v(+3V3)']);
  waves.add([{ t: 1e-5, values: [3.3] }, { t: 2e-5, values: [3.3] }]);
  assert.deepEqual(heatOf(circuit.heat.at(-1), waves, () => 0, 25), { watts: null, celsius: null });
  assert.equal(powerText([1e-5, 1e-5]), 'under 1 mW');
  assert.equal(powerText([0, 0]), '0 mW');
});
