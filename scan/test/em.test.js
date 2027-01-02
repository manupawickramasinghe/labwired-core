// OpenEMS EM stage: spec generation, Touchstone validation, return-loss pass/fail/not-checked paths, cleanup, and SVG chart rendering.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { readBoard } from '../../viewer/src/kicad.js';
import { readCopper } from '../../viewer/src/kicad-copper.js';
import { drawnCopper, readStackup } from '../../viewer/src/stackup.js';
import { writeTouchstone } from '../../viewer/src/lines/touchstone.js';
import { buildEmSpec, emChecks } from '../em.js';
import { reportOf, rfChartOf } from '../report.js';
import { scan } from '../scan.js';
import { readSettings } from '../settings.js';
import { writeLines } from '../tracks.js';
import { area, board, box, pad, part, track } from './draw-board.js';

const made = [];
after(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });

const tempDir = () => { const dir = mkdtempSync(join(tmpdir(), 'boardscan-em-')); made.push(dir); return dir; };

const makeStubCli = (body) => {
  const dir = tempDir();
  const script = join(dir, 'fake-openems.mjs');
  writeFileSync(script, `#!/usr/bin/env node\n${body}\n`);
  chmodSync(script, 0o755);
  return script;
};

const ANTENNA_ITEMS = [
  part('U1', 'SX1262', [10, 20], [pad(1, 0, 0, 'RF'), pad(2, 0, 2, 'GND')]),
  part('AE1', 'Antenna', [25, 20], [pad(1, 0, 0, 'RF'), pad(2, 0, 2, 'GND')], {
    more: '(fp_line (start 0 0) (end 0 -10) (stroke (width 0.5)) (layer "F.Cu"))',
  }),
  track('RF', 0.4, [[10, 20], [25, 20]]),
  area('GND', 'B.Cu', box(0, 0, 60, 40)),
];
const STATED_BOARD = board({ gaps: [[0.21, 4.4]], items: ANTENNA_ITEMS });
const UNSTATED_BOARD = board({ items: ANTENNA_ITEMS });
const RADIO_SETTINGS = readSettings('radio:\n  - {antenna: AE1, ghz: [2.4, 2.48], least_return_loss_db: 10}\n');

test('buildEmSpec produces valid openEMS JSON spec for a stated stackup and null when unstated', () => {
  const stated = buildEmSpec({
    antenna: 'AE1',
    path: ['RF'],
    board: readBoard(STATED_BOARD),
    copper: readCopper(STATED_BOARD),
    drawn: drawnCopper(STATED_BOARD),
    stack: readStackup(STATED_BOARD),
    ghz: [2.4, 2.48],
    ohms: 50,
  });
  assert.equal(stated.schema, 'labwired.openems.spec/v1');
  assert.equal(stated.name, 'AE1');
  assert.deepEqual([stated.frequency.f_start_hz, stated.frequency.f_stop_hz], [2.4e9, 2.48e9]);
  assert.equal(stated.reference_ohms, 50);
  assert.equal(stated.stackup.dielectrics.length, 1);
  assert.equal(stated.stackup.dielectrics[0].er, 4.4);
  assert.equal(stated.ports.length, 1);
  assert.ok(stated.copper.length >= 2);

  const unstated = buildEmSpec({
    antenna: 'AE1',
    path: ['RF'],
    board: readBoard(UNSTATED_BOARD),
    copper: readCopper(UNSTATED_BOARD),
    drawn: drawnCopper(UNSTATED_BOARD),
    stack: readStackup(UNSTATED_BOARD),
    ghz: [2.4, 2.48],
  });
  assert.equal(unstated, null);
});

test('emChecks returns empty result for a board without antennas or radio antenna settings', async () => {
  const plain = board({ gaps: [[0.21, 4.4]], items: [part('R1', '10k', [10, 10], [pad(1, 0, 0, 'A'), pad(2, 2, 0, 'GND')])] });
  const r = await emChecks(plain, readSettings(''));
  assert.deepEqual([r.findings, r.notChecked, r.assumptions, r.files.size, r.rfCurves.length], [[], [], [], 0, 0]);
});

test('emChecks emits radio/openems not checked when stackup is unstated', async () => {
  const cli = makeStubCli('process.exit(99);');
  const r = await emChecks(UNSTATED_BOARD, RADIO_SETTINGS, { cli });
  assert.deepEqual(r.findings, []);
  const gap = r.notChecked.find((n) => n.check === 'radio/openems');
  assert.equal(gap?.important, true);
  assert.match(gap.why, /stack-up|layers/i);
});

