// Program files for STM32 and WCH chips: .hex and .bin become .elf, and each goes to the chip it was built for.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { programFor } from '../src/firmware.js';
import { aboutElf, elfOf, readHex, startsLikeArm } from '../src/image.js';
import { CHIPS } from '../src/chips.js';

const read = (path) => new Uint8Array(readFileSync(new URL(`../../${path}`, import.meta.url)));
const chip = (id) => CHIPS.find((c) => c.id === id);
const text = (said) => new TextEncoder().encode(said);
const line = (kind, at, ...data) => { const all = [data.length, at >> 8, at & 255, kind, ...data]; return `:${[...all, -all.reduce((a, b) => a + b, 0) & 255].map((b) => b.toString(16).padStart(2, '0')).join('')}`; };
const le = (...words) => words.flatMap((w) => [w & 255, (w >> 8) & 255, (w >> 16) & 255, (w >>> 24) & 255]);
const vectors = (stack) => le(stack, 0x08000009); // the end of the stack, and the first instruction, at 0x08000008
/** Only the flash part of an .elf, as a .bin has it */
function flashOf(elf) {
  const view = new DataView(elf.buffer);
  const parts = Array.from({ length: view.getUint16(44, true) }, (_, i) => view.getUint32(28, true) + i * 32).filter((at) => view.getUint32(at, true) === 1 && view.getUint32(at + 16, true))
    .map((at) => ({ from: view.getUint32(at + 4, true), to: view.getUint32(at + 12, true) % 0x08000000, size: view.getUint32(at + 16, true) }));
  const flash = new Uint8Array(Math.max(...parts.map((p) => p.to + p.size)));
  for (const p of parts) flash.set(elf.subarray(p.from, p.from + p.size), p.to);
  return flash;
}

test('.hex: pieces next to each other are joined, gaps are kept, and both kinds of high address work', () => {
  const pieces = readHex([line(4, 0, 0x08, 0x00), line(0, 0, 1, 2), line(0, 2, 3), line(0, 0x100, 9), line(2, 0, 0x10, 0x00), line(0, 5, 7), line(1, 0)].join('\r\n'));
  assert.deepEqual(pieces.map(({ at, bytes }) => [at, ...bytes]), [[0x10005, 7], [0x08000000, 1, 2, 3], [0x08000100, 9]]);
});

test('.hex: damage is found, with the line', () => {
  const good = line(0, 0, 1, 2);
  assert.throws(() => readHex(`${good.slice(0, -1)}0\n${line(1, 0)}`), /Line 1 .* wrong checksum/);
  assert.throws(() => readHex(`${good}\n:0300000001\n`), /Line 2 .* wrong length/);
  assert.throws(() => readHex(`${good}\nhello\n`), /Line 2 .* not Intel HEX/);
  assert.throws(() => readHex(good), /end of this \.hex file is missing/);
});

test('a flash image becomes an .elf that starts where the chip would', () => {
  const bytes = Uint8Array.from([...vectors(0x20005000), 0xfe, 0xe7]);
  assert.equal(startsLikeArm(bytes), true);
  const elf = elfOf([{ at: 0, bytes }], true);
  assert.deepEqual(aboutElf(elf), { arm: true, small: false, first: 0x08000000, stack: 0x20005000 });
  assert.equal(new DataView(elf.buffer).getUint32(24, true), 0x08000009);
  assert.deepEqual([...elf.slice(-10)], [...bytes]);
  assert.equal(startsLikeArm(Uint8Array.from([0xe9, ...bytes])), false);
  assert.throws(() => elfOf([{ at: 0x08004000, bytes }], true), /nothing at the start of the flash memory/);
});

test('real programs go to the chip they were built for, as .elf, .bin and .hex', () => {
  for (const [file, id] of [['stm32f103-blinky', 'stm32f103c8'], ['stm32duino-print-float-f103', 'stm32f103c8'], ['stm32f401-blinky', 'stm32f401ce'], ['ch32v203c8t6-blink', 'ch32v203c8'], ['ch32v003f4p6-blink', 'ch32v003f4'], ['ch32v003f4p6-arduino-openwch', 'ch32v003f4']]) {
    const elf = read(`tests/fixtures/${file}.elf`);
    assert.equal(programFor(elf).chip.id, id, file);
    const flash = flashOf(elf);
    const bin = programFor(flash, chip(id));
    assert.deepEqual([bin.chip.id, bin.kind], [id, 'elf'], `${file}.bin`);
    assert.deepEqual([...bin.bytes.slice(-flash.length)], [...flash]);
    const hex = [line(4, 0, 0x08, 0x00)];
    for (let at = 0; at < Math.min(flash.length, 4096); at += 16) hex.push(line(0, at, ...flash.slice(at, at + 16)));
    assert.equal(programFor(text([...hex, line(1, 0)].join('\n')), chip(id)).chip.id, id, `${file}.hex`);
  }
  const c3 = read('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf');
  assert.deepEqual([programFor(c3).chip.id, programFor(c3).kind], ['esp32c3', 'elf']);
  assert.equal(programFor(read('viewer/projects/espurna-v2/firmware.bin')).kind, 'flash');
});

test('a program for another chip is refused, in words', () => {
  const [f103, f401, small, large, c3] = ['tests/fixtures/stm32f103-blinky.elf', 'tests/fixtures/stm32f401-blinky.elf', 'tests/fixtures/ch32v003f4p6-blink.elf', 'tests/fixtures/ch32v203c8t6-blink.elf', 'examples/esp32c3-blinky/firmware/esp32c3_blinky.elf'].map(read);
  const why = (bytes, id) => { try { programFor(bytes, id && chip(id)); } catch (error) { return error.message; } return 'accepted'; };
  assert.equal(why(f103, 'esp32c3'), 'This program is for an STM32 or another chip with an Arm processor, but this circuit has an ESP32-C3.');
  assert.equal(why(small, 'stm32f103c8'), 'This program is for a CH32V, but this circuit has an STM32F103C8.');
  assert.equal(why(f401, 'stm32f401cc'), 'This program was built for an STM32F401CE, not for the STM32F401CC of this circuit.');
  assert.equal(why(large, 'ch32v003f4'), 'This program was built for a CH32V203C8, not for the CH32V003F4 of this circuit.');
  assert.match(why(c3, 'stm32f103c8'), /^This is not a program for the STM32F103C8/);
  assert.equal(why(f103, 'stm32f401cc'), 'accepted', 'it fits in more memory. The pins may still differ');
  assert.match(why(Uint8Array.from([...vectors(0x20080000), 0, 0])), /needs more memory than the STM32F103C8, STM32F401CC, STM32F105RB, STM32F401CE, STM32F407VE, nRF52840 and RP2040 have/);
  assert.match(why(text([line(4, 0, 0x08, 0), line(0, 0, 0x6f, 0, 0, 0, 0, 0, 0, 0), line(1, 0)].join('\n'))), /does not say for which chip it was built/);
  assert.match(why(new Uint8Array()), /empty/);
  assert.match(why(text('hello, this is no program')), /not an ESP32-C3 program/);
});
