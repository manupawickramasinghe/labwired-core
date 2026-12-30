// Importing a project from GitHub, a .zip or a folder. GitHub is played by this file: these tests need no network.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { messages } from './helpers.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
const HELLO = read('crates/wasm/tests/fixtures/esp32c3-hello-world-flash.bin');
const BLINK = read('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf');
const OTHER = Buffer.from(BLINK).fill(40, 18, 19); // for an ARM processor
const SHA = '0123456789abcdef0123456789abcdef01234567';

const pads = (nets) => Object.entries(nets).map(([n, net]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net "${net}"))`).join(' ');
const part = (ref, value, nets) => `(footprint "x:${value}" (layer "F.Cu") (at 0 0) (property "Reference" "${ref}") (property "Value" "${value}") ${pads(nets)})`;
const board = (...parts) => Buffer.from(`(kicad_pcb (version 20260206) (title_block (title "Small board")) ${parts.join('\n')})`);
const C3 = board(part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 6: 'unconnected-(U1-IO2-Pad6)', 9: 'unconnected-(U1-IO5-Pad9)', 5: 'SENSE' }), part('R1', '10k', { 1: '+3V3', 2: 'SENSE' }), part('R2', '20k', { 1: 'SENSE', 2: 'GND' }), part('J1', 'plug', { 1: '+3V3', 2: 'GND' }));

/** repos: { 'owner/repo': { path: bytes } }. -> the requests that reached GitHub */
async function github(page, repos, releases = []) {
  const asked = [];
  const headers = { 'access-control-allow-origin': '*' };
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, async (route) => {
    const url = new URL(route.request().url());
    asked.push(`${route.request().method()} ${url.host}${url.pathname}`);
    const parts = url.pathname.split('/').map(decodeURIComponent).slice(1);
    const answer = (body) => (body === undefined ? route.fulfill({ status: 404, headers, body: '{}' }) : route.fulfill({ headers, body }));
    if (url.host === 'raw.githubusercontent.com') return answer(repos[`${parts[0]}/${parts[1]}`]?.[parts.slice(3).join('/')]);
    if (url.host !== 'api.github.com') return route.abort();
    const files = repos[`${parts[1]}/${parts[2]}`];
    if (!files) return answer();
    if (parts[3] === 'commits') return answer(SHA);
    if (parts[3] === 'releases') return answer(JSON.stringify(releases));
    return answer(JSON.stringify({ sha: SHA, truncated: false, tree: Object.entries(files).map(([path, bytes]) => ({ path, type: 'blob', size: bytes.length })) }));
  });
  return asked;
}
const ready = (page) => expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
async function ask(page, hardware, firmware = '') {
  await page.getByLabel('Hardware').fill(hardware);
  await page.getByLabel('Firmware', { exact: true }).fill(firmware);
  await page.getByRole('button', { name: 'Import', exact: true }).click();
}

test('one board and one program: they open by themselves, run, and the address opens them again', async ({ page }) => {
  const asked = await github(page, { 'a/hw': { 'README.md': Buffer.from('hi'), 'pcb/small.kicad_pcb': C3 }, 'b/fw': { 'out/hello.bin': HELLO, 'out/app.bin': HELLO.subarray(0x10000) } });
  await page.goto('/');
  await ask(page, 'https://github.com/a/hw', 'b/fw');
  await ready(page);
  await expect(page.locator('#circuit-left-title')).toHaveText('1 part of small.kicad_pcb not simulated');
  await page.getByRole('button', { name: 'Use this circuit' }).click();
  await expect(page.locator('#project-name')).toHaveText('hello.bin + small.cir');
  await expect(messages(page, 'project').first()).toContainText('Board from a/hw, commit 0123456. Program from b/fw, commit 0123456.');
  const address = `#/import?hw=a/hw/pcb/small.kicad_pcb@${SHA}&fw=b/fw/out/hello.bin@${SHA}`;
  expect(new URL(page.url()).hash).toBe(address);
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#serial')).toContainText('Hello world!', { timeout: 50_000 });

  asked.length = 0;
  await page.reload();
  await expect(page.locator('#project-name')).toHaveText('hello.bin + small.cir', { timeout: 20_000 });
  expect(asked.sort()).toEqual([`GET raw.githubusercontent.com/a/hw/${SHA}/pcb/small.kicad_pcb`, `GET raw.githubusercontent.com/b/fw/${SHA}/out/hello.bin`]);

  // a changed circuit is no longer what the address says
  await page.getByLabel('Circuit', { exact: true }).fill('V1 3V3 0 3.0\nR1 GPIO8 0 1k');
  await page.getByRole('button', { name: 'Use this circuit' }).click();
  await expect(page).toHaveURL(/#\/own$/);
  await expect(messages(page, 'project').first()).toContainText('Your files stay on this device');
});

