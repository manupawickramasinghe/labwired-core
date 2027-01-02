// A board without a known chip runs its circuit in the real engine, and boardscan reports MCU rules as not checked.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { circuitChecks } from '../../scan/circuit.js';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { Session } from '../mcp/session.js';
import { NO_CHIP } from '../src/chips.js';
import { board, part } from '../test/mcp-project.js';

initSync({ module: readFileSync(new URL('../public/engine/labwired_wasm_bg.wasm', import.meta.url)) });

test('a board without a known chip runs on the real engine with smart supplies and honest summary', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'labwired-nochip-engine-')));
  const pcb = board(
    part('U1', 'STM32H743VIT6', { 1: ['GND', 'VSS'], 2: ['+3V3', 'VDD'] }, 'LQFP-100'),
    part('R1', '1k', { 1: '+3V3', 2: 'MID' }),
    part('R2', '1k', { 1: 'MID', 2: 'GND' }),
    part('D1', 'red', { 1: 'GND', 2: '+5V' }, 'LED_0603'),
    part('J1', 'IN', { 1: '+3V3', 2: '+5V', 3: 'GND' }),
  );
  const path = join(root, 'h7.kicad_pcb');
  writeFileSync(path, pcb);
  const session = new Session(WasmSimulator, root);
  try {
    session.open({ board: 'h7.kicad_pcb' });
    assert.equal(session.project.read.chip, NO_CHIP);
    assert.equal(session.project.summary.connectedPins, 0);
    assert.deepEqual(session.project.summary.chipFound, { ref: 'U1', name: 'STM32H743VIT6', runnable: false });
    await session.run(5);
    assert.ok(Math.abs(session.measure({ red: '+3V3' }) - 3.3) < 0.05);
    assert.ok(Math.abs(session.measure({ red: 'MID' }) - 1.65) < 0.05);
    assert.ok(Math.abs(session.measure({ red: '+5V' }) - 5) < 0.05);

    const scan = await circuitChecks(path);
    assert.ok(scan.findings.some((f) => f.rule === 'circuit/led-without-resistor'), JSON.stringify(scan.findings));
    const fw = scan.notChecked.find((n) => n.check === 'circuit/firmware');
    assert.ok(fw && fw.important === true, JSON.stringify(scan.notChecked));
    assert.match(fw.why, /STM32H743VIT6/);
  } finally {
    session.machine?.free();
    rmSync(root, { recursive: true });
  }
});

test('a completely empty board opens and runs cleanly on the real engine', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'labwired-empty-engine-')));
  writeFileSync(join(root, 'empty.kicad_pcb'), board());
  const session = new Session(WasmSimulator, root);
  try {
    session.open({ board: 'empty.kicad_pcb' });
    assert.equal(session.project.read.chip, NO_CHIP);
    assert.equal(session.project.around.empty, true);
    assert.equal(session.project.summary.connectedPins, 0);
    await session.run(2);
  } finally {
    session.machine?.free();
    rmSync(root, { recursive: true });
  }
});
