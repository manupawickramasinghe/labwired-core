// A visitor's own circuit, connected to the pins of a running chip.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { EXAMPLE, connectCircuit } from '../src/circuit.js';
import { Limits } from '../src/limits.js';
import { Machine } from '../src/machine.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });
const chip = read('configs/chips/esp32c3.yaml').toString();
const blink = read('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf');

const flash = (path) => ({
  blobs: {
    esp32c3_flash: read(path),
    esp32c3_irom: read('crates/core/roms/esp32c3/esp32c3_rom.bin'),
    esp32c3_drom: read('crates/core/roms/esp32c3/esp32c3_drom.bin'),
  },
});
const start = (text, program = { firmware: blink }) => {
  const machine = new Machine(WasmSimulator, { system: connectCircuit(text).system, chip, ...program }, [8, 9, 10]);
  const seen = [];
  return {
    machine,
    levels: {},
    text: '',
    seen,
    run(ms) {
      for (let left = ms * 160_000; left > 0; left -= 160_000) {
        const now = machine.step(Math.min(left, 160_000));
        Object.assign(this.levels, now.levels);
        this.text += now.text;
        seen.push(...machine.waves());
      }
    },
    wave: (name) => { const i = machine.waveforms.indexOf(`board.${name}`); assert.notEqual(i, -1, name); return seen.map((s) => s.values[i]); },
  };
};
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);

test('the example: GPIO8 lights the LED, the filter smooths it, and the button works', () => {
  const c = start(EXAMPLE);
  c.run(20);
  const pin = c.wave('v(GPIO8)');
  const led = c.wave('i(D1)');
  // high: nothing flows. Low: (3.3 V - LED) / (330 ohm + 34 ohm in the pin)
  near(Math.max(...pin), 3.3, 0.01);
  near(Math.min(...led), 0, 1e-4);
  near(Math.max(...led), 0.004, 0.0006);
  near(Math.min(...pin), Math.max(...led) * 34, 0.01);
  const smooth = c.wave('v(smooth)').slice(-600);
  assert.ok(Math.max(...smooth) < 3 && Math.min(...smooth) > 0.2, `${Math.min(...smooth)} to ${Math.max(...smooth)}`);

  near(c.wave('v(GPIO9)').at(-1), 3.3, 0.01); // the pull-up in the chip
  c.machine.set('ui.press_BOOT.on', 1);
  c.run(1);
  near(c.wave('v(GPIO9)').at(-1), 0, 0.01);
  c.machine.set('ui.press_BOOT.on', 0);
  c.run(1);
  near(c.wave('v(GPIO9)').at(-1), 3.3, 0.01);
});

test('a pin draws its current from the supply of the circuit', () => {
  const c = start('Vbat bat 0 3.3\nRbat bat 3V3 5\nR1 GPIO8 0 100\n');
  c.run(6);
  // high: 3.3 V over 5 ohm, and then the chip (3.3 V / 28 mA) beside 34 + 100 ohm
  const load = 1 / (0.028 / 3.3 + 1 / 134);
  const rail = (3.3 * load) / (5 + load);
  near(Math.min(...c.wave('v(3V3)')), rail, 0.01);
  near(Math.min(...c.wave('i(Vbat)')), -(3.3 - rail) / 5, 0.0005);
  assert.ok(c.seen.some(({ values }, i) => i > 100 && Math.abs(values[c.machine.waveforms.indexOf('board.v(GPIO8)')] - (rail * 100) / 134) < 0.03), 'GPIO8 is high');
});

test('a program without start-up code begins again when its supply is back', () => {
  const c = start('V1 battery 0 3.3\nR1 battery 3V3 1\nS1 3V3 0 press_SHORT ron=0.1 roff=1g\nR2 GPIO8 0 1meg\n');
  c.run(6);
  const starts = () => c.text.match(/BLINKY BOOT/g)?.length;
  assert.equal(starts(), 1, c.text);
  c.machine.set('ui.press_SHORT.on', 1);
  c.run(2);
  assert.equal(c.machine.supply().held_in_reset, true);
  near(c.wave('v(GPIO8)').at(-1), 0, 0.01);
  c.machine.set('ui.press_SHORT.on', 0);
  const { length } = c.text;
  c.run(6);
  assert.equal(starts(), 2, c.text);
  assert.match(c.text.slice(length), /BLINKY BOOT[^]*LED ON[^]*LED OFF/);
  assert.equal(c.levels[8] === 0 || c.levels[8] === 1, true);
});

