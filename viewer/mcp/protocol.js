// MCP over standard input and output: one JSON-RPC 2.0 message a line, with no outside packages.
import { readFileSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

/** Of this program; VERSIONS are those of the protocol */
export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;
export const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];

export const chooseVersion = (wanted) => (VERSIONS.includes(wanted) ? wanted : VERSIONS[0]);

export class RpcError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isValidId = (id) => id === null || typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));

/**
 * Serves `tools` ([{ name, description, inputSchema, handler }]) on `input` and `output` until `input` closes.
 * Broken JSON-RPC requests become JSON-RPC errors; a tool that throws becomes a result with `isError: true`.
 */
export function serve({
  input = process.stdin,
  output = process.stdout,
  log = (text) => process.stderr.write(`${text}\n`),
  tools = [],
  serverInfo = { name: 'labwired-local', version: VERSION },
} = {}) {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const write = (message) => output.write(`${JSON.stringify(message)}\n`);
  const fail = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

  async function callMethod(method, params = {}) {
    if (method === 'initialize') {
      if (params.protocolVersion !== undefined && typeof params.protocolVersion !== 'string') {
        throw new RpcError(-32602, 'Invalid params: protocolVersion must be a string.');
      }
      return {
        protocolVersion: chooseVersion(params.protocolVersion),
        capabilities: { tools: {} },
        serverInfo,
      };
    }
    if (method === 'ping') return {};
    if (method === 'tools/list') {
      return { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) };
    }
    if (method === 'tools/call') {
      const { name, arguments: args = {} } = params;
      if (typeof name !== 'string' || !name) throw new RpcError(-32602, 'Invalid params: tools/call needs a tool name.');
      if (!isObject(args)) throw new RpcError(-32602, 'Invalid params: tool arguments must be an object.');
      const tool = byName.get(name);
      if (!tool) throw new RpcError(-32602, `Unknown tool "${name}".`);
      try {
        const out = await tool.handler(args);
        if (isObject(out) && Array.isArray(out.content)) return out;
        const text = typeof out === 'string' ? out : out?.text ?? JSON.stringify(out);
        return {
          content: [{ type: 'text', text }],
          ...(out?.structuredContent !== undefined ? { structuredContent: out.structuredContent } : {}),
        };
      } catch (error) {
        if (error instanceof RpcError) throw error;
        return { content: [{ type: 'text', text: error?.message || String(error) }], isError: true };
      }
    }
    throw new RpcError(-32601, `Unknown method "${method}".`);
  }

  /** The answer to one message, or null: a notification never gets one */
  async function answer(msg) {
    if (!isObject(msg)) return fail(null, -32600, 'Invalid request: expected a JSON object.');
    const hasId = Object.hasOwn(msg, 'id');
    const okId = !hasId || isValidId(msg.id);
    const id = hasId && okId ? msg.id : null;
    if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' || !msg.method || !okId) return fail(id, -32600, 'Invalid request: expected JSON-RPC 2.0 with a method name.');
    if (!hasId) return null;
    if (msg.params !== undefined && !isObject(msg.params)) return fail(id, -32602, 'Invalid params: expected an object.');
    try {
      return { jsonrpc: '2.0', id, result: await callMethod(msg.method, msg.params) };
    } catch (error) {
      if (error instanceof RpcError) return fail(id, error.code, error.message);
      log(error?.stack || String(error));
      return fail(id, -32603, 'Internal error.');
    }
  }

  async function handleLine(line) {
    if (!line.trim()) return;
    let said;
    try {
      said = JSON.parse(line);
    } catch {
      return write(fail(null, -32700, 'Parse error: line is not valid JSON.'));
    }
    // version 2025-03-26 may send several messages as one list
    if (Array.isArray(said) && said.length) {
      const answers = [];
      for (const msg of said) answers.push(await answer(msg));
      const real = answers.filter(Boolean);
      if (real.length) write(real);
      return;
    }
    const one = await answer(said);
    if (one) write(one);
  }

  return new Promise((resolve) => {
    const decoder = new StringDecoder('utf8');
    let rest = '';
    let queue = Promise.resolve();
    let ended = false;
    const enqueue = (line) => {
      queue = queue.then(() => handleLine(line)).catch((err) => log(err?.stack || String(err)));
    };
    const finish = () => {
      if (ended) return;
      ended = true;
      const tail = rest + decoder.end();
      rest = '';
      if (tail.trim()) enqueue(tail);
      queue.then(resolve);
    };
    input.on('data', (chunk) => {
      const lines = (rest + (typeof chunk === 'string' ? chunk : decoder.write(chunk))).split('\n');
      rest = lines.pop();
      for (const line of lines) enqueue(line);
    });
    input.on('end', finish);
    input.on('close', finish);
    input.on('error', (err) => {
      log(`Input error: ${err.message}`);
      finish();
    });
  });
}
