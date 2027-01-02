// Wrapper around the external `labwired-spice` binary: uses a fake script binary, plus an optional real-binary check when LABWIRED_SPICE is set.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { acSweep, bodeSummary, operatingPoint, partSensitivity, transientSummary } from '../spice.js';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const made = [];
after(() => { for (const folder of made) rmSync(folder, { recursive: true, force: true }); });

const RC_NETLIST = 'V1 in 0 AC 1\nR1 in out 1k\nC1 out 0 1u\n';
const RC_FC = 1 / (2 * Math.PI * 1000 * 1e-6);

/** Creates an executable fake `labwired-spice` script backed by a JSON plan file. */
function fakeSpice(plan) {
  const folder = mkdtempSync(join(tmpdir(), 'spice-fake-'));
  made.push(folder);
  const script = join(folder, 'fake-spice.js');
  const argsFile = join(folder, 'last-args.json');
  writeFileSync(join(folder, 'plan.json'), JSON.stringify(plan));
  writeFileSync(script, `#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(args));
const plan = JSON.parse(readFileSync(${JSON.stringify(join(folder, 'plan.json'))}, 'utf8'));
if (plan.wait) await new Promise((done) => { setTimeout(done, plan.wait); });
if (plan.stderr) process.stderr.write(plan.stderr);
if (plan.stdout !== undefined) process.stdout.write(typeof plan.stdout === 'string' ? plan.stdout : JSON.stringify(plan.stdout));
process.exit(plan.exit ?? 0);
`);
  chmodSync(script, 0o755);
  return {
    program: script,
    lastArgs: () => (existsSync(argsFile) ? JSON.parse(readFileSync(argsFile, 'utf8')) : null),
  };
}

function rcPoints(freqs) {
  return freqs.map((hz) => {
    const ratio = hz / RC_FC;
    const mag = 1 / Math.hypot(1, ratio);
    return { hz, mag, db: 20 * Math.log10(mag), phase_deg: -Math.atan(ratio) * (180 / Math.PI) };
  });
}

function logFreqs(start, stop, perDecade) {
  const out = [];
  for (let k = 0; ; k += 1) {
    const f = start * Math.pow(10, k / perDecade);
    if (f > stop * (1 + 1e-9)) break;
    out.push(f);
  }
  return out;
}

test('operatingPoint invokes --json op, collects note lines, and cleans up temp files', async () => {
  const fake = fakeSpice({
    stdout: { command: 'op', nodes: { AD: 0.4852892, P1: 1.2 } },
    stderr: 'note: not used, check the spelling: .model DX: CJOO\n',
  });
  const before = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith('labwired-spice-')));
  const result = await operatingPoint(RC_NETLIST, { program: fake.program });
  const afterDirs = readdirSync(tmpdir()).filter((n) => n.startsWith('labwired-spice-') && !before.has(n));
  assert.deepEqual(afterDirs, []);
  const args = fake.lastArgs();
  assert.equal(args[0], '--json');
  assert.equal(args[1], 'op');
  assert.equal(existsSync(args[2]), false, 'temp netlist file removed');
  assert.deepEqual(result, {
    ok: true,
    command: 'op',
    nodes: { AD: 0.4852892, P1: 1.2 },
    notes: ['not used, check the spelling: .model DX: CJOO'],
  });
});

test('acSweep supports explicit frequencies and --sweep dec|lin specs', async () => {
  const freqs = logFreqs(1, 10_000, 40);
  const fake = fakeSpice({ stdout: { command: 'ac', node: 'out', points: rcPoints(freqs) } });

  const explicit = await acSweep(RC_NETLIST, 'out', [50, 1000], { program: fake.program });
  assert.equal(explicit.ok, true);
  assert.deepEqual(fake.lastArgs().slice(0, 2), ['--json', 'ac']);
  assert.deepEqual(fake.lastArgs().slice(3), ['out', '50', '1000']);
  assert.ok(Math.abs(explicit.bode.high_3db_hz / RC_FC - 1) < 0.001, `got ${explicit.bode.high_3db_hz}`);

  const dec = await acSweep(RC_NETLIST, 'out', { kind: 'dec', start_hz: 10, stop_hz: 10_000, points: 40 }, { program: fake.program });
  assert.equal(dec.ok, true);
  assert.deepEqual(fake.lastArgs().slice(3), ['out', '--sweep', 'dec', '10', '10000', '40']);

  const lin = await acSweep(RC_NETLIST, 'out', { kind: 'lin', start_hz: 10, stop_hz: 100, points: 10 }, { program: fake.program });
  assert.equal(lin.ok, true);
  assert.deepEqual(fake.lastArgs().slice(3), ['out', '--sweep', 'lin', '10', '100', '10']);
});

