// From the layers of a board to a cross-section, and the boards that makers usually sell.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { impedance } from '../src/lines/section.js';
import { statedStack, trackOn, usualStacks, viaIn } from '../src/lines/stacks.js';

const near = (got, want, share, what = '') => assert.ok(Math.abs(got / want - 1) <= share, `${what} ${got} instead of ${want}: ${((got / want - 1) * 100).toFixed(2)} %`);

test('a stated stack-up: a via is as long as KiCad counts it, with the copper of both layers. One that is not stated is none', () => {
  const file = { stated: true, layers: [0.035, 0.0152, 0.0152, 0.035].map((thickness) => ({ thickness })), mask: { front: { thickness: 0.01, er: null }, back: null }, gaps: [[0.21, 4.4], [1.065, 4.6], [0.21, 4.4]].map(([thickness, er]) => ({ thickness, er, loss: null })) };
  const stack = statedStack(file);
  assert.ok(Math.abs(viaIn(stack)(0, 3) - (0.21 + 1.065 + 0.21 + 0.035 * 2 + 0.0152 * 2)) < 1e-9);
  assert.deepEqual([stack.mask, stack.gaps[0]], [{ thickness: 0.01, er: 3.8, loss: 0.02 }, { thickness: 0.21, er: 4.4, loss: 0.02 }]);
  assert.equal(statedStack({ ...file, stated: false }), null);
});

test('usual boards add up to their thickness, for every number of layers', () => {
  for (const count of [2, 4, 6, 8]) for (const s of usualStacks(count, 1.6)) assert.ok(Math.abs(s.gaps.reduce((sum, g) => sum + g.thickness, 0) + count * 0.035 - 1.6) < 1e-9 && s.gaps.every((g) => g.thickness > 0.05), `${count}: ${s.name}`);
  assert.deepEqual([usualStacks(2).length, usualStacks(4).length], [1, 3]);
});

test('on the back of a board the cross-section is the same as on the front, turned over', () => {
  const [stack] = usualStacks(4);
  const piece = { width: 0.3, near: 0.2, far: 0.2, gap: null };
  const [front, back] = [trackOn(stack, { ...piece, layer: 0, up: null, down: 1 }), trackOn(stack, { ...piece, layer: 3, up: 2, down: null })];
  assert.deepEqual(back, front);
  // a layer without copper there does not count as a plane: the next one does
  const deep = trackOn(stack, { ...piece, layer: 0, up: null, down: 2 });
  assert.deepEqual([deep.below.plane, deep.below.sheets.length], [true, 3]);
  const none = trackOn(stack, { ...piece, layer: 0, up: null, down: null });
  assert.equal(none.below.plane, false);
  const inner = trackOn(stack, { ...piece, layer: 1, up: 0, down: 2 });
  assert.deepEqual([inner.mask, inner.above.plane, inner.below.plane], [null, true, true]);
});

test('the walkie and the solar board of the plan: 0.25 mm and 0.3 mm on three usual boards of four layers', () => {
  const found = [0.25, 0.3].map((width) => usualStacks(4).map(({ gaps, mask }) => impedance({ width, thick: 0.035, below: { sheets: [gaps[0]], plane: true }, above: null, left: 0.2, right: 0.2, mask }).ohms));
  for (const [i, row] of [[37, 52, 65], [34, 48, 61]].entries()) for (const [k, want] of row.entries()) near(found[i][k], want, 0.02, usualStacks(4)[k].name);
});
