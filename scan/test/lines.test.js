// Fast tracks: length, impedance, pairs, and the plane below them. Each rule with a fault, a warning, a good board, and one where it cannot tell.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readTouchstone } from '../../viewer/src/lines/touchstone.js';
import { mateOf } from '../lines.js';
import { readSettings } from '../settings.js';
import { trackChecks } from '../tracks.js';
import { area, board, box, pad, part, track, via } from './draw-board.js';

const look = (items, more = {}, settings = '') => trackChecks(board({ items, ...more }), readSettings(settings));
const said = (r) => r.findings.map((f) => `${f.result} ${f.rule}`);
const gaps = (r, important = true) => r.notChecked.filter((n) => n.important === important && n.check !== 'lines/details').map((n) => n.check);
const why = (r, check) => r.notChecked.find((n) => n.check === check)?.why;
const near = (got, want, away) => assert.ok(Math.abs(got - want) <= away, `${got} instead of ${want}`);

const PLANE = (layer = 'B.Cu') => area('GND', layer, box(0, 0, 60, 40));
/** An area with a slot across it, from y1 to y2 */
const SLIT = (x, wide, y1 = 0, y2 = 40, layer = 'B.Cu') => area('GND', layer, box(0, 0, 60, 40), [[[0, 0], [x, 0], [x, y1], [x, y2], [x, 40], [0, 40]], [[x + wide, 0], [60, 0], [60, 40], [x + wide, 40]], ...(y1 > 0 ? [box(x - 0.01, 0, x + wide + 0.01, y1)] : []), ...(y2 < 40 ? [box(x - 0.01, y2, x + wide + 0.01, 40)] : [])]);

// two chips 30 mm apart, and a pair between them: 0.3 mm wide, 0.2 mm apart
const [WIDE, APART] = [0.3, 0.5];
const PAIR = ({ p = 'USB_D+', n = 'USB_D-', width = WIDE, apart = APART, more = 0, layer = 'F.Cu' } = {}) => [
  part('U1', 'CHIP', [10, 20], [pad(1, 0, 0, p, `(layers "${layer}")`), pad(2, 0, apart, n, `(layers "${layer}")`)].map((x) => x.replace('(size 0.5 0.5)', '(size 0.2 0.2)'))),
  part('J1', 'USB-C', [40, 20], [pad(1, 0, 0, p, `(layers "${layer}")`), pad(2, 0, apart, n, `(layers "${layer}")`)].map((x) => x.replace('(size 0.5 0.5)', '(size 0.2 0.2)'))),
  track(p, width, [[10, 20], [40, 20]], layer),
  // a detour out and back makes one half longer
  track(n, width, more ? [[10, 20 + apart], [24, 20 + apart], [24, 20 + apart + more / 2], [26, 20 + apart + more / 2], [26, 20 + apart], [40, 20 + apart]] : [[10, 20 + apart], [40, 20 + apart]], layer),
];
const THIN = { layers: 4, gaps: [[0.21, 4.4], [1.065, 4.6], [0.21, 4.4]] };
const FOUR = [PLANE('In1.Cu'), PLANE('In2.Cu')];

test('planted mistake 4: one half of a pair 5 mm longer. Without settings a warning, with them a fault, and an even pair is clean', () => {
  const long = look([...PAIR({ more: 5 }), PLANE()]);
  assert.deepEqual(said(long), ['warning lines/pair-length']);
  assert.match(long.findings[0].found, /USB_D\+ is 30 mm long from U1 to J1, and USB_D- 35 mm: a difference of 5 mm/);
  assert.match(long.findings[0].why, /At 12 Mbit\/s, which most microcontrollers use, it does little/);
  assert.match(long.assumptions.join(' '), /Taken as USB 2 by their names, so as pairs for 90 ohm: USB_D\+ and USB_D-/);
  assert.deepEqual(said(look([...PAIR({ more: 3 }), PLANE()])), []);
  assert.deepEqual(said(look([...PAIR(), PLANE()])), []);
  const matched = (mm) => `matched:\n  - {nets: [USB_D+, USB_D-], max_difference_mm: ${mm}}`;
  assert.deepEqual([4.9, 5.1].map((mm) => said(look([...PAIR({ more: 5 }), PLANE()], {}, matched(mm)))), [['fail lines/pair-length'], []]);
});

