// Tests for F51 board comparison (viewer/src/board-diff.js) and compare_boards MCP tool.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Session } from '../mcp/session.js';
import { toolsFor } from '../mcp/tools.js';
import { diffBoards, diffFindings, formatBoardDiff } from '../src/board-diff.js';
import { mistakes } from '../src/schema.js';

const made = [];
after(() => { for (const f of made) rmSync(f, { recursive: true, force: true }); });

const pad = (num, x, y, net) => `(pad "${num}" smd rect (at ${x} ${y}) (size 0.6 0.6) (layers "F.Cu") ${net ? `(net "${net}")` : ''})`;
const fp = (ref, val, footprint, [x, y, deg = 0], pads, layer = 'F.Cu') => (
  `(footprint "${footprint}" (layer "${layer}") (at ${x} ${y} ${deg}) `
  + `(property "Reference" "${ref}") (property "Value" "${val}") ${pads.join(' ')})`
);
const seg = (net, width, [x1, y1], [x2, y2], layer = 'F.Cu') => (
  `(segment (start ${x1} ${y1}) (end ${x2} ${y2}) (width ${width}) (layer "${layer}") (net "${net}"))`
);
const via = (net, x, y) => `(via (at ${x} ${y}) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net "${net}"))`;
const pcb = (items) => `(kicad_pcb (version 20241229) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal))\n${items.join('\n')}\n)`;

test('identical boards report no changes', () => {
  const board = pcb([
    fp('R1', '10k', 'R_0603', [10, 10, 0], [pad('1', -1, 0, '+3V3'), pad('2', 1, 0, 'SIG')]),
    seg('+3V3', 0.25, [0, 0], [9, 10]),
  ]);
  const diff = diffBoards(board, board);
  assert.equal(diff.summary.has_changes, false);
  assert.equal(diff.parts.unchanged_count, 1);
  assert.equal(diff.nets.unchanged_count, 2);
  assert.equal(diff.tracks.changed.length, 0);
  assert.match(formatBoardDiff(diff), /No differences found/);
});

test('detects added, removed, value/footprint/side changed, and moved parts', () => {
  const oldPcb = pcb([
    fp('R1', '10k', 'R_0603', [10, 10, 0], [pad('1', -1, 0, '+3V3'), pad('2', 1, 0, 'SIG')]),
    fp('R2', '4k7', 'R_0603', [20, 10, 0], [pad('1', -1, 0, 'SIG'), pad('2', 1, 0, 'GND')]),
    fp('C1', '100n', 'C_0402', [15, 15, 0], [pad('1', -0.5, 0, '+3V3'), pad('2', 0.5, 0, 'GND')]),
    fp('C2', '1u', 'C_0603', [30, 10, 0], [pad('1', -1, 0, '+3V3'), pad('2', 1, 0, 'GND')]),
  ]);
  const newPcb = pcb([
    fp('R1', '22k', 'R_0805', [10, 10, 0], [pad('1', -1, 0, '+3V3'), pad('2', 1, 0, 'SIG2')]),
    fp('R2', '4k7', 'R_0603', [23, 14, 90], [pad('1', -1, 0, 'SIG2'), pad('2', 1, 0, 'GND')], 'B.Cu'),
    fp('C1', '100n', 'C_0402', [15, 15.004, 0], [pad('1', -0.5, 0, '+3V3'), pad('2', 0.5, 0, 'GND')]), // within 0.01 mm tol
    fp('C3', '10u', 'C_0805', [35, 15, 0], [pad('1', -1, 0, '+3V3'), pad('2', 1, 0, 'GND')]),
  ]);

  const diff = diffBoards(oldPcb, newPcb);
  assert.equal(diff.summary.has_changes, true);
  assert.deepEqual(diff.parts.added.map((p) => p.ref), ['C3']);
  assert.deepEqual(diff.parts.removed.map((p) => p.ref), ['C2']);
  assert.equal(diff.parts.unchanged_count, 1);

  const r1 = diff.parts.changed.find((c) => c.ref === 'R1');
  assert.deepEqual(r1.changes.value, { from: '10k', to: '22k' });
  assert.deepEqual(r1.changes.footprint, { from: 'R_0603', to: 'R_0805' });
  assert.deepEqual(r1.changes.pads.changed, [{ number: '2', from: 'SIG', to: 'SIG2' }]);

  const r2 = diff.parts.changed.find((c) => c.ref === 'R2');
  assert.deepEqual(r2.changes.side, { from: 'front', to: 'back' });
  assert.equal(r2.changes.moved.distance_mm, 5);
  assert.equal(r2.changes.moved.dtheta_deg, 90);

  assert.deepEqual(diff.nets.added, ['SIG2']);
  assert.deepEqual(diff.nets.removed, ['SIG']);
  const v3 = diff.nets.changed.find((n) => n.net === '+3V3');
  assert.deepEqual(v3.pads_added, ['C3.1']);
  assert.deepEqual(v3.pads_removed, ['C2.1']);

  const text = formatBoardDiff(diff, { oldLabel: 'v1', newLabel: 'v2' });
  assert.match(text, /v1 -> v2/);
  assert.match(text, /value 10k -> 22k/);
  assert.match(text, /moved 5 mm, rotated 90°/);
});

