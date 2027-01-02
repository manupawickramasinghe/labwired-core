import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Session } from '../mcp/session.js';
import { toolsFor } from '../mcp/tools.js';
import { DISCLAIMER, STANDARDS, checkCreepage, detectMainsNets, isMainsNet } from '../src/creepage.js';
import { readShape } from '../src/kicad-shape.js';
import { mistakes } from '../src/schema.js';

const made = [];
after(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });

const EDGE = '(layer "Edge.Cuts") (stroke (width 0.1))';
const padAt = (ref, net, x, y, w = 2, h = 2, layers = '"F.Cu" "F.Mask"') =>
  `(footprint "x:P" (layer "${layers.includes('B.Cu') && !layers.includes('F.Cu') ? 'B.Cu' : 'F.Cu'}") (at ${x} ${y}) (property "Reference" "${ref}") (pad "1" smd rect (at 0 0) (size ${w} ${h}) (layers ${layers}) (net "${net}")))`;
const board = (items, { x1 = 0, y1 = 0, x2 = 40, y2 = 20, thickness = 1.6 } = {}) =>
  `(kicad_pcb (version 20240108) (general (thickness ${thickness})) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (gr_rect (start ${x1} ${y1}) (end ${x2} ${y2}) ${EDGE}) ${items.join('\n')})`;

test('kicad-shape exposes interior cutouts and open milled slots on Edge.Cuts while preserving outline and holes', () => {
  const closedSlot = `(gr_rect (start 19 4) (end 21 16) ${EDGE})`;
  const openSlit = `(gr_line (start 10 5) (end 10 15) (layer "Edge.Cuts") (stroke (width 0.8)))`;
  const s = readShape(board([closedSlot, openSlit]));
  assert.equal(s.outline.length, 4);
  assert.equal(s.holes.length, 1);
  assert.equal(s.cutouts.length, 1);
  assert.equal(s.slots.length, 2);
  const closed = s.slots.find((slot) => slot.closed);
  const open = s.slots.find((slot) => !slot.closed);
  assert.ok(closed && closed.points.length === 4);
  assert.ok(open && open.points.length === 2 && Math.abs(open.width - 0.8) < 1e-6);
  // Centered coords: board middle is (20, 10)
  assert.deepEqual(open.points, [[-10, -5], [-10, 5]]);
});

test('mains net auto-detection matches required patterns without false positives on LV nets', () => {
  for (const name of ['L', 'N', 'AC_L', 'AC_N', 'MAINS', 'MAINS_L', '230V', '230V_AC', 'LINE', 'NEUTRAL', 'HV_BUS', '/Power/AC_L']) {
    assert.equal(isMainsNet(name), true, `expected ${name} to match mains`);
  }
  for (const name of ['GND', '+3V3', '+5V', 'VCC', 'SDA', 'SCL', 'LED', 'LAMP', 'NET1', 'NRST', 'unconnected-(U1-Pad1)']) {
    assert.equal(isMainsNet(name), false, `did not expect ${name} to match mains`);
  }
  assert.deepEqual(detectMainsNets(['GND', 'AC_L', 'CUSTOM_HV'], ['CUSTOM_HV']), ['AC_L', 'CUSTOM_HV']);
  assert.deepEqual(detectMainsNets(['GND', 'AC_L', 'CUSTOM_HV'], ['CUSTOM_HV'], false), ['CUSTOM_HV']);
});

test('analytical straight-line clearance and creepage match within 0.1 mm', () => {
  // Two 2x2 mm pads on F.Cu centered at x=15 and x=21 -> inner edges at 16 and 20 -> gap = 4.0 mm
  const pcb = board([
    padAt('J1', 'AC_L', 15, 10, 2, 2),
    padAt('J2', 'GND', 21, 10, 2, 2),
  ]);
  const res = checkCreepage(pcb, { standard: 'iec-62368-1-basic' });
  assert.equal(res.checked, true);
  assert.equal(res.ok, true);
  assert.ok(Math.abs(res.minClearanceMm - 4.0) < 0.1, `clearance ${res.minClearanceMm} != 4.0`);
  assert.ok(Math.abs(res.minCreepageMm - 4.0) < 0.1, `creepage ${res.minCreepageMm} != 4.0`);
  assert.equal(res.worst.usedSlotOrEdge, false);
  assert.equal(res.disclaimer, DISCLAIMER);
  assert.match(res.disclaimer, /Not a safety certification/i);
});

