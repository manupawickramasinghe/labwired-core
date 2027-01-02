// What kind of program file is this, and can this board run it?
import { C3 as ESP32C3, CHIPS, listOf, oneOf } from './chips.js';
import { convertHint } from './eda-formats.js';
import { aboutElf, elfOf, readHex, startsLikeArm } from './image.js';

const ESPRESSIF = { 0: 'ESP32', 2: 'ESP32-S2', 5: 'ESP32-C3', 9: 'ESP32-S3', 12: 'ESP32-C2', 13: 'ESP32-C6', 16: 'ESP32-H2', 18: 'ESP32-P4', 23: 'ESP32-C5' };
const C3 = 5;
const RISC_V = 243;
const MAX_BYTES = 16 * 1024 * 1024;
const PARTITIONS_AT = 0x8000;
const APP_AT = 0x10000;
const APP_MARK = [0x32, 0x54, 0xcd, 0xab]; // start of the description that ESP-IDF and Arduino put in every app

const text = (said) => [...new TextEncoder().encode(said)];
const SIMPLE_BOOT = text('ESP Simple boot'); // printed by Zephyr's own start-up code, which needs no bootloader and no partition table
const ZEPHYR = text('Booting Zephyr');

const MERGE = 'This viewer needs one merged file with the bootloader, partition table and app. '
  + 'Arduino IDE: Sketch > Export Compiled Binary, then open the file ending in .merged.bin. '
  + 'ESP-IDF: run "idf.py merge-bin" and open build/merged-binary.bin.';

const has = (bytes, at, mark) => mark.every((b, i) => bytes[at + i] === b);

function find(bytes, mark) {
  for (let i = bytes.indexOf(mark[0]); i !== -1; i = bytes.indexOf(mark[0], i + 1)) if (has(bytes, i, mark)) return i;
  return -1;
}

const isImage = (bytes) => bytes[0] === 0xe9 && (bytes[12] | (bytes[13] << 8)) === C3;

/** An ESP32-C3 app without its bootloader and partition table */
export const isAppOnly = (bytes) => isImage(bytes) && has(bytes, 0x20, APP_MARK) && !has(bytes, PARTITIONS_AT, [0xaa, 0x50]);

/** The three files that a build leaves, put where the chip expects them */
export function merge(bootloader, table, app) {
  if (!isImage(bootloader) || bootloader.length > PARTITIONS_AT || !has(table, 0, [0xaa, 0x50])) throw new Error('The bootloader or the partition table next to this program is not for an ESP32-C3.');
  let at = APP_AT;
  for (let i = 0; has(table, i, [0xaa, 0x50]); i += 32) {
    if (table[i + 2] !== 0) continue; // not a place for an app
    at = new DataView(table.buffer, table.byteOffset).getUint32(i + 4, true);
    break;
  }
  if (at < APP_AT || at + app.length > MAX_BYTES) throw new Error('The partition table next to this program does not fit it.');
  const flash = new Uint8Array(at + app.length).fill(0xff);
  flash.set(bootloader);
  flash.set(table, PARTITIONS_AT);
  flash.set(app, at);
  return flash;
}

const EDA_HEAD_BYTES = 65536;
const hintFor = (bytes, name) => (has(bytes, 0, [0x7f, 0x45, 0x4c, 0x46]) || bytes[0] === 0xe9 ? null : convertHint(name, bytes.subarray(0, EDA_HEAD_BYTES)));

/** -> 'flash' (a merged flash image) or 'elf' (a program without an operating system). Throws with what to do instead. */
export function identify(bytes, name) {
  const hint = hintFor(bytes, name);
  if (hint) throw new Error(hint);
  if (bytes.length > MAX_BYTES) throw new Error('This file is larger than 16 MB, the most an ESP32-C3 can hold.');
  if (has(bytes, 0, [0x7f, 0x45, 0x4c, 0x46])) {
    if ((bytes[18] | (bytes[19] << 8)) !== RISC_V) throw new Error('This program is for another kind of processor, not the ESP32-C3.');
    if (find(bytes, APP_MARK) !== -1) throw new Error(`This is an ESP-IDF or Arduino .elf file. ${MERGE}`);
    if ([SIMPLE_BOOT, ZEPHYR].some((mark) => find(bytes, mark) !== -1)) throw new Error('This is the .elf file of a Zephyr program, which cannot start by itself. Open zephyr.bin instead: it is in the folder build/zephyr, or was published under the same name as this file.');
    return 'elf';
  }
  if (bytes[0] === 0xe9 && bytes.length > 24) {
    const chip = bytes[12] | (bytes[13] << 8);
    if (chip !== C3) throw new Error(`This program is for the ${ESPRESSIF[chip] ?? 'wrong chip'}, not the ESP32-C3.`);
    if (find(bytes, SIMPLE_BOOT) !== -1) return 'flash';
    if (!has(bytes, PARTITIONS_AT, [0xaa, 0x50])) throw new Error(`This file holds only part of the program. ${MERGE}`);
    if (bytes[APP_AT] !== 0xe9 && bytes.length <= APP_AT) throw new Error(`The app is missing from this file. ${MERGE}`);
    return 'flash';
  }
  throw new Error(`This is not an ESP32-C3 program. ${MERGE}`);
}

