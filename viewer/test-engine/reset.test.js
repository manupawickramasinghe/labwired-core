// A dip of the 3.3 V supply must restart a running ESP32-C3 program from the chip's boot ROM.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { plain } from '../src/plain.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });

/** Runs ESP-IDF's hello world for 0.62 s. The supply falls to `volts` for 5 ms, 0.3 s after the start. */
function helloWithDip(volts) {
  // the ESP32-C3's description has no supply limits yet, so this test brings its own
  const chip = read('configs/chips/esp32c3.yaml').toString()
    .replace(/^io_voltage_v: 3\.3$/m, 'io_voltage_v: 3.3\nsupply_monitor:\n  por_rising_v: 2.6\n  pdr_falling_v: 2.5');
  assert.match(chip, /^supply_monitor:/m);
  const netlist = `V1 vdd 0 PWL(0 3.3 0.30 3.3 0.301 ${volts} 0.305 ${volts} 0.306 3.3)\nR1 vdd 0 1k`;
  const system = JSON.stringify({
    name: 'dip', chip: 'esp32c3', cpu_hz: 160_000_000, external_devices: [],
    cosim_models: [{
      id: 'supply', adapter: 'analog', step_ns: 20_000, inputs: {}, outputs: { v: 'board.power.vdd_volts' },
      config: { vdd: 3.3, substeps: 1, probes: { v: 'v(vdd)' }, netlist_text: netlist },
    }],
  });
  const sim = WasmSimulator.new_from_config(system, chip, new Uint8Array(), {
    esp32c3_flash: read('crates/wasm/tests/fixtures/esp32c3-hello-world-flash.bin'),
    esp32c3_irom: read('crates/core/roms/esp32c3/esp32c3_rom.bin'),
    esp32c3_drom: read('crates/core/roms/esp32c3/esp32c3_drom.bin'),
  });
  let text = '';
  for (let done = 0; done < 0.62 * 160e6;) {
    done += sim.step_batch(200_000);
    text += Buffer.from(sim.drain_uart_output()).toString();
  }
  return { hellos: text.match(/Hello world!/g)?.length ?? 0, supply: plain(sim.supply_status()), text };
}

test('a dip to 2.8 V, above the limit, changes nothing', () => {
  const { hellos, supply, text } = helloWithDip(2.8);
  assert.equal(hellos, 1, text.slice(-400));
  assert.equal(supply.power_on_resets, 1);
});

test('a dip to 2.2 V restarts the program from the boot ROM', () => {
  const { hellos, supply, text } = helloWithDip(2.2);
  assert.equal(hellos, 2, text.slice(-600));
  assert.equal(supply.held_in_reset, false);
  assert.equal(supply.power_on_resets, 2);
});
