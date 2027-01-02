// The field calculation of a cross-section: against formulas that are exact, and where it has to refuse.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coplanar, microstrip, stripline, striplinePair } from '../src/lines/known.js';
import { impedance, sectionOf, trackShape } from '../src/lines/section.js';

const sheet = (thickness, er, loss = 0) => ({ sheets: [{ thickness, er, loss }], plane: true });
const track = (more) => ({ thick: 0, above: null, left: null, right: null, ...more });
const near = (got, want, share, what = '') => assert.ok(Math.abs(got / want - 1) <= share, `${what} ${got} instead of ${want}: ${((got / want - 1) * 100).toFixed(2)} %`);

test('a track between two planes, against the exact formula: within 1 %', () => {
  for (const [w, b, er] of [[0.2, 0.5, 4.5], [0.5, 0.5, 4.5], [0.1, 0.8, 3.66]]) {
    const found = impedance(track({ width: w, below: sheet(b / 2, er), above: sheet(b / 2, er) }));
    near(found.ohms, stripline(w, b, er), 0.01, `${w} mm`);
    near(found.eps, er, 1e-6, 'one material all round');
  }
});

test('a pair between two planes, against the exact formula: within 1 %, and the two together make twice one', () => {
  for (const [w, s, b, er] of [[0.15, 0.15, 0.5, 4.5], [0.2, 0.1, 0.5, 4.5]]) {
    const pair = track({ width: w, below: sheet(b / 2, er), above: sheet(b / 2, er), pair: { gap: s } });
    const found = impedance(pair);
    const known = striplinePair(w, s, b, er);
    near(found.ohms, known.odd, 0.01, 'odd');
    assert.equal(found.pair, 2 * found.ohms);
    const shape = trackShape(pair, 1);
    near(sectionOf(shape, shape.narrow / 11, 2).ohms, known.even, 0.01, 'even');
  }
  // far apart they do not feel each other
  near(impedance(track({ width: 0.2, below: sheet(0.25, 4.5), above: sheet(0.25, 4.5), pair: { gap: 1.5 } })).ohms, stripline(0.2, 0.5, 4.5), 0.01, 'far apart');
});

test('a track over a plane: impedance and speed within 1 % of Hammerstad and Jensen', () => {
  for (const [w, h, er] of [[0.36, 0.21, 4.4], [2.98, 1.53, 4.4], [0.2, 1.53, 4.4], [0.11, 0.0994, 4.1]]) {
    const [found, known] = [impedance(track({ width: w, below: sheet(h, er) })), microstrip(w, h, er)];
    near(found.ohms, known.ohms, 0.01, `${w} over ${h} mm`);
    near(found.eps, known.eps, 0.01, 'eps');
  }
});

test('ground beside the track and below it: within 2 % of the usual formula, which is itself not exact', () => {
  for (const [w, g, h, er] of [[0.25, 0.22, 0.2104, 4.4], [0.3, 0.22, 0.5333, 4.4], [0.62, 0.2, 1.53, 4.5]]) near(impedance(track({ width: w, below: sheet(h, er), left: g, right: g })).ohms, coplanar(w, g, h, er).ohms, 0.02, `${w} mm`);
});

test('cells of half the size change the answer by less than 1 %', () => {
  const real = { width: 0.25, thick: 0.035, below: sheet(0.2104, 4.4), above: null, left: 0.2, right: 0.2, mask: { thickness: 0.015, er: 3.8 } };
  for (const t of [real, { ...real, left: null, right: null, pair: { gap: 0.2 } }]) {
    const shape = trackShape(t, t.pair ? -1 : 1);
    const [one, two] = [11, 22].map((cells) => sectionOf(shape, shape.narrow / cells, t.pair ? 2 : 1).ohms);
    near(one, two, 0.01);
  }
});

test('what makes an impedance larger or smaller goes the right way', () => {
  const plain = { width: 0.3, thick: 0.035, below: sheet(0.21, 4.4), above: null, left: null, right: null, mask: null };
  const { ohms } = impedance(plain);
  for (const [what, more, up] of [
    ['wider', { width: 0.4 }, false], ['further from the plane', { below: sheet(0.3, 4.4) }, true], ['a denser material', { below: sheet(0.21, 4.8) }, false],
    ['thicker copper', { thick: 0.07 }, false], ['a mask over it', { mask: { thickness: 0.015, er: 3.8 } }, false], ['ground beside it', { left: 0.15, right: 0.15 }, false],
    ['ground on one side only', { left: 0.15 }, false], ['a plane above it too', { above: sheet(0.21, 4.4) }, false],
  ]) { const other = impedance({ ...plain, ...more }).ohms; assert.ok(up ? other > ohms * 1.005 : other < ohms * 0.998, `${what}: ${other} and ${ohms}`); }
  // a side does not matter, and neither does it which way round the board lies
  near(impedance({ ...plain, left: 0.15 }).ohms, impedance({ ...plain, right: 0.15 }).ohms, 1e-9);
  // the loss of the material, for the part of the field that is in it
  const lossy = impedance({ ...plain, below: sheet(0.21, 4.4, 0.02) });
  assert.ok(lossy.loss > 0.015 && lossy.loss < 0.02, `${lossy.loss}`);
});

test('where the method does not hold it says so, and gives no number', () => {
  assert.throws(() => impedance({ ...track({ width: 0.2 }), below: { sheets: [{ thickness: 1.5, er: 4.5 }], plane: false } }), /no ground near this track/);
  const thick = track({ width: 3, below: sheet(1.53, 4.4) });
  assert.throws(() => impedance(thick, 10), /more than a tenth of a wavelength at 10 GHz/);
  assert.ok(impedance(thick, 1).ohms > 45);
});
