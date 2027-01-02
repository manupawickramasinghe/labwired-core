#!/usr/bin/env node
// CLI runner for recorded firmware tests (<board>.test.json).
// Exit codes: 0 = pass, 1 = fail, 2 = not checked / error.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Session } from '../mcp/session.js';
import { findProblems } from '../mcp/problems.js';
import { boardUnder } from '../mcp/results.js';
import { EXIT_CODES, formatTestReport, runRecordedTest, validateTestSpec } from '../src/test-runner.js';

function parseArgs(argv) {
  let file = null;
  let root = null;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') json = true;
    else if (arg === '--root') root = argv[++i];
    else if (!arg.startsWith('-') && !file) file = arg;
    else return { error: `Unknown argument: ${arg}` };
  }
  if (!file) return { error: 'Usage: node boards/test.js <file>.test.json [--root FOLDER] [--json]' };
  return { file, root, json };
}

function emit(payload, json) {
  if (json) process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  else process.stdout.write(`${formatTestReport(payload)}\n`);
}

function failNotChecked(message, json, name = 'recorded test') {
  emit({
    name,
    verdict: 'not checked',
    exit_code: EXIT_CODES.NOT_CHECKED,
    counts: { pass: 0, fail: 0, not_checked: 1, total: 0 },
    chip_ms: 0,
    steps: [],
    warnings: [],
    errors: [message],
    not_proof: 'A simulation. It does not show that a real board works, or that it is safe on mains.',
  }, json);
  process.exit(EXIT_CODES.NOT_CHECKED);
}

const args = parseArgs(process.argv.slice(2));
if (args.error) {
  failNotChecked(args.error, args.json);
}

const testPath = resolve(args.file);
if (!existsSync(testPath)) {
  failNotChecked(`Test file not found: ${args.file}`, args.json);
}

let spec;
try {
  spec = JSON.parse(readFileSync(testPath, 'utf8'));
} catch (err) {
  failNotChecked(`Invalid JSON in ${args.file}: ${err.message}`, args.json);
}

const validation = validateTestSpec(spec);
if (!validation.ok) {
  emit({
    name: spec?.name ?? args.file,
    verdict: 'not checked',
    exit_code: EXIT_CODES.NOT_CHECKED,
    counts: { pass: 0, fail: 0, not_checked: 1, total: 0 },
    chip_ms: 0,
    steps: [],
    warnings: [],
    errors: validation.errors,
    not_proof: 'A simulation. It does not show that a real board works, or that it is safe on mains.',
  }, args.json);
  process.exit(EXIT_CODES.NOT_CHECKED);
}

const wasm = new URL('../public/engine/labwired_wasm_bg.wasm', import.meta.url);
if (!existsSync(wasm)) {
  failNotChecked('The simulator engine is not built yet. Run viewer/build-engine.sh.', args.json, spec?.name ?? args.file);
}

const rootDir = resolve(args.root ?? dirname(testPath));
if (!existsSync(rootDir)) {
  failNotChecked(`Root folder does not exist: ${rootDir}`, args.json, spec?.name ?? args.file);
}

const { WasmSimulator, initSync } = await import('../public/engine/labwired_wasm.js');
initSync({ module: readFileSync(wasm) });
const session = new Session(WasmSimulator, rootDir);
const result = await runRecordedTest(spec, session, { findProblems, boardUnder });
emit(result, args.json);
process.exit(result.exit_code);
