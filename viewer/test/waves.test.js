import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Waves, reading, scale, thin, withUnit } from '../src/waves.js';

const STEP = 20e-6;
const wave = (from, to, amplitude, offset = 0) => {
  const out = [];
  for (let i = from; i < to; i++) out.push({ t: i * STEP, values: [amplitude * Math.sin(2 * Math.PI * 50 * i * STEP) + 5 + offset, 5] });
  return out;
};
const filled = (...a) => { const w = new Waves(['l', 'n']); w.add(wave(0, 3000, ...a)); return w; };
const near = (a, b, by) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);

test('a 325 V peak sine reads 230 V AC, 0 V DC and 650 V peak to peak between two leads', () => {
  const w = filled(325.269);
  near(reading(w, { red: 'l', black: 'n', mode: 'ac' }), 230, 0.1);
  near(reading(w, { red: 'l', black: 'n', mode: 'dc' }), 0, 0.5);
  near(reading(w, { red: 'l', black: 'n', mode: 'pp' }), 650.5, 0.5);
});

test('AC ignores a steady part, DC shows only that, and swapped leads change the sign', () => {
  const w = filled(1, 2);
  near(reading(w, { red: 'l', black: 'n', mode: 'ac' }), 0.7071, 0.001);
  near(reading(w, { red: 'l', black: 'n', mode: 'dc' }), 2, 0.01);
  near(reading(w, { red: 'n', black: 'l', mode: 'dc' }), -2, 0.01);
  near(reading(w, { red: 'n', mode: 'dc' }), 5, 1e-9); // no black lead: the board's ground
});

test('no reading before one whole period has been seen', () => {
  const w = new Waves(['l', 'n']);
  assert.equal(reading(w, { red: 'l', mode: 'ac' }), null);
  w.add(wave(0, 500, 325));
  assert.equal(reading(w, { red: 'l', mode: 'ac' }), null);
});

test('keeps only the last 100 ms, however it arrives', () => {
  const w = new Waves(['l', 'n']);
  for (let i = 0; i < 20_000; i += 700) w.add(wave(i, i + 700, 1));
  const span = w.end - w.samples[0].t;
  assert.ok(span <= 0.1 && span > 0.0999, span);
});

test('a waveform that does not exist is an error, not a flat line', () => {
  assert.throws(() => new Waves(['l']).between('x'), /no waveform "x"/);
});

test('readings are written the way a meter shows them', () => {
  const cases = [[230.04, 'V', '230.0 V'], [3.9912, 'A', '3.991 A'], [0.0754, 'V', '75.40 mV'], [1234, 'V', '1.234 kV'], [2e-7, 'A', '0.00 A'], [2e-5, 'A', '20.00 µA'], [-0.5, 'V', '-500.0 mV'], [null, 'V', '–']];
  for (const [value, unit, text] of cases) assert.equal(withUnit(value, unit), text);
});

test('the scope picks 1-2-5 steps that fit the wave on the screen', () => {
  for (const [low, high] of [[-325, 325], [0.131, 0.839], [3.3, 3.3], [-1e-7, 2e-7], [0, 6], [286, 311]]) {
    const { step, middle } = scale(low, high);
    assert.match(step.toExponential(3), /^(1|2|5)\.000e/);
    assert.ok(high <= middle + 4 * step && low >= middle - 4 * step, `${low}..${high}: ${step} around ${middle}`);
  }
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
