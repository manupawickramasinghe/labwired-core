// Tests for F52: recorded firmware test schema, runner, SessionRecorder, and CLI exit codes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  EXIT_CODES,
  SessionRecorder,
  formatTestReport,
  inferExitCode,
  runRecordedTest,
  validateTestSpec,
} from '../src/test-runner.js';

const CLI = fileURLToPath(new URL('../boards/test.js', import.meta.url));

function makeMockSession(overrides = {}) {
  const events = [];
  let ms = 0;
  let serialText = '';
  const state = {
    project: { unpowered: [] },
    voltages: { '3V3': 3.3, MID: 2.2 },
    missing: {},
    pins: [{ pin: 'GPIO8', level: 'high' }, { pin: 'GPIO9', level: 'low' }],
    heat: [{ ref: 'R1', watts: [0.001, 0.0012], celsius: [28, 30], atLeast: false }],
    warnings: [],
    onRun: null,
    ...overrides,
  };
  return {
    events,
    get project() { return state.project; },
    get ms() { return ms; },
    get pins() { return state.pins; },
    get warnings() { return state.warnings; },
    open(args) {
      events.push(['open', args]);
      if (state.openError) throw new Error(state.openError);
      state.project = state.project ?? { unpowered: [] };
    },
    async run(delta, until) {
      events.push(['run', delta]);
      const step = Math.min(delta, 5);
      let done = 0;
      while (done < delta) {
        const chunk = Math.min(step, delta - done);
        ms += chunk;
        done += chunk;
        if (state.onRun) {
          const added = state.onRun(ms);
          if (added) serialText += added;
        }
        if (until && until()) break;
      }
      return done;
    },
    async press(control, holdMs) {
      events.push(['press', control, holdMs]);
      ms += holdMs;
      return holdMs;
    },
    switch(control, on) {
      events.push(['switch', control, on]);
    },
    setSensor(id, channel, value) {
      events.push(['setSensor', id, channel, value]);
    },
    serial(since = 0) {
      return { text: serialText.slice(since), next: serialText.length, missed: 0 };
    },
    nodeOf(name) {
      if (!(name in state.voltages)) throw new Error(`There is no node "${name}".`);
      return name;
    },
    missingAt(node) {
      return state.missing[node] ?? [];
    },
    measure({ red }) {
      if (!(red in state.voltages)) throw new Error(`There is no node "${red}".`);
      return state.voltages[red];
    },
    extreme({ red }) {
      const v = state.voltages[red];
      if (v === undefined) throw new Error(`There is no node "${red}".`);
      return { value: v, at_ms: ms, coil: null, brief: false, early: false };
    },
    heat() {
      return state.heat;
    },
    pushSerial(t) { serialText += t; },
  };
}

