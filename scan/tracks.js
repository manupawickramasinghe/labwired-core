// Radio modules, antennas and fast tracks in one run, so that the copper is sorted only once.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CopperMap } from '../viewer/src/lines/copper-map.js';
import { readCopper } from '../viewer/src/kicad-copper.js';
import { readBoard } from '../viewer/src/kicad.js';
import { drawnCopper, readStackup, unfilledAreas } from '../viewer/src/stackup.js';
import { lineChecks } from './lines.js';
import { Parts, markedPads } from './parts.js';
import { radioChecks } from './radio.js';

/** text: of the board file. settings: from readSettings() -> { findings, notChecked, assumptions, lines, files: Map(name -> text) } */
export function trackChecks(text, settings = {}) {
  const [board, copper, drawn] = [readBoard(text), readCopper(text), drawnCopper(text)];
  const about = { board, b: new Parts(board, markedPads(text)), text, copper, drawn, unfilled: unfilledAreas(text), map: new CopperMap(copper, drawn) };
  const radio = radioChecks(about);
  const lines = lineChecks({ ...about, paths: radio.paths, stack: readStackup(text), settings });
  const both = (key) => [...radio[key], ...lines[key]];
  return { findings: both('findings'), notChecked: both('notChecked'), assumptions: both('assumptions'), lines: lines.lines, files: lines.files };
}

/** Puts the Touchstone files of a run into the folder `lines` of a report, and takes away those of an earlier run. Files from elsewhere stay */
export function writeLines(report, files = new Map()) {
  const folder = join(report, 'lines');
  if (existsSync(folder)) {
    for (const name of readdirSync(folder).filter((f) => /\.(s1p|s2p)$/i.test(f))) {
      if (/^! .*(calculated by boardscan|openEMS full-wave)/i.test(readFileSync(join(folder, name), 'utf8'))) rmSync(join(folder, name));
    }
  }
  if (files.size) mkdirSync(folder, { recursive: true });
  for (const [name, text] of files) writeFileSync(join(folder, name), text);
}
