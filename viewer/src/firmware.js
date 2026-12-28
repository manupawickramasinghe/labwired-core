// What kind of program file is this, and can this board run it?

const CHIPS = { 0: 'ESP32', 2: 'ESP32-S2', 5: 'ESP32-C3', 9: 'ESP32-S3', 12: 'ESP32-C2', 13: 'ESP32-C6', 16: 'ESP32-H2', 18: 'ESP32-P4', 23: 'ESP32-C5' };
const C3 = 5;
const RISC_V = 243;
const MAX_BYTES = 16 * 1024 * 1024;
const PARTITIONS_AT = 0x8000;
const APP_AT = 0x10000;
const APP_MARK = [0x32, 0x54, 0xcd, 0xab]; // start of the description that ESP-IDF and Arduino put in every app

const MERGE = 'This viewer needs one merged file with the bootloader, partition table and app. '
  + 'Arduino IDE: Sketch > Export Compiled Binary, then open the file ending in .merged.bin. '
  + 'ESP-IDF: run "idf.py merge-bin" and open build/merged-binary.bin.';

const has = (bytes, at, mark) => mark.every((b, i) => bytes[at + i] === b);

function find(bytes, mark) {
  for (let i = bytes.indexOf(mark[0]); i !== -1; i = bytes.indexOf(mark[0], i + 1)) if (has(bytes, i, mark)) return i;
  return -1;
}

/** -> 'flash' (a merged flash image) or 'elf' (a program without an operating system). Throws with what to do instead. */
export function identify(bytes) {
  if (bytes.length > MAX_BYTES) throw new Error('This file is larger than 16 MB, the most an ESP32-C3 can hold.');
  if (has(bytes, 0, [0x7f, 0x45, 0x4c, 0x46])) {
    if ((bytes[18] | (bytes[19] << 8)) !== RISC_V) throw new Error('This program is for another kind of processor, not the ESP32-C3.');
    if (find(bytes, APP_MARK) !== -1) throw new Error(`This is an ESP-IDF or Arduino .elf file. ${MERGE}`);
    return 'elf';
  }
  if (bytes[0] === 0xe9 && bytes.length > 24) {
    const chip = bytes[12] | (bytes[13] << 8);
    if (chip !== C3) throw new Error(`This program is for the ${CHIPS[chip] ?? 'wrong chip'}, not the ESP32-C3.`);
    if (!has(bytes, PARTITIONS_AT, [0xaa, 0x50])) throw new Error(`This file holds only part of the program. ${MERGE}`);
    if (bytes[APP_AT] !== 0xe9 && bytes.length <= APP_AT) throw new Error(`The app is missing from this file. ${MERGE}`);
    return 'flash';
  }
  throw new Error(`This is not an ESP32-C3 program. ${MERGE}`);
}
