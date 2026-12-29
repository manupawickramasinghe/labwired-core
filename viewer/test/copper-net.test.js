// The copper of small boards against hand calculations. One square of 35 µm copper has 1.724e-5 / 0.035 ohm.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NetCopper, lossOf, steadyParts, warmer } from '../src/copper-loss.js';
import { networkOf, solve } from '../src/copper-net.js';
import { readCopper } from '../src/kicad-copper.js';

const SQUARE = 1.724e-5 / 0.035; // 0.4926 thousandths of an ohm
const board = (...items) => readCopper(`(kicad_pcb (version 20260206) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (2 "B.Cu" signal)) ${items.join('\n')})`);
const pad = (ref, at, size, { net = '(net "A")', layer = 'F.Cu', angle = 0 } = {}) => `(footprint "x:y" (layer "F.Cu") (at ${at}) (property "Reference" "${ref}") (pad "1" smd rect (at 0 0 ${angle}) (size ${size}) (layers "${layer}") ${net}))`;
const track = (start, end, width, { net = '(net "A")', layer = 'F.Cu' } = {}) => `(segment (start ${start}) (end ${end}) (width ${width}) (layer "${layer}") ${net})`;
const filled = (points, layer = 'F.Cu') => `(filled_polygon (layer "${layer}") (pts ${points.map((p) => `(xy ${p.join(' ')})`).join(' ')}))`;
const area = (...fills) => `(zone (net "A") (layer "F.Cu") ${fills.join(' ')})`;
const ends = pad('R1', '0 0', '1 1') + pad('R2', '21 0', '1 1'); // 20 mm between their edges

/** The resistance between the first two pads of the first net. cell: the size of the grid, else as on the page */
function ohms(cell, ...items) {
  const read = board(...items);
  return solve(networkOf(read.nets[0], read, undefined, cell)).ohms[0][1];
}
const near = (found, wanted, part, what = '') => assert.ok(Math.abs(found / wanted - 1) <= part, `${what} ${found} is not ${wanted}`);

test('straight tracks: length over width, in squares', () => {
  near(ohms(undefined, ends, track('0 0', '21 0', 0.5)), 40 * SQUARE, 1e-6, 'one');
  near(ohms(undefined, ends, track('0 0', '21 0', 0.5), track('0 0.4', '21 0.4', 0.5)), 20 * SQUARE, 1e-6, 'two side by side');
  near(ohms(undefined, ends, track('0 0', '10.5 0', 0.5), track('10.5 0', '21 0', 0.25)), (20 + 40) * SQUARE, 1e-6, 'one after the other');
  near(ohms(undefined, ends, track('0 0', '21 0', 0.5), track('5 0', '21 0', 0.5)), 40 * SQUARE, 1e-6, 'on top of each other: one piece of copper');
});

test('tracks that meet in the middle, cross, or turn through an arc', () => {
  // 10 mm to the branch, 9.5 mm up to the edge of the third pad
  const read = board(ends, pad('R3', '10.5 -10', '1 1'), track('0 0', '21 0', 0.5), track('10.5 0', '10.5 -10', 0.5));
  const { ohms: found } = solve(networkOf(read.nets[0], read));
  near(found[0][1], 40 * SQUARE, 1e-6);
  near(found[0][2], (20 + 19) * SQUARE, 1e-6);
  near(ohms(undefined, ends, track('0 0', '12 0', 0.5), track('10 -2', '10 2', 0.5), track('10 2', '10 -2', 0.5), track('8 0', '21 0', 0.5)), 40 * SQUARE, 1e-6, 'a crossing and an overlap');
  // a quarter of a circle of radius 3, 1 mm wide, in short lines much shorter than it is wide
  const k = 3 * Math.SQRT1_2;
  near(ohms(undefined, pad('R1', '-1 0', '2 2'), pad('R2', '3 4', '2 2'), `(arc (start 0 0) (mid ${k} ${3 - k}) (end 3 3) (width 1) (layer "F.Cu") (net "A"))`), 1.5 * Math.PI * SQUARE, 0.01, 'an arc');
});

test('a via: 1.6 mm of a tube with a hole of 0.3 mm and a wall of 20 µm', () => {
  const via = '(via (at 0 0) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net "A"))';
  const both = [pad('R1', '0 0', '0.4 0.4'), pad('R2', '0 0', '0.4 0.4', { layer: 'B.Cu' })];
  near(ohms(undefined, ...both, via), 1.372e-3, 0.001); // 1.724e-5 * 1.6 / (pi * 0.02 * 0.32)
  assert.equal(ohms(undefined, ...both), Infinity); // nothing joins the two sides
});

