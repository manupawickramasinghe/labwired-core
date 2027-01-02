// Tests for F54 supply tree tracing (viewer/src/supply-tree.js) and supply_tree MCP tool.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Session } from '../mcp/session.js';
import { toolsFor } from '../mcp/tools.js';
import { mistakes } from '../src/schema.js';
import { buildSupplyTree, formatSupplyTree } from '../src/supply-tree.js';

const made = [];
after(() => { for (const f of made) rmSync(f, { recursive: true, force: true }); });

const pad = (number, name, net) => ({ number, name, net });
const part = (ref, value, footprint, pads, fields = {}) => ({ ref, value, footprint, side: 'front', at: [0, 0, 0], dnp: false, fields, pads });

test('traces mains -> isolated AC/DC 5V -> LDO 3.3V -> IC loads in order', () => {
  const board = {
    title: 'Datalogger-style',
    parts: [
      part('J1', 'Mains', 'TerminalBlock', [pad('1', 'L', 'MAINS_L'), pad('2', 'N', 'MAINS_N')]),
      part('PS1', 'HLK-PM05', 'Converter_ACDC_Hi-Link_HLK-PMxx', [
        pad('1', 'AC1', 'MAINS_L'),
        pad('2', 'AC2', 'MAINS_N'),
        pad('3', '-VO', 'GND'),
        pad('4', '+VO', '+5V'),
      ]),
      part('U1', 'AMS1117-3.3', 'SOT-223', [
        pad('1', 'GND', 'GND'),
        pad('2', 'VOUT', '+3V3'),
        pad('3', 'VIN', '+5V'),
      ]),
      part('U2', 'ESP32-C3', 'QFN-32', [pad('1', 'VDD', '+3V3'), pad('2', 'GND', 'GND')]),
      part('U3', 'BME280', 'LGA-8', [pad('1', 'VDD', '+3V3'), pad('2', 'GND', 'GND')]),
    ],
  };

  const tree = buildSupplyTree(board, { currents: { U2: 0.12, U3: 0.005 } });
  assert.equal(tree.roots.length, 1);
  assert.equal(tree.roots[0].source_kind, 'mains');
  assert.equal(tree.roots[0].children.length, 1);

  const acdc = tree.roots[0].children[0];
  assert.equal(acdc.ref, 'PS1');
  assert.equal(acdc.kind, 'acdc');
  assert.equal(acdc.isolated, true);
  assert.equal(acdc.vout, 5);
  assert.equal(acdc.efficiency, 0.78);
  assert.equal(acdc.children.length, 1);

  const ldo = acdc.children[0];
  assert.equal(ldo.ref, 'U1');
  assert.equal(ldo.kind, 'ldo');
  assert.equal(ldo.vin, 5);
  assert.equal(ldo.vout, 3.3);
  assert.equal(ldo.headroom_v, 1.7);
  assert.equal(ldo.current_a, 0.125);
  assert.ok(ldo.efficiency > 0.6 && ldo.efficiency < 0.7);
  assert.deepEqual(ldo.loads.map((l) => l.ref), ['U2', 'U3']);
  assert.deepEqual(ldo.flags, []);

  // Rolled-up input current reaches AC/DC module
  assert.ok(acdc.current_a > 0.125);
  assert.equal(tree.summary.warning_count, 0);

  const text = formatSupplyTree(tree);
  assert.match(text, /MAINS_L.*AC mains/);
  assert.match(text, /PS1 HLK-PM05 \[acdc, isolated\]/);
  assert.match(text, /U1 AMS1117-3\.3 \[ldo\]/);
  assert.match(text, /U2.*U3/);
});

