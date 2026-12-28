// When the ESP32-C3 loses its supply, its pins let go: the ESPurna board's relay must drop out at once,
// and stay off after the restart until the firmware switches it on again.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { Machine } from '../src/machine.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
const replaced = (text, from, to) => {
  assert.ok(text.includes(from), from);
  return text.replace(from, () => to);
};
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });

test('the relay drops out when the supply falls to 2.2 V, and stays off after the restart', () => {
  // the project's own circuit, with a source that takes `drop` volts off the 3.3 V rail
  const circuit = replaced(read('viewer/projects/espurna-v2/board.cir').toString(), 'VCC V33 0 3.3', 'VCC V33 VLOW 3.3\nVDROP 0 VLOW dc 0');
  let system = read('viewer/projects/espurna-v2/system.yaml').toString();
  system = replaced(system, 'netlist: ./board.cir', `netlist_text: ${JSON.stringify(circuit)}`);
  system = replaced(system, 'press: ui.button.pressed', 'press: ui.button.pressed\n      drop: ui.supply.drop');
  system = replaced(system, '{ relay: VRLY }', '{ relay: VRLY, drop: VDROP }');
  system = replaced(system, 'button: board.gpio_in.gpio6', 'button: board.gpio_in.gpio6\n      v33: board.power.vdd_volts');
  system = replaced(system, 'button: v(btn) }', 'button: v(btn), v33: v(v33) }');
  const machine = new Machine(WasmSimulator, {
    system,
    chip: read('configs/chips/esp32c3.yaml').toString(),
    blobs: {
      esp32c3_flash: read('viewer/projects/espurna-v2/firmware.bin'),
      esp32c3_irom: read('crates/core/roms/esp32c3/esp32c3_rom.bin'),
      esp32c3_drom: read('crates/core/roms/esp32c3/esp32c3_drom.bin'),
    },
  }, [7, 10]);
  const levels = {};
  let text = '';
  /** Runs for some ms. -> the highest heater current in that time, in A */
  const run = (ms) => {
    const seen = machine.step(ms * 160_000);
    Object.assign(levels, seen.levels);
    text += seen.text;
    const heater = machine.waveforms.indexOf('board.i(VAM)');
    return Math.max(...machine.waves().map((s) => Math.abs(s.values[heater])));
  };
  run(330);
  machine.set('ui.button.pressed', 1);
  run(80);
  machine.set('ui.button.pressed', 0);
  assert.ok(run(20) > 5, 'the heater is on');
  assert.deepEqual(levels, { 7: 1, 10: 1 });

  machine.set('ui.supply.drop', 1.1);
  run(1); // the circuit takes a step or two to pass it on
  assert.ok(run(25) < 0.001, 'no current while the chip has too little voltage');
  assert.notEqual(levels[10], 1, 'the pin is let go');
  assert.notEqual(levels[7], 1);

  machine.set('ui.supply.drop', 0);
  assert.ok(run(200) < 0.001, 'still off after the restart');
  assert.match(text, /rst:0xf \(BROWNOUT_RST\)/);
});
