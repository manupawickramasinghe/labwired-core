// The report for people: what comes first, that nothing of a board can get out of its text, and the pictures.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportOf, waveOf, whereOf } from '../report.js';

const fault = (more) => ({ id: 'a1', rule: 'protection/coil-without-diode', result: 'fail', severity: 'high', parts: ['K1', 'Q1'], nets: ['+5V'], found: 'Nothing takes the current of the coil of K1.', limit: null, why: 'The voltage rises.', fix: 'Fit a diode.', basis: 'a rule', count: 1, places: [], image: null, ...more });
const result = (more) => ({ tool: 'boardscan', version: '0.1.0', verdict: 'faults found', exit_code: 1, board: 'lamp.kicad_pcb', files: [{ name: 'lamp.kicad_pcb', sha256: 'ab'.repeat(32) }], kicad: '10.0.9', ignored: [], assumptions: ['Air of 25 °C.'], not_checked: [{ check: 'firmware', why: 'the program is not run yet', important: true }, { check: 'matching', why: 'not looked at', important: false }], findings: [fault()], part_loads: [], loads: [], note: 'A note.', ...more });
const place = (html, text) => { const i = html.indexOf(text); assert.notEqual(i, -1, `"${text}" is not in the report`); return i; };

test('the verdict first, then what was ignored, not checked and assumed, and only then the faults', () => {
  const html = reportOf(result({ ignored: [fault({ id: 'b2', rule: 'kicad/drc/clearance', found: 'Too close.', ignored_by: 'the settings file', reason: 'Checked by hand' })] }));
  const order = ['1 fault found', 'Checked by hand', 'The program is not run yet', 'Air of 25', 'Nothing takes the current'].map((t) => place(html, t));
  assert.deepEqual(order, order.toSorted((a, b) => a - b));
  for (const t of ['Fit a diode.', 'The voltage rises.', 'K1', 'KiCad 10.0.9', 'ab'.repeat(8)]) place(html, t);
});

test('without a fault it does not say that the board is good', () => {
  const none = reportOf(result({ verdict: 'not checked', exit_code: 2, findings: [] }));
  place(none, 'No fault found, but the check is not complete');
  const clean = reportOf(result({ verdict: 'no fault found', exit_code: 0, findings: [], not_checked: [] }));
  place(clean, 'No fault found');
  for (const html of [none, clean]) assert.doesNotMatch(html, /\b(safe|certified|guaranteed|passed)\b/i);
});

test('text from a board is only text, and the page can load and run nothing', () => {
  const evil = '<img src=x onerror=alert(1)>"\'&</style><script>';
  const html = reportOf(result({ board: evil, assumptions: [evil], findings: [fault({ found: evil, parts: [evil], nets: [evil], why: evil, fix: evil, basis: evil })], part_loads: [{ ref: evil, what: evil, limit: 1, found: 1, unit: 'V', percent: 100, source: evil }] }), { title: evil });
  assert.doesNotMatch(html, /<img src=x|<script|onerror=alert\(1\)>/);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"/);
  assert.doesNotMatch(html, /(src|href)="(?!data:|#)/);
  assert.doesNotMatch(waveOf({ t: [0, 1], v: [0, 1], limit: 1, unit: evil, what: evil }), /<img|<script/);
});

test('the wave behind a fault shows the limit and the time', () => {
  const svg = waveOf({ t: [0.01, 0.0101, 0.0102, 0.0103], v: [0, 5, 361, 6], limit: 30, unit: 'V', what: 'drain to source' });
  assert.match(svg, /^<svg[^>]*role="img"[^>]*aria-label="[^"]*361/);
  assert.match(svg, /30 V/);
  assert.match(svg, /ms/);
  assert.equal(waveOf({ t: [0], v: [1], limit: 1, unit: 'V', what: 'x' }), '', 'one point is no wave');
});

test('the map of the board marks the parts of a fault', () => {
  const shape = { width: 40, height: 20, outline: [[-20, -10], [20, -10], [20, 10], [-20, 10]], holes: [], parts: [{ ref: 'K1', side: 'front', box: [-5, -5, 5, 5] }, { ref: 'R1', side: 'back', box: [10, 0, 12, 1] }] };
  const svg = whereOf(shape, ['K1']);
  assert.match(svg, /aria-label="Where K1 is on the board, from above"/);
  assert.equal((svg.match(/class="mark"/g) ?? []).length, 1);
  assert.match(whereOf(shape, ['R1']), /from below/);
  assert.equal(whereOf(shape, ['X9']), '');
  assert.equal(whereOf(null, ['K1']), '');
});

test('the words fit the number, and the other side is named', () => {
  place(reportOf(result()), 'before it is repaired');
  place(reportOf(result({ findings: [fault(), fault({ id: 'c3' })] })), 'before they are repaired');
  const shape = { width: 40, height: 20, outline: [[-20, -10], [20, -10], [20, 10]], holes: [], parts: [{ ref: 'K1', side: 'front', box: [-5, -5, 5, 5] }, { ref: 'Q1', side: 'back', box: [10, 0, 12, 1] }] };
  place(reportOf(result(), { shape }), 'Q1 is on the other side.');
});

test('pictures are inside the page, and one that is missing is left out', () => {
  const html = reportOf(result({ findings: [fault({ rule: 'heat/hot-spot', image: 'images/heat.png' })] }), { pictures: new Map([['heat', Buffer.from('PNG')]]) });
  assert.match(html, /src="data:image\/png;base64,UE5H"/);
  assert.doesNotMatch(reportOf(result()), /<img/);
  // the same picture is not shown again in each warning
  const track = (id) => fault({ id, rule: 'current/track', result: 'warning', severity: 'medium', image: 'images/current.png' });
  const two = reportOf(result({ findings: [track('x'), track('y')] }), { pictures: new Map([['current', Buffer.from('PNG')]]) });
  assert.deepEqual([two.match(/<img/g).length, two.match(/href="#picture-current"/g).length, two.match(/id="picture-current"/g).length], [1, 2, 1]);
});
