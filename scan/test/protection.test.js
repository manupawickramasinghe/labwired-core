// Each rule on a small circuit: with its protection, without it, and where it cannot tell.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markedPads } from '../parts.js';
import { protectionChecks } from '../protection.js';

/** 'Q1 AO3400A SOT-23: 1=G1 2=GND 3=REL' or with names of the pins, '1/G=G1' */
const boardOf = (text) => ({
  title: '', parts: text.trim().split('\n').map((line) => {
    const [head, pads] = line.trim().split(': ');
    const [ref, value, footprint = 'x:y'] = head.split(' ');
    return { ref, value: value.replaceAll('_', ' '), footprint, side: 'front', at: [0, 0, 0], dnp: false, fields: {}, pads: pads.split(' ').map((p) => { const [, number, name, net] = /^([^/=]+)(?:\/([^=]+))?=(.+)$/.exec(p); return { number, name: name ?? null, net }; }) };
  }),
});
const look = (text, mains, marks) => protectionChecks(boardOf(text), { mains, marks });
const said = (r) => r.findings.map((f) => `${f.result} ${f.rule} ${f.parts.join()}`);
const gaps = (r) => r.notChecked.filter((n) => n.important && !/no microcontroller/.test(n.why)).map((n) => n.check);

const RELAY = `U1 ESP32-C3-WROOM-02 x: 1/3V3=+3V3 9/GND=GND 5/IO5=DRIVE
R1 1k R_0603: 1=DRIVE 2=GATE
R2 10k R_0603: 1=GATE 2=GND
Q1 AO3400A SOT-23: 1=GATE 2=GND 3=COIL
K1 SRD-05VDC-SL-C Relay: 1/COM=A 2/A1=+5V 3/NO=B 4/NC=C 5/A2=COIL
D1 1N4148W D_SOD-123: 1/K=+5V 2/A=COIL`;
const without = (text, ref) => text.split('\n').filter((l) => !l.startsWith(`${ref} `)).join('\n');

test('a relay: with its diode, without it, and with the diode turned round', () => {
  assert.deepEqual([said(look(RELAY)), gaps(look(RELAY))], [[], []]);
  assert.deepEqual(said(look(without(RELAY, 'D1'))), ['fail protection/coil-without-diode K1,Q1']);
  assert.deepEqual(said(look(RELAY.replace('1/K=+5V 2/A=COIL', '1/K=COIL 2/A=+5V'))), ['fail protection/coil-diode-backwards D1,K1,Q1']);
});

test('which end of a diode is which: from the names of its pins or the printed bar, never from the numbers', () => {
  const plain = RELAY.replace('1/K=+5V 2/A=COIL', '1=COIL 2=+5V');
  assert.deepEqual(said(look(plain, [], new Map([['D1', '2']]))), []);
  assert.deepEqual(said(look(plain, [], new Map([['D1', '1']]))), ['fail protection/coil-diode-backwards D1,K1,Q1']);
  assert.deepEqual([said(look(plain)), gaps(look(plain))], [[], ['protection/coil']]);
});

test('the printed bar is found in the drawing, whichever way the part lies', () => {
  const print = (ref, pads, lines) => `(footprint "x:D" (layer "F.Cu") (property "Reference" "${ref}") ${pads.map(([n, x, y]) => `(pad "${n}" smd rect (at ${x} ${y}))`).join(' ')} ${lines.map(([a, b, c, d]) => `(fp_line (start ${a} ${b}) (end ${c} ${d}) (layer "F.SilkS"))`).join(' ')})`;
  const [flat, sides] = [[['1', -1, 0], ['2', 1, 0]], [[-1, -0.7, 1, -0.7], [-1, 0.7, 1, 0.7]]];
  const marks = markedPads(`(kicad_pcb ${[
    print('D1', flat, [...sides, [0.35, -0.7, 0.35, 0.7]]), // between the pads, nearer to 2
    print('D2', flat, [...sides, [-1.7, -0.7, -1.7, 0.7]]), // outside, as KiCad draws it
    print('D3', [['1', 0, -1], ['2', 0, 1]], [[-0.7, -0.4, 0.7, -0.4]]),
    print('D4', flat, [...sides, [-1.7, -0.7, -1.7, 0.7], [1.7, -0.7, 1.7, 0.7]]), // a box
    print('D5', flat, sides),
  ].join(' ')})`);
  assert.deepEqual([...marks], [['D1', '2'], ['D2', '1'], ['D3', '1']]);
});

test('a relay and a transistor that the simulator does not know are read by the names of their pins', () => {
  const other = RELAY.replace('AO3400A SOT-23: 1=GATE 2=GND 3=COIL', 'XYZ123 T: 1/G=GATE 2/S=GND 3/D=COIL').replace('SRD-05VDC-SL-C', 'G5Q-1');
  assert.deepEqual([said(look(other)), gaps(look(other))], [[], []]);
  assert.deepEqual(said(look(without(other, 'D1'))), ['fail protection/coil-without-diode K1,Q1']);
  // without names: the coil is between a supply and the transistor. Without that transistor nobody can tell, and it says so
  const nameless = RELAY.replace('K1 SRD-05VDC-SL-C Relay: 1/COM=A 2/A1=+5V 3/NO=B 4/NC=C 5/A2=COIL', 'K1 G5Q-1 Relay: 1=A 2=+5V 3=B 4=C 5=COIL');
  assert.deepEqual(said(look(nameless)), []);
  assert.deepEqual(said(look(without(nameless, 'D1'))), ['fail protection/coil-without-diode K1,Q1']);
  assert.deepEqual([said(look(without(nameless, 'Q1'))), gaps(look(without(nameless, 'Q1')))], [[], ['protection/coil']]);
});

