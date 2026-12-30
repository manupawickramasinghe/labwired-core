import assert from 'node:assert/strict';
import { test } from 'node:test';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { suppliesOf } from '../src/supplies.js';

const part = (ref, value, pads, footprint = 'x:y') => ({ ref, value, footprint, fields: {}, dnp: false, at: [0, 0, 0], pads: Object.entries(pads).map(([number, said]) => { const [net, name = null] = [said].flat(); return { number, net, name }; }) });
const look = (parts, add) => { const board = { title: '', parts }; return suppliesOf(board, circuitFromBoard(board, { chip: false }), add); };
const LOAD = part('R1', '1k', { 1: '+12V', 2: 'GND' });

test('a supply comes in at a connector, by the name of its net, once', () => {
  const s = look([LOAD, part('J1', 'IN', { 1: '+12V', 2: 'GND' })]);
  assert.deepEqual(s.feeds.map(({ net, volts, at }) => [net, volts, at]), [['+12V', 12, 'J1']]);
  assert.ok(s.lines.some((l) => /^Vfeed_\S+ \S+ 0 12$/.test(l)), s.lines.join('\n'));
  assert.deepEqual(look([LOAD, part('J1', 'IN', { 1: '+12V', 2: 'GND' })], 'VX +12V 0 12').feeds, [], 'what is plugged in already wins');
});

test('mains and unknown volts are never switched on, and that is said', () => {
  const s = look([part('R1', '1k', { 1: 'LINE', 2: 'GND' }), part('R2', '1k', { 1: 'VBAT', 2: 'GND' }), part('J1', 'IN', { 1: 'LINE', 2: 'VBAT', 3: 'GND' })]);
  assert.deepEqual([s.feeds, s.unread.map((u) => u.net).sort()], [[], ['LINE', 'VBAT']]);
});

test('BT1 is a battery, but not if it is a button', () => {
  const named = (value, print) => look([part('R1', '1k', { 1: 'CELL', 2: 'GND' }), part('BT1', value, { 1: 'CELL', 2: 'GND' }, print)]);
  assert.deepEqual(named('CR2032', 'x:holder').feeds.map((f) => f.volts), [3]);
  const button = named('SW_PUSH', 'my:Tactile-6x6');
  assert.deepEqual([button.feeds, button.unread], [[], []]);
});