const FLASH = 0x08000000;
const isHex = (bytes) => bytes[0] === 0x3a && /^:[\da-f]{10}/i.test(new TextDecoder().decode(bytes.subarray(0, 11)));
const others = (family) => CHIPS.filter((chip) => chip.family === family).sort((a, b) => a.ram - b.ram);

/** The chip of this family that a program was built for: a Cortex-M program says where its RAM ends, and a CH32V003 has a smaller processor */
function chipFor({ arm, small, stack }) {
  if (!arm) return others('wch').find((chip) => small === (chip.id === 'ch32v003f4'));
  const chip = others('arm').find(({ ram }) => stack <= 0x20000000 + ram);
  if (!chip) throw new Error(`This program needs more memory than the ${listOf(others('arm').map((c) => c.name))} have. Those are the STM32 chips that can run here for now.`);
  return chip;
}

/**
 * wanted: the chip of the board or circuit, if there is one. -> { chip: see chips.js, kind: 'flash' or 'elf', bytes: for the simulator }
 * Throws with what to do instead.
 */
export function programFor(bytes, wanted, name) {
  if (!bytes.length) throw new Error('This file is empty.');
  const hint = hintFor(bytes, name);
  if (hint) throw new Error(hint);
  if (bytes.length > MAX_BYTES * 3) throw new Error('This file is too large for a program.');
  let elf = has(bytes, 0, [0x7f, 0x45, 0x4c, 0x46]) && bytes.length > 52 ? bytes : null;
  let told = true; // does the file say for which chip it is?
  if (!elf) {
    const pieces = isHex(bytes) ? readHex(new TextDecoder().decode(bytes)) : bytes[0] !== 0xe9 && (startsLikeArm(bytes) || wanted?.family === 'wch') ? [{ at: FLASH, bytes }] : null;
    if (pieces) {
      const arm = startsLikeArm(pieces.find(({ at }) => at === FLASH || at === 0)?.bytes ?? new Uint8Array());
      if (!arm && !wanted) throw new Error('This file does not say for which chip it was built. Open the .elf file instead, or a board or circuit with the chip first.');
      elf = elfOf(pieces, arm);
      told = arm;
    }
  }
  const about = elf && aboutElf(elf);
  if (!told && about) about.small = wanted?.id === 'ch32v003f4'; // nobody knows, so the board is right
  // a WCH chip shows its flash memory at address 0 too, and many of its programs are built for that
  const isOther = about && (about.arm || (elf[18] === RISC_V && (about.first < 0x100000 || Math.floor(about.first / 0x1000000) === 8)));
  if (!isOther) {
    if (wanted && wanted !== ESP32C3) throw new Error(`This is not a program for the ${wanted.name} of this circuit. Open its .elf, .hex or .bin file.`);
    return { chip: ESP32C3, kind: identify(bytes, name), bytes };
  }
  const family = about.arm ? 'arm' : 'wch';
  if (wanted && wanted.family !== family) throw new Error(`This program is for ${about.arm ? 'an STM32 or another chip with an Arm processor' : 'a CH32V'}, but this circuit has ${oneOf(wanted)}.`);
  const fits = chipFor(about);
  if (wanted && (about.arm ? fits.ram > wanted.ram : about.small !== (wanted.id === 'ch32v003f4'))) throw new Error(`This program was built for ${oneOf(fits)}, not for the ${wanted.name} of this circuit.`);
  return { chip: wanted ?? fits, kind: 'elf', bytes: elf };
}
