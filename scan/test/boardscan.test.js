// The command from outside: a small board, a stand-in for KiCad, and what comes out.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { together } from '../result.js';
import { writeLines } from '../tracks.js';
import { area, board, box, module, pad, part, track } from './draw-board.js';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const made = [];
after(() => { for (const folder of made) rmSync(folder, { recursive: true, force: true }); });

const item = (description, uuid = 'u1') => ({ description, pos: { x: 1, y: 2 }, uuid });
const found = (type, severity, items, more) => ({ type, severity, description: `about ${type}`, items, ...more });
const erc = (...violations) => ({ report: { sheets: [{ path: '/', violations }], ignored_checks: [] } });
const drc = (...violations) => ({ report: { violations, unconnected_items: [], schematic_parity: [], ignored_checks: [] } });
const CLEAN = { erc: erc(), drc: drc() };

/** Runs the command on a copy of a small project -> { code, text, json, sarif, folder } */
function scan({ kicad = CLEAN, files = {}, without = [], args = [], cli = here('fake-kicad.js'), env = {} } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'boardscan-test-'));
  made.push(folder);
  cpSync(here('boards/lamp'), folder, { recursive: true });
  for (const name of without) rmSync(join(folder, name));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  writeFileSync(join(folder, 'fake.json'), JSON.stringify(kicad));
  const out = join(folder, 'out');
  return new Promise((done) => {
    execFile(process.execPath, [here('../boardscan.js'), folder, '--report', out, ...args], { env: { ...process.env, KICAD_CLI: cli, FAKE_KICAD: join(folder, 'fake.json'), ...env }, cwd: folder }, (error, stdout, stderr) => {
      const read = (name) => (existsSync(join(out, name)) ? JSON.parse(readFileSync(join(out, name))) : null);
      done({ code: error?.code ?? 0, text: stdout, stderr, json: read('report.json'), sarif: read('report.sarif'), folder });
    });
  });
}
const rules = (list) => list.map((f) => f.rule);
const gap = (json, check) => json.not_checked.find((n) => n.check === check);

test('a fault: exit code 1, with part, net, place and what to do', async () => {
  const short = found('shorting_items', 'error', [item('Pad 5 [+3.3V] of U7 on F.Cu'), item('Track [+3V3] on F.Cu, length 0.6 mm')]);
  const { code, json, sarif, text, folder } = await scan({ kicad: { erc: erc(), drc: drc(short, short) } });
  assert.equal(code, 1);
  assert.equal(json.verdict, 'faults found');
  assert.equal(json.exit_code, 1);
  const [f] = json.findings.filter((x) => x.rule === 'kicad/drc/shorting_items');
  assert.deepEqual([f.result, f.severity, f.parts, f.nets, f.count], ['fail', 'high', ['U7'], ['+3.3V', '+3V3'], 2]);
  assert.match(f.basis, /KiCad 10\.0\.9/);
  assert.ok(f.fix && f.why && f.id);
  assert.match(text, /FAULTS FOUND/);
  assert.match(text, /U7/);
  const html = readFileSync(join(folder, 'out/report.html'), 'utf8');
  assert.match(html, /<strong>\d faults? found<\/strong>/);
  const [r] = sarif.runs[0].results;
  assert.deepEqual([sarif.version, r.ruleId, r.level], ['2.1.0', 'kicad/drc/shorting_items', 'error']);
  assert.equal(r.locations[0].physicalLocation.artifactLocation.uri, 'lamp.kicad_pcb');
});

test('many places of one fault are one finding that names the worst', async () => {
  const near = (mm) => found('clearance', 'error', [item('Pad 1 [A] of R1 on F.Cu'), item('Track [B] on F.Cu')], { description: `Clearance violation (netclass 'Mains' clearance 2.5000 mm; actual ${mm} mm)` });
  const { json } = await scan({ kicad: { erc: erc(), drc: drc(near('2.0000'), near('0.5100'), near('1.8000')) } });
  assert.equal(json.findings.length, 1);
  assert.match(json.findings[0].found, /0\.5100/);
  assert.equal(json.findings[0].count, 3);
});

