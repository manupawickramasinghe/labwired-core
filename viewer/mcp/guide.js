// What the server tells an agent about itself: the topics of the tool "help", the same as resources, and prompts.
// The words stand in the README files and in viewer/AGENTS.md, once.
import { readFileSync } from 'node:fs';

const file = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

/** The part of a text under a heading, up to the next one of the same or a higher level, or to a line that starts with `until`. Without pictures, and links as plain words */
export function sectionOf(markdown, heading, until) {
  const lines = markdown.split('\n');
  let code = false; // a # in an example is no heading
  const level = lines.map((line) => { if (line.startsWith('```')) code = !code; return code ? 0 : /^(#+) /.exec(line)?.[1].length ?? 0; });
  const from = lines.findIndex((line, i) => level[i] && line.slice(level[i] + 1).trim() === heading);
  if (from === -1) throw new Error(`There is no part "${heading}".`);
  const to = lines.findIndex((line, i) => i > from && ((level[i] && level[i] <= level[from]) || (until && line.startsWith(until))));
  return lines.slice(from, to === -1 ? undefined : to).filter((line) => !line.startsWith('![')).join('\n')
    .replace(/\[([^\]]+)\]\((?!https?:)[^)]*\)/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
}

export const TOPICS = {
  start: { about: 'the way to work, step by step', title: 'The way to work', parts: [['AGENTS.md', 'The way to work'], ['AGENTS.md', 'Rules for an honest answer']] },
  example: { about: 'a whole session with real answers', title: 'A whole session', parts: [['AGENTS.md', 'A whole session']] },
  checks: { about: 'tests, and what "not checked" means', title: 'Tests', parts: [['mcp/README.md', 'Checks']] },
  results: { about: 'how heat and copper are worked out, and what they leave out', title: 'Heat and copper', parts: [['README.md', 'Heat flow'], ['README.md', 'The copper', '*Put this copper']] },
  circuit: { about: 'how to write a circuit, or lines for "add"', title: 'Your own circuit', parts: [['mcp/README.md', 'What is plugged in'], ['README.md', 'Your own circuit', '**From a KiCad board.**']] },
  programs: { about: 'which program files run, and how to build them', title: 'Program files', parts: [['README.md', 'Running your own program'], ['README.md', 'STM32 and WCH chips']] },
  limits: { about: 'what the simulator cannot tell', title: 'Limits', parts: [['AGENTS.md', 'What it cannot tell'], ['mcp/README.md', 'Limits']] },
  browser: { about: 'the same in the page, with window.labwired', title: 'In the browser', parts: [['AGENTS.md', 'In the browser']] },
};
export const topicText = (topic) => TOPICS[topic].parts.map(([name, heading, until]) => sectionOf(file(name), heading, until)).join('\n\n');

export const INSTRUCTIONS = `LabWired simulates a circuit board together with the program on its chip.
Work in this order: open_project, describe, find_problems, run, then measure, probe, result or picture, and at last check.
Before you call a KiCad board finished, run scan_board. It needs no open project.
The chip runs slower than real time, and everything stands still between two calls.
"Not checked", null and "not simulated" mean that the simulator cannot tell. Say so in your answer, and never call it a pass.
A simulation never shows that a board is safe on mains.
The tool help has a guide. {"example":"blue-pill"} opens a project without any files.`;

export const RESOURCES = Object.entries(TOPICS).map(([id, { title, about }]) => ({ uri: `labwired://guide/${id}`, name: id, title, description: `${about[0].toUpperCase()}${about.slice(1)}`, mimeType: 'text/markdown', read: () => topicText(id) }));

export const PROMPTS = [{
  name: 'test_this_board',
  title: 'Test this board',
  description: 'Open a board with its program, look for problems, run it, measure, and report what passed, what failed and what could not be checked.',
  arguments: [
    { name: 'board', description: 'Path of the .kicad_pcb file, or of a SPICE circuit', required: true },
    { name: 'firmware', description: 'Path of the program' },
    { name: 'expect', description: 'What the board should do, in your own words' },
  ],
  text: ({ board, firmware, expect }) => [
    `Test the board ${board}${firmware ? ` with the program ${firmware}` : ''} in the LabWired simulator.`,
    ...(expect ? [`It should do this: ${expect}`] : []),
    '',
    `1. open_project with ${JSON.stringify({ [/\.kicad_pcb$/i.test(board) ? 'board' : 'circuit']: board, ...(firmware ? { firmware } : {}) })}. If something outside feeds the board, such as a USB plug, open it again with a line for it in "add".`,
    '2. describe. Note which parts are not simulated.',
    '3. find_problems. Report each finding with what it rests on, and list what was not checked.',
    '4. run for 500 ms or more, and again as long as "finished" is false. Read what the program prints.',
    '5. Measure what matters: the supply, the pins, and the parts that should do something. Press each button and change each sensor once.',
    '6. result with "parts-temperature" and "voltage-drop". For a KiCad board also picture with "temperature".',
    `7. check, with tests for ${expect ? 'what the board should do' : 'what the program prints and for the supply'}. Choose the limits before you look at the values.`,
    '',
    'Then write a short report: what passed, what failed, and what could not be checked and why. Do not call "not checked" a pass. Say that it was a simulation, and never that a board is safe on mains.',
  ].join('\n'),
}];