test('partSensitivity handles dc and numeric frequencies', async () => {
  const fakeDc = fakeSpice({
    stdout: {
      command: 'parts',
      node: 'out',
      frequency: 'dc',
      base_value: 2.5,
      sensitivities: [{ part: 'R1', delta_pct: -0.5 }, { part: 'R2', delta_pct: 0.5 }],
    },
  });
  const dc = await partSensitivity(RC_NETLIST, 'out', 'dc', { program: fakeDc.program });
  assert.deepEqual(fakeDc.lastArgs().slice(3), ['out', 'dc']);
  assert.equal(dc.ok, true);
  assert.equal(dc.frequency, 'dc');
  assert.equal(dc.base_value, 2.5);
  assert.deepEqual(dc.sensitivities[0], { part: 'R1', delta_pct: -0.5 });

  const fakeAc = fakeSpice({
    stdout: {
      command: 'parts',
      node: 'AD',
      frequency: 50,
      base_value: 0.3541156,
      sensitivities: [{ part: 'CA', delta_pct: 0.9944 }],
    },
  });
  const ac = await partSensitivity(RC_NETLIST, 'AD', 50, { program: fakeAc.program });
  assert.deepEqual(fakeAc.lastArgs().slice(3), ['AD', '50']);
  assert.equal(ac.ok, true);
  assert.equal(ac.frequency, 50);
  assert.equal(ac.sensitivities[0].part, 'CA');
});

test('transientSummary invokes --json run and returns min/max/last per node', async () => {
  const fake = fakeSpice({
    stdout: {
      command: 'run',
      step: 1e-6,
      stop: 1e-3,
      nodes: { out: { min: 0, max: 2.5, last: 2.499 } },
    },
  });
  const res = await transientSummary(RC_NETLIST, 1e-6, 1e-3, ['out'], { program: fake.program });
  assert.deepEqual(fake.lastArgs().slice(0, 2), ['--json', 'run']);
  assert.deepEqual(fake.lastArgs().slice(3), ['0.000001', '0.001', 'out']);
  assert.deepEqual(res, {
    ok: true,
    command: 'run',
    step: 1e-6,
    stop: 1e-3,
    nodes: { out: { min: 0, max: 2.5, last: 2.499 } },
  });
});

test('bodeSummary computes low-pass, high-pass, band-pass, and degenerate responses', () => {
  const lp = bodeSummary(rcPoints(logFreqs(1, 100_000, 40)).reverse());
  assert.ok(Math.abs(lp.dc_gain - 1) < 1e-3);
  assert.ok(Math.abs(lp.passband_gain - 1) < 1e-3);
  assert.equal(lp.low_3db_hz, null);
  assert.ok(Math.abs(lp.high_3db_hz / RC_FC - 1) < 0.001);
  assert.equal(lp.bandwidth_3db_hz, lp.high_3db_hz);

  const hpPoints = logFreqs(1, 100_000, 40).map((hz) => {
    const x = hz / RC_FC;
    const mag = x / Math.hypot(1, x);
    return { hz, mag, db: 20 * Math.log10(mag), phase_deg: 0 };
  });
  const hp = bodeSummary(hpPoints);
  assert.ok(Math.abs(hp.low_3db_hz / RC_FC - 1) < 0.001);
  assert.equal(hp.high_3db_hz, null);
  assert.equal(hp.bandwidth_3db_hz, null);

  const bpPoints = logFreqs(10, 100_000, 50).map((hz) => {
    const f0 = 1000;
    const q = 5;
    const x = q * (hz / f0 - f0 / hz);
    const mag = 1 / Math.hypot(1, x);
    return { hz, mag, db: 20 * Math.log10(mag), phase_deg: 0 };
  });
  const bp = bodeSummary(bpPoints);
  assert.ok(Math.abs(bp.peak_hz / 1000 - 1) < 0.05);
  assert.ok(Math.abs(bp.bandwidth_3db_hz / 200 - 1) < 0.02, `got bw=${bp.bandwidth_3db_hz}`);
  assert.ok(bp.low_3db_hz < bp.peak_hz && bp.high_3db_hz > bp.peak_hz);

  assert.deepEqual(bodeSummary([]), {
    dc_gain: null,
    dc_db: null,
    passband_gain: null,
    passband_db: null,
    peak_hz: null,
    low_3db_hz: null,
    high_3db_hz: null,
    bandwidth_3db_hz: null,
  });
  const zero = bodeSummary([{ hz: 10, mag: 0, db: null, phase_deg: 0 }]);
  assert.equal(zero.dc_gain, 0);
  assert.equal(zero.dc_db, null);
  assert.equal(zero.bandwidth_3db_hz, null);
});

