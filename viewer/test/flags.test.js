// The flags for the highest and the lowest value find a free place.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeFlags } from '../src/flags.js';

const size = { w: 800, h: 500 };
const label = { w: 110, h: 36 };
const boxes = (flags, taken, view = size) => placeFlags(flags, view, taken).map((p) => ({ ...p, ...label }));
const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (box, view = size) => box.x >= 0 && box.y >= 0 && box.x + box.w <= view.w && box.y + box.h <= view.h;

test('two flags at the same place stand beside each other, and do not cover the place', () => {
  const flags = [{ x: 400, y: 250, ...label }, { x: 404, y: 252, ...label }];
  const [a, b] = boxes(flags);
  assert.ok(!meet(a, b));
  for (const box of [a, b]) {
    assert.ok(inside(box));
    assert.ok(!meet(box, { x: 395, y: 245, w: 14, h: 12 }));
  }
});

test('wherever the place is, the flag stays in the view, and off the legend and the title', () => {
  const taken = [{ x: 0, y: 0, w: 260, h: 80 }, { x: 710, y: 60, w: 90, h: 380 }];
  for (let x = 10; x < 800; x += 60) {
    for (let y = 10; y < 500; y += 60) {
      const [box] = boxes([{ x, y, ...label }], taken);
      assert.ok(inside(box), `${x}, ${y}: ${JSON.stringify(box)}`);
      for (const other of taken) assert.ok(!meet(box, other), `${x}, ${y}: ${JSON.stringify(box)}`);
    }
  }
});

test('a flag keeps its side while the board turns a little', () => {
  let was;
  const seen = [];
  for (let x = 380; x < 420; x += 2) {
    const [box] = placeFlags([{ x, y: 250, ...label, was }], size);
    was = { dx: box.x - x, dy: box.y - 250 };
    seen.push(`${Math.round(was.dx)} ${Math.round(was.dy)}`);
  }
  assert.equal(new Set(seen).size, 1);
});

test('on a small screen there is still a place', () => {
  const view = { w: 280, h: 260 };
  const [a, b] = boxes([{ x: 60, y: 200, ...label }, { x: 200, y: 60, ...label }], [], view);
  assert.ok(inside(a, view) && inside(b, view) && !meet(a, b));
});
