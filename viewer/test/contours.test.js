// The smooth map of the board and the lines of equal temperature on it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contours, smooth, valueAt } from '../src/contours.js';

const mapOf = (columns, rows, f, board = () => true) => {
  const each = (g) => Array.from({ length: columns * rows }, (_, i) => g(i % columns, Math.floor(i / columns)));
  return { columns, rows, degrees: Float32Array.from(each((c, r) => (board(c, r) ? f(c, r) : 0))), on: Uint8Array.from(each((c, r) => (board(c, r) ? 1 : 0))) };
};
const near = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);

test('a slope stays a slope, and no value goes beyond the map', () => {
  const { width, height, values } = smooth(mapOf(20, 10, (c) => 2 * c + 1), 200);
  assert.deepEqual([width, height], [200, 100]);
  // the middle of cell c is at 10 c + 5, so between two middles the value rises by 0.2 a place
  for (let x = 15; x < 185; x++) near(values[50 * 200 + x], 0.2 * (x + 0.5), 1e-4, `at ${x}`);
  const spike = smooth(mapOf(9, 9, (c, r) => (c === 4 && r === 4 ? 10 : 0)), 90).values;
  assert.ok(Math.min(...spike) >= 0 && Math.max(...spike) <= 10);
  near(Math.max(...spike), 10, 0.2, 'the peak stays');
});

test('off the board the colours of its edge go on, not those of nothing', () => {
  const { values } = smooth(mapOf(10, 10, () => 30, (c) => c < 5), 100);
  assert.ok(values.every((v) => Math.abs(v - 30) < 1e-4));
});

test('the value under the pointer, and nothing beside the board', () => {
  const map = mapOf(10, 10, (c) => c, (c) => c < 5);
  near(valueAt(map, [0.25, 0.5]), 2, 1e-6);
  near(valueAt(map, [0.3, 0.5]), 2.5, 1e-6);
  assert.equal(valueAt(map, [0.49, 0.5]), 4, 'at the edge only the cells of the board count');
  assert.equal(valueAt(map, [0.6, 0.5]), null);
  assert.equal(valueAt(map, [1.2, 0.5]), null);
});

test('the line around a round hill is one closed circle with the right radius', () => {
  const map = { width: 101, height: 101, values: Float32Array.from({ length: 101 * 101 }, (_, i) => 50 - Math.hypot((i % 101) - 50, Math.floor(i / 101) - 50)) };
  const [line, ...more] = contours(map, 20);
  assert.equal(more.length, 0);
  assert.deepEqual(line[0], line.at(-1));
  for (const [x, y] of line) near(Math.hypot(x - 50.5, y - 50.5), 30, 0.02);
  for (let i = 1; i < line.length; i++) assert.ok(Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]) < 1.5, 'without jumps');
  assert.deepEqual(contours(map, 60), []);
});

test('a slope has one open line from edge to edge, and two hills have two', () => {
  const slope = { width: 30, height: 20, values: Float32Array.from({ length: 600 }, (_, i) => i % 30) };
  const [line, ...more] = contours(slope, 10.5);
  assert.equal(more.length, 0);
  assert.equal(line.length, 20);
  assert.ok(line.every(([x]) => Math.abs(x - 11) < 1e-6)); // the middle of place 10 is at 10.5
  const hills = { width: 60, height: 30, values: Float32Array.from({ length: 1800 }, (_, i) => Math.max(...[15, 45].map((x) => 10 - Math.hypot((i % 60) - x, Math.floor(i / 60) - 15)))) };
  assert.equal(contours(hills, 5).length, 2);
});

test('where four corners go up and down in turn the lines do not cross', () => {
  const saddle = { width: 3, height: 3, values: Float32Array.from([9, 0, 9, 0, 4, 0, 9, 0, 9]) };
  assert.equal(contours(saddle, 5).length, 4);
  assert.ok(contours(saddle, 5).every((line) => line.length === 3 || line.length === 2));
});
