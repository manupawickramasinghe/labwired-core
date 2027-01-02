// The whole check of one board, for the command, the image and the tool for agents.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { circuitChecks } from './circuit.js';
import { creepageChecks } from './creepage.js';
import { emChecks } from './em.js';
import { readBoard } from '../viewer/src/kicad.js';
import { readShape } from '../viewer/src/kicad-shape.js';
import { kicadChecks, picture3d } from './kicad.js';
import { limitChecks } from './limits.js';
import { loadChecks } from './loads.js';
import { markedPads } from './parts.js';
import { pdnChecks } from './pdn.js';
import { programChecks } from './program.js';
import { protectionChecks } from './protection.js';
import { reportOf } from './report.js';
import { resultOf, sarifOf, together } from './result.js';
import { readSettings } from './settings.js';
import { trackChecks, writeLines } from './tracks.js';

const REPORTS = ['report.json', 'report.sarif', 'report.html'];
const PICTURES = ['3d', 'heat', 'current', 'current-bottom'].map((name) => `images/${name}.png`); // see loads.js

/** The one board in a folder */
export function boardIn(path) {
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

/** An old report must not be taken for the answer of this run */
export function clear(report) {
  mkdirSync(report, { recursive: true });
  for (const name of [...REPORTS, ...PICTURES]) rmSync(join(report, name), { force: true });
  writeLines(report);
}

/**
 * board: path of a .kicad_pcb. firmware, settings: paths, or undefined. report: folder for the files, or undefined.
 * folder: of the board in its repository, for SARIF, if it is not where it seems, such as in a container. kicad: { program, seconds }
 * -> the result as in result.js. Throws a sentence for the person if the settings are wrong
 */
export async function scan(board, { firmware, settings: file, report, folder, kicad: tool = {} } = {}) {
  const own = file ?? join(dirname(board), 'boardscan.yaml');
  if (file && !existsSync(own)) throw new Error(`There is no settings file ${own}.`);
  let settings = { ignore: [], mains: [], loads: [], air: 25, stackup: null, matched: [], radio: [], later: [] };
  if (existsSync(own)) try { settings = readSettings(readFileSync(own, 'utf8')); } catch (error) { throw new Error(`${own}: ${error.message}`); }

  const kicad = await kicadChecks(board, tool);
  const circuit = await circuitChecks(board, firmware && resolve(firmware));
  const text = readFileSync(board, 'utf8');
  const protection = await attempt(['protection'], () => protectionOf(text, settings.mains));
  const creepage = await attempt(['mains-spacing'], () => creepageChecks(text, { mains: settings.mains }));
  const loads = await attempt(['current', 'heat'], () => loadChecks(text, { ...settings, marks: markedPads(text) }));
  const limits = await attempt(['part-limits'], () => limitChecks(text, { ...settings, marks: markedPads(text) }));
  const program = await attempt(['firmware'], () => programChecks(board, text, { firmware: firmware && resolve(firmware), loads: settings.loads, marks: markedPads(text) }));
  const tracks = await attempt(['radio', 'fast-tracks'], () => trackChecks(text, settings));
  const em = await attempt(['radio/openems'], () => emChecks(text, settings));
  const pdn = await attempt(['pdn'], () => pdnChecks(text, { stackup: settings.stackup, marks: markedPads(text) }));
  [protection.findings, limits.findings] = [together(protection.findings, limits.findings), []];
  const files = [board, board.replace(/pcb$/, 'sch'), board.replace(/pcb$/, 'pro'), board.replace(/pcb$/, 'dru'), own, firmware].filter((f) => f && existsSync(f));
  const { version } = JSON.parse(readFileSync(new URL('package.json', import.meta.url)));
  const result = resultOf({ version, board: basename(board), files: files.map((f) => ({ name: basename(f), sha256: createHash('sha256').update(readFileSync(f)).digest('hex') })), kicad: kicad.version, settings, runs: [kicad, protection, creepage, loads, limits, program, tracks, em, circuit, pdn] });
  if (!report) for (const f of result.findings) f.image = null; // there is none
  if (report) {
    writeLines(report, new Map([...(tracks.files ?? []), ...(em.files ?? [])]));
    const three = await picture3d(board, tool);
    const pictures = new Map([...(three ? [['3d', three]] : []), ...[...loads.pictures ?? []].map(([name, draw]) => [name, draw()])]);
    if (pictures.size) mkdirSync(join(report, 'images'), { recursive: true });
    for (const [name, bytes] of pictures) writeFileSync(join(report, `images/${name}.png`), bytes);
    let shape = null;
    try { shape = readShape(text); } catch { /* a board without an outline has no map */ }
    writeFileSync(join(report, 'report.html'), reportOf(result, { title: readBoard(text).title, shape, pictures, date: new Date().toLocaleDateString('sv') }));
    const here = folder ?? relative(process.cwd(), dirname(board));
    const uriOf = (name) => encodeURI((here.startsWith('..') || isAbsolute(here) ? name : join(here, name)).split(sep).join('/'));
    const texts = [result, sarifOf(result, { uriOf, lineIn: linesOf(dirname(board)) })];
    REPORTS.slice(0, 2).forEach((name, i) => writeFileSync(join(report, name), `${JSON.stringify(texts[i], null, 2)}\n`));
  }
  return result;
}
