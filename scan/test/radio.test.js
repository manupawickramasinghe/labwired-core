// Radio modules and antennas: each rule with a fault, a warning, a good board, and one where it cannot tell.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MODULES, fit, moduleOf } from '../radio-modules.js';
import { trackChecks } from '../tracks.js';
import { area, board, box, module, pad, part, track, via } from './draw-board.js';

const look = (items, more = {}, settings = {}) => trackChecks(board({ items, ...more }), settings);
const said = (r) => r.findings.map((f) => `${f.result} ${f.rule} ${f.parts.join()}`);
const gaps = (r) => r.notChecked.filter((n) => n.important).map((n) => n.check);
const why = (r, check) => r.notChecked.find((n) => n.check === check)?.why;

// an ESP32-S3-MINI-1 whose antenna, 5.1 mm deep, ends at the upper edge of the board. Below it the board is free for copper
const TOP = [30, 12.8];
const S3 = (more) => module('ESP32-S3-MINI-1', 'U1', [...TOP, 0], more);
const GROUND = box(1, 6, 59, 39);
const under = (x1, y1, x2, y2) => area('GND', 'B.Cu', box(x1, y1, x2, y2));

test('planted mistake 1: ground under the antenna of a module is a fault, on whichever layer', () => {
  for (const [layers, layer] of [[2, 'F.Cu'], [2, 'B.Cu'], [4, 'In1.Cu'], [4, 'In2.Cu']]) {
    const r = look([S3(), area('GND', layer, box(1, 0.5, 59, 39))], { layers });
    assert.deepEqual([said(r), gaps(r)], [['fail radio/copper-under-antenna U1'], []], layer);
    const [f] = r.findings;
    assert.match(f.found, new RegExp(`under the antenna of U1, ESP32-S3-MINI-1: \\d+ % of its area on ${layer} \\(GND\\)`));
    assert.match(f.basis, /datasheet, Figure 11-1, page 45.*rule of thumb of this project/);
    assert.deepEqual([f.severity, f.nets, f.places[0].ref], ['high', ['GND'], 'U1']);
  }
  const all = look([S3(), ...['F.Cu', 'B.Cu'].map((l) => area('GND', l, box(1, 0.5, 59, 39)))]);
  assert.match(all.findings[0].found, /on F\.Cu \(GND\) and \d+ % of its area on B\.Cu \(GND\)/);
});

test('copper at the rim of the antenna is a warning, a little less is nothing, and ground that stays away is clean', () => {
  // the area is from 0 to 5.1 mm below the edge
  assert.deepEqual(said(look([S3(), under(1, 4.3, 59, 39)])), ['warning radio/copper-under-antenna U1']);
  assert.deepEqual(said(look([S3(), under(1, 5.05, 59, 39)])), []);
  const good = look([S3(), area('GND', 'F.Cu', GROUND), area('GND', 'B.Cu', GROUND)]);
  assert.deepEqual([good.findings, good.notChecked, good.assumptions], [[], [], []]);
});

test('tracks, vias and drawn copper count as copper too, and the module itself does not', () => {
  const lines = Array.from({ length: 9 }, (_, i) => track('SDA', 0.3, [[20, 0.4 + i * 0.5], [40, 0.4 + i * 0.5]], 'B.Cu'));
  assert.deepEqual(said(look([S3(), ...lines])), ['fail radio/copper-under-antenna U1']);
  assert.deepEqual(said(look([S3(), track('SDA', 0.3, [[20, 2], [40, 2]], 'B.Cu')])), ['warning radio/copper-under-antenna U1']);
  const logo = '(gr_poly (pts (xy 24 1) (xy 36 1) (xy 36 5) (xy 24 5)) (stroke (width 0)) (fill yes) (layer "B.Cu"))';
  const drawn = look([S3(), logo]);
  assert.deepEqual([said(drawn), drawn.findings[0].nets], [['fail radio/copper-under-antenna U1'], []]);
  assert.match(drawn.findings[0].found, /copper without a net/);
  const own = module('ESP32-S3-MINI-1', 'U1', [...TOP, 0]).replace(/\)$/, ' (fp_line (start -6 -10) (end 6 -10) (stroke (width 3)) (layer "F.Cu")))');
  assert.deepEqual(said(look([own])), []);
});

test('the module may lie in any direction, and on the back', () => {
  const at = { 0: [30, 12.8], 90: [12.8, 20], 180: [30, 27.2], 270: [47.2, 20] };
  for (const [turn, place] of Object.entries(at)) {
    const free = { 0: box(1, 7, 59, 39), 90: box(7, 1, 59, 39), 180: box(1, 1, 59, 33), 270: box(1, 1, 53, 39) }[turn];
    assert.deepEqual(said(look([module('ESP32-S3-MINI-1', 'U1', [...place, Number(turn)]), area('GND', 'B.Cu', free)])), [], `${turn}°, free`);
    assert.deepEqual(said(look([module('ESP32-S3-MINI-1', 'U1', [...place, Number(turn)]), area('GND', 'B.Cu', box(1, 1, 59, 39))])), ['fail radio/copper-under-antenna U1'], `${turn}°, covered`);
  }
  // from below, its antenna points down
  const back = module('ESP32-S3-MINI-1', 'U1', [30, 27.2, 0], { side: 'B' });
  assert.deepEqual([said(look([back, area('GND', 'F.Cu', box(1, 1, 59, 33))])), said(look([back, area('GND', 'F.Cu', box(1, 1, 59, 39))]))], [[], ['fail radio/copper-under-antenna U1']]);
});