test('a square sheet between opposite edges is one square, on any grid', () => {
  for (const cell of [undefined, 0.25, 0.5]) near(ohms(cell, pad('R1', '0.5 5', '1 10'), pad('R2', '11.5 5', '1 10'), area(filled([[0, 0], [12, 0], [12, 10], [0, 10]]))), SQUARE, 0.01, `cell ${cell}`);
});

test('the corner of an L counts as 0.559 of a square', () => {
  // published: Hall, "Resistance calculations for thin film patterns", Thin Solid Films 1 (1968). Arms of 10 mm, 2 mm wide
  const l = [pad('R1', '0.5 1', '1 2'), pad('R2', '12 12.5', '2 1'), area(filled([[0, 0], [13, 0], [13, 13], [11, 13], [11, 2], [0, 2]]))];
  for (const cell of [undefined, 0.25]) near(ohms(cell, ...l), (5 + 5 + 0.559) * SQUARE, 0.005, `cell ${cell}`);
});

test('a strip at 45 degrees comes out right on a grid coarser than the strip', () => {
  const k = Math.SQRT1_2;
  const at = (along, across) => [(along - across) * k, (along + across) * k];
  const strip = area(filled([at(0, -0.15), at(21, -0.15), at(21, 0.15), at(0, 0.15)]));
  for (const cell of [0.1, 0.3, 0.6]) near(ohms(cell, pad('R1', '0 0', '1 1', { angle: 45 }), pad('R2', `${21 * k} ${21 * k}`, '1 1', { angle: 45 }), strip), (20 / 0.3) * SQUARE, 0.005, `cell ${cell}`);
});

test('a track into an area gives the same as one area of that shape', () => {
  const [left, right] = [pad('R1', '-5.5 5', '1 1'), pad('R2', '15.5 5', '1 1')];
  const whole = ohms(0.1, left, right, area(filled([[-6, 4.5], [0, 4.5], [0, 0], [10, 0], [10, 4.5], [16, 4.5], [16, 5.5], [10, 5.5], [10, 10], [0, 10], [0, 5.5], [-6, 5.5]])));
  const mixed = ohms(0.1, left, right, area(filled([[0, 0], [10, 0], [10, 10], [0, 10]])), track('-5.5 5', '2 5', 1), track('7 5', '15.5 5', 1));
  near(mixed, whole, 0.005);
  assert.ok(whole > 11 * SQUARE); // more than its squares, because the current has to spread out
});

test('a hole that KiCad joins to the edge by a cut, and two areas that touch', () => {
  const [left, right] = [pad('R1', '0.5 5', '1 10'), pad('R2', '11.5 5', '1 10')];
  // the hole reaches from 1 mm below the top to 1 mm above the bottom, for 4 mm: two ways of 1 mm there
  const holed = ohms(0.1, left, right, area(filled([[0, 0], [12, 0], [12, 10], [0, 10], [0, 5], [4, 5], [4, 9], [8, 9], [8, 1], [4, 1], [4, 5], [0, 5]])));
  assert.ok(holed > (4 / 2 + 6 / 10) * SQUARE && holed < 4 * SQUARE, `${holed / SQUARE} squares`);
  near(ohms(0.1, left, right, area(filled([[0, 0], [6, 0], [6, 10], [0, 10]]), filled([[6, 0], [12, 0], [12, 10], [6, 10]]))), SQUARE, 0.01, 'two halves');
});

test('an area that is not filled in the file is reported, and does not count', () => {
  const read = board(ends, area());
  assert.equal(read.nets[0].unfilled, true);
  const { apart, most, unfilled } = new NetCopper(read.nets[0], read).summary;
  assert.deepEqual({ apart, most, unfilled }, { apart: true, most: [0, 0], unfilled: true });
  // KiCad 5 drew areas with a wide pen, so their polygons are too small
  const old = readCopper(`(kicad_pcb (version 20171130) (layers (0 F.Cu signal) (31 B.Cu signal)) (net 1 A) (zone (net 1) (net_name A) (layer F.Cu) (filled_polygon (pts (xy 0 0) (xy 1 0) (xy 1 1)))))`);
  assert.deepEqual([old.nets[0].name, old.nets[0].unfilled, old.nets[0].fills.length], ['A', true, 0]);
});

