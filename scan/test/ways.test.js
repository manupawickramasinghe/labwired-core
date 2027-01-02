// The skill, the Action and the start script say the same as the command.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the skill can be found, and never lets "not checked" count as good', () => {
  const text = read('skill/SKILL.md');
  assert.match(text, /^---\nname: boardscan\ndescription: .{80,1000}\n---\n/);
  for (const said of ['scan_board', 'in-docker.sh', 'boardscan.js', 'Never use `ignore`', 'This is **not** a pass']) assert.ok(text.includes(said), said);
});

test('the Action puts nothing of a pull request into the text of its script', () => {
  const text = read('action.yml');
  const script = text.slice(text.indexOf('run: |'));
  assert.doesNotMatch(script, /\$\{\{/);
  assert.match(text, /default: warn/);
});

test('the start script shuts the container off, and refuses what it does not know', () => {
  const path = fileURLToPath(new URL('../in-docker.sh', import.meta.url));
  execFileSync('sh', ['-n', path]);
  for (const flag of ['--network none', '--read-only', '--cap-drop ALL', 'no-new-privileges', '--pids-limit', '--memory', ':/board:ro']) assert.ok(read('in-docker.sh').includes(flag), flag);
  for (const args of [[], ['/nowhere'], [path, '--privileged', 'x'], [path, '--report']]) assert.equal(spawnSync('sh', [path, ...args], { env: { PATH: process.env.PATH, BOARDSCAN_IMAGE: 'does-not-exist' } }).status, 2, args.join(' '));
});

test('the image says whose programs are in it, and is published by hand from main only', () => {
  for (const said of ['GPL-3.0-or-later', 'gitlab.com/kicad/code/kicad/-/tree/10.0.9', 'MIT']) assert.ok(read('NOTICE.md').includes(said), said);
  const version = /kicad\/kicad:([\d.]+)@sha256:/.exec(read('Dockerfile'))[1];
  assert.ok(read('NOTICE.md').includes(`KiCad ${version}`), 'the notice names the version of the image');
  const workflow = read('../.github/workflows/fork-scan.yml');
  assert.match(workflow, /on:\n  workflow_dispatch:[^\n]*\n\npermissions/);
  assert.match(workflow, /name: Publish\n        if: github\.ref == 'refs\/heads\/main'/);
});