test('milled closed cutout slot forces longer surface creepage around the slot while air clearance stays straight', () => {
  // Pads at x=16 (right edge 17) and x=24 (left edge 23), y=10 -> straight clearance = 6.0 mm.
  // Vertical milled slot x in [19.5, 20.5], y in [4, 16] forces path around y=4 or y=16.
  // Analytical shortest path around slot from top-right pad corner (17, 9) to top-left pad corner (23, 9):
  // (17, 9) -> (19.5, 4) -> (20.5, 4) -> (23, 9) = 2 * hypot(2.5, 5) + 1.0 = 12.180 mm.
  const slot = `(gr_rect (start 19.5 4) (end 20.5 16) ${EDGE})`;
  const pcb = board([
    slot,
    padAt('J1', 'MAINS', 16, 10, 2, 2),
    padAt('J2', 'GND', 24, 10, 2, 2),
  ]);
  const res = checkCreepage(pcb, { standard: 'iec-62368-1-reinforced' });
  assert.equal(res.checked, true);
  assert.ok(Math.abs(res.minClearanceMm - 6.0) < 0.1, `clearance ${res.minClearanceMm} != 6.0`);
  const expectedCreepage = 2 * Math.hypot(2.5, 5) + 1.0;
  assert.ok(res.minCreepageMm > res.minClearanceMm + 5.0, `creepage ${res.minCreepageMm} should be much longer than clearance ${res.minClearanceMm}`);
  assert.ok(Math.abs(res.minCreepageMm - expectedCreepage) < 0.5, `creepage ${res.minCreepageMm} vs expected ${expectedCreepage}`);
  assert.equal(res.worst.usedSlotOrEdge, true);
  assert.equal(res.ok, true);
});

test('open milled Edge.Cuts slit forces surface creepage around the slit ends', () => {
  // Pads at x=16 (right edge 17) and x=24 (left edge 23), y=10 -> straight clearance = 6.0 mm.
  // Single open line slit at x=20, y in [4, 16].
  // Analytical shortest path from top-right pad corner (17, 9) around open slit tip (20, 4) (half-width 0.1 -> y=3.9) to (23, 9):
  // 2 * hypot(3, 5.1) = 11.832 mm.
  const slit = `(gr_line (start 20 4) (end 20 16) (layer "Edge.Cuts") (stroke (width 0.2)))`;
  const pcb = board([
    slit,
    padAt('J1', 'LINE', 16, 10, 2, 2),
    padAt('J2', 'GND', 24, 10, 2, 2),
  ]);
  const res = checkCreepage(pcb, { standard: 'iec-62368-1-reinforced' });
  assert.equal(res.checked, true);
  assert.ok(Math.abs(res.minClearanceMm - 6.0) < 0.1);
  const expected = 2 * Math.hypot(3, 5.1);
  assert.ok(res.minCreepageMm > res.minClearanceMm + 5.0, `creepage ${res.minCreepageMm} should detour around open slit`);
  assert.ok(Math.abs(res.minCreepageMm - expected) < 0.5, `creepage ${res.minCreepageMm} vs expected ${expected}`);
  assert.equal(res.worst.usedSlotOrEdge, true);
});

test('top-to-bottom creepage path routes around board outer edge including board thickness', () => {
  // 40 x 20 mm board, thickness 1.6 mm.
  // Pad on F.Cu at x=6 (left edge 5, distance 5 mm to left board edge x=0), y=10.
  // Pad on B.Cu at x=6 (left edge 5, distance 5 mm to left board edge x=0), y=10.
  // Analytical path around left edge: 5 + 1.6 + 5 = 11.6 mm.
  const pcb = board([
    padAt('J1', '230V', 6, 10, 2, 2, '"F.Cu" "F.Mask"'),
    padAt('J2', '+3V3', 6, 10, 2, 2, '"B.Cu" "B.Mask"'),
  ], { thickness: 1.6 });
  const res = checkCreepage(pcb, { standard: 'iec-62368-1-reinforced' });
  assert.equal(res.checked, true);
  assert.equal(res.worst.sameSide, false);
  assert.equal(res.worst.throughInsulationMm, 1.6);
  assert.equal(res.worst.usedSlotOrEdge, true);
  assert.ok(Math.abs(res.minCreepageMm - 11.6) < 0.3, `creepage ${res.minCreepageMm} vs expected 11.6`);
  assert.ok(res.worst.path.some((p) => p.layer === 'F.Cu') && res.worst.path.some((p) => p.layer === 'B.Cu'));
  assert.equal(res.ok, true);
});

