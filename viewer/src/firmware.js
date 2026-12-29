// What kind of program file is this, and can this board run it?

const CHIPS = { 0: 'ESP32', 2: 'ESP32-S2', 5: 'ESP32-C3', 9: 'ESP32-S3', 12: 'ESP32-C2', 13: 'ESP32-C6', 16: 'ESP32-H2', 18: 'ESP32-P4', 23: 'ESP32-C5' };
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

/** -> 'flash' (a merged flash image) or 'elf' (a program without an operating system). Throws with what to do instead. */
export function identify(bytes) {
  if (bytes.length > MAX_BYTES) throw new Error('This file is larger than 16 MB, the most an ESP32-C3 can hold.');
  if (has(bytes, 0, [0x7f, 0x45, 0x4c, 0x46])) {
    if ((bytes[18] | (bytes[19] << 8)) !== RISC_V) throw new Error('This program is for another kind of processor, not the ESP32-C3.');
    if (find(bytes, APP_MARK) !== -1) throw new Error(`This is an ESP-IDF or Arduino .elf file. ${MERGE}`);
    if ([SIMPLE_BOOT, ZEPHYR].some((mark) => find(bytes, mark) !== -1)) throw new Error('This is the .elf file of a Zephyr program, which cannot start by itself. Open zephyr.bin instead: it is in the folder build/zephyr, or was published under the same name as this file.');
    return 'elf';
  }
  if (bytes[0] === 0xe9 && bytes.length > 24) {
    const chip = bytes[12] | (bytes[13] << 8);
    if (chip !== C3) throw new Error(`This program is for the ${CHIPS[chip] ?? 'wrong chip'}, not the ESP32-C3.`);
    if (find(bytes, SIMPLE_BOOT) !== -1) return 'flash';
    if (!has(bytes, PARTITIONS_AT, [0xaa, 0x50])) throw new Error(`This file holds only part of the program. ${MERGE}`);
    if (bytes[APP_AT] !== 0xe9 && bytes.length <= APP_AT) throw new Error(`The app is missing from this file. ${MERGE}`);
    return 'flash';
  }
  throw new Error(`This is not an ESP32-C3 program. ${MERGE}`);
}