test('planted mistake 3: a slot in the ground under a USB pair is a warning. A short one and a plane on the other side are not', () => {
  const r = look([...PAIR(), SLIT(20, 1)]);
  assert.deepEqual(said(r), ['warning lines/plane-gap']);
  assert.match(r.findings[0].found, /USB_D\+ and USB_D- cross a slot of 1 mm in the plane on B\.Cu/);
  // 3 mm to the end of the slot on both sides: the way round is short. 6 mm: it is not
  assert.deepEqual(said(look([...PAIR(), SLIT(20, 1, 17.5, 23.5)])), []);
  assert.deepEqual(said(look([...PAIR(), SLIT(20, 1, 14, 27)])), ['warning lines/plane-gap']);
  // between two planes the current changes over to the other one
  const inner = PAIR({ layer: 'In1.Cu' });
  const four = { layers: 4 };
  assert.deepEqual(said(look([...inner, PLANE('F.Cu'), SLIT(20, 1, 0, 40, 'In2.Cu'), PLANE('B.Cu')], four)).filter((s) => /gap/.test(s)), []);
  assert.deepEqual(said(look([...inner, SLIT(20, 1, 0, 40, 'In2.Cu'), PLANE('B.Cu')], four)).filter((s) => /gap/.test(s)), ['warning lines/plane-gap']);
});

test('a pair without any plane is a warning, and one whose areas are not filled is not checked', () => {
  const none = look(PAIR());
  assert.deepEqual(said(none).filter((s) => /missing/.test(s)), ['warning lines/plane-missing']);
  const empty = look([...PAIR(), area('GND', 'B.Cu', box(0, 0, 60, 40), [])]);
  assert.deepEqual([said(empty).filter((s) => /plane/.test(s)), gaps(empty, false).includes('lines/plane-missing')], [[], true]);
});

// ---- impedance ----
const RADIO = 'radio:\n  - {net: RF, ohms: 50, ghz: [2.4, 2.48]}';
const ANTENNA = (long, width) => [
  part('U1', 'SX1262', [5, 20], [pad(1, 0, 0, 'RF').replace('0.5 0.5', '0.2 0.2')]),
  part('J1', 'U.FL', [5 + long, 20], [pad(1, 0, 0, 'RF').replace('0.5 0.5', '0.2 0.2'), pad(2, 0, 4, 'GND')]),
  part('C1', '1p', [6, 23], [pad(1, 0, 0, 'RF').replace('0.5 0.5', '0.2 0.2'), pad(2, 0, 1, 'GND')]),
  track('RF', width, [[5, 20], [5 + long, 20]]),
];
const lines = (r) => said(r).filter((s) => /lines/.test(s));

test('planted mistake 2: a 50 mm antenna track over the wrong gap. A fault with the stack-up stated, not checked without it', () => {
  // 0.4 mm for 46 ohm over 0.21 mm, which is good enough, and the maker builds it over 0.10 mm
  const wrong = { layers: 4, gaps: [[0.0994, 4.1], [1.286, 4.6], [0.0994, 4.1]] };
  const r = look([...ANTENNA(50, 0.4), ...FOUR], wrong, RADIO);
  assert.deepEqual([lines(r), gaps(r)], [['fail lines/impedance'], []]);
  assert.match(r.findings.find((f) => f.rule === 'lines/impedance').found, /RF should have 50 ohm, and 50 of 50 mm have 2\d ohm, on F\.Cu/);
  assert.match(r.findings.find((f) => f.rule === 'lines/impedance').fix, /narrower/);
  const good = look([...ANTENNA(50, 0.4), ...FOUR], THIN, RADIO);
  assert.deepEqual([lines(good), gaps(good)], [[], []]);
  near(good.lines[0].ohms[0], 45.8, 1);
  // without the stack-up: it depends on the board, so it is not checked, and the settings can say it
  const open = look([...ANTENNA(50, 0.4), ...FOUR], { layers: 4 }, RADIO);
  assert.deepEqual([lines(open), gaps(open)], [[], ['lines/impedance']]);
  assert.match(why(open, 'lines/impedance'), /depends on the layers of the board, which the file does not state: .* ohm.* dB lost, with 0\.10 mm to the next layer/);
  assert.match(open.assumptions.join(' '), /usual figures that no maker has confirmed/);
  const told = (gap, er) => `${RADIO}\nstackup: {board: usual, source: mail of the maker, gaps_mm: [${gap}, 1.0, ${gap}], er: [${er}, 4.6, ${er}]}`;
  assert.deepEqual([told(0.0994, 4.1), told(0.21, 4.4)].map((s) => lines(look([...ANTENNA(50, 0.4), ...FOUR], { layers: 4 }, s))), [['fail lines/impedance'], []]);
  assert.match(look([...ANTENNA(50, 0.4), ...FOUR], { layers: 4 }, told(0.21, 4.4)).assumptions.join(' '), /stack-up in the settings \(mail of the maker\)/);
});

