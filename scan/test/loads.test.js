// Loads from the settings, followed through boards that can be worked out by hand.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadChecks } from '../loads.js';

const pad = (n, x, y, net, name, size = 3) => `(pad "${n}" thru_hole rect (at ${x} ${y}) (size ${size} ${size}) (drill 1) (layers "*.Cu") (net "${net}")${name ? ` (pinfunction "${name}")` : ''})`;
const part = (ref, value, x, y, pads, print = 'my:part') => `(footprint "${print}" (layer "F.Cu") (at ${x} ${y}) (property "Reference" "${ref}") (property "Value" "${value}") ${pads.map((p) => pad(...p)).join(' ')})`;
const track = (net, width, ...points) => points.slice(1).map((p, i) => `(segment (start ${points[i].join(' ')}) (end ${p.join(' ')}) (width ${width}) (layer "F.Cu") (net "${net}"))`).join(' ');
const board = (...items) => `(kicad_pcb (version 20260206) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (2 "B.Cu" signal) (25 "Edge.Cuts" user))
  (gr_rect (start 0 0) (end 100 50) (layer "Edge.Cuts") (stroke (width 0.1))) ${items.join('\n')})`;
/** 5 V in at J1, a fuse, 80 mm of track to J2, and back. The load hangs at J2 */
const LINE = (width = 2) => board(
  part('J1', 'IN', 5, 10, [['1', 0, 0, 'VIN'], ['2', 0, 30, 'GND']]), part('F1', '3A', 15, 10, [['1', -3, 0, 'VIN'], ['2', 3, 0, 'OUT']]), part('J2', 'OUT', 95, 10, [['1', 0, 0, 'OUT'], ['2', 0, 30, 'GND']]),
  track('VIN', 5, [5, 10], [12, 10]), track('OUT', width, [18, 10], [95, 10]), track('GND', 5, [5, 40], [95, 40]),
);
const load = (amps, more) => ({ from: 'OUT', to: 'GND', volts_dc: 5, amps, ...more });
const look = (text, loads, air = 25) => loadChecks(text, { loads, air });
const rules = (r) => r.findings.map((f) => `${f.result} ${f.rule} ${[...f.parts, ...f.nets].join()}`);
const gaps = (r) => r.notChecked.filter((n) => n.important).map((n) => n.check);

test('without a load current there is no answer about current and heat', () => {
  const r = look(LINE(), []);
  assert.deepEqual([r.findings, gaps(r)], [[], ['current', 'heat']]);
  assert.match(r.notChecked[0].why, /loads/);
});

test('the way of the current, and the voltage lost, by hand', () => {
  const r = look(LINE(), [load(2)]);
  assert.deepEqual([rules(r), gaps(r)], [[], []]);
  const [{ way, lost }] = r.loads;
  assert.deepEqual(way, ['J2', 'OUT', 'F1', 'VIN', 'J1', 'GND', 'J2']);
  // 0.0246 mohm for each square of 35 um: OUT 77 mm between the middles of its pads less 1.5 mm at both ends = 74 / 2 = 37 squares, VIN 4 / 5, GND 87 / 5 = 17.4: 55.2 squares
  assert.ok(Math.abs(lost - 2 * 55.2 * 1.724e-5 / 0.035) < 0.002, String(lost));
  assert.match(r.assumptions.join(), /2 A from OUT to GND/);
});

test('a long narrow track is a fault, and the finding says how wide it has to be', () => {
  const r = look(LINE(0.3), [load(3)]);
  const f = r.findings.find((x) => x.rule === 'current/track');
  assert.deepEqual([f.result, f.nets, f.basis.includes('IPC-2221')], ['fail', ['OUT'], true]);
  const wide = Number(/at least ([\d.]+) mm/.exec(f.fix)[1]);
  assert.ok(wide > 0.3 && wide < 2, f.fix);
  assert.ok(!look(LINE(wide), [load(3)]).findings.some((x) => x.rule === 'current/track'), 'that is enough');
});

test('heat: the hottest place, its limit, and the load that would be right', () => {
  const hot = look(LINE(1), [load(9)]);
  const f = hot.findings.find((x) => x.rule === 'heat/hot-spot');
  assert.equal(f.result, 'fail');
  assert.match(f.limit, /60 °C/);
  assert.equal(f.basis, 'estimate');
  const less = Number(/about ([\d.]+) A/.exec(f.fix)[1]);
  assert.ok(less < 9 && !look(LINE(1), [load(less * 0.98)]).findings.some((x) => x.rule === 'heat/hot-spot'), f.fix);
  // warm air counts at the end: a board over 105 °C is too hot, however little of it is its own
  assert.ok(!look(LINE(2), [load(3)], 25).findings.length);
  assert.ok(look(LINE(2), [load(3)], 104).findings.some((x) => x.rule === 'heat/hot-spot'));
});

