// Which way the current goes in the copper, and the voltage lost on the way, against calculations by hand.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NetCopper } from '../src/copper-loss.js';
import { along, arrowsOf, lossesOf, strong } from '../src/flow.js';
import { readCopper } from '../src/kicad-copper.js';

const pad = (ref, at, size = '1 1') => `(footprint "x:y" (layer "F.Cu") (at ${at}) (property "Reference" "${ref}") (pad "1" smd rect (at 0 0) (size ${size}) (layers "F.Cu") (net "N")))`;
const track = (from, to, width, layer = 'F.Cu') => `(segment (start ${from}) (end ${to}) (width ${width}) (layer "${layer}") (net "N"))`;
const area = (points) => `(zone (net "N") (layer "F.Cu") (filled_polygon (layer "F.Cu") (pts ${points.map((p) => `(xy ${p})`).join(' ')})))`;
const netOf = (...items) => {
  const board = readCopper(`(kicad_pcb (version 20260206) (layers (0 "F.Cu" signal) (2 "B.Cu" signal)) ${items.join(' ')})`);
  return new NetCopper(board.nets[0], board);
};
const near = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);

test('a straight track: 5 A lose 24.6 mV on 10 mm of 1 mm, and turned around the arrow turns too', () => {
  // 1.724e-5 ohm mm x 10 mm / (1 mm x 0.035 mm) = 4.926 mohm
  const net = netOf(pad('J1', '0 0'), pad('J2', '11 0'), track('0 0', '11 0', 1)); // the pads cover 0.5 mm at each end
  const { tracks: [one, ...more] } = net.flow([5, -5]);
  assert.equal(more.length, 0);
  near(one.amps, 5, 1e-9);
  near(one.density, 5 / 0.035, 1e-6);
  near(Math.max(...one.volts), 0.02463, 1e-5);
  assert.equal(Math.min(...one.volts), 0, 'the highest place has lost nothing');
  const [, x1, , x2] = arrowsOf(net.flow([5, -5]), 1);
  assert.ok(x1 < x2, 'from J1 to J2');
  const [, y1, , y2] = arrowsOf(net.flow([-5, 5]), 1);
  assert.ok(y1 > y2, 'and back');
});

test('two ways next to each other: 3 A divide 2 to 1 when one is twice as wide', () => {
  const both = netOf(pad('J1', '0 5', '1 12'), pad('J2', '21 5', '1 12'), track('0 0', '21 0', 1), track('0 10', '21 10', 0.5)).flow([3, -3]).tracks;
  const amps = Object.fromEntries(both.map((t) => [t.width, t.amps]));
  near(amps[1], 2, 1e-9);
  near(amps[0.5], 1, 1e-9);
});

test('a filled strip: every arrow points along it, and the current across any cut is all of it', () => {
  const flow = netOf(pad('J1', '0.5 5', '1 10'), pad('J2', '29.5 5', '1 10'), area(['0 0', '30 0', '30 10', '0 10'])).flow([4, -4]);
  const arrows = arrowsOf(flow, 1);
  const inside = [];
  for (let i = 0; i < arrows.length; i += 7) if (arrows[i + 1] > 1.5 && arrows[i + 3] < 28.5) inside.push(arrows.slice(i, i + 7));
  assert.ok(inside.length > 60, `${inside.length} arrows`);
  for (const [, x1, y1, x2, y2] of inside) assert.ok(x2 > x1 && Math.abs(y2 - y1) < 0.02 * (x2 - x1), `${[x1, y1, x2, y2]}`);
  const { size } = flow.cells[0];
  const column = flow.cells.filter((cell) => cell.at[0] > 15 && cell.at[0] <= 15 + size);
  near(column.reduce((sum, cell) => sum + cell.vector[0] * size, 0), 4, 1e-6);
  // 28 mm between the pads: 1.724e-5 x 28 / (10 x 0.035) = 1.379 mohm, 5.52 mV at 4 A
  near(Math.max(...flow.cells.map((cell) => cell.volts)), 0.00552, 0.0001);
});

test('copper that is not joined to the current shows no loss', () => {
  const { tracks } = netOf(pad('J1', '0 0'), pad('J2', '11 0'), track('0 0', '11 0', 1), pad('J3', '0 9'), pad('J4', '11 9'), track('0 9', '11 9', 1)).flow([5, -5, 0, 0]);
  const other = tracks.find((t) => t.line[0][1] === 9);
  assert.deepEqual([other.amps, ...other.volts], [0, 0, 0]);
});

test('colours along a track go from nothing to all of the loss', () => {
  const lines = lossesOf(netOf(pad('J1', '0 0'), pad('J2', '11 0'), track('0 0', '11 0', 1)).flow([5, -5]), 1);
  assert.equal(lines.length / 7, 10, 'one piece for each mm');
  near(lines[6], 0.02463 * 0.05, 1e-5);
  near(lines.at(-1), 0.02463 * 0.95, 1e-5);
});

test('arrows keep their distance over short pieces, move on, and are never too many', () => {
  // 10 mm in 40 pieces of 0.25 mm
  const pieces = Array.from({ length: 40 }, (_, i) => [0, i / 4, 0, (i + 1) / 4, 0, 1, 10]).flat();
  const places = (...more) => along(pieces, 2, 100, ...more).map(({ at: [x] }) => Number(x.toFixed(6)));
  assert.deepEqual(places(), [0, 2, 4, 6, 8]);
  assert.deepEqual(places(0.25), [0.5, 2.5, 4.5, 6.5, 8.5]);
  assert.deepEqual(places(1), places(0));
  assert.ok(along(pieces, 0.01, 100).length <= 100);
  assert.equal(along([1, 0, 0, 0, 5, 1, 10], 2, 9)[0].turn, Math.PI / 2);
  assert.equal(strong([0, 0, 0, 1, 0, 1, 100, 0, 0, 0, 1, 0, 1, 1], 100).length, 7, 'one of a hundredth is left out');
});
