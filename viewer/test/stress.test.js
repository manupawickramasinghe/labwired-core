import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadsOf, ratedAmps, ratedVolts } from '../src/part-limits.js';
import { Stress } from '../src/stress.js';

const run = (values, options) => { const s = new Stress({ step: 1e-3 }); const track = s.watch({ read: ([v]) => v, ...options }); s.add(values.map((v, i) => ({ t: i * 1e-3, values: [v] }))); return { s, track }; };

test('beyond a limit for three steps is over it, a single step is not sure, and at a coil it is real', () => {
  const [short, long] = [[1, 1, 50, 1, 1], [1, 50, 60, 55, 1]].map((values) => run(values, { high: 30 }).track.high);
  assert.deepEqual([short.judge(), short.judge(true), long.judge()], ['unsure', 'over', 'over']);
  assert.deepEqual([short.worst(true).value, short.worst(true).at], [50, 2e-3]);
  assert.equal(long.worst().value, 50, 'what lasted for three steps');
  assert.equal(run([1, 2, 29.9], { high: 30 }).track.high.judge(), 'within');
});

test('averages over a period, and steps that are missing', () => {
  // 0 and 2 V in turn: 1 on average, 1.414 as RMS
  const values = Array.from({ length: 41 }, (_, i) => (i % 2 ? 2 : 0));
  assert.ok(Math.abs(run(values, { high: 9, mean: 'average', period: 0.02 }).track.mean.value - 1) < 0.06);
  assert.ok(Math.abs(run(values, { high: 9, mean: 'rms', period: 0.02 }).track.mean.value - Math.SQRT2) < 0.06);
  const s = new Stress({ step: 1e-3 });
  s.add([{ t: 0, values: [] }, { t: 1e-3, values: [] }, { t: 5e-3, values: [] }]);
  assert.equal(s.missing, 3);
});

test('limits come with their source, and nothing is guessed', () => {
  const number = Number;
  const q = loadsOf({ ref: 'Q1', value: 'AO3400A' }, [['MQ1', 'd', 'g', '0', '0', 'AO3400']], number);
  assert.ok(q.loads.some((l) => l.what === 'drain to source' && l.high === 30 && /datasheet/.test(l.source)));
  assert.match(loadsOf({ ref: 'Q2', value: 'XYZ' }, [['MQ2', 'd', 'g', '0', '0', 'X']], number).why, /no datasheet/);
  assert.match(loadsOf({ ref: 'C1', value: '10u' }, [['C1', 'a', '0', '1e-5']], number).why, /volts/);
  assert.deepEqual([ratedVolts('22u 10V'), ratedVolts('100n'), ratedVolts('5V 10V'), ratedAmps('T1A 250V'), ratedAmps('500mA'), ratedAmps('SF70E')], [10, null, null, 1, 0.5, null]);
});
