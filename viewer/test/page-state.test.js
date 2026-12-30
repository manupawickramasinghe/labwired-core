// What agents read about the page has the shape that they were promised, with and without a project.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stateMistakes } from '../src/agent-api.js';
import { pageState } from '../src/page-state.js';

const probe = { on: false, red: null, black: null, dc: null, ac: null, peakToPeak: null, amps: null, density: null, note: '' };
const bench = (more = {}) => ({
  program: { title: 'mine.cir', files: { circuit: { name: 'mine.cir' }, firmware: undefined }, circuit: {}, left: [{ ref: 'U7', value: 'XYZ', why: 'no model', fitted: true }] },
  chip: 'ESP32-C3', state: 'idle', selection: { current: null },
  results: { state: () => ({ result: 'none' }) },
  instruments: { waves: null, meters: [{ mode: 'dc' }], state: () => [{ name: 'Voltmeter 1', at: 'LED to ground', unit: 'V', value: null, min: null, max: null, average: null }] },
  probe: { state: () => probe },
  about: { serial: '', seconds: 0, pace: null, supplyVolts: undefined, error: undefined, messages: [{ level: 'bad', about: 'Limit', text: 'too much' }, { level: 'warning', ref: 'U7', text: 'not simulated' }] },
  ...more,
});

test('the start page and a project that does not run yet', () => {
  assert.deepEqual(stateMistakes(pageState(undefined)), []);
  const state = pageState(bench());
  assert.deepEqual(stateMistakes(state), []);
  assert.deepEqual([state.project.kind, state.project.files, state.project.not_simulated], ['circuit', ['mine.cir'], [{ ref: 'U7', why: 'no model' }]]);
  assert.deepEqual(state.readings, [{ name: 'Voltmeter 1', at: 'LED to ground', value: null, unit: 'V', mode: 'dc', min: null, max: null, average: null, why: 'Run the program to measure.' }]);
  assert.deepEqual(state.messages, [{ level: 'error', text: 'Limit: too much' }, { level: 'warning', text: 'U7: not simulated' }]);
});

test('a result with its highest place, and the probe among the readings', () => {
  const state = pageState(bench({
    state: 'running', selection: { current: { kind: 'net', id: 'LED' } },
    results: { state: () => ({ result: 'current-density', title: 'Current density', unit: 'A/mm²', low: 0, high: 30, highest: { value: 28.6, at: { net: 'IN', mm: [1, 2] } }, lowest: null, note: 'Estimate' }) },
    instruments: { waves: {}, meters: [], state: () => [] },
    probe: { state: () => ({ ...probe, on: true, red: { net: 'IN', at: 'R1 pad 1' }, black: { net: 'GND', at: 'Track, 1.00 mm wide' }, dc: 5, ac: 0, amps: 1, density: 28.6 }) },
  }));
  assert.deepEqual(stateMistakes(state), []);
  assert.deepEqual(state.result, { id: 'current-density', title: 'Current density', unit: 'A/mm²', range: { min: 0, max: 30 }, highest: { value: 28.6, place: 'IN' }, lowest: null, note: 'Estimate' });
  assert.deepEqual(state.readings.map(({ name, value, unit }) => [name, value, unit]), [['Probe', 5, 'V'], ['Probe AC', 0, 'V'], ['Probe current', 1, 'A'], ['Probe current density', 28.6, 'A/mm²']]);
  assert.equal(state.readings[0].at, 'IN, R1 pad 1 to GND, Track, 1.00 mm wide');
});
