// The ESPurna v2 firmware (ESP-IDF) and its 230 V circuit, together, in the engine that the page uses.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { Machine } from '../src/machine.js';
import { Waves, reading } from '../src/waves.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });
const project = 'viewer/projects/espurna-v2/';
const program = () => ({
  system: read(`${project}system.yaml`).toString().replace('netlist: ./board.cir', () => `netlist_text: ${JSON.stringify(read(`${project}board.cir`).toString())}`),
  chip: read('configs/chips/esp32c3.yaml').toString(),
  blobs: {
    esp32c3_flash: read(`${project}firmware.bin`),
    esp32c3_irom: read('crates/core/roms/esp32c3/esp32c3_rom.bin'),
    esp32c3_drom: read('crates/core/roms/esp32c3/esp32c3_drom.bin'),
  },
});
const CLOCK = 160_000_000;
const readings = (text) => [...text.matchAll(/^V=(\S+) I=(\S+) P=(\S+) relay=(\d\*?) .*$/gm)]
  .map(([, v, i, p, relay]) => ({ v: +v, i: +i, p: +p, relay }));
const near = (value, wanted, percent) => assert.ok(Math.abs(value / wanted - 1) < percent / 100, `${value} is not within ${percent} % of ${wanted}`);

test('the firmware reads 230 V, then 4 A and 916 W once a button press closes the relay', () => {
  const m = new Machine(WasmSimulator, program(), [6, 7, 10]);
  const waves = new Waves(m.waveforms);
  const levels = {};
  let text = '';
  const run = (seconds) => {
    for (let left = seconds * CLOCK; left > 0; left -= 1_000_000) {
      const seen = m.step(1_000_000);
      text += seen.text;
      Object.assign(levels, seen.levels);
      waves.add(m.waves());
    }
  };
  run(0.46);
  assert.match(text, /espurna-test adc=calibrated/);
  assert.equal(levels[10], 0, 'the relay is off at start');
  assert.ok(reading(waves, { red: 'board.i(VAM)', mode: 'ac' }) < 0.001);
  near(reading(waves, { red: 'board.v(l)', black: 'board.v(nn)', mode: 'ac' }), 230, 0.5);

  m.set('ui.button.pressed', 1);
  run(0.08);
  m.set('ui.button.pressed', 0);
  assert.equal(levels[10], 1, 'the press closed the relay');
  assert.equal(levels[7], 1, 'and lit the status LED');
  run(0.36);
  near(reading(waves, { red: 'board.i(VAM)', mode: 'ac' }), 4, 0.5);

  const [before, during, after] = readings(text);
  near(before.v, 230, 1);
  assert.equal(before.relay, '0');
  assert.ok(before.i < 0.1, before.i);
  assert.equal(during.relay, '1*');
  assert.equal(after.relay, '1');
  // the same circuit in ngspice gives 230.0 V, 3.99 A and 916 W
  near(after.v, 230, 1);
  near(after.i, 3.99, 1);
  near(after.p, 916, 1);
});

test('a signal that the circuit does not have is refused', () => {
  assert.throws(() => new Machine(WasmSimulator, program(), [6]).set('ui.nothing', 1), (e) => /no model input reads it/.test(String(e)));
});
