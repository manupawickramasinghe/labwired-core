// With the real KiCad, if KICAD_CLI names it, and with the planted boards, if PLANTED names their folder. The boards have no
// licence and are not in this repository.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const { KICAD_CLI, PLANTED } = process.env;

async function scan(board, change = () => {}, more = []) {
  const folder = mkdtempSync(join(tmpdir(), 'boardscan-real-'));
  try {
    cpSync(board, join(folder, 'board'), { recursive: true });
    change(join(folder, 'board'));
    const code = await new Promise((done) => { execFile(process.execPath, [here('../boardscan.js'), join(folder, 'board'), '--report', join(folder, 'out'), ...more], (error) => done(error?.code ?? 0)); });
    return { code, ...JSON.parse(readFileSync(join(folder, 'out/report.json'))) };
  } finally { rmSync(folder, { recursive: true, force: true }); }
}
const rules = (list) => list.map((f) => f.rule);

test('KiCad itself: a track over two pads is a short circuit, also when the project hides it', { skip: !KICAD_CLI && 'KICAD_CLI is not set' }, async () => {
  const short = (folder) => {
    const file = join(folder, 'lamp.kicad_pcb');
    writeFileSync(file, readFileSync(file, 'utf8').replace(/\)\s*$/, '  (segment (start 103.5 102) (end 106.5 102) (width 0.3) (layer "F.Cu") (net "LAMP") (uuid "00000000-0000-4000-8000-000000000001"))\n)\n'));
  };
  const open = await scan(here('boards/lamp'), short);
  assert.equal(open.code, 1);
  const [f] = open.findings.filter((x) => x.rule === 'kicad/drc/shorting_items');
  assert.deepEqual([f.parts, f.nets], [['R1'], ['ANODE', 'LAMP']]);
  const hidden = await scan(here('boards/lamp'), (folder) => {
    short(folder);
    writeFileSync(join(folder, 'lamp.kicad_pro'), JSON.stringify({ board: { design_settings: { rule_severities: { shorting_items: 'ignore' } } } }));
  });
  assert.ok(!rules(hidden.findings).includes('kicad/drc/shorting_items'));
  assert.ok(rules(hidden.ignored).includes('kicad/drc/shorting_items'));
});

const board = (start) => join(PLANTED, readdirSync(PLANTED).find((name) => name.startsWith(start)));
const skip = !(KICAD_CLI && PLANTED) && 'KICAD_CLI and PLANTED are not set';
test('the correct ESPurna v2 has no fault, and is still not let through', { skip }, async () => {
  const { code, findings, not_checked: gaps } = await scan(board('00'));
  assert.deepEqual([code, findings], [2, []]);
  assert.ok(!gaps.some((g) => g.important && /^(kicad|circuit|protection|supply)/.test(g.check)));
  // nothing is plugged in without settings, and that is said
  assert.match(gaps.find((g) => g.check === 'part-limits').why, /no voltage on LINE/);
});
test('the ESPurna v2 with a supply called +3.3V instead of +3V3 fails, and names U7', { skip }, async () => {
  const { code, findings } = await scan(board('07'));
  assert.equal(code, 1);
  assert.ok(findings.some((f) => f.rule === 'kicad/erc/power_pin_not_driven' && f.nets.includes('+3.3V')));
  assert.ok(findings.some((f) => f.rule === 'circuit/part-without-supply' && f.parts.includes('U7')));
});
for (const [start, rule, parts] of [
  ['04', 'coil-without-diode', ['K1', 'Q1']], ['06', 'input-floats', ['U5']], ['08', 'gate-floats', ['Q1']], ['10', 'mains-input-without-clamp', ['C1', 'C2', 'U7']],
]) {
  test(`the planted board ${start} gives exactly one fault: ${rule}`, { skip }, async () => {
    const { code, findings } = await scan(board(start));
    assert.deepEqual([code, findings.map((f) => [f.rule, f.result, f.parts])], [1, [[`protection/${rule}`, 'fail', parts]]]);
  });
}

const heater = (amps) => (folder) => writeFileSync(join(folder, 'boardscan.yaml'), `loads:\n  - {from: NO, to: NEUTRAL, volts_ac: 230, amps: ${amps}}\n`);
test('ESPurna v2 without D1: the 361 V at Q1 are said in the one fault', { skip }, async () => {
  const { findings } = await scan(board('04'));
  assert.equal(findings.length, 1);
  assert.match(findings[0].why, /Q1, AO3400A, gets 36\d\.\d V drain to source, when RELAY switches off, and may have 30/);
});
test('ESPurna v2 with 1 Mohm before the gate: the relay never switches', { skip }, async () => {
  const { code, findings } = await scan(board('12'));
  assert.equal(code, 1);
  assert.ok(findings.some((f) => f.rule === 'limits/never-switches' && f.parts[0] === 'Q1'));
});
test('ESPurna v2 with a heater of 5 A: no false alarm', { skip }, async () => {
  const { findings, not_checked: gaps, loads, part_loads: parts } = await scan(board('00'), heater(5));
  assert.ok(parts.length > 80, String(parts.length));
  assert.deepEqual(findings, []);
  assert.ok(!gaps.some((g) => g.important && /^(current|heat|part-limits)/.test(g.check)));
  assert.deepEqual(loads[0].way, ['J1', 'NO', 'K1', 'COM', 'U2', 'LINE', 'J1', 'NEUTRAL', 'J1']);
});
test('ESPurna v2 with 16 A fails, names U2, and loses 0.74 W in its copper', { skip }, async () => {
  const { code, findings } = await scan(board('00'), heater(16));
  assert.equal(code, 1);
  const hot = findings.find((f) => f.rule === 'heat/hot-spot');
  assert.deepEqual([hot.parts, hot.nets], [['U2'], ['LINE', 'COM']]);
  assert.match(hot.why, /turns 0\.741 W into heat/);
  assert.ok(findings.some((f) => f.rule === 'current/part-rating' && f.parts[0] === 'K1'));
});

// the program lies beside the folder of the boards, or FIRMWARE names it
const program = PLANTED && (process.env.FIRMWARE ?? join(PLANTED, '../firmware.bin'));
const noProgram = skip || (!existsSync(program) && 'FIRMWARE is not set');
test('the correct ESPurna v2 with its program and a heater of 5 A gets through: exit code 0', { skip: noProgram }, async () => {
  const { code, verdict, findings, not_checked: gaps } = await scan(board('00'), heater(5), ['--firmware', program]);
  assert.deepEqual([code, verdict, findings, gaps.filter((g) => g.important)], [0, 'no fault found', [], []]);
});
for (const [start, rule, parts] of [['02', 'limits/converter-range', ['U5']], ['05', 'program/drives-a-button', ['J2', 'U5']], ['11', 'limits/cut-off', ['U7']]]) {
  test(`the planted board ${start} with its program and a heater: ${rule}`, { skip: noProgram }, async () => {
    const { code, findings } = await scan(board(start), heater(5), ['--firmware', program]);
    assert.equal(code, 1);
    assert.deepEqual(findings.find((f) => f.rule === rule)?.parts, parts, JSON.stringify(findings.map((f) => f.rule)));
  });
}
