// Programs for STM32 and WCH chips in the engine that the page uses, with circuits on their pins.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { CHIPS } from '../src/chips.js';
import { connectCircuit } from '../src/circuit.js';
import { programFor } from '../src/firmware.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { Machine } from '../src/machine.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });
const chipOf = (id) => CHIPS.find((c) => c.id === id);

/** Runs a circuit with a program for at most `most` cycles, until done(machine's findings) */
function run(text, elf, most, done = () => false, part = 100_000) {
  const { chip, system } = connectCircuit(text);
  const machine = new Machine(WasmSimulator, { system, chip: read(`configs/chips/${chip.file}.yaml`).toString(), firmware: programFor(new Uint8Array(read(elf)), chip).bytes }, chip.pins);
  const all = { chip, machine, text: '', levels: {}, seen: [], moves: {} };
  while (machine.cycles < most && !done(all)) {
    const now = machine.step(part);
    all.text += now.text;
    for (const [pin, level] of Object.entries(now.levels)) if (all.levels[pin] !== level) { all.levels[pin] = level; all.moves[pin] = (all.moves[pin] ?? 0) + 1; }
    all.seen.push(...machine.waves());
    all.seen.splice(0, all.seen.length - 20_000);
  }
  all.wave = (name) => { const i = machine.waveforms.indexOf(`board.${name}`); assert.notEqual(i, -1, name); return all.seen.map((s) => s.values[i]); };
  return all;
}
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);

test('STM32F103: an Arduino program lights the LED of the example board', () => {
  const { text } = circuitFromBoard(readBoard(read('viewer/projects/blue-pill/board.kicad_pcb').toString()));
  const seen = run(text, 'tests/fixtures/stm32f103-blinky.elf', 30e6, (s) => /LED ON\r?\n/.test(s.text) && s.levels.PA5 === 1);
  assert.match(seen.text, /LabWired Playground - Arduino Blink/);
  seen.machine.step(100_000);
  // 3.3 V over 50 + 330 ohm and the LED, which takes about 1.9 V: 3.7 mA
  const amps = Math.max(...seen.machine.waves().map((s) => s.values[seen.machine.waveforms.indexOf('board.i(D1)')]));
  near(amps, 0.0037, 0.0003);
});

test('STM32F401: the 50 ohm of an output pin and 100 ohm divide the supply', () => {
  const seen = run('* chip STM32F401CE\nV1 3V3 0 3.3\nR1 PA5 0 100\n', 'tests/fixtures/stm32f401-blinky.elf', 30e6, (s) => s.levels.PA5 === 1 && s.seen.length > 100);
  near(Math.max(...seen.wave('v(PA5)')), (3.3 * 100) / 150, 0.01);
});

test('CH32V203: PC13 blinks, and a filter behind it gives the average', () => {
  // the program switches the pin at an even pace: half of the supply behind 10 kohm and 1 uF
  const seen = run('* chip CH32V203C8\nV1 3V3 0 3.3\nR1 PC13 out 10k\nC1 out 0 1u ic=1.65\n', 'tests/fixtures/ch32v203c8t6-blink.elf', 6e6, undefined, 1000);
  assert.ok(seen.moves.PC13 > 100, `${seen.moves.PC13} changes`);
  near(seen.wave('v(out)').at(-1), 1.65, 0.1);
});

test('CH32V003: the example board blinks, a ten-cent chip runs Arduino, and its ADC reads the circuit', () => {
  const { text } = circuitFromBoard(readBoard(read('viewer/projects/ch32v003/board.kicad_pcb').toString()));
  const blink = run(text, 'tests/fixtures/ch32v003f4p6-blink.elf', 1e6, undefined, 1000);
  assert.ok(blink.moves.PC0 > 100, `${blink.moves.PC0} changes`);
  near(Math.max(...blink.wave('i(D1)')), 0.0037, 0.0003);
  // it prints its first readings of PA2 and PD4: 10 bits of 3.3 V
  const divided = '* chip CH32V003F4\nV1 3V3 0 3.3\nR1 3V3 PA2 1k\nR2 PA2 0 2k\nR3 3V3 PD4 3k\nR4 PD4 0 1k\n';
  const adc = run(divided, 'tests/fixtures/ch32v003f4p6-arduino-openwch-adc.elf', 40e6, (s) => /pd4=\d+\r?\n/.test(s.text));
  near(Number(/pa2=(\d+)/.exec(adc.text)?.[1]), (1023 * 2) / 3, 4);
  near(Number(/pd4=(\d+)/.exec(adc.text)?.[1]), 1023 / 4, 4);
});

test('a .bin of the same program runs as its .elf does', () => {
  const elf = new Uint8Array(read('tests/fixtures/ch32v003f4p6-blink.elf'));
  const flash = elf.slice(0x1000, 0x1000 + 0x94); // its only segment
  const chip = chipOf('ch32v003f4');
  const moves = [elf, flash].map((bytes) => {
    const machine = new Machine(WasmSimulator, { system: JSON.stringify({ name: 'x', chip: chip.id }), chip: read(`configs/chips/${chip.file}.yaml`).toString(), firmware: programFor(bytes, chip).bytes }, chip.pins);
    return Array.from({ length: 30 }, () => machine.step(1000).levels.PC0);
  });
  assert.ok(moves[0].includes(1) && moves[0].includes(0));
  assert.deepEqual(moves[1], moves[0]);
});
