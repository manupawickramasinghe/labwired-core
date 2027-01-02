import assert from 'node:assert/strict';
import { test } from 'node:test';
import { circuitFromBoard, readValue } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { readCircuit } from '../src/circuit.js';

/** pads: { 1: 'GND', 2: ['OUT', 'its name'] } */
const part = (ref, value, footprint, pads, more = '') => `(footprint "lib:${footprint}" (layer "F.Cu") (at 10 20 90)
  (property "Reference" "${ref}" (at 0 0)) (property "Value" "${value}" (at 0 0)) ${more}
  ${Object.entries(pads).map(([n, net]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") ${[net].flat()[0] ? `(net "${[net].flat()[0]}")` : ''} ${Array.isArray(net) ? `(pinfunction "${net[1]}")` : ''})`).join('\n')})`;
const board = (...parts) => readBoard(`(kicad_pcb (version 20260206) (title_block (title "Test")) ${parts.join('\n')})`);
const chip = (pads = {}, more) => part('U1', 'ESP32-C3 SuperMini', 'module', { 2: 'GND', 3: '+3V3', 6: 'unconnected-(U1-IO2-Pad6)', 9: 'unconnected-(U1-IO5-Pad9)', 14: 'RELAY', ...pads }, more);
const from = (...parts) => circuitFromBoard(board(...parts));
const lines = (text) => text.split('\n').filter((l) => !l.startsWith('*'));

test('parts, fields and pins, as KiCad 10 and KiCad 6 write them', () => {
  const [now] = board(part('R1', '10k', 'R_0603', { 1: 'A', 2: ['B', 'IN+'], 3: '' }, '(attr smd dnp) (property "Fit with" "all")')).parts;
  assert.deepEqual(now, {
    ref: 'R1', value: '10k', footprint: 'lib:R_0603', side: 'front', at: [10, 20, 90], dnp: true, fields: { 'Fit with': 'all' },
    pads: [{ number: '1', name: null, net: 'A' }, { number: '2', name: 'IN+', net: 'B' }, { number: '3', name: null, net: null }],
  });
  const old = readBoard('(kicad_pcb (version 20211014) (net 0 "") (net 3 "GND") (footprint "a:b" (layer "B.Cu") (at 1 2) (fp_text reference "C1" (at 0 0)) (fp_text value "1u" (at 0 0)) (property "MPN" "X") (pad "1" smd rect (at 0 0) (net 3 "GND")) (pad "" np_thru_hole circle (at 1 1))))').parts[0];
  assert.deepEqual([old.ref, old.value, old.side, old.at, old.fields, old.pads], ['C1', '1u', 'back', [1, 2, 0], { MPN: 'X' }, [{ number: '1', name: null, net: 'GND' }]]);
});

test('a pad number that is there twice counts once, and may not have two nets', () => {
  const twice = (net) => `(kicad_pcb (footprint "a:b" (property "Reference" "J1") (pad "1" smd rect (net "GND")) (pad "1" smd rect (net "${net}"))))`;
  assert.equal(readBoard(twice('GND')).parts[0].pads.length, 1);
  assert.throws(() => readBoard(twice('VCC')), /J1 has two pads with the number 1 on different nets: GND and VCC/);
  // KiCad's own names for unused pads differ, and a pad in use wins over one that is not
  const spare = (a, b) => readBoard(`(kicad_pcb (footprint "a:b" (property "Reference" "U2") (pad "1" smd rect (net "${a}")) (pad "1" smd rect (net "${b}"))))`).parts[0].pads.map((p) => p.net);
  const [one, two] = ['unconnected-(U2-D0-Pad1)', 'unconnected-(U2-D0-Pad1)_1'];
  assert.equal(spare(one, two).length, 1);
  assert.deepEqual([spare(one, 'SDA'), spare('SDA', two), spare('SDA', '')], [['SDA'], ['SDA'], ['SDA']]);
});

test('another kind of file, or half a file, says what to open', () => {
  assert.throws(() => readBoard('(kicad_sch (version 1))'), /schematic.*\.kicad_pcb/);
  for (const text of ['', 'hello', '(kicad_pcb (version 1)', '(module x)']) assert.throws(() => readBoard(text), /not a whole KiCad board/);
  const old = (version, part) => `(kicad_pcb (version ${version}) (host pcbnew "(5.1.9)") (${part} "a:b" (layer F.Cu) (at 1 2) (fp_text reference U1 (at 0 0))))`;
  assert.throws(() => readBoard(old(20171130, 'module')), /saved by KiCad 5 or older.*6 or later/);
  assert.equal(readBoard(old(20210606, 'footprint')).parts[0].ref, 'U1'); // a test version of KiCad 6 can be read
});

test('values are read as people write them on a schematic', () => {
  for (const [text, value] of [['10k', 1e4], ['4k7', 4700], ['4R7', 4.7], ['0R', 0], ['4.7M', 4.7e6], ['2M2', 2.2e6], ['100n C0G', 1e-7], ['47u 10V', 4.7e-5], ['100p Y2', 1e-10], ['4u7', 4.7e-6], ['0.1uF', 1e-7], ['10 µF', 1e-5], ['1 kΩ', 1000], ['220 ohm', 220], ['1,5k', 1500], ['100', 100], ['100n/50V', 1e-7], ['10m', 0.01], ['600R@100MHz', 600]]) assert.equal(readValue(text), value, text);
  for (const [text, value] of [['0.1uf', 1e-7], ['4.7uf/25V', 4.7e-6], ['10UF', 1e-5], ['9.9U', 9.9e-6], ['100N', 1e-7], ['22PF', 2.2e-11], ['4U7', 4.7e-6], ['10uh', 1e-5], ['4.7mH', 4.7e-3], ['10k_1%', 1e4], ['5.1k_0402', 5100], ['100n_0402_X7R_16V', 1e-7], ['10k,1%', 1e4], ['4k7_1%', 4700], ['10k±1%', 1e4], ['100R_1%', 100], ['100 1%', 100]]) assert.equal(readValue(text), value, text);
  // sizes, part numbers, voltages, frequencies and codes are not values
  for (const text of ['', 'LED', '5mm', 'DNP', 'x10k', '0402_100n', '0603 10k', '1206 100n', '0805', '1206', '1_2', '1N4148', '2N7002', '2N3904', '1N5819_SOD', '3.3V', '3V3', '16V_100n', '12MHz', '8mhz', '32.768kHz', '10MF', '10kF', '2x10k', '100n0402', '74HC14', '24C32', 'R10', 'R10k', 'CRCW060310K0FKEA', '10kk', '10uFF', '1.2.3k', '-10k', '1e3', '10k5k']) assert.equal(readValue(text), null, text);
});

test('the pins of the chip: by name, by the name of an unused net, or by the known board', () => {
  const pinsOf = (text) => [...readCircuit(text).pins];
  const load = (net, i = 1) => part(`R${i}`, '1k', 'R_0603', { 1: net, 2: 'GND' });
  assert.deepEqual(pinsOf(from(chip({ 5: 'V' }), load('RELAY'), load('V', 2)).text), [[3, 'V'], [10, 'RELAY']]); // unused pins with names prove how it is numbered
  const module = part('U1', 'ESP32-C3-MINI-1', 'x', { 1: 'GND', 3: ['+3V3', '3V3'], 6: ['LED', 'GPIO8/IO8'], 7: ['TX', 'U0TXD/GPIO21'], 8: ['EN', 'EN'], 9: 'unconnected-(U1-IO5-Pad9)' });
  assert.deepEqual(pinsOf(from(module, load('LED'), load('TX', 2), load('+3V3', 3)).text), [[8, 'LED'], [21, 'TX']]);
  assert.equal(readCircuit(from(module, load('LED'), load('TX', 2), load('+3V3', 3)).text).supply, '+3V3');
});

test('a pin that nothing else is connected to does not stop the circuit', () => {
  const { text } = from(chip({ 5: 'LONELY' }), part('R1', '1k', 'R_0603', { 1: 'RELAY', 2: 'GND' }));
  assert.deepEqual([...readCircuit(text).pins], [[10, 'RELAY']]);
});

test('a net called LED is not mixed up with the model of an LED', () => {
  const { text } = from(chip({ 5: 'LED' }), part('D1', 'red', 'LED_0603', { 1: 'GND', 2: 'RELAY' }));
  assert.deepEqual([...readCircuit(text).pins], [[10, 'RELAY']]);
});

test('without a known regulator the 3.3 V is simply there, and the circuit says so', () => {
  const user = part('R1', '1k', 'R', { 1: '+3V3', 2: 'GND' });
  assert.match(from(chip(), user).text, /\* no part known here makes the 3.3 V.*\nV3V3 \+3V3 0 3.3\n/);
  assert.doesNotMatch(from(chip(), user, part('U3', 'AMS1117-3.3', 'SOT-223', { 1: 'GND', 2: '+3V3', 3: '+5V' })).text, /V3V3 \+3V3/);
});

test('transistors, diodes and regulators get their pins in the right order', () => {
  const { text, left } = from(chip(),
    part('Q1', 'AO3400A', 'SOT-23', { 1: 'RELAY', 2: 'GND', 3: 'DRAIN' }),
    part('Q2', 'MMBT3904', 'other', { 1: ['C2', 'C'], 2: ['B2', 'B'], 3: ['E2', 'E'] }),
    part('D1', '1N4148W', 'D_SOD-123', { 1: 'KATHODE', 2: 'ANODE' }),
    part('D2', 'red', 'LED_0603', { 1: 'GND', 2: 'ANODE' }),
    part('U3', 'AMS1117-3.3', 'SOT-223-3_TabPin2', { 1: 'GND', 2: '+3V3', 3: '+5V' }));
  assert.deepEqual(left, []);
  assert.deepEqual(lines(text).filter((l) => !l.startsWith('.')), ['MQ1 DRAIN RELAY 0 0 AO3400', 'DQ1 0 DRAIN BODY', 'Q2 C2 B2 E2 NPN_SMALL', 'D1 ANODE KATHODE D4148', 'D2 ANODE 0 LED', 'XU3 +5V +3V3 0 AMS1117-3.3']);
  assert.equal(text.match(/^\.model/gm).length, 5); // the regulator is built into the simulator
});

test('what is not known for certain is left out and listed, never guessed', () => {
  const two = { 1: 'A', 2: 'B' };
  const { text, left } = from(chip(),
    part('Q1', 'AO3400A', 'SOT-23-6', { 1: 'A', 2: 'B', 3: 'C' }), part('Q2', 'XYZ', 'SOT-23', { 1: 'A', 2: 'B', 3: 'C' }),
    part('D1', 'BZX84', 'SOD', two), part('R1', '?', 'R', two), part('R2', '1k', 'R', { 1: 'A', 2: 'B', 3: 'C' }),
    part('U5', 'LM358', 'SO-8', two), part('J1', 'plug', 'J', two), part('RV1', 'S10K300', 'V', two),
    part('U6', 'ESP-12F', 'E', two), part('R3', '1k', 'R', two, '(attr dnp)'), part('R4', '1k', 'R', two, '(property "Fit with" "ESP8266 only")'),
    part('R5', '1k', 'R', two, '(property "Fit with" "ESP8266 and ESP32-C3")'), part('H1', 'hole', 'M3', two), part('TP1', 'x', 't', two));
  assert.deepEqual(Object.fromEntries(left.map((p) => [p.ref, p.why])), {
    Q1: 'pins not known', Q2: 'type of part not known', D1: 'type of diode not known', R1: 'value not known', R2: 'pins not known', U5: 'type of part not known',
    J1: 'connector: add what is plugged in here', RV1: 'varistor: does nothing at normal voltage', U6: 'another chip, not used here', R3: 'not fitted (DNP)', R4: 'only for ESP8266',
  });
  assert.deepEqual(lines(text), ['R5 A B 1000', '.end']);
});

test('node names are fit for SPICE, and no two nets become one', () => {
  const r = (i, a, b) => part(`R${i}`, '1k', 'R', { 1: a, 2: b });
  const { text } = from(chip(), r(1, 'Net-(U7-+)', 'NET-_U7-+_'), r(2, '/a b', '/A*B'), r(3, 'GND', 'gnd'), r(4, 'same', 'same'), r(5, '0', 'GND'));
  assert.deepEqual(lines(text), ['R1 Net-_U7-+_ NET-_U7-+__2 1000', 'R2 _a_b _A_B_2 1000', 'R3 0 gnd_2 1000', 'R5 0_2 0 1000', '.end']);
});

test('buttons, relays and sensors', () => {
  const { text, left } = from(chip(),
    part('SW1', 'RESET', 'SW_Push', { 1: 'BTN', 2: 'GND' }),
    part('K1', 'SRD-05VDC-SL-C', 'Relay_SRD_05', { 1: 'COM', 2: '+5V', 3: 'NO', 4: 'NC', 5: 'COIL' }),
    part('U2', 'ACS712-20A', 'ACS712_SO-8', { 1: 'COM', 2: 'COM', 3: 'LINE', 4: 'LINE', 5: 'GND', 6: 'FILTER', 7: 'OUT', 8: '+5V' }));
  assert.deepEqual(left, []);
  assert.deepEqual(readCircuit(text).controls, ['press_SW1', 'quiet']);
  for (const line of ['SK1_NO1 COM NO +5V COIL MAKE', 'SK1_NO2 COM NO COIL +5V MAKE', 'VU2 COM U2_IP 0', 'HU2_I U2_IDEAL U2_MID VU2 0.1',
    // 11 mV peak to peak at the output of a 20 A part with 47 nF on FILTER, which is 5 mV RMS before the filter
    'VU2_NOISE U2_NOISE U2_IDEAL DC 0 TRNOISE(0.00501 20u 0 0)', 'RU2_F U2_NOISY FILTER 1700']) assert.ok(text.includes(`\n${line}\n`), line);
  const names = lines(text).filter((l) => !l.startsWith('.')).map((l) => l.split(' ')[0].toLowerCase());
  assert.equal(new Set(names).size, names.length);
});

test('the chip may be marked as not fitted; another can be chosen; or there is none', () => {
  const second = part('U9', 'ESP32-C3-MINI-1', 'x', { 1: ['A', 'GPIO1'], 2: 'GND' });
  const two = board(chip({}, '(attr dnp)'), second, part('R1', '1k', 'R', { 1: 'A', 2: 'RELAY' }));
  const first = circuitFromBoard(two);
  assert.deepEqual([first.chip, first.chips, first.left.map((p) => p.ref)], ['U1', ['U1', 'U9'], ['U9']]);
  assert.equal(circuitFromBoard(two, { chip: 'U9' }).chip, 'U9');
  assert.equal(from(part('R1', '1k', 'R', { 1: 'A', 2: 'GND' })).chip, null);
});

test('MCP6001 emits its datasheet operating supply bounds', () => {
  const { text, left } = from(
    chip(),
    part('U7', 'MCP6001', 'SOT-23-5', { 1: 'OUT', 2: 'GND', 3: 'IN', 4: 'OUT', 5: '+3V3' }),
  );
  assert.deepEqual(left, []);
  assert.ok(text.includes('\nXU7 IN OUT +3V3 0 OUT MCP6001\n'), text);
  assert.ok(text.includes('\n.model MCP6001 OPAMP(AOL=4e5 GBW=1e6 ROUT=300 VMIN=1.8 VMAX=6)\n'), text);
});