test('a relay on a part that may have its own diode is not checked', () => {
  const driver = `K1 G5Q-1 Relay: 1/A1=+5V 2/A2=OUT
U2 ULN2003A x: 1/1B=IN 16/1C=OUT 8/GND=GND 9/COM=+5V`;
  assert.deepEqual([said(look(driver)), gaps(look(driver))], [[], ['protection/coil']]);
});

test('a coil at a P-channel transistor needs its diode the other way: cathode at the coil', () => {
  const high = (diode) => `Q1 AO3401A SOT-23: 1/G=GATE 2/S=+12V 3/D=COIL
R2 10k R_0603: 1=GATE 2=+12V
K1 G5Q-1 Relay: 1/A1=COIL 2/A2=GND
${diode}`;
  assert.deepEqual(said(look(high('D1 1N4148 D_SOD-123: 1/K=COIL 2/A=GND'))), []);
  assert.deepEqual(said(look(high('D1 1N4148 D_SOD-123: 1/K=GND 2/A=COIL'))), ['fail protection/coil-diode-backwards D1,K1,Q1']);
});

test('a gate that nobody holds while the chip starts', () => {
  assert.deepEqual(said(look(without(RELAY, 'R2'))), ['fail protection/gate-floats Q1']);
  // on the other side of the series resistor is as good
  assert.deepEqual(said(look(RELAY.replace('R2 10k R_0603: 1=GATE', 'R2 10k R_0603: 1=DRIVE'))), []);
  // only a signal hangs on it
  const signal = look('U1 ESP32-C3-WROOM-02 x: 1/3V3=+3V3 9/GND=GND 5/IO5=GATE\nQ1 2N7002 SOT-23: 1/G=GATE 2/S=GND 3/D=SEL\nR1 10k x: 1=SEL 2=+3V3\nU2 HLW8012 x: 8/SEL=SEL');
  assert.deepEqual(said(signal), ['warning protection/gate-floats Q1']);
  // held by something that cannot be read: not checked
  const odd = look(`${without(RELAY, 'R2')}\nU9 ABC x: 1/OUT=GATE 2/GND=GND`);
  assert.deepEqual(said(odd), []);
  assert.match(odd.notChecked.find((n) => n.check === 'protection/gate').why, /U9/);
});

test('two transistors in one case: each gate counts', () => {
  const pair = (more) => look(`U1 ESP32-C3-WROOM-02 x: 1/3V3=+3V3 9/GND=GND 5/IO6=ONE 6/IO7=TWO\nQ2 2N7002DW SOT-363: 1/S=GND 2/G=ONE 3/D=A 4/S=GND 5/G=TWO 6/D=B\nR1 10k x: 1=ONE 2=GND${more}`);
  const r = pair('');
  assert.deepEqual([said(r), r.findings[0].nets], [['fail protection/gate-floats Q2'], ['TWO']]);
  assert.deepEqual(said(pair('\nR2 10k x: 1=TWO 2=GND')), []);
});

const BUTTON = `U1 ESP32-C3-WROOM-02 x: 1/3V3=+3V3 9/GND=GND 5/IO5=BTN
R1 1k R_0603: 1=BTN 2=WIRE
R2 10k R_0603: 1=BTN 2=+3V3
C1 100n C_0603: 1=BTN 2=GND
J1 BUTTON PinHeader: 1/Pin_1=WIRE 2/Pin_2=GND`;
test('an input for a button at a plug that nothing pulls up', () => {
  assert.deepEqual(said(look(BUTTON)), []);
  assert.deepEqual(said(look(without(BUTTON, 'R2'))), ['fail protection/input-floats U1']);
  // a pin at a plug with nothing else on it may be an output
  const bare = look(without(without(BUTTON, 'R2'), 'C1'));
  assert.deepEqual(said(bare), []);
  // a button on the board often uses the pull-up inside the chip, which only the program knows
  const own = look('U1 ESP32-C3-WROOM-02 x: 1/3V3=+3V3 9/GND=GND 5/IO5=BTN\nSW1 PUSH SW: 1=BTN 2=GND');
  assert.deepEqual(said(own), ['warning protection/input-floats SW1,U1']);
});

