// Tests for F55 export utilities (viewer/src/export.js) and export_circuit MCP tool.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Session } from '../mcp/session.js';
import { toolsFor } from '../mcp/tools.js';
import { exportCopperResistanceCsv, exportSpiceNetlist, exportWaveformsCsv, exportWaveformsVcd } from '../src/export.js';
import { readCopper } from '../src/kicad-copper.js';
import { mistakes } from '../src/schema.js';
import { Waves } from '../src/waves.js';

const made = [];
after(() => { for (const f of made) rmSync(f, { recursive: true, force: true }); });

test('exportSpiceNetlist strips LabWired directives and produces valid ngspice/LTspice .cir', () => {
  const deck = `* My board
* chip ESP32-C3
* pin GPIO8 = led_net
* pin 3V3 = vcc
V1 vcc 0 3.3
R1 vcc led_net 330
Vlw_chip vcc lw_chip 0
Rlw_leak0 vcc 0 1e12
.control
run
.endc
.end
`;
  const ng = exportSpiceNetlist(deck, { format: 'ngspice', tran: '5u 2m' });
  assert.match(ng, /^\* My board\n/);
  assert.doesNotMatch(ng, /\* chip|\* pin|Vlw_chip|Rlw_leak0/);
  assert.match(ng, /V1 vcc 0 3\.3/);
  assert.match(ng, /R1 vcc led_net 330/);
  assert.match(ng, /\.control/);
  assert.match(ng, /\.tran 5u 2m\n\.end\n$/);

  const lt = exportSpiceNetlist(deck, { format: 'ltspice', title: 'Exported LT' });
  assert.match(lt, /^\* Exported LT\n/);
  assert.doesNotMatch(lt, /\.control|\.endc/);
  assert.match(lt, /\.tran 10u 10m\n\.end\n$/);
});

test('exportWaveformsCsv formats headers, escaping, and numeric values cleanly', () => {
  const waves = new Waves(['board.v(out)', 'ch,2']);
  waves.add([
    { t: 0, values: [0, 3.3] },
    { t: 1e-4, values: [1.23456789, NaN] },
  ]);
  const csv = exportWaveformsCsv(waves);
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'time_s,board.v(out),"ch,2"');
  assert.equal(lines[1], '0,0,3.3');
  assert.equal(lines[2], '0.0001,1.23457,');
});

test('exportWaveformsVcd generates valid IEEE 1364 VCD for digital and real signals', () => {
  const waves = new Waves(['vdd', 'clk']);
  waves.add([
    { t: 0, values: [3.3, 0] },
    { t: 1e-6, values: [3.3, 1] },
    { t: 2e-6, values: [3.2, 1] },
    { t: 3e-6, values: [3.2, 0] },
  ]);
  const vcd = exportWaveformsVcd(waves, { timescale: '1us', mode: 'auto', date: '2027-01-01T00:00:00Z' });
  assert.match(vcd, /\$timescale\n  1us\n\$end/);
  assert.match(vcd, /\$var real 64 ! vdd \$end/);
  assert.match(vcd, /\$var wire 1 " clk \$end/);
  assert.match(vcd, /\$dumpvars\nr3\.3 !\n0"\n\$end/);
  assert.match(vcd, /#1\n1"/);
  assert.match(vcd, /#2\nr3\.2 !/);
  assert.match(vcd, /#3\n0"/);

  // Forced digital mode applies threshold
  const dig = exportWaveformsVcd(waves, { timescale: '1us', mode: 'digital', threshold: 3.25 });
  assert.match(dig, /\$var wire 1 ! vdd \$end/);
  assert.match(dig, /#2\n0!/);
});

test('exportCopperResistanceCsv computes real copper track resistance from KiCad board', () => {
  const pcb = `(kicad_pcb (version 20241229) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal))
(setup (stackup (layer "F.Cu" (type "copper") (thickness 0.035)) (layer "dielectric 1" (type "core") (thickness 1.53)) (layer "B.Cu" (type "copper") (thickness 0.035))))
(footprint "R_0603" (layer "F.Cu") (at 0 0) (property "Reference" "R1")
  (pad "1" smd rect (at 0 0) (size 0.5 0.5) (layers "F.Cu") (net "NET_A")))
(footprint "R_0603" (layer "F.Cu") (at 10 0) (property "Reference" "R2")
  (pad "1" smd rect (at 0 0) (size 0.5 0.5) (layers "F.Cu") (net "NET_A")))
(segment (start 0 0) (end 10 0) (width 0.5) (layer "F.Cu") (net "NET_A")))`;
  const copper = readCopper(pcb);
  const csv = exportCopperResistanceCsv(copper);
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'net,from,to,resistance_ohm,connected');
  assert.equal(lines.length, 2);
  const [net, from, to, ohms, connected] = lines[1].split(',');
  assert.equal(net, 'NET_A');
  assert.equal(from, 'R1.1');
  assert.equal(to, 'R2.1');
  assert.equal(connected, 'true');
  // 9.5 mm effective length (between 0.5 mm pad edges), 0.5 mm wide, 0.035 mm thick
  const r = Number(ohms);
  assert.ok(r > 0.008 && r < 0.012, `expected ~0.0094 ohm, got ${r}`);

  // Also accepts flat summary array with disconnected pair
  const flat = exportCopperResistanceCsv([{ name: 'DISC', terminals: [{ ref: 'U1', pads: ['1'] }, { ref: 'U2', pads: ['1'] }], ohms: [[0, Infinity], [Infinity, 0]] }]);
  assert.match(flat, /DISC,U1\.1,U2\.1,inf,false/);
});

test('export_circuit MCP tool exports netlist, waveforms, and copper resistance', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'viewer-export-mcp-'));
  made.push(folder);
  const waves = new Waves(['board.v(out)']);
  waves.add([{ t: 0, values: [0] }, { t: 1e-4, values: [3.3] }]);
  const pcb = `(kicad_pcb (version 20241229) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal))
(footprint "R" (layer "F.Cu") (at 0 0) (property "Reference" "R1") (pad "1" smd rect (at 0 0) (size 0.5 0.5) (layers "F.Cu") (net "N1")))
(footprint "R" (layer "F.Cu") (at 5 0) (property "Reference" "R2") (pad "1" smd rect (at 0 0) (size 0.5 0.5) (layers "F.Cu") (net "N1")))
(segment (start 0 0) (end 5 0) (width 0.25) (layer "F.Cu") (net "N1")))`;
  writeFileSync(join(folder, 'b.kicad_pcb'), pcb);

  const session = Object.assign(Object.create(Session.prototype), { root: folder, waves, project: { name: 'demo', text: 'V1 in 0 5\nR1 in 0 1k\n' } });
  const tool = toolsFor(session).find((t) => t.name === 'export_circuit');
  assert.ok(tool);

  for (const args of [
    { format: 'ngspice' },
    { format: 'ltspice', netlist: 'V1 a 0 5\nR1 a 0 1k\n' },
    { format: 'csv' },
    { format: 'vcd', timescale: '1us' },
    { format: 'copper_csv', board: 'b.kicad_pcb' },
  ]) {
    const res = await tool.handler(args);
    assert.deepEqual(mistakes(tool.outputSchema, res.structuredContent), [], args.format);
    assert.ok(res.structuredContent.bytes > 0);
  }
});