test('flags low headroom and dropout on LDOs and over-voltage input', () => {
  const board = {
    parts: [
      part('J1', 'USB-C', 'USB_C', [pad('A4', 'VBUS', 'VBUS'), pad('A1', 'GND', 'GND')]),
      part('U1', 'AMS1117-3.3', 'SOT-223', [pad('1', 'GND', 'GND'), pad('2', 'VO', '+3V3'), pad('3', 'VI', 'VBUS')]),
      part('U2', 'MCP1700-3.3', 'SOT-23', [pad('1', 'GND', 'GND'), pad('2', 'VO', 'RAIL_B'), pad('3', 'VI', 'VBUS')]),
    ],
  };

  // Dropout: AMS1117 with 4.0 V input (0.7 V headroom < 1.1 V dropout)
  const drop = buildSupplyTree(board, { voltages: { VBUS: 4.0 } });
  const amsDrop = drop.regulators.find((r) => r.ref === 'U1');
  assert.equal(amsDrop.headroom_v, 0.7);
  assert.ok(amsDrop.flags.includes('dropout'));
  assert.equal(drop.summary.dropout_count, 1);

  // Low headroom: AMS1117 with 4.5 V input (1.2 V headroom: >= 1.1 V dropout, < 1.4 V margin)
  const low = buildSupplyTree(board, { voltages: { VBUS: 4.5 } });
  const amsLow = low.regulators.find((r) => r.ref === 'U1');
  assert.equal(amsLow.headroom_v, 1.2);
  assert.ok(amsLow.flags.includes('low_headroom'));
  assert.equal(low.summary.low_headroom_count, 1);

  // Over-voltage: MCP1700 max Vin is 6.0 V
  const ov = buildSupplyTree(board, { voltages: { VBUS: 9.0 } });
  const mcp = ov.regulators.find((r) => r.ref === 'U2');
  assert.ok(mcp.flags.includes('over_vin'));
});

test('traces buck converter through switch-node inductor to output rail', () => {
  const board = {
    parts: [
      part('J1', '12V', 'BarrelJack', [pad('1', '', '+12V'), pad('2', '', 'GND')]),
      part('U1', 'SY8089', 'SOT-23-5', [
        pad('1', 'VIN', '+12V'),
        pad('2', 'GND', 'GND'),
        pad('3', 'SW', 'BUCK_SW'),
      ]),
      part('L1', '4.7u', 'L_0603', [pad('1', '', 'BUCK_SW'), pad('2', '', '+3V3')]),
      part('U2', 'STM32F103', 'LQFP-48', [pad('1', 'VDD', '+3V3')]),
    ],
  };

  const tree = buildSupplyTree(board, { currents: { 'U1:in': 0.1, U1: 0.3 } });
  const buck = tree.regulators[0];
  assert.equal(buck.kind, 'buck');
  assert.equal(buck.output_net, '+3V3');
  assert.equal(buck.vin, 12);
  assert.equal(buck.vout, 3.3);
  assert.equal(buck.efficiency_assumed, false);
  assert.ok(Math.abs(buck.efficiency - 0.825) < 0.001);
  assert.deepEqual(buck.loads.map((l) => l.ref), ['U2']);
});

test('supply_tree MCP tool reads a KiCad board file inside session.root', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'viewer-supply-mcp-'));
  made.push(folder);
  const boardFile = `(kicad_pcb (version 20241229) (layers (0 "F.Cu" signal) (31 "B.Cu" signal))
(footprint "USB_C" (layer "F.Cu") (at 0 0) (property "Reference" "J1") (property "Value" "USB-C")
  (pad "A4" smd rect (at 0 0) (size 0.5 0.5) (layers "F.Cu") (pinfunction "VBUS") (net "VBUS"))
  (pad "A1" smd rect (at 1 0) (size 0.5 0.5) (layers "F.Cu") (pinfunction "GND") (net "GND")))
(footprint "SOT-223" (layer "F.Cu") (at 10 0) (property "Reference" "U1") (property "Value" "AMS1117-3.3")
  (pad "1" smd rect (at 0 0) (size 0.5 0.5) (layers "F.Cu") (net "GND"))
  (pad "2" smd rect (at 1 0) (size 0.5 0.5) (layers "F.Cu") (net "+3V3"))
  (pad "3" smd rect (at 2 0) (size 0.5 0.5) (layers "F.Cu") (net "VBUS"))))`;
  writeFileSync(join(folder, 'pwr.kicad_pcb'), boardFile);

  const session = Object.assign(Object.create(Session.prototype), { root: folder });
  const tool = toolsFor(session).find((t) => t.name === 'supply_tree');
  const res = await tool.handler({ board: 'pwr.kicad_pcb', voltages: { VBUS: 4.1 } });
  assert.deepEqual(mistakes(tool.outputSchema, res.structuredContent), []);
  assert.equal(res.structuredContent.summary.regulator_count, 1);
  assert.equal(res.structuredContent.summary.dropout_count, 1);
  assert.match(res.text, /dropout/i);
});
