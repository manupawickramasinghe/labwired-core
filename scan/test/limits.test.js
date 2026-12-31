// The parts of small circuits against their limits, over a whole run without a program. Needs the simulator.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { limitChecks } from '../limits.js';

const skip = !existsSync(new URL('../../viewer/public/engine/labwired_wasm_bg.wasm', import.meta.url)) && 'the simulator is not here: run "npm run fetch-engine" in viewer';
/** 'Q1 AO3400A SOT-23: 1/G=GATE 2=GND' for each part */
const board = (text) => `(kicad_pcb (version 20260206) (layers (0 "F.Cu" signal) (2 "B.Cu" signal)) ${text.trim().split('\n').map((line, i) => {
  const [head, pads] = line.trim().split(': ');
  const [ref, value, print = 'x'] = head.split(' ');
  return `(footprint "x:${print}" (layer "F.Cu") (at ${i * 10} 0) (property "Reference" "${ref}") (property "Value" "${value.replaceAll('_', ' ')}") ${pads.split(' ').map((p, k) => { const [, number, name, net] = /^([^/=]+)(?:\/([^=]+))?=(.+)$/.exec(p); return `(pad "${number}" smd rect (at ${k * 2} 0) (size 1 1) (layers "F.Cu") (net "${net}")${name ? ` (pinfunction "${name}")` : ''})`; }).join(' ')})`;
}).join('\n')})`;
const look = (text, settings = {}) => limitChecks(board(text), { loads: [], ...settings });
const rules = (r) => r.findings.map((f) => `${f.result} ${f.rule} ${f.parts.join()}`);
const gaps = (r) => r.notChecked.filter((n) => n.important).map((n) => n.why).join(' ');

const RELAY = `J1 5V_IN PinHeader: 1/Pin_1=+5V 2/Pin_2=GND
U1 ESP32-C3-WROOM-02 x: 1/3V3=+3V3 9/GND=GND 5/IO5=DRIVE
R1 1k R_0603: 1=DRIVE 2=GATE
R2 10k R_0603: 1=GATE 2=GND
Q1 AO3400A SOT-23: 1=GATE 2=GND 3=COIL
K1 SRD-05VDC-SL-C Relay_SRD: 1/COM=A 2/A1=+5V 3/NO=B 4/NC=C 5/A2=COIL
D1 1N4148W D_SOD-123: 1/K=+5V 2/A=COIL`;
const without = (text, ref) => text.split('\n').filter((l) => !l.startsWith(`${ref} `)).join('\n');

test('a relay with its diode stays within every limit, and says what was switched', { skip }, async () => {
  const r = await look(RELAY);
  assert.deepEqual([rules(r), gaps(r)], [[], '']);
  assert.match(r.assumptions.join(), /DRIVE/);
  assert.ok(r.checked.some((c) => c.ref === 'Q1' && c.what === 'drain to source' && c.limit === 30), JSON.stringify(r.checked));
});

test('without the diode the transistor gets far too much, and the moment is named', { skip }, async () => {
  const r = await look(without(RELAY, 'D1'));
  assert.deepEqual(rules(r), ['fail limits/voltage Q1']);
  const [f] = r.findings;
  assert.match(f.found, /\d{3}\.\d V drain to source/);
  assert.match(f.found, /DRIVE switches off/);
  assert.match(f.limit, /^30(\.0+)? V$/);
  assert.match(f.basis, /AO3400A datasheet/);
});

test('a resistor with too much power, by hand', { skip }, async () => {
  // 5 V over 100 ohm are 0.25 W, and a size 0603 may take 0.1 W
  const r = await look('J1 5V_IN PinHeader: 1/Pin_1=+5V 2/Pin_2=GND\nR1 100 R_0603_1608Metric: 1=+5V 2=GND');
  assert.deepEqual(rules(r), ['fail limits/power R1']);
  assert.match(r.findings[0].found, /250\.0 mW of power/);
  // 250 ohm: 0.1 W is as much as it may. 330 ohm: 76 mW is more than half, so there is little left
  assert.deepEqual(rules(await look('J1 5V_IN PinHeader: 1/Pin_1=+5V 2/Pin_2=GND\nR1 330 R_0603_1608Metric: 1=+5V 2=GND')), ['warning limits/margin R1']);
  assert.deepEqual(rules(await look('J1 5V_IN PinHeader: 1/Pin_1=+5V 2/Pin_2=GND\nR1 1k R_0603_1608Metric: 1=+5V 2=GND')), []);
});

