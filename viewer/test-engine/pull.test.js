// A circuit must know about the chip's own pull-up: a button to ground often has no other resistor.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { Machine } from '../src/machine.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });

/** A button from the pin to ground, with only the pull-up inside the chip: about 45 kohm */
const system = (gpio) => `name: button
chip: esp32c3
external_devices: []
cosim_models:
  - id: board
    adapter: analog
    step_ns: 20000
    inputs: { up: board.gpio_pull_up.gpio${gpio}, press: ui.button.pressed }
    outputs: { pin: board.gpio_in.gpio${gpio} }
    config:
      netlist_text: |
        VCC rail 0 3.3
        Sup rail inside up ron=1 roff=1e12
        Rup inside pin 45k
        Rleak pin 0 100meg
        Spress pin 0 press ron=1 roff=1e12
      probes: { pin: v(pin) }
`;
const volts = (machine) => {
  machine.step(16_000);
  return machine.waves().at(-1).values[0];
};
const chip = read('configs/chips/esp32c3.yaml').toString();

test('a pin with its pull-up on idles high, and a button takes it low', () => {
  // this program never touches GPIO9, whose pull-up is on after a reset
  const machine = new Machine(WasmSimulator, { system: system(9), chip, firmware: read('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf') }, [8]);
  assert.ok(volts(machine) > 3.2);
  machine.set('ui.button.pressed', 1);
  assert.ok(volts(machine) < 0.01);
  machine.set('ui.button.pressed', 0);
  assert.ok(volts(machine) > 3.2);
});

test('a pin that has no pull-up after a reset leaves a voltage divider alone', () => {
  const divider = system(3).replace('Rleak pin 0 100meg', 'V5 five 0 5\n        R1 five pin 10k\n        R2 pin 0 10k');
  const machine = new Machine(WasmSimulator, { system: divider, chip, firmware: read('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf') }, [8]);
  assert.ok(Math.abs(volts(machine) - 2.5) < 0.001);
});

test('the pull-up is gone once the firmware switches it off', () => {
  // the ESPurna program sets GPIO6 up as an input without a pull-up: its board has a resistor
  const machine = new Machine(WasmSimulator, {
    system: system(6),
    chip,
    blobs: {
      esp32c3_flash: read('viewer/projects/espurna-v2/firmware.bin'),
      esp32c3_irom: read('crates/core/roms/esp32c3/esp32c3_rom.bin'),
      esp32c3_drom: read('crates/core/roms/esp32c3/esp32c3_drom.bin'),
    },
  }, [6]);
  assert.ok(volts(machine) > 3.2, 'on after a reset');
  for (let ms = 0; ms < 330; ms += 10) machine.step(1_600_000);
  assert.ok(volts(machine) < 0.01, 'off when the program runs');
});
