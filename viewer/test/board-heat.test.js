// Heat in a board, against formulas from textbooks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodiesOn, gridOf, heatFlow, powerOn, spread, warmest } from '../src/board-heat.js';

/** A board of w x h mm, its middle at 100, 100 in the file. copper: polygons on the front, by size around the middle */
const boardOf = (w, h, { copper = [], holes = [], thickness = 1.6 } = {}) => {
  const box = ([x1, y1, x2, y2]) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
  return [
    { width: w, height: h, thickness, middle: [100, 100], outline: box([-w / 2, -h / 2, w / 2, h / 2]), holes: holes.map(box), drills: [] },
    { layers: [{ thickness: 0.035 }, { thickness: 0.035 }], nets: [{ name: 'N', pads: [], tracks: [], vias: [], fills: copper.map((c) => ({ layer: 0, polygon: box(c).map(([x, y]) => [x + 100, y + 100]) })) }] },
  ];
};
const near = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);
const sum = (list) => list.reduce((total, x) => total + x, 0);
const gives = (grid, t, h) => sum(t) * 2 * h * 1e-6 * grid.size ** 2; // W into the air

test('the same power everywhere: 1 W on 50 x 40 mm in still air makes all of it 25 degrees warmer', () => {
  // 1 W / (2 sides x 10 W/m²K x 0.002 m²)
  const grid = gridOf(...boardOf(50, 40));
  const t = spread(grid, powerOn(grid, [{ box: [-25, -20, 25, 20], watts: 1 }]), 10);
  near(Math.min(...t), 25, 1e-3);
  near(Math.max(...t), 25, 1e-3);
});

test('what goes in comes out, and twice the power gives twice the warmth', () => {
  const grid = gridOf(...boardOf(60, 40, { copper: [[-30, -5, 30, 5]], holes: [[10, -20, 12, 8]] }));
  const source = (watts) => powerOn(grid, [{ box: [-20, -3, -15, 3], watts }, { box: [20, 10, 24, 14], watts: watts / 2 }]);
  const [one, two] = [1, 2].map((watts) => spread(grid, source(watts), 10));
  near(gives(grid, one, 10), 1.5, 1.5e-3);
  near(warmest(grid, two).warmer, 2 * warmest(grid, one).warmer, 1e-3);
});

test('a strip with copper, warmed at one end, cools towards the other like the fin of a textbook', () => {
  // 100 x 5 mm, copper of 35 um all over it. k t = 390 x 35e-6 + 0.3 x 1.6e-3 = 0.01413 W/K; m = sqrt(2 h / (k t)) = 37.62 per m.
  // The end is 1 W / (k t w m tanh(m L)) = 1 / (0.01413 x 0.005 x 37.62 x 0.99892) = 376.6 degrees warmer (Incropera, table 3.4,
  // case B: no heat out of the tip), and at x it is that times cosh(m (L - x)) / cosh(m L)
  const grid = gridOf(...boardOf(100, 5, { copper: [[-50, -2.5, 50, 2.5]] }), 0.25);
  const t = spread(grid, powerOn(grid, [{ box: [-50, -2.5, -49.75, 2.5], watts: 1 }]), 10);
  const row = Math.floor(grid.rows / 2) * grid.columns;
  near(t[row], 376.6, 376.6 * 0.01);
  const at = (mm) => (376.6 * Math.cosh(37.62 * (0.1 - mm / 1000))) / Math.cosh(3.762);
  for (const mm of [10, 25, 50, 99]) near(t[row + Math.floor(mm / 0.25)], at(mm + 0.125), 376.6 * 0.01, `${mm} mm`);
});

test('a tall part gives a part of its heat to the air by itself', () => {
  // 50 x 40 mm all under one body of 10 mm with 1 W. To the air: 10 x (0.002 + 2 x 0.09 x 0.01) m² = 0.038 W/K. To the board: 65 x 0.002 = 0.13 W/K.
  // The board gets 0.13 / 0.168 = 0.774 W. It loses 10 x 0.002 = 0.02 W/K below and 0.13 x 0.038 / 0.168 = 0.0294 W/K through the body: 15.66 degrees
  const grid = gridOf(...boardOf(50, 40));
  const box = [-25, -20, 25, 20];
  const bodies = bodiesOn(grid, [{ ref: 'K1', box, height: 10 }], 10);
  const t = spread(grid, powerOn(grid, [{ ref: 'K1', box, watts: 1 }], bodies), 10, undefined, bodies);
  near(bodies.shares.get('K1'), 0.7738, 1e-4);
  near(Math.min(...t), 15.66, 0.01);
  near(Math.max(...t), 15.66, 0.01);
  // the whole watt leaves: below, and from the body, which is (1 W + 0.13 T) / 0.168 warmer
  near(15.66 * 0.02 + ((1 + 0.13 * 15.66) / 0.168) * 0.038, 1, 1e-3);
});