test('a capacitor whose value says too few volts', { skip }, async () => {
  const cap = (value) => look(`J1 12V_IN PinHeader: 1/Pin_1=+12V 2/Pin_2=GND\nC1 ${value} C_0805: 1=+12V 2=GND\nR1 10k R_0603_1608Metric: 1=+12V 2=GND`);
  assert.deepEqual(rules(await cap('10u_10V')), ['fail limits/voltage C1']);
  assert.deepEqual(rules(await cap('10u_25V')), []);
  assert.ok((await cap('10u')).notChecked.some((n) => /C1/.test(n.why)));
});

test('a transistor whose gate gets next to nothing never switches', { skip }, async () => {
  const r = await look(RELAY.replace('R1 1k', 'R1 1M'));
  assert.deepEqual(rules(r), ['fail limits/never-switches Q1']);
  assert.deepEqual(r.findings[0].nets, ['DRIVE', 'GATE']);
});

test('5 V on the supply of the chip', { skip }, async () => {
  const r = await look(`${RELAY}\nU3 AMS1117-5.0 SOT-223: 1/GND=GND 2/VO=+3V3 3/VI=+5V`);
  assert.ok(rules(r).includes('fail limits/voltage U1'), JSON.stringify(rules(r)));
});

test('what never got a voltage or a signal is not checked', { skip }, async () => {
  // no name and no plug says how many volts
  const dead = await look(RELAY.replaceAll('+5V', 'VMOTOR').replace('5V_IN', 'POWER'));
  assert.match(gaps(dead), /VMOTOR/);
  // nothing here is known to switch the gate
  const idle = await look(without(RELAY, 'U1'));
  assert.match(gaps(idle), /Q1/);
});

const SENSE = `J1 5V_IN PinHeader: 1/Pin_1=+5V 2/Pin_2=GND
U1 ESP32-C3-WROOM-02 x: 1/3V3=+3V3 9/GND=GND 3/IO4=READ
U3 AMS1117-3.3 SOT-223: 1/GND=GND 2/VO=+3V3 3/VI=+5V
R3 10k R_0603: 1=+5V 2=IN
R4 10k R_0603: 1=IN 2=GND
U7 MCP6001 SOT-23-5: 1/OUT=OUT 2/VSS=GND 3/IN+=IN 4/IN-=OUT 5/VDD=+5V
R1 10k R_0603: 1=OUT 2=READ
R2 10k R_0603: 1=READ 2=GND`;
test('a measuring pin that gets more than its converter can read', { skip }, async () => {
  // 2.5 V from the amplifier, halved
  assert.deepEqual(rules(await look(SENSE)), []);
  // without R2 it gets 2.5 V. With 6k8 and 10k at the input the amplifier gives 2.98 V
  const r = await look(without(SENSE, 'R2').replace('R3 10k', 'R3 6k8'));
  assert.deepEqual(rules(r), ['fail limits/converter-range U1']);
  assert.match(r.findings[0].basis, /Table 5-6/);
  assert.match(r.findings[0].limit, /^2\.5 V$/);
});

test('an amplifier that runs into its supply cuts off what it should measure', { skip }, async () => {
  // gain 1 + 90k / 10k = 10 of 0.24 V is 2.4 V. Of 1 V it would be 10 V
  const amp = (top) => `J1 5V_IN PinHeader: 1/Pin_1=+5V 2/Pin_2=GND\nR3 ${top} R_0603: 1=+5V 2=IN\nR4 5k R_0603: 1=IN 2=GND\nU7 MCP6001 SOT-23-5: 1/OUT=OUT 2/VSS=GND 3/IN+=IN 4/IN-=FB 5/VDD=+5V\nR5 90k R_0603: 1=OUT 2=FB\nR6 10k R_0603: 1=FB 2=GND`;
  assert.deepEqual(rules(await look(amp('100k'))), []);
  assert.deepEqual(rules(await look(amp('20k'))), ['fail limits/cut-off U7']);
  // without feedback it is a comparator, and that is what those do
  assert.deepEqual(rules(await look(amp('20k').replace('R5 90k R_0603: 1=OUT', 'R5 90k R_0603: 1=+5V'))), []);
});