test('5 V on a pin, 5 V on the supply and a voltage below ground are found; the example is fine', () => {
  const found = (text, press) => {
    const c = start(text);
    const { circuit } = connectCircuit(text);
    c.run(2);
    if (press) c.machine.set(press, 1);
    c.run(2);
    if (press) c.machine.set(press, 0);
    c.run(2);
    const limits = new Limits(c.machine.waveforms, circuit.limits);
    limits.add(c.seen);
    return limits.found.map(({ pin, volts, seconds, now }) => [pin, Number(volts.toFixed(2)), Math.round(seconds * 1e4) / 10, now]);
  };
  // a 5 V sensor on an input, for the 2 ms that its switch is on: 5 V over 10 ohm and 1 kohm
  assert.deepEqual(found('V1 five 0 5\nS1 five out sensor_on ron=10 roff=1e12\nR1 out 0 1k\nR2 out GPIO3 10\n', 'ui.sensor_on.on'), [['GPIO3', 4.95, 2, false]]);
  assert.deepEqual(found('V1 3V3 0 5\nR1 GPIO9 0 1meg\n')[0], ['Supply of the chip', 5, 6, true]);
  assert.deepEqual(found('V1 GPIO0 0 SIN(0 1 500)\nR1 GPIO0 0 1k\n').map(([pin, volts]) => [pin, volts]), [['GPIO0', -1]]);
  assert.deepEqual(found(EXAMPLE, 'ui.press_BOOT.on'), []);
});

test('a supply that is too low keeps the chip in reset', () => {
  const hello = flash('crates/wasm/tests/fixtures/esp32c3-hello-world-flash.bin');
  const low = start('V1 3V3 0 2.2\nR1 GPIO8 0 1k\n', hello);
  low.run(5);
  assert.equal(low.machine.supply().held_in_reset, true);
  assert.equal(low.text, '');
  near(Math.max(...low.wave('v(GPIO8)')), 0, 0.01);
  const enough = start('V1 3V3 0 2.6\nR1 GPIO8 0 1k\n', hello);
  enough.run(5);
  assert.equal(enough.machine.supply().held_in_reset, false);
  assert.match(enough.text, /^ESP-ROM/);
});

test('the ESPurna circuit, connected by pin names, gives the readings of the project that comes with the page', () => {
  // the same circuit without the lines that stand for the pins, and with their names in comments instead
  const own = read('viewer/projects/espurna-v2/board.cir').toString()
    .replace('VRLY RLY 0 dc 0', 'Rrly RLY 0 1meg').replace('VDROP 0 VLOW dc 0', 'VDROP VLOW 0 0').replace(' press ', ' press_wall ')
    .replace('.end', '* pin GPIO10 = RLY\n* pin GPIO6 = BTN\n* pin GPIO3 = AD\n* pin GPIO4 = ISNS\n* pin 3V3 = V33\n.tran 20u\n.end');
  const c = start(own, flash('viewer/projects/espurna-v2/firmware.bin'));
  c.run(330);
  c.machine.set('ui.press_wall.on', 1);
  c.run(80);
  c.machine.set('ui.press_wall.on', 0);
  c.run(60);
  const last = c.wave('i(VAM)').slice(-2000);
  near(Math.max(...last), 4 * Math.SQRT2, 0.05);
  assert.equal(c.levels[10], 1);
});

test('a weak supply lets a Wi-Fi burst reset the chip, and a capacitor cures it', () => {
  const hello = flash('crates/wasm/tests/fixtures/esp32c3-hello-world-flash.bin');
  const burst = (ohms, capacitor = '') => {
    const c = start(`V1 battery 0 3.3\nR1 battery 3V3 ${ohms}\n${capacitor}\nR2 GPIO8 0 1meg\n`, hello);
    c.run(15);
    near(c.wave('i(Vlw_chip)').at(-1), 0.028, 0.001); // a little less than at 3.3 V
    c.machine.set('ui.lw_send.on', 1);
    c.run(1);
    c.machine.set('ui.lw_send.on', 0);
    c.run(5);
    return { lowest: Math.min(...c.wave('v(3V3)').slice(-600)), resets: c.machine.supply().brown_out_resets };
  };
  const strong = burst(0.5);
  near(strong.lowest, (3.3 * 9.09) / 9.59, 0.01); // 9.09 ohm: the radio and the rest of the chip together
  assert.equal(strong.resets, 0);
  const weak = burst(3);
  assert.ok(weak.lowest < 2.51, `${weak.lowest} V`);
  assert.equal(weak.resets, 1);
  const cured = burst(3, 'C1 3V3 0 1000u ic=3.2');
  assert.ok(cured.lowest > 2.9, `${cured.lowest} V`);
  assert.equal(cured.resets, 0);
});

test('a supply that cannot carry the chip keeps it starting over', () => {
  const c = start('V1 battery 0 3.3\nR1 battery 3V3 60\nC1 3V3 0 10u\nR2 GPIO8 0 1meg\n', flash('crates/wasm/tests/fixtures/esp32c3-hello-world-flash.bin'));
  c.run(30);
  assert.ok(c.machine.supply().brown_out_resets > 10);
  assert.doesNotMatch(c.text, /Hello/);
});

test('a circuit with more than 128 unknowns is calculated', () => {
  // 299 equal resistors in a row from 3.3 V to ground: each node is one of 299 steps lower
  const rows = Array.from({ length: 299 }, (_, i) => `R${i + 1} ${i ? `n${i}` : '3V3'} ${i === 298 ? '0' : `n${i + 1}`} 1k`);
  const c = start(['V1 3V3 0 3.3', 'R0 3V3 GPIO8 10k', ...rows, '.end'].join('\n'));
  c.run(1);
  near(c.wave('v(n30)').at(-1), (3.3 * 269) / 299, 1e-4);
});