test('emChecks emits radio/openems not checked when openEMS is unavailable or fails', async () => {
  const none = await emChecks(STATED_BOARD, RADIO_SETTINGS, { cli: '' });
  assert.equal(none.notChecked.find((n) => n.check === 'radio/openems')?.important, true);
  assert.deepEqual(none.findings, []);

  const missing = await emChecks(STATED_BOARD, RADIO_SETTINGS, { cli: '/nonexistent/openems-runner' });
  assert.equal(missing.notChecked.find((n) => n.check === 'radio/openems')?.important, true);

  const failed = makeStubCli('console.error("solver crashed"); process.exit(2);');
  const crash = await emChecks(STATED_BOARD, RADIO_SETTINGS, { cli: failed });
  assert.equal(crash.notChecked.find((n) => n.check === 'radio/openems')?.important, true);
  assert.match(crash.notChecked.find((n) => n.check === 'radio/openems').why, /solver crashed/);

  const badTs = makeStubCli(`
    import { writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    const out = process.argv[3];
    writeFileSync(join(out, 'AE1.s1p'), 'not a touchstone');
    writeFileSync(join(out, 'result.json'), JSON.stringify({ solver: 'openEMS', touchstone_file: 'AE1.s1p', converged: true }));
  `);
  const invalid = await emChecks(STATED_BOARD, RADIO_SETTINGS, { cli: badTs });
  assert.equal(invalid.notChecked.find((n) => n.check === 'radio/openems')?.important, true);
  assert.deepEqual(invalid.findings, []);
});

test('emChecks reports fail when return loss is below least_return_loss_db and clean when above', async () => {
  const runWithS11 = (mag, converged = true) => {
    const pts = [2.4e9, 2.44e9, 2.48e9].map((hz, i) => ({ hz, s11: [i === 1 ? mag * 0.6 : mag, 0] }));
    const ts = writeTouchstone(pts, 50, ['openEMS full-wave FDTD simulation']);
    const cli = makeStubCli(`
      import { readFileSync, writeFileSync } from 'node:fs';
      import { join } from 'node:path';
      const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'));
      const out = process.argv[3];
      writeFileSync(join(out, spec.name + '.s1p'), ${JSON.stringify(ts)});
      writeFileSync(join(out, 'result.json'), JSON.stringify({
        solver: 'openEMS',
        touchstone_file: spec.name + '.s1p',
        mesh_cells: 12345,
        end_criteria: 1e-4,
        converged: ${converged},
        honest_note: 'Simulated, not measured.'
      }));
    `);
    return emChecks(STATED_BOARD, RADIO_SETTINGS, { cli });
  };

  // |S11| = 0.5 -> RL = 6.02 dB < 10 dB -> fail
  const bad = await runWithS11(0.5);
  assert.equal(bad.findings.length, 1);
  assert.equal(bad.findings[0].rule, 'radio/antenna-return-loss');
  assert.equal(bad.findings[0].result, 'fail');
  assert.equal(bad.findings[0].severity, 'high');
  assert.deepEqual(bad.findings[0].parts, ['AE1']);
  assert.match(bad.findings[0].found, /6\.0\d dB|6\.02 dB/);
  assert.match(bad.findings[0].basis, /openEMS.*12345.*not a physical/i);
  assert.equal(bad.rfCurves.length, 1);
  assert.equal(bad.rfCurves[0].least_return_loss_db, 10);
  assert.ok(bad.files.has('AE1.s1p'));

  // |S11| = 0.1 -> RL = 20 dB >= 10 dB -> no fault
  const good = await runWithS11(0.1);
  assert.deepEqual(good.findings, []);
  assert.deepEqual(good.notChecked, []);
  assert.equal(good.rfCurves.length, 1);
  assert.match(good.assumptions.join(' '), /openEMS.*20 dB/i);

  // Non-converged -> warning and important not_checked gap (never false pass)
  const unconv = await runWithS11(0.1, false);
  assert.equal(unconv.notChecked.find((n) => n.check === 'radio/openems')?.important, true);
  assert.equal(unconv.findings.length, 0);
});

test('emChecks rejects touchstone_file path traversal outside output directory', async () => {
  const cli = makeStubCli(`
    import { writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    writeFileSync(join(process.argv[3], 'result.json'), JSON.stringify({
      solver: 'openEMS',
      touchstone_file: '../escape.s1p',
      converged: true,
    }));
  `);
  const r = await emChecks(STATED_BOARD, RADIO_SETTINGS, { cli });
  assert.equal(r.notChecked.find((n) => n.check === 'radio/openems')?.important, true);
  assert.match(r.notChecked.find((n) => n.check === 'radio/openems').why, /outside/i);
});