test('a pin that KiCad does not name is found in the schematic by its id', async () => {
  const uuid = 'efd3d7b8-0000-4000-8000-000000000001';
  const open = found('pin_not_connected', 'error', [item('Pin 1 [???, ?]', uuid)]);
  const { json } = await scan({ kicad: { erc: erc(open), drc: drc() }, files: { 'lamp.kicad_sch': `(kicad_sch (symbol (property "Reference" "R1") (property "Value" "330"))\n (symbol (property "Reference" "U3")\n  (pin "1"\n   (uuid "${uuid}"))))` } });
  assert.deepEqual(json.findings.find((f) => f.rule === 'kicad/erc/pin_not_connected').parts, ['U3']);
});

test('no fault, but later checks do not exist yet: exit code 2, never a pass', async () => {
  const { code, json, text } = await scan();
  assert.equal(code, 2);
  assert.equal(json.verdict, 'not checked');
  assert.ok(json.not_checked.some((n) => n.important && n.check === 'current'));
  assert.ok(json.not_checked.some((n) => n.important && n.check === 'heat'));
  assert.doesNotMatch(text, /\bpass(ed)?\b/i);
});

test('KiCad is not there, breaks, says nonsense or takes too long: not checked', async () => {
  const runs = await Promise.all([
    scan({ cli: '/nowhere/kicad-cli' }),
    scan({ kicad: { erc: { exit: 3, says: 'Failed to load schematic' }, drc: { exit: 3, says: 'Failed to load board: too new' } } }),
    scan({ kicad: { erc: { report: 'not json' }, drc: { report: {} } } }),
    scan({ kicad: { erc: { wait: 20_000 }, drc: { wait: 20_000 } }, env: { BOARDSCAN_SECONDS: '1' } }),
  ]);
  for (const [i, why] of [/kicad-cli was not found/, /too new/, /could not be read/, /longer than 1 s/].entries()) {
    assert.equal(runs[i].code, 2, String(why));
    assert.equal(gap(runs[i].json, 'kicad/drc').important, true);
    assert.equal(gap(runs[i].json, 'kicad/erc').important, true);
    assert.match(gap(runs[i].json, 'kicad/drc').why, why);
  }
});

test('KiCad says "done" although it could not compare board and schematic: not checked', async () => {
  const { json } = await scan({ kicad: { erc: erc(), drc: { ...drc(), says: 'Failed to fetch schematic netlist for parity tests.' } } });
  assert.equal(gap(json, 'kicad/parity').important, true);
  const alone = await scan({ without: ['lamp.kicad_sch'] });
  assert.match(gap(alone.json, 'kicad/erc').why, /no schematic lamp\.kicad_sch/);
  assert.equal(gap(alone.json, 'kicad/parity').important, true);
});

test('a fault that the project of the board hides is shown first', async () => {
  const hidden = found('clearance', 'error', [item('Pad 1 [A] of R1 on F.Cu')]);
  const lowered = found('power_pin_not_driven', 'warning', [item('Symbol #PWR01 Pin 1 [Power input, Line]')]);
  const { json, text, code } = await scan({
    files: { 'lamp.kicad_pro': JSON.stringify({ erc: { rule_severities: { power_pin_not_driven: 'warning' } }, board: { design_settings: { rule_severities: { clearance: 'ignore' } } } }) },
    kicad: { erc: erc(lowered), drc: drc(), standard: { erc: erc({ ...lowered, severity: 'error' }), drc: drc(hidden) } },
  });
  assert.deepEqual(rules(json.ignored).sort(), ['kicad/drc/clearance', 'kicad/erc/power_pin_not_driven']);
  assert.match(json.ignored[0].ignored_by, /KiCad project/);
  assert.ok(text.indexOf('kicad/drc/clearance') < text.indexOf('Not checked'));
  assert.equal(code, 2);
});

