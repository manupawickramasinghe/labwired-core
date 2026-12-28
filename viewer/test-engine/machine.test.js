import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { Machine } from '../src/machine.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });
const blink = {
  system: read('examples/esp32c3-blinky/system.yaml').toString(),
  chip: read('configs/chips/esp32c3.yaml').toString(),
  firmware: read('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf'),
};
const machine = () => new Machine(WasmSimulator, blink, [0, 8]);

test('reports only pins that changed, by their GPIO number', () => {
  const m = machine();
  const first = m.step(50_000);
  assert.deepEqual(first.levels, { 8: 1 });
  assert.equal(first.text, 'C3 '); // serial text leaves the chip at its real speed
  assert.deepEqual(m.step(10_000).levels, {});
});

test('small steps and large steps end in the same place', () => {
  const small = machine();
  const large = machine();
  const total = { text: '', levels: {} };
  for (let i = 0; i < 40; i++) {
    const seen = small.step(10_000);
    total.text += seen.text;
    Object.assign(total.levels, seen.levels);
  }
  assert.deepEqual(large.step(400_000), total);
  assert.equal(small.cycles, large.cycles);
});

test('a chip without the pin controller is refused', () => {
  const chip = blink.chip.replace(/id: "gpio"/, 'id: "renamed"');
  assert.notEqual(chip, blink.chip);
  assert.throws(() => new Machine(WasmSimulator, { ...blink, chip, system: 'name: x\nchip: x\nexternal_devices: []\n' }, [8]));
});