test('writeLines manages both .s1p and .s2p files written by boardscan/openEMS while preserving user files', () => {
  const dir = tempDir();
  const linesDir = join(dir, 'lines');
  mkdirSync(linesDir, { recursive: true });
  writeFileSync(join(linesDir, 'measured.s1p'), '! User VNA sweep\n# HZ S RI R 50\n1e9 0.1 0\n');
  writeFileSync(join(linesDir, 'old-rf.s1p'), '! AE1: openEMS full-wave FDTD simulation by boardscan\n# HZ S RI R 50\n1e9 0.1 0\n');
  writeFileSync(join(linesDir, 'old-track.s2p'), '! RF: calculated by boardscan from its tracks alone\n# HZ S RI R 50\n1e9 0 0 1 0 1 0 0 0\n');
  const next = new Map([['AE1.s1p', '! AE1: openEMS full-wave FDTD simulation by boardscan\n# HZ S RI R 50\n2.4e9 0.1 0\n']]);
  writeLines(dir, next);
  assert.deepEqual(readdirSync(linesDir).sort(), ['AE1.s1p', 'measured.s1p']);
});

test('report.js renders escaped inline SVG return-loss plot when rf_curves are present', () => {
  const evil = '<script>alert(1)</script>"\'&';
  const curve = {
    antenna: evil,
    label: `${evil} 2.4-2.5 GHz`,
    solver: 'openEMS',
    reference_ohms: 50,
    ghz: [2.3, 2.45, 2.6],
    s11_db: [-4.0, -18.5, -5.0],
    return_loss_db: [4.0, 18.5, 5.0],
    least_return_loss_db: 10,
    min_return_loss_db: 4.0,
    resonant_ghz: 2.45,
  };
  const svg = rfChartOf(curve);
  assert.match(svg, /^<svg[^>]*role="img"[^>]*aria-label=/);
  assert.match(svg, /Limit -10 dB/);
  assert.match(svg, /2\.45 GHz/);
  assert.doesNotMatch(svg, /<script|alert\(1\)>/);
  assert.equal(rfChartOf({ ghz: [2.4], s11_db: [-10] }), '');

  const html = reportOf({
    tool: 'boardscan',
    version: '0.1.0',
    verdict: 'not checked',
    exit_code: 2,
    board: 'rf.kicad_pcb',
    files: [],
    kicad: '10.0.9',
    ignored: [],
    assumptions: [],
    not_checked: [],
    findings: [],
    part_loads: [],
    loads: [],
    rf_curves: [curve],
    note: 'A note.',
  });
  assert.match(html, /Antenna return loss/);
  assert.match(html, /Limit -10 dB/);
  assert.doesNotMatch(html, /<script/);
});

test('scan.js wires emChecks, persists AE1.s1p in report/lines, and embeds SVG chart in report.html', async () => {
  const dir = tempDir();
  const pcbPath = join(dir, 'rf.kicad_pcb');
  const yamlPath = join(dir, 'boardscan.yaml');
  const outDir = join(dir, 'report');
  writeFileSync(pcbPath, STATED_BOARD);
  writeFileSync(yamlPath, 'radio:\n  - {antenna: AE1, ghz: [2.4, 2.48], least_return_loss_db: 10}\n');
  const pts = [2.4e9, 2.44e9, 2.48e9].map((hz, i) => ({ hz, s11: [i === 1 ? 0.2 : 0.45, 0] }));
  const ts = writeTouchstone(pts, 50, ['openEMS full-wave FDTD simulation']);
  const cli = makeStubCli(`
    import { readFileSync, writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    writeFileSync(join(process.argv[3], spec.name + '.s1p'), ${JSON.stringify(ts)});
    writeFileSync(join(process.argv[3], 'result.json'), JSON.stringify({
      solver: 'openEMS', touchstone_file: spec.name + '.s1p', mesh_cells: 8192, end_criteria: 1e-4, converged: true
    }));
  `);
  const prev = process.env.OPENEMS_CLI;
  process.env.OPENEMS_CLI = cli;
  try {
    const result = await scan(pcbPath, { settings: yamlPath, report: outDir, kicad: { program: '/nonexistent/kicad-cli' } });
    assert.ok(result.findings.some((f) => f.rule === 'radio/antenna-return-loss' && f.result === 'fail'));
    assert.equal(result.rf_curves.length, 1);
    assert.ok(readdirSync(join(outDir, 'lines')).includes('AE1.s1p'));
    const html = readFileSync(join(outDir, 'report.html'), 'utf8');
    assert.match(html, /Antenna return loss/);
    assert.match(html, /Limit -10 dB/);
  } finally {
    if (prev === undefined) delete process.env.OPENEMS_CLI;
    else process.env.OPENEMS_CLI = prev;
  }
});
