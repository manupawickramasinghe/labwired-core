import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { convertArgs, convertHint, detectEdaFormat, isConvertibleBoard } from '../src/eda-formats.js';
import { identify, programFor } from '../src/firmware.js';
import { convertBoard } from '../mcp/convert.js';
import { convertBoard as scanConvertBoard } from '../../scan/convert.js';

const enc = (s) => new TextEncoder().encode(s);
const EAGLE_XML = '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE eagle SYSTEM "eagle.dtd">\n<eagle version="9.6.2"><drawing><board></board></drawing></eagle>';
const EAGLE_SCH_XML = '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE eagle SYSTEM "eagle.dtd">\n<eagle version="9.6.2"><drawing><schematic></schematic></drawing></eagle>';
const KICAD5_VER = '(kicad_pcb (version 20171130) (host pcbnew "(5.1.9)")\n  (general (thickness 1.6))\n)';
const KICAD5_MOD = '(kicad_pcb (version 20200101) (module "R:R_0603" (layer F.Cu) (at 0 0)))';
const KICAD6_MODERN = '(kicad_pcb (version 20260206) (footprint "R:R_0603" (layer "F.Cu") (at 0 0) (property "Note" "(module not-a-token)")))';
const KICAD6_TEST = '(kicad_pcb (version 20210606) (footprint "a:b" (layer F.Cu) (at 1 2)))';
const ALTIUM_OLE = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...enc('PCB 6.0 Binary File Board6')]);
const PADS_ASC = '!PADS-POWERPCB-V9.0-BASIC! DESIGN DATABASE ASCII FILE 1.0\n';
const LTSPICE_ASC = 'Version 4\nSHEET 1 880 680\nWIRE 0 0 100 0\n';
const PCAD_ASCII = 'ACCEL_ASCII "board.pcb"\n(asciiHeader (asciiVersion 3 0))\n';
const CADSTAR_HDR = 'CADSTAR Archive File\nVERSION 1\n';
const FABMASTER_HDR = 'FABMASTER\nA!REFDES!COMP_DEVICE_TYPE!\n';
const SWPCB_HDR = 'SolidWorks PCB Design File\n';

/** Creates a temp dir and cleans it up after fn finishes. */
async function withTemp(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'eda-fmt-test-'));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Writes an executable fake kicad-cli script in dir. */
function makeFakeKicadCli(dir, body) {
  const script = join(dir, 'fake-kicad-cli.js');
  writeFileSync(script, `#!/usr/bin/env node\n${body}\n`);
  chmodSync(script, 0o755);
  return script;
}

test('detects Eagle .brd with pcb import command and honest zone warning', () => {
  const fmt = detectEdaFormat('my board.brd', EAGLE_XML);
  assert.equal(fmt.kind, 'eagle-brd');
  assert.match(fmt.label, /Eagle/i);
  assert.match(fmt.command, /kicad-cli pcb import --format eagle -o .* 'my board\.brd'/);
  assert.equal(fmt.zoneWarning, 'Copper zones in converted Eagle boards are often unfilled; open in KiCad, press B, and save.');
  assert.equal(fmt.tested, false);
  assert.equal(isConvertibleBoard('my board.brd', EAGLE_XML), true);
  assert.deepEqual(convertArgs(fmt.kind, '/in/a.brd', '/out/a.kicad_pcb'), ['pcb', 'import', '--format', 'eagle', '-o', '/out/a.kicad_pcb', '/in/a.brd']);
});

