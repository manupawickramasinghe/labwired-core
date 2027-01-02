import assert from 'node:assert/strict';
import { test } from 'node:test';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { number, readCircuit } from '../src/circuit.js';
import { loadsOf } from '../src/part-limits.js';
import {
  CATALOGS,
  PARTS_CATALOG,
  findRegulator,
  findTvs,
  parseRegulatorVoltage,
  validateEntry,
} from '../src/parts-db.js';

const part = (ref, value, footprint, pads, more = '') => `(footprint "lib:${footprint}" (layer "F.Cu") (at 10 20 0)
  (property "Reference" "${ref}" (at 0 0)) (property "Value" "${value}" (at 0 0)) ${more}
  ${Object.entries(pads).map(([n, net]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") ${[net].flat()[0] ? `(net "${[net].flat()[0]}")` : ''} ${Array.isArray(net) ? `(pinfunction "${net[1]}")` : ''})`).join('\n')})`;
const chip = () => part('U1', 'ESP32-C3 SuperMini', 'module', { 2: 'GND', 3: '+3V3', 14: 'GPIO10' });
const from = (...parts) => circuitFromBoard(readBoard(`(kicad_pcb (version 20260206) (title_block (title "PartsDB")) ${parts.join('\n')})`));
const spiceLines = (text) => text.split('\n').filter((l) => l && !l.startsWith('*') && !l.startsWith('.'));
const modelLine = (text, name) => text.split('\n').find((l) => l.startsWith(`.model ${name} `));

test('declarative catalogs: every entry has valid schema, source, licence, and confidence', () => {
  for (const name of ['regulators', 'tvs', 'semiconductors', 'passives']) {
    assert.ok(Array.isArray(CATALOGS[name]) && CATALOGS[name].length > 0, `catalog ${name} should be non-empty`);
  }
  const seen = new Set();
  for (const entry of PARTS_CATALOG) {
    assert.deepEqual(validateEntry(entry), [], `invalid entry ${entry.id}`);
    assert.ok(!seen.has(entry.id), `duplicate catalog id ${entry.id}`);
    seen.add(entry.id);
    assert.equal(entry.licence, 'MIT', entry.id);
    assert.equal(entry.confidence, 'Modeled', entry.id);
    assert.match(entry.source, /page|note|datasheet|spec/i, entry.id);
  }
});

test('potentiometers emit a 2-resistor voltage divider instead of varistor', () => {
  const { text, left } = from(
    chip(),
    part('RV1', '10k', 'Potentiometer_SMD:Potentiometer_Bourns_3296W', { 1: 'VCC', 2: 'WIPER', 3: 'GND' }),
    part('POT1', '10k', 'Potentiometer_THT:R_Potentiometer', { 1: 'VCC', 2: 'TAP', 3: 'GND' }, '(property "Alpha" "0.25")'),
    part('RV2', 'S10K300', 'Varistor:RV_Disc', { 1: 'LINE', 2: 'NEUTRAL' }),
  );
  assert.deepEqual(Object.fromEntries(left.map((p) => [p.ref, p.why])), {
    RV2: 'varistor: does nothing at normal voltage',
  });
  const lines = spiceLines(text);
  assert.ok(lines.includes('RRV1_A VCC WIPER 5000'), text);
  assert.ok(lines.includes('RRV1_B WIPER 0 5000'), text);
  assert.ok(lines.includes('RPOT1_A VCC TAP 2500'), text);
  assert.ok(lines.includes('RPOT1_B TAP 0 7500'), text);
});

test('AMS1117 suffix variants (CD-5.0, CD-3.3, AD-1.8, MP-2.5) parse voltage and emit LDOs', () => {
  const sot223 = { 1: 'GND', 2: '+3V3', 3: '+5V' };
  const r5 = from(chip(), part('U3', 'AMS1117CD-5.0', 'TO-252', { 1: 'GND', 2: '+5V', 3: '+9V' }));
  assert.deepEqual(r5.left, []);
  assert.ok(spiceLines(r5.text).includes('XU3 +9V +5V 0 AMS1117-5.0'), r5.text);
  assert.equal(modelLine(r5.text, 'AMS1117-5.0'), undefined); // built-in simulator model

  const r3 = from(chip(), part('R1', '1k', 'R', { 1: '+3V3', 2: 'GND' }), part('U3', 'AMS1117CD-3.3', 'SOT-223', sot223));
  assert.deepEqual(r3.left, []);
  assert.ok(spiceLines(r3.text).includes('XU3 +5V +3V3 0 AMS1117-3.3'), r3.text);
  assert.doesNotMatch(r3.text, /V3V3 \+3V3/);

  const r18 = from(chip(), part('U3', 'AMS1117AD-1.8', 'SOT-223', { 1: 'GND', 2: '+1V8', 3: '+5V' }));
  assert.deepEqual(r18.left, []);
  assert.match(modelLine(r18.text, 'AMS1117-1.8') ?? '', /LDO\(VOUT=1\.8 VDO=1\.1 ILIM=1\.1 IQ=0\.005 /);

  const r25 = from(chip(), part('U3', 'AMS1117MP-2.5', 'SOT-223', { 1: 'GND', 2: '+2V5', 3: '+5V' }));
  assert.deepEqual(r25.left, []);
  assert.match(modelLine(r25.text, 'AMS1117-2.5') ?? '', /LDO\(VOUT=2\.5 VDO=1\.1 ILIM=1\.1 IQ=0\.005 /);

  const adj = from(chip(), part('U3', 'LM1117-ADJ', 'SOT-223', sot223));
  assert.equal(adj.left[0]?.why, 'output voltage not known');
});

test('F21 linear regulators: voltage parsing, pinouts, dropout/current limit/Iq, and limits', () => {
  const sot23_5 = { 1: '+5V', 2: 'GND', 3: '+5V', 4: 'NC', 5: '+3V3' };
  const sot223 = { 1: 'GND', 2: '+3V3', 3: '+5V' };
  const sot23 = { 1: 'GND', 2: '+3V3', 3: '+5V' };
  const sot89 = { 1: 'GND', 2: '+5V', 3: '+3V3' };

  const cases = [
    ['AP2112K-3.3', 'SOT-23-5', sot23_5, 3.3, 0.25, 0.6, 55e-6],
    ['AP2112K-1.8', 'SOT-23-5', { ...sot23_5, 5: '+1V8' }, 1.8, 0.25, 0.6, 55e-6],
    ['SPX3819M5-L-3-3', 'SOT-23-5', sot23_5, 3.3, 0.34, 0.5, 90e-6],
    ['SPX3819M5-L-5-0', 'SOT-23-5', { ...sot23_5, 1: '+9V', 3: '+9V', 5: '+5V' }, 5, 0.34, 0.5, 90e-6],
    ['NCP1117ST33T3G', 'SOT-223', sot223, 3.3, 1.07, 1.5, 0.005],
    ['NCP1117DT50G', 'TO-252', { 1: 'GND', 2: '+5V', 3: '+9V' }, 5, 1.07, 1.5, 0.005],
    ['LM1117-3.3', 'SOT-223', sot223, 3.3, 1.2, 1.2, 0.005],
    ['LM1117MP-5.0', 'SOT-223', { 1: 'GND', 2: '+5V', 3: '+9V' }, 5, 1.2, 1.2, 0.005],
    ['ME2807A33PG', 'SOT-23', sot23, 3.3, 0.3, 0.3, 1.8e-6],
    ['ME6239A33M3G', 'SOT-23', sot23, 3.3, 0.34, 0.25, 1.5e-6],
    ['ME6239A50PG', 'SOT-89', sot89, 5, 0.34, 0.25, 1.5e-6],
    ['6219P33', 'SOT-23-5', sot23_5, 3.3, 0.2, 0.3, 25e-6],
    ['XC6219B182MR', 'SOT-23-5', { ...sot23_5, 5: '+1V8' }, 1.8, 0.2, 0.3, 25e-6],
    ['RT9193-33GB', 'SOT-23-5', sot23_5, 3.3, 0.22, 0.4, 90e-6],
    ['RT9193-18PB', 'SOT-23-5', { ...sot23_5, 5: '+1V8' }, 1.8, 0.22, 0.4, 90e-6],
    ['AMS1117CD-5.0', 'SOT-223', { 1: 'GND', 2: '+5V', 3: '+9V' }, 5, 1.1, 1.1, 0.005],
  ];

  for (const [value, fp, pads, vout, vdo, ilim, iq] of cases) {
    const entry = findRegulator(value);
    assert.ok(entry, `regulator entry for ${value}`);
    assert.equal(parseRegulatorVoltage(value, entry), vout, `parsed voltage for ${value}`);

    const res = from(chip(), part('R1', '1k', 'R', { 1: '+3V3', 2: 'GND' }), part('U3', value, fp, pads));
    assert.deepEqual(res.left, [], `${value} left out`);
    const xline = spiceLines(res.text).find((l) => l.startsWith('XU3 '));
    assert.ok(xline, `${value} emits XU3`);
    const [, vinNode, outNode, gndNode, modelName] = xline.split(' ');
    assert.equal(gndNode, '0', value);
    assert.notEqual(vinNode, outNode, value);
    if (value !== 'AMS1117CD-5.0') {
      const m = modelLine(res.text, modelName);
      assert.ok(m, `${value} emits .model ${modelName}`);
      assert.ok(m.includes(`LDO(VOUT=${vout} VDO=${vdo} ILIM=${ilim} IQ=${iq} `), `${value}: ${m}`);
    }
    if (outNode === '+3V3') assert.doesNotMatch(res.text, /V3V3 \+3V3/, `${value} should supply +3V3`);

    // Verify readCircuit parses the emitted circuit cleanly
    readCircuit(res.text);

    // Verify part-limits picks up datasheet input limit
    const lim = loadsOf({ ref: 'U3', value, footprint: fp, id: value }, [xline.split(' ')], number);
    assert.ok(lim.loads.some((l) => l.id === 'limit.voltage' && l.high === entry.limits.input), `${value} limit`);
  }
});

test('F23 TVS diodes and arrays emit clamping models with datasheet BV, RS, CJO', () => {
  const res = from(
    chip(),
    part('D1', 'USBLC6-2SC6', 'SOT-23-6', { 1: 'DP', 2: 'GND', 3: 'DN', 4: 'DN', 5: 'VBUS', 6: 'DP' }),
    part('D2', 'NUP2105LT1G', 'SOT-23', { 1: 'CANH', 2: 'CANL', 3: 'GND' }),
    part('D3', 'SM712', 'SOT-23', { 1: 'RS_A', 2: 'RS_B', 3: 'GND' }),
    part('D4', 'SM6T18CA', 'D_SMB', { 1: 'VIN', 2: 'GND' }),
    part('D5', 'SMAJ12A', 'D_SMA', { 1: 'V12', 2: 'GND' }),
    part('D6', 'SMF30A', 'D_SOD-123FL', { 1: 'VBAT', 2: 'GND' }),
    part('D7', 'SMF43A', 'D_SOD-123FL', { 1: 'V24', 2: 'GND' }),
    part('D8', 'LESD5D5.0CT1G', 'D_SOD-523', { 1: 'IO', 2: 'GND' }),
  );
  assert.deepEqual(res.left, []);

  // Verify every TVS model has BV, IBV, RS, CJO
  for (const [modelName, bv] of [
    ['USBLC6_2_TVS', 'BV=6'],
    ['NUP2105L', 'BV=29.1'],
    ['SM712_12V', 'BV=13.3'],
    ['SM712_7V', 'BV=7.5'],
    ['SM6T18CA', 'BV=18'],
    ['SMAJ12A', 'BV=14'],
    ['SMF30A', 'BV=35'],
    ['SMF43A', 'BV=50.3'],
    ['LESD5D5', 'BV=5.6'],
  ]) {
    const m = modelLine(res.text, modelName);
    assert.ok(m, `missing .model ${modelName}`);
    assert.ok(m.includes(bv), `${modelName} should contain ${bv}: ${m}`);
    assert.match(m, /IBV=1e-3/, modelName);
    assert.match(m, /RS=/, modelName);
    assert.match(m, /CJO=/, modelName);
  }

  // Verify readCircuit parses cleanly and SM712 / USBLC6-2 have clamping topology
  const rc = readCircuit(res.text);
  assert.ok(rc.elements.has('d1_tvs'));
  assert.ok(rc.elements.has('d1_g1'));
  assert.ok(rc.elements.has('d4_1') && rc.elements.has('d4_2')); // bidirectional anti-series
  assert.ok(rc.elements.has('d8_1') && rc.elements.has('d8_2'));

  // Verify part-limits returns reverse standoff voltage for TVS
  const smf = findTvs('SMF30A');
  const lim = loadsOf({ ref: 'D6', value: 'SMF30A', footprint: 'D_SOD-123FL', id: 'SMF30A' }, [['D6', '0', 'VBAT', 'SMF30A']], number);
  assert.equal(lim.loads[0]?.high, smf.limits.vrwm);
});

test('F22 small parts: crystals, mechanical, jumpers, Schottky, VT-ref BJT, P-FETs, R-array, CMC', () => {
  const res = from(
    chip(),
    // Crystals (should be recognized, NOT in left)
    part('Y1', '8MHz', 'Crystal_SMD', { 1: 'XTAL1', 2: 'XTAL2' }),
    part('Y2', '32.768kHz', 'Crystal_SMD', { 1: 'OSC1', 2: 'OSC2' }),
    part('X1', '12MHz', 'Crystal_HC49', { 1: 'X1A', 2: 'X1B' }),
    part('X2', '16MHz', 'Crystal_SMD', { 1: 'X2A', 2: 'X2B' }),
    part('Y3', '24MHz', 'Crystal_SMD', { 1: 'X3A', 2: 'X3B' }),
    part('Y4', '25MHz', 'Crystal_SMD', { 1: 'X4A', 2: 'X4B' }),
    // Mechanical & test points (filtered out)
    part('H1', 'MountingHole', 'MountingHole_3.2mm', { 1: 'GND' }),
    part('MH_1', 'M3', 'MountingHole_3.2mm', { 1: 'GND' }),
    part('MTG1', 'M3', 'MountingHole', { 1: 'GND' }),
    part('TP_3V3', 'TestPoint', 'TestPoint_Pad', { 1: '+3V3' }),
    // Jumpers / solder jumpers
    part('JP1', 'CAN_TERMINATION', 'Jumper_2_Open', { 1: 'CANH', 2: 'TERM_R' }),
    part('SJ1', '5V LINK', 'SolderJumper-2_Closed', { 1: '+5V', 2: 'VBUS' }),
    part('SJ2', 'ALWAYS_ON', 'SolderJumper-3', { 1: 'A', 2: 'B', 3: 'C' }),
    part('JP2', 'SLEEP', 'SolderJumper-2_Bridged', { 1: 'SL1', 2: 'SL2' }),
    part('JP3', 'TERM', 'Jumper_2_Bridged', { 1: 'T1', 2: 'T2' }),
    part('JP9', 'Screw Terminal', 'SCREWTERMINAL-3', { 1: 'L', 2: 'N', 3: 'PE' }),
    // Schottky diodes
    part('D1', 'SS26', 'D_SMB', { 1: 'K1', 2: 'A1' }),
    part('D2', 'SK36A', 'D_SMA', { 1: 'K2', 2: 'A2' }),
    part('D3', 'MBR0520', 'D_SOD-123', { 1: 'K3', 2: 'A3' }),
    part('D4', 'SS14', 'D_SMA', { 1: 'K4', 2: 'A4' }),
    part('D5', 'SS34', 'D_SMC', { 1: 'K5', 2: 'A5' }),
    part('D6', 'B5819W', 'D_SOD-123', { 1: 'K6', 2: 'A6' }),
    // BJTs with VT* ref prefix
    part('VT1', 'S8050', 'SOT-23', { 1: 'B1', 2: 'GND', 3: 'C1' }),
    part('VT2', 'S8550', 'SOT-23', { 1: 'B2', 2: '+5V', 3: 'C2' }),
    // P-FETs (body diode drain -> source!)
    part('Q1', 'AO3401A', 'SOT-23', { 1: 'G1', 2: 'S1', 3: 'D1' }),
    part('Q2', 'IRLML6402', 'SOT-23', { 1: 'G2', 2: 'S2', 3: 'D2' }),
    // Resistor array
    part('RN1', '10k', 'R_Pack04', { 1: 'N1', 2: 'N2', 3: 'N3', 4: 'N4', 5: 'N5', 6: 'N6', 7: 'N7', 8: 'N8' }),
    // Common-mode choke
    part('L1', 'CMC', 'Choke_CM', { 1: 'P1', 2: 'P2', 3: 'P3', 4: 'P4' }),
    part('FL1', 'DLW21SN', 'Choke_DLW', { 1: 'F1', 2: 'F2', 3: 'F3', 4: 'F4' }),
  );

  // Only JP9 (screw terminal connector) should be left out
  assert.deepEqual(Object.fromEntries(res.left.map((p) => [p.ref, p.why])), {
    JP9: 'connector: add what is plugged in here',
  });

  const lines = spiceLines(res.text);
  // Jumpers
  assert.ok(lines.includes('RJP1 CANH TERM_R 1000000000'), res.text); // open
  assert.ok(lines.includes('RSJ1 +5V VBUS 0.01'), res.text); // closed
  assert.ok(lines.includes('RSJ2_12 A B 0.01') && lines.includes('RSJ2_23 B C 1000000000'), res.text);
  assert.ok(lines.includes('RJP2 SL1 SL2 0.01'), res.text);
  assert.ok(lines.includes('RJP3 T1 T2 0.01'), res.text);

  // Schottky diodes
  assert.ok(lines.includes('D1 A1 K1 SS26'));
  assert.ok(lines.includes('D2 A2 K2 SK36A'));
  assert.ok(lines.includes('D3 A3 K3 MBR0520'));
  assert.ok(lines.includes('D4 A4 K4 SCHOTTKY'));
  assert.ok(lines.includes('D5 A5 K5 SCHOTTKY'));
  assert.ok(lines.includes('D6 A6 K6 SCHOTTKY'));

  // VT* BJTs
  assert.ok(lines.includes('QVT1 C1 B1 0 NPN_SMALL'));
  assert.ok(lines.includes('QVT2 C2 B2 +5V PNP_SMALL'));

  // P-FETs with negative VTO and body diode from drain to source
  assert.ok(lines.includes('MQ1 D1 G1 S1 S1 AO3401A'));
  assert.ok(lines.includes('DQ1 D1 S1 BODY'));
  assert.match(modelLine(res.text, 'AO3401A') ?? '', /PMOS\(VTO=-0\.9 /);
  assert.ok(lines.includes('MQ2 D2 G2 S2 S2 IRLML6402'));
  assert.ok(lines.includes('DQ2 D2 S2 BODY'));
  assert.match(modelLine(res.text, 'IRLML6402') ?? '', /PMOS\(VTO=-0\.7 /);

  // Resistor array (1-8, 2-7, 3-6, 4-5)
  assert.ok(lines.includes('RRN1_1 N1 N8 10000'));
  assert.ok(lines.includes('RRN1_2 N2 N7 10000'));
  assert.ok(lines.includes('RRN1_3 N3 N6 10000'));
  assert.ok(lines.includes('RRN1_4 N4 N5 10000'));

  // Common-mode chokes
  assert.ok(lines.includes('RL1_1 P1 P2 0.2') && lines.includes('RL1_2 P3 P4 0.2'));
  assert.ok(lines.includes('RFL1_1 F1 F2 0.2') && lines.includes('RFL1_2 F3 F4 0.2'));

  // Verify readCircuit accepts the full generated circuit
  readCircuit(res.text);
});
