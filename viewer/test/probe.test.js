// What a probe touches, on a small board. All lengths are in mm.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NetCopper } from '../src/copper-loss.js';
import { readCopper } from '../src/kicad-copper.js';
import { currentAt, placeAt, touchable } from '../src/probe.js';

const pad = (ref, number, at, turn, net, layer = 'F.Cu') => `(footprint "x:y" (layer "${layer}") (at ${at} ${turn}) (property "Reference" "${ref}") (property "Value" "v") (pad "${number}" smd rect (at 0 0 ${turn}) (size 4 1) (layers "${layer}") (net "${net}")))`;
const text = `(kicad_pcb (version 20260206) (layers (0 "F.Cu" signal) (2 "B.Cu" signal))
  ${pad('R1', '1', '10 10', 0, 'A')} ${pad('R2', '1', '30 10', 90, 'A')} ${pad('R3', '2', '10 20', 0, 'B', 'B.Cu')}
  (segment (start 10 10) (end 30 10) (width 0.5) (layer "F.Cu") (net "A"))
  (via (at 20 20) (size 1) (drill 0.4) (layers "F.Cu" "B.Cu") (net "B"))
  (segment (start 10 20) (end 20 20) (width 0.3) (layer "B.Cu") (net "B"))
  (zone (net "GND") (layer "F.Cu") (filled_polygon (layer "F.Cu") (pts (xy 0 0) (xy 40 0) (xy 40 40) (xy 0 40)))))`;
const board = readCopper(text);
const things = touchable(board);
const at = (x, y, layer = 0, more = {}) => { const p = placeAt(things, { at: [x, y], layer, ...more }); return p && [p.net, p.kind, p.ref ?? p.width ?? null]; };

test('pads come before vias, tracks and areas', () => {
  assert.deepEqual(at(10, 10), ['A', 'pad', 'R1'], 'the track starts here too, in an area');
  assert.deepEqual(at(20, 10), ['A', 'track', 0.5]);
  assert.deepEqual(at(20, 20), ['B', 'via', null]);
  assert.deepEqual(at(5, 30), ['GND', 'area', null]);
});

test('a pad that is turned by 90 degrees is turned here too', () => {
  assert.deepEqual(at(30, 11.8), ['A', 'pad', 'R2']); // 4 mm long: up to 12
  assert.deepEqual(at(31.8, 10), ['GND', 'area', null]);
});

test('each side has its own copper, and a via belongs to both', () => {
  assert.deepEqual(at(10, 20, 1), ['B', 'pad', 'R3']);
  assert.deepEqual(at(15, 20, 1), ['B', 'track', 0.3]);
  assert.deepEqual(at(20, 20, 1), ['B', 'via', null]);
  assert.deepEqual(at(10, 10, 1), null, 'nothing on the back');
});

test('close to copper counts, on bare board. What the point is on comes first', () => {
  assert.deepEqual(at(15, 20.4, 1), ['B', 'track', 0.3], '0.25 mm beside it');
  assert.equal(at(15, 20.5, 1), null, '0.35 mm');
  assert.deepEqual(at(20, 10.4), ['GND', 'area', null], 'on the area, and only near the track');
  assert.equal(at(-5, 10), null, 'off the board');
});

test('a touched part gives its nearest pad, however far, on any side', () => {
  assert.deepEqual(at(14, 18, 0, { ref: 'R3' }), ['B', 'pad', 'R3']);
  assert.equal(at(10, 10, 0, { ref: 'U9' }), null);
  assert.deepEqual(placeAt(things, { at: [20, 10], layer: 0 }).parts, ['R1', 'R2']);
});

test('the current in a track that is touched: all of it, in a cross section of 0.5 mm x 35 um', () => {
  const copper = new NetCopper(board.nets.find((net) => net.name === 'A'), board);
  const amps = [3, -3]; // in at R1, out at R2
  const { lines } = copper.under(amps.map((a) => amps.map((b) => a * b)), true);
  const found = currentAt(lines, { at: [20, 10.2], layer: 0, kind: 'track' }, 0.035);
  assert.ok(Math.abs(found.amps - 3) < 1e-6, `${found.amps} A`);
  assert.ok(Math.abs(found.density - 3 / 0.0175) < 1e-3, `${found.density} A/mm²`);
  assert.equal(currentAt(lines, { at: [20, 15], layer: 0, kind: 'track' }, 0.035), null);
});

test('5000 tracks are searched in a few milliseconds', () => {
  const tracks = Array.from({ length: 5000 }, (_, i) => ({ a: [i % 100, Math.floor(i / 100)], b: [(i % 100) + 0.8, Math.floor(i / 100)], width: 0.2, layer: 0 }));
  const many = touchable({ nets: [{ name: 'N', pads: [], vias: [], fills: [], tracks }] });
  const from = performance.now();
  for (let i = 0; i < 20; i++) assert.equal(placeAt(many, { at: [50.4, 25], layer: 0 }).kind, 'track');
  assert.ok((performance.now() - from) / 20 < 10);
});