test('detects Altium .PcbDoc and .SchDoc honestly', () => {
  const pcb = detectEdaFormat('sensor.PcbDoc', ALTIUM_OLE);
  assert.equal(pcb.kind, 'altium-pcbdoc');
  assert.match(pcb.label, /Altium/i);
  assert.match(pcb.command, /kicad-cli pcb import --format altium -o sensor\.kicad_pcb sensor\.PcbDoc/);
  assert.equal(pcb.zoneWarning, null);
  assert.equal(pcb.tested, false);
  assert.equal(isConvertibleBoard('sensor.PcbDoc', ALTIUM_OLE), true);

  const sch = detectEdaFormat('sensor.SchDoc', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  assert.equal(sch.kind, 'altium-schdoc');
  assert.match(sch.label, /Altium/i);
  assert.equal(sch.command, null);
  assert.equal(isConvertibleBoard('sensor.SchDoc', ''), false);
  assert.match(convertHint('sensor.SchDoc', ''), /\.kicad_pcb/);
});

test('detects Eagle .sch schematic without offering pcb import', () => {
  const fmt = detectEdaFormat('main.sch', EAGLE_SCH_XML);
  assert.equal(fmt.kind, 'eagle-sch');
  assert.equal(fmt.command, null);
  assert.match(convertHint('main.sch', EAGLE_SCH_XML), /Eagle schematic.*\.kicad_pcb/i);
});

test('detects KiCad 5 by version <= 20171130 or (module ...) token, ignoring modern KiCad 6+', () => {
  for (const text of [KICAD5_VER, KICAD5_MOD]) {
    const fmt = detectEdaFormat('legacy.kicad_pcb', text);
    assert.equal(fmt.kind, 'kicad5');
    assert.equal(fmt.tested, true);
    assert.match(fmt.command, /cp legacy\.kicad_pcb legacy\.kicad10\.kicad_pcb && kicad-cli pcb upgrade --force legacy\.kicad10\.kicad_pcb/);
    assert.deepEqual(convertArgs(fmt, '/a.kicad_pcb', '/b.kicad_pcb'), ['pcb', 'upgrade', '--force', '/b.kicad_pcb']);
  }
  assert.equal(detectEdaFormat('new.kicad_pcb', KICAD6_MODERN), null);
  assert.equal(detectEdaFormat('k6test.kicad_pcb', KICAD6_TEST), null);
  assert.equal(detectEdaFormat('sch.kicad_sch', '(kicad_sch (version 20231120))'), null);
});

test('recognizes PADS, CADSTAR, Fabmaster, P-CAD, SolidWorks PCB without misclassifying LTspice or random files', () => {
  assert.equal(detectEdaFormat('design.asc', PADS_ASC).kind, 'pads');
  assert.equal(detectEdaFormat('design.pcb', PADS_ASC).kind, 'pads');
  assert.equal(detectEdaFormat('amp.asc', LTSPICE_ASC), null);
  assert.equal(detectEdaFormat('old.pcb', CADSTAR_HDR).kind, 'cadstar');
  assert.equal(detectEdaFormat('old.cpa', '').kind, 'cadstar');
  assert.equal(detectEdaFormat('board.fab', FABMASTER_HDR).kind, 'fabmaster');
  assert.equal(detectEdaFormat('board.pcb', PCAD_ASCII).kind, 'pcad');
  assert.equal(detectEdaFormat('board.swpcb', SWPCB_HDR).kind, 'solidworks-pcb');
  assert.equal(detectEdaFormat('board.PcbDoc', SWPCB_HDR).kind, 'solidworks-pcb');
  assert.equal(detectEdaFormat('notes.txt', 'hello world'), null);
  assert.equal(convertHint('notes.txt', 'hello world'), null);
  assert.equal(detectEdaFormat('doc.doc', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])), null);
});

test('firmware.js gives convertHint instead of ESP32-C3 error for convertible and foreign EDA files', () => {
  for (const [name, bytes, expected] of [
    ['board.brd', enc(EAGLE_XML), /kicad-cli pcb import.*unfilled/s],
    ['board.brd', new Uint8Array([1, 2, 3, 4]), /kicad-cli pcb import/],
    ['board.PcbDoc', ALTIUM_OLE, /kicad-cli pcb import/],
    ['old.kicad_pcb', enc(KICAD5_VER), /kicad-cli pcb upgrade --force/],
    ['old.kicad_pcb', enc(KICAD5_MOD), /kicad-cli pcb upgrade --force/],
    ['pads.asc', enc(PADS_ASC), /kicad-cli pcb import/],
  ]) {
    assert.throws(() => identify(bytes, name), (err) => {
      assert.match(err.message, expected);
      assert.doesNotMatch(err.message, /ESP32-C3/);
      return true;
    });
    assert.throws(() => programFor(bytes, undefined, name), (err) => {
      assert.match(err.message, expected);
      assert.doesNotMatch(err.message, /ESP32-C3/);
      return true;
    });
  }
  // Content-only detection even when callers do not pass filename
  assert.throws(() => programFor(enc(EAGLE_XML)), (err) => {
    assert.match(err.message, /kicad-cli pcb import --format eagle/);
    assert.doesNotMatch(err.message, /ESP32-C3/);
    return true;
  });
  assert.throws(() => programFor(enc(KICAD5_VER)), (err) => {
    assert.match(err.message, /kicad-cli pcb upgrade --force/);
    assert.doesNotMatch(err.message, /ESP32-C3/);
    return true;
  });
  assert.throws(() => programFor(ALTIUM_OLE), (err) => {
    assert.match(err.message, /kicad-cli pcb import --format altium/);
    assert.doesNotMatch(err.message, /ESP32-C3/);
    return true;
  });
});

test('scan/convert.js re-exports viewer/mcp/convert.js', () => {
  assert.equal(scanConvertBoard, convertBoard);
});

