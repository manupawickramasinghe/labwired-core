// What people see of a release: its version everywhere, and its engine for those who do not build one.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { engineFrom, versionsOf } from '../fetch-engine.js';
import { VERSION } from '../mcp/protocol.js';

const root = new URL('../../', import.meta.url);

test('the version is that of the newest release notes, also in the lock file and the MCP server', () => {
  const [newest] = versionsOf(readdirSync(new URL('fork/releases/', root)).map((name) => ({ tag_name: `fork-v${name.replace(/\.md$/, '')}` })));
  const { version } = JSON.parse(readFileSync(new URL('viewer/package.json', root)));
  const lock = JSON.parse(readFileSync(new URL('viewer/package-lock.json', root)));
  assert.deepEqual([version, lock.version, lock.packages[''].version, VERSION], Array(4).fill(newest), 'write it into viewer/package.json, then run npm install');
});

/** A .zip with these files, packed, as `zip` writes it */
function zipOf(files) {
  const [bodies, list] = [[], []];
  let at = 0;
  for (const [path, text] of Object.entries(files)) {
    const [name, packed] = [Buffer.from(path), deflateRawSync(text)];
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0); head.writeUInt16LE(8, 4); head.writeUInt32LE(packed.length, 14); head.writeUInt32LE(text.length, 18); head.writeUInt16LE(name.length, 22);
    const where = Buffer.alloc(14);
    where.writeUInt32LE(at, 10);
    bodies.push(Buffer.from('PK\x03\x04'), head, name, packed);
    list.push(Buffer.from('PK\x01\x02\x14\x00'), head, where, name);
    at += 4 + 26 + name.length + packed.length;
  }
  const names = Buffer.concat(list);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(list.length / 4, 4); end.writeUInt16LE(list.length / 4, 6); end.writeUInt32LE(names.length, 8); end.writeUInt32LE(at, 12);
  return Buffer.concat([...bodies, names, Buffer.from('PK\x05\x06'), end]);
}
const sumOf = (bytes) => `${createHash('sha256').update(bytes).digest('hex')}  viewer.zip\n`;

test('the engine comes out of a release, and nothing else', async () => {
  const zip = zipOf({ 'viewer/index.html': 'page', 'viewer/engine/labwired_wasm.js': 'code', 'viewer/engine/labwired_wasm_bg.wasm': 'engine', 'viewer/engine/../../up.js': 'no' });
  const files = await engineFrom('viewer.zip', zip, sumOf(zip));
  assert.deepEqual(files.map((f) => [f.name, Buffer.from(f.bytes).toString()]), [['labwired_wasm.js', 'code'], ['labwired_wasm_bg.wasm', 'engine']]);
});

test('a file that is not the one of the release, or has no engine, is refused', async () => {
  const zip = zipOf({ 'viewer/index.html': 'page' });
  await assert.rejects(engineFrom('viewer.zip', zip, `${'0'.repeat(64)}  viewer.zip`), /not the file of the release/);
  await assert.rejects(engineFrom('viewer.zip', zip, sumOf(zip)), /no engine in viewer\.zip/);
});

test('the newest release is found by number, without drafts and without upstream\'s own', () => {
  assert.deepEqual(versionsOf([{ tag_name: 'fork-v0.9.0' }, { tag_name: 'v3.0.0' }, { tag_name: 'fork-v0.10.0' }, { tag_name: 'fork-v0.11.0', draft: true }]), ['0.10.0', '0.9.0']);
});
