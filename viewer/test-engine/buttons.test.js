// The buttons of a board, in the engine that the page uses: BOOT pulls GPIO9 low, and RESET on EN restarts the chip.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { connectCircuit } from '../src/circuit.js';
import { Machine } from '../src/machine.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });

test('RESET on EN stops the program, and a release starts it again from the boot ROM as after power-on', () => {
  const { system } = connectCircuit(`* pin 3V3 = VCC
* pin EN = RESET
* pin GPIO9 = BOOT
V1 VCC 0 3.3
R1 VCC RESET 10k
C1 RESET 0 100n ic=3.3
S1 RESET 0 press_RST ron=0.05 roff=1e9
S2 BOOT 0 press_BOOT ron=0.05 roff=1e9
`);
  const machine = new Machine(WasmSimulator, {
    system,
    chip: read('configs/chips/esp32c3.yaml').toString(),
    blobs: {
      esp32c3_flash: read('crates/wasm/tests/fixtures/esp32c3-hello-world-flash.bin'),
      esp32c3_irom: read('crates/core/roms/esp32c3/esp32c3_rom.bin'),
      esp32c3_drom: read('crates/core/roms/esp32c3/esp32c3_drom.bin'),
    },
  }, [9]);
  let text = '';
  let values;
  const run = (ms) => {
    text += machine.step(ms * 160_000).text;
    ({ values } = machine.waves().at(-1));
  };
  const last = (name) => values[machine.waveforms.indexOf(name)];
  run(300);
  assert.equal(text.match(/Hello world!/g)?.length, 1, text.slice(-300));
  assert.ok(last('board.v(BOOT)') > 3, 'the chip pulls BOOT up by itself');
  machine.set('ui.press_BOOT.on', 1);
  run(1);
  assert.ok(last('board.v(BOOT)') < 0.01);
  machine.set('ui.press_BOOT.on', 0);

  machine.set('ui.press_RST.on', 1);
  run(5);
  assert.equal(machine.supply().held_in_reset, true);
  const before = text.length;
  run(20);
  assert.equal(text.length, before, 'silent while RESET is held');
  assert.ok(last('board.v(VCC)') > 3.2, 'the board keeps its supply');
  assert.ok(last('board.i(Vlw_chip)') < 1e-5, 'and the chip takes next to nothing');
  machine.set('ui.press_RST.on', 0);
  run(300);
  assert.equal(text.match(/Hello world!/g).length, 2, text.slice(-300));
  assert.equal(text.match(/rst:0x1 \(POWERON\)/g).length, 2);
});