test('a rule of the project that allows what KiCad calls an error is shown first', async () => {
  const short = found('shorting_items', 'error', [item('Pad 5 [+3.3V] of U7 on F.Cu')]);
  const { json } = await scan({ files: { 'lamp.kicad_dru': '(version 1)\n(rule "quiet" (constraint clearance (min 0mm)))' }, kicad: { erc: erc(), drc: drc(), standard: { drc: drc(short) } } });
  assert.deepEqual([rules(json.findings), rules(json.ignored)], [[], ['kicad/drc/shorting_items']]);
  assert.match(json.assumptions.join(), /"quiet"/);
});

test('an exclusion inside KiCad counts as ignored, not as a fault and not as nothing', async () => {
  const { json } = await scan({ kicad: { erc: erc(), drc: drc(found('clearance', 'error', [item('Pad 1 [A] of R1 on F.Cu')], { excluded: true })) } });
  assert.deepEqual([rules(json.findings), rules(json.ignored)], [[], ['kicad/drc/clearance']]);
});

test('ignore in the settings: needs a reason, is shown, and says when it fits nothing', async () => {
  const kicad = { erc: erc(), drc: drc(found('clearance', 'error', [item('Pad 1 [A] of R1 on F.Cu')])) };
  const good = await scan({ kicad, files: { 'boardscan.yaml': 'ignore:\n  - {rule: kicad/drc/clearance, parts: [R1], reason: "Checked by hand"}\n  - {rule: kicad/drc/clearance, parts: [R9], reason: "Old"}\n' } });
  assert.equal(good.code, 2);
  assert.deepEqual([rules(good.json.findings), good.json.ignored[0].reason], [[], 'Checked by hand']);
  assert.match(good.json.assumptions.join('\n'), /R9.*nothing/s);
  const bare = await scan({ kicad, files: { 'boardscan.yaml': 'ignore:\n  - {rule: kicad/drc/clearance}\n' } });
  assert.equal(bare.code, 2);
  assert.match(bare.stderr, /reason/);
  assert.equal(bare.json, null);
});

test('settings that nothing uses yet are said, and unknown ones are refused', async () => {
  const later = await scan({ files: { 'boardscan.yaml': 'expect:\n  - {net: "+3V3", min: 3.2, max: 3.4}\n' } });
  assert.equal(gap(later.json, 'settings/expect').important, true);
  const wrong = await scan({ files: { 'boardscan.yaml': 'ignroe: []\n' } });
  assert.equal(wrong.code, 2);
  assert.match(wrong.stderr, /ignroe/);
});

test('a load in the settings: current and heat are looked at, and there are pictures', async () => {
  const pcb = readFileSync(here('boards/lamp/lamp.kicad_pcb'), 'utf8').replace(/\)\s*$/, `(footprint "x:J" (layer "F.Cu") (at 95 88) (property "Reference" "J1") (property "Value" "IN") (pad "1" smd rect (at 0 0) (size 2 2) (layers "F.Cu") (net "+5V")) (pad "2" smd rect (at 0 18) (size 2 2) (layers "F.Cu") (net "GND")))
    (footprint "x:J" (layer "F.Cu") (at 125 88) (property "Reference" "J2") (property "Value" "OUT") (pad "1" smd rect (at 0 0) (size 2 2) (layers "F.Cu") (net "+5V")) (pad "2" smd rect (at 0 18) (size 2 2) (layers "F.Cu") (net "GND")))
    (segment (start 95 88) (end 125 88) (width 0.4) (layer "F.Cu") (net "+5V")) (segment (start 95 106) (end 125 106) (width 3) (layer "F.Cu") (net "GND")))`);
  const run = (amps) => scan({ files: { 'lamp.kicad_pcb': pcb, 'boardscan.yaml': `loads:\n  - {from: "+5V", to: GND, volts_dc: 5, amps: ${amps}, feed: J1}\n` } });
  const [small, large] = await Promise.all([run(0.5), run(6)]);
  for (const check of ['current', 'heat']) assert.equal(gap(small.json, check), undefined);
  assert.equal(small.code, 2);
  assert.match(small.json.assumptions.join(), /0\.5 A from \+5V to GND/);
  assert.equal(large.code, 1);
  const track = large.json.findings.find((f) => f.rule === 'current/track');
  assert.deepEqual([track.nets, track.image], [['+5V'], 'images/current.png']);
  for (const name of ['heat', 'current']) assert.equal(readFileSync(join(large.folder, `out/images/${name}.png`)).subarray(1, 4).toString(), 'PNG');
});

