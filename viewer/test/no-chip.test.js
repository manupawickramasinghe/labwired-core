// Boards without a known chip (F02) and plain connection summaries (F04).
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { findProblems } from '../mcp/problems.js';
import { Session } from '../mcp/session.js';
import { toolsFor } from '../mcp/tools.js';
import { withC3First } from '../src/candidates.js';
import { NO_CHIP } from '../src/chips.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { summarizeBoard, summaryNote } from '../src/no-chip.js';
import { mistakes } from '../src/schema.js';
import { suppliesOf } from '../src/supplies.js';
import { board, openPretended, part } from './mcp-project.js';

const openTool = async (session, args) => {
  const tool = toolsFor(session).find((t) => t.name === 'open_project');
  const { structuredContent, text } = await tool.handler(args);
  assert.deepEqual(mistakes(tool.outputSchema, structuredContent), []);
  return { data: structuredContent, text };
};

test('a board with an unsupported chip opens with NO_CHIP, smart supplies and honest summary', async () => {
  const pcb = board(
    part('U1', 'ESP32-C6-MINI-1-N4', { 1: ['GND', 'GND'], 2: ['+3V3', '3V3'], 3: ['SIG', 'IO2'] }, 'ESP32-C3-MINI-1'),
    part('R1', '1k', { 1: '+3V3', 2: 'GND' }),
    part('R2', '10k', { 1: '+5V', 2: 'SIG' }),
    part('U9', 'MYSTERY_IC', { 1: '+3V3', 2: 'GND', 3: 'VBAT' }),
    part('J1', 'IN', { 1: '+3V3', 2: '+5V', 3: 'VBAT', 4: 'GND' }),
  );
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'labwired-nochip-')));
  try {
    writeFileSync(join(root, 'c6.kicad_pcb'), pcb);
    writeFileSync(join(root, 'fw.elf'), readFileSync(new URL('../../examples/esp32c3-blinky/firmware/esp32c3_blinky.elf', import.meta.url)));
    const session = openPretended({ board: pcb });
    assert.equal(session.project.read.chip, NO_CHIP);
    assert.equal(session.project.supplies.feeds.find((f) => f.net === '+3V3')?.volts, 3.3, 'never put 5 V on +3V3');
    assert.equal(session.project.supplies.feeds.find((f) => f.net === '+5V')?.volts, 5);
    assert.deepEqual(session.project.supplies.unread.map((u) => u.net), ['VBAT']);

    const { summary } = session.project;
    assert.equal(summary.connectedPins, 0);
    assert.equal(summary.modeledParts, 2); // R1, R2
    assert.deepEqual(summary.unmodeledOnSuppliesOrPins.map((u) => u.ref).sort(), ['U1', 'U9']);
    assert.deepEqual(summary.chipFound, { ref: 'U1', name: 'ESP32-C6-MINI-1-N4', runnable: false });
    assert.match(summary.whyNoProgram, /U1 is ESP32-C6-MINI-1-N4, although its footprint is named after the ESP32-C3/);
    assert.match(summary.warning, /0 chip pins connected/);
    assert.match(summaryNote(summary), /0 chip pins connected, 2 parts modeled, 2 unmodeled on supplies or pins/);

    // find_problems still checks passive rules and reports MCU rules honestly
    const problems = findProblems(session.project);
    const startCheck = problems.checks.find((c) => c.check === 'enable and boot pins');
    const pinCheck = problems.checks.find((c) => c.check === 'too much voltage on a pin');
    assert.match(startCheck.not_checked[0], /no runnable chip/);
    assert.match(pinCheck.not_checked[0], /no runnable chip/);
    assert.doesNotMatch(startCheck.not_checked[0], /for the none/);

    // MCP open_project validates connection_summary and firmware is refused cleanly
    const NoEngine = session.WasmSimulator;
    const realSession = new Session(NoEngine, root);
    const opened = await openTool(realSession, { board: 'c6.kicad_pcb' });
    assert.equal(opened.data.chip, 'none');
    assert.equal(opened.data.connection_summary.connected_pins, 0);
    assert.equal(opened.data.connection_summary.modeled_parts, 2);
    assert.deepEqual(opened.data.connection_summary.chip_found, { ref: 'U1', name: 'ESP32-C6-MINI-1-N4', runnable: false });
    assert.match(opened.data.connection_summary.warning, /0 chip pins connected/);
    assert.match(opened.text, /ESP32-C6-MINI-1-N4/);
    assert.match(opened.text, /0 chip pins connected/);
    assert.match(opened.text, /Not fed: VBAT/);
    assert.throws(() => realSession.open({ board: 'c6.kicad_pcb', firmware: 'fw.elf' }), /ESP32-C6-MINI-1-N4/);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test('a completely empty board opens cleanly with * nothing to simulate and a 0-pin warning', async () => {
  const session = openPretended({ board: board() });
  assert.equal(session.project.read.chip, NO_CHIP);
  assert.match(session.project.text, /\* nothing to simulate/);
  assert.equal(session.project.around.empty, true);
  assert.equal(session.project.summary.connectedPins, 0);
  assert.equal(session.project.summary.modeledParts, 0);
  assert.equal(session.project.summary.chipFound, null);
  assert.match(session.project.summary.warning, /0 chip pins connected/);
});

test('a known chip with 0 connected pins warns honestly; blue-pill reports 1 pin and no warning', () => {
  const lonely = board(part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3' }), part('R1', '1k', { 1: '+3V3', 2: 'GND' }));
  const parsed = readBoard(lonely);
  const made = circuitFromBoard(parsed);
  const s = summarizeBoard(parsed, made, made.left, { supplies: suppliesOf(parsed, made) });
  assert.equal(s.connectedPins, 0);
  assert.equal(s.modeledParts, 2); // U1, R1
  assert.deepEqual(s.chipFound, { ref: 'U1', name: 'ESP32-C3', runnable: true });
  assert.equal(s.whyNoProgram, null);
  assert.match(s.warning, /0 pins of U1 \(ESP32-C3\)/);

  const bluePill = readBoard(readFileSync(new URL('../projects/blue-pill/board.kicad_pcb', import.meta.url), 'utf8'));
  const bpMade = circuitFromBoard(bluePill);
  const bpSummary = summarizeBoard(bluePill, bpMade, bpMade.left);
  assert.equal(bpSummary.connectedPins, 1);
  assert.equal(bpSummary.warning, null);
  assert.equal(bpSummary.chipFound.name, 'STM32F103C8');
});

test('withC3First orders ESP32-C3 first, other known chips next, unread next, chip-less boards last', async () => {
  const text = (value) => `(kicad_pcb (version 20260206) (footprint "x" (property "Reference" "U1") (property "Value" "${value}") (pad "1" smd rect (net "GND"))))`;
  const contents = {
    'none.kicad_pcb': text('RP2350'),
    'arm.kicad_pcb': text('STM32F103C8T6'),
    'broken.kicad_pcb': 'not a board',
    'esp.kicad_pcb': text('ESP32-C3-MINI-1'),
  };
  const source = { read: async (path) => new TextEncoder().encode(contents[path]) };
  const ranked = await withC3First(source, Object.keys(contents).map((path) => ({ path, size: 100 })));
  assert.deepEqual(
    ranked.map((f) => [f.path, f.c3, f.chip]),
    [
      ['esp.kicad_pcb', true, 'ESP32-C3'],
      ['arm.kicad_pcb', true, 'STM32F103C8'],
      ['broken.kicad_pcb', undefined, undefined],
      ['none.kicad_pcb', false, null],
    ],
  );
});

test('isBoard only matches .kicad_pcb, not .kicad_sch or .kicad_pro', () => {
  const src = readFileSync(new URL('../src/programs.js', import.meta.url), 'utf8');
  const match = /export const isBoard = \(name\) => (\/.+\/[a-z]*)\.test\(name\);/.exec(src);
  assert.ok(match, 'isBoard definition not found');
  const re = eval(match[1]); // eslint-disable-line no-eval
  assert.equal(re.test('foo.kicad_pcb'), true);
  assert.equal(re.test('foo.KICAD_PCB'), true);
  assert.equal(re.test('foo.kicad_sch'), false);
  assert.equal(re.test('foo.kicad_pro'), false);
});
