// The power of parts on an own board, from the engine that the page uses, against a calculation by hand.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { connectCircuit } from '../src/circuit.js';
import { heatOf } from '../src/heat.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { Machine } from '../src/machine.js';
import { partsOf } from '../src/own-board.js';
import { Waves } from '../src/waves.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });
const part = (ref, value, footprint, nets) => `(footprint "x:${footprint}" (layer "F.Cu") (at 0 0) (property "Reference" "${ref}") (property "Value" "${value}") ${Object.entries(nets).map(([n, net]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net "${net}"))`).join(' ')})`;

test('two regulators, a resistor and an LED', () => {
  const board = readBoard(`(kicad_pcb (version 20260206) ${[
    part('U1', 'ESP32-C3 SuperMini', 'module', { 1: '+5V', 2: 'GND', 3: '+3V3' }),
    part('U2', 'AMS1117-3.3', 'SOT-223', { 1: 'GND', 2: '+3V3', 3: '+5V' }), part('R1', '33', 'R_2512_6332Metric', { 1: '+3V3', 2: 'GND' }),
    part('U3', 'MCP1700T-3302E', 'SOT-23', { 1: 'GND', 2: 'V2', 3: '+5V' }), part('R2', '100', 'R_1206_3216Metric', { 1: 'V2', 2: 'GND' }),
    part('R3', '1k', 'R_0603_1608Metric', { 1: '+5V', 2: 'A' }), part('D1', 'LED', 'LED_0603_1608Metric', { 2: 'A', 1: 'GND' }),
  ].join(' ')})`);
  const { text, made } = circuitFromBoard(board);
  const { system, circuit } = connectCircuit(text.replace(/\.end$/, 'VPLUG +5V 0 5\n.end'), { restarts: false, ...partsOf(board, made, board.parts) });
  const machine = new Machine(WasmSimulator, { system, chip: read('configs/chips/esp32c3.yaml').toString(), firmware: read('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf') }, [8]);
  const waves = new Waves(machine.waveforms);
  machine.step(10 * 160_000);
  waves.add(machine.waves());
  const watts = Object.fromEntries(circuit.heat.map((p) => [p.ref, heatOf(p, waves, () => 0, 25).watts]));
  const near = (ref, low, high = low) => [low, high].forEach((w, i) => assert.ok(Math.abs(watts[ref][i] / w - 1) < 0.02, `${ref}: ${watts[ref]} W, not ${low} to ${high}`));
  near('U2', 1.7 * 0.1 + 5 * 0.005, 1.7 * 0.1 + 5 * 0.011); // 3.3 V on 33 ohm is 100 mA
  near('R1', 0.33);
  near('U3', 1.7 * 0.033); // 33 mA
  near('R2', 0.1089);
  near('R3', 0.00987); // (5 V - 1.86 V) squared / 1 kohm
  near('D1', 0.00584); // 1.86 V x 3.14 mA
  assert.equal(watts.U1, undefined, 'the chip does not follow this supply');
});
