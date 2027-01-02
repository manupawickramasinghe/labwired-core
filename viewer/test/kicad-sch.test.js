// Pin names and electrical types from KiCad schematics (.kicad_sch), including hierarchical sub-sheets (F03).
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Session } from '../mcp/session.js';
import { readCircuit } from '../src/circuit.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { applyPinNames, parseSchematic, readSchematicTree, readSchematicTreeSync, resolveSheetPath, siblingSchematic } from '../src/kicad-sch.js';
import { readBoard } from '../src/kicad.js';
import { board, part } from './mcp-project.js';

const libSym = (id, body) => `(symbol "${id}" ${body})`;
const pin = (type, number, name) => `(pin ${type} line (at 0 0 0) (length 2.54) (name "${name}") (number "${number}"))`;
const sch = ({ libs = [], symbols = [], sheets = [] }) => `(kicad_sch (version 20231120)
  (lib_symbols ${libs.join('\n')})
  ${symbols.join('\n')}
  ${sheets.join('\n')}
)`;

const mcuLib = libSym('MCU:STM32F103C8', `
  (symbol "STM32F103C8_1_1"
    ${pin('bidirectional', '15', 'PA5')}
    ${pin('power_in', '24', 'VDD')}
    ${pin('power_in', '23', 'VSS')}
  )
  (symbol "STM32F103C8_1_2"
    ${pin('input', '15', 'ALT_DE_MORGAN')}
  )
  (symbol "STM32F103C8_2_1"
    ${pin('output', '16', 'PA6')}
  )
`);
const sensorLib = libSym('Sensor:Base', `(symbol "Base_1_1" ${pin('bidirectional', '1', 'SDA')} ${pin('input', '2', 'SCL')})`);
const derivedSensorLib = libSym('Sensor:Derived', `(extends "Base") (symbol "Derived_1_1" ${pin('output', '3', 'INT')})`);
const resLib = libSym('Device:R', `(symbol "R_1_1" ${pin('passive', '1', '~')} ${pin('passive', '2', '~')})`);

const TOP_SCH = sch({
  libs: [mcuLib, resLib],
  symbols: [
    `(symbol (lib_id "MCU:STM32F103C8") (property "Reference" "U1") (property "Value" "STM32F103C8T6"))`,
    `(symbol (lib_id "Device:R") (property "Reference" "R1") (property "Value" "330"))`,
    `(symbol (lib_id "Device:R") (property "Reference" "#PWR01") (property "Value" "+3V3"))`,
  ],
  sheets: [
    `(sheet (at 0 0) (size 10 10) (property "Sheetname" "Sensors") (property "Sheetfile" "sub/sensors.kicad_sch"))`,
    `(sheet (at 20 0) (size 10 10) (property "Sheetname" "Loop") (property "Sheetfile" "top.kicad_sch"))`,
    `(sheet (at 40 0) (size 10 10) (property "Sheetname" "Missing") (property "Sheetfile" "missing.kicad_sch"))`,
    `(sheet (at 60 0) (size 10 10) (property "Sheetname" "Escape") (property "Sheetfile" "../outside.kicad_sch"))`,
  ],
});

const SUB_SCH = sch({
  libs: [sensorLib, derivedSensorLib],
  symbols: [
    // Reused sheet with two hierarchical instances U2 and U3
    `(symbol (lib_id "Sensor:Derived") (property "Reference" "U2") (property "Value" "CustomSensor")
      (instances (project "demo"
        (path "/root/a" (reference "U2") (unit 1))
        (path "/root/b" (reference "U3") (unit 1)))))`,
  ],
  sheets: [
    `(sheet (at 0 0) (size 10 10) (property "Sheetname" "Back") (property "Sheetfile" "../top.kicad_sch"))`,
  ],
});

