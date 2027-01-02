// Links, addresses, the choice of files and .zip files. GitHub's answers here were recorded on 29 December 2026 and shortened.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { boardsIn, checkFirmware, esphomeIn, firmwareIn, howToBuild, quoted, readProgram, sourcesIn, withC3First } from '../src/candidates.js';
import { openFolder, openZip, take } from '../src/files.js';
import { addressOf, downloads, openRepository, pageOf, parseLink, readAddress, readFile } from '../src/github.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
const recorded = (name) => JSON.parse(read(`viewer/test/fixtures/tree-${name}.json`));
const files = (...paths) => paths.map((path) => ({ path, size: 1000 }));
const listed = (name) => recorded(name).tree.filter((f) => f.type === 'blob');
const paths = (list) => list.map((f) => f.path);
const BOARD = 'espurna-h/v2.0/kicad/espurna-v2.kicad_pcb';
const SHA = 'afb29e053ed6655c972d0bd08f117070b9fe6a68';

/** Answers for fetch: { 'part of the address': body, or [status, headers] } */
const asked = [];
function github(answers) {
  asked.length = 0;
  globalThis.fetch = async (url) => {
    asked.push(url);
    const [, answer] = Object.entries(answers).find(([part]) => url.endsWith(part)) ?? [];
    if (answer === undefined) return new Response('{}', { status: 422 });
    if (typeof answer?.[0] === 'number' && Array.isArray(answer)) return new Response('{}', { status: answer[0], headers: answer[1] });
    return new Response(typeof answer === 'object' && !(answer instanceof Uint8Array) ? JSON.stringify(answer) : answer);
  };
}
const { fetch } = globalThis;
afterEach(() => (globalThis.fetch = fetch));

test('the usual ways to write a repository are understood', () => {
  const plain = { owner: 'Zektopic', repo: 'espurna-board', rest: [] };
  for (const text of ['Zektopic/espurna-board', 'https://github.com/Zektopic/espurna-board', ' http://www.github.com/Zektopic/espurna-board/ ', 'github.com/Zektopic/espurna-board.git', 'https://github.com/Zektopic/espurna-board?tab=readme-ov-file#building']) {
    assert.deepEqual(parseLink(text), plain, text);
  }
  assert.deepEqual(parseLink('https://github.com/a/b.c/blob/main/my%20board/x%23y.kicad_pcb#L10').rest, ['main', 'my board', 'x#y.kicad_pcb']);
  assert.deepEqual(parseLink('https://github.com/a/b/tree/v2.0/').rest, ['v2.0']);
});

test('other links are refused, also those that try to leave the repository', () => {
  for (const text of ['', 'hello', 'https://gitlab.com/a/b', 'https://github.com.evil.example/a/b', 'javascript:alert(1)', 'git@github.com:a/b.git', 'https://github.com/a', '../b', 'a/..', 'a b/c', '-a/b',
    'https://github.com/a/b/issues/1', 'https://github.com/a/b/tree/', 'https://github.com/a/b/tree/main/../../../c/d', 'https://github.com/a/b/tree/main/%2e%2e/x', 'https://github.com/a/b/blob/main/%zz', 'https://github.com/a/b/blob/main/a%00b', 'https://github.com/a/b/blob/main/a%5Cb']) {
    assert.throws(() => parseLink(text), /https:\/\/github\.com\/owner\/repository/, text);
  }
});

test('an address opens exactly what it was made from, and a changed one is refused', () => {
  const hw = { owner: 'a', repo: 'b', path: 'my boards/v2+x&fw=1/é#?%.kicad_pcb', commit: SHA };
  const fw = { owner: 'c', repo: 'd', path: 'mail@home/f.bin', commit: SHA };
  assert.deepEqual(readAddress(addressOf({ hw, fw })), { hw, fw });
  assert.deepEqual(readAddress(new URL(addressOf({ hw, fw }), 'http://x/').hash), { hw, fw }); // as a browser gives it back
  assert.equal(addressOf({ hw: { ...hw, path: BOARD }, fw: undefined }), `#/import?hw=a/b/${BOARD}@${SHA}`);
  for (const bad of ['', 'hw=', 'x=1', 'hw=a/b', `hw=a/b@${SHA}`, 'hw=a/b/c.kicad_pcb', 'hw=a/b/c.kicad_pcb@main', `hw=a/b/../c@${SHA}`, `hw=a/b//c@${SHA}`, `hw=../../x@${SHA}`, `hw=https://evil.example/x/y@${SHA}`, `hw=a/b/c@${SHA.toUpperCase()}`, `hw=a/b/c%0Ad@${SHA}`, `hw=a/b/${'x/'.repeat(1500)}c@${SHA}`, `hw=a/b/c@${SHA}&fw=nonsense`]) {
    assert.throws(() => readAddress(`#/import?${bad}`), Error, bad);
  }
});