test('diffs track widths, lengths, and vias per net', () => {
  const oldPcb = pcb([
    seg('+3V3', 0.25, [0, 0], [10, 0]),
    seg('OLD_NET', 0.2, [0, 5], [5, 5]),
  ]);
  const newPcb = pcb([
    seg('+3V3', 0.5, [0, 0], [15, 0]),
    via('+3V3', 15, 0),
    seg('NEW_NET', 0.3, [0, 8], [6, 8]),
  ]);

  const diff = diffBoards(oldPcb, newPcb);
  assert.equal(diff.tracks.added.length, 1);
  assert.equal(diff.tracks.added[0].net, 'NEW_NET');
  assert.equal(diff.tracks.removed.length, 1);
  assert.equal(diff.tracks.removed[0].net, 'OLD_NET');
  assert.equal(diff.tracks.changed.length, 1);
  assert.deepEqual(diff.tracks.changed[0], {
    net: '+3V3',
    length_old_mm: 10,
    length_new_mm: 15,
    delta_length_mm: 5,
    min_width_old_mm: 0.25,
    min_width_new_mm: 0.5,
    max_width_old_mm: 0.25,
    max_width_new_mm: 0.5,
    widths_old_mm: [0.25],
    widths_new_mm: [0.5],
    segment_old_count: 1,
    segment_new_count: 1,
    via_old_count: 0,
    via_new_count: 1,
  });
  assert.equal(diff.tracks.totals.delta_length_mm, 6);
  assert.equal(diff.tracks.totals.vias_new, 1);
});

test('diffFindings reports new, fixed, changed, and unchanged findings', () => {
  const oldFindings = [
    { id: 'aaa', rule: 'kicad/drc/clearance', parts: ['R1'], nets: ['A'], severity: 'high', result: 'fail', found: 'too close' },
    { id: 'bbb', rule: 'protection/missing-tvs', parts: ['J1'], nets: ['VBUS'], severity: 'medium', result: 'warn', found: 'no tvs' },
    { id: 'ccc', rule: 'limits/voltage', parts: ['C1'], nets: ['+5V'], severity: 'low', result: 'warn', found: 'derating' },
  ];
  const newFindings = [
    { id: 'bbb', rule: 'protection/missing-tvs', parts: ['J1'], nets: ['VBUS'], severity: 'high', result: 'fail', found: 'no tvs' },
    { id: 'ccc', rule: 'limits/voltage', parts: ['C1'], nets: ['+5V'], severity: 'low', result: 'warn', found: 'derating' },
    { id: 'ddd', rule: 'kicad/drc/shorting_items', parts: ['U1'], nets: ['GND', '+3V3'], severity: 'high', result: 'fail', found: 'short' },
  ];
  const delta = diffFindings(oldFindings, newFindings);
  assert.deepEqual(delta.new.map((f) => f.id), ['ddd']);
  assert.deepEqual(delta.fixed.map((f) => f.id), ['aaa']);
  assert.equal(delta.changed.length, 1);
  assert.equal(delta.changed[0].id, 'bbb');
  assert.equal(delta.unchanged_count, 1);
});

test('compare_boards MCP tool diffs files and report.json inside session.root', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'viewer-diff-mcp-'));
  made.push(folder);
  const v1 = pcb([fp('R1', '10k', 'R_0603', [0, 0], [pad('1', -1, 0, 'A'), pad('2', 1, 0, 'B')])]);
  const v2 = pcb([fp('R1', '20k', 'R_0603', [0, 0], [pad('1', -1, 0, 'A'), pad('2', 1, 0, 'B')])]);
  writeFileSync(join(folder, 'v1.kicad_pcb'), v1);
  writeFileSync(join(folder, 'v2.kicad_pcb'), v2);
  writeFileSync(join(folder, 'r1.json'), JSON.stringify({ findings: [{ id: 'f1', rule: 'r', parts: ['R1'], nets: [], severity: 'high', result: 'fail' }] }));
  writeFileSync(join(folder, 'r2.json'), JSON.stringify({ findings: [] }));

  const session = Object.assign(Object.create(Session.prototype), { root: folder });
  const tool = toolsFor(session).find((t) => t.name === 'compare_boards');
  assert.ok(tool);
  const res = await tool.handler({ old_board: 'v1.kicad_pcb', new_board: 'v2.kicad_pcb', old_report: 'r1.json', new_report: 'r2.json' });
  assert.deepEqual(mistakes(tool.outputSchema, res.structuredContent), []);
  assert.equal(res.structuredContent.summary.parts_changed, 1);
  assert.equal(res.structuredContent.summary.findings_fixed, 1);
  await assert.rejects(tool.handler({ old_board: '../nope.kicad_pcb', new_board: 'v2.kicad_pcb' }), /outside|No file/i);
});
