// Pictures without a browser: the PNG is read back here, point by point.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, inflateSync } from 'node:zlib';
import { drawBoard, ticks, toPng, toSvg } from '../mcp/picture.js';
import { LETTER, Picture } from '../mcp/png.js';
import { readShape } from '../src/kicad-shape.js';

/** -> { width, height, at(x, y): '#rrggbb' }, and checks the sums */
function readPng(bytes) {
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const chunks = {};
  for (let i = 8; i < bytes.length;) {
    const [length, kind] = [bytes.readUInt32BE(i), bytes.toString('latin1', i + 4, i + 8)];
    assert.equal(bytes.readUInt32BE(i + 8 + length), crc32(bytes.subarray(i + 4, i + 8 + length)), kind);
    chunks[kind] = bytes.subarray(i + 8, i + 8 + length);
    i += 12 + length;
  }
  const [width, height] = [chunks.IHDR.readUInt32BE(0), chunks.IHDR.readUInt32BE(4)];
  const rows = inflateSync(chunks.IDAT);
  assert.equal(rows.length, (width * 3 + 1) * height);
  return { width, height, at: (x, y) => { const i = y * (width * 3 + 1) + 1 + x * 3; return `#${rows.subarray(i, i + 3).toString('hex')}`; } };
}

test('polygons, holes, half covered points, and what is outside the picture', () => {
  const picture = new Picture(20, 10, '#000000');
  picture.fill([[[2, 2], [12, 2], [12, 8], [2, 8]], [[4, 4], [6, 4], [6, 6], [4, 6]]], '#ff0000');
  picture.fill([[[14, 2], [15.5, 2], [15.5, 4], [14, 4]]], '#ffffff');
  picture.fill([[[-50, 9], [500, 9], [500, 90], [-50, 90]]], '#0000ff', 0.5);
  const { width, height, at } = readPng(picture.png());
  assert.deepEqual([width, height], [20, 10]);
  assert.deepEqual([at(2, 2), at(11, 7), at(12, 2), at(1, 2), at(4, 4), at(5, 5), at(6, 4)], ['#ff0000', '#ff0000', '#000000', '#000000', '#000000', '#000000', '#ff0000']);
  assert.deepEqual([at(14, 2), at(15, 3), at(16, 3)], ['#ffffff', '#808080', '#000000']);
  assert.equal(at(0, 9), '#000080');
});

test('letters: a T is a line on top and one down the middle, and an unknown one is a box', () => {
  const picture = new Picture(12, 7, '#000000');
  picture.write('T€', 0, 0, 1, '#ffffff');
  const { at } = readPng(picture.png());
  const rows = Array.from({ length: 7 }, (_, y) => Array.from({ length: 11 }, (__, x) => (at(x, y) === '#ffffff' ? '#' : '.')).join(''));
  assert.deepEqual([rows[0], rows[1], rows[6]], ['#####.#####', '..#...#...#', '..#...#####']);
  assert.equal(LETTER.wide, 6);
});

test('a scale has 4 to 9 round values', () => {
  assert.deepEqual(ticks(0, 1), [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.deepEqual(ticks(25, 98), [30, 40, 50, 60, 70, 80, 90]);
  for (let i = 1; i < 400; i++) { const [low, high] = [i % 7, (i % 7) + 0.0021 * 1.04 ** i]; const n = ticks(low, high).length; assert.ok(n >= 4 && n <= 9, `${low} to ${high}: ${n}`); }
});

const shape = readShape(`(kicad_pcb (general (thickness 1.6)) (gr_rect (start 0 0) (end 40 20) (layer "Edge.Cuts") (stroke (width 0.1)))
  (footprint "x:a" (layer "F.Cu") (at 10 10) (property "Reference" "R1") (pad "1" smd rect (at 0 0) (size 4 4) (layers "F.Cu")))
  (footprint "x:b" (layer "B.Cu") (at 10 10) (property "Reference" "U<2") (pad "1" smd rect (at 0 0) (size 6 6) (layers "B.Cu"))))`);
const letters = (drawn) => drawn.shapes.filter((s) => s.text).map((s) => s.text);

test('a board from above and below: only the parts of that side, and the other way round', () => {
  const [top, bottom] = ['top', 'bottom'].map((side) => drawBoard(shape, { side, title: 'My board' }));
  assert.ok(letters(top).includes('R1') && !letters(top).includes('U<2') && letters(top)[0] === 'R1');
  assert.ok(letters(top).includes('Board, My board, from above') && letters(bottom).includes('Board, My board, from below'));
  const x = (drawn, name) => drawn.shapes.find((s) => s.text === name).x;
  assert.ok(x(top, 'R1') < 400 && x(bottom, 'U<2') > 450);
  const { width, height } = readPng(toPng(top));
  assert.deepEqual([width, height], [1000, top.height]);
});

test('a result has its colours, a scale with its unit, and a mark at the highest place', () => {
  const grid = { size: 10, columns: 4, rows: 2, from: [-20, -10], on: Uint8Array.from([1, 1, 1, 1, 1, 1, 1, 0]) };
  const result = { title: 'Temperature', unit: '°C', when: 'Estimate', range: { min: 25, max: 65 }, highest: { value: 65, place: 'R1', at_mm: [15, -5] }, paint: { map: { grid, values: Float64Array.from([25, 25, 45, 65, 25, 25, 25, 0]) } } };
  const drawn = drawBoard(shape, { result, side: 'bottom' });
  for (const text of ['°C', '30', '65', '65 °C']) assert.ok(letters(drawn).includes(text), text);
  const { at } = readPng(toPng(drawn));
  const place = (mmx, mmy) => { const mark = drawn.shapes.find((s) => s.text === 'U<2'); const scale = 836 / 40; return at(Math.round(18 + 418 - mmx * scale), Math.round(58 + (mmy + 10) * scale)) ?? mark; };
  const bright = (colour) => [1, 3, 5].reduce((sum, k) => sum + parseInt(colour.slice(k, k + 2), 16), 0);
  assert.ok(bright(place(12, -8)) > 550 && bright(place(-15, 8)) < 260, `${place(12, -8)} ${place(-15, 8)}`);
  assert.ok(bright(place(18, 8)) < 160, 'no board, no colour');
  const none = drawBoard(shape, { result: { title: 'Heat of the parts', unit: '°C', when: 'x', range: null, highest: null, paint: { parts: new Map() } } });
  assert.ok(letters(none).includes('Nothing is known here yet'));
});

test('small currents are written with a small unit, and an SVG has the same shapes and safe letters', () => {
  const result = { title: 'Voltage drop', unit: 'V', when: 'x', range: { min: 0, max: 0.004 }, highest: { value: 0.004, place: '+5V' }, paint: { lines: [0, -10, 0, 10, 0, 1, 0.004, 1, -10, 5, 10, 5, 1, 0.004] } };
  const drawn = drawBoard(shape, { result, side: 'bottom' });
  assert.ok(letters(drawn).includes('mV') && letters(drawn).includes('4'));
  const svg = toSvg(drawn);
  assert.ok(svg.startsWith('<svg ') && svg.endsWith('</svg>') && svg.includes('>U&#60;2</text>'));
  assert.equal(svg.match(/<path /g).length, drawn.shapes.filter((s) => s.polygons).length);
  assert.throws(() => toSvg({ width: 1, height: 1, shapes: Array(9000).fill({ polygons: [[[100.5, 100.5], [200.5, 200.5], [300.5, 100.5]]], colour: '#ffffff', alpha: 0.5 }) }), /Ask for "png"/);
});
