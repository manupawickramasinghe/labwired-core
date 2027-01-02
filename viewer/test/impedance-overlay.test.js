// Tests for 3D track impedance overlay (F44 R10) and impedance_map MCP tool.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  buildImpedanceGroup,
  classifyImpedance,
  computeImpedanceOverlay,
  deviationOf,
  impedanceColour,
  impedanceHex,
} from '../src/lines/impedance-overlay.js';
import { mistakes } from '../src/schema.js';
import { toolsFor } from '../mcp/tools.js';

const fourLayerBoard = (includeStackup = true) => `(kicad_pcb (version 20260206)
  (general (thickness 1.6))
  (layers
    (0 "F.Cu" signal)
    (1 "In1.Cu" signal)
    (2 "In2.Cu" signal)
    (31 "B.Cu" signal)
  )
  ${includeStackup ? `(setup
    (stackup
      (layer "F.Mask" (type "Top Solder Mask") (thickness 0.015) (epsilon_r 3.8))
      (layer "F.Cu" (type "copper") (thickness 0.035))
      (layer "dielectric 1" (type "prepreg") (thickness 0.2) (epsilon_r 4.4) (loss_tangent 0.02))
      (layer "In1.Cu" (type "copper") (thickness 0.035))
      (layer "dielectric 2" (type "core") (thickness 1.06) (epsilon_r 4.5) (loss_tangent 0.02))
      (layer "In2.Cu" (type "copper") (thickness 0.035))
      (layer "dielectric 3" (type "prepreg") (thickness 0.2) (epsilon_r 4.4) (loss_tangent 0.02))
      (layer "B.Cu" (type "copper") (thickness 0.035))
    )
  )` : ''}
  (net 0 "")
  (net 1 "GND")
  (net 2 "SIG50")
  (net 3 "SIG_WIDE")
  (net 4 "SIG_NARROW")
  (net 5 "USB_D+")
  (net 6 "USB_D-")
  (segment (start 10 10) (end 30 10) (width 0.35) (layer "F.Cu") (net 2))
  (segment (start 10 14) (end 30 14) (width 1.2) (layer "F.Cu") (net 3))
  (segment (start 10 18) (end 30 18) (width 0.1) (layer "F.Cu") (net 4))
  (segment (start 10 24) (end 30 24) (width 0.3) (layer "F.Cu") (net 5))
  (segment (start 10 24.5) (end 30 24.5) (width 0.3) (layer "F.Cu") (net 6))
  (segment (start 50 50) (end 60 50) (width 0.25) (layer "F.Cu") (net 2))
  (zone (net 1) (net_name "GND") (layer "In1.Cu")
    (filled_polygon (layer "In1.Cu") (pts (xy 0 0) (xy 40 0) (xy 40 40) (xy 0 40)))
  )
)`;

test('color scale classifies and colors segments around 50 ohm and 90 ohm differential', () => {
  assert.equal(deviationOf(50, 50), 0);
  assert.equal(deviationOf(null, 50), null);
  assert.equal(classifyImpedance(50, 50, 0.15), 'ok');
  assert.equal(classifyImpedance(90, 90, 0.15), 'ok');
  assert.equal(classifyImpedance(30, 50, 0.15), 'low');
  assert.equal(classifyImpedance(75, 50, 0.15), 'high');
  assert.equal(classifyImpedance(null, 50, 0.15), 'unknown');

  const ok = impedanceColour(50, 50, 0.15);
  const low = impedanceColour(25, 50, 0.15);
  const high = impedanceColour(75, 50, 0.15);
  const unk = impedanceColour(null, 50, 0.15);

  // Green dominates at target, blue dominates when low, red dominates when high.
  assert.ok(ok[1] > ok[0] && ok[1] > ok[2], `expected green at 50 ohm, got ${ok}`);
  assert.ok(low[2] > low[0] && low[2] > low[1], `expected blue when low, got ${low}`);
  assert.ok(high[0] > high[1] && high[0] > high[2], `expected red when high, got ${high}`);
  assert.equal(impedanceHex(null), '#8a9098');
  assert.equal(unk[0], unk[1] - 6);
});