test('net names of KiCad 6 to 9, and the thicknesses of a stackup with inner layers', () => {
  const layer = (name, type, mm) => `(layer "${name}" (type "${type}") (thickness ${mm}))`;
  const read = readCopper(`(kicad_pcb (version 20240108) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (1 "In1.Cu" power) (2 "In2.Cu" signal) (31 "B.Cu" signal))
    (setup (stackup ${layer('F.Cu', 'copper', 0.07)} ${layer('dielectric 1', 'prepreg', 0.2)} ${layer('In1.Cu', 'copper', 0.0175)} ${layer('dielectric 2', 'core', 1.1)} ${layer('In2.Cu', 'copper', 0.0175)} ${layer('dielectric 3', 'prepreg', 0.2)} ${layer('B.Cu', 'copper', 0.07)}))
    (net 0 "") (net 3 "A") ${pad('R1', '0 0', '1 1', { net: '(net 3 "A")' })} ${pad('R2', '21 0', '1 1', { net: '(net 3 "A")' })} ${track('0 0', '21 0', 0.5, { net: '(net 3)' })})`);
  assert.deepEqual([read.assumed, read.gaps, read.layers.map((l) => l.thickness)], [false, [0.2, 1.1, 0.2], [0.07, 0.0175, 0.0175, 0.07]]);
  near(solve(networkOf(read.nets[0], read)).ohms[0][1], 20 * SQUARE, 1e-6, 'twice as thick, half the resistance');
  assert.equal(board(ends).assumed, true);
});

test('pads that a part joins inside count as one, those of a connector do not', () => {
  const two = `(footprint "x:y" (layer "F.Cu") (at 21 0) (property "Reference" "U1") ${[0, 4].map((y, i) => `(pad "${i + 1}" smd rect (at 0 ${y}) (size 1 1) (layers "F.Cu") (net "A"))`).join(' ')})`;
  const read = board(pad('R1', '0 0', '1 1'), two, track('0 0', '21 0', 0.5), track('0 0', '21 4', 0.5));
  const terminals = (what) => new NetCopper(read.nets[0], read, (ref) => (ref === 'U1' ? what : 'net')).summary.terminals;
  assert.deepEqual(terminals('net'), [{ ref: 'R1', pads: ['1'] }, { ref: 'U1', pads: ['1', '2'] }]);
  assert.equal(terminals('pin').length, 3);
  assert.equal(terminals('none').length, 3);
});

test('losses: current squared times resistance, also with three pads and with currents that change', () => {
  // 1 ohm from 0 to 1 and 2 ohm from 1 to 2. At one time 3 A from 0 to 2, at the next 3 A from 1 to 2
  const three = [[0, 1, 3], [1, 0, 2], [3, 2, 0]];
  const times = [[3, 0, -3], [0, 3, -3]];
  const squares = three.map((_, i) => three.map((__, j) => times.reduce((sum, amps) => sum + amps[i] * amps[j], 0) / 2));
  const { watts, volts } = lossOf(three, squares);
  near(watts, (9 * 3 + 9 * 2) / 2, 1e-9);
  near(volts, Math.sqrt((9 ** 2 + 6 ** 2) / 2), 1e-9); // between 0 and 2
  const parts = steadyParts(squares);
  assert.equal(parts.length, 2);
  squares.forEach((row, i) => row.forEach((s, j) => assert.ok(Math.abs(parts.reduce((sum, p) => sum + p[i] * p[j], 0) - s) < 1e-9)));
});

test('the narrowest place gets warm by the IPC-2221 rule, and has the most current for its size', () => {
  // the rule turned round: 1 A for 10 degrees needs 0.30 mm of 35 µm copper outside, a well-known figure
  near(warmer(1, 0.3, 0.035), 10, 0.03);
  assert.ok(warmer(1, 0.3, 0.035, true) > 4 * warmer(1, 0.3, 0.035)); // inside the board
  const read = board(ends, track('0 0', '10.5 0', 0.5), track('10.5 0', '21 0', 0.25));
  const net = new NetCopper(read.nets[0], read);
  assert.deepEqual([net.summary.narrowest, Math.round(net.summary.length)], [0.25, 20]);
  const { degrees, width, watts, lines } = net.under([[4, -4], [-4, 4]], true); // 2 A
  assert.equal(width, 0.25);
  near(degrees, warmer(2, 0.25, 0.035), 1e-6);
  near(watts, 4 * 60 * SQUARE, 1e-6);
  near(Math.max(...lines.map((l) => l.density)), 2 / 0.25 / 0.035, 1e-6);
});
