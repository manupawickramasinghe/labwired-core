import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { connectCircuit, readCircuit } from '../src/circuit.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { partsOf } from '../src/own-board.js';
import { pressable } from '../src/press.js';
import { supplyText } from '../src/supply.js';

const part = (ref, value, nets, names = {}) => `(footprint "x:y" (layer "F.Cu") (at 0 0) (property "Reference" "${ref}") (property "Value" "${value}") ${Object.entries(nets).map(([n, net]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net "${net}") ${names[n] ? `(pinfunction "${names[n]}")` : ''})`).join(' ')})`;
const module = part('U1', 'ESP32-C3-MINI-1', { 1: 'GND', 3: '+3V3', 8: 'RESET', 23: 'BOOT' }, { 3: '3V3', 8: 'EN', 23: 'GPIO9/IO9' });
const open = (...parts) => {
  const board = readBoard(`(kicad_pcb (version 20260206) ${[module, ...parts].join(' ')})`);
  const { text, made } = circuitFromBoard(board);
  return { text, ...partsOf(board, made, board.parts) };
};
const pullUp = part('R1', '10k', { 1: '+3V3', 2: 'RESET' });
const reset = part('SW1', 'RESET', { 1: 'RESET', 2: 'GND' });

test('a push button of an own board presses what its control on the page presses', () => {
  const { text, parts } = open(pullUp, reset, part('SW2', 'BOOT', { 1: 'BOOT', 2: 'GND' }));
  assert.deepEqual(pressable(parts, connectCircuit(text).circuit), [
    { name: 'SW1 RESET', signal: 'ui.press_SW1.on', seconds: 0.1 }, { name: 'SW2 BOOT', signal: 'ui.press_SW2.on', seconds: 0.1 },
  ]);
  assert.deepEqual(pressable(parts, connectCircuit('R1 GPIO8 0 1k').circuit), [], 'gone from the circuit, so nothing to press');
});

test('the SuperMini: BOOT and RST by the names in a circuit, and a fresh start only without a circuit', () => {
  const { models } = JSON.parse(readFileSync(new URL('../../models3d/models.json', import.meta.url)));
  const { parts } = models.find((m) => m.id === 'esp32-c3-supermini');
  const [boot, rst] = ['press_BOOT', 'press_RST'].map((n) => ({ signal: `ui.${n}.on`, seconds: 0.1 }));
  assert.deepEqual(pressable(parts, { buttons: [boot], coldReset: true }), [{ name: 'K1 BOOT button', ...boot }, { name: 'K2 RST button', restart: true }]);
  assert.deepEqual(pressable(parts, { buttons: [boot, rst] }), [{ name: 'K1 BOOT button', ...boot }, { name: 'K2 RST button', ...rst }]);
  assert.deepEqual(pressable(parts, {}), []);
  assert.deepEqual(pressable(models.find((m) => m.id === 'esp32-s3-supermini').parts), []);
});

test('EN takes the supply away inside the chip only, and only if it has a pull-up', () => {
  const { text } = open(pullUp, reset);
  assert.equal(readCircuit(text).enable, 'RESET');
  assert.equal(readCircuit(open(reset).text).enable, null);
  const { config } = JSON.parse(connectCircuit(text).system).cosim_models[0];
  assert.equal(config.probes.lw_vdd, 'v(lw_core)');
  assert.match(config.netlist_text, /\nSlw_en \+3V3 lw_core RESET 0 vt=1.65 vh=0.825 /);
  assert.match(config.netlist_text, /\nSlw_run lw_chip 0 lw_core 0 /);
  assert.doesNotMatch(connectCircuit(text, { restarts: false }).system, /lw_core/);
  assert.equal(connectCircuit('V1 3V3 0 3.3\nR1 EN 0 1k\n').circuit.supply.enable, false, 'a node called EN may be something else');
});

test('the text says that EN can be the cause', () => {
  const held = { vdd_volts: 0, held_in_reset: true, reset_volts: 2.51, brown_out_resets: 0, power_on_resets: 2 };
  assert.equal(supplyText(held, true), 'Held in reset: its EN pin is low, or its supply is below about 2.51 V. Restarted once by its supply or its EN pin.');
  assert.equal(supplyText(held), 'Held in reset: 0.00 V is below about 2.51 V. Restarted once by its supply.');
});
