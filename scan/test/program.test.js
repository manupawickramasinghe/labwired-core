// The program of a board on its own board. The example blinks GPIO8.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { programChecks, troubleIn } from '../program.js';

const skip = !existsSync(new URL('../../viewer/public/engine/labwired_wasm_bg.wasm', import.meta.url)) && 'the simulator is not here: run "npm run fetch-engine" in viewer';
const BLINK = fileURLToPath(new URL('../../examples/esp32c3-blinky/firmware/esp32c3_blinky.elf', import.meta.url));
const folder = mkdtempSync(join(tmpdir(), 'boardscan-program-'));
after(() => rmSync(folder, { recursive: true, force: true }));
const board = (text) => {
  const pcb = `(kicad_pcb (version 20260206) (layers (0 "F.Cu" signal) (2 "B.Cu" signal)) ${text.trim().split('\n').map((line, i) => {
    const [head, pads] = line.trim().split(': ');
    const [ref, value, print = 'x'] = head.split(' ');
    return `(footprint "x:${print}" (layer "F.Cu") (at ${i * 10} 0) (property "Reference" "${ref}") (property "Value" "${value.replaceAll('_', ' ')}") ${pads.split(' ').map((p, k) => { const [, number, name, net] = /^([^/=]+)(?:\/([^=]+))?=(.+)$/.exec(p); return `(pad "${number}" smd rect (at ${k * 2} 0) (size 1 1) (layers "F.Cu") (net "${net}")${name ? ` (pinfunction "${name}")` : ''})`; }).join(' ')})`;
  }).join('\n')})`;
  const path = join(folder, 'b.kicad_pcb');
  writeFileSync(path, pcb);
  return [path, pcb];
};
const look = (text, firmware = BLINK) => { const [path, pcb] = board(text); return programChecks(path, pcb, { firmware, loads: [], wanted: 60 }); };
const rules = (r) => r.findings.map((f) => `${f.result} ${f.rule} ${f.parts.join()}`);
const CHIP = 'U1 ESP32-C3-WROOM-02 x: 1/3V3=+3V3 9/GND=GND';

test('without a program that is said, and it is important', async () => {
  const r = await look(`${CHIP} 7/IO8=LED\nR1 330 R_0603: 1=LED 2=A\nD1 LED LED_0603: 1/K=GND 2/A=A`, null);
  assert.deepEqual([r.findings, r.notChecked.map((n) => [n.check, n.important])], [[], [['firmware', true]]]);
});

test('a program that drives the LED of its board', { skip }, async () => {
  const r = await look(`${CHIP} 7/IO8=LED\nR1 330 R_0603: 1=LED 2=A\nD1 LED LED_0603: 1/K=GND 2/A=A`);
  assert.deepEqual([rules(r), r.notChecked.filter((n) => n.important)], [[], []]);
  assert.match(r.assumptions.join(), /ran for \d+ ms/);
});

test('a program for other pins: the LED is on one that it never drives', { skip }, async () => {
  assert.deepEqual(rules(await look(`${CHIP} 5/IO5=LED\nR1 330 R_0603: 1=LED 2=A\nD1 LED LED_0603: 1/K=GND 2/A=A`)), ['warning program/pin-not-driven D1,U1']);
});

test('a program that drives the pin of a button', { skip }, async () => {
  const r = await look(`${CHIP} 7/IO8=BTN\nR1 10k R_0603: 1=BTN 2=+3V3\nSW1 PUSH SW: 1=BTN 2=GND`);
  assert.deepEqual(rules(r), ['fail program/drives-a-button SW1,U1']);
  assert.deepEqual(r.findings[0].nets, ['BTN']);
});

test('what a program prints when it is in trouble', () => {
  assert.equal(troubleIn('I (229) main_task: Started on CPU0\nESP-ROM:esp32c3'), null);
  assert.match(troubleIn("Guru Meditation Error: Core  0 panic'ed (Load access fault)"), /Guru Meditation/);
  assert.match(troubleIn('abort() was called at PC 0x42001234 on core 0'), /abort/);
  assert.match(troubleIn('ESP-ROM:esp32c3-api1\nx\nESP-ROM:esp32c3-api1\ny\nESP-ROM:esp32c3-api1'), /started 3 times/);
});

test('a file that is no program is not checked, with the reason', { skip }, async () => {
  const bad = join(folder, 'bad.bin');
  writeFileSync(bad, readFileSync(import.meta.filename));
  const r = await look(`${CHIP} 7/IO8=LED\nR1 330 R_0603: 1=LED 2=A\nD1 LED LED_0603: 1/K=GND 2/A=A`, bad);
  assert.deepEqual([r.findings, r.notChecked[0].check, r.notChecked[0].important], [[], 'firmware', true]);
});
