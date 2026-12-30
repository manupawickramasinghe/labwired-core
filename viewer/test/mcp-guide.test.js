// What agents are told has to be true: every tool, topic and command that a guide names exists.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { installAgentApi } from '../src/agent-api.js';
import { Commands } from '../src/commands.js';
import { INSTRUCTIONS, PROMPTS, RESOURCES, TOPICS, sectionOf, topicText } from '../mcp/guide.js';
import { RESULTS } from '../mcp/results.js';
import { toolsFor } from '../mcp/tools.js';
import config from '../vite.config.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const tools = toolsFor({}).filter((t) => !t.hidden).map((t) => t.name);

test('a part of a text, without pictures and without links to other files', () => {
  const said = '# A\none\n## B\n![x](y.png)\ntwo [three](z.md#q) [four](https://a.b/c)\n```sh\n# no heading\n```\n### C\nfive\nuntil here\n## D\nsix';
  assert.equal(sectionOf(said, 'B'), '## B\ntwo three [four](https://a.b/c)\n```sh\n# no heading\n```\n### C\nfive\nuntil here');
  assert.equal(sectionOf(said, 'C', 'until'), '### C\nfive');
  assert.equal(sectionOf(said, 'D'), '## D\nsix');
  assert.throws(() => sectionOf(said, 'no heading'), /There is no part "no heading"/);
});

test('every topic has a text that is not too long to read', () => {
  for (const topic of Object.keys(TOPICS)) {
    const text = topicText(topic);
    assert.ok(text.length > 300 && text.length < 9000, `${topic}: ${text.length} characters`);
    assert.doesNotMatch(text, /!\[/);
  }
  assert.deepEqual(RESOURCES.map((r) => r.uri), Object.keys(TOPICS).map((id) => `labwired://guide/${id}`));
  assert.equal(RESOURCES[0].read(), topicText('start'));
});

test('the tools in the guides exist, and the README names them all', () => {
  const table = sectionOf(read('mcp/README.md'), 'Tools').split('\n').filter((l) => l.startsWith('| `')).flatMap((l) => [...l.split('|')[1].matchAll(/`(\w+)`/g)].map((m) => m[1]));
  assert.deepEqual(table.toSorted(), tools.toSorted());
  const steps = topicText('start').split('\n').filter((l) => /^\| \d/.test(l)).flatMap((l) => [...l.split('|')[2].matchAll(/`([a-z]+(?:_[a-z]+)*)`/g)].map((m) => m[1])).filter((word) => !['board', 'circuit', 'firmware', 'filter', 'ms', 'until_text'].includes(word));
  assert.ok(steps.length > 12);
  for (const word of [...steps, 'open_project', 'describe', 'find_problems', 'check']) assert.ok(tools.includes(word), word);
  for (const name of ['open_project', 'describe', 'find_problems', 'run', 'measure', 'probe', 'result', 'picture', 'check', 'help']) assert.match(INSTRUCTIONS, new RegExp(`\\b${name}\\b`));
});

test('results have the names of the commands of the page', () => {
  const [, row] = /\| `result\.` \| (.*) \|/.exec(read('../fork/DESIGN.md'));
  assert.deepEqual([...row.matchAll(/`([\w-]+)`/g)].map((m) => m[1]), ['none', ...Object.keys(RESULTS)]);
});

test('the prompt opens a board or a circuit, and never asks to call a board safe', () => {
  const [{ text }] = PROMPTS;
  assert.match(text({ board: 'a.kicad_pcb', firmware: 'b.bin', expect: 'the LED blinks' }), /\{"board":"a\.kicad_pcb","firmware":"b\.bin"\}/);
  assert.match(text({ board: 'a.cir' }), /\{"circuit":"a\.cir"\}/);
  for (const said of [text({ board: 'a.cir' }), INSTRUCTIONS, topicText('start'), read('llms.txt'), installAgentApi({ commands: new Commands(), state: () => ({}), target: {} }).help()]) assert.match(said, /never (says |shows |proves )?that a board is safe on mains/);
});

test('llms.txt is short, names the calls that exist, and is put next to the page', () => {
  const text = read('llms.txt');
  assert.ok(text.startsWith('# LabWired') && text.length < 3000);
  const api = installAgentApi({ commands: new Commands(), state: () => ({}), target: {} });
  const called = [...`${text}${read('AGENTS.md')}`.matchAll(/labwired\.(\w+)\(/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(called)].toSorted(), Object.keys(api).toSorted());
  const files = [];
  config.plugins.find((p) => p.name === 'llms-txt').generateBundle.call({ emitFile: (file) => files.push(file) });
  assert.deepEqual(files.map((f) => [f.fileName, f.source.toString()]), [['llms.txt', text]]);
});
