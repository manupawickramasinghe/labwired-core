// The density of a current against a calculation by hand: amps / (width x 35 µm).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crossSections } from '../mcp/results.js';
import { NetCopper, steadyParts } from '../src/copper-loss.js';
import { readCopper } from '../src/kicad-copper.js';

const pad = (ref, x) => `(footprint "x:y" (layer "F.Cu") (at ${x} 0) (property "Reference" "${ref}") (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net "N")))`;
const net = (...items) => {
  const board = readCopper(`(kicad_pcb (version 20260206) (layers (0 "F.Cu" signal) (2 "B.Cu" signal)) (setup) ${items.join(' ')})`);
  return new NetCopper(board.nets[0], board, () => 'net');
};
const area = (...points) => `(zone (net "N") (layer "F.Cu") (filled_polygon (layer "F.Cu") (pts ${points.map((p) => `(xy ${p})`).join(' ')})))`;
const near = (a, b, share) => assert.ok(Math.abs(a / b - 1) <= share, `${a} is not within ${share * 100} % of ${b}`);
const FOUR = [[16, -16], [-16, 16]]; // squares of 4 A in at one pad and out at the other

test('a track: 4 A through 0.8 mm is 143 A/mm²', () => {
  const [top] = crossSections(net(pad('R1', 0), pad('R2', 20), '(segment (start 0 0) (end 20 0) (width 0.8) (layer "F.Cu") (net "N"))'), steadyParts(FOUR));
  assert.deepEqual([top.kind, top.width], ['track', 0.8]);
  near(top.density, 4 / (0.8 * 0.035), 1e-6);
});

test('an area: its narrow part of 2 mm carries the 4 A with 57 A/mm², and the peak of a cell at a pad is not the answer', () => {
  // 6 mm wide around the pads, 2 mm in between
  const n = net(pad('R1', 0), pad('R2', 20), area('-3 -3', '7 -3', '7 -1', '13 -1', '13 -3', '23 -3', '23 3', '13 3', '13 1', '7 1', '7 3', '-3 3'));
  const [top] = crossSections(n, steadyParts(FOUR));
  assert.equal(top.kind, 'area');
  near(top.width, 2, 1e-6);
  near(top.amps, 4, 1e-6);
  near(top.density, 4 / (2 * 0.035), 1e-6);
  assert.ok(top.line[0][0] > 7 && top.line[0][0] < 13);
  const cell = Math.max(...n.under(FOUR, true).lines.map((l) => l.density));
  assert.ok(cell > 1.3 * top.density, `the cells reach ${cell}`);
});
