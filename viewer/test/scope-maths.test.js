// What the oscilloscope measures, against calculations by hand.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { between, crossings, csvOf, hzText, measure, startOfScreen, stepsBetween, timeText, valueAtTime } from '../src/scope-maths.js';
import { Waves } from '../src/waves.js';

const STEP = 20e-6;
const waveOf = (f, samples = 3000, step = STEP) => { const t = Array.from({ length: samples }, (_, i) => i * step); return { t, v: t.map(f) }; };
const near = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);
const sine = (hz, amplitude, steady = 0) => (t) => steady + amplitude * Math.sin(2 * Math.PI * hz * t);
/** 0 V and 3.3 V, high for a part of each period; the edges are one sample long */
const pwm = (hz, duty) => (t) => ((t * hz + 1e-9) % 1 < duty ? 3.3 : 0);

test('steps are 1, 2 and 5 with zeros', () => {
  assert.deepEqual(stepsBetween(50e-6, 2e-3), [50e-6, 100e-6, 200e-6, 500e-6, 1e-3, 2e-3]);
  assert.deepEqual(stepsBetween(0.5, 20), [0.5, 1, 2, 5, 10, 20]);
});

test('a sine of 50 Hz: 1 V amplitude on 2 V', () => {
  const m = measure(waveOf(sine(50, 1, 2)));
  near(m.peak, 2, 1e-3);
  near(m.mean, 2, 1e-4);
  near(m.rms, Math.sqrt(4 + 0.5), 1e-4); // the square root of steady² + amplitude² / 2
  near(m.hz, 50, 0.01);
  near(m.duty, 0.5, 1e-3);
});

test('only whole periods count: the mean of a sine that is cut off is still 0', () => {
  const m = measure(waveOf(sine(50, 325), 2700)); // 2.7 periods
  near(m.mean, 0, 0.05);
  near(m.rms, 325 / Math.SQRT2, 0.05);
});

test('PWM of 1 kHz at 3.3 V, on for 0.3 of the time', () => {
  const m = measure(waveOf(pwm(1000, 0.3)));
  near(m.hz, 1000, 0.1);
  near(m.duty, 0.3, 0.002);
  near(m.mean, 0.99, 0.007);
  near(m.rms, 3.3 * Math.sqrt(0.3), 0.03);
  assert.deepEqual([m.low, m.high], [0, 3.3]);
});

test('a steady voltage has no frequency, and one crossing is not a period', () => {
  assert.deepEqual(measure(waveOf(() => 3.3, 100)), { low: 3.3, high: 3.3, peak: 0, mean: measure(waveOf(() => 3.3, 100)).mean, rms: measure(waveOf(() => 3.3, 100)).rms, hz: null, duty: null });
  near(measure(waveOf(() => 3.3, 100)).rms, 3.3, 1e-9);
  assert.equal(measure(waveOf((t) => (t > 0.01 ? 5 : 0))).hz, null);
  assert.equal(measure({ t: [], v: [] }), null);
});

test('crossings lie between the samples, and noise at the level does not count twice', () => {
  assert.deepEqual(crossings({ t: [0, 1, 2, 3], v: [-1, 3, -1, 3] }, 0), [0.25, 2.25]);
  assert.deepEqual(crossings({ t: [0, 1, 2, 3], v: [-1, 3, -1, 3] }, 0, 'falling'), [1.75]);
  let seed = 3;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.1;
  const noisy = waveOf((t) => sine(50, 1)(t) + noise());
  assert.equal(crossings(noisy, 0, 'rising', 0.1).length, 2); // 60 ms, and the wave starts at the level
  near(measure(noisy).hz, 50, 0.3);
});

test('the trigger puts the last crossing in the middle of the screen', () => {
  const wave = waveOf(sine(50, 1, 1), 4000); // 80 ms, upwards through 1 V at 0, 20, 40, 60 ms
  const up = startOfScreen(wave, {}, 0.02);
  near(up.at, 0.06, 1e-5);
  near(up.from, 0.05, 1e-5);
  near(up.level, 1, 1e-3);
  near(startOfScreen(wave, { slope: 'falling' }, 0.02).at, 0.05 + 0, 1e-5);
  near(startOfScreen(wave, { level: 1.5 }, 0.02).at, 0.06 + Math.asin(0.5) / (2 * Math.PI * 50), 1e-5);
  near(startOfScreen(wave, {}, 0.05).at, 0.04, 1e-5, 'half a screen must follow');
  const never = startOfScreen(wave, { level: 7 }, 0.02);
  assert.equal(never.at, null);
  near(never.from, 0.05998, 1e-5, 'then the latest moment is shown');
  assert.equal(startOfScreen(waveOf(() => 3.3), {}, 0.02).at, null);
});

test('two cursors: the difference in time and voltage', () => {
  const ramp = waveOf((t) => 100 * t);
  const { seconds, hz, value } = between(ramp, 0.01, 0.03);
  near(seconds, 0.02, 1e-12);
  near(hz, 50, 1e-9);
  near(value, 2, 1e-9);
  assert.equal(between(ramp, 0.01, 0.01).hz, null);
  assert.equal(between(ramp, 0.01, 9).value, null, 'beyond the wave');
  near(valueAtTime(ramp, 0.010007), 1.0007, 1e-9);
});

test('the table for a spreadsheet has the samples on the screen', () => {
  const t = [0, 0.001, 0.002, 0.003];
  assert.equal(csvOf([{ name: '3.3 V rail', unit: 'V', t, v: [3.3, 3.2, 3.1, 3.3] }, { name: 'Lamp, red', unit: 'A', t, v: [0, 0.01, 0.0200000001, 0] }], 0.001, 0.002),
    'Time (s),3.3 V rail (V),"Lamp, red (A)"\n0.001,3.2,0.01\n0.002,3.1,0.02\n');
});

test('times and frequencies as they are said', () => {
  assert.equal(timeText(0.0021), '2.10 ms');
  assert.equal(timeText(0.005, 0), '5 ms');
  assert.equal(timeText(0.0002, 0), '200 µs');
  assert.equal(timeText(-0.02), '-20.0 ms');
  assert.deepEqual([49.98, 1000, 2.5e6, 7.1234, null].map(hzText), ['49.98 Hz', '1.000 kHz', '2.500 MHz', '7.123 Hz', '–']);
});

test('the part of a wave for the screen has one sample more on each side', () => {
  const waves = new Waves(['a', 'b'], 10);
  waves.add([0, 1, 2, 3, 4, 5].map((t) => ({ t, values: [t * 10, 1] })));
  assert.deepEqual(waves.window('a', '', 1.5, 3.5), { t: [1, 2, 3, 4], v: [10, 20, 30, 40] });
  assert.deepEqual(waves.window('a', 'b', 4, 9).v, [39, 49]);
});