test('more than a twentieth of the voltage lost on the way, with small voltages', () => {
  const r = look(LINE(1), [{ ...load(4), volts_dc: 1 }]);
  assert.ok(rules(r).some((s) => s.startsWith('warning current/voltage-lost')), rules(r).join());
});

const via = (net, x, y) => `(via (at ${x} ${y}) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net "${net}"))`;
test('one small via for a large current', () => {
  const far = (n) => board(part('J1', 'IN', 5, 10, [['1', 0, 0, 'OUT'], ['2', 0, 30, 'GND']]), part('J2', 'OUT', 95, 10, [['2', 0, 30, 'GND']]), `(footprint "my:smd" (layer "B.Cu") (at 95 10) (property "Reference" "J3") (property "Value" "OUT") (pad "1" smd rect (at 0 0) (size 3 3) (layers "B.Cu") (net "OUT")))`,
    track('OUT', 5, [5, 10], [50, 10]), track('OUT', 5, [50, 10], [95, 10]).replace('F.Cu', 'B.Cu'), track('GND', 5, [5, 40], [95, 40]), ...Array.from({ length: n }, (_, i) => via('OUT', 48 + i * 0.5, 10)));
  const one = look(far(1), [load(6, { feed: 'J1' })]);
  assert.ok(rules(one).includes('warning current/via OUT'), rules(one).join() + JSON.stringify(one.notChecked));
  assert.ok(!rules(look(far(8), [load(6, { feed: 'J1' })])).includes('warning current/via OUT'));
});

test('a load that cannot be followed is not checked, with the reason', () => {
  const why = (r) => r.notChecked.filter((n) => n.important).map((n) => n.why).join(' ');
  assert.match(why(look(LINE(), [{ ...load(2), from: 'NOPE' }])), /no net NOPE/);
  assert.match(why(look(LINE(), [{ ...load(2), feed: 'J9' }])), /no part J9/);
  // nothing leads from the output to a supply
  const cut = LINE().replace(part('F1', '3A', 15, 10, [['1', -3, 0, 'VIN'], ['2', 3, 0, 'OUT']]), part('U9', 'ABC', 15, 10, [['1', -3, 0, 'VIN'], ['2', 3, 0, 'OUT']]));
  const lost = look(cut, [load(2)]);
  assert.deepEqual([rules(lost), gaps(lost)], [[], ['current', 'heat']]);
  assert.match(why(lost), /U9/);
  // a gap in the copper
  assert.match(why(look(LINE().replace(track('OUT', 2, [18, 10], [95, 10]), track('OUT', 2, [18, 10], [60, 10])), [load(2)])), /not joined/);
});

const RELAY = (contact) => board(
  part('J1', 'MAINS', 5, 10, [['1', 0, 0, 'LINE'], ['2', 0, 15, 'NEUTRAL'], ['3', 0, 30, 'NEUTRAL']]), part('K1', 'SRD-05VDC-SL-C', 50, 20, [['1', 0, 0, 'LINE', 'COM'], ['2', 10, 5, '+5V', 'A1'], ['3', 0, 10, contact, 'NO'], ['4', 0, 15, 'NC', 'NC'], ['5', 10, 10, 'COIL', 'A2']], 'my:Relay_SRD'), part('J2', 'LOAD', 95, 10, [['1', 0, 0, 'NO']]),
  track('LINE', 6, [5, 10], [50, 20]), track('NO', 6, [50, 30], [95, 10]), track('NEUTRAL', 6, [5, 25], [5, 40]),
);
test('mains through a relay: its contact has a rating, and its coil is warm', () => {
  const mains = (amps) => look(RELAY('NO'), [{ from: 'NO', to: 'NEUTRAL', volts_ac: 230, amps }]);
  assert.deepEqual(mains(6).loads[0].way, ['J2', 'NO', 'K1', 'LINE', 'J1', 'NEUTRAL', 'J1']);
  assert.ok(!rules(mains(10)).some((s) => /part-rating/.test(s)));
  const f = mains(12).findings.find((x) => x.rule === 'current/part-rating');
  assert.deepEqual([f.result, f.parts, f.limit], ['fail', ['K1'], '10 A']);
  assert.match(mains(6).assumptions.join(), /K1 on/);
});

