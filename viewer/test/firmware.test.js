import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { C3, S3 } from '../src/chips.js';
import { espChipOf, identify, isAppOnly, merge, programFor } from '../src/firmware.js';
import { SerialText } from '../src/serial.js';

const read = (path) => new Uint8Array(readFileSync(new URL(`../../${path}`, import.meta.url)));
const hello = () => read('crates/wasm/tests/fixtures/esp32c3-hello-world-flash.bin');
const blink = () => read('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf');
const s3Flash = () => read('tests/fixtures/source-debug/esp32s3-arduino-flash.bin');
const s3Elf = () => read('examples/gpio-net-buses/firmware/esp32s3-gpio-hi.elf');

test('a merged ESP-IDF image and a plain program are recognised', () => {
  assert.equal(identify(hello()), 'flash');
  assert.equal(identify(blink()), 'elf');
});

test('an app without its bootloader is refused, with how to make the right file', () => {
  assert.throws(() => identify(hello().slice(0x10000)), /only part of the program.*merged\.bin/s);
});

test('a merged file that ends before the app is refused', () => {
  assert.throws(() => identify(hello().slice(0, 0x9000)), /app is missing/);
});

test('programs for other chips are refused by name', () => {
  const s3 = hello();
  s3[12] = 9;
  assert.throws(() => identify(s3), /for the ESP32-S3, not the ESP32-C3/);
  const arm = blink();
  arm[18] = 40;
  assert.throws(() => identify(arm), /another kind of processor/);
});

test('an ESP-IDF .elf is refused, because it needs its bootloader', () => {
  const app = blink();
  app.set([0x32, 0x54, 0xcd, 0xab], app.length - 100);
  assert.throws(() => identify(app), /\.elf file/);
});

test('of a Zephyr program, the .bin can start and the .elf cannot', () => {
  const marked = (bytes, words) => { bytes.set(new TextEncoder().encode(words), bytes.length - 100); return bytes; };
  for (const words of ['ESP Simple boot', '*** Booting Zephyr OS']) assert.throws(() => identify(marked(blink(), words)), /Zephyr.*Open zephyr\.bin instead/);
  assert.equal(identify(marked(hello().slice(0, 0x7000), 'ESP Simple boot')), 'flash');
  assert.throws(() => identify(marked(hello().slice(0, 0x7000), 'something else')), /only part of the program/);
});

test('other files are refused without crashing', () => {
  for (const bytes of [new Uint8Array(), new Uint8Array([0xe9]), new TextEncoder().encode('hello world, not a program')]) {
    assert.throws(() => identify(bytes), /not an ESP32-C3 program/);
  }
  assert.throws(() => identify(new Uint8Array(16 * 1024 * 1024 + 1)), /larger than 16 MB/);
});

test('colour codes are removed, also when cut in two', () => {
  const s = new SerialText();
  assert.equal(s.clean('\x1b[0;32mI (26) boot: ok\x1b[0m\r\n'), 'I (26) boot: ok\n');
  assert.equal(s.clean('one\x1b[0;3') + s.clean('1mtwo'), 'onetwo');
  assert.equal(s.clean('a\x1b') + s.clean('[0mb'), 'ab');
});

test('ESP32-S3 merged flash images (chip ID 9) and Xtensa ELFs (e_machine 94) are recognised and kept separate from C3', () => {
  assert.equal(espChipOf(s3Flash()), S3);
  assert.equal(espChipOf(s3Elf()), S3);
  assert.equal(espChipOf(hello()), C3);
  assert.equal(espChipOf(blink()), undefined);
  assert.equal(identify(s3Flash(), S3), 'flash');
  assert.equal(identify(s3Elf(), S3), 'elf');
  assert.throws(() => identify(hello(), S3), /for the ESP32-C3, not the ESP32-S3/);
  assert.throws(() => identify(blink(), S3), /another kind of processor, not the ESP32-S3/);
  assert.throws(() => identify(s3Elf(), C3), /another kind of processor, not the ESP32-C3/);

  assert.deepEqual([programFor(s3Flash()).chip, programFor(s3Flash()).kind], [S3, 'flash']);
  assert.deepEqual([programFor(s3Elf()).chip, programFor(s3Elf()).kind], [S3, 'elf']);
  assert.deepEqual([programFor(s3Flash(), S3).chip, programFor(s3Flash(), S3).kind], [S3, 'flash']);
  assert.deepEqual([programFor(s3Elf(), S3).chip, programFor(s3Elf(), S3).kind], [S3, 'elf']);
  assert.throws(() => programFor(s3Flash(), C3), /for the ESP32-S3, not the ESP32-C3/);
  assert.throws(() => programFor(hello(), S3), /for the ESP32-C3, not the ESP32-S3/);

  const flash = s3Flash();
  const [bootloader, table, app] = [flash.subarray(0, 0x7000), flash.subarray(0x8000, 0x8c00), flash.subarray(0x10000)];
  assert.equal(isAppOnly(app), true);
  assert.equal(isAppOnly(app, S3), true);
  assert.equal(isAppOnly(app, C3), false);
  const merged = merge(bootloader, table, app);
  assert.equal(identify(merged, S3), 'flash');
  assert.deepEqual(merged.subarray(0x10000), app);
  assert.throws(() => merge(hello().subarray(0, 0x7000), table, app), /not for an ESP32-S3/);
});