test('standards table comparison flags violations according to each standard threshold', () => {
  // Expected gap = 2.0 mm (pads centered at 18 and 22, width 2 -> edges 19 and 21 -> gap 2.0 mm)
  const pcb = board([
    padAt('J1', 'HV_DC', 18, 10, 2, 2),
    padAt('J2', 'GND', 22, 10, 2, 2),
  ]);
  const expected = {
    'iec-62368-1-basic': [2.5, false],
    'iec-62368-1-reinforced': [5.0, false],
    'iec-60950-1-reinforced': [5.0, false],
    'ipc-2221b-uncoated': [2.5, false],
    'ipc-2221b-coated': [1.25, true],
  };
  assert.deepEqual(Object.keys(STANDARDS).sort(), Object.keys(expected).sort());
  for (const [id, [threshold, shouldPass]] of Object.entries(expected)) {
    const res = checkCreepage(pcb, { standard: id });
    assert.equal(res.standard.minCreepageMm, threshold, id);
    assert.equal(res.ok, shouldPass, `${id}: gap 2.0 mm vs ${threshold} mm`);
    assert.equal(res.disclaimer, DISCLAIMER);
  }
  assert.throws(() => checkCreepage(pcb, { standard: 'made-up' }), /Unknown creepage standard/);
});

test('track and filled zone copper are included in creepage calculation', () => {
  const pcb = board([
    `(segment (start 10 10) (end 18 10) (width 1.0) (layer "F.Cu") (net "AC_N"))`,
    `(zone (net "GND") (layer "F.Cu") (polygon (pts (xy 21 5) (xy 30 5) (xy 30 15) (xy 21 15))) (filled_polygon (layer "F.Cu") (pts (xy 21 5) (xy 30 5) (xy 30 15) (xy 21 15))))`,
  ]);
  // Track end rounded cap at x=18 with r=0.5 -> rightmost copper at x=18.5; zone starts at x=21 -> gap = 2.5 mm.
  const res = checkCreepage(pcb, { standard: 'iec-62368-1-reinforced' });
  assert.equal(res.checked, true);
  assert.ok(Math.abs(res.minClearanceMm - 2.5) < 0.1, `clearance ${res.minClearanceMm} != 2.5`);
  assert.equal(res.ok, false);
});

test('MCP check_creepage tool conforms to schema and enforces root sandbox', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'creepage-mcp-'));
  made.push(parent);
  const dir = join(parent, 'project');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(dir);
  writeFileSync(join(parent, 'outside.kicad_pcb'), board([]));
  writeFileSync(join(dir, 'mains.kicad_pcb'), board([
    padAt('J1', 'AC_L', 18, 10, 2, 2),
    padAt('J2', 'GND', 22, 10, 2, 2),
  ]));
  const closed = Object.assign(Object.create(Session.prototype), { root: dir });
  const tool = toolsFor(closed).find((t) => t.name === 'check_creepage');
  assert.ok(tool);
  const { text, structuredContent } = await tool.handler({ board: 'mains.kicad_pcb', standard: 'iec-62368-1-basic' });
  assert.deepEqual(mistakes(tool.outputSchema, structuredContent), []);
  assert.equal(structuredContent.checked, true);
  assert.equal(structuredContent.ok, false);
  assert.ok(Math.abs(structuredContent.min_clearance_mm - 2.0) < 0.1);
  assert.match(text, /Not a safety certification/i);
  await assert.rejects(tool.handler({ board: '../outside.kicad_pcb' }), /outside the folder/);
});
