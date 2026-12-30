// Where the arrows of a current stand: evenly, on the copper, and with the current.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrowPlaces, piecesOf } from '../src/arrow-places.js';
import { arrowsOf } from '../src/flow.js';

const near = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);
const track = (x1, y1, x2, y2, density = 10, width = 1) => [0, x1, y1, x2, y2, width, density];
const area = (vector = [1, 0], columns = 20, rows = 10) => arrowsOf({ tracks: [], cells: Array.from({ length: columns * rows * 9 }, (_, i) => ({ layer: 0, size: 0.5, at: [(i % (columns * 3)) * 0.5 + 0.25, Math.floor(i / (columns * 3)) * 0.5 + 0.25], vector, density: 5 })) }, 1);

test('on a track cut into many pieces the arrows keep their distance, and turn with it', () => {
  const pieces = piecesOf([...Array.from({ length: 40 }, (_, i) => track(i / 4, 0, (i + 1) / 4, 0)).flat(), ...track(10, 0, 10, 10)], 10, 2, 100);
  assert.equal(pieces.length, 1, 'one line');
  const places = arrowPlaces(pieces, 2);
  assert.deepEqual(places.map(({ at }) => at.map((v) => Number(v.toFixed(6)))), [[1, 0], [3, 0], [5, 0], [7, 0], [9, 0], [10, 1], [10, 3], [10, 5], [10, 7], [10, 9]]);
  near(places[0].turn, 0, 1e-9);
  near(places[9].turn, Math.PI / 2, 1e-9);
});

test('they move with the current, and after one step the picture is the same again', () => {
  const pieces = piecesOf(track(10, 3, 0, 3), 10, 2, 100);
  const x = (shift) => arrowPlaces(pieces, 2, shift).map(({ at }) => Number(at[0].toFixed(6)));
  assert.deepEqual(x(0), [9, 7, 5, 3, 1]);
  assert.deepEqual(x(0.25), [8.5, 6.5, 4.5, 2.5, 0.5]);
  assert.deepEqual(x(1).toSorted(), x(0).toSorted());
  const weak = piecesOf(track(10, 3, 0, 3, 3), 10, 2, 100);
  assert.deepEqual(arrowPlaces(weak, 2, 0.5).map(({ at }) => at[0]), x(0.25), 'half as fast at a third of the current');
});

test('two tracks that meet with other currents stay two, and one too short for an arrow has none', () => {
  assert.equal(piecesOf([...track(0, 0, 10, 0, 10), ...track(10, 0, 20, 0, 3)], 10, 2, 100).length, 2);
  assert.equal(piecesOf(track(0, 0, 0.3, 0), 10, 2, 100).length, 0);
});

test('on an area one arrow stands in the middle of each square and points with the current', () => {
  const pieces = piecesOf(area([0, -1]), 5, 1.5, 1000);
  assert.equal(pieces.length, 200);
  for (const { at, turn, size } of arrowPlaces(pieces, 1.5)) {
    for (const v of at) near((v / 1.5) % 1, 0.5, 1e-6);
    near(turn, -Math.PI / 2, 1e-9);
    assert.ok(size > 0.7 && size < 1.5);
  }
  for (const { at: [x, y] } of arrowPlaces(pieces, 1.5, 3.3)) assert.ok(x > 0 && x < 30 && y > -0.6 && y < 15.6, `${x}, ${y} stays near its place`);
});

test('there are never too many, and a wide area is thinned evenly', () => {
  const pieces = piecesOf(area(), 5, 1.5, 60);
  assert.ok(pieces.length <= 60 && pieces.length > 20, `${pieces.length}`);
  const x = [...new Set(pieces.map(({ at }) => at[0]))].sort((a, b) => a - b);
  for (let i = 2; i < x.length; i++) near(x[i] - x[i - 1], x[1] - x[0], 1e-9);
});

test('a stronger current has larger arrows', () => {
  const size = (density) => arrowPlaces(piecesOf(track(0, 0, 10, 0, density, 3), 10, 2, 100), 2)[0].size;
  assert.ok(size(10) > size(5) && size(5) > size(1));
});
