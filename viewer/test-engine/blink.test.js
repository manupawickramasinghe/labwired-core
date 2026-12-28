// Runs a real ESP32-C3 program in the engine that the browser loads.
//   ./build-engine.sh && npm run test:engine
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { plain } from '../src/plain.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });

const start = () => WasmSimulator.new_from_config(
  read('examples/esp32c3-blinky/system.yaml').toString(),
  read('configs/chips/esp32c3.yaml').toString(),
  read('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf'),
  {},
);

/** Runs `cycles`, and returns the serial text and every change of GPIO8. */
function run(sim, cycles) {
  const [watched, unknown] = plain(sim.watch_logic_signals([
    { kind: 'gpio', peripheral: 'gpio', pin: 8 },
    { kind: 'gpio', peripheral: 'no such thing', pin: 0 },
  ]));
  assert.equal(watched.pin, 8);
  assert.equal(watched.error, undefined);
  assert.match(unknown.error, /no such thing/); // so a missing error means something
  let text = '';
  const states = [];
  for (let cursor = 0, done = 0; done < cycles;) {
    done += sim.step_batch(50_000);
    text += Buffer.from(sim.drain_uart_output()).toString();
    const seen = plain(sim.read_logic_states(cursor));
    assert.equal(seen.dropped, 0);
    cursor = seen.cursor;
    states.push(...seen.edges.map((e) => ({ cycle: e.cycle, state: e.state })));
  }
  return { text, states };
}

test('the blink program boots, prints, and drives GPIO8 up and down', () => {
  const { text, states } = run(start(), 1_500_000);
  assert.match(text, /^C3 BLINKY BOOT\nLED ON\nLED OFF\nLED ON\n/);
  const driven = states.filter((s) => s.state !== 'z').map((s) => s.state);
  assert.ok(driven.length >= 4, `only saw ${JSON.stringify(states)}`);
  driven.forEach((state, i) => i && assert.notEqual(state, driven[i - 1], 'levels alternate'));
});

test('two runs are identical', () => {
  assert.deepEqual(run(start(), 800_000), run(start(), 800_000));
});

test('a file that is not a program is refused with a message', () => {
  assert.throws(() => WasmSimulator.new_from_config(
    read('examples/esp32c3-blinky/system.yaml').toString(), read('configs/chips/esp32c3.yaml').toString(),
    new TextEncoder().encode('hello'), {},
  ), (e) => String(e).length > 5);
});