test('several files: the person chooses, a wrong choice is explained, and file names are only text', async ({ page }) => {
  const odd = 'v1/<img src=x onerror=alert(1)>.kicad_pcb';
  let alerts = 0;
  page.on('dialog', (d) => { alerts += 1; d.dismiss(); });
  await github(page, { 'a/all': { [odd]: board(part('R1', '10k', { 1: 'A', 2: 'B' })), 'v2/good.kicad_pcb': C3, 'fw/one.elf': BLINK, 'fw/two.elf': BLINK, 'fw/<b>arm</b>.elf': OTHER } });
  await page.goto('/');
  await ask(page, 'a/all');
  await expect(page.locator('#import-hw-file option')).toHaveText([/^v2\/good/, /^v1\/<img src=x onerror=alert\(1\)>\.kicad_pcb \(1 kB, no ESP32-C3\)$/, /^No board of my own/]);
  await expect(page.locator('#import-fw-file option')).toHaveText([/^fw\/one\.elf/, /^fw\/two\.elf/, /^No program yet/]);
  await expect(page.locator('#import-found')).toHaveText('a/all, commit 0123456: 5 files');
  await page.getByText('1 program file cannot run here').click();
  await expect(page.locator('#import-notes li')).toHaveText('fw/<b>arm</b>.elf: This program is for another kind of processor, not the ESP32-C3');
  expect(await page.locator('#import img, #import b').count()).toBe(0);
  await page.locator('#import-hw-file').selectOption(odd);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('#import-error')).toHaveText(/^<img src=x onerror=alert\(1\)>\.kicad_pcb: No chip that can run was found on this board/);
  await page.locator('#import-hw-file').selectOption('v2/good.kicad_pcb');
  await page.locator('#import-fw-file').selectOption('fw/two.elf');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('#project-name')).toHaveText('two.elf + good.cir', { timeout: 20_000 });
  expect(alerts).toBe(0);
});