test('convertBoard converts Eagle .brd via fake kicad-cli with zone warning and leaves input untouched', async () => {
  await withTemp(async (dir) => {
    const input = join(dir, 'sample.brd');
    writeFileSync(input, EAGLE_XML);
    const fake = makeFakeKicadCli(dir, `
      import { writeFileSync } from 'node:fs';
      const args = process.argv.slice(2);
      const out = args[args.indexOf('-o') + 1];
      if (args[0] !== 'pcb' || args[1] !== 'import') process.exit(2);
      writeFileSync(out, '(kicad_pcb (version 20260206))\\n');
    `);
    const res = await convertBoard(input, { program: fake });
    try {
      assert.equal(res.ok, true);
      assert.equal(res.format.kind, 'eagle-brd');
      assert.ok(existsSync(res.path));
      assert.match(readFileSync(res.path, 'utf8'), /^\(kicad_pcb /);
      assert.ok(res.warnings.some((w) => /unfilled/i.test(w)));
      assert.equal(readFileSync(input, 'utf8'), EAGLE_XML);
    } finally {
      res.cleanup?.();
    }
    assert.equal(existsSync(res.path), false);
  });
});

test('convertBoard handles KiCad 5 upgrade with --force on a staging copy into caller outDir', async () => {
  await withTemp(async (dir) => {
    const input = join(dir, 'legacy.kicad_pcb');
    const outDir = join(dir, 'out');
    writeFileSync(input, KICAD5_VER);
    const fake = makeFakeKicadCli(dir, `
      import { writeFileSync } from 'node:fs';
      const args = process.argv.slice(2);
      if (args[0] !== 'pcb' || args[1] !== 'upgrade' || args[2] !== '--force' || args.length !== 4) process.exit(3);
      if (args[3] === ${JSON.stringify(input)}) process.exit(4);
      writeFileSync(args[3], '(kicad_pcb (version 20260206))\\n');
    `);
    const res = await convertBoard(input, { program: fake, outDir });
    assert.equal(res.ok, true);
    assert.equal(res.format.kind, 'kicad5');
    assert.equal(res.path, join(outDir, 'legacy.kicad_pcb'));
    assert.match(readFileSync(res.path, 'utf8'), /20260206/);
    assert.equal(readFileSync(input, 'utf8'), KICAD5_VER);
  });
});

test('convertBoard reports notChecked when kicad-cli is missing, fails, times out, or produces invalid output', async () => {
  await withTemp(async (dir) => {
    const input = join(dir, 'board.PcbDoc');
    writeFileSync(input, ALTIUM_OLE);

    const missing = await convertBoard(input, { program: join(dir, 'does-not-exist-kicad-cli') });
    assert.equal(missing.ok, false);
    assert.equal(missing.notChecked.check, 'convert');
    assert.equal(missing.notChecked.important, true);
    assert.match(missing.notChecked.why, /not found/i);

    const fail = makeFakeKicadCli(dir, 'console.error("bad format"); process.exit(1);');
    const failed = await convertBoard(input, { program: fail });
    assert.equal(failed.ok, false);
    assert.equal(failed.notChecked.check, 'convert');
    assert.equal(failed.notChecked.important, true);
    assert.match(failed.notChecked.why, /bad format/);

    const slow = makeFakeKicadCli(dir, 'setTimeout(() => process.exit(0), 5000);');
    const timedOut = await convertBoard(input, { program: slow, seconds: 0.15 });
    assert.equal(timedOut.ok, false);
    assert.equal(timedOut.notChecked.check, 'convert');
    assert.equal(timedOut.notChecked.important, true);
    assert.match(timedOut.notChecked.why, /longer than/i);

    const badOut = makeFakeKicadCli(dir, `
      import { writeFileSync } from 'node:fs';
      const args = process.argv.slice(2);
      writeFileSync(args[args.indexOf('-o') + 1], 'not a kicad board');
    `);
    const invalid = await convertBoard(input, { program: badOut });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.notChecked.check, 'convert');
    assert.equal(invalid.notChecked.important, true);
  });
});

test('convertBoard refuses symlink inputs and symlink outputs', async () => {
  await withTemp(async (dir) => {
    const real = join(dir, 'real.brd');
    const link = join(dir, 'link.brd');
    writeFileSync(real, EAGLE_XML);
    symlinkSync(real, link);
    const fake = makeFakeKicadCli(dir, 'process.exit(0);');
    const res = await convertBoard(link, { program: fake });
    assert.equal(res.ok, false);
    assert.equal(res.notChecked.check, 'convert');
    assert.equal(res.notChecked.important, true);
    assert.match(res.notChecked.why, /symbolic link/i);

    const outDir = join(dir, 'out');
    const outLink = join(outDir, 'real.kicad_pcb');
    execFileSync('mkdir', ['-p', outDir]);
    symlinkSync(real, outLink);
    const res2 = await convertBoard(real, { program: fake, outDir });
    assert.equal(res2.ok, false);
    assert.equal(res2.notChecked.check, 'convert');
    assert.match(res2.notChecked.why, /symbolic link/i);
  });
});

test('convertBoard rejects schematics and unsupported files as notChecked', async () => {
  await withTemp(async (dir) => {
    const sch = join(dir, 'main.SchDoc');
    writeFileSync(sch, new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
    const fake = makeFakeKicadCli(dir, 'process.exit(0);');
    const res = await convertBoard(sch, { program: fake });
    assert.equal(res.ok, false);
    assert.equal(res.notChecked.check, 'convert');
    assert.equal(res.notChecked.important, true);
  });
});