test('resolveSheetPath and siblingSchematic handle hierarchy and block escapes', () => {
  assert.equal(siblingSchematic('hw/main.kicad_pcb'), 'hw/main.kicad_sch');
  assert.equal(siblingSchematic('main.kicad_sch'), null);
  assert.equal(resolveSheetPath('hw/main.kicad_sch', 'sub/power.kicad_sch'), 'hw/sub/power.kicad_sch');
  assert.equal(resolveSheetPath('hw/sub/power.kicad_sch', '../shared.kicad_sch'), 'hw/shared.kicad_sch');
  assert.equal(resolveSheetPath('hw/main.kicad_sch', 'sub\\win.kicad_sch'), 'hw/sub/win.kicad_sch');
  assert.equal(resolveSheetPath('main.kicad_sch', '../secret.kicad_sch'), null);
  assert.equal(resolveSheetPath('hw/main.kicad_sch', '/etc/passwd'), null);
  assert.equal(resolveSheetPath('/tmp/proj/main.kicad_pcb', 'sub/a.kicad_sch'), '/tmp/proj/sub/a.kicad_sch');
});

test('parseSchematic reads multi-unit, De Morgan style preference, extends, instances and ignores ~ and #PWR', () => {
  const parsed = parseSchematic(TOP_SCH);
  assert.deepEqual(
    Object.fromEntries([...parsed.pins.get('U1')].map(([k, v]) => [k, v])),
    {
      15: { name: 'PA5', type: 'bidirectional' },
      24: { name: 'VDD', type: 'power_in' },
      23: { name: 'VSS', type: 'power_in' },
      16: { name: 'PA6', type: 'output' },
    },
  );
  assert.deepEqual(parsed.pins.get('R1').get('1'), { name: null, type: 'passive' });
  assert.equal(parsed.pins.has('#PWR01'), false);
  assert.deepEqual(parsed.sheets, ['sub/sensors.kicad_sch', 'top.kicad_sch', 'missing.kicad_sch', '../outside.kicad_sch']);

  const sub = parseSchematic(SUB_SCH);
  for (const ref of ['U2', 'U3']) {
    assert.deepEqual(Object.fromEntries(sub.pins.get(ref)), {
      1: { name: 'SDA', type: 'bidirectional' },
      2: { name: 'SCL', type: 'input' },
      3: { name: 'INT', type: 'output' },
    });
  }
});

test('readSchematicTree and Sync walk sub-sheets, break cycles, and record skipped sheets', async () => {
  const files = { 'top.kicad_sch': TOP_SCH, 'sub/sensors.kicad_sch': SUB_SCH };
  const readSync = (p) => {
    if (!(p in files)) throw new Error(`missing ${p}`);
    return files[p];
  };
  const syncTree = readSchematicTreeSync('top.kicad_sch', readSync);
  const asyncTree = await readSchematicTree('top.kicad_sch', async (p) => readSync(p));
  for (const tree of [syncTree, asyncTree]) {
    assert.deepEqual(tree.files, ['top.kicad_sch', 'sub/sensors.kicad_sch']);
    assert.deepEqual(tree.skipped.map((s) => s.file), ['../outside.kicad_sch', 'missing.kicad_sch']);
    assert.equal(tree.pins.get('U1').get('15').name, 'PA5');
    assert.equal(tree.pins.get('U3').get('1').name, 'SDA');
  }
});

