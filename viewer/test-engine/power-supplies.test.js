// Wave 3 F24 power supply models running on the real WASM analog solver.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { connectCircuit } from '../src/circuit.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { Machine } from '../src/machine.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });
const chipYaml = read('configs/chips/esp32c3.yaml').toString();
const blink = read('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf');

const fp = (ref, value, footprint, pads) => `(footprint "lib:${footprint}" (layer "F.Cu") (at 10 20 0)
  (property "Reference" "${ref}" (at 0 0)) (property "Value" "${value}" (at 0 0))
  ${Object.entries(pads).map(([n, net]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net "${net}"))`).join('\n')})`;

function simulateBoard(boardParts, extraLines) {
  const board = readBoard(`(kicad_pcb (version 20260206) (title_block (title "PowerTest")) ${boardParts.join('\n')})`);
  const { text, left } = circuitFromBoard(board);
  assert.deepEqual(left, [], `unexpected left-out parts: ${JSON.stringify(left)}`);
  const full = text.replace(/\.end$/, [...extraLines, '.tran 10u', '.end'].join('\n'));
  const machine = new Machine(WasmSimulator, { system: connectCircuit(full).system, chip: chipYaml, firmware: blink }, [8]);
  try {
    machine.step(160_000); // 1 ms
    const samples = machine.waves();
    assert.ok(samples.length > 0, 'solver produced waveform samples');
    const last = samples.at(-1).values;
    const waveforms = machine.waveforms;
    return {
      v: (node) => {
        const idx = waveforms.indexOf(`board.v(${node})`);
        assert.notEqual(idx, -1, `missing waveform board.v(${node}) in ${waveforms.join(', ')}`);
        return last[idx];
      },
      i: (name) => {
        const idx = waveforms.indexOf(`board.i(${name})`);
        assert.notEqual(idx, -1, `missing waveform board.i(${name}) in ${waveforms.join(', ')}`);
        return last[idx];
      },
    };
  } finally {
    machine.free();
  }
}

const near = (actual, expected, tol, label) => {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: expected ${expected} ± ${tol}, got ${actual}`);
};

test('LM2596-5.0 regulates 12 V down to ~5.0 V under load', () => {
  const sim = simulateBoard(
    [
      fp('U2', 'LM2596S-5.0', 'TO-263-5', { 1: 'VIN12', 2: 'V5', 3: 'GND', 4: 'V5', 5: 'GND' }),
      fp('R1', '10', 'R_0805', { 1: 'V5', 2: 'GND' }),
    ],
    ['VSRC VIN12 0 12'],
  );
  near(sim.v('V5'), 5.0, 0.05, 'LM2596-5.0 Vout at 0.5 A load');
  const iIn = -sim.i('VSRC'); // current leaving + terminal of VSRC
  // 2.5 W out / (12 V * 0.80) + 5 mA Iq ≈ 0.265 A
  near(iIn, 0.265, 0.03, 'LM2596-5.0 averaged input current');
});

test('MT3608 boosts 3.7 V up to ~5.0 V (adjustable divider and fixed default)', () => {
  // Adjustable divider: Vref = 0.6 V, Rtop = 73.3k, Rbot = 10k -> 0.6 * 8.33 = 4.998 V
  const adj = simulateBoard(
    [
      fp('U2', 'MT3608', 'SOT-23-6', { 1: 'V5', 2: 'GND', 3: 'FB', 4: 'VBAT', 5: 'VBAT', 6: 'NC' }),
      fp('R1', '73.3k', 'R_0603', { 1: 'V5', 2: 'FB' }),
      fp('R2', '10k', 'R_0603', { 1: 'FB', 2: 'GND' }),
      fp('R3', '100', 'R_0805', { 1: 'V5', 2: 'GND' }),
    ],
    ['VSRC VBAT 0 3.7'],
  );
  near(adj.v('V5'), 5.0, 0.05, 'MT3608 adjustable boost Vout');
  near(adj.v('FB'), 0.6, 0.01, 'MT3608 FB pin');

  // Fixed default mode (no FB divider)
  const fix = simulateBoard(
    [
      fp('U2', 'MT3608', 'SOT-23-6', { 1: 'V5', 2: 'GND', 5: 'VBAT' }),
      fp('R1', '100', 'R_0805', { 1: 'V5', 2: 'GND' }),
    ],
    ['VSRC VBAT 0 3.7'],
  );
  near(fix.v('V5'), 5.0, 0.05, 'MT3608 fixed boost Vout');
});