test('validateTestSpec accepts valid specs and rejects malformed or unsupported entries', () => {
  const valid = validateTestSpec({
    version: 1,
    name: 'smoke',
    board: 'board.kicad_pcb',
    firmware: 'fw.elf',
    steps: [
      { type: 'run', ms: 10 },
      { type: 'press', control: 'SW1', ms: 50 },
      { type: 'release', control: 'SW1' },
      { type: 'set_control', control: 'PWR', on: true },
      { type: 'set_sensor', id: 'U2', channel: 'temperature', value: 27.5 },
      { type: 'wait_output', text: 'ready', timeout_ms: 500 },
      { type: 'assert', kind: 'net_voltage', net: 'MID', approx_v: 2.2, tol_v: 0.05 },
      { type: 'assert', kind: 'pin_state', pin: 'GPIO8', state: 'high' },
      { type: 'assert', kind: 'console_regex', pattern: 'ready\\s+ok' },
      { type: 'assert', kind: 'part_power', ref: 'R1', max_w: 0.1 },
      { type: 'assert', kind: 'part_temp', ref: 'R1', max_c: 80 },
      { type: 'assert', kind: 'find_problems', max_findings: 0 },
    ],
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.errors, []);

  assert.equal(validateTestSpec(null).ok, false);
  assert.equal(validateTestSpec({ version: 99, steps: [{ type: 'run', ms: 5 }] }).ok, false);
  assert.equal(validateTestSpec({ steps: [] }).ok, false);
  assert.equal(validateTestSpec({ board: 'a.kicad_pcb', circuit: 'b.cir', steps: [{ type: 'run', ms: 1 }] }).ok, false);
  assert.equal(validateTestSpec({ steps: [{ type: 'teleport' }] }).ok, false);
  assert.equal(validateTestSpec({ steps: [{ type: 'assert', kind: 'magic' }] }).ok, false);
  assert.equal(validateTestSpec({ steps: [{ type: 'assert', kind: 'net_voltage', net: 'MID', min_v: 3, max_v: 1 }] }).ok, false);
  assert.equal(validateTestSpec({ steps: [{ type: 'assert', kind: 'console_regex', pattern: '[unclosed' }] }).ok, false);
});

test('runRecordedTest passes all supported steps and assertions with exit code 0', async () => {
  const session = makeMockSession({
    onRun: (ms) => (ms === 15 ? 'boot ok: v1.0\n' : ''),
  });
  const result = await runRecordedTest({
    version: 1,
    name: 'full pass',
    steps: [
      { type: 'set_control', control: 'EN', on: true },
      { type: 'set_sensor', id: 'U2', channel: 'temperature', value: 25 },
      { type: 'press', control: 'BTN', ms: 5 },
      { type: 'release', control: 'BTN' },
      { type: 'wait_output', regex: 'boot ok', timeout_ms: 50 },
      { type: 'assert', kind: 'net_voltage', net: 'MID', approx_v: 2.2, tol_v: 0.05 },
      { type: 'assert', kind: 'net_voltage', net: '3V3', min_v: 3.2, max_v: 3.4 },
      { type: 'assert', kind: 'pin_state', pin: 'GPIO8', state: 'high' },
      { type: 'assert', kind: 'console_regex', pattern: 'v\\d+\\.\\d+' },
      { type: 'assert', kind: 'part_power', ref: 'R1', min_w: 0.0005, max_w: 0.005 },
      { type: 'assert', kind: 'part_temp', ref: 'R1', max_c: 50 },
      { type: 'assert', kind: 'find_problems', max_findings: 0 },
    ],
  }, session, {
    findProblems: () => ({ findings: [], checks: [{ check: 'led', found: 0, not_checked: [] }] }),
  });

  assert.equal(result.verdict, 'pass');
  assert.equal(result.exit_code, EXIT_CODES.PASS);
  assert.equal(result.counts.fail, 0);
  assert.equal(result.counts.not_checked, 0);
  assert.equal(result.counts.pass, 8);
  assert.match(formatTestReport(result), /^PASS \(exit 0\): full pass/);
});

test('runRecordedTest returns exit code 1 on assertion failure and chip warnings', async () => {
  const session = makeMockSession({ voltages: { MID: 1.1 } });
  const fail = await runRecordedTest({
    version: 1,
    name: 'bad divider',
    steps: [
      { type: 'run', ms: 5 },
      { type: 'assert', kind: 'net_voltage', net: 'MID', approx_v: 2.2, tol_v: 0.05 },
    ],
  }, session);
  assert.equal(fail.verdict, 'fail');
  assert.equal(fail.exit_code, EXIT_CODES.FAIL);

  const warned = makeMockSession({ warnings: ['5 V on GPIO8'] });
  const safety = await runRecordedTest({
    version: 1,
    steps: [{ type: 'assert', kind: 'pin_state', pin: 'GPIO8', state: 'high' }],
  }, warned);
  assert.equal(safety.verdict, 'fail');
  assert.equal(safety.exit_code, EXIT_CODES.FAIL);
});

test('runRecordedTest returns exit code 2 for missing board/net/firmware/unmodeled/unsupported/empty assertions', async () => {
  assert.equal(inferExitCode('pass'), 0);
  assert.equal(inferExitCode('fail'), 1);
  assert.equal(inferExitCode('not checked'), 2);
  assert.equal(inferExitCode('unknown'), 2);

  // Missing board / open failure -> exit 2
  const openFail = await runRecordedTest({
    version: 1,
    board: 'missing.kicad_pcb',
    steps: [{ type: 'assert', kind: 'net_voltage', net: 'MID', approx_v: 2.2 }],
  }, makeMockSession({ openError: 'There is no file "missing.kicad_pcb"' }));
  assert.equal(openFail.verdict, 'not checked');
  assert.equal(openFail.exit_code, EXIT_CODES.NOT_CHECKED);

  // Missing net -> exit 2
  const missingNet = await runRecordedTest({
    version: 1,
    steps: [{ type: 'assert', kind: 'net_voltage', net: 'NO_SUCH_NET', min_v: 0 }],
  }, makeMockSession());
  assert.equal(missingNet.verdict, 'not checked');
  assert.equal(missingNet.exit_code, EXIT_CODES.NOT_CHECKED);

  // Unmodeled part on measured net -> exit 2
  const unmodeled = await runRecordedTest({
    version: 1,
    steps: [{ type: 'assert', kind: 'net_voltage', net: 'MID', approx_v: 2.2 }],
  }, makeMockSession({ missing: { MID: ['U9'] } }));
  assert.equal(unmodeled.verdict, 'not checked');
  assert.equal(unmodeled.exit_code, EXIT_CODES.NOT_CHECKED);

  // Invalid / unsupported assertion -> exit 2
  const unsupported = await runRecordedTest({
    version: 1,
    steps: [{ type: 'assert', kind: 'bogus_kind' }],
  }, makeMockSession());
  assert.equal(unsupported.verdict, 'not checked');
  assert.equal(unsupported.exit_code, EXIT_CODES.NOT_CHECKED);

  // Only non-assertion steps never pass -> exit 2
  const noAssert = await runRecordedTest({
    version: 1,
    steps: [{ type: 'run', ms: 5 }],
  }, makeMockSession());
  assert.equal(noAssert.verdict, 'not checked');
  assert.equal(noAssert.exit_code, EXIT_CODES.NOT_CHECKED);
});

test('SessionRecorder round-trips to valid JSON and back', () => {
  const rec = new SessionRecorder({ name: 'divider check', board: 'board.kicad_pcb', firmware: 'fw.elf' });
  rec.recordRun(20)
    .recordControl('PWR', true)
    .recordPress('SW1', 50)
    .recordRelease('SW1')
    .recordSensor('U2', 'temperature', 30)
    .recordWaitOutput('ready', 500)
    .recordVoltage('MID', 2.2, { tol_v: 0.05 })
    .recordPinState('GPIO8', 'high')
    .recordConsoleRegex('LED ON')
    .recordPartPower('R1', { max_w: 0.25 })
    .recordPartTemp('R1', { max_c: 85 })
    .recordFindProblems({ max_findings: 0 });

  const json = rec.toJSON();
  const { recorder: restored, validation } = SessionRecorder.fromJSON(json);
  assert.equal(validation.ok, true);
  assert.deepEqual(restored.toSpec(), rec.toSpec());
  assert.equal(restored.steps.length, 12);
});

test('CLI boards/test.js returns exit code 2 with --json on missing file, bad JSON, or invalid spec', () => {
  const dir = mkdtempSync(join(tmpdir(), 'labwired-test-cli-'));
  try {
    const missing = spawnSync(process.execPath, [CLI, join(dir, 'nope.test.json'), '--json'], { encoding: 'utf8' });
    assert.equal(missing.status, 2);
    assert.equal(JSON.parse(missing.stdout).exit_code, 2);

    const badJson = join(dir, 'bad.test.json');
    writeFileSync(badJson, '{not json');
    const rBad = spawnSync(process.execPath, [CLI, badJson, '--json'], { encoding: 'utf8' });
    assert.equal(rBad.status, 2);
    assert.equal(JSON.parse(rBad.stdout).verdict, 'not checked');

    const badSpec = join(dir, 'invalid.test.json');
    writeFileSync(badSpec, JSON.stringify({ version: 1, steps: [{ type: 'assert', kind: 'nope' }] }));
    const rSpec = spawnSync(process.execPath, [CLI, badSpec, '--json'], { encoding: 'utf8' });
    assert.equal(rSpec.status, 2);
    assert.equal(JSON.parse(rSpec.stdout).verdict, 'not checked');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