test('a load that is not complete is refused', async () => {
  for (const [line, why] of [['{from: A, to: B, amps: 1}', /volts/], ['{from: A, to: B, volts_dc: 5}', /amps/], ['{from: A, volts_dc: 5, amps: 1}', /"to"/], ['{from: A, to: B, volts_dc: 5, amps: 1, ohms: 3}', /ohms/]]) {
    const { code, stderr } = await scan({ files: { 'boardscan.yaml': `loads:\n  - ${line}\n` } });
    assert.equal(code, 2);
    assert.match(stderr, why);
  }
});

test('in a container the folder of the board in its repository is said from outside', async () => {
  const short = found('shorting_items', 'error', [item('Pad 5 [A] of U7 on F.Cu')]);
  const { sarif } = await scan({ kicad: { erc: erc(), drc: drc(short) }, env: { BOARDSCAN_FOLDER: 'hardware/my board' } });
  assert.equal(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, 'hardware/my%20board/lamp.kicad_pcb');
});

test('mains in the settings has to name nets of this board', async () => {
  const good = await scan({ files: { 'boardscan.yaml': 'mains: [LAMP]\n' } });
  assert.equal(gap(good.json, 'settings/mains'), undefined);
  const typo = await scan({ files: { 'boardscan.yaml': 'mains: [LNE]\n' } });
  assert.match(gap(typo.json, 'settings/mains').why, /LNE/);
});

test('a missing protection is a fault of the board, whatever KiCad says', async () => {
  const pcb = readFileSync(here('boards/lamp/lamp.kicad_pcb'), 'utf8').replace(/\)\s*$/, `(footprint "x:Q" (layer "F.Cu") (at 95 105) (property "Reference" "Q1") (property "Value" "AO3400A") (pad "1" smd rect (at 0 0) (net "DRIVE") (pinfunction "G")) (pad "2" smd rect (at 1 0) (net "GND") (pinfunction "S")) (pad "3" smd rect (at 2 0) (net "OUT") (pinfunction "D")))
    (footprint "x:J" (layer "F.Cu") (at 95 100) (property "Reference" "J1") (property "Value" "LOAD") (pad "1" smd rect (at 0 0) (net "OUT"))))`);
  const { code, json, sarif } = await scan({ files: { 'lamp.kicad_pcb': pcb } });
  assert.equal(code, 1);
  assert.deepEqual(json.findings.map((f) => [f.rule, f.parts, f.places[0].x_mm]), [['protection/gate-floats', ['Q1'], 95]]);
  assert.ok(sarif.runs[0].results[0].locations[0].physicalLocation.region.startLine > 1);
});

test('libraries that are not on this computer are a gap, not 40 warnings', async () => {
  const lib = (name) => found('lib_footprint_issues', 'warning', [item(`Footprint ${name}`)], { description: `The current configuration does not include the footprint library '${name}'` });
  const { json } = await scan({ kicad: { erc: erc(), drc: drc(lib('A'), lib('B'), lib('A')) } });
  assert.deepEqual(json.findings.filter((f) => f.rule.startsWith('kicad/')), []);
  assert.equal(gap(json, 'kicad/drc/lib_footprint_issues').important, false);
});

test('wrong use ends with 2, and an old report does not stay behind', async () => {
  const run = (args) => new Promise((done) => { execFile(process.execPath, [here('../boardscan.js'), ...args], (error, stdout, stderr) => done({ code: error?.code ?? 0, stderr })); });
  for (const args of [[], ['/nowhere'], [here('boards/lamp'), '--onyl'], [here('.')], [here('boards/lamp'), '--report']]) assert.equal((await run(args)).code, 2, args.join(' '));
  const first = await scan();
  writeFileSync(join(first.folder, 'boardscan.yaml'), 'wrong: 1\n');
  assert.equal((await run([first.folder, '--report', join(first.folder, 'out')])).code, 2);
  assert.deepEqual(readdirSync(join(first.folder, 'out')), []);
});

