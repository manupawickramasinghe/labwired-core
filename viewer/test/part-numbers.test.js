// Values and part numbers that do not belong together.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { disagreement } from '../src/part-numbers.js';

const look = (ref, value, MPN) => { const found = disagreement({ ref, value, fields: { MPN } }); return found && [found.value, found.number]; };

test('a resistor or capacitor whose part number says another value', () => {
  assert.deepEqual(look('R8', '1k', '0603WAF1002T5E'), ['1 kohm', '10 kohm']);
  assert.deepEqual(look('R16', '1M', '0603WAF1001T5E'), ['1 Mohm', '1 kohm']);
  assert.deepEqual(look('R1', '470', 'CRCW0603562RFKEA'), ['470 ohm', '562 ohm']);
  assert.deepEqual(look('C5', '22n', 'TAJA226K010RNJ'), ['22 nF', '22 µF']);
  assert.deepEqual(look('C1', '1u', 'CL10B104KB8NNNC'), ['1 µF', '100 nF']);
  assert.deepEqual(look('C9', '27p', 'GRM2195C1H273JA01D'), ['27 pF', '27 nF']);
});

test('those that agree, however they are written', () => {
  for (const [ref, value, mpn] of [['R1', '4.7M', '0603WAF4704T5E'], ['R21', '300', '0603WAF3000T5E'], ['R7', '24k', '0603WAF2402T5E'], ['R2', '5k62', 'CRCW06035K62FKEA'], ['C15', '10n', 'CL10B103KB8NNNC'],
    ['C9', '27n C0G', 'GRM2195C1H273JA01D'], ['C4', '47u 10V', 'TAJB476K010RNJ'], ['U3', 'AMS1117-3.3', 'AMS1117-3.3'], ['U2', 'ACS712-20A', 'ACS712ELCTR-20A-T']]) assert.equal(look(ref, value, mpn), null, value);
});

test('parts of one family with another voltage or current', () => {
  assert.deepEqual(look('U3', 'AMS1117-5.0', 'AMS1117-3.3'), ['5.0', '3.3']);
  assert.deepEqual(look('U2', 'ACS712-20A', 'ACS712ELCTR-05B-T'), ['20A', '05B']);
});

test('nothing is said about a part number that nobody here can read', () => {
  for (const [ref, value, mpn] of [['RV1', 'S10K300', 'B72210S0301K101'], ['F1', 'SF70E 73C', 'SF70E'], ['C1', '100p Y2', 'SCDP502G101J4GV001E'], ['Q2', 'MMBT3904', 'MMBT3904LT1G'], ['U7', 'MCP6001', 'MCP6001T-I/OT'],
    ['D2', 'BAV199DW', 'BAV199DW-7-F'], ['R1', '10k', ''], ['R1', 'NTC', '0603WAF1002T5E'], ['R1', '10k', 'ERJ-3EKF1002V'], ['U1', 'X', undefined]]) assert.equal(look(ref, value, mpn), null, mpn);
});