test('missing, failing, malformed, mismatched, and timed-out binaries return notChecked instead of passing', async () => {
  const missing = await operatingPoint(RC_NETLIST, { program: '/nowhere/labwired-spice' });
  assert.equal(missing.ok, false);
  assert.equal(missing.notChecked.check, 'spice');
  assert.equal(missing.notChecked.important, false);
  assert.match(missing.notChecked.why, /not found/i);

  const failed = await operatingPoint(RC_NETLIST, { program: fakeSpice({ exit: 2, stderr: "the circuit has no node 'foo'\n" }).program });
  assert.equal(failed.ok, false);
  assert.match(failed.notChecked.why, /no node 'foo'/);

  const badJson = await operatingPoint(RC_NETLIST, { program: fakeSpice({ stdout: 'not json' }).program });
  assert.equal(badJson.ok, false);
  assert.match(badJson.notChecked.why, /could not be read/i);

  const wrongCmd = await operatingPoint(RC_NETLIST, { program: fakeSpice({ stdout: { command: 'ac', points: [] } }).program });
  assert.equal(wrongCmd.ok, false);
  assert.match(wrongCmd.notChecked.why, /unexpected/i);

  const slow = await operatingPoint(RC_NETLIST, { program: fakeSpice({ wait: 5000, stdout: { command: 'op', nodes: {} } }).program, seconds: 0.2 });
  assert.equal(slow.ok, false);
  assert.match(slow.notChecked.why, /longer than/i);

  const badNode = await acSweep(RC_NETLIST, '--json', [50], { program: fakeSpice({ stdout: {} }).program });
  assert.equal(badNode.ok, false);
  assert.match(badNode.notChecked.why, /node/i);

  const badSweep = await acSweep(RC_NETLIST, 'out', { kind: 'bad', start_hz: 10, stop_hz: 100, points: 5 }, { program: fakeSpice({ stdout: {} }).program });
  assert.equal(badSweep.ok, false);
  assert.match(badSweep.notChecked.why, /sweep/i);
});

test('arguments with shell metacharacters are passed verbatim without a shell', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'spice-inj-'));
  made.push(folder);
  const marker = join(folder, 'pwned');
  const fake = fakeSpice({ stdout: { command: 'ac', node: `$(touch ${marker})`, points: [] } });
  const res = await acSweep(RC_NETLIST, `$(touch ${marker})`, [50], { program: fake.program });
  assert.equal(res.ok, true);
  assert.equal(existsSync(marker), false);
  assert.equal(fake.lastArgs()[3], `$(touch ${marker})`);
});

const REAL = process.env.LABWIRED_SPICE;
test('real labwired-spice binary matches RC filter corner and mains-sensor sensitivities', { skip: !REAL && 'LABWIRED_SPICE is not set' }, async () => {
  const mains = readFileSync(here('../../crates/spice/tests/fixtures/boards/mains-sensor.cir'), 'utf8');
  const op = await operatingPoint(mains, { program: REAL });
  assert.equal(op.ok, true);
  assert.ok(Math.abs(op.nodes.AD / 0.4852892 - 1) < 1e-4);

  const ac = await acSweep(RC_NETLIST, 'out', { kind: 'dec', start_hz: 1, stop_hz: 10_000, points: 40 }, { program: REAL });
  assert.equal(ac.ok, true);
  assert.ok(Math.abs(ac.bode.high_3db_hz / RC_FC - 1) < 0.001);

  const sens = await partSensitivity(mains, 'AD', 50, { program: REAL });
  assert.equal(sens.ok, true);
  assert.deepEqual(sens.sensitivities.slice(0, 4).map((s) => s.part), ['CA', 'C2A', 'RF', 'RFB']);
});
