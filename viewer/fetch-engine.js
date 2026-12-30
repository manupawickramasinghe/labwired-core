// npm run fetch-engine [version]: puts the simulator engine of a release of this fork into public/engine, so that nobody
// has to build the Rust code to run programs, the engine tests or the MCP server.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openZip } from './src/files.js';

const REPO = 'manupawickramasinghe/labwired-core';

/** Files of a release's .zip that belong to the engine: [{ name: 'labwired_wasm.js', bytes }]. sum: text of its .sha256 file */
export async function engineFrom(name, bytes, sum) {
  const found = createHash('sha256').update(bytes).digest('hex');
  if (sum.trim().split(/\s+/)[0] !== found) throw new Error(`${name} is not the file of the release: its SHA-256 is ${found}. Try again.`);
  const zip = await openZip(new File([bytes], name));
  const wanted = zip.files.map(({ path }) => [path, /^[^/]+\/engine\/([\w.-]+)$/.exec(path)?.[1]]).filter(([, file]) => file);
  if (!['labwired_wasm.js', 'labwired_wasm_bg.wasm'].every((file) => wanted.some(([, f]) => f === file))) throw new Error(`There is no engine in ${name}.`);
  return Promise.all(wanted.map(async ([path, file]) => ({ name: file, bytes: await zip.read(path) })));
}

async function get(url) {
  const reply = await fetch(url);
  if (!reply.ok) throw new Error(`${url} answered ${reply.status}${reply.status === 404 ? '. Is there such a release?' : ''}`);
  return reply;
}

/** Versions of the releases of this fork, the newest first. Upstream's tags have no "fork-" */
export const versionsOf = (releases) => releases.filter((r) => !r.draft && !r.prerelease).map((r) => /^fork-v(\d+\.\d+\.\d+)$/.exec(r.tag_name)?.[1]).filter(Boolean)
  .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));

async function main(asked) {
  const version = asked?.replace(/^(fork-)?v/, '') ?? versionsOf(await (await get(`https://api.github.com/repos/${REPO}/releases?per_page=50`)).json())[0];
  if (!version) throw new Error(`${REPO} has no release yet.`);
  const name = `labwired-viewer-${version}.zip`;
  const url = `https://github.com/${REPO}/releases/download/fork-v${version}/${name}`;
  console.log(`Getting the engine of release ${version} …`);
  const [zip, sum] = await Promise.all([get(url).then((r) => r.arrayBuffer()), get(`${url}.sha256`).then((r) => r.text())]);
  const files = await engineFrom(name, Buffer.from(zip), sum);
  const folder = fileURLToPath(new URL('public/engine/', import.meta.url));
  mkdirSync(folder, { recursive: true });
  for (const file of files) writeFileSync(`${folder}${file.name}`, file.bytes);
  console.log(`${files.length} files are in ${folder}. Code that is newer than the release may need ./build-engine.sh instead.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
