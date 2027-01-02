// Lines and parts one after another: against textbook cases and against two tracks that somebody measured. And their files.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { chain, line, openBranch, part, reflected, scattering, series, shunt } from '../src/lines/chain.js';
import { impedance } from '../src/lines/section.js';
import { readTouchstone, writeTouchstone } from '../src/lines/touchstone.js';

const sheet = (thickness, er, loss = 0) => ({ sheets: [{ thickness, er, loss }], plane: true });
const near = (got, want, share, what = '') => assert.ok(Math.abs(got / want - 1) <= share, `${what} ${got} instead of ${want}: ${((got / want - 1) * 100).toFixed(2)} %`);

test('lines and parts one after another', () => {
  const f = 2.45e9;
  const l = { ohms: 50, eps: 3, loss: 0, width: 0 };
  const quarter = 299792458 / f / Math.sqrt(3) / 4 * 1e3;
  // no loss: what does not come back goes through, both ways alike
  const s = scattering(chain(line({ ...l, ohms: 80 }, 7, f), shunt(part.capacitor(1e-12, f)), series(part.inductor(2e-9, f))), 50);
  near(Math.hypot(...s.s11) ** 2 + Math.hypot(...s.s21) ** 2, 1, 1e-9);
  near(Math.hypot(...s.s22), Math.hypot(...s.s11), 1e-9);
  assert.ok(Math.hypot(s.s12[0] - s.s21[0], s.s12[1] - s.s21[1]) < 1e-12);
  // the right impedance sends nothing back, whatever its length
  assert.ok(Math.hypot(...scattering(line(l, 33, f), 50).s11) < 1e-12);
  // a quarter of a wave turns 100 ohm at its end into 25, and an open end into a short circuit
  const [A, B, C, D] = line(l, quarter, f);
  const at = (load) => [A[0] * load + B[0], A[1] * load + B[1], C[0] * load + D[0], C[1] * load + D[1]];
  const [a, b, c, d] = at(100);
  near(Math.hypot(a, b) / Math.hypot(c, d), 25, 1e-6);
  assert.ok(Math.hypot(...openBranch(l, quarter, f)) < 1e-6);
  // 2:1 comes back as a third, which is 0.51 dB less through
  near(reflected([1 / 3, 0]), 0.5115, 1e-3);
  assert.equal(reflected([0, 0]) < 1e-9, true);
  // parts by their impedance
  near(part.inductor(3.9e-9, f)[1], 60.04, 1e-3);
  near(-part.capacitor(1.5e-12, f)[1], 43.31, 1e-3);
  assert.deepEqual(part.resistor(50, f), [50, 0]);
});

test('two real tracks with a side branch, measured by Antmicro from 0.2 to 6 GHz: |S11| within 0.1 on average', () => {
  // sizes from the Gerber files, material from the stack-up beside them. See fixtures/gerber2ems/README.md
  const l = { ...impedance({ width: 0.185, thick: 0.035, below: sheet(0.12, 4.18, 0.02), above: null, left: null, right: null, mask: { thickness: 0.01, er: 3.8, loss: 0.02 } }, 6), width: 0.185 };
  for (const [name, before, branch, after] of [['stub-long', 9.3925, 21.1365, 27.4075], ['stub-short', 9.5, 8.377, 28.1]]) {
    const rows = readFileSync(new URL(`./fixtures/gerber2ems/${name}.csv`, import.meta.url), 'utf8').trim().split('\n').slice(1).map((r) => r.split(',').map(Number));
    assert.equal(rows.length, 200);
    const sizes = rows.map(([mhz, re, im]) => { const f = mhz * 1e6; return [Math.hypot(...scattering(chain(line(l, before, f), shunt(openBranch(l, branch, f)), line(l, after, f)), 50).s11), Math.hypot(re, im)]; });
    const away = Math.sqrt(sizes.reduce((sum, [got, want]) => sum + (got - want) ** 2, 0) / sizes.length);
    assert.ok(away < 0.1, `${name}: ${away}`);
    // the same without the branch is far off, so the test does notice what the track looks like
    const without = Math.sqrt(rows.reduce((sum, [mhz, re, im]) => sum + (Math.hypot(...scattering(line(l, before + after, mhz * 1e6), 50).s11) - Math.hypot(re, im)) ** 2, 0) / rows.length);
    assert.ok(without > 0.3, `${name}: ${without}`);
  }
});

test('Touchstone files: written and read again, in every form', () => {
  const points = [1e9, 2e9].map((hz, i) => ({ hz, s11: [0.1, -0.2], s21: [0.5 + i, 0.1], s12: [0.4, 0.3], s22: [-0.1, 0] }));
  const text = writeTouchstone(points, 90, ['two\nlines']);
  assert.match(text, /^! two\n! lines\n# HZ S RI R 90\n1000000000 0.1 -0.2 0.5 0.1 0.4 0.3 -0.1 0\n/); // s21 before s12
  assert.deepEqual(readTouchstone(text, 2), { ohms: 90, points });
  const one = readTouchstone('! a comment\n# MHz S DB R 50\n2450 -6.0206 90 ! end\n2500 0 180', 1);
  assert.deepEqual([one.ohms, one.points.map((p) => p.hz)], [50, [2.45e9, 2.5e9]]);
  near(one.points[0].s11[1], 0.5, 1e-5);
  // without a line of options: GHz, size and angle, 50 ohm
  near(readTouchstone('1 0.5 60', 1).points[0].s11[0], 0.25, 1e-9);
  // a row over two lines, and the noise of an amplifier behind the points
  assert.equal(readTouchstone('# GHZ S RI R 50\n1 0 0 1 0\n0 0 0 0\n2 0 0 1 0 0 0 0 0\n0.5 1 0.4 20 0.2', 2).points.length, 2);
  assert.throws(() => readTouchstone('[Version] 2.0', 1), /Line 1: this is version 2/);
  assert.throws(() => readTouchstone('# GHZ Z RI R 50\n1 2 3', 1), /not Z/);
  assert.throws(() => readTouchstone('1 a 3', 1), /Line 1 has something that is no number/);
  assert.throws(() => readTouchstone('1 2', 1), /do not fit/);
  assert.throws(() => readTouchstone('# GHZ S RI R 50', 1), /no points/);
  assert.throws(() => readTouchstone('1 2 3', 3), /Only \.s1p and \.s2p/);
});
