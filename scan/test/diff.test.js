// Tests for `boardscan diff OLD NEW [--json]` subcommand (F51).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { board, pad, part, track } from './draw-board.js';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const made = [];
after(() => { for (const f of made) rmSync(f, { recursive: true, force: true }); });

const runCli = (args) => new Promise((done) => {
  execFile(process.execPath, [here('../boardscan.js'), ...args], (error, stdout, stderr) => {
    done({ code: error?.code ?? 0, stdout, stderr });
  });
});

test('boardscan diff reports part, net, and track changes in text and --json modes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'boardscan-diff-'));
  made.push(dir);
  const oldPcb = join(dir, 'v1.kicad_pcb');
  const newPcb = join(dir, 'v2.kicad_pcb');
  writeFileSync(oldPcb, board({ items: [
    part('R1', '10k', [10, 10], [pad('1', -1, 0, '+3V3'), pad('2', 1, 0, 'SIG')]),
    track('+3V3', 0.25, [[0, 0], [10, 0]]),
  ] }));
  writeFileSync(newPcb, board({ items: [
    part('R1', '4k7', [12, 10], [pad('1', -1, 0, '+3V3'), pad('2', 1, 0, 'SIG')]),
    part('C1', '100n', [20, 10], [pad('1', -1, 0, '+3V3'), pad('2', 1, 0, 'GND')]),
    track('+3V3', 0.5, [[0, 0], [14, 0]]),
  ] }));

  const textRes = await runCli(['diff', oldPcb, newPcb]);
  assert.equal(textRes.code, 0, textRes.stderr);
  assert.match(textRes.stdout, /v1\.kicad_pcb -> v2\.kicad_pcb/);
  assert.match(textRes.stdout, /C1/);
  assert.match(textRes.stdout, /value 10k -> 4k7/);
  assert.match(textRes.stdout, /moved 2 mm/);

  const jsonRes = await runCli(['diff', oldPcb, newPcb, '--json']);
  assert.equal(jsonRes.code, 0, jsonRes.stderr);
  const data = JSON.parse(jsonRes.stdout);
  assert.equal(data.tool, 'boardscan-diff');
  assert.deepEqual(data.parts.added.map((p) => p.ref), ['C1']);
  assert.equal(data.summary.parts_changed, 1);
  assert.equal(data.summary.parts_moved, 1);
  assert.equal(data.tracks.changed[0].delta_length_mm, 4);
  assert.deepEqual(data.tracks.changed[0].widths_new_mm, [0.5]);
});

test('boardscan diff exits 1 when --new-report introduces a new fail finding', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'boardscan-diff-rep-'));
  made.push(dir);
  const pcb = join(dir, 'same.kicad_pcb');
  const rOld = join(dir, 'old.json');
  const rNew = join(dir, 'new.json');
  writeFileSync(pcb, board({ items: [part('R1', '10k', [0, 0], [pad('1', -1, 0, 'A'), pad('2', 1, 0, 'B')])] }));
  writeFileSync(rOld, JSON.stringify({ findings: [] }));
  writeFileSync(rNew, JSON.stringify({ findings: [{ id: 'x1', rule: 'kicad/drc/short', parts: ['R1'], nets: ['A'], severity: 'high', result: 'fail', found: 'short' }] }));

  const res = await runCli(['diff', pcb, pcb, '--json', '--old-report', rOld, '--new-report', rNew]);
  assert.equal(res.code, 1);
  const data = JSON.parse(res.stdout);
  assert.equal(data.summary.findings_new, 1);
  assert.equal(data.summary.findings_fixed, 0);
});

test('boardscan diff returns exit code 2 when given wrong arguments', async () => {
  const res = await runCli(['diff']);
  assert.equal(res.code, 2);
  assert.match(res.stderr, /Name two boards/);
});
