// Radio modules and antennas of a board file.
import { CopperMap } from '../viewer/src/lines/copper-map.js';
import { readCopper } from '../viewer/src/kicad-copper.js';
import { readBoard } from '../viewer/src/kicad.js';
import { drawnCopper, unfilledAreas } from '../viewer/src/stackup.js';
import { Parts, markedPads } from './parts.js';
import { radioChecks } from './radio.js';

/** text: of the board file -> { findings, notChecked, assumptions, lines, files } */
export function trackChecks(text) {
  const [board, copper, drawn] = [readBoard(text), readCopper(text), drawnCopper(text)];
  const { findings, notChecked, assumptions } = radioChecks({ board, b: new Parts(board, markedPads(text)), text, copper, drawn, unfilled: unfilledAreas(text), map: new CopperMap(copper, drawn) });
  return { findings, notChecked, assumptions, lines: [], files: new Map() };
}
