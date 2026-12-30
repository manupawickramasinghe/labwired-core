// The image is built from a copy of some folders only. A file that is missing there breaks the page, or worse, only a part of it.
import assert from 'node:assert/strict';
import { globSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(`${root}${path}`, 'utf8');

test('Docker copies every file outside viewer/ that the page is made of', () => {
  const stage = read('docker/Dockerfile').split(/^FROM /m).find((s) => /AS viewer\n/.test(s));
  const copied = [...stage.matchAll(/^COPY (?!--)(.*) \S+$/gm)].flatMap(([, paths]) => paths.split(' '));
  assert.ok(copied.includes('viewer'));
  const wanted = readdirSync(`${root}viewer/src`).filter((f) => f.endsWith('.js')).flatMap((file) => {
    const code = read(`viewer/src/${file}`);
    return [...code.matchAll(/(?:from|import\.meta\.glob\(\[?) ?['"]\.\.\/\.\.\/([^'"]+)['"]/g)].map(([, path]) => path.replace(/\?.*$/, ''));
  });
  assert.ok(wanted.length >= 10, `${wanted}`);
  const files = wanted.flatMap((path) => { const found = globSync(path, { cwd: root }); assert.ok(found.length, `${path} does not exist`); return found; });
  const missing = files.filter((file) => !copied.some((path) => file === path || file.startsWith(`${path}/`)));
  assert.deepEqual(missing, []);
});
