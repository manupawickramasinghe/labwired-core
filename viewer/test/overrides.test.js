// Tests for board overrides (<board>.labwired.json), chip compatibility, and MCP override tools.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Session } from '../mcp/session.js';
import { toolsFor } from '../mcp/tools.js';
import { readBoard } from '../src/kicad.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import {
  applyOverridesToBoard,
  applyOverridesToCircuit,
  bareChipSuggestion,
  clearOverrides,
  compatibilityHint,
  compatibleChips,
  emptyOverrides,
  hasOverrides,
  isOverridesFile,
  loadOverrides,
  mergeOverrides,
  overridesFileName,
  parseOverrides,
  saveOverrides,
  serializeOverrides,
  validateOverrides,
} from '../src/overrides.js';
import { mistakes } from '../src/schema.js';
import { CHIPS } from '../src/chips.js';
import { NoEngine, board, part } from './mcp-project.js';

const STM32 = CHIPS.find((c) => c.id === 'stm32f103c8');
const CH32 = CHIPS.find((c) => c.id === 'ch32v203c8');

function memoryStore() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

test('isOverridesFile and overridesFileName', () => {
  assert.equal(isOverridesFile('blue-pill.labwired.json'), true);
  assert.equal(isOverridesFile('dir/BOARD.LABWIRED.JSON'), true);
  assert.equal(isOverridesFile('board.json'), false);
  assert.equal(overridesFileName('blue-pill.kicad_pcb'), 'blue-pill.labwired.json');
  assert.equal(overridesFileName('path/to/my-board.cir'), 'my-board.labwired.json');
  assert.equal(overridesFileName('my-board.labwired.json'), 'my-board.labwired.json');
});

test('compatibleChips handles CH32V203C8 <-> STM32F103C8 swap and STM32-BARE suggestion', () => {
  assert.deepEqual(compatibleChips('CH32V203C8').map((c) => c.name), ['STM32F103C8']);
  assert.deepEqual(compatibleChips(CH32).map((c) => c.name), ['STM32F103C8']);
  assert.deepEqual(compatibleChips('STM32F103C8').map((c) => c.name), ['CH32V203C8']);
  assert.deepEqual(compatibleChips(STM32).map((c) => c.name), ['CH32V203C8']);
  assert.deepEqual(compatibleChips('STM32-BARE').map((c) => c.name), ['STM32F103C8']);
  assert.deepEqual(compatibleChips('stm32_bare').map((c) => c.name), ['STM32F103C8']);
  assert.deepEqual(compatibleChips('ESP32-C3'), []);
  assert.deepEqual(compatibleChips(null), []);

  const hint = compatibilityHint(CH32, STM32);
  assert.match(hint, /STM32F103C8/);
  assert.match(hint, /CH32V203C8/);
  assert.match(hint, /\.labwired\.json/);
  assert.equal(compatibilityHint(STM32, STM32), null);
});

test('CH32V203C8 <-> STM32F103C8 board and circuit swap', () => {
  const pcb = board(
    part('U1', 'CH32V203C8', { 1: ['3V3', 'VDD'], 2: ['GND', 'VSS'], 3: ['LED', 'PC13'] }, 'LQFP-48'),
    part('R1', '330', { 1: 'LED', 2: 'A' }),
    part('D1', 'LED', { 1: 'GND', 2: 'A' }),
  );
  const raw = readBoard(pcb);
  const swapped = applyOverridesToBoard(raw, { version: 1, chip: 'STM32F103C8' });
  assert.equal(raw.parts[0].value, 'CH32V203C8', 'input board must not be mutated');
  assert.equal(swapped.parts[0].value, 'STM32F103C8');

  const made = circuitFromBoard(swapped);
  assert.equal(made.kind.id, 'stm32f103c8');
  assert.match(made.text, /^\* chip STM32F103C8$/m);
  assert.match(made.text, /^\* pin PC13 = LED$/m);

  // Also test reverse swap on a plain SPICE circuit
  const back = applyOverridesToCircuit(made.text, { version: 1, chip: 'CH32V203C8' });
  assert.match(back, /^\* chip CH32V203C8$/m);
});

