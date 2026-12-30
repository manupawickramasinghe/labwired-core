#!/usr/bin/env node
// boardscan BOARD [--firmware FILE] [--settings FILE] [--report FOLDER]: looks for faults in a KiCad board.
// Exit codes: 0 no fault found, 1 faults found, 2 something important was not checked, or the command could not run.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { circuitChecks } from './circuit.js';
import { readBoard } from '../viewer/src/kicad.js';
import { readShape } from '../viewer/src/kicad-shape.js';
import { kicadChecks, picture3d } from './kicad.js';
import { limitChecks } from './limits.js';
import { loadChecks } from './loads.js';
import { markedPads } from './parts.js';
import { protectionChecks } from './protection.js';
import { reportOf } from './report.js';
import { resultOf, sarifOf, textOf, together } from './result.js';
import { readSettings } from './settings.js';

const USE = 'Use: boardscan BOARD [--firmware FILE] [--settings FILE] [--report FOLDER]\nBOARD is a .kicad_pcb file, or the folder of a KiCad project.';
const REPORTS = ['report.json', 'report.sarif', 'report.html'];
const PICTURES = ['3d', 'heat', 'current', 'current-bottom'].map((name) => `images/${name}.png`); // see loads.js

/** The one board in a folder */
function boardIn(path) {
  if (!existsSync(path)) throw new Error(`There is no ${path}.`);
  if (!statSync(path).isDirectory()) {
    if (!path.endsWith('.kicad_pcb')) throw new Error(`${path} is not a .kicad_pcb file.`);
    return resolve(path);
  }
  const boards = readdirSync(path).filter((f) => f.endsWith('.kicad_pcb') && !/^_autosave-/.test(f));
  if (boards.length !== 1) throw new Error(boards.length ? `There are several boards in ${path}. Name one: ${boards.join(', ')}.` : `There is no .kicad_pcb file in ${path}.`);
  return resolve(path, boards[0]);
}

/** Finds the line of a part or an item of KiCad in a file, for SARIF */
function linesOf(folder) {
  const texts = new Map();
  const textOfFile = (name) => { if (!texts.has(name)) texts.set(name, readFileSync(join(folder, name), 'utf8')); return texts.get(name); };
  return (name, { uuid, ref }) => {
    const text = textOfFile(name);
    const at = uuid ? text.indexOf(uuid) : text.indexOf(`(property "Reference" "${ref}"`);
    return at === -1 ? null : text.slice(0, at).split('\n').length;
  };
}

/** A board that cannot be read is not checked, whatever the reason */
const attempt = async (names, check) => {
  try { return await check(); } catch (error) { return { findings: [], notChecked: names.map((name) => ({ check: name, why: `the board could not be read for this: ${error.message}`, important: true })), assumptions: [] }; }
};

function protectionOf(text, mains) {
  const read = readBoard(text);
  const nets = new Set(read.parts.flatMap((p) => p.pads.map((pad) => pad.net)));
  const wrong = mains.filter((net) => !nets.has(net));
  const found = protectionChecks(read, { mains, marks: markedPads(text) });
  if (wrong.length) found.notChecked.push({ check: 'settings/mains', why: `there is no net ${wrong.join(', ')} on this board`, important: true });
  return found;
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { firmware: { type: 'string' }, settings: { type: 'string' }, report: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
  if (values.help) { process.stdout.write(`${USE}\n`); return 0; }
  if (positionals.length !== 1) throw new Error(`Name one board.\n${USE}`);
  // an old report must not be taken for the answer of this run
  if (values.report) { mkdirSync(values.report, { recursive: true }); for (const name of [...REPORTS, ...PICTURES]) rmSync(join(values.report, name), { force: true }); }
  const board = boardIn(positionals[0]);
  if (values.firmware && !existsSync(values.firmware)) throw new Error(`There is no program ${values.firmware}.`);
  const own = values.settings ?? join(dirname(board), 'boardscan.yaml');
  if (values.settings && !existsSync(own)) throw new Error(`There is no settings file ${own}.`);
  let settings = { ignore: [], mains: [], loads: [], air: 25, later: [] };
  if (existsSync(own)) try { settings = readSettings(readFileSync(own, 'utf8')); } catch (error) { throw new Error(`${own}: ${error.message}`); }

  const tool = { program: process.env.KICAD_CLI || undefined, seconds: Number(process.env.BOARDSCAN_SECONDS) || undefined };
  const kicad = await kicadChecks(board, tool);
  const circuit = await circuitChecks(board, values.firmware && resolve(values.firmware));
  const text = readFileSync(board, 'utf8');
  const protection = await attempt(['protection'], () => protectionOf(text, settings.mains));
  const loads = await attempt(['current', 'heat'], () => loadChecks(text, { ...settings, marks: markedPads(text) }));
  const limits = await attempt(['part-limits'], () => limitChecks(text, { ...settings, marks: markedPads(text) }));
  [protection.findings, limits.findings] = [together(protection.findings, limits.findings), []];
  const files = [board, board.replace(/pcb$/, 'sch'), board.replace(/pcb$/, 'pro'), board.replace(/pcb$/, 'dru'), own, values.firmware].filter((f) => f && existsSync(f));
  const { version } = JSON.parse(readFileSync(new URL('package.json', import.meta.url)));
  const result = resultOf({ version, board: basename(board), files: files.map((f) => ({ name: basename(f), sha256: createHash('sha256').update(readFileSync(f)).digest('hex') })), kicad: kicad.version, settings, runs: [kicad, protection, loads, limits, circuit] });
  if (!values.report) for (const f of result.findings) f.image = null; // there is none
  if (values.report) {
    const three = await picture3d(board, tool);
    const pictures = new Map([...(three ? [['3d', three]] : []), ...[...loads.pictures ?? []].map(([name, draw]) => [name, draw()])]);
    if (pictures.size) mkdirSync(join(values.report, 'images'), { recursive: true });
    for (const [name, bytes] of pictures) writeFileSync(join(values.report, `images/${name}.png`), bytes);
    let shape = null;
    try { shape = readShape(text); } catch { /* a board without an outline has no map */ }
    writeFileSync(join(values.report, 'report.html'), reportOf(result, { title: readBoard(text).title, shape, pictures, date: new Date().toLocaleDateString('sv') }));
    const here = relative(process.cwd(), dirname(board));
    const uriOf = (name) => encodeURI((here.startsWith('..') || isAbsolute(here) ? name : join(here, name)).split(sep).join('/'));
    const texts = [result, sarifOf(result, { uriOf, lineIn: linesOf(dirname(board)) })];
    REPORTS.slice(0, 2).forEach((name, i) => writeFileSync(join(values.report, name), `${JSON.stringify(texts[i], null, 2)}\n`));
  }
  process.stdout.write(`${textOf(result)}\n`);
  return result.exit_code;
}

// the engine writes notes to the console, and the answer is the only thing that belongs there
for (const kind of ['log', 'info', 'debug', 'warn']) console[kind] = () => {};
main().then((code) => { process.exitCode = code; }, (error) => {
  process.stderr.write(`boardscan could not check the board, so this is no answer about it. ${error.message}\n`);
  process.exitCode = 2; // a crash must never look like 0 or 1
});