test('LM66100 and TPS25200 conduct forward with low drop and block reverse current', () => {
  // Forward conduction
  const fwd = simulateBoard(
    [
      fp('U2', 'LM66100', 'SC-70-6', { 1: 'VIN', 2: 'GND', 3: 'VOUT', 4: 'NC', 5: 'ST', 6: 'VOUT' }),
      fp('U3', 'TPS25200', 'WSON-6', { 1: 'SWOUT', 2: 'ILIM', 3: 'FLT', 4: 'SWIN', 5: 'GND', 6: 'SWIN' }),
      fp('R1', '10', 'R_0805', { 1: 'VOUT', 2: 'GND' }),
      fp('R2', '10', 'R_0805', { 1: 'SWOUT', 2: 'GND' }),
    ],
    ['VV1 VIN 0 5', 'VV2 SWIN 0 5'],
  );
  near(fwd.v('VOUT'), 4.95, 0.08, 'LM66100 forward Vout');
  near(fwd.v('SWOUT'), 4.96, 0.08, 'TPS25200 forward Vout');

  // Reverse blocking: higher voltage on output must NOT backfeed lower voltage input
  const rev = simulateBoard(
    [
      fp('U2', 'LM66100', 'SC-70-6', { 1: 'VIN', 2: 'GND', 3: 'VOUT', 4: 'NC', 5: 'ST', 6: 'VOUT' }),
      fp('U3', 'TPS25200', 'WSON-6', { 1: 'SWOUT', 2: 'ILIM', 3: 'FLT', 4: 'SWIN', 5: 'GND', 6: 'SWIN' }),
    ],
    [
      'VV1 VIN 0 3.3', 'VR1 VOUT 0 5',
      'VV2 SWIN 0 3.3', 'VR2 SWOUT 0 5',
    ],
  );
  assert.ok(Math.abs(rev.i('VR1')) < 1e-3, `LM66100 reverse current should be ~0, got ${rev.i('VR1')}`);
  assert.ok(Math.abs(rev.i('VR2')) < 1e-3, `TPS25200 reverse current should be ~0, got ${rev.i('VR2')}`);
});

test('TP4056 + 18650 Li-ion cell produces valid charging current and rail voltage', () => {
  const sim = simulateBoard(
    [
      fp('U2', 'TP4056', 'ESOP-8', { 1: 'TEMP', 2: 'PROG', 3: 'GND', 4: 'VUSB', 5: 'VBAT', 6: 'CHRG', 7: 'STDBY', 8: 'VUSB' }),
      fp('BT1', '18650', 'BatteryHolder_18650', { 1: 'VBAT', 2: 'GND' }),
    ],
    ['VUSB_SRC VUSB 0 5'],
  );
  // 3.7 V cell with 80 mOhm Rint being charged at 1 A CC limit -> VBAT ≈ 3.78 V
  near(sim.v('VBAT'), 3.78, 0.05, 'TP4056 charging 18650 VBAT');
  const iUsb = -sim.i('VUSB_SRC');
  near(iUsb, 1.0, 0.05, 'TP4056 CC charge current');
});

test('HLK-5M05 and B0505S output ~5 V', () => {
  const sim = simulateBoard(
    [
      fp('PS1', 'HLK-5M05', 'Converter_ACDC_Hi-Link_HLK-5Mxx', { 1: 'LINE', 2: 'NEUTRAL', 3: 'GND', 4: 'V5' }),
      fp('PS2', 'B0505S-1WR3', 'Converter_DCDC_Mornsun_B0505S-1WR3', { 1: 'GND', 2: 'V5', 3: 'ISO_GND', 4: 'ISO_5V' }),
      fp('R1', '100', 'R_0805', { 1: 'V5', 2: 'GND' }),
      fp('R2', '100', 'R_0805', { 1: 'ISO_5V', 2: 'ISO_GND' }),
    ],
    ['RLINE LINE NEUTRAL 10k', 'VNEUT NEUTRAL 0 0'],
  );
  near(sim.v('V5'), 5.0, 0.05, 'HLK-5M05 Vout');
  near(sim.v('ISO_5V') - sim.v('ISO_GND'), 4.95, 0.08, 'B0505S isolated Vout');
});
