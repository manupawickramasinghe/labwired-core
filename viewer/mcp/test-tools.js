// MCP tools for recorded firmware tests (`run_board_test`, `export_board_test`).
import { readInside, Session } from './session.js';
import { findProblems } from './problems.js';
import { boardUnder } from './results.js';
import { SessionRecorder, formatTestReport, runRecordedTest, validateTestSpec } from '../src/test-runner.js';

const LOOKS = { readOnlyHint: true, openWorldHint: false };
const RUNS = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

const text = (description, more) => ({ type: 'string', description, ...more });
const flag = (description) => ({ type: 'boolean', description });
const schema = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const answer = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const WORDS = { type: 'array', items: { type: 'string' } };
const say = (lines, structuredContent) => ({ text: lines.filter(Boolean).join('\n'), structuredContent });

/** Returns `[run_board_test, export_board_test]` MCP tools bound to `session`. */
export const testToolsFor = (session) => [
  {
    name: 'run_board_test',
    title: 'Run a recorded board test',
    description: 'Runs a <board>.test.json recorded firmware test from a file path (relative to --root) or inline spec object. Returns strict verdict ("pass", "fail", or "not checked") and exit_code (0, 1, or 2). Missing boards, nets, firmware, or unsupported assertions never pass.',
    inputSchema: schema({
      path: text('Path to a .test.json file inside the allowed folder'),
      spec: { type: 'object', description: 'Inline recorded test specification object, instead of a file path' },
      use_open: flag('true: run steps against the currently open project instead of opening a fresh session'),
    }),
    outputSchema: answer({
      name: text('Test name'),
      verdict: { type: 'string', enum: ['pass', 'fail', 'not checked'], description: 'Strict outcome' },
      exit_code: { type: 'integer', description: '0 pass, 1 fail, 2 not checked / error' },
      counts: answer({
        pass: { type: 'integer' },
        fail: { type: 'integer' },
        not_checked: { type: 'integer' },
        total: { type: 'integer' },
      }),
      chip_ms: { type: 'number' },
      steps: { type: 'array', items: { type: 'object' } },
      warnings: WORDS,
      errors: WORDS,
      not_proof: text('Simulation disclaimer'),
    }),
    annotations: RUNS,
    free: true,
    example: { path: 'board.test.json' },
    handler: async ({ path, spec: inlineSpec, use_open: useOpen = false }) => {
      let spec = inlineSpec;
      if (path !== undefined) {
        if (spec !== undefined) throw new Error('run_board_test: give either "path" or "spec", not both.');
        if (!/\.json$/i.test(path)) throw new Error('run_board_test reads .test.json / .json files.');
        const raw = readInside(session.root, path).toString('utf8');
        try {
          spec = JSON.parse(raw);
        } catch (err) {
          throw new Error(`Invalid JSON in "${path}": ${err.message}`);
        }
      }
      if (!spec) throw new Error('run_board_test: give "path" of a .test.json file or an inline "spec" object.');
      const targetSession = useOpen
        ? session
        : (spec.board || spec.circuit || spec.example) && session.WasmSimulator
          ? new Session(session.WasmSimulator, session.root)
          : session;
      const alreadyOpen = Boolean(useOpen || !(spec.board || spec.circuit || spec.example));
      const result = await runRecordedTest(spec, targetSession, {
        findProblems,
        boardUnder,
        alreadyOpen,
      });
      return { text: formatTestReport(result), structuredContent: result };
    },
  },
  {
    name: 'export_board_test',
    title: 'Export a recorded test JSON',
    description: 'Builds a reproducible <board>.test.json specification from the currently open project and optional steps/snapshot assertions (pin states, net voltages, find_problems). Does not write to disk.',
    inputSchema: schema({
      name: text('Human-readable name for the test'),
      include_pins: flag('true: snapshot current connected/driven pin states as assertions'),
      include_nets: { type: 'array', items: { type: 'string' }, description: 'Net or node names to snapshot as net_voltage assertions' },
      tol_v: { type: 'number', description: 'Voltage tolerance in V for snapshotted nets (default 0.05)', minimum: 0 },
      include_find_problems: flag('true: append a find_problems assertion'),
      steps: { type: 'array', items: { type: 'object' }, description: 'Optional extra steps to prepend before snapshot assertions' },
    }),
    outputSchema: answer({
      file_name: text('Suggested <board>.test.json file name'),
      spec: { type: 'object', description: 'Validated test specification object' },
      json: text('Formatted JSON text'),
      valid: flag('true if the generated spec passes validateTestSpec'),
    }),
    annotations: LOOKS,
    example: { name: 'smoke test', include_pins: true },
    handler: ({ name, include_pins: includePins = false, include_nets: includeNets = [], tol_v: tolV = 0.05, include_find_problems: includeFindProblems = false, steps = [] }) => {
      const src = session.project?.openSource ?? {};
      const baseName = String(session.project?.name ?? 'board').replace(/\.[^.]+$/, '').split('/').pop() || 'board';
      const recorder = new SessionRecorder({
        name: name ?? `${baseName} test`,
        ...(src.example ? { example: src.example } : {}),
        ...(src.board ? { board: src.board } : {}),
        ...(src.circuit ? { circuit: src.circuit } : {}),
        ...(src.firmware && !src.example ? { firmware: src.firmware } : {}),
        ...(src.add ? { add: src.add } : {}),
      });
      for (const s of steps) {
        if (!s || typeof s !== 'object') continue;
        if (s.type === 'assert') recorder.recordAssertion(s);
        else if (s.type === 'run') recorder.recordRun(s.ms ?? 0);
        else if (s.type === 'press') recorder.recordPress(s.control, s.ms);
        else if (s.type === 'release') recorder.recordRelease(s.control);
        else if (s.type === 'set_control') recorder.recordControl(s.control, s.on);
        else if (s.type === 'set_sensor') recorder.recordSensor(s.id, s.channel, s.value);
        else if (s.type === 'wait_output') recorder.recordWaitOutput(s, s.timeout_ms ?? 1000);
      }
      if (session.ms > 0 && !steps.length) {
        recorder.recordRun(Number(session.ms.toFixed(3)));
      }
      for (const net of includeNets) {
        const v = session.measure({ red: net, mode: 'dc' });
        if (typeof v === 'number' && Number.isFinite(v)) recorder.recordVoltage(net, v, { tol_v: tolV });
      }
      if (includePins) {
        for (const p of session.pins ?? []) {
          recorder.recordPinState(p.pin, p.level);
        }
      }
      if (includeFindProblems) {
        recorder.recordFindProblems();
      }
      const spec = recorder.toSpec();
      const checked = validateTestSpec(spec);
      const file_name = `${baseName}.test.json`;
      const json = `${JSON.stringify(spec, null, 2)}\n`;
      return say([
        `Exported ${spec.steps.length} step(s) for ${file_name}${checked.ok ? '' : ` (validation issues: ${checked.errors.join('; ')})`}.`,
      ], { file_name, spec, json, valid: checked.ok });
    },
  },
];