test('a missing protection and what it does to a part are one fault', () => {
  const fault = (rule, parts, nets, more) => ({ rule, result: 'fail', parts, nets, why: 'Why.', basis: 'a rule', found: 'x', limit: null, ...more });
  const cause = fault('protection/coil-without-diode', ['K1', 'Q1'], ['+5V', 'COIL']);
  const seen = fault('limits/voltage', ['Q1'], ['COIL', 'GND'], { found: 'Q1, AO3400A, gets 361.5 V drain to source.', limit: '30 V', basis: 'its datasheet' });
  const other = fault('limits/power', ['R1'], ['COIL']);
  const all = together([cause], [seen, other]);
  assert.deepEqual(rules(all), ['protection/coil-without-diode', 'limits/power']);
  assert.match(all[0].why, /361\.5 V drain to source, and may have 30 V/);
  assert.match(all[0].basis, /datasheet/);
});

test('no output claims more than a check can', async () => {
  const { text, json, sarif } = await scan();
  assert.doesNotMatch(`${text}${JSON.stringify(json)}${JSON.stringify(sarif)}`, /\b(safe|certified|guaranteed)\b/i);
});

test('fast tracks and radio: in the report, in its text, for GitHub, and as Touchstone files', async () => {
  const plane = area('GND', 'B.Cu', box(0, 0, 60, 40));
  const wide = (ref, x) => part(ref, ref === 'J1' ? 'U.FL' : 'SX1262', [x, 20], [pad(1, 0, 0, 'RF').replace('0.5 0.5', '0.2 0.2'), pad(2, 0, 4, 'GND')]);
  const drawn = board({ gaps: [[0.2, 4.4]], items: [wide('U1', 5), wide('J1', 55), track('RF', 1, [[5, 20], [55, 20]]), plane, module('ESP32-S3-MINI-1', 'U2', [30, 12.8, 0])] });
  const settings = 'radio:\n  - {net: RF, ghz: [2.4, 2.48]}\nignore:\n  - {rule: radio/no-matching-place, reason: only a test}\n';
  const { code, json, text, sarif, folder } = await scan({ files: { 'lamp.kicad_pcb': drawn, 'boardscan.yaml': settings } });
  assert.equal(code, 1);
  assert.deepEqual(rules(json.findings).filter((r) => /^(radio|lines)/.test(r)).sort(), ['lines/impedance', 'radio/copper-under-antenna']);
  assert.deepEqual(json.ignored.filter((i) => /radio/.test(i.rule ?? i.what ?? JSON.stringify(i))).length, 1);
  assert.ok(sarif.runs[0].results.some((r) => r.ruleId === 'radio/copper-under-antenna' && r.level === 'error'));
  assert.deepEqual([json.lines.length, json.lines[0].nets, json.lines[0].target_ohms], [1, ['RF'], 50]);
  assert.match(text, /Fast tracks/);
  assert.match(text, /- RF: 50 mm, \d+ ohm where 50 is meant, at most [\d.]+ dB lost/);
  const files = join(folder, 'out', 'lines');
  assert.deepEqual(readdirSync(files), ['RF.s2p']);
  // the next run clears its own old files, and leaves those of others
  writeFileSync(join(files, 'measured.s2p'), '# HZ S RI R 50\n1 0 0 1 0 1 0 0 0\n');
  writeLines(join(folder, 'out'));
  assert.deepEqual(readdirSync(files), ['measured.s2p']);
});

test('a board that the track checks cannot read is not checked, never clean', async () => {
  const { code, json } = await scan({ files: { 'lamp.kicad_pcb': readFileSync(here('boards/lamp/lamp.kicad_pcb'), 'utf8').slice(0, 900) } }); // cut off in the middle
  assert.equal(code, 2);
  if (json) assert.ok(['radio', 'fast-tracks'].every((check) => gap(json, check)?.important), JSON.stringify(json.not_checked));
});
