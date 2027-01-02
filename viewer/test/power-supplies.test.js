import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readCircuit } from '../src/circuit.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { loadsOf } from '../src/part-limits.js';
import {
  CATALOGS,
  PARTS_CATALOG,
  findPowerSupply,
  parseRegulatorVoltage,
  resolveEntryPins,
  validateEntry,
} from '../src/parts-db.js';
import { number } from '../src/circuit.js';

const part = (ref, value, footprint, pads, more = '') => `(footprint "lib:${footprint}" (layer "F.Cu") (at 10 20 0)
  (property "Reference" "${ref}" (at 0 0)) (property "Value" "${value}" (at 0 0)) ${more}
  ${Object.entries(pads).map(([n, net]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") ${[net].flat()[0] ? `(net "${[net].flat()[0]}")` : ''} ${Array.isArray(net) ? `(pinfunction "${net[1]}")` : ''})`).join('\n')})`;
const chip = () => part('U1', 'ESP32-C3 SuperMini', 'module', { 2: 'GND', 3: '+3V3', 14: 'GPIO10' });
const from = (...parts) => circuitFromBoard(readBoard(`(kicad_pcb (version 20260206) (title_block (title "PowerF24")) ${parts.join('\n')})`));
const spiceLines = (text) => text.split('\n').filter((l) => l && !l.startsWith('*') && !l.startsWith('.'));
const modelLine = (text, name) => text.split('\n').find((l) => l.startsWith(`.model ${name} `));

test('power-supplies catalog: every entry satisfies validateEntry() and metadata rules', () => {
  assert.ok(Array.isArray(CATALOGS.powerSupplies) && CATALOGS.powerSupplies.length >= 18);
  const seen = new Set();
  for (const entry of CATALOGS.powerSupplies) {
    assert.deepEqual(validateEntry(entry), [], `invalid entry ${entry.id}`);
    assert.ok(!seen.has(entry.id), `duplicate id ${entry.id}`);
    seen.add(entry.id);
    assert.equal(entry.licence, 'MIT', entry.id);
    assert.equal(entry.confidence, 'Modeled', entry.id);
    assert.match(entry.source, /page|datasheet|spec/i, entry.id);
    assert.ok(PARTS_CATALOG.includes(entry), `${entry.id} must be in PARTS_CATALOG`);
  }
});

test('LM2596 voltage parsing handles 3.3, 5.0, 5, 12 (not 1.2!), and ADJ', () => {
  const lm = findPowerSupply('LM2596-5.0');
  assert.equal(lm?.id, 'lm2596');
  assert.equal(parseRegulatorVoltage('LM2596-3.3', lm), 3.3);
  assert.equal(parseRegulatorVoltage('LM2596T-5.0', lm), 5);
  assert.equal(parseRegulatorVoltage('LM2596S-5', lm), 5);
  assert.equal(parseRegulatorVoltage('LM2596S-12', lm), 12);
  assert.equal(parseRegulatorVoltage('LM2596-ADJ', lm), null);
  assert.equal(parseRegulatorVoltage('LM2596S-ADJ', lm), null);
});

test('switching regulators emit supported BUCK/boost primitives with enable gating', () => {
  // LM2596-5.0 (built-in card, ON/OFF grounded)
  const lm5 = from(
    chip(),
    part('U2', 'LM2596S-5.0', 'TO-263-5', { 1: 'VIN12', 2: 'V5', 3: 'GND', 4: 'V5', 5: 'GND' }),
  );
  assert.deepEqual(lm5.left, []);
  assert.ok(spiceLines(lm5.text).includes('XU2 VIN12 V5 0 LM2596-5.0'), lm5.text);
  assert.equal(modelLine(lm5.text, 'LM2596-5.0'), undefined);
  readCircuit(lm5.text);

  // LM2596-3.3 & LM2596-12 (emitted BUCK cards) & LM2596-5.0 with active-low ON/OFF control
  const lm33 = from(
    chip(),
    part('U2', 'LM2596-3.3', 'TO-263-5', { 1: 'VIN12', 2: '+3V3', 3: 'GND', 4: '+3V3', 5: 'SHDN' }),
    part('U3', 'LM2596S-12', 'TO-263-5', { 1: 'VIN24', 2: 'V12', 3: 'GND', 4: 'V12', 5: 'GND' }),
    part('U4', 'LM2596-ADJ', 'TO-263-5', { 1: 'VIN24', 2: 'VADJ', 3: 'GND', 4: 'FB_ADJ', 5: 'GND' }),
  );
  assert.deepEqual(lm33.left, []);
  assert.match(modelLine(lm33.text, 'LM2596-3.3') ?? '', /BUCK\(VOUT=3\.3 VDO=1\.16 ILIM=4\.5 IQ=0\.005 ROUT=0\.01 EFF=0\.73\)/);
  assert.match(modelLine(lm33.text, 'LM2596-12.0') ?? '', /BUCK\(VOUT=12 VDO=1\.16 ILIM=4\.5 IQ=0\.005 ROUT=0\.01 EFF=0\.88\)/);
  assert.match(modelLine(lm33.text, 'LM2596_ENN') ?? '', /SW\(VT=1\.4 VH=0\.2 RON=1e9 ROFF=0\.01\)/);
  assert.ok(spiceLines(lm33.text).includes('SU2_EN VIN12 U2_VIN SHDN 0 LM2596_ENN'), lm33.text);
  assert.ok(spiceLines(lm33.text).includes('XU4 VIN24 VADJ 0 FB_ADJ LM2596-ADJ'), lm33.text);
  assert.doesNotMatch(lm33.text, /V3V3 \+3V3/, 'LM2596-3.3 supplies +3V3');
  readCircuit(lm33.text);

  // Adjustable bucks: BD9G101G, LMR14006, MT3410B, SY8113B, TPS564257
  const bucks = [
    ['BD9G101G', 'SSOP-6', { 1: 'BST', 2: 'GND', 3: 'FB1', 4: 'EN1', 5: 'VIN24', 6: 'SW1' }, 'BD9G101G_ADJ', 'VREF=0.75', 42],
    ['LMR14006', 'TSOT-23-6', { 1: 'CB', 2: 'GND', 3: 'FB2', 4: 'EN2', 5: 'VIN24', 6: 'SW2' }, 'LMR14006_ADJ', 'VREF=0.765', 40],
    ['MT3410B', 'SOT-23-5', { 1: 'EN3', 2: 'GND', 3: 'SW3', 4: 'VIN5', 5: 'FB3' }, 'MT3410B_ADJ', 'VREF=0.6', 6],
    ['SY8113B', 'TSOT-23-6', { 1: 'BS', 2: 'GND', 3: 'FB4', 4: 'EN4', 5: 'VIN12', 6: 'SW4' }, 'SY8113B_ADJ', 'VREF=0.6', 18],
    ['TPS564257', 'SOT-563', { 1: 'GND', 2: 'SW5', 3: 'VIN12', 4: 'EN5', 5: 'VBST', 6: 'FB5' }, 'TPS564257_ADJ', 'VREF=0.6', 17],
  ];
  for (const [val, fp, pads, mName, vref, vinMax] of bucks) {
    const res = from(chip(), part('U2', val, fp, pads));
    assert.deepEqual(res.left, [], val);
    assert.ok(modelLine(res.text, mName)?.includes(vref), `${val}: ${modelLine(res.text, mName)}`);
    assert.match(res.text, /SU2_EN /, `${val} should gate EN pin`);
    const xline = spiceLines(res.text).find((l) => l.startsWith('XU2 '));
    assert.ok(xline, `${val} emits XU2`);
    readCircuit(res.text);
    const lim = loadsOf({ ref: 'U2', value: val, footprint: fp, id: val }, [xline.split(' ')], number);
    assert.equal(lim.loads[0]?.high, vinMax, `${val} input limit`);
  }

  // MT3608 boost (both adjustable divider and fixed default)
  const boostAdj = from(chip(), part('U2', 'MT3608', 'SOT-23-6', { 1: 'V5', 2: 'GND', 3: 'FB', 4: 'EN', 5: 'VBAT', 6: 'NC' }));
  assert.deepEqual(boostAdj.left, []);
  const bl = spiceLines(boostAdj.text);
  assert.ok(bl.some((l) => l.startsWith('EU2_VO ')), boostAdj.text);
  assert.ok(bl.some((l) => l.startsWith('GU2_GERR ')), boostAdj.text);
  assert.ok(bl.some((l) => l.startsWith('FU2_PIN ')), boostAdj.text);
  assert.ok(bl.some((l) => l.startsWith('SU2_UVLO ')), boostAdj.text);
  assert.ok(bl.some((l) => l.startsWith('SU2_EN ')), boostAdj.text);
  assert.ok(bl.some((l) => l.startsWith('DU2_DL ')), boostAdj.text);
  readCircuit(boostAdj.text);

  const boostFix = from(chip(), part('U2', 'MT3608', 'SOT-23-6', { 1: 'V5', 2: 'GND', 5: 'VBAT' }));
  assert.deepEqual(boostFix.left, []);
  assert.ok(spiceLines(boostFix.text).some((l) => l.startsWith('IU2_ISET ')), boostFix.text);
  readCircuit(boostFix.text);
});

test('load switches and ideal diodes emit reverse-blocking LDO-based primitives', () => {
  const cases = [
    ['TPS25200', 'WSON-6', { 1: 'OUT1', 2: 'ILIM', 3: 'FLT', 4: 'EN1', 5: 'GND', 6: 'IN1' }, 'TPS25200_SW', 'ROUT=0.06', true],
    ['MT9700', 'SOT-23-5', { 1: 'OUT2', 2: 'GND', 3: 'SET', 4: 'EN2', 5: 'IN2' }, 'MT9700_SW', 'ROUT=0.08', true],
    ['SY6280', 'SOT-23-5', { 1: 'OUT3', 2: 'GND', 3: 'ISET', 4: 'EN3', 5: 'IN3' }, 'SY6280_SW', 'ROUT=0.065', true],
    ['LM66100', 'SC-70-6', { 1: 'IN4', 2: 'GND', 3: 'OUT4', 4: 'NC', 5: 'ST', 6: 'OUT4' }, 'LM66100_SW', 'ROUT=0.079', false],
    ['LM66100', 'SC-70-6', { 1: 'IN5', 2: 'GND', 3: 'CE5', 4: 'NC', 5: 'ST', 6: 'OUT5' }, 'LM66100_SW', 'ROUT=0.079', true],
  ];
  for (const [val, fp, pads, mName, ron, expectEnSwitch] of cases) {
    const res = from(chip(), part('U2', val, fp, pads));
    assert.deepEqual(res.left, [], val);
    assert.match(modelLine(res.text, mName) ?? '', new RegExp(`LDO\\(VOUT=25 VDO=0 .* ${ron} `), `${val}`);
    assert.equal(spiceLines(res.text).some((l) => l.startsWith('SU2_EN ')), expectEnSwitch, `${val} EN switch`);
    readCircuit(res.text);
  }
});

test('battery, chargers, protection ICs, and isolated modules emit valid netlists', () => {
  const res = from(
    chip(),
    part('U2', 'TP4056', 'ESOP-8', { 1: 'TEMP', 2: 'PROG', 3: 'GND', 4: 'VUSB', 5: 'VBAT', 6: 'CHRG', 7: 'STDBY', 8: 'VUSB' }),
    part('U3', 'BL4054B', 'SOT-23-5', { 1: 'CHRG2', 2: 'GND', 3: 'VBAT2', 4: 'VUSB', 5: 'PROG2' }),
    part('U4', 'DW01A', 'SOT-23-6', { 1: 'OD', 2: 'CS', 3: 'OC', 4: 'TD', 5: 'VBAT', 6: 'GND' }),
    part('Q1', 'FS8205A', 'TSSOP-8', { 1: 'CDRAIN', 2: 'P_MINUS', 4: 'OD', 5: 'OC', 6: 'GND', 8: 'CDRAIN' }),
    part('BT1', '18650', 'BatteryHolder_18650', { 1: 'VBAT', 2: 'GND' }),
    part('BT2', 'LiPo', 'JST_PH_2', { 1: 'VBAT2', 2: 'GND' }),
    part('PS1', 'HLK-5M05', 'Converter_ACDC_Hi-Link_HLK-5Mxx', { 1: 'LINE', 2: 'NEUTRAL', 3: 'GND', 4: '+5V' }),
    part('PS2', 'B0505S-1WR3', 'Converter_DCDC_Mornsun_B0505S-1WR3', { 1: 'GND', 2: '+5V', 3: 'ISO_GND', 4: 'ISO_5V' }),
  );
  assert.deepEqual(res.left, []);

  const lines = spiceLines(res.text);
  assert.match(modelLine(res.text, 'TP4056_CHG') ?? '', /LDO\(VOUT=4\.2 VDO=0\.3 ILIM=1 /);
  assert.match(modelLine(res.text, 'BL4054B_CHG') ?? '', /LDO\(VOUT=4\.2 VDO=0\.3 ILIM=0\.8 /);
  assert.ok(lines.includes('SU4_ODH VBAT U4_OD VBAT 0 DW01A_OD'), res.text);
  assert.ok(lines.includes('SU4_OCH VBAT U4_OC VBAT 0 DW01A_OC'), res.text);
  assert.ok(lines.includes('MQ1_1 CDRAIN OD P_MINUS P_MINUS FS8205A'), res.text);
  assert.ok(lines.includes('MQ1_2 CDRAIN OC 0 0 FS8205A'), res.text);
  assert.ok(lines.includes('DQ1_1 P_MINUS CDRAIN BODY') && lines.includes('DQ1_2 0 CDRAIN BODY'), res.text);
  assert.ok(lines.includes('VBT1 BT1_CELL 0 3.7') && lines.includes('RBT1_INT BT1_CELL VBAT 0.08'), res.text);
  assert.ok(lines.includes('VBT2 BT2_CELL 0 3.7') && lines.includes('RBT2_INT BT2_CELL VBAT2 0.08'), res.text);
  assert.ok(lines.includes('VPS1 PS1_VO 0 5') && lines.includes('RPS1_VO PS1_VO +5V 0.1'), res.text);
  assert.ok(lines.includes('EPS2_VO PS2_VO ISO_GND +5V 0 1') && lines.includes('RPS2_ISO 0 ISO_GND 1000000000'), res.text);
  assert.ok(lines.some((l) => l.startsWith('FPS2_PIN +5V 0 EPS2_VO ')), res.text);

  readCircuit(res.text);
});

test('named-pad resolution works across arbitrary footprints and TP4056 does not collide with Li-ion', () => {
  assert.equal(findPowerSupply('TP4056 Li-Ion Charger')?.id, 'tp4056');
  assert.equal(findPowerSupply('LI-ION')?.id, 'li-ion');
  assert.equal(findPowerSupply('18650')?.id, 'li-ion');
  assert.equal(findPowerSupply('LiPo')?.id, 'li-ion');
  const b05 = findPowerSupply('B0505S-1WR3');
  const sip5 = resolveEntryPins({
    footprint: 'Converter_DCDC_SIP-5',
    pads: [
      { number: '1', name: '', node: 'VIN' },
      { number: '2', name: '', node: 'GND' },
      { number: '4', name: '', node: 'ISO_GND' },
      { number: '5', name: '', node: 'ISO_5V' },
    ],
  }, b05);
  assert.deepEqual(sip5, { in: 'VIN', gnd: 'GND', minus: 'ISO_GND', plus: 'ISO_5V' });
});