test('STM32-BARE board emits suggestion and becomes runnable when overridden to STM32F103C8', () => {
  const pcb = board(
    part('U1', 'STM32-BARE', { 1: ['3V3', 'VDD'], 2: ['GND', 'VSS'], 3: ['LED', 'PA5'] }, 'LQFP-48'),
    part('R1', '1k', { 1: 'LED', 2: 'A' }),
    part('D1', 'LED', { 1: 'GND', 2: 'A' }),
  );
  const raw = readBoard(pcb);
  const suggestion = bareChipSuggestion(raw);
  assert.ok(suggestion);
  assert.equal(suggestion.ref, 'U1');
  assert.equal(suggestion.suggestions[0].name, 'STM32F103C8');
  assert.match(suggestion.message, /STM32F103C8/);

  const overridden = applyOverridesToBoard(raw, { version: 1, chip: 'STM32F103C8' });
  const made = circuitFromBoard(overridden);
  assert.equal(made.kind.id, 'stm32f103c8');
  assert.match(made.text, /^\* chip STM32F103C8$/m);
  assert.match(made.text, /^\* pin PA5 = LED$/m);
});

test('fitted: false removes part from board and comments it out in SPICE text', () => {
  const pcb = board(
    part('U1', 'ESP32-C3 SuperMini', { 2: ['GND', 'GND'], 3: ['+3V3', '3V3'], 8: ['LED', 'IO8'] }, 'ESP32-C3-SuperMini'),
    part('R1', '330', { 1: 'LED', 2: 'A' }),
    part('R2', '10k', { 1: '+3V3', 2: 'LED' }),
    part('D1', 'LED', { 1: 'GND', 2: 'A' }),
  );
  const raw = readBoard(pcb);
  const mod = applyOverridesToBoard(raw, { version: 1, parts: { R2: { fitted: false } } });
  assert.equal(mod.parts.find((p) => p.ref === 'R2').dnp, true);
  assert.equal(raw.parts.find((p) => p.ref === 'R2').dnp, false);

  const made = circuitFromBoard(mod);
  assert.ok(!/^R2\s/m.test(made.text));
  assert.ok(made.left.some((l) => l.ref === 'R2' && l.fitted === false));

  const standalone = 'R1 3V3 led 330\nR2 3V3 led 10k\n.end';
  const patched = applyOverridesToCircuit(standalone, { version: 1, parts: { R2: { fitted: false } } });
  assert.match(patched, /^\* \[override: R2 not fitted\] R2 3V3 led 10k$/m);
  assert.match(patched, /^R1 3V3 led 330$/m);
});

test('jumper closed toggle synthesizes on board and toggles existing SPICE line', () => {
  const pcb = board(
    part('U1', 'ESP32-C3 SuperMini', { 2: ['GND', 'GND'], 3: ['+3V3', '3V3'], 8: ['N1', 'IO8'] }, 'ESP32-C3-SuperMini'),
    part('JP1', 'Jumper', { 1: 'N1', 2: 'N2' }, 'SolderJumper-2'),
    part('R1', '1k', { 1: 'N2', 2: 'GND' }),
  );
  const raw = readBoard(pcb);
  const made = circuitFromBoard(raw);

  const closed = applyOverridesToCircuit(made.text, { version: 1, parts: { JP1: { closed: true } } }, { board: raw, made: made.made, nodes: made.nodes });
  assert.match(closed, /^RJP1\s+N1\s+N2\s+0\.01$/m);

  const opened = applyOverridesToCircuit(made.text, { version: 1, parts: { JP1: { closed: false } } }, { board: raw, made: made.made, nodes: made.nodes });
  assert.match(opened, /^RJP1\s+N1\s+N2\s+1e12$/m);

  // Toggle an existing jumper line inside a SPICE netlist
  const toggled = applyOverridesToCircuit(closed, { version: 1, parts: { JP1: { closed: false } } });
  assert.match(toggled, /^RJP1\s+N1\s+N2\s+1e12$/m);
});

test('potentiometer wiper override splits 3-pad pot and updates subckt wiper param', () => {
  const pcb = board(
    part('RV1', '10k', { 1: 'VCC', 2: 'WIP', 3: 'GND' }, 'Potentiometer'),
  );
  const raw = readBoard(pcb);
  const nodes = { VCC: 'VCC', WIP: 'WIP', GND: '0' };
  const out = applyOverridesToCircuit('V1 VCC 0 3.3\n.end', { version: 1, parts: { RV1: { wiper: 0.25 } } }, { board: raw, nodes });
  assert.match(out, /^RRV1_A\s+VCC\s+WIP\s+2500$/m);
  assert.match(out, /^RRV1_B\s+WIP\s+0\s+7500$/m);

  const subOut = applyOverridesToCircuit('XRV1 VCC WIP 0 POT wiper=0.5\n.end', { version: 1, parts: { RV1: { wiper: 0.8 } } });
  assert.match(subOut, /^XRV1 VCC WIP 0 POT wiper=0\.8$/m);
});

