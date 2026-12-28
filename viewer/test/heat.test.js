import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { heat } from '../projects/espurna-v2/heat.js';
import { SCALE, degreesText, heatColour, heatOf, powerText } from '../src/heat.js';
import { Waves } from '../src/waves.js';

const amps = (rms, steady = 0) => {
  const w = new Waves(['board.i(VAM)']);
  w.add(Array.from({ length: 3000 }, (_, i) => ({ t: i * 20e-6, values: [steady + rms * Math.SQRT2 * Math.sin(2 * Math.PI * 50 * i * 20e-6)] })));
  return w;
};
const near = (a, b, by = 1e-3) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < by, `${a} is not ${b}`));
const part = (name) => heat.find((p) => p.name.startsWith(name));
const [off, on] = [() => 0, () => 1];

test('a current warms a resistance: 4 A through 10 mOhm is 0.16 W, and at 50 degrees per watt 8 above the air', () => {
  const p = { causes: [{ wire: 'board.i(VAM)', ohms: [0.01, 0.01] }], perWatt: [50, 50] };
  const { watts, celsius } = heatOf(p, amps(4), on, 25);
  near(watts, [0.16, 0.16]);
  near(celsius, [33, 33], 0.05);
  near(heatOf(p, amps(0, 4), on, 25).watts, [0.16, 0.16]); // a steady current heats just as much
});

test('causes add up, ranges stay ranges, and a cause can depend on a pin', () => {
  const p = { causes: [{ watts: [1, 2] }, { watts: [0.5, 0.5], gpio: 10 }], perWatt: [10, 20] };
  near(heatOf(p, amps(0), off, 20).celsius, [30, 60]);
  near(heatOf(p, amps(0), on, 20).celsius, [35, 70]);
});

test('nothing is shown before a current is known, or where no figure exists', () => {
  assert.deepEqual(heatOf(part('U2'), new Waves(['board.i(VAM)']), on, 25), { watts: null, celsius: null });
  const chip = part('U5');
  assert.equal(degreesText(chip, heatOf(chip, amps(0), on, 25).celsius), 'not known');
});

test('the ESPurna parts, worked out by hand from the datasheets', () => {
  const at = (name, level) => heatOf(part(name), amps(3.99), level, 25);
  near(at('K1', on).celsius, [50.2, 50.2], 0.1); // coil graph: about 25 above the air at 0.36 W
  near(at('K1', off).celsius, [25, 25]);
  near(at('U2', on).watts, [0.0691, 0.0841]); // 3.99 A squared x 1.2 mOhm + 50 to 65 mW
  near(at('U3', on).watts, [0.0641, 0.1026]);
  near(at('U3', on).celsius, [28.5, 34.2], 0.1);
  near(at('U5', on).watts, [0.0759, 0.0924]);
  for (const p of heat) assert.match(p.note, /datasheet/, p.name);
});

test('text for power and temperature', () => {
  assert.equal(powerText([0.36, 0.36]), '360 mW');
  assert.equal(powerText([0.0641, 0.1026]), '64 to 103 mW');
  assert.equal(powerText([0.9, 1.25]), '0.90 to 1.25 W');
  assert.equal(powerText(null), '–');
  assert.equal(degreesText({ perWatt: [1, 1], atLeast: true }, [50.2, 50.2]), '50 °C or more');
  assert.equal(degreesText({ perWatt: [1, 2] }, [28.5, 34.2]), '29 to 34 °C');
});

test('colours run from dark to bright, stop at the ends, and take the warm end of a range', () => {
  assert.equal(heatColour(null), null);
  assert.equal(heatColour([20, 20]), SCALE.colours[0]);
  assert.equal(heatColour([-10, 5]), SCALE.colours[0]);
  assert.equal(heatColour([60, 60]), SCALE.colours[2]);
  assert.equal(heatColour([25, 60]), SCALE.colours[2]);
  assert.equal(heatColour([300, 400]), SCALE.colours[4]);
  const light = (c) => [1, 3, 5].reduce((sum, k, i) => sum + parseInt(c.slice(k, k + 2), 16) * [0.2126, 0.7152, 0.0722][i], 0);
  for (let t = 21; t <= 100; t++) assert.ok(light(heatColour([t, t])) > light(heatColour([t - 1, t - 1])), `${t} °C is not brighter than ${t - 1}`);
});

test('every part with heat figures is on the 3D board', () => {
  const { models } = JSON.parse(readFileSync(new URL('../../models3d/models.json', import.meta.url)));
  const { labels } = models.find((m) => m.id === 'espurna-h-v2');
  for (const p of heat) assert.ok(labels[p.ref] && p.name.startsWith(`${p.ref} `), p.name);
});
