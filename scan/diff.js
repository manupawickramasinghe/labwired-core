// CLI wrapper for comparing two KiCad board revisions (F51).
// Used by `boardscan diff OLD NEW [--json] [--old-report FILE] [--new-report FILE]`.
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { diffBoards, formatBoardDiff } from '../viewer/src/board-diff.js';
import { boardIn } from './scan.js';

const readReportFindings = (file) => {
  if (!file) return undefined;
  if (!existsSync(file)) throw new Error(`There is no report file ${file}.`);
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  return Array.isArray(parsed) ? parsed : (parsed.findings ?? []);
};

/** Compare two .kicad_pcb files or KiCad project folders. */
export function compareBoards(oldPath, newPath, { oldReport, newReport, moveToleranceMm } = {}) {
  const oldFile = boardIn(oldPath);
  const newFile = boardIn(newPath);
  const oldText = readFileSync(oldFile, 'utf8');
  const newText = readFileSync(newFile, 'utf8');
  const oldFindings = readReportFindings(oldReport);
  const newFindings = readReportFindings(newReport);
  const diff = diffBoards(oldText, newText, { oldFindings, newFindings, moveToleranceMm });
  return {
    tool: 'boardscan-diff',
    old_board: basename(oldFile),
    new_board: basename(newFile),
    ...diff,
  };
}

export const diffText = (result) => formatBoardDiff(result, { oldLabel: result.old_board, newLabel: result.new_board });

const USE = 'Use: boardscan diff OLD NEW [--json] [--old-report FILE] [--new-report FILE]\nOLD and NEW are .kicad_pcb files or KiCad project folders.';

export function runDiff(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      json: { type: 'boolean' },
      'old-report': { type: 'string' },
      'new-report': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(`${USE}\n`);
    return 0;
  }
  if (positionals.length !== 2) throw new Error(`Name two boards to compare.\n${USE}`);
  const result = compareBoards(positionals[0], positionals[1], {
    oldReport: values['old-report'],
    newReport: values['new-report'],
  });
  process.stdout.write(values.json ? `${JSON.stringify(result, null, 2)}\n` : `${diffText(result)}\n`);
  return result.findings?.new?.some((f) => f.result === 'fail') ? 1 : 0;
}