test('supply override updates existing source, uncomments placeholder, and injects missing rail', () => {
  const deck = [
    '* test',
    'V3V3 3V3 0 3.3',
    '* Vfeed_VAUX VAUX 0 ?',
    'R1 3V3 0 1k',
    '.end',
  ].join('\n');
  const out = applyOverridesToCircuit(deck, {
    version: 1,
    supplies: { '3V3': 3.0, VAUX: 1.8, '+5V': 5.0 },
  });
  assert.match(out, /^V3V3 3V3 0 3$/m);
  assert.match(out, /^Vfeed_VAUX VAUX 0 1\.8$/m);
  assert.match(out, /^Vovr_5V \+5V 0 5$/m);
});

test('custom .subckt model is injected once and wired to unmodeled part', () => {
  const subckt = '.subckt MYAMP inp inm vdd vss out\nE1 out vss inp inm 100\n.ends MYAMP';
  const pcb = board(
    part('U2', 'UNKNOWN_AMP', { 1: 'INP', 2: 'INM', 3: 'VDD', 4: 'VSS', 5: 'OUT' }, 'SOT-23-5'),
  );
  const raw = readBoard(pcb);
  const nodes = { INP: 'INP', INM: 'INM', VDD: 'VDD', VSS: '0', OUT: 'OUT' };
  const overrides = {
    version: 1,
    parts: { U2: { model: 'MYAMP' } },
    models: [{ name: 'MYAMP', text: subckt }],
  };
  const out = applyOverridesToCircuit('V1 VDD 0 3.3\n.end', overrides, { board: raw, nodes });
  assert.match(out, /^XU2\s+INP\s+INM\s+VDD\s+0\s+OUT\s+MYAMP$/m);
  assert.match(out, /\.subckt MYAMP inp inm vdd vss out/);
  assert.equal((out.match(/\.subckt MYAMP/g) ?? []).length, 1);

  // Re-applying must not duplicate the .subckt block
  const twice = applyOverridesToCircuit(out, overrides, { board: raw, nodes });
  assert.equal((twice.match(/\.subckt MYAMP/g) ?? []).length, 1);
});

test('validation rejects malformed overrides with clear errors', () => {
  assert.equal(validateOverrides(null).ok, false);
  assert.equal(validateOverrides([]).ok, false);
  assert.equal(validateOverrides({ version: 2 }).ok, false);
  assert.equal(validateOverrides({ version: 1, extra: true }).ok, false);
  assert.equal(validateOverrides({ version: 1, chip: 'NO_SUCH_MCU' }).ok, false);
  assert.equal(validateOverrides({ version: 1, parts: { R1: { value: -5 } } }).ok, false);
  assert.equal(validateOverrides({ version: 1, parts: { R1: { value: '' } } }).ok, false);
  assert.equal(validateOverrides({ version: 1, parts: { R1: { fitted: 'no' } } }).ok, false);
  assert.equal(validateOverrides({ version: 1, parts: { JP1: { closed: 1 } } }).ok, false);
  assert.equal(validateOverrides({ version: 1, parts: { RV1: { wiper: 1.5 } } }).ok, false);
  assert.equal(validateOverrides({ version: 1, parts: { R1: { unknown: 1 } } }).ok, false);
  assert.equal(validateOverrides({ version: 1, supplies: { '3V3': '3.3V' } }).ok, false);
  assert.equal(validateOverrides({ version: 1, supplies: { '3V3': Number.NaN } }).ok, false);
  assert.equal(validateOverrides({ version: 1, models: [{ name: '1bad', text: '.model 1bad D()' }] }).ok, false);
  assert.equal(validateOverrides({ version: 1, models: [{ name: 'M1', text: 'R1 a b 1k' }] }).ok, false);
  assert.equal(validateOverrides({
    version: 1,
    models: [
      { name: 'DUP', text: '.model DUP D()' },
      { name: 'dup', text: '.model dup D()' },
    ],
  }).ok, false);
  assert.throws(() => parseOverrides('{not json'), /Invalid overrides JSON/);
});

test('JSON round-trip, mergeOverrides, and localStorage persistence', () => {
  const sample = {
    version: 1,
    chip: 'STM32F103C8',
    parts: {
      R1: { value: '4k7' },
      R2: { fitted: false },
      JP1: { closed: true },
      RV1: { wiper: 0.35 },
      U2: { model: 'MYAMP' },
    },
    supplies: { '+5V': 5.0, '3V3': 3.3 },
    models: [{ name: 'MYAMP', text: '.subckt MYAMP a b\nR1 a b 1k\n.ends' }],
  };
  const json = serializeOverrides(sample);
  const parsed = parseOverrides(json);
  assert.deepEqual(parsed, sample);

  const store = memoryStore();
  assert.equal(loadOverrides('blue-pill', store), null);
  saveOverrides('blue-pill', sample, store);
  assert.deepEqual(loadOverrides('blue-pill', store), sample);

  const merged = mergeOverrides(sample, { chip: null, parts: { R2: null, R1: { value: '10k' } } });
  assert.equal(merged.chip, undefined);
  assert.equal(merged.parts.R2, undefined);
  assert.equal(merged.parts.R1.value, '10k');

  clearOverrides('blue-pill', store);
  assert.equal(loadOverrides('blue-pill', store), null);
  assert.equal(hasOverrides(emptyOverrides()), false);
});