test('it is judged by what comes back, not by the ohms: a short wrong track is good, and half a decibel is a warning', () => {
  const wrong = { layers: 4, gaps: [[0.0994, 4.1], [1.286, 4.6], [0.0994, 4.1]] };
  assert.deepEqual([3, 8, 50].map((long) => lines(look([...ANTENNA(long, 0.4), ...FOUR], wrong, RADIO))), [[], ['warning lines/impedance'], ['fail lines/impedance']]);
  // 50 mm of 33 ohm is over the limit of half a decibel, of 34.5 ohm just under it
  const close = [0.32, 0.3].map((width) => look([...ANTENNA(50, width), ...FOUR], wrong, RADIO));
  assert.deepEqual(close.map(lines), [['warning lines/impedance'], []]);
  for (const [k, want] of [33.1, 34.5].entries()) near(close[k].lines[0].ohms[0], want, 0.5);
  // a net that was only guessed to be one never gets a fault
  const guessed = look([...ANTENNA(50, 0.4), ...FOUR], wrong);
  assert.deepEqual(lines(guessed), ['warning lines/impedance']);
  assert.match(guessed.assumptions.join(' '), /RF: taken as a radio track for 50 ohm at 0\.86 to 0\.93 GHz, because it leads to J1/);
});

test('where every usual board gives the same answer, no stack-up is needed', () => {
  // 0.2 mm on a board of two layers has far more than 50 ohm, whoever makes it
  const r = look([...ANTENNA(50, 0.2), PLANE()], {}, RADIO);
  assert.deepEqual([lines(r), gaps(r)], [['fail lines/impedance'], []]);
  assert.match(r.findings.find((f) => f.rule === 'lines/impedance').fix, /wider/);
  assert.equal(r.files.size, 0); // but no file with figures that nobody has stated
  const short = look([...ANTENNA(3, 0.2), PLANE()], {}, RADIO);
  assert.deepEqual([lines(short), gaps(short)], [[], []]);
});

test('no ground near the track: no impedance, and that is said', () => {
  const r = look(ANTENNA(50, 0.4), THIN, RADIO);
  assert.deepEqual([lines(r), gaps(r)], [[], ['lines/impedance']]);
  assert.match(why(r, 'lines/impedance'), /no ground near/);
  const half = look([...ANTENNA(50, 0.4), area('GND', 'In1.Cu', box(0, 0, 30, 40))], THIN, RADIO);
  assert.match(why(half, 'lines/impedance'), /25 of 50 mm have no ground near them/);
});

test('a pair on the wrong gap, with and without settings', () => {
  const matched = 'matched:\n  - {nets: [USB_D+, USB_D-], ohms: 90, ghz: 5, max_difference_mm: 2}';
  const good = look([...PAIR({ width: 0.3, apart: 0.5 }), ...FOUR], THIN, matched);
  assert.deepEqual([said(good), gaps(good)], [[], []]);
  near(good.lines[0].ohms[0], 90, 8);
  assert.deepEqual([good.lines[0].from, good.lines[0].to, good.lines[0].length_mm, good.lines[0].difference_mm], ['U1', 'J1', 30, 0]);
  const wide = look([...PAIR({ width: 0.8, apart: 1.0 }), ...FOUR], THIN, matched);
  assert.deepEqual(said(wide), ['fail lines/impedance']);
  // as USB 2, 30 mm of it is so short for the waves that it does nothing
  assert.deepEqual(said(look([...PAIR({ width: 0.8, apart: 1.0 }), ...FOUR], THIN)), []);
});