test('applyPinNames enriches missing pad names, lets board names win, and connects unlabelled MCU pads', () => {
  // Without schematic: STM32 pads without pinfunction connect nothing!
  const rawBoard = readBoard(board(
    part('U1', 'STM32F103C8T6', { 15: 'LED', 16: ['KEEP', 'PB0'], 23: 'GND', 24: '+3V3' }, 'LQFP-48'),
    part('R1', '330', { 1: 'LED', 2: 'GND' }),
    part('C1', '100n', { 1: '+3V3', 2: 'GND' }),
  ));
  assert.equal(readCircuit(circuitFromBoard(rawBoard).text).pins.size, 0);

  const tree = readSchematicTreeSync('top.kicad_sch', (p) => ({ 'top.kicad_sch': TOP_SCH, 'sub/sensors.kicad_sch': SUB_SCH })[p] ?? (() => { throw new Error('missing'); })());
  const { board: enriched, filled, parts, sources } = applyPinNames(rawBoard, tree.pins, tree.files, tree.skipped);
  assert.equal(filled, 3); // 15, 23, 24 — NOT 16 (board wins!) and NOT R1 (~ ignored!)
  assert.deepEqual(parts, ['U1', 'R1']);
  assert.deepEqual(sources, ['top.kicad_sch']);

  const u1 = enriched.parts.find((p) => p.ref === 'U1');
  assert.equal(u1.pads.find((p) => p.number === '15').name, 'PA5');
  assert.equal(u1.pads.find((p) => p.number === '16').name, 'PB0', 'board pinfunction wins over schematic');
  assert.equal(u1.pads.find((p) => p.number === '16').type, 'output');
  assert.equal(rawBoard.parts[0].pads.find((p) => p.number === '15').name, null, 'original board is not mutated');
  assert.equal(enriched.parts.find((p) => p.ref === 'R1').pads[0].name, null, 'tilde is never written as pad name');

  const made = circuitFromBoard(enriched);
  const circuit = readCircuit(made.text);
  assert.deepEqual([...circuit.pins], [['PA5', 'LED']]);
  assert.equal(circuit.supply, '+3V3');
});

test('Session.open automatically loads sibling .kicad_sch and sub-sheets from disk and records sources', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'labwired-sch-')));
  mkdirSync(join(root, 'sub'));
  writeFileSync(join(root, 'proj.kicad_pcb'), board(
    part('U1', 'STM32F103C8T6', { 15: 'LED', 23: 'GND', 24: '+3V3' }, 'LQFP-48'),
    part('U3', 'CustomSensor', { 1: 'SDA', 2: 'SCL', 3: 'INT' }, 'SOIC-8'),
    part('R1', '330', { 1: 'LED', 2: 'GND' }),
    part('C1', '100n', { 1: '+3V3', 2: 'GND' }),
  ));
  writeFileSync(join(root, 'proj.kicad_sch'), TOP_SCH.replace('top.kicad_sch', 'proj.kicad_sch'));
  writeFileSync(join(root, 'sub/sensors.kicad_sch'), SUB_SCH.replace('../top.kicad_sch', '../proj.kicad_sch'));
  copyFileSync(new URL('../../tests/fixtures/stm32f103-blinky.elf', import.meta.url), join(root, 'fw.elf'));

  class NoEngine {
    static new_from_config(system) { return Object.assign(new NoEngine(), { waves: (JSON.parse(system).cosim_models?.[0]?.config.trace ?? []).map((name) => ({ name: `board.${name}` })) }); }
    watch_logic_signals(wires) { return wires.map(() => ({})); }
    analog_channels() { return this.waves; }
    supply_status() { return { routed: false }; }
    get_display() { return null; }
    set_cosim_signal() {}
    set_inputs() {}
    free() {}
  }

  try {
    const session = new Session(NoEngine, root);
    session.open({ board: 'proj.kicad_pcb', firmware: 'fw.elf' });
    assert.deepEqual([...session.project.read.pins], [['PA5', 'LED']]);
    assert.equal(session.project.read.supply, '+3V3');
    const u3 = session.project.parts.find((p) => p.ref === 'U3');
    assert.deepEqual(u3.pads.map((p) => p.name), ['SDA', 'SCL', 'INT']);
    assert.equal(session.project.pinNames.filled, 6);
    assert.deepEqual(session.project.pinNames.from, ['proj.kicad_sch', 'sub/sensors.kicad_sch']);
    assert.deepEqual(session.project.pinNames.skipped.map((s) => s.file), ['../outside.kicad_sch', 'missing.kicad_sch']);
    assert.ok(session.project.notes.some((n) => /Pin names for 6 pads came from proj\.kicad_sch and sub\/sensors\.kicad_sch\./.test(n)));
    assert.ok(session.project.notes.some((n) => /Could not read schematic \.\.\/outside\.kicad_sch and missing\.kicad_sch/.test(n)));
  } finally {
    rmSync(root, { recursive: true });
  }
});