test('computeImpedanceOverlay solves single-ended Z0, differential Zdiff, and tracks missing plane', () => {
  const overlay = computeImpedanceOverlay(fourLayerBoard(true));
  assert.equal(overlay.assumedStackup, false);
  assert.equal(overlay.stats.total, 6);
  assert.equal(overlay.stats.computed, 5);
  assert.equal(overlay.stats.unknown, 1);
  assert.equal(overlay.stats.diffPairs, 1);

  const byNet = (name) => overlay.segments.find((s) => s.net === name);
  const sig50 = byNet('SIG50');
  const wide = byNet('SIG_WIDE');
  const narrow = byNet('SIG_NARROW');
  const usbP = byNet('USB_D+');
  const usbN = byNet('USB_D-');
  const orphan = overlay.segments.find((s) => s.net === 'SIG50' && s.a[0] === 50);

  assert.equal(sig50.mode, 'single-ended');
  assert.equal(sig50.status, 'ok', `expected SIG50 near 50 ohm, got ${sig50.ohms}`);
  assert.ok(wide.ohms < sig50.ohms, `wide track (${wide.ohms}) should be lower Z0 than 50 ohm (${sig50.ohms})`);
  assert.ok(narrow.ohms > sig50.ohms, `narrow track (${narrow.ohms}) should be higher Z0 than 50 ohm (${sig50.ohms})`);
  assert.equal(usbP.mode, 'differential');
  assert.equal(usbN.mode, 'differential');
  assert.equal(usbP.targetOhms, 90);
  assert.ok(usbP.ohms > 60 && usbP.ohms < 120, `expected reasonable Zdiff, got ${usbP.ohms}`);
  assert.equal(orphan.ohms, null);
  assert.equal(orphan.status, 'unknown');
  assert.equal(orphan.why, 'there is no ground near this track, so it has no impedance of its own');
});

test('computeImpedanceOverlay falls back cleanly and flags assumedStackup when board omits stackup', () => {
  const overlay = computeImpedanceOverlay(fourLayerBoard(false));
  assert.equal(overlay.assumedStackup, true);
  assert.ok(overlay.missing.length > 0);
  assert.equal(overlay.stats.computed, 5);
});

test('buildImpedanceGroup constructs Three.js meshes and disposes cleanly', () => {
  const overlay = computeImpedanceOverlay(fourLayerBoard(true));
  const group = buildImpedanceGroup(overlay, { thickness: 1.6, middle: [20, 20], THREE });
  assert.equal(group.name, 'Impedance overlay');
  assert.equal(group.children.length, overlay.segments.length);
  const first = group.children[0];
  assert.equal(first.userData.kind, 'impedance-segment');
  assert.equal(first.userData.net, 'SIG50');
  assert.ok(first.position.y > 0.0016, 'F.Cu ribbon should sit above top surface');
  group.userData.dispose();
});

test('impedance_map MCP tool returns valid schema, filters by net, and errors cleanly without board', async () => {
  const session = { project: { copper: { file: fourLayerBoard(true) } }, root: import.meta.dirname };
  const tool = toolsFor(session).find((t) => t.name === 'impedance_map');
  assert.ok(tool, 'impedance_map tool should be registered');

  const { text, structuredContent } = await tool.handler({ net: 'USB' });
  assert.deepEqual(mistakes(tool.outputSchema, structuredContent), []);
  assert.equal(structuredContent.all_segments, 2);
  assert.equal(structuredContent.stats.diff_pairs, 1);
  assert.match(text, /Impedance map/);
  assert.match(text, /differential/);

  const emptySession = { project: null, root: import.meta.dirname };
  const emptyTool = toolsFor(emptySession).find((t) => t.name === 'impedance_map');
  await assert.rejects(() => emptyTool.handler({}), /No KiCad board is open/);
});