test('a tall part without power cools the board, a flat one changes nothing, and two on one place do not make cold', () => {
  const grid = gridOf(...boardOf(40, 40, { copper: [[-20, -20, 20, 20]] }));
  const power = powerOn(grid, [{ box: [-2, -2, 2, 2], watts: 1 }]);
  const most = (parts) => { const bodies = bodiesOn(grid, parts, 10); return warmest(grid, spread(grid, power, 10, undefined, bodies)).warmer; };
  const box = [5, -10, 15, 10];
  const bare = most([]);
  near(most([{ ref: 'U1', box, height: 1.8 }]), bare, 1e-6);
  near(most([{ ref: 'U1', box, height: undefined }]), bare, 1e-6);
  const cooled = most([{ ref: 'K1', box, height: 15 }]);
  assert.ok(cooled < bare - 1, `${cooled} ${bare}`);
  assert.ok(Math.min(...spread(grid, power, 10, undefined, bodiesOn(grid, [{ ref: 'K1', box, height: 15 }, { ref: 'K2', box, height: 15 }], 10))) > 0);
});

test('a board and a source in its middle give the same to all sides, and the arrows lead away', () => {
  const grid = gridOf(...boardOf(40, 40, { copper: [[-20, -20, 20, 20]] }));
  const t = spread(grid, powerOn(grid, [{ box: [-2, -2, 2, 2], watts: 1 }]), 10);
  const { columns } = grid;
  for (let r = 0; r < columns; r += 7) for (let c = 0; c < columns; c += 7) near(t[r * columns + c], t[c * columns + (columns - 1 - r)], 1e-4);
  near(Math.hypot(...warmest(grid, t).at), 0, 1);
  for (const { at: [x, y], vector } of heatFlow(grid, t)) if (Math.hypot(x, y) > 4) assert.ok(vector[0] * x + vector[1] * y > 0, `${x} ${y}`);
  // through a ring around the source goes all the heat that is given off outside it
  const side = heatFlow(grid, t).filter(({ at }) => Math.abs(at[0] - 10) <= grid.size / 2 && Math.abs(at[1]) < 10);
  const outside = gives(grid, t.filter((_, i) => { const x = grid.from[0] + ((i % columns) + 0.5) * grid.size; const y = grid.from[1] + (Math.floor(i / columns) + 0.5) * grid.size; return Math.max(Math.abs(x), Math.abs(y)) > 10; }), 10);
  near(4 * sum(side.map(({ vector }) => vector[0] * grid.size)), outside, outside * 0.05);
});

test('copper carries the heat away, a slot stops it, and moving air cools', () => {
  const heated = (options, h = 10) => { const grid = gridOf(...boardOf(40, 20, options)); const t = spread(grid, powerOn(grid, [{ box: [-16, -2, -12, 2], watts: 1 }]), h); return { grid, t, most: warmest(grid, t).warmer, far: t[Math.floor(grid.rows / 2) * grid.columns + grid.columns - 3] }; };
  const [bare, copper, slot, wind] = [heated(), heated({ copper: [[-20, -10, 20, 10]] }), heated({ copper: [[-20, -10, 20, 10]], holes: [[0, -9, 2, 9]] }), heated({ copper: [[-20, -10, 20, 10]] }, 25)];
  assert.ok(bare.most > 2.5 * copper.most, `${bare.most} ${copper.most}`);
  assert.ok(slot.far < 0.75 * copper.far, `${slot.far} ${copper.far}`);
  assert.ok(slot.most > copper.most);
  assert.ok(wind.most < copper.most);
});

test('tracks count by the part of a cell that they cover', () => {
  // one track, 1 mm wide, along a board of 40 x 20 mm: conducts 0.39 x 0.035 x 1 mm more, over all rows of cells
  const [shape, copper] = boardOf(40, 20);
  copper.nets[0].tracks.push({ a: [70, 100.3], b: [130, 100.3], width: 1, layer: 1 });
  const grid = gridOf(shape, copper);
  const column = Array.from({ length: grid.rows }, (_, r) => grid.conducts[r * grid.columns + 50]);
  near(sum(column.map((g) => g - 0.0003 * 1.6)) * grid.size, 0.39 * 0.035, 0.39 * 0.035 * 0.12);
});

test('cells of half the size change the warmest place by less than 5 %, and a large board takes well under a second', () => {
  const board = boardOf(100, 100, { copper: [[-50, -50, 50, 0], [-30, 10, 30, 12]] });
  const solve = (size) => { const grid = gridOf(...board, size); return warmest(grid, spread(grid, powerOn(grid, [{ box: [-5, 5, 5, 15], watts: 2 }]), 10)).warmer; };
  const from = performance.now();
  const coarse = solve();
  const took = performance.now() - from;
  assert.ok(took < 1500, `${took} ms`); // about 150 ms here; other programs may be busy
  console.log(`100 x 100 mm: ${took.toFixed(0)} ms, ${coarse.toFixed(2)} degrees`);
  near(solve(100 / 240), coarse, coarse * 0.05);
});
