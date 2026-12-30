// Plain checks of the circuit before it runs, for the list of messages. The rules are in mcp/problems.js, for people and agents alike.
import { findProblems, unfedRails } from '../mcp/problems.js';
import { chipCalled, listOf } from './chips.js';
import { readCircuit } from './circuit.js';
import { circuitFromBoard } from './kicad-parts.js';
import { readBoard } from './kicad.js';

/** program: see programs.js -> messages for Messages.set(). Nothing for a project without a circuit of its own */
export function checksOf({ copper, circuit, files, left = [], chipName }) {
  const text = copper?.text ?? files?.circuit?.text;
  if (!text || !circuit) return [];
  const board = copper && readBoard(copper.file);
  const project = { read: readCircuit(text, chipCalled(chipName)), made: board && circuitFromBoard(board), parts: board?.parts, left, around: circuit, leds: copper?.leds };
  const unfed = unfedRails(project);
  return [
    ...findProblems(project).findings.map(({ severity, refs, says, do: advice, rests_on: why }) => ({ level: severity === 'advice' ? 'info' : 'warning', ...(refs.length ? { ref: refs[0] } : { about: 'Circuit' }), text: `${says} ${advice} Rests on: ${why}.` })),
    ...(unfed.length ? [{ level: 'warning', about: 'Supply', text: `Nothing in this circuit feeds ${listOf(unfed.map((u) => u.net))}, so ${unfed.length > 1 ? 'they are' : 'it is'} at 0 V. If it is fed from outside, add a line to the circuit, such as "VPLUG ${unfed[0].node} 0 ${unfed[0].volts}".` }] : []),
  ];
}
