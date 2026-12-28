import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Waves, thin } from '../src/waves.js';

const sine = (from, to, amplitude) => {
  const out = [];
  for (let i = from; i < to; i++) out.push({ t: i * 20e-6, values: [amplitude * Math.sin(2 * Math.PI * 50 * i * 20e-6) + 5, 5] });
  return out;
};

test('a 325 V peak sine reads 230 V, measured between two points', () => {
  const w = new Waves(['l', 'n']);
  w.add(sine(0, 3000, 325.269));
  assert.ok(Math.abs(w.rms('l - n') - 230) < 0.1, w.rms('l - n'));
});

test('no reading before one whole period has been seen', () => {
  const w = new Waves(['l', 'n']);
  assert.equal(w.rms('l - n'), null);
  w.add(sine(0, 500, 325));
  assert.equal(w.rms('l - n'), null);
});

test('keeps only the last 40 ms, however it arrives', () => {
  const w = new Waves(['l', 'n']);
  for (let i = 0; i < 20_000; i += 700) w.add(sine(i, i + 700, 1));
  const span = w.samples.at(-1).t - w.samples[0].t;
  assert.ok(span <= 0.04 && span > 0.0399, span);
});

test('a waveform that does not exist is an error, not a flat line', () => {
  assert.throws(() => new Waves(['l']).series('x'), /no waveform "x"/);
});

test('thinning keeps the peaks, the order and the point limit', () => {
  const values = Array.from({ length: 2000 }, (_, i) => Math.sin(i / 60));
  values[777] = 9; // one short spike must not disappear
  const points = thin(values, 280);
  assert.ok(points.length <= 282, points.length);
  assert.ok(points.includes(777));
  assert.deepEqual(points, [...points].sort((a, b) => a - b));
  assert.deepEqual(thin([1, 2, 1], 280), [0, 1, 2]);
});
