// The noise of the ACS712 current sensor, from its datasheet to the current that the ESPurna firmware prints.
//
// Worked out by hand, before the first run:
// - Allegro's datasheet gives the 20 A part 11 mV peak to peak at 2 kHz (47 nF on FILTER). Peak to peak is 6.6 x RMS,
//   so 1.667 mV RMS at the sensor's output.
// - R9 and R10 pass 10/53 of it. With C15 they make a second filter of 81.1 us after the sensor's own of 79.9 us, which
//   keeps sqrt(79.9 / (79.9 + 81.1)) = 0.704 of the RMS. So 1.667 mV x 0.704 / 5.3 = 0.2215 mV RMS at GPIO4.
// - The simulator hands the chip whole millivolts. Without current GPIO4 is at 2.5 V / 5.3 = 471.70 mV: it reads 472, or
//   471 when the noise is below -0.198 mV, which is -0.894 x RMS: a share p = 0.1855 of the time.
//   The RMS of that is sqrt(p (1 - p)) = 0.3887 mV. The firmware divides by 18.9 mV/A: 0.0206 A.
// - With the heater on, squares add: sqrt(3.994^2 + 0.0117^2) is 3.994 A plus 0.02 mA. That cannot be seen.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { Machine } from '../src/machine.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });
const project = 'viewer/projects/espurna-v2/';
const near = (what, value, wanted, room) => assert.ok(Math.abs(value - wanted) <= room, `${what}: ${value}, not ${wanted} within ${room}`);

test('the ACS712 noise shows up in the reading by the amount calculated by hand', () => {
  const m = new Machine(WasmSimulator, {
    system: read(`${project}system.yaml`).toString().replace('netlist: ./board.cir', () => `netlist_text: ${JSON.stringify(read(`${project}board.cir`).toString())}`),
    chip: read('configs/chips/esp32c3.yaml').toString(),
    blobs: {
      esp32c3_flash: read(`${project}firmware.bin`),
      esp32c3_irom: read('crates/core/roms/esp32c3/esp32c3_rom.bin'),
      esp32c3_drom: read('crates/core/roms/esp32c3/esp32c3_drom.bin'),
    },
  }, [10]);
  /** Run until the firmware has measured for another 200 ms: -> { amps, relay, mean: mV at GPIO4, sensor, pin: mV RMS } */
  const measure = () => {
    let text = '';
    const samples = [];
    while (!/ relay=.* t=\S+s\s/.test(text)) {
      text += m.step(160_000).text; // 1 ms, so that a change made between two readings counts for nearly all of the next
      samples.push(...m.waves());
    }
    const [, amps, relay, mean] = / I=(\S+) .* relay=(\S+) .* imean=(\S+)mV/.exec(text);
    const rms = (signal) => {
      const place = m.waveforms.indexOf(signal);
      const values = samples.map((s) => s.values[place]);
      const middle = values.reduce((a, b) => a + b) / values.length;
      return Math.sqrt(values.reduce((a, b) => a + (b - middle) ** 2, 0) / values.length) * 1000;
    };
    return { amps: Number(amps), relay, mean: Number(mean), sensor: rms('board.v(ao)'), pin: rms('board.v(isns)') };
  };
  const average = (list, what) => Math.sqrt(list.reduce((sum, r) => sum + r[what] ** 2, 0) / list.length);

  m.set('ui.quiet.on', 1);
  const silent = measure();
  assert.equal(silent.amps, 0, 'without noise, no current reads as 0.000 A');

  m.set('ui.quiet.on', 0);
  const off = [measure(), measure(), measure()];
  m.set('ui.button.pressed', 1);
  while (!measure().relay.startsWith('1')); // the relay changes during one of these
  m.set('ui.button.pressed', 0);
  const noisy = measure();
  m.set('ui.quiet.on', 1);
  const clean = measure();
  console.log(JSON.stringify({ silent, off, noisy, clean }));

  // 0.6 s holds about 6000 (sensor) and 3000 (GPIO4) independent values of a square, so the RMS is known to 0.9 % and
  // 1.3 %. The simulator's 20 us steps add 0.7 %. Four times the first plus the second:
  near('mV RMS at the sensor', average(off, 'sensor'), 1.667, 0.043 * 1.667);
  near('mV RMS at GPIO4', average(off, 'pin'), 0.2215, 0.059 * 0.2215);
  // p comes from 3 x 500 readings, so it is known to 0.0100, which is 0.43 mA. Rounding to 1 mA adds 0.17 mA. Four times both:
  near('A without current', average(off, 'amps'), 0.0206, 0.0019);
  // 0.0117 A / sqrt(500) = 0.52 mA of luck in the noisy reading, and rounding to 1 mA in both. Four times both:
  near('A with the heater on', noisy.amps, clean.amps, 0.0028);
});
