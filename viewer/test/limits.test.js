import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Limits, limitText, peakText } from '../src/limits.js';

const DT = 1e-5;
/** One value for each step of 10 µs on GPIO3 */
const seen = (...volts) => {
  const limits = new Limits(['x', 'v(a)'], [['v(a)', 'GPIO3']]);
  limits.add(volts.map((v, i) => ({ t: (i + 1) * DT, values: [99, v] })));
  return limits.found;
};
const times = (n, v) => Array(n).fill(v);

test('5 V on a pin is found, with the highest voltage that lasted, and the time', () => {
  const [found, ...more] = seen(3.3, 70, ...times(3, 5), ...times(3, 5.2), ...times(3, 5), 3.3);
  assert.equal(more.length, 0);
  assert.equal(found.volts, 5.2);
  assert.ok(Math.abs(found.seconds - 10 * DT) < 1e-12);
  assert.equal(limitText(found), 'GPIO3: up to 5.20 V, for 100 µs in all. The limit is 3.6 V.');
});

test('below -0.3 V too, and it says that it still goes on', () => {
  const [found] = seen(0, ...times(300, -1));
  assert.equal(limitText(found), 'GPIO3: down to -1.00 V, for 3 ms so far. The limit is -0.3 V.');
});

test('the limits themselves are allowed', () => {
  assert.deepEqual(seen(...times(9, 3.6), ...times(9, 3.6004), ...times(9, -0.3)), []);
  assert.equal(seen(...times(9, 3.61)).length, 1);
});

test('spikes of one or two steps, and ringing, are no alarm', () => {
  assert.deepEqual(seen(3.3, 400, 3.3, 3.3, 9, 9, 3.3, -50, 3.3), []);
  assert.deepEqual(seen(...times(20, 0).map((_, i) => (i % 2 ? 30 : -30))), []);
  assert.equal(seen(3.3, 9, 9, 9, 3.3).length, 1);
});

test('several events add up over many calls', () => {
  const limits = new Limits(['v(a)'], [['v(a)', 'GPIO3']]);
  let step = 0;
  for (const v of [3.3, 80, 3.3, ...times(5, 5), 3.3, ...times(5, 4), 3.3]) limits.add([{ t: (step += 1) * DT, values: [v] }]);
  const [found] = limits.found;
  assert.equal(found.volts, 5);
  assert.ok(Math.abs(found.seconds - 10 * DT) < 1e-12, `${found.seconds}`);
  assert.equal(found.now, false);
});

test('a peak that is too short for an alarm has a sentence of its own', () => {
  assert.equal(peakText('GPIO3', 1, { value: 9, held: 3.3, at: 0.003 }), 'GPIO3: 9.00 V at 3.00 ms, for one or two steps of the calculation. The limit is 3.6 V.');
  assert.match(peakText('GPIO3', -1, { value: -5, held: 0, at: 0.003 }), /-5\.00 V .* The limit is -0\.3 V/);
  assert.deepEqual([peakText('GPIO3', 1, { value: 3.6004, held: 3.3 }), peakText('GPIO3', 1, { value: 9, held: 9 }), peakText('GPIO3', -1, { value: 0, held: 3 }), peakText('GPIO3', 1, null)], [null, null, null, null], 'within, or already in found');
});