test('every module in the table: its own area is found, and a board that covers it gets a fault', () => {
  for (const { name, area: [, top], basis } of MODULES) {
    const print = module(name, 'U1', [30, -top, 0]);
    assert.deepEqual(said(look([print], { size: [60, 50] })), [], name);
    assert.deepEqual(said(look([print, area('GND', 'B.Cu', box(1, 0, 59, 49))], { size: [60, 50] })), ['fail radio/copper-under-antenna U1'], name);
    assert.match(basis, /page \d+$/, name);
  }
});

test('a module without a drawing, or with other pads, is not checked and never passes', () => {
  for (const value of ['ESP-12F', 'ESP32-H2-WROOM-07', 'MDBT42Q', 'RFM95W', 'ESP32-C3 SuperMini']) {
    const r = look([part('U1', value, [30, 13], [pad(1, 0, 0, 'GND')])]);
    assert.deepEqual([said(r), gaps(r)], [[], ['radio/antenna']], value);
    assert.match(why(r, 'radio/antenna'), /no maker's drawing of this module/);
  }
  const other = look([S3({ off: 1.4 }), area('GND', 'B.Cu', box(1, 0, 59, 39))]);
  assert.deepEqual([said(other), gaps(other)], [[], ['radio/antenna']]);
  assert.match(why(other, 'radio/antenna'), /do not fit the drawing of the ESP32-S3-MINI-1, they are up to .* mm off/);
  const few = look([part('U1', 'ESP32-S3-MINI-1', [30, 13], [pad(1, 0, 0, 'GND')])]);
  assert.deepEqual([said(few), gaps(few)], [[], ['radio/antenna']]);
  // a board without an outline: nobody knows where its edge is
  const bare = trackChecks(board({ items: [S3()] }).replace(/\(gr_rect.*\n/, ''));
  assert.deepEqual([said(bare), gaps(bare)], [[], ['radio/antenna']]);
});

test('an area that is not filled in the file is not taken for free of copper', () => {
  const r = look([S3(), area('GND', 'B.Cu', box(1, 0, 59, 39), [])]);
  assert.deepEqual([said(r), gaps(r)], [[], ['radio/copper-under-antenna']]);
  assert.match(why(r, 'radio/copper-under-antenna'), /area of GND on B\.Cu reaches under its antenna and is not filled/);
  // one that stays away does not matter
  assert.deepEqual(gaps(look([S3(), area('GND', 'B.Cu', GROUND, [])])), []);
});

test('an antenna in the middle of the board is a warning. At the edge, beyond it, or over a cut-out it is not', () => {
  const r = look([module('ESP32-S3-MINI-1', 'U1', [30, 24, 0])]);
  assert.deepEqual(said(r), ['warning radio/antenna-inside-board U1']);
  assert.match(r.findings[0].found, /11(\.\d+)? mm of board follow beyond its end/);
  assert.deepEqual(said(look([module('ESP32-S3-MINI-1', 'U1', [30, 16.8, 0])])), []); // 4 mm
  assert.deepEqual(said(look([module('ESP32-S3-MINI-1', 'U1', [30, 7, 0])])), []);
  const hole = '(gr_rect (start 20 6) (end 40 16.5) (stroke (width 0.1)) (layer "Edge.Cuts"))';
  assert.deepEqual(said(look([module('ESP32-S3-MINI-1', 'U1', [30, 24, 0]), hole])), []);
});

test('which module it is: the value counts before the footprint, and one with a socket has no antenna', () => {
  const of = (value, footprint = '') => { const m = moduleOf({ value, footprint }); return m && (m.module?.name ?? (m.socket ? 'socket' : 'unknown')); };
  assert.deepEqual(['ESP32-S3-WROOM-1-N16R8', 'ESP32-S3-WROOM-1U-N8', 'ESP32-WROOM-32E', 'ESP32-WROOM-32UE', 'ESP32-WROOM-32D', 'ESP32-S3-WROOM-2', 'ESP32-WROVER-IE', 'ESP32-C3-MINI-1-N4', 'ESP32-S3-MINI-1U'].map((v) => of(v)),
    ['ESP32-S3-WROOM-1', 'socket', 'ESP32-WROOM-32E', 'socket', 'unknown', 'unknown', 'socket', 'ESP32-C3-MINI-1', 'socket']);
  assert.equal(of('ESP32-S3-WROOM-1U', 'RF_Module:ESP32-S3-WROOM-1'), 'socket');
  assert.equal(of('Module', 'RF_Module:ESP32-S3-WROOM-1'), 'ESP32-S3-WROOM-1');
  for (const bare of ['ESP32-S3FN8', 'ESP32-C3', 'AP63205WU', 'STM32F103C8T6', 'SX1262', '10k']) assert.equal(of(bare), null, bare);
  // found by its footprint only: that is said
  assert.match(look([S3({ value: 'Module' })]).assumptions.join(' '), /U1 counts as an ESP32-S3-MINI-1, by the name of its footprint/);
  assert.equal(fit(MODULES[0], new Map()), null);
});

// ---- antennas and sockets ----
const PLANE = area('GND', 'B.Cu', box(0, 0, 60, 40));
const CHIP = part('U1', 'SX1262', [10, 20], [pad(1, 0, 0, 'RF'), pad(2, 0, 2, 'GND')]);
const SOCKET = (net = 'RF') => part('J1', 'U.FL', [20, 20], [pad(1, 0, 0, net), pad(2, 0, 2, 'GND')]);
const PLACES = part('C1', '1p', [15, 21], [pad(1, 0, -1, 'RF'), pad(2, 0, 1, 'GND')]);
const LINE = track('RF', 0.3, [[10, 20], [20, 20]]);
const only = (r, name) => said(r).filter((s) => s.includes(name));

test('no place for matching parts between chip and antenna is a warning. With one, also an empty one, it is not', () => {
  assert.deepEqual(only(look([CHIP, SOCKET(), LINE, PLANE]), 'matching'), ['warning radio/no-matching-place J1']);
  assert.deepEqual(only(look([CHIP, SOCKET(), PLACES, LINE, PLANE]), 'matching'), []);
  assert.deepEqual(only(look([CHIP, SOCKET(), PLACES.replace('(property "Value"', '(attr smd dnp) (property "Value"'), LINE, PLANE]), 'matching'), []);
  // through a part in the line
  const row = [CHIP, SOCKET('ANT'), part('L1', '2.2nH', [15, 20], [pad(1, -0.5, 0, 'RF'), pad(2, 0.5, 0, 'ANT')]), track('RF', 0.3, [[10, 20], [14.5, 20]]), track('ANT', 0.3, [[15.5, 20], [20, 20]]), PLANE];
  assert.deepEqual(only(look(row), 'matching'), []);
  const unclear = look([CHIP, part('J1', 'U.FL', [20, 20], [pad(1, 0, 0, 'RF'), pad(2, 0, 2, 'OTHER')]), LINE, PLANE]);
  assert.deepEqual([only(unclear, 'matching'), gaps(unclear)], [[], ['radio/antenna']]);
  assert.match(why(unclear, 'radio/antenna'), /not clear which net feeds/);
});

test('planted mistake 5: no ground on the next layer under the antenna track is a warning, without any settings', () => {
  const [good, none, half] = [[PLANE], [], [area('GND', 'B.Cu', box(0, 0, 16, 40))]].map((planes) => look([CHIP, SOCKET(), PLACES, LINE, ...planes]));
  assert.deepEqual([good, none, half].map((r) => only(r, 'no-plane')), [[], ['warning radio/no-plane-under-track J1'], []]);
  assert.match(none.findings.find((f) => f.rule === 'radio/no-plane-under-track').found, /no ground on the next copper layer along 9.*mm/);
  // on four layers the ground has to be on the next one, not further down
  assert.deepEqual(only(look([CHIP, SOCKET(), PLACES, LINE, PLANE], { layers: 4 }), 'no-plane').length, 1);
  const empty = look([CHIP, SOCKET(), PLACES, LINE, area('GND', 'B.Cu', box(0, 0, 60, 40), [])]);
  assert.deepEqual([only(empty, 'no-plane'), gaps(empty).includes('radio/no-plane-under-track')], [[], true]);
});

test('an antenna drawn on the board is found, and its tuning is not checked', () => {
  const inverted = part('AE1', 'Antenna', [20, 20], [pad(1, 0, 0, 'RF'), pad(2, 0, 2, 'GND')], { more: '(fp_line (start 0 0) (end 0 -10) (stroke (width 0.5)) (layer "F.Cu"))' });
  const r = look([CHIP, inverted, PLACES, LINE, PLANE]);
  assert.match(why(r, 'radio/antenna'), /AE1 is an antenna drawn on the board.*needs a field simulation or a measurement/);
  assert.match(why(look([CHIP, inverted, PLACES, LINE, PLANE], {}, { radio: [{ antenna: 'AE1', ghz: [2.4, 2.48] }] }), 'radio/antenna'), /AE1/);
});

test('a board without a radio and without fast tracks gets nothing from here, not even a line', () => {
  const r = look([part('R1', '10k', [10, 10], [pad(1, 0, 0, 'A'), pad(2, 2, 0, 'GND')]), track('A', 0.25, [[10, 10], [30, 10]]), via('A', 30, 10), PLANE]);
  assert.deepEqual([r.findings, r.notChecked, r.assumptions, r.lines, r.files.size], [[], [], [], [], 0]);
});
