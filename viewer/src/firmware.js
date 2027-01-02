// What kind of program file is this, and can this board run it?
import { C3 as ESP32C3, CHIPS, ESP8266, S3 as ESP32S3, listOf, oneOf } from './chips.js';
import { convertHint } from './eda-formats.js';
import { aboutElf, elfOf, readHex, startsLikeArm } from './image.js';

export const UF2_MAGIC0 = 0x0a324655;
export const UF2_MAGIC1 = 0x9e5d5157;
export const UF2_MAGIC_END = 0x0ab16f30;
export const UF2_FLAG_NOT_MAIN_FLASH = 0x00000001;
export const UF2_FLAG_FAMILY_ID = 0x00002000;
export const UF2_RP2040_FAMILY = 0xe48bff56;
const RP2040_FLASH = 0x10000000;
const isSmallWch = (chip) => chip?.id === 'ch32v003f4' || chip?.id === 'ch32v003j4';

const ESPRESSIF = { 0: 'ESP32', 2: 'ESP32-S2', 5: 'ESP32-C3', 9: 'ESP32-S3', 12: 'ESP32-C2', 13: 'ESP32-C6', 16: 'ESP32-H2', 18: 'ESP32-P4', 23: 'ESP32-C5' };
const C3 = 5;
const S3 = 9;
const ESP_CHIPS = new Map([[C3, ESP32C3], [S3, ESP32S3]]);
const ESP_IDS = new Map([[ESP32C3, C3], [ESP32S3, S3]]);
const RISC_V = 243;
const XTENSA = 94;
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

const isImage = (bytes, id) => bytes[0] === 0xe9 && bytes.length > 13 && (id === undefined ? ESP_CHIPS.has(bytes[12] | (bytes[13] << 8)) : (bytes[12] | (bytes[13] << 8)) === id);

/** An ESP32-C3 or ESP32-S3 app without its bootloader and partition table */
export const isAppOnly = (bytes, chip) => isImage(bytes, chip ? ESP_IDS.get(chip) : undefined) && has(bytes, 0x20, APP_MARK) && !has(bytes, PARTITIONS_AT, [0xaa, 0x50]);

/** Which supported Espressif chip (ESP32-C3 or ESP32-S3) this flash image or ELF targets, or undefined */
export function espChipOf(bytes) {
  if (has(bytes, 0, [0x7f, 0x45, 0x4c, 0x46]) && bytes.length > 20) {
    return (bytes[18] | (bytes[19] << 8)) === XTENSA ? ESP32S3 : undefined;
  }
  if (bytes[0] === 0xe9 && bytes.length > 24) return ESP_CHIPS.get(bytes[12] | (bytes[13] << 8));
  return undefined;
}

