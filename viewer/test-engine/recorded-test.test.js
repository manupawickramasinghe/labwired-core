// Real WASM engine integration test for F52 recorded firmware tests (<board>.test.json).
// Verifies strict CLI exit codes: 0 (pass), 1 (mutated resistor fail), 2 (missing net not checked).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const CLI = here('../boards/test.js');

const part = (ref, value, pads, at) => `(footprint "x:y" (layer "F.Cu") (at ${at}) (property "Reference" "${ref}") (property "Value" "${value}")
  ${Object.entries(pads).map(([n, net], i) => `(pad "${n}" smd rect (at ${i * 2} 0) (size 1 1) (layers "F.Cu") (net "${net}")${ref === 'U1' ? ` (pinfunction "${{ 2: 'GND', 3: '3V3', 7: 'IO3', 12: 'IO8' }[n]}")` : ''})`).join(' ')})`;

function writeBoard(dir, filename, r2Value) {
  writeFileSync(join(dir, filename), `(kicad_pcb (version 20260206) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (2 "B.Cu" signal)) (setup)
    ${part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 7: 'MID', 12: 'LED' }, '0 0')}
    ${part('R1', '10k', { 1: '+3V3', 2: 'MID' }, '0 10')}
    ${part('R2', r2Value, { 1: 'MID', 2: 'GND' }, '0 20')}
    ${part('R3', '330', { 1: 'LED', 2: 'GND' }, '0 30')})`);
}

function runCli(testFile, rootDir) {
  const res = spawnSync(process.execPath, [CLI, testFile, '--root', rootDir, '--json'], { encoding: 'utf8' });
  assert.equal(res.error, undefined, res.error?.message);
  return { status: res.status, body: JSON.parse(res.stdout), stderr: res.stderr };
}

test('real WASM engine: recorded test passes (0), fails on mutated resistor (1), and returns not checked on missing net (2)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'labwired-recorded-test-'));
  try {
    writeBoard(dir, 'board.kicad_pcb', '20k'); // 3.3 * 20 / 30 = 2.2 V
    writeBoard(dir, 'mutated.kicad_pcb', '5k'); // 3.3 * 5 / 15 = 1.1 V
    copyFileSync(here('../../examples/esp32c3-blinky/firmware/esp32c3_blinky.elf'), join(dir, 'blink.elf'));

    const passFile = join(dir, 'pass.test.json');
    writeFileSync(passFile, JSON.stringify({
      version: 1,
      name: 'divider pass',
      board: 'board.kicad_pcb',
      firmware: 'blink.elf',
      steps: [
        { type: 'run', ms: 20 },
        { type: 'assert', kind: 'net_voltage', net: 'MID', approx_v: 2.2, tol_v: 0.05 },
        { type: 'assert', kind: 'console_regex', pattern: 'LED ON', within_ms: 200 },
      ],
    }));
    const pass = runCli(passFile, dir);
    assert.equal(pass.status, 0, JSON.stringify(pass.body));
    assert.equal(pass.body.verdict, 'pass');
    assert.equal(pass.body.exit_code, 0);

    const failFile = join(dir, 'fail.test.json');
    writeFileSync(failFile, JSON.stringify({
      version: 1,
      name: 'divider mutated fail',
      board: 'mutated.kicad_pcb',
      firmware: 'blink.elf',
      steps: [
        { type: 'run', ms: 20 },
        { type: 'assert', kind: 'net_voltage', net: 'MID', approx_v: 2.2, tol_v: 0.05 },
      ],
    }));
    const fail = runCli(failFile, dir);
    assert.equal(fail.status, 1, JSON.stringify(fail.body));
    assert.equal(fail.body.verdict, 'fail');
    assert.equal(fail.body.exit_code, 1);

    const missingNetFile = join(dir, 'missing-net.test.json');
    writeFileSync(missingNetFile, JSON.stringify({
      version: 1,
      name: 'missing net not checked',
      board: 'board.kicad_pcb',
      firmware: 'blink.elf',
      steps: [
        { type: 'run', ms: 20 },
        { type: 'assert', kind: 'net_voltage', net: 'NO_SUCH_NET', min_v: 0, max_v: 5 },
      ],
    }));
    const nc = runCli(missingNetFile, dir);
    assert.equal(nc.status, 2, JSON.stringify(nc.body));
    assert.equal(nc.body.verdict, 'not checked');
    assert.equal(nc.body.exit_code, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