test('a current never goes in at one contact of a relay and out at the other, and two sources are a question', () => {
  // NC is on a connector too, and nothing else feeds the common contact
  const both = RELAY('NO').replace('"LINE") (pinfunction "COM")', '"MIDDLE") (pinfunction "COM")') + '';
  const nc = both.replace('(pad "1" thru_hole rect (at 0 0) (size 3 3) (drill 1) (layers "*.Cu") (net "NO"))', '(pad "1" thru_hole rect (at 0 0) (size 3 3) (drill 1) (layers "*.Cu") (net "NO")) (pad "2" thru_hole rect (at 0 5) (size 3 3) (drill 1) (layers "*.Cu") (net "NC"))');
  const r = look(nc, [{ from: 'NO', to: 'NEUTRAL', volts_ac: 230, amps: 5 }]);
  assert.deepEqual([r.findings, gaps(r)], [[], ['current', 'heat']]);
  // two fuses lead to two connectors
  const two = LINE().replace(part('J2', 'OUT', 95, 10, [['1', 0, 0, 'OUT'], ['2', 0, 30, 'GND']]), `${part('J2', 'OUT', 95, 10, [['1', 0, 0, 'OUT'], ['2', 0, 30, 'GND']])} ${part('F2', '3A', 50, 25, [['1', -3, 0, 'BAT'], ['2', 3, 0, 'OUT']])} ${part('J5', 'BATTERY', 30, 25, [['1', 0, 0, 'BAT']])}`);
  const asks = look(two, [load(2)]);
  assert.match(asks.notChecked[0].why, /J1 at VIN and J5 at BAT|J5 at BAT and J1 at VIN/);
  assert.deepEqual(gaps(look(two, [load(2, { feed: 'J1' })])), []);
});

test('shunts and terminals by their other names, and a ground that is at mains', () => {
  const meter = board(
    part('JP1', 'LINE NEUTRAL', 5, 10, [['1', 0, 0, 'LINE'], ['2', 0, 15, 'NEUTRAL'], ['3', 0, 30, 'NEUTRAL']], 'old:SCREWTERMINAL-3'), part('R1', '5mR', 30, 10, [['1', -3, 0, 'LINE'], ['2', 3, 0, 'GND_AC']]), part('J2', 'LOAD', 95, 10, [['1', 0, 0, 'OUT']]), part('F1', '10A', 60, 10, [['1', -3, 0, 'GND_AC'], ['2', 3, 0, 'OUT']]),
    track('LINE', 6, [5, 10], [27, 10]), track('GND_AC', 6, [33, 10], [57, 10]), track('OUT', 6, [63, 10], [95, 10]), track('NEUTRAL', 6, [5, 25], [5, 40]),
  );
  const r = look(meter, [{ from: 'OUT', to: 'NEUTRAL', volts_ac: 230, amps: 10 }]);
  assert.deepEqual(r.loads[0]?.way, ['J2', 'OUT', 'F1', 'GND_AC', 'R1', 'LINE', 'JP1', 'NEUTRAL', 'JP1'], JSON.stringify(r.notChecked));
  // the shunt: 5 mohm x (10 A)² = 0.5 W beside the copper
  assert.ok(Math.abs(r.summary.watts - r.summary.copper - 0.5) < 0.001, JSON.stringify(r.summary));
});

test('neutral on a connector of its own is the way back', () => {
  const two = board(part('J1', 'LINE', 5, 10, [['1', 0, 0, 'LINE']]), part('J3', 'NEUTRAL', 5, 40, [['1', 0, 0, 'NEUTRAL'], ['2', 10, 0, 'NEUTRAL']]), part('F1', '10A', 50, 10, [['1', -3, 0, 'LINE'], ['2', 3, 0, 'OUT']]), part('J2', 'LOAD', 95, 10, [['1', 0, 0, 'OUT']]),
    track('LINE', 6, [5, 10], [47, 10]), track('OUT', 6, [53, 10], [95, 10]), track('NEUTRAL', 6, [5, 40], [15, 40]));
  const r = look(two, [{ from: 'OUT', to: 'NEUTRAL', volts_ac: 230, amps: 5 }]);
  assert.deepEqual([r.loads[0]?.way, gaps(r)], [['J2', 'OUT', 'F1', 'LINE', 'J1', 'NEUTRAL', 'J3'], []]);
});