test('a repository is listed at the commit that was found', async () => {
  github({ '/commits/HEAD': `${SHA}\n`, [`/git/trees/${SHA}?recursive=1`]: recorded('espurna-board'), 'espurna-v2.kicad_pcb': new Uint8Array([1, 2, 3]) });
  const source = await openRepository('Zektopic/espurna-board');
  assert.deepEqual(source.place, { owner: 'Zektopic', repo: 'espurna-board', commit: SHA });
  assert.equal(source.path, '');
  assert.deepEqual(paths(boardsIn(source.files)), ['espurna-h/v0.8/kicad/espurna-h.kicad_pcb', BOARD]);
  assert.deepEqual([...await source.read(BOARD)], [1, 2, 3]);
  assert.deepEqual(asked, [`https://api.github.com/repos/Zektopic/espurna-board/commits/HEAD`, `https://api.github.com/repos/Zektopic/espurna-board/git/trees/${SHA}?recursive=1`, `https://raw.githubusercontent.com/Zektopic/espurna-board/${SHA}/${BOARD}`]);
  assert.equal(pageOf(source.place, 'tree'), `https://github.com/Zektopic/espurna-board/tree/${SHA}`);
});

test('a branch with slashes in its name is told apart from the folder, and a commit needs no question', async () => {
  github({ '/commits/feature/new': SHA, [`${SHA}?recursive=1`]: recorded('espurna-board') });
  assert.equal((await openRepository('https://github.com/a/b/tree/feature/new/espurna-h/v2.0')).path, 'espurna-h/v2.0');
  assert.equal(asked.length, 3);
  assert.equal((await openRepository(`https://github.com/a/b/tree/${SHA}/espurna-h`)).path, 'espurna-h');
  assert.equal(asked.length, 4);
  await assert.rejects(openRepository('https://github.com/a/b/tree/nope/x/y/z/w/v'), /branch in this link was not found/);
  assert.equal(asked.length, 8); // it gives up after four
});

test('a list that is too long is asked for again for just the folder of the link', async () => {
  github({ '/commits/main': SHA, [`${SHA}?recursive=1`]: { truncated: true, tree: [] }, [`${SHA}:hw/pcb?recursive=1`]: { truncated: false, tree: [{ path: 'x.kicad_pcb', type: 'blob', size: 5 }] } });
  const { files: found, cut } = await openRepository('https://github.com/a/b/tree/main/hw/pcb');
  assert.deepEqual([found, cut], [[{ path: 'hw/pcb/x.kicad_pcb', size: 5 }], false]);
  github({ '/commits/HEAD': SHA, [`${SHA}?recursive=1`]: { truncated: true, tree: [] } });
  assert.equal((await openRepository('a/b')).cut, true);
});