test('MCP get_overrides and set_override tools work with session and match schemas', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'labwired-ovr-')));
  try {
    const pcb = board(
      part('U1', 'CH32V203C8', { 1: ['3V3', 'VDD'], 2: ['GND', 'VSS'], 3: ['LED', 'PC13'] }, 'LQFP-48'),
      part('R1', '330', { 1: 'LED', 2: 'A' }),
      part('D1', 'LED', { 1: 'GND', 2: 'A' }),
    );
    writeFileSync(join(root, 'b.kicad_pcb'), pcb);
    copyFileSync(new URL('../../tests/fixtures/ch32v203c8t6-blink.elf', import.meta.url), join(root, 'ch32.elf'));
    copyFileSync(new URL('../../tests/fixtures/stm32f103-blinky.elf', import.meta.url), join(root, 'stm32.elf'));
    const session = new Session(NoEngine, root);

    // Mismatched firmware on compatible chip emits a helpful override hint
    assert.throws(
      () => session.open({ board: 'b.kicad_pcb', firmware: 'stm32.elf' }),
      /STM32F103C8.*\.labwired\.json/,
    );

    session.open({ board: 'b.kicad_pcb', firmware: 'ch32.elf' });

    const tools = toolsFor(session);
    const getTool = tools.find((t) => t.name === 'get_overrides');
    const setTool = tools.find((t) => t.name === 'set_override');
    assert.ok(getTool && setTool);

    const before = await getTool.handler({});
    assert.deepEqual(mistakes(getTool.outputSchema, before.structuredContent), []);
    assert.equal(before.structuredContent.chip, 'CH32V203C8');
    assert.deepEqual(before.structuredContent.compatible_chips, ['STM32F103C8']);
    assert.equal(before.structuredContent.file_name, 'b.labwired.json');

    // Swap chip to compatible STM32F103C8 with matching firmware via open({ overrides })
    session.open({ board: 'b.kicad_pcb', firmware: 'stm32.elf', overrides: { version: 1, chip: 'STM32F103C8' } });
    assert.equal(session.project.read.chip.name, 'STM32F103C8');

    // Apply part and supply overrides through set_override
    const afterSet = await setTool.handler({
      part: { ref: 'R1', value: '1k' },
      supply: { net: '3V3', volts: 3.0 },
    });
    assert.deepEqual(mistakes(setTool.outputSchema, afterSet.structuredContent), []);
    assert.equal(afterSet.structuredContent.chip, 'STM32F103C8');
    assert.equal(afterSet.structuredContent.overrides.parts.R1.value, '1k');
    assert.equal(afterSet.structuredContent.overrides.supplies['3V3'], 3.0);

    // Clear just part & supply overrides while keeping chip override
    const afterClear = await setTool.handler({ part: { ref: 'R1', remove: true }, supply: { net: '3V3', remove: true } });
    assert.deepEqual(mistakes(setTool.outputSchema, afterClear.structuredContent), []);
    assert.equal(afterClear.structuredContent.overrides.parts, undefined);
    assert.equal(afterClear.structuredContent.overrides.supplies, undefined);
    assert.equal(afterClear.structuredContent.overrides.chip, 'STM32F103C8');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('MCP auto-loads sibling <board>.labwired.json on open', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'labwired-ovr-auto-')));
  try {
    const pcb = board(
      part('U1', 'STM32-BARE', { 1: ['3V3', 'VDD'], 2: ['GND', 'VSS'], 3: ['LED', 'PA5'] }, 'LQFP-48'),
      part('R1', '1k', { 1: 'LED', 2: 'A' }),
      part('D1', 'LED', { 1: 'GND', 2: 'A' }),
    );
    writeFileSync(join(root, 'bare.kicad_pcb'), pcb);
    copyFileSync(new URL('../../tests/fixtures/stm32f103-blinky.elf', import.meta.url), join(root, 'stm32.elf'));
    writeFileSync(join(root, 'bare.labwired.json'), serializeOverrides({ version: 1, chip: 'STM32F103C8' }));
    const session = new Session(NoEngine, root);
    session.open({ board: 'bare.kicad_pcb', firmware: 'stm32.elf' });
    assert.equal(session.project.read.chip.name, 'STM32F103C8');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