/** The three files that a build leaves, put where the chip expects them */
export function merge(bootloader, table, app, chip) {
  const target = chip ?? (isImage(app) ? ESP_CHIPS.get(app[12] | (app[13] << 8)) : undefined) ?? ESP32C3;
  const targetId = ESP_IDS.get(target) ?? C3;
  if (!isImage(bootloader, targetId) || bootloader.length > PARTITIONS_AT || !has(table, 0, [0xaa, 0x50])) throw new Error(`The bootloader or the partition table next to this program is not for an ${target.name}.`);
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
export function identify(bytes, expected = ESP32C3, name) {
  if (typeof expected === 'string') { name = expected; expected = ESP32C3; }
  const hint = hintFor(bytes, name);
  if (hint) throw new Error(hint);
  const expectedId = ESP_IDS.get(expected) ?? C3;
  const expectedMachine = expected === ESP32S3 ? XTENSA : RISC_V;
  if (bytes.length > MAX_BYTES) throw new Error(`This file is larger than 16 MB, the most an ${expected.name} can hold.`);
  if (has(bytes, 0, [0x7f, 0x45, 0x4c, 0x46])) {
    if ((bytes[18] | (bytes[19] << 8)) !== expectedMachine) throw new Error(`This program is for another kind of processor, not the ${expected.name}.`);
    if (find(bytes, APP_MARK) !== -1) throw new Error(`This is an ESP-IDF or Arduino .elf file. ${MERGE}`);
    if ([SIMPLE_BOOT, ZEPHYR].some((mark) => find(bytes, mark) !== -1)) throw new Error('This is the .elf file of a Zephyr program, which cannot start by itself. Open zephyr.bin instead: it is in the folder build/zephyr, or was published under the same name as this file.');
    return 'elf';
  }
  if (bytes[0] === 0xe9 && bytes.length > 24) {
    const chip = bytes[12] | (bytes[13] << 8);
    if (chip !== expectedId) throw new Error(`This program is for the ${ESPRESSIF[chip] ?? 'wrong chip'}, not the ${expected.name}.`);
    if (find(bytes, SIMPLE_BOOT) !== -1) return 'flash';
    if (!has(bytes, PARTITIONS_AT, [0xaa, 0x50])) throw new Error(`This file holds only part of the program. ${MERGE}`);
    if (bytes[APP_AT] !== 0xe9 && bytes.length <= APP_AT) throw new Error(`The app is missing from this file. ${MERGE}`);
    return 'flash';
  }
  throw new Error(`This is not an ${expected.name} program. ${MERGE}`);
}

const FLASH = 0x08000000;
const isHex = (bytes) => bytes[0] === 0x3a && /^:[\da-f]{10}/i.test(new TextDecoder().decode(bytes.subarray(0, 11)));
const others = (family) => CHIPS.filter((chip) => chip.family === family).sort((a, b) => a.ram - b.ram);

/** True if `bytes` looks like a Microsoft UF2 container (512-byte blocks with UF2 magic start/end words). */
export function isUf2(bytes) {
  if (!bytes || bytes.length < 512 || bytes.length % 512 !== 0) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  return view.getUint32(0, true) === UF2_MAGIC0
    && view.getUint32(4, true) === UF2_MAGIC1
    && view.getUint32(508, true) === UF2_MAGIC_END;
}

/**
 * Parse a UF2 file into contiguous `{ at, bytes }` flash pieces.
 * Filters out blocks flagged `not main flash`. When `familyId` is provided, skips blocks belonging to other families.
 */
export function readUf2(bytes, { familyId } = {}) {
  if (!isUf2(bytes)) throw new Error('This file is not a valid UF2 image.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const blockCount = bytes.length / 512;
  const raw = [];
  const families = new Set();
  for (let i = 0; i < blockCount; i++) {
    const base = i * 512;
    if (view.getUint32(base, true) !== UF2_MAGIC0
      || view.getUint32(base + 4, true) !== UF2_MAGIC1
      || view.getUint32(base + 508, true) !== UF2_MAGIC_END) {
      throw new Error(`Block ${i + 1} of this UF2 file is damaged.`);
    }
    const flags = view.getUint32(base + 8, true);
    if (flags & UF2_FLAG_NOT_MAIN_FLASH) continue;
    const addr = view.getUint32(base + 12, true);
    const payloadSize = view.getUint32(base + 16, true);
    if (payloadSize > 476) throw new Error(`Block ${i + 1} of this UF2 file has an invalid payload size (${payloadSize}).`);
    if (flags & UF2_FLAG_FAMILY_ID) {
      const fam = view.getUint32(base + 28, true);
      families.add(fam);
      if (familyId !== undefined && fam !== familyId) continue;
    }
    if (payloadSize > 0) raw.push({ at: addr, bytes: bytes.slice(base + 32, base + 32 + payloadSize) });
  }
  if (!raw.length) throw new Error('This UF2 file contains no flash data for the selected chip.');
  raw.sort((a, b) => a.at - b.at);
  const joined = [];
  for (const piece of raw) {
    const last = joined.at(-1);
    if (last && last.at + last.size === piece.at) {
      last.parts.push(piece.bytes);
      last.size += piece.bytes.length;
    } else joined.push({ at: piece.at, size: piece.bytes.length, parts: [piece.bytes] });
  }
  const pieces = joined.map(({ at, size, parts }) => {
    const out = new Uint8Array(size);
    let to = 0;
    for (const part of parts) { out.set(part, to); to += part.length; }
    return { at, bytes: out };
  });
  return { familyIds: [...families], blocks: blockCount, pieces };
}

/** The chip of this family that a program was built for: a Cortex-M program says where its RAM ends, and a CH32V003 has a smaller processor */
function chipFor({ arm, small, stack }) {
  if (!arm) return others('wch').find((chip) => small === isSmallWch(chip));
  const chip = others('arm').find((c) => stack <= 0x20000000 + (c.mainRam ?? c.ram));
  if (!chip) throw new Error(`This program needs more memory than the ${listOf(others('arm').map((c) => c.name))} have.`);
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
  if (isUf2(bytes)) {
    const uf2 = readUf2(bytes);
    const isRp2040 = uf2.familyIds.includes(UF2_RP2040_FAMILY) || (!uf2.familyIds.length && uf2.pieces[0].at >= RP2040_FLASH && uf2.pieces[0].at < RP2040_FLASH + MAX_BYTES);
    if (!isRp2040) throw new Error('This UF2 file is not for an RP2040.');
    const rp2040 = CHIPS.find((c) => c.id === 'rp2040');
    if (wanted && wanted !== rp2040) throw new Error(`This UF2 program is for the RP2040, not the ${wanted.name} of this circuit.`);
    const pieces = uf2.familyIds.includes(UF2_RP2040_FAMILY) ? readUf2(bytes, { familyId: UF2_RP2040_FAMILY }).pieces : uf2.pieces;
    return { chip: wanted ?? rp2040, kind: 'elf', bytes: elfOf(pieces, true, RP2040_FLASH) };
  }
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
  if (!told && about) about.small = isSmallWch(wanted); // nobody knows, so the board is right
  // a WCH chip shows its flash memory at address 0 too, and many of its programs are built for that
  const isOther = about && (about.arm || (elf[18] === RISC_V && (about.first < 0x100000 || Math.floor(about.first / 0x1000000) === 8)));
  if (!isOther) {
    if (wanted === ESP8266) {
      if (has(bytes, 0, [0x7f, 0x45, 0x4c, 0x46]) && (bytes[18] | (bytes[19] << 8)) === XTENSA) return { chip: ESP8266, kind: 'elf', bytes };
      if (bytes[0] === 0xe9 && bytes.length > 8) return { chip: ESP8266, kind: 'flash', bytes };
      throw new Error('This is not an ESP8266 program. Open its .elf or .bin file.');
    }
    if (wanted && wanted !== ESP32C3 && wanted !== ESP32S3) throw new Error(`This is not a program for the ${wanted.name} of this circuit. Open its .elf, .hex or .bin file.`);
    const chip = wanted ?? espChipOf(bytes) ?? ESP32C3;
    return { chip, kind: identify(bytes, chip, name), bytes };
  }
  const family = about.arm ? 'arm' : 'wch';
  if (wanted && wanted.family !== family) throw new Error(`This program is for ${about.arm ? 'an STM32 or another chip with an Arm processor' : 'a CH32V'}, but this circuit has ${oneOf(wanted)}.`);
  const fits = chipFor(about);
  if (wanted && (about.arm ? (fits.mainRam ?? fits.ram) > (wanted.mainRam ?? wanted.ram) : about.small !== isSmallWch(wanted))) throw new Error(`This program was built for ${oneOf(fits)}, not for the ${wanted.name} of this circuit.`);
  return { chip: wanted ?? fits, kind: 'elf', bytes: elf };
}
