#!/usr/bin/env node
// boardscan BOARD [--firmware FILE] [--settings FILE] [--report FOLDER]: looks for faults in a KiCad board.
// Exit codes: 0 no fault found, 1 faults found, 2 something important was not checked, or the command could not run.
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { runDiff } from './diff.js';
import { textOf } from './result.js';
import { boardIn, clear, scan } from './scan.js';

const USE = 'Use: boardscan BOARD [--firmware FILE] [--settings FILE] [--report FOLDER]\n     boardscan diff OLD NEW [--json] [--old-report FILE] [--new-report FILE]\nBOARD is a .kicad_pcb file, or the folder of a KiCad project.';
async function main() {
  if (process.argv[2] === 'diff') return runDiff(process.argv.slice(3));
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { firmware: { type: 'string' }, settings: { type: 'string' }, report: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
  if (values.help) { process.stdout.write(`${USE}\n`); return 0; }
  if (positionals.length !== 1) throw new Error(`Name one board.\n${USE}`);
  if (values.report) clear(values.report);
  const board = boardIn(positionals[0]);
  if (values.firmware && !existsSync(values.firmware)) throw new Error(`There is no program ${values.firmware}.`);
  const kicad = { program: process.env.KICAD_CLI || undefined, seconds: Number(process.env.BOARDSCAN_SECONDS) || undefined };
  const result = await scan(board, { ...values, folder: process.env.BOARDSCAN_FOLDER || undefined, kicad });
  process.stdout.write(`${textOf(result)}\n`);
  return result.exit_code;
}

// the engine writes notes to the console, and the answer is the only thing that belongs there
for (const kind of ['log', 'info', 'debug', 'warn']) console[kind] = () => {};
main().then((code) => { process.exitCode = code; }, (error) => {
  process.stderr.write(`boardscan could not check the board, so this is no answer about it. ${error.message}\n`);
  process.exitCode = 2; // a crash must never look like 0 or 1
});