const MAINS = `J1 MAINS Terminal: 1=NEUTRAL 2=LINE
F1 1A Fuse: 1=LINE 2=LINE_F
U1 HLK-PM01 x: 1/AC1=LINE_F 2/AC2=NEUTRAL 3/-VO=GND 4/+VO=+5V
C1 100p_Y2 x: 1=LINE_F 2=SENSE
C2 27n x: 1=SENSE 2=GND
R1 10k R_0603: 1=SENSE 2=IN
U7 MCP6001 SOT-23-5: 1/OUT=OUT 2/VSS=GND 3/IN+=IN 4/IN-=OUT 5/VDD=+5V
D2 BAV199 SOT-23: 1/A=GND 2/K=+5V 3/COM=SENSE`;
test('a measuring input at mains needs a clamp', () => {
  assert.deepEqual([said(look(MAINS)), gaps(look(MAINS))], [[], []]);
  const bare = look(without(MAINS, 'D2'));
  assert.deepEqual(said(bare), ['fail protection/mains-input-without-clamp C1,U7']);
  assert.deepEqual(bare.findings[0].nets, ['SENSE']);
  // nets with other names count when the settings call them mains
  const renamed = without(MAINS, 'D2').replaceAll('LINE', 'X1').replaceAll('NEUTRAL', 'X2').replace('HLK-PM01', 'ABC');
  assert.deepEqual(said(look(renamed)).filter((s) => /clamp/.test(s)), []);
  assert.deepEqual(said(look(renamed, ['X1', 'X2'])).filter((s) => /clamp/.test(s)), ['fail protection/mains-input-without-clamp C1,U7']);
});

test('a metering chip behind a divider needs no clamp, and a ground at mains is said', () => {
  const meter = (more) => `J1 MAINS Terminal: 1=NEUTRAL 2=LINE\nR1 470k R: 1=LINE 2=MID\nR2 470k R: 1=MID 2=VP\nIC4 HLW8012 SOP8: 4/V2P=VP 5/GND=GND${more}`;
  assert.deepEqual(said(look(meter('\nR3 1k R: 1=VP 2=GND'))), []);
  assert.deepEqual(said(look(meter(''))), ['fail protection/mains-input-without-clamp IC4,R1']);
  const joined = look(meter('\nR3 1k R: 1=VP 2=GND\nR9 0R R: 1=GND 2=NEUTRAL'));
  assert.match(joined.assumptions.join(), /ground of this board is joined to mains through R9/);
});

test('a mains supply module without a fuse', () => {
  assert.deepEqual(said(look(without(MAINS, 'F1').replaceAll('LINE_F', 'LINE'))), ['fail protection/mains-without-fuse J1,U1']);
});

test('a regulator with less capacitance than its datasheet asks for', () => {
  const ldo = (c) => `U3 AMS1117-3.3 SOT-223: 1/GND=GND 2/VO=+3V3 3/VI=+5V\nC4 10u x: 1=+5V 2=GND\nC5 ${c} x: 1=+3V3 2=GND`;
  assert.deepEqual(said(look(ldo('22u'))), []);
  assert.deepEqual(said(look(ldo('22n'))), ['warning supply/output-capacitor U3']);
  assert.match(look(ldo('22n')).findings[0].basis, /AMS1117 datasheet/);
  assert.deepEqual(gaps(look(ldo('?'))), []);
});

test('USB data lines without a part against static electricity', () => {
  const usb = (more) => `J1 USB_C_Receptacle USB: A4/VBUS=VBUS A6/D+=DP A7/D-=DM A1/GND=GND\nU1 ESP32-C3-WROOM-02 x: 1/3V3=+3V3 9/GND=GND 13/IO18=DM 14/IO19=DP${more}`;
  assert.deepEqual(said(look(usb(''))), ['warning protection/usb-without-esd J1']);
  assert.deepEqual(said(look(usb('\nU5 USBLC6-2SC6 SOT-23-6: 1/I/O1=DP 3/I/O2=DM 2/GND=GND 5/VBUS=VBUS'))), []);
});

test('a pin of the chip on the output for a load of 24 V', () => {
  const valve = `U1 ESP32-C3-WROOM-02 x: 1/3V3=+3V3 9/GND=GND 5/IO5=DRIVE 6/IO4=OUT
R2 10k R_0603: 1=DRIVE 2=GND
Q1 STN3NF06 x: 1/G_1=DRIVE 2/D_2=OUT 3/S_3=GND
D4 1N4148 x: 1/K=+24V 2/A=OUT`;
  assert.deepEqual(said(look(valve)), ['fail protection/pin-on-load D4,Q1,U1']);
  assert.deepEqual(said(look(valve.replace(' 6/IO4=OUT', ''))), []);
  assert.deepEqual(said(look(valve.replace('+24V', '+5V'))), []);
});

test('BT1 can be a button', () => {
  assert.deepEqual(said(look('U1 ESP32-C3-WROOM-02 x: 1/3V3=+3V3 9/GND=GND 5/IO5=BTN\nBT1 SW_PUSH my:Tactile-6x6: 1=BTN 2=GND')), ['warning protection/input-floats BT1,U1']);
});

test('what it does not look for is said', () => {
  assert.ok(look(MAINS).notChecked.some((n) => n.important && /no microcontroller/.test(n.why)));
  assert.match(look(RELAY).notChecked.find((n) => n.check === 'protection/others').why, /polarity/);
});