test('only source code: says how to build it, links the downloads, and takes the file for the board that was found', async ({ page }) => {
  await github(page, { 'a/src': { 'pcb/small.kicad_pcb': C3, 'fw/platformio.ini': Buffer.from('[env:mini]\nboard = esp32-c3-devkitm-1\n'), 'fw/src/main.cpp': Buffer.from('//') } },
    [{ assets: [{ name: 'board-c3.bin', browser_download_url: 'https://github.com/a/src/releases/download/v1/board-c3.bin' }] }]);
  await page.goto('/');
  await ask(page, 'a/src');
  const help = page.locator('#import-build');
  await expect(help.getByRole('heading')).toHaveText(['Files from the releases', 'Source code for PlatformIO in fw/']);
  await expect(help).toContainText('This page cannot turn source code into a program');
  await expect(help.locator('pre')).toContainText(`git clone --recursive https://github.com/a/src.git\ncd src\ngit checkout ${SHA}\ncd ./fw\npio run -e mini\npio pkg exec`);
  await expect(help.getByRole('link', { name: 'board-c3.bin' })).toHaveAttribute('href', 'https://github.com/a/src/releases/download/v1/board-c3.bin');
  await page.locator('#file').setInputFiles({ name: 'merged.bin', mimeType: '', buffer: HELLO });
  await expect(page.locator('#project-name')).toHaveText('merged.bin + small.cir', { timeout: 20_000 });
  await expect(page.locator('#circuit-editor')).toBeVisible();
  await expect(page).toHaveURL(/#\/own$/); // a file from this computer cannot be in an address
});

test('what goes wrong is said in plain words', async ({ page }) => {
  const error = page.locator('#import-error');
  const asked = await github(page, { 'a/empty': { 'README.md': Buffer.from('x') } });
  await page.goto(`/#/import?hw=a/hw/../x@${SHA}`);
  await expect(error).toContainText('address of this import is damaged');
  await ask(page, 'https://gitlab.com/a/b');
  await expect(error).toContainText('Only public repositories on GitHub');
  expect(asked).toEqual([]); // nothing was asked for a bad address
  await ask(page, 'a/secret');
  await expect(error).toContainText('no public repository a/secret');
  await ask(page, 'a/empty');
  await expect(page.locator('#import-notes')).toContainText('No KiCad board (.kicad_pcb) was found.');
  await expect(page.locator('#import-build')).toContainText('No Arduino, PlatformIO, ESP-IDF or ESPHome project was found either');
  await page.route('https://api.github.com/**', (route) => route.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-ratelimit-remaining, x-ratelimit-reset', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1798546083' }, body: '{}' }));
  await ask(page, 'a/empty');
  await expect(error).toContainText(/60 questions an hour.*download the repository from GitHub as a \.zip/);
  await page.route('https://api.github.com/**', (route) => route.abort());
  await ask(page, 'a/empty');
  await expect(error).toContainText('GitHub cannot be reached');
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
});

function zip(contents) {
  const [bodies, list] = [[], []];
  let at = 0;
  for (const [name, data] of Object.entries(contents)) {
    const path = Buffer.from(name);
    const packed = deflateRawSync(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(path.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(path.length, 28); entry.writeUInt32LE(at, 42);
    bodies.push(head, path, packed);
    list.push(entry, path);
    at += 30 + path.length + packed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(contents).length, 10); end.writeUInt32LE(Buffer.concat(list).length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...bodies, ...list, end]);
}

test('a .zip and a folder open without the network, also from the workbench', async ({ page }, info) => {
  const asked = await github(page, {});
  await page.goto('/#/blink');
  await ready(page);
  await page.locator('#file').setInputFiles({ name: 'project.zip', mimeType: '', buffer: zip({ 'p-main/hw/small.kicad_pcb': C3, 'p-main/fw/mine.elf': BLINK }) });
  await expect(page.locator('#project-name')).toHaveText('mine.elf + small.cir', { timeout: 20_000 });
  await expect(page).toHaveURL(/#\/own$/);
  await page.getByRole('button', { name: 'Use this circuit' }).click();
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#serial')).toContainText('C3 BLINKY BOOT', { timeout: 30_000 });

  const folder = info.outputPath('mine');
  mkdirSync(`${folder}/sketch`, { recursive: true });
  writeFileSync(`${folder}/small.kicad_pcb`, C3);
  writeFileSync(`${folder}/sketch/sketch.ino`, '//');
  await page.locator('#home').click();
  await page.locator('#folder').setInputFiles(folder);
  await expect(page.locator('#import-build')).toContainText('Source code for Arduino in mine/sketch/');
  await expect(page.locator('#import-build pre')).toHaveText(/^arduino-cli core install/); // the files are here already, so nothing to clone
  // the program can come in a .zip of its own
  await page.locator('#file').setInputFiles({ name: 'release.zip', mimeType: '', buffer: zip({ 'mine2.elf': BLINK }) });
  await expect(page.locator('#project-name')).toHaveText('mine2.elf + small.cir', { timeout: 20_000 });
  expect(asked).toEqual([]);
});
