// The layers of a board, and copper that is drawn instead of routed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readCopper } from '../src/kicad-copper.js';
import { CopperMap } from '../src/lines/copper-map.js';
import { drawnCopper, readStackup, together, unfilledAreas } from '../src/stackup.js';

const board = (names, stackup, rest = '') => `(kicad_pcb (version 20241229) (general (thickness 1.6)) (layers ${names.map((n, i) => `(${i} "${n}" signal)`).join(' ')} (37 "F.SilkS" user))
 (setup ${stackup ? `(stackup ${stackup})` : ''}) ${rest})`;
const cu = (name, thick = 0.035) => `(layer "${name}" (type "copper") (thickness ${thick}))`;
const glass = (n, rest) => `(layer "dielectric ${n}" (type "prepreg") ${rest})`;
const FOUR = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'];
const MASK = '(layer "F.Mask" (type "Top Solder Mask") (thickness 0.01) (epsilon_r 3.3))';

test('a stack-up with everything in it', () => {
  const s = readStackup(board(FOUR, [MASK, cu('F.Cu'), glass(1, '(thickness 0.21) (material "7628") (epsilon_r 4.4) (loss_tangent 0.02)'), cu('In1.Cu', 0.0152), glass(2, '(thickness 1.065) (epsilon_r 4.6) (loss_tangent 0.02)'), cu('In2.Cu', 0.0152), glass(3, '(thickness 0.21) (epsilon_r 4.4) (loss_tangent 0.02)'), cu('B.Cu')].join(' ')));
  assert.equal(s.stated, true);
  assert.deepEqual(s.layers.map((l) => [l.name, l.thickness]), [['F.Cu', 0.035], ['In1.Cu', 0.0152], ['In2.Cu', 0.0152], ['B.Cu', 0.035]]);
  assert.deepEqual(s.gaps.map((g) => [g.thickness, Number(g.er.toFixed(6))]), [[0.21, 4.4], [1.065, 4.6], [0.21, 4.4]]);
  assert.deepEqual([s.mask, s.board], [{ front: { thickness: 0.01, er: 3.3 }, back: null }, 1.6]);
});

test('what the file does not say stays open, and is named', () => {
  const none = readStackup(board(FOUR, null));
  assert.deepEqual([none.stated, none.missing.length, none.missing[0], none.gaps[0]], [false, 3, 'the distance and the material between F.Cu and In1.Cu', { thickness: null, er: null, loss: null }]);
  const half = readStackup(board(['F.Cu', 'B.Cu'], [cu('F.Cu'), glass(1, '(thickness 1.51)'), cu('B.Cu')].join(' ')));
  assert.deepEqual([half.stated, half.missing], [false, ['the material between F.Cu and B.Cu']]);
  assert.throws(() => readStackup('(kicad_sch)'), /not a whole KiCad board file/);
});

test('several sheets between two layers count as one', () => {
  const both = readStackup(board(['F.Cu', 'B.Cu'], [cu('F.Cu'), glass(1, '(thickness 0.1) (epsilon_r 4) (loss_tangent 0.02) addsublayer (thickness 0.3) (epsilon_r 4.8) (loss_tangent 0.01)'), cu('B.Cu')].join(' ')));
  const er = 0.4 / (0.1 / 4 + 0.3 / 4.8);
  assert.ok(Math.abs(both.gaps[0].er - er) < 1e-9 && Math.abs(both.gaps[0].thickness - 0.4) < 1e-9, JSON.stringify(both.gaps));
  assert.equal(together([{ thickness: 1, er: 4, loss: 0 }, { thickness: 1, er: null, loss: 0 }]).er, null); // one unknown sheet makes all unknown
});

test('drawn copper: an antenna in a footprint, a bridged jumper, a line on the board. Printing does not count', () => {
  const drawn = drawnCopper(board(['F.Cu', 'B.Cu'], null, `
    (footprint "x:ANT" (layer "F.Cu") (at 10 20 90) (property "Reference" "AE1")
      (fp_line (start 0 0) (end 5 0) (stroke (width 0.5)) (layer "F.Cu")) (fp_line (start 0 0) (end 5 0) (stroke (width 0.12)) (layer "F.SilkS")))
    (footprint "x:JP" (layer "F.Cu") (at 0 0) (fp_text reference "JP2" (at 0 0)) (fp_poly (pts (xy 0 0) (xy 1 0) (xy 1 1) (xy 0 1)) (stroke (width 0)) (fill yes) (layers "F.Cu" "F.Mask")))
    (gr_line (start 1 1) (end 1 4) (stroke (width 0.2)) (layer "B.Cu") (net "GND"))`));
  assert.deepEqual(drawn.map((d) => [d.ref, d.part, d.net, d.layer, Number(d.length.toFixed(3)), d.fill]), [[null, null, 'GND', 1, 3, false], ['AE1', 0, null, 0, 5, false], ['JP2', 1, null, 0, 4, true]]);
  const [[x1, y1], [x2, y2]] = drawn[1].points;
  assert.ok(Math.hypot(x1 - 10, y1 - 20) < 1e-9 && Math.abs(x2 - 10) < 1e-9 && Math.abs(Math.abs(y2 - 20) - 5) < 1e-9); // turned with its part
});

test('areas that are not filled are named, on each of their layers. Filled ones and rule areas are not', () => {
  const area = (more) => `(zone (net 1) (net_name "GND") ${more} (polygon (pts (xy 0 0) (xy 9 0) (xy 9 9) (xy 0 9))))`;
  const text = board(['F.Cu', 'B.Cu'], null, `(net 1 "GND") ${area('(layers "F&B.Cu")')} ${area('(layer "B.Cu") (filled_polygon (layer "B.Cu") (pts (xy 0 0) (xy 9 0) (xy 9 9)))')} ${area('(layer "F.Cu") (keepout (tracks not_allowed))')}`);
  assert.deepEqual(unfilledAreas(text).map((u) => [u.net, u.layer, u.polygon.length]), [['GND', 0, 4], ['GND', 1, 4]]);
  // and only the filled one is copper
  const map = new CopperMap(readCopper(text), []);
  assert.deepEqual([map.at(1, [8, 2]).length, map.at(1, [1, 8]).length, map.at(0, [8, 2]).length], [1, 0, 0]);
});
