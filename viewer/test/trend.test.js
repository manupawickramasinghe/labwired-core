import assert from 'node:assert/strict';
import { test } from 'node:test';
import { History } from '../src/trend.js';

test('lowest, highest and average since the start, also of readings that left the line', () => {
  const history = new History(3);
  for (const v of [10, 2, 4, 6, 8]) history.add(v);
  assert.deepEqual([history.min, history.max, history.average], [2, 10, 6]);
  assert.deepEqual(history.last, [4, 6, 8]);
  history.clear();
  assert.deepEqual([history.min, history.max, history.average, history.last], [null, null, null, []]);
});

test('the line ends at the right with the newest reading, and fills the height', () => {
  const history = new History(3);
  for (const v of [4, 6, 8]) history.add(v);
  assert.deepEqual(history.line(100, 22), [[0, 21], [50, 11], [100, 1]]);
});

test('a reading that hardly moves is a flat line in the middle, not a mountain', () => {
  const history = new History(4);
  for (const v of [230, 230.001, 230]) history.add(v);
  for (const [, y] of history.line(100, 22)) assert.ok(Math.abs(y - 11) < 0.1, `${y}`);
});