test('what GitHub refuses is said in plain words', async () => {
  const says = async (status, headers, words) => {
    github({ '/commits/HEAD': [status, headers] });
    await assert.rejects(openRepository('a/b'), words);
  };
  await says(404, {}, /no public repository a\/b.*private/);
  await says(409, {}, /is empty/);
  await says(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1798546083' }, /60 questions an hour.*Try again after .*\.zip/);
  await says(500, {}, /did not answer as expected \(500\)/);
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(openRepository('a/b'), /cannot be reached/);
});

test('files that are missing, too large or only notes of Git LFS are refused', async () => {
  const place = { owner: 'a', repo: 'b', commit: SHA, path: 'x y.bin' };
  github({ '/x%20y.bin': [404] });
  await assert.rejects(readFile(place), /x y\.bin was not found in a\/b/);
  github({ '/x%20y.bin': new Uint8Array(3 * 1024 * 1024) });
  await assert.rejects(readFile(place, { most: 1024 * 1024 }), /larger than 1 MB/);
  assert.equal((await readFile(place, { only: 100 })).length, 100);
  github({ '/x%20y.bin': 'version https://git-lfs.github.com/spec/v1\noid sha256:1234\nsize 5\n' });
  await assert.rejects(readFile(place), /Git LFS/);
});

test('boards: copies are left out, and library folders only count if there is nothing else', () => {
  assert.deepEqual(paths(boardsIn(files('hw/a.kicad_pcb', 'a.kicad_pcb', '_autosave-a.kicad_pcb', 'a-backups/a.kicad_pcb', 'lib/part.kicad_pcb', '.history/a.kicad_pcb', 'a.kicad_sch', 'x.pretty/y.kicad_pcb'))), ['a.kicad_pcb', 'hw/a.kicad_pcb']);
  assert.deepEqual(paths(boardsIn(files('lib/part.kicad_pcb'))), ['lib/part.kicad_pcb']);
  const two = files('v1/a.kicad_pcb', 'v2/b.kicad_pcb', 'v2/b.kicad_sch', 'v22/c.kicad_pcb');
  assert.deepEqual(paths(boardsIn(two, 'v2')), ['v2/b.kicad_pcb']);
  assert.deepEqual(paths(boardsIn(two, 'v2/b.kicad_sch')), ['v2/b.kicad_pcb']); // the board next to that file
  assert.deepEqual(boardsIn(two, 'v3'), []);
});

test('boards with the chip that can run come first, and only so many are looked into', async () => {
  const text = (value) => `(kicad_pcb (footprint "x" (property "Reference" "U1") (property "Value" "${value}") (pad "1" smd rect (net "GND"))))`;
  const contents = { 'a.kicad_pcb': text('ESP32-S2'), 'b.kicad_pcb': 'damaged', 'd/c.kicad_pcb': text('ESP32-C3-MINI-1') };
  const read = [];
  const source = { read: async (path) => { read.push(path); return new TextEncoder().encode(contents[path] ?? text('LM358')); } };
  assert.deepEqual((await withC3First(source, files(...Object.keys(contents)))).map((f) => [f.path, f.c3]), [['d/c.kicad_pcb', true], ['b.kicad_pcb', undefined], ['a.kicad_pcb', false]]);
  read.length = 0;
  const many = await withC3First(source, files(...Array.from({ length: 20 }, (_, i) => `${i}.kicad_pcb`), 'x-c3.kicad_pcb'));
  assert.deepEqual([read.length, read[0], many.filter((f) => f.c3 === undefined).length], [8, 'x-c3.kicad_pcb', 13]);
  read.length = 0;
  await withC3First(source, [{ path: 'big.kicad_pcb', size: 20e6 }, { path: 'other.kicad_pcb', size: 2e6 }]);
  assert.deepEqual(read, ['other.kicad_pcb']);
});

test('programs: the one that belongs to the board comes first, and the bytes decide what can run', async () => {
  const list = firmwareIn(listed('labwired-core'), undefined, boardsIn(listed('espurna-board')));
  assert.equal(list[0].path, 'viewer/projects/espurna-v2/firmware.bin');
  const source = { files: listed('labwired-core'), read: async (path, limits) => take(new Blob([read(path)]).stream(), limits) };
  const { good, bad, unchecked } = await checkFirmware(source, list);
  assert.deepEqual(paths(good).sort(), ['crates/core/tests/fixtures/esp32c3-demo.elf', 'crates/wasm/tests/fixtures/esp32c3-hello-world-flash.bin', 'examples/esp32c3-blinky/firmware/esp32c3_blinky.elf', 'viewer/projects/espurna-v2/firmware.bin']);
  assert.match(bad.find((f) => f.path.endsWith('sdfat_raw.elf')).why, /another kind of processor/);
  assert.match(bad.find((f) => f.path.endsWith('esp32c3_rom.bin')).why, /not an ESP32-C3 program/);
  assert.equal(unchecked, 0);
  assert.equal((await checkFirmware({ files: [], read: async () => new Uint8Array(9) }, files(...Array.from({ length: 700 }, (_, i) => `${i}.bin`)))).unchecked, 676);
});

test('a program in three parts, as a build leaves it, is put together, and never from the wrong parts', async () => {
  const flash = read('crates/wasm/tests/fixtures/esp32c3-hello-world-flash.bin');
  const [bootloader, table, app] = [flash.subarray(0, 0x7000), flash.subarray(0x8000, 0x8c00), flash.subarray(0x10000)];
  const from = (contents) => ({ files: files(...Object.keys(contents)), read: async (path, limits) => { if (!contents[path]) throw new Error('missing'); return take(new Blob([contents[path]]).stream(), limits); } });
  for (const [at, names] of [['.pio/build/x/firmware.bin', ['bootloader.bin', 'partitions.bin']], ['fw/build/my.bin', ['bootloader/bootloader.bin', 'partition_table/partition-table.bin']]]) {
    const folder = at.slice(0, at.lastIndexOf('/') + 1);
    const source = from({ [at]: app, [folder + names[0]]: bootloader, [folder + names[1]]: table });
    const list = firmwareIn(source.files);
    assert.deepEqual(paths(list), [at]); // the parts themselves are not on offer
    assert.deepEqual(paths((await checkFirmware(source, list)).good), [at]);
    const { bytes, merged } = await readProgram({ path: at, read: source.read });
    assert.ok(merged && Buffer.from(bytes).equals(flash));
  }
  const alone = from({ 'app.bin': app });
  assert.match((await checkFirmware(alone, firmwareIn(alone.files))).bad[0].why, /only part of the program/);
  await assert.rejects(readProgram({ path: 'app.bin', read: alone.read }), /only part of the program/);
  const s3 = Uint8Array.from(bootloader);
  s3[12] = 9;
  await assert.rejects(readProgram({ path: 'app.bin', read: from({ 'app.bin': app, 'bootloader.bin': s3, 'partitions.bin': table }).read }), /not for an ESP32-C3/);

  const s3Flash = read('tests/fixtures/source-debug/esp32s3-arduino-flash.bin');
  const [s3Boot, s3Table, s3App] = [s3Flash.subarray(0, 0x7000), s3Flash.subarray(0x8000, 0x8c00), s3Flash.subarray(0x10000)];
  const s3Source = from({ 'fw/s3-app.bin': s3App, 'fw/bootloader.bin': s3Boot, 'fw/partitions.bin': s3Table, 'fw/s3-merged.bin': s3Flash, 'fw/esp32-s2.bin': s3Flash, 'fw/esp32-s31.bin': s3Flash });
  const ranked = firmwareIn(s3Source.files);
  assert.ok(ranked.find((f) => f.path === 'fw/s3-merged.bin').score > ranked.find((f) => f.path === 'fw/esp32-s2.bin').score);
  assert.ok(ranked.find((f) => f.path === 'fw/s3-merged.bin').score > ranked.find((f) => f.path === 'fw/esp32-s31.bin').score);
  assert.equal(ranked.find((f) => f.path === 'fw/s3-merged.bin').score, 3);
  const s3Checked = await checkFirmware(s3Source, ranked.filter((f) => !f.path.includes('s2') && !f.path.includes('s31')));
  assert.deepEqual(paths(s3Checked.good).sort(), ['fw/s3-app.bin', 'fw/s3-merged.bin']);
  const s3Joined = await readProgram({ path: 'fw/s3-app.bin', read: s3Source.read });
  assert.equal(s3Joined.merged, true);
  // esp32s3-arduino-flash.bin also includes boot_app0 at 0xe000; compare the three merged regions directly
  assert.ok(Buffer.from(s3Joined.bytes.subarray(0, s3Boot.length)).equals(s3Boot));
  assert.ok(Buffer.from(s3Joined.bytes.subarray(0x8000, 0x8000 + s3Table.length)).equals(s3Table));
  assert.ok(Buffer.from(s3Joined.bytes.subarray(0x10000)).equals(s3App));
});

test('source code: what kind of project it is, and where', () => {
  assert.deepEqual(sourcesIn(listed('labwired-core'), 'viewer'), [{ kind: 'ESP-IDF', folder: 'viewer/projects/espurna-v2/firmware/', about: 'viewer/projects/espurna-v2/firmware/sdkconfig.defaults' }]);
  const kinds = (...list) => sourcesIn(files(...list)).map((p) => `${p.kind}:${p.folder}`);
  assert.deepEqual(kinds('fw/platformio.ini', 'fw/src/src.ino', 'fw/lib/x/examples/y/y.ino', 'fw/CMakeLists.txt', 'fw/sdkconfig'), ['PlatformIO:fw/']);
  assert.deepEqual(kinds('blink/blink.ino', 'c3/c3.ino'), ['Arduino:c3/', 'Arduino:blink/']);
  assert.deepEqual(kinds('CMakeLists.txt', 'main/CMakeLists.txt', 'components/a/CMakeLists.txt', 'components/a/sdkconfig'), ['ESP-IDF:']);
  assert.deepEqual(kinds('CMakeLists.txt', 'README.md'), []); // some other C program
});

test('ESPHome projects are told from other .yaml files, those for this chip first', async () => {
  const config = (chip) => `substitutions:\n  name: x\nesphome:\n  name: \${name}\nesp32:\n  variant: ${chip}\n`;
  const contents = { 'a/six.yaml': config('esp32c6'), 'b/my c3.yaml': config('esp32c3'), 'old.yml': 'esphome:\n  name: x\n  platform: ESP32\n  board: esp32dev\n', 'esp8266.yaml': 'esphome:\n  name: x\nesp8266:\n  board: d1_mini\n', 'other.yaml': 'services:\n  esphome:\n    image: x\n', '.github/ci.yaml': config('esp32c3'), 'b/x.txt': '' };
  const source = { files: files(...Object.keys(contents)), read: async (path) => new TextEncoder().encode(contents[path]) };
  const found = await esphomeIn(source);
  assert.deepEqual(found.map((p) => p.about), ['b/my c3.yaml', 'old.yml', 'a/six.yaml']);
  assert.deepEqual((await esphomeIn(source, 'a')).map((p) => p.about), ['a/six.yaml']);
  const { commands, notes } = howToBuild(found[0], found[0].text);
  assert.deepEqual(commands, ['docker run --rm -v "$PWD"/b:/config ghcr.io/esphome/esphome compile ./\'my c3.yaml\'', 'find ./b/.esphome -name \'*.factory.bin\'']);
  assert.equal(notes.length, 1);
  assert.match(howToBuild(found[2], found[2].text).notes[0], /names the ESP32-C6/);
});

test('the commands fit the project, and names from a repository cannot run anything', () => {
  const clone = { url: 'https://github.com/a/b.git', folder: 'b', commit: SHA };
  const idf = howToBuild({ kind: 'ESP-IDF', folder: 'fw/app/' }, 'CONFIG_IDF_TARGET="esp32s3"\n', clone);
  assert.deepEqual(idf.commands, ['git clone --recursive https://github.com/a/b.git', 'cd b', `git checkout ${SHA}`,
    'docker run --rm -v "$PWD:/project" -w /project/fw/app -u "$(id -u)" -e HOME=/tmp espressif/idf:release-v5.5 idf.py -DIDF_TARGET=esp32c3 build merge-bin']);
  assert.equal(idf.file, 'fw/app/build/merged-binary.bin');
  assert.match(idf.notes[0], /name the ESP32-S3/);
  const pio = howToBuild({ kind: 'PlatformIO', folder: '' }, '[platformio]\ndefault_envs = old\n[env:old]\nboard = esp32dev\n[env:new]\nboard = esp32-c3-devkitm-1\n');
  assert.equal(pio.commands[0], 'pio run -e new');
  assert.match(pio.commands[1], /0x0 \.pio\/build\/new\/bootloader\.bin 0x8000 .*0x10000 \.pio\/build\/new\/firmware\.bin$/);
  assert.match(howToBuild({ kind: 'PlatformIO', folder: '' }, '[env:old]\nboard = esp32dev').notes[0], /None of its environments/);
  assert.equal(howToBuild({ kind: 'Arduino', folder: 'my sketch/' }).commands.at(-1), 'arduino-cli compile --fqbn esp32:esp32:esp32c3 --output-dir out ./\'my sketch\'');
  assert.equal(quoted('a$(reboot)\'b'), '\'a$(reboot)\'\\\'\'b\'');
  assert.equal(quoted('-rf'), '\'-rf\'');
  assert.ok(howToBuild({ kind: 'PlatformIO', folder: '' }, '[env:$(reboot)]\n').commands[0].endsWith('\'$(reboot)\''));
});

test('downloads of a release are listed, but only as links to GitHub', async () => {
  const asset = (name, url = `https://github.com/a/b/releases/download/v1/${name}`) => ({ name, browser_download_url: url });
  github({ '/releases?per_page=5': [{ assets: [asset('c3.bin'), asset('notes.pdf'), asset('x.bin', 'javascript:alert(1)')] }, { assets: [asset('all.zip')] }] });
  assert.deepEqual((await downloads({ owner: 'a', repo: 'b' })).map((a) => a.name), ['c3.bin']);
});

/** A small .zip: { name: bytes }. method 0 is not packed, 8 is */
function zip(contents, { method = 8, flags = 0 } = {}) {
  const [bodies, list] = [[], []];
  let at = 0;
  for (const [name, text] of Object.entries(contents)) {
    const [path, data] = [Buffer.from(name), Buffer.from(text)];
    const packed = method ? deflateRawSync(data) : data;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(path.length, 26); head.writeUInt16LE(3, 28);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(flags, 8); entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(path.length, 28); entry.writeUInt32LE(at, 42);
    bodies.push(head, path, Buffer.alloc(3), packed);
    list.push(entry, path);
    at += 33 + path.length + packed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(contents).length, 10); end.writeUInt32LE(Buffer.concat(list).length, 12); end.writeUInt32LE(at, 16);
  return new File([...bodies, ...list, end, 'a comment'], 'p.zip');
}

test('a .zip is listed and unpacked, packed or not', async () => {
  for (const method of [0, 8]) {
    const source = await openZip(zip({ 'b-main/hw/x.kicad_pcb': 'board '.repeat(500), 'b-main/fw/': '', 'b-main/é.bin': 'abc' }, { method }));
    assert.deepEqual(source.files, [{ path: 'b-main/hw/x.kicad_pcb', size: 3000 }, { path: 'b-main/é.bin', size: 3 }]);
    assert.equal(Buffer.from(await source.read('b-main/hw/x.kicad_pcb')).toString(), 'board '.repeat(500));
    assert.equal((await source.read('b-main/hw/x.kicad_pcb', { only: 7 })).length, 7);
    await assert.rejects(source.read('b-main/hw/x.kicad_pcb', { most: 1000 }), /larger/);
  }
});

test('a .zip with a password, a damaged one and something else are refused', async () => {
  await assert.rejects((await openZip(zip({ a: 'x' }, { flags: 1 }))).read('a'), /password/);
  await assert.rejects(openZip(new File(['not a zip at all, really not'], 'x.zip')), /x\.zip: .*damaged/);
  const good = Buffer.from(await zip({ a: 'some text that is packed' }).arrayBuffer());
  await assert.rejects(openZip(new File([good.subarray(20)], 'x.zip')), /damaged/);
  good.fill(255, 34, 45);
  await assert.rejects((await openZip(new File([good], 'x.zip'))).read('a'), /damaged/);
});

test('a folder is read like a repository', async () => {
  const file = Object.assign(new File(['abc'], 'x.bin'), { webkitRelativePath: 'mine/fw/x.bin' });
  const source = openFolder([file]);
  assert.deepEqual([source.name, source.files], ['mine', [{ path: 'mine/fw/x.bin', size: 3 }]]);
  assert.equal(Buffer.from(await source.read('mine/fw/x.bin')).toString(), 'abc');
});
