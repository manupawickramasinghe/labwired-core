// A real Arduino sketch, with Espressif's own RMT driver, sends colours to eight LEDs on a KiCad board.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { connectCircuit } from '../src/circuit.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { Machine } from '../src/machine.js';
import { coloursOf, stripsOf } from '../src/strips.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });
const board = readBoard(read('viewer/projects/rgb-strip/board.kicad_pcb').toString());
const made = circuitFromBoard(board);
const text = [made.text, ...stripsOf(board, made).lines].join('\n');
const blobs = {
  esp32c3_flash: read('viewer/projects/rgb-strip/firmware.bin'),
  esp32c3_irom: read('crates/core/roms/esp32c3/esp32c3_rom.bin'),
  esp32c3_drom: read('crates/core/roms/esp32c3/esp32c3_drom.bin'),
};

/** Runs until `done()`, at most `ms` of the chip's time */
function start(circuitText) {
  const { system, circuit } = connectCircuit(circuitText);
  const machine = new Machine(WasmSimulator, { system, chip: read('configs/chips/esp32c3.yaml').toString(), blobs }, [8]);
  let said = '';
  return {
    said: () => said,
    until(done, ms) {
      for (let left = ms * 160_000; left > 0 && !done(said); left -= 160_000) said += machine.step(160_000).text;
      assert.ok(done(said), `not within ${ms} ms: ${said}`);
    },
    colours: () => coloursOf(circuit.strips[0], machine.display(circuit.strips[0].id, null)?.bytes),
  };
}
const c = (r, g, b) => ({ r, g, b, w: 0 });

test('eight LEDs get the colours that the sketch sends, and a rainbow after that', () => {
  const run = start(text);
  assert.deepEqual(run.colours(), Array(8).fill(null));
  run.until((said) => said.includes('PICTURE SENT'), 3000);
  assert.match(run.said(), /RMT READY/);
  assert.deepEqual(run.colours(), [255, 64].flatMap((v) => [c(v, 0, 0), c(0, v, 0), c(0, 0, v), c(v, v, v)]));
  run.until((said) => said.includes('RAINBOW'), 1000);
  run.until(() => run.colours()[0].r === 160, 100);
  // start = 0: LED n is at place 32 n. The first is red, the second (32 of 85 towards green) 160 - 96 * 160 / 255 = 100 and 60
  assert.deepEqual(run.colours().slice(0, 2), [c(160, 0, 0), c(100, 60, 0)]);
});

test('on another pin than the sketch uses, the LEDs stay dark', () => {
  const run = start(text.replace('data=GPIO8', 'data=GPIO7'));
  run.until((said) => said.includes('PICTURE SENT'), 3000);
  assert.deepEqual(run.colours(), Array(8).fill(null));
});
