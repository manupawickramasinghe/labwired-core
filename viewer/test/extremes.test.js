// The highest and lowest values of a whole run. One sample for each step of 10 µs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Extremes, coilNodes, furthest } from '../src/extremes.js';

const DT = 1e-5;
const samples = (volts, from = 1) => volts.map((v, i) => ({ t: (from + i) * DT, values: [7, v] }));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} is not ${b}`);
const steady = (n, v) => Array(n).fill(v);

test('a spike of one step is kept with its time, however long ago, and what lasted is known too', () => {
  const run = new Extremes(['x', 'v(a)'], DT);
  run.add(samples([5, 5, 361, 5, 5]));
  for (let i = 0; i < 30; i++) run.add(samples(steady(100, 5), 6 + 100 * i));
  const high = run.of('v(a)', 1);
  assert.deepEqual([high.value, high.held, high.early, high.whole], [361, 5, false, true]);
  near(high.at, 3 * DT);
  assert.deepEqual([run.of('v(a)', -1).value, run.of('x', 1).value], [5, 7]);
  assert.throws(() => run.of('v(b)', 1), /no waveform/);
  assert.equal(new Extremes(['x']).of('x', 1), null);
});

test('what lasts three steps counts as lasting, also from one call to the next', () => {
  const run = new Extremes(['x', 'v(a)'], DT);
  run.add(samples([0, 9, 8]));
  assert.equal(run.of('v(a)', 1).held, 0);
  run.add(samples([10, 0], 4));
  assert.deepEqual([run.of('v(a)', 1).value, run.of('v(a)', 1).held], [10, 8]);
  run.add(samples([-4, -3, -5], 6));
  assert.deepEqual([run.of('v(a)', -1).value, run.of('v(a)', -1).held], [-5, -3]);
});

test('since a time: what was before does not count, if a run ended there', () => {
  const run = new Extremes(['x', 'v(a)'], DT);
  run.add(samples([0, 50, 0]));
  run.add(samples([1, 2, 1], 4));
  assert.equal(run.of('v(a)', 1).value, 50);
  assert.deepEqual([run.of('v(a)', 1, 3 * DT).value, run.of('v(a)', 1, 3 * DT).early], [2, false]);
  assert.equal(run.of('v(a)', 1, 3 * DT * 0.99998).value, 2, 'a time with five digits is as good');
  // in the middle of a call: the spike may have been before, and it says so
  assert.deepEqual([run.of('v(a)', 1, 2.5 * DT).value, run.of('v(a)', 1, 2.5 * DT).early], [50, true]);
});

test('memory stays small: neighbours are joined, and nothing is lost', () => {
  const run = new Extremes(['x', 'v(a)'], DT, 8);
  for (let i = 0; i < 1000; i++) run.add(samples([0, i === 417 ? 99 : 1, i === 600 ? -3 : 1], 1 + 3 * i));
  assert.deepEqual([run.of('v(a)', 1).value, run.of('v(a)', -1).value], [99, -3]);
  near(run.of('v(a)', 1).at, (2 + 3 * 417) * DT);
});

test('steps that never came are noticed', () => {
  const run = new Extremes(['x', 'v(a)'], DT);
  run.add(samples([1, 1, 1]));
  run.add(samples([1, 1, 1], 9));
  assert.equal(run.of('v(a)', 1).whole, false);
  run.add(samples([1, 1, 1], 12));
  assert.equal(run.of('v(a)', 1, 11 * DT).whole, true);
});

test('of a list of values', () => {
  assert.deepEqual([furthest([1, 2, 3, 4], [1, 5, 2, 3], 1).at, furthest([1, 2, 3, 4], [1, 5, 2, 3], 1).held, furthest([1, 2], [3, 1], -1).value], [2, 2, 1]);
});

test('the nodes of a coil: both its ends, through its own winding and through a small resistor, but not further', () => {
  const lines = ['RK1 +5V W 70', 'LK1 W LOW 0.1', 'R1 LOW NEAR 1', 'R2 LOW FAR 1k', 'R3 +5V SUPPLY 0.1', 'C1 LOW X 1n', 'LX out 0 1m'].map((l) => l.split(' '));
  const found = coilNodes(new Map(lines.map((l) => [l[0].toLowerCase(), l])), (name) => (/K1/.test(name) ? 'K1' : name));
  assert.deepEqual([...found].sort(), [['+5v', 'K1'], ['low', 'K1'], ['near', 'K1'], ['out', 'LX'], ['supply', 'K1'], ['w', 'K1']]);
});
