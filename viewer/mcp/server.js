#!/usr/bin/env node
// node viewer/mcp/server.js [--root FOLDER]: lets an AI agent open, run and measure boards on this computer, over MCP.
import { existsSync, readFileSync } from 'node:fs';
import { INSTRUCTIONS, PROMPTS, RESOURCES } from './guide.js';
import { serve } from './protocol.js';
import { Session } from './session.js';
import { toolsFor } from './tools.js';

const say = (line) => process.stderr.write(`${line}\n`);
// standard output is for MCP messages only, and the engine writes notes to the console
for (const kind of ['log', 'info', 'debug', 'warn']) console[kind] = (...words) => console.error(...words);

const words = process.argv.slice(2);
const at = words.indexOf('--root');
const root = at === -1 ? process.cwd() : words[at + 1];
if (!root || !existsSync(root) || words.length !== (at === -1 ? 0 : 2)) {
  say('Use: node viewer/mcp/server.js [--root FOLDER]. FOLDER must exist: files are only read from there.');
  process.exit(2);
}
const wasm = new URL('../public/engine/labwired_wasm_bg.wasm', import.meta.url);
if (!existsSync(wasm)) {
  say('The simulator is not built yet. Run viewer/build-engine.sh, see viewer/README.md.');
  process.exit(2);
}
const { WasmSimulator, initSync } = await import('../public/engine/labwired_wasm.js');
initSync({ module: readFileSync(wasm) });
const session = new Session(WasmSimulator, root);
say(`LabWired is ready. It reads files from ${session.root}.`);
await serve({ tools: toolsFor(session), prompts: PROMPTS, resources: RESOURCES, instructions: INSTRUCTIONS, serverInfo: { name: 'labwired-local', title: 'LabWired board simulator', version: '0.2.0' } });