test('the settings and the board file disagree about the layers: a fault. What does not fit the board is not used', () => {
  const settings = (gapsMm, er) => `${RADIO}\nstackup: {source: maker, gaps_mm: [${gapsMm}], er: [${er}]}`;
  const r = look([...ANTENNA(4, 0.4), ...FOUR], THIN, settings('0.0994, 1.286, 0.0994', '4.1, 4.6, 4.1'));
  assert.deepEqual(said(r).filter((s) => /stackup/.test(s)), ['fail lines/stackup-differs']);
  assert.match(r.findings.find((f) => /stackup/.test(f.rule)).found, /F\.Cu to In1\.Cu: 0\.0994 in the settings and 0\.21 in the board file, mm/);
  assert.deepEqual(said(look([...ANTENNA(4, 0.4), ...FOUR], THIN, settings('0.2, 1.065, 0.2', '4.4, 4.6, 4.4'))), []);
  const two = look([...ANTENNA(4, 0.4), ...FOUR], THIN, settings('1.5', '4.5'));
  assert.deepEqual(gaps(two), ['settings/stackup']);
  assert.match(why(two, 'settings/stackup'), /1 gaps between copper layers, and this board has 3/);
});

test('names in the settings that are not on the board are said, never passed over', () => {
  const r = look([...PAIR(), PLANE()], {}, 'matched:\n  - {nets: [TX+, TX-], ohms: 100}\nradio:\n  - {net: ANT, ghz: [2.4, 2.5]}\n  - {antenna: AE7, ghz: [2.4, 2.5]}');
  assert.deepEqual(gaps(r).sort(), ['radio/antenna', 'settings/matched', 'settings/radio']);
  assert.match(why(r, 'settings/matched'), /no net TX\+, TX-/);
});

test('a group: the shortest and the longest of it', () => {
  const nets = ['DQ0', 'DQ1', 'DQ2'];
  const items = [...['U1', 'U2'].map((ref, k) => part(ref, 'CHIP', [10 + k * 30, 10], nets.map((net, i) => pad(i + 1, 0, i * 3, net)))), ...nets.map((net, i) => track(net, 0.15, i === 1 ? [[10, 13], [20, 13], [20, 14], [30, 14], [30, 13], [40, 13]] : [[10, 10 + i * 3], [40, 10 + i * 3]])), PLANE()];
  const r = (mm) => look(items, {}, `matched:\n  - {nets: [DQ0, DQ1, DQ2], max_difference_mm: ${mm}}`);
  assert.deepEqual([said(r(1.9)), said(r(2.1))], [['fail lines/pair-length'], []]);
  assert.match(r(1.9).findings[0].found, /DQ[02] is 30 mm long and DQ1 32 mm: a difference of 2 mm/);
  assert.deepEqual(r(2.1).lines.map((l) => [l.nets[0], l.length_mm]), [['DQ0', 30], ['DQ2', 30], ['DQ1', 32]]);
});

test('a net whose parts are joined by an area or not at all is not checked', () => {
  const [u1, j1, p, n] = PAIR();
  const broken = look([u1, j1, p, n.replace('(end 40 20.5)', '(end 30 20.5)'), PLANE()]);
  assert.deepEqual(gaps(broken, false).filter((c) => c === 'lines/pair-length'), ['lines/pair-length']);
  const lost = look([u1, j1, p.replace('(end 40 20)', '(end 30 20)'), n, PLANE()], {}, 'matched:\n  - {nets: [USB_D+, USB_D-], max_difference_mm: 1}');
  assert.deepEqual([said(lost), gaps(lost)], [[], ['lines/pair-length']]);
});

test('vias count into the length as in KiCad, with the copper of both layers', () => {
  const items = [part('U1', 'CHIP', [10, 20], [pad(1, 0, 0, 'A'), pad(2, 0, 5, 'B')]), part('U2', 'CHIP', [40, 20], [pad(1, 0, 0, 'A'), pad(2, 0, 5, 'B')]),
    track('A', 0.2, [[10, 20], [20, 20]]), via('A', 20, 20), track('A', 0.2, [[20, 20], [30, 20]], 'B.Cu'), via('A', 30, 20), track('A', 0.2, [[30, 20], [40, 20]]), track('B', 0.2, [[10, 25], [40, 25]])];
  const [line] = look(items, { gaps: [[1.51, 4.5]] }, 'matched:\n  - {nets: [A, B], max_difference_mm: 5}').lines;
  near(line.length_mm, 30 + 2 * 1.58, 0.01);
  near(line.other_mm, 30, 0.01);
});

