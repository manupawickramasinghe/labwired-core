// The range of a legend and its round values.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { niceRange, placeIn, prefixFor, rangeOf, rgbOf, steadyRange, ticksOf } from '../src/result-range.js';

test('round values around a result', () => {
  assert.deepEqual(niceRange(25, 47), { low: 25, high: 50 });
  assert.deepEqual(ticksOf(25, 50), [25, 30, 35, 40, 45, 50]);
  assert.deepEqual(niceRange(0, 57.1), { low: 0, high: 60 });
  assert.deepEqual(ticksOf(0, 60), [0, 10, 20, 30, 40, 50, 60]);
  assert.deepEqual(niceRange(0, 0.0493), { low: 0, high: 0.05 });
  assert.deepEqual(ticksOf(0, 0.05), [0, 0.01, 0.02, 0.03, 0.04, 0.05]);
});

test('a board 1 degree warmer than the air gets a range of 10 degrees, so its colour stays at the dark end', () => {
  const { low, high } = niceRange(25, 26, 10);
  assert.deepEqual([low, high], [24, 36]); // steps of 2
  const range = rangeOf({ low, high, scale: 'warm', unit: '°C' });
  assert.ok(placeIn(range, 26) < 0.2);
});

test('5 to 9 marks for any range, all of them round and inside', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 3000; i++) {
    const low = (random() - 0.5) * 10 ** Math.floor(random() * 7 - 3);
    const high = low + random() * 10 ** Math.floor(random() * 7 - 3) + 1e-6 * Math.abs(low);
    const nice = niceRange(low, high);
    assert.ok(nice.low <= low + 1e-9 && nice.high >= high - 1e-9, `${low}..${high}: ${JSON.stringify(nice)}`);
    for (const [a, b] of [[low, high], [nice.low, nice.high]]) {
      const ticks = ticksOf(a, b);
      assert.ok(ticks.length >= 5 && ticks.length <= 9, `${a}..${b}: ${ticks}`);
      assert.ok(ticks[0] >= a - 1e-6 * (b - a) && ticks.at(-1) <= b + 1e-6 * (b - a), `${a}..${b}: ${ticks}`);
    }
  }
});

test('numbers of the legend have the digits that they need, and the unit fits them', () => {
  assert.deepEqual(prefixFor(0.0493, 'V'), { by: 1000, unit: 'mV' });
  assert.deepEqual(prefixFor(0.00002, 'V'), { by: 1e6, unit: 'µV' });
  assert.deepEqual(prefixFor(0.5, 'A/mm²'), { by: 1, unit: 'A/mm²' });
  assert.deepEqual(prefixFor(12, 'V'), { by: 1, unit: 'V' });
  const texts = (range) => range.ticks.map((t) => range.text(t));
  const drop = rangeOf({ low: 0, high: 0.05, scale: 'amount', unit: 'V' });
  assert.deepEqual([drop.unit, ...texts(drop)], ['mV', '0', '10', '20', '30', '40', '50']);
  assert.deepEqual(texts(rangeOf({ low: 0, high: 0.5, scale: 'amount', unit: 'A/mm²' })), ['0.0', '0.1', '0.2', '0.3', '0.4', '0.5']);
  assert.equal(drop.text(0.01234, 1), '12.3', 'one digit more for a reading');
  assert.deepEqual(ticksOf(3, 3), []);
});

test('smooth colours follow the value, and in steps they change only at the marks', () => {
  const smooth = rangeOf({ low: 0, high: 50, scale: 'amount', unit: 'V' });
  const steps = rangeOf({ low: 0, high: 50, scale: 'amount', unit: 'V', stepped: true });
  assert.equal(placeIn(smooth, 25), 0.5);
  assert.equal(placeIn(smooth, 99), 1);
  assert.deepEqual([0, 9.9, 10, 19, 45, 50, 60].map((v) => placeIn(steps, v)), [0, 0, 0.25, 0.25, 1, 1, 1]);
  assert.deepEqual(rgbOf(steps, 11), rgbOf(steps, 19));
  assert.notDeepEqual(rgbOf(smooth, 11), rgbOf(smooth, 19));
});

test('the range stays while the result only wobbles, and follows when it leaves or shrinks', () => {
  const first = steadyRange(null, 0, 47);
  assert.deepEqual(first, { low: 0, high: 50 });
  assert.equal(steadyRange(first, 0, 38), first);
  assert.deepEqual(steadyRange(first, 0, 51), { low: 0, high: 60 });
  assert.deepEqual(steadyRange(first, 0, 9), { low: 0, high: 10 });
  const cool = steadyRange(null, 25, 26, 10);
  assert.equal(steadyRange(cool, 25, 25.4, 10), cool, 'the smallest span is not made smaller');
});
