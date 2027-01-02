// Tests for Wave 2 chips (ESP8266, STM32F407VE, RP2040, nRF52840, CH32V003J4) and RP2040 UF2 extraction.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CHIPS, ESP8266, chipCalled, pinCalled, wireOf } from '../src/chips.js';
import { UF2_FLAG_FAMILY_ID, UF2_FLAG_NOT_MAIN_FLASH, UF2_MAGIC0, UF2_MAGIC1, UF2_MAGIC_END, UF2_RP2040_FAMILY, isUf2, programFor, readUf2 } from '../src/firmware.js';
import { aboutElf } from '../src/image.js';
import { ESP8266_BOOT_NOTES, chipIn } from '../src/kicad-chip.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';

const chip = (id) => CHIPS.find((c) => c.id === id);
const part = (ref, value, footprint, pads) => `(footprint "lib:${footprint}" (layer "F.Cu") (at 0 0) (property "Reference" "${ref}") (property "Value" "${value}")
  ${Object.entries(pads).map(([n, net]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") ${[net].flat()[0] ? `(net "${[net].flat()[0]}")` : ''} ${Array.isArray(net) ? `(pinfunction "${net[1]}")` : ''})`).join('\n')})`;
const board = (...parts) => readBoard(`(kicad_pcb (version 20260206) ${parts.join('\n')})`);
function pinsOf(chipPart) {
  const nets = [...new Set(board(chipPart).parts[0].pads.map((p) => p.net))].filter((n) => n && n !== 'GND' && !n.startsWith('unconnected-'));
  const { text } = circuitFromBoard(board(chipPart, ...nets.map((net, i) => part(`R${i + 1}`, '1k', 'R', { 1: net, 2: 'GND' }))));
  return Object.fromEntries([...text.matchAll(/^\* pin (\S+) = (\S+)$/gm)].map(([, pin, net]) => [pin, net]));
}
const numbered = (value, footprint, n, supply, ground) => part('U1', value, footprint, Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 1, ground.includes(i + 1) ? 'GND' : supply.includes(i + 1) ? '+3V3' : `P${i + 1}`])));

function makeUf2Block({ addr, data, flags = 0, blockNo = 0, numBlocks = 1, familyId = UF2_RP2040_FAMILY }) {
  const block = new Uint8Array(512);
  const view = new DataView(block.buffer);
  view.setUint32(0, UF2_MAGIC0, true);
  view.setUint32(4, UF2_MAGIC1, true);
  view.setUint32(8, flags | (familyId !== null ? UF2_FLAG_FAMILY_ID : 0), true);
  view.setUint32(12, addr, true);
  view.setUint32(16, data.length, true);
  view.setUint32(20, blockNo, true);
  view.setUint32(24, numBlocks, true);
  if (familyId !== null) view.setUint32(28, familyId, true);
  block.set(data, 32);
  view.setUint32(508, UF2_MAGIC_END, true);
  return block;
}

function concatBytes(...chunks) {
  const out = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
  let offset = 0;
  for (const c of chunks) { out.set(c, offset); offset += c.length; }
  return out;
}

test('exact YAML files exist under configs/chips for all 5 new chips', () => {
  for (const [id, expectedFile] of [
    ['esp8266', 'esp8266'],
    ['stm32f407ve', 'stm32f407ve'],
    ['rp2040', 'rp2040'],
    ['nrf52840', 'nrf52840'],
    ['ch32v003j4', 'ch32v003j4m6'],
  ]) {
    const c = chip(id);
    assert.ok(c, `missing chip ${id}`);
    assert.equal(c.file, expectedFile);
    assert.equal(existsSync(new URL(`../../configs/chips/${c.file}.yaml`, import.meta.url)), true, c.file);
  }
});

test('chip recognition and metadata for all 5 chips', () => {
  for (const [label, id] of [
    ['ESP8266EX', 'esp8266'],
    ['ESP-12E', 'esp8266'],
    ['ESP-12F', 'esp8266'],
    ['ESP-07', 'esp8266'],
    ['STM32F407VET6', 'stm32f407ve'],
    ['RP2040', 'rp2040'],
    ['nRF52840-QIAA', 'nrf52840'],
    ['CH32V003J4M6', 'ch32v003j4'],
  ]) {
    assert.equal(chipCalled(label)?.id, id, label);
    assert.equal(chipIn(board(part('U1', label, 'x', { 1: 'GND' })).parts[0])?.id, id, `chipIn ${label}`);
  }
  // Must stay distinct from non-supported STM32F407VG.
  assert.equal(chipCalled('STM32F407VG'), undefined);
  assert.equal(chip('stm32f407ve').ram, 192 * 1024);
  assert.equal(chip('stm32f407ve').mainRam, 128 * 1024);
  assert.equal(chip('rp2040').ram, 264 * 1024);
  assert.equal(chip('nrf52840').ram, 256 * 1024);
  assert.equal(ESP8266.adcMaxVolts, 1.0);
  assert.match(ESP8266_BOOT_NOTES[0], /flash boot/i);
  assert.match(ESP8266_BOOT_NOTES[2], /HIGH/i);
  assert.match(ESP8266_BOOT_NOTES[15], /LOW/i);
  assert.match(ESP8266_BOOT_NOTES.A0, /0–1 V/);
});

test('ESP8266 ESP-12E/12F and ESP-07 module pad matching plus named pins and A0 ADC', () => {
  const esp12 = numbered('ESP-12E', 'ESP-12E', 22, [8], [15]);
  const pins12 = pinsOf(esp12);
  assert.equal(pins12['3V3'], '+3V3');
  assert.equal(pins12.A0, 'P2');
  assert.equal(pins12.GPIO16, 'P4');
  assert.equal(pins12.GPIO15, 'P16');
  assert.equal(pins12.GPIO2, 'P17');
  assert.equal(pins12.GPIO0, 'P18');
  assert.equal(pins12.GPIO4, 'P19');
  assert.equal(pins12.GPIO5, 'P20');
  assert.equal(pins12.GPIO3, 'P21');
  assert.equal(pins12.GPIO1, 'P22');

  const esp07 = numbered('ESP-07', 'ESP-07', 16, [8], [9]);
  const pins07 = pinsOf(esp07);
  assert.equal(pins07['3V3'], '+3V3');
  assert.equal(pins07.A0, 'P2');
  assert.equal(pins07.GPIO15, 'P10');
  assert.equal(pins07.GPIO2, 'P11');
  assert.equal(pins07.GPIO0, 'P12');
  assert.equal(pins07.GPIO1, 'P16');

  const named = part('U1', 'ESP8266EX', 'QFN-32', {
    1: ['+3V3', 'VDD'], 2: ['GND', 'GND'], 3: ['A', 'TOUT'], 4: ['B', 'U0TXD'], 5: ['C', 'U0RXD'], 6: ['D', 'XPD_DCDC'], 7: ['E', 'MTDO'],
  });
  assert.deepEqual(pinsOf(named), { '3V3': '+3V3', A0: 'A', GPIO1: 'B', GPIO3: 'C', GPIO16: 'D', GPIO15: 'E' });
});

test('pin matching and wireOf for STM32F407VE, RP2040, nRF52840 P0/P1, and CH32V003J4M6 SOP-8', () => {
  const f407 = part('U1', 'STM32F407VET6', 'LQFP-100', { 1: ['+3V3', 'VDD'], 2: ['GND', 'VSS'], 3: ['A', 'PA5'], 4: ['B', 'PE15'], 5: ['C', 'PC5'] });
  assert.deepEqual(pinsOf(f407), { '3V3': '+3V3', PA5: 'A', PE15: 'B', PC5: 'C' });

  const rp = part('U1', 'RP2040', 'QFN-56', { 1: ['+3V3', 'IOVDD'], 2: ['GND', 'GND'], 3: ['A', 'GPIO0'], 4: ['B', 'GP25'], 5: ['C', 'GP29'] });
  assert.deepEqual(pinsOf(rp), { '3V3': '+3V3', GP0: 'A', GP25: 'B', GP29: 'C' });
  assert.deepEqual(wireOf('GP25'), { kind: 'gpio', peripheral: 'sio', pin: 25 });
  assert.equal(pinCalled(chip('rp2040'), 'GPIO26'), 'GP26');
  assert.equal(pinCalled(chip('rp2040'), 'GP30'), undefined);

  const nrf = part('U1', 'nRF52840', 'AQFN-73', { 1: ['+3V3', 'VDD'], 2: ['GND', 'VSS'], 3: ['A', 'P0.02'], 4: ['B', 'P0_28'], 5: ['C', 'P1.15'] });
  assert.deepEqual(pinsOf(nrf), { '3V3': '+3V3', 'P0.02': 'A', 'P0.28': 'B', 'P1.15': 'C' });
  assert.deepEqual(wireOf('P0.02'), { kind: 'gpio', peripheral: 'gpio0', pin: 2 });
  assert.deepEqual(wireOf('P1.15'), { kind: 'gpio', peripheral: 'gpio1', pin: 15 });
  assert.equal(pinCalled(chip('nrf52840'), 'P1.16'), undefined);

  const ch32j = part('U1', 'CH32V003J4M6', 'SOP-8', { 1: ['A', 'PA1'], 2: ['GND', 'VSS'], 3: ['B', 'PA2'], 4: ['+3V3', 'VDD'], 5: ['C', 'PC1'], 6: ['D', 'PC2'], 7: ['E', 'PC4'], 8: ['F', 'PD1'] });
  assert.deepEqual(pinsOf(ch32j), { PA1: 'A', PA2: 'B', '3V3': '+3V3', PC1: 'C', PC2: 'D', PC4: 'E', PD1: 'F' });
  assert.equal(pinCalled(chip('ch32v003j4'), 'PC0'), undefined, 'not bonded on SOP-8');
  assert.equal(pinCalled(chip('ch32v003j4'), 'PD7'), undefined, 'not bonded on SOP-8');
});

test('UF2 parser and programFor extraction for RP2040', () => {
  const boot2 = new Uint8Array(256).fill(0xaa);
  const vectors = new Uint8Array(256);
  const vecView = new DataView(vectors.buffer);
  vecView.setUint32(0, 0x20042000, true); // top of 264 KB SRAM
  vecView.setUint32(4, 0x100001c1, true); // Thumb reset handler

  const uf2 = concatBytes(
    makeUf2Block({ addr: 0x10000000, data: boot2, blockNo: 0, numBlocks: 4 }),
    makeUf2Block({ addr: 0x10000100, data: vectors, blockNo: 1, numBlocks: 4 }),
    makeUf2Block({ addr: 0xdead0000, data: new Uint8Array(16).fill(0xff), flags: UF2_FLAG_NOT_MAIN_FLASH, blockNo: 2, numBlocks: 4 }),
    makeUf2Block({ addr: 0x08000000, data: new Uint8Array(16).fill(0x55), blockNo: 3, numBlocks: 4, familyId: 0x57755a57 }),
  );
  assert.equal(isUf2(uf2), true);
  assert.equal(isUf2(new Uint8Array(512)), false);

  const parsed = readUf2(uf2, { familyId: UF2_RP2040_FAMILY });
  assert.equal(parsed.pieces.length, 1);
  assert.equal(parsed.pieces[0].at, 0x10000000);
  assert.equal(parsed.pieces[0].bytes.length, 512);

  const result = programFor(uf2);
  assert.equal(result.chip.id, 'rp2040');
  assert.equal(result.kind, 'elf');
  const info = aboutElf(result.bytes);
  assert.equal(info.arm, true);
  assert.equal(info.first, 0x10000000);
  assert.equal(new DataView(result.bytes.buffer, result.bytes.byteOffset).getUint32(24, true), 0x100001c1);

  assert.throws(() => programFor(uf2, chip('stm32f103c8')), /UF2 program is for the RP2040/);
  const otherFamily = makeUf2Block({ addr: 0x08000000, data: new Uint8Array(16), familyId: 0x57755a57 });
  assert.throws(() => programFor(otherFamily), /not for an RP2040/);

  const corrupt = uf2.slice();
  corrupt[512] = 0;
  assert.throws(() => readUf2(corrupt), /Block 2.*damaged/);
});

test('programFor handles CH32V003J4 and ESP8266 cleanly', () => {
  const smallWch = new Uint8Array(readFileSync(new URL('../../tests/fixtures/ch32v003f4p6-blink.elf', import.meta.url)));
  assert.equal(programFor(smallWch, chip('ch32v003j4')).chip.id, 'ch32v003j4');

  const espBin = new Uint8Array(16);
  espBin[0] = 0xe9;
  assert.deepEqual([programFor(espBin, ESP8266).chip.id, programFor(espBin, ESP8266).kind], ['esp8266', 'flash']);
  assert.throws(() => programFor(new Uint8Array([1, 2, 3, 4]), ESP8266), /not an ESP8266 program/);
});

test('Wave 3 MCU chips: STM32F105RB, ATtiny402, and ATtiny816 descriptors, recognition, and pads', () => {
  for (const [id, expectedFile] of [
    ['stm32f105rb', 'stm32f105rb'],
    ['attiny402', 'attiny402'],
    ['attiny816', 'attiny816'],
  ]) {
    const c = chip(id);
    assert.ok(c, `missing chip ${id}`);
    assert.equal(c.file, expectedFile);
    assert.equal(existsSync(new URL(`../../configs/chips/${c.file}.yaml`, import.meta.url)), true, c.file);
  }

  for (const [label, id] of [
    ['STM32F105RBT6', 'stm32f105rb'],
    ['ATtiny402-SSNR', 'attiny402'],
    ['ATTINY402', 'attiny402'],
    ['ATtiny816-SNR', 'attiny816'],
    ['ATtiny 816', 'attiny816'],
  ]) {
    assert.equal(chipCalled(label)?.id, id, label);
    assert.equal(chipIn(board(part('U1', label, 'x', { 1: 'GND' })).parts[0])?.id, id, `chipIn ${label}`);
  }
  assert.equal(chipCalled('ATtiny4020'), undefined);
  assert.equal(chipCalled('ATtiny8160'), undefined);

  assert.equal(chip('stm32f105rb').ram, 64 * 1024);
  assert.equal(chip('stm32f105rb').pins.length, 51);
  assert.equal(chip('stm32f105rb').adc.length, 16);
  assert.equal(chip('attiny402').ram, 256);
  assert.equal(chip('attiny816').ram, 512);

  const f105 = part('U1', 'STM32F105RBT6', 'LQFP-64', { 1: ['+3V3', 'VDD'], 2: ['GND', 'VSS'], 3: ['A', 'PA0'], 4: ['B', 'PB11'], 5: ['C', 'PC15'], 6: ['D', 'PD2'] });
  assert.deepEqual(pinsOf(f105), { '3V3': '+3V3', PA0: 'A', PB11: 'B', PC15: 'C', PD2: 'D' });

  const t402 = numbered('ATtiny402', 'SOIC-8', 8, [1], [8]);
  assert.deepEqual(pinsOf(t402), { '3V3': '+3V3', PA6: 'P2', PA7: 'P3', PA1: 'P4', PA2: 'P5', PA0: 'P6', PA3: 'P7' });
  assert.equal(pinCalled(chip('attiny402'), 'PA4'), undefined, 'not bonded on SOIC-8');
  assert.equal(pinCalled(chip('attiny402'), 'PA5'), undefined, 'not bonded on SOIC-8');

  const t816 = numbered('ATtiny816', 'SOIC-20', 20, [1], [20]);
  const pins816 = pinsOf(t816);
  assert.equal(pins816['3V3'], '+3V3');
  assert.equal(pins816.PA4, 'P2');
  assert.equal(pins816.PB5, 'P6');
  assert.equal(pins816.PB0, 'P11');
  assert.equal(pins816.PC0, 'P12');
  assert.equal(pins816.PC3, 'P15');
  assert.equal(pins816.PA0, 'P19');
  assert.equal(pinCalled(chip('attiny816'), 'PC4'), undefined, 'not bonded on SOIC-20');
  assert.deepEqual(wireOf('PB5'), { kind: 'gpio', peripheral: 'gpiob', pin: 5 });
});