test('which nets are two halves of one pair', () => {
  const names = new Set(['USB_D+', 'USB_D-', 'DP', 'DM', 'HDMI_TX1P', 'HDMI_TX1N', '/usb/D+', '/usb/D-', 'SS_TXP_CON', 'SS_TXN_CON', 'STOP', 'STON', '+5V', '-5V', 'PWM_P']);
  assert.deepEqual(['USB_D+', 'DP', 'HDMI_TX1P', '/usb/D+', 'SS_TXP_CON', 'PWM_P', 'USB_D-'].map((n) => mateOf(n, names)), ['USB_D-', 'DM', 'HDMI_TX1N', '/usb/D-', 'SS_TXN_CON', null, null]);
  // two nets that only look like a pair are not taken for a fast one
  const r = look([part('U1', 'X', [10, 10], [pad(1, 0, 0, 'SBUS_P'), pad(2, 0, 3, 'SBUS_N')]), part('U2', 'X', [40, 10], [pad(1, 0, 0, 'SBUS_P'), pad(2, 0, 3, 'SBUS_N')]), track('SBUS_P', 0.2, [[10, 10], [40, 10]]), track('SBUS_N', 0.2, [[10, 13], [40, 13]])]);
  assert.deepEqual([r.findings, r.lines], [[], []]);
});

test('the Touchstone file: only with a stated stack-up, and it says what is not in it', () => {
  const r = look([...ANTENNA(50, 0.4), ...FOUR], THIN, RADIO);
  assert.deepEqual([...r.files.keys()], ['RF.s2p']);
  const text = r.files.get('RF.s2p');
  assert.match(text, /^! RF: calculated by boardscan from its tracks alone, 50 mm\n! .*Not measured\./);
  const { ohms, points } = readTouchstone(text, 2);
  assert.deepEqual([ohms, points.length, points.at(-1).hz], [50, 201, 4.96e9]);
  for (const p of points) assert.ok(Math.hypot(...p.s11) ** 2 + Math.hypot(...p.s21) ** 2 <= 1 + 1e-9); // copper makes no energy
  // two nets on different sheets with one name get a file each
  const twice = look([...PAIR({ p: '/a/D+', n: '/a/D-' }), ...PAIR({ p: '/b/D+', n: '/b/D-' }).map((x) => x.replaceAll('U1', 'U3').replaceAll('J1', 'J3').replace(/\((at|start|end) (\d+) (\d+)/g, (_, w, x, y) => `(${w} ${x} ${Number(y) + (Number(x) ? 10 : 0)}`)), ...FOUR], THIN);
  assert.equal(twice.files.size, 2);
});

test('settings that make no sense are refused with a sentence, and good ones are read', () => {
  for (const [text, sentence] of [
    ['stackup: 4 layers', /has to be a map/], ['stackup: {gaps_mm: [1], er: [4]}', /needs a "source"/], ['stackup: {source: x, gaps_mm: [0], er: [4]}', /"gaps_mm"/],
    ['stackup: {source: x, gaps_mm: [0.2, 1], er: [4]}', /one number for each distance/], ['stackup: {source: x, gaps_mm: [1], er: [0.5]}', /"er"/], ['stackup: {source: x, gaps_mm: [1], er: [4], loss: [2]}', /"loss"/], ['stackup: {source: x, gaps: [1]}', /"gaps" is not known/],
    ['matched: USB', /has to be a list/], ['matched:\n  - {nets: [A], ohms: 90}', /two nets or more/], ['matched:\n  - {nets: [A, A], ohms: 90}', /two nets or more/], ['matched:\n  - {nets: [A, B]}', /needs "ohms", "max_difference_mm" or both/], ['matched:\n  - {nets: [A, B], ohms: 0}', /above 0/], ['matched:\n  - {nets: [A, B], max_difference_mm: -1}', /has to be a number/], ['matched:\n  - {nets: [A, B], ohm: 90}', /"ohm" is not known/],
    ['radio: ANT', /has to be a list/], ['radio:\n  - {ghz: [2.4, 2.5]}', /either "net"/], ['radio:\n  - {net: A, antenna: B, ghz: [2.4, 2.5]}', /either "net"/], ['radio:\n  - {net: A, ghz: 2.4}', /lowest and the highest/], ['radio:\n  - {net: A, ghz: [2.5, 2.4]}', /lowest and the highest/], ['radio:\n  - {net: A, ghz: [2.4, 2.5], ohms: -50}', /above 0/],
  ]) assert.throws(() => readSettings(text), sentence, text);
  const { stackup, matched, radio } = readSettings('');
  assert.deepEqual([stackup, matched, radio], [null, [], []]);
  assert.equal(readSettings('radio:\n  - {net: A, ghz: [2.4, 2.5]}').radio[0].ohms, 50);
  assert.deepEqual(readSettings('matched:\n  - {nets: [A, B], ohms: 90}').later, []); // no longer one of those that nothing uses
});
