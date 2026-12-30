// The MCP messages on standard input and output, without the simulator.
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { serve } from '../mcp/protocol.js';

const tools = [
  { name: 'add', description: 'adds', inputSchema: { type: 'object' }, handler: ({ a, b }) => ({ text: `${a + b}`, structuredContent: { sum: a + b } }) },
  { name: 'slow', description: 'waits', inputSchema: { type: 'object' }, handler: async () => { await new Promise((done) => { setTimeout(done, 20); }); return 'late'; } },
  { name: 'broken', description: 'fails', inputSchema: { type: 'object' }, handler: () => { throw new Error('no such board'); } },
];
/** Sends these pieces of text and gives every line of the answer */
const talk = (...pieces) => talkTo({ tools }, ...pieces);
async function talkTo(server, ...pieces) {
  const [input, output] = [new PassThrough(), new PassThrough()];
  const done = serve({ input, output, log: () => {}, ...server });
  for (const piece of pieces) input.write(piece);
  input.end();
  await done;
  return (output.read()?.toString() ?? '').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}
const call = (id, method, params) => `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;

test('it answers with the version of the client if it knows it, and otherwise with its newest', async () => {
  const [old, unknown] = await talk(call(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {} }), call(2, 'initialize', { protocolVersion: '2031-01-01' }));
  assert.equal(old.result.protocolVersion, '2025-06-18');
  assert.deepEqual(old.result.capabilities, { tools: {} });
  assert.equal(unknown.result.protocolVersion, '2025-11-25');
});

test('a notification gets no answer', async () => {
  const answers = await talk('{"jsonrpc":"2.0","method":"notifications/initialized"}\n{"jsonrpc":"2.0","method":"made/up"}\n', call(7, 'ping'));
  assert.deepEqual(answers, [{ jsonrpc: '2.0', id: 7, result: {} }]);
});

test('a bad line is reported and the next one still works', async () => {
  const answers = await talk('{"jsonrpc": oops\n', '42\n', '[]\n', '{"id":3,"method":"ping"}\n', call(4, 'nothing/here'), call(5, 'tools/call', { name: 'missing' }), call(6, 'tools/call', { name: 'add', arguments: [1] }), call(8, 'ping'));
  assert.deepEqual(answers.map((a) => [a.id, a.error?.code]), [[null, -32700], [null, -32600], [null, -32600], [3, -32600], [4, -32601], [5, -32602], [6, -32602], [8, undefined]]);
});

test('messages may come together, in pieces, and cut inside a letter', async () => {
  const bytes = Buffer.from(call(1, 'tools/call', { name: 'missing °' }) + call(2, 'ping'));
  const cut = bytes.indexOf(0xc2) + 1; // the first of the two bytes of °
  const [first, second] = await talk(bytes.subarray(0, 5), bytes.subarray(5, cut), bytes.subarray(cut));
  assert.match(first.error.message, /"missing °"/);
  assert.equal(second.id, 2);
});

test('a list of messages, as version 2025-03-26 allows, is answered with a list', async () => {
  const list = [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 2, method: 'ping' }];
  assert.deepEqual(await talk(`${JSON.stringify(list)}\n`), [[{ jsonrpc: '2.0', id: 1, result: {} }, { jsonrpc: '2.0', id: 2, result: {} }]]);
});

test('tools: a list, a result with data, and a failure that the agent can read. Slow ones keep their place', async () => {
  const [list, slow, sum, broken] = await talk(call(1, 'tools/list'), call(2, 'tools/call', { name: 'slow' }), call(3, 'tools/call', { name: 'add', arguments: { a: 2, b: 3 } }), call(4, 'tools/call', { name: 'broken' }));
  assert.deepEqual(list.result.tools.map((t) => Object.keys(t)), Array(3).fill(['name', 'description', 'inputSchema']));
  assert.equal(slow.result.content[0].text, 'late');
  assert.deepEqual(sum.result, { content: [{ type: 'text', text: '5' }], structuredContent: { sum: 5 } });
  assert.deepEqual(broken.result, { content: [{ type: 'text', text: 'no such board' }], isError: true });
});

test('a title, a description of the answer and hints are listed, an older name of a tool is not, but it works', async () => {
  const more = { title: 'Add', outputSchema: { type: 'object' }, annotations: { readOnlyHint: true } };
  const [list, old, missing] = await talkTo({ tools: [{ ...tools[0], ...more }, { ...tools[1], hidden: true }] }, call(1, 'tools/list'), call(2, 'tools/call', { name: 'slow' }), call(3, 'tools/call', { name: 'plus' }));
  const { handler, ...shown } = { ...tools[0], ...more };
  assert.deepEqual(list.result.tools, [shown]);
  assert.equal(old.result.content[0].text, 'late');
  assert.match(missing.error.message, /Unknown tool "plus"\. There are: add\.$/);
});

test('prompts, resources and instructions, if the server has any', async () => {
  const server = {
    tools, instructions: 'Start with add.',
    prompts: [{ name: 'try', title: 'Try it', description: 'tries', arguments: [{ name: 'board', description: 'its path', required: true }], text: ({ board }) => `Try ${board}` }],
    resources: [{ uri: 'x://guide', name: 'guide', title: 'Guide', mimeType: 'text/markdown', read: () => '# Guide' }],
  };
  const answers = await talkTo(server, call(1, 'initialize', {}), call(2, 'prompts/list'), call(3, 'prompts/get', { name: 'try', arguments: { board: 'a' } }), call(4, 'prompts/get', { name: 'try' }), call(5, 'prompts/get', { name: 'no' }),
    call(6, 'resources/list'), call(7, 'resources/read', { uri: 'x://guide' }), call(8, 'resources/read', { uri: 'x://no' }), call(9, 'resources/templates/list'));
  const [hello, prompts, prompt, without, noPrompt, resources, resource, noResource, templates] = answers;
  assert.deepEqual([hello.result.capabilities, hello.result.instructions], [{ tools: {}, prompts: {}, resources: {} }, 'Start with add.']);
  assert.deepEqual(Object.keys(prompts.result.prompts[0]), ['name', 'title', 'description', 'arguments']);
  assert.deepEqual(prompt.result.messages, [{ role: 'user', content: { type: 'text', text: 'Try a' } }]);
  assert.match(without.error.message, /needs "board" \(its path\)/);
  assert.match(noPrompt.error.message, /There are: try/);
  assert.deepEqual(resources.result.resources, [{ uri: 'x://guide', name: 'guide', title: 'Guide', mimeType: 'text/markdown' }]);
  assert.deepEqual(resource.result.contents, [{ uri: 'x://guide', mimeType: 'text/markdown', text: '# Guide' }]);
  assert.match(noResource.error.message, /There are: x:\/\/guide/);
  assert.deepEqual(templates.result, { resourceTemplates: [] });
  const [none] = await talk(call(1, 'prompts/list'));
  assert.equal(none.error.code, -32601);
});
