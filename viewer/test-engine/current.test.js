// The chip's current follows its program: 28 mA while it runs, 21 mA while it waits for an interrupt.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { connectCircuit } from '../src/circuit.js';
import { Machine } from '../src/machine.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });
const rom = { esp32c3_irom: read('crates/core/roms/esp32c3/esp32c3_rom.bin'), esp32c3_drom: read('crates/core/roms/esp32c3/esp32c3_drom.bin') };

/** -> the current of the chip in mA, at each step of the circuit, after `skip` ms */
function currents(circuit, program, skip, ms) {
  const machine = new Machine(WasmSimulator, { system: connectCircuit(circuit).system, chip: read('configs/chips/esp32c3.yaml').toString(), ...program }, [8]);
  const seen = [];
  let text = '';
  for (let i = 0; i < skip + ms; i++) {
    text += machine.step(160_000).text;
    const waves = machine.waves();
    if (i >= skip) seen.push(...waves);
  }
  const at = machine.waveforms.indexOf('board.i(Vlw_chip)');
  return { ma: seen.map((s) => s.values[at] * 1000), text };
}
const mean = (v) => v.reduce((sum, x) => sum + x, 0) / v.length;
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);
const STEADY = (step) => `V1 3V3 0 3.3\nR1 GPIO8 0 1meg\n.tran ${step}\n`;

test('a program that waits half of the time draws the average that can be worked out by hand', () => {
  // it wakes every millisecond and counts for 80,000 of the 160,000 cycles: (28 + 21) / 2 = 24.5 mA
  const program = { firmware: read('tests/fixtures/esp32c3-half-asleep.elf'), blobs: rom };
  const fine = currents(STEADY('10u'), program, 2, 10).ma;
  near(mean(fine), 24.5, 0.05);
  near(Math.max(...fine), 28, 0.03);
  near(Math.min(...fine), 21, 0.03);
  near(mean(currents(STEADY('100u'), program, 2, 10).ma), 24.5, 0.05); // the length of a step does not matter
});

test('a program that never waits draws the full current, and an ESP-IDF program less once it has nothing to do', () => {
  near(mean(currents(STEADY('20u'), { firmware: read('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf') }, 1, 5).ma), 28, 0.03);
  // "Hello world" waits 10 s after its greeting: FreeRTOS lets the processor wait between its ticks
  const { ma, text } = currents(STEADY('20u'), { blobs: { ...rom, esp32c3_flash: read('crates/wasm/tests/fixtures/esp32c3-hello-world-flash.bin') } }, 0, 400);
  assert.match(text, /Restarting in 10 seconds/);
  near(mean(ma.slice(50, 500)), 28, 0.5); // the boot ROM is at work
  const idle = mean(ma.slice(-2500));
  assert.ok(idle > 20.9 && idle < 22, `${idle} mA`);
});
