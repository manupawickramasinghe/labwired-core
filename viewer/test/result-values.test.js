// The highest and lowest values on the board, and the value under the pointer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { currentOn, highestOf, mapExtremes } from '../src/result-values.js';

const LINES = Float32Array.from([
  0, 0, 0, 10, 0, 4, 2, // an area, 4 wide
  0, 0, 0, 10, 0, 1, 7, // a track on it
  1, 0, 5, 10, 5, 1, 9, // on the back
]);

test('the highest value, with its place and side', () => {
  assert.deepEqual(highestOf(LINES), { value: 9, at: [5, 5], back: true });
  assert.equal(highestOf(new Float32Array()), null);
  assert.equal(highestOf(null), null);
});

test('at a place the track counts before the area below it, and only its own side', () => {
  assert.equal(currentOn(LINES, [5, 0.2], false), 7);
  assert.equal(currentOn(LINES, [5, 1.5], false), 2);
  assert.equal(currentOn(LINES, [5, 5], false), null);
  assert.equal(currentOn(LINES, [5, 5.6], true), 9, 'just beside it still counts');
  assert.equal(currentOn(LINES, [5, 6], true), null);
});

test('the warmest and the coolest place of the board, without what is not board', () => {
  const map = { columns: 4, rows: 2, on: [1, 1, 1, 0, 1, 1, 1, 1], degrees: [30, 31, 32, 0, 30.5, 45, 33, 29] };
  assert.deepEqual(mapExtremes(map), { highest: { value: 45, at: [1.5 / 4, 0.75] }, lowest: { value: 29, at: [3.5 / 4, 0.75] } });
});
