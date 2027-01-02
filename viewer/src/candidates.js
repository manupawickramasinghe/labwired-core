// Which files of a project can be opened here: boards, ready-built programs, and the source code of programs.
import { C3, NO_CHIP } from './chips.js';
import { espChipOf, identify, isAppOnly, merge } from './firmware.js';
import { circuitFromBoard } from './kicad-parts.js';
import { readBoard } from './kicad.js';

const CHECKED = 24; // programs to look into, because a repository can hold hundreds of .bin files
const FIRMWARE_MOST = 16 * 1024 * 1024;
const START = 0x10001; // enough of a flash image to tell what it is
const START_ELF = 1024 * 1024; // and of an .elf

const folderOf = (path) => path.slice(0, path.lastIndexOf('/') + 1);
const inside = (files, path) => files.filter((f) => !path || f.path === path || f.path.startsWith(`${path}/`));
/** What a link points to: a folder, a file, or something next to a file, such as the schematic of a board */
function near(files, path, wanted) {
  const found = inside(files, path).filter(wanted);
  const folder = folderOf(path ?? '');
  return found.length || !files.some((f) => f.path === path) ? found : files.filter((f) => f.path.startsWith(folder) && wanted(f));
}
const depth = (path) => path.split('/').length;
const byPath = (a, b) => depth(a.path) - depth(b.path) || a.path.localeCompare(b.path, 'en', { numeric: true });

const COPY = /(^|\/)(_autosave-|#auto_saved|_saved_|\.history\/|[^/]*-backups?\/|backups?\/|\.)/i;
const LIBRARY = /(^|\/)(libs?|library|libraries|[^/]*\.pretty|[^/]*\.3dshapes|templates?|node_modules)\//i;

/** KiCad boards. Those in library folders only if there is no other */
export function boardsIn(files, path) {
  const boards = near(files, path, (f) => /\.kicad_pcb$/i.test(f.path) && !COPY.test(f.path)).sort(byPath);
  const own = boards.filter((f) => !LIBRARY.test(f.path));
  return own.length ? own : boards;
}

const [LOOKED, LOOKED_BYTES] = [8, 12 * 1024 * 1024]; // boards to look into, because each one is a download

/** Look which boards have the chip that can run here, and put those first. -> the boards, with c3: true, false, or undefined if nobody looked */
export async function withC3First(source, boards) {
  let bytes = 0;
  // the likelier ones first, in case there are too many
  const order = [...boards].sort((a, b) => /c3|s3(?!\d)/i.test(b.path) - /c3|s3(?!\d)/i.test(a.path)).filter((f) => {
    const fits = bytes + f.size <= LOOKED_BYTES;
    if (fits) bytes += f.size;
    return fits;
  }).slice(0, LOOKED);
  const known = new Map(await Promise.all(order.map(async (f) => {
    const board = await source.read(f.path).then((b) => readBoard(new TextDecoder().decode(b))).catch(() => null);
    if (!board) return [f, undefined];
    try {
      return [f, circuitFromBoard(board).kind];
    } catch {
      return [f, undefined];
    }
  })));
  const rank = (f) => (f.chip === C3.name ? 0 : f.c3 === true ? 1 : f.c3 === false ? 3 : 2);
  return boards.map((f) => {
    const kind = known.get(f);
    return { ...f, c3: kind === undefined ? undefined : kind !== NO_CHIP, chip: kind === undefined ? undefined : kind === NO_CHIP ? null : kind.name };
  }).sort((a, b) => rank(a) - rank(b));
}

const COMMON = new Set(['bin', 'elf', 'board', 'boards', 'pcb', 'kicad', 'hardware', 'firmware', 'esp32', 'esp', 'the', 'main', 'src', 'project', 'projects', 'build']);
const words = (text) => new Set(text.toLowerCase().split(/[^a-z\d]+/).filter((w) => w.length > 2 && !COMMON.has(w)));

const PART = /(^|\/)(bootloader|partitions?|partition-table|boot_app0|ota_data_initial|spiffs|littlefs)\.(bin|elf)$|(^|\/)CMakeFiles\//i;

/** The likeliest first: names shared with the board, then this chip, then whole flash images */
export function firmwareIn(files, path, boards = []) {
  const known = words(boards.map((b) => b.path).join(' '));
  const score = ({ path: p }) => 3 * [...words(p)].filter((w) => known.has(w)).length
    + (/c3|s3(?!\d)/i.test(p) ? 2 : 0) + (/merged|factory|flash/i.test(p) ? 1 : 0)
    - (/esp8266|esp32-?(s[0-24-9]|s3\d|c[25-9]|h\d|p\d)|stm32|rp2040|nrf5|avr/i.test(p) ? 4 : 0) - (/(^|\/)(tests?|fixtures)\//i.test(p) ? 1 : 0);
  return near(files, path, (f) => /\.(bin|elf)$/i.test(f.path) && !PART.test(f.path)).map((f) => ({ ...f, score: score(f) })).sort((a, b) => b.score - a.score || byPath(a, b));
}

/** Where PlatformIO and ESP-IDF leave the bootloader and the partition table that belong to an app */
const besides = (path) => {
  const sets = [['bootloader.bin', 'partitions.bin'], ['bootloader/bootloader.bin', 'partition_table/partition-table.bin']].map((names) => names.map((n) => folderOf(path) + n));
  return path.includes('.pio/') ? sets : sets.reverse(); // the likelier first
};

/** A program that can run, if need be put together from the files next to it. -> { bytes, merged } */
export async function readProgram({ path, read }) {
  const bytes = await read(path, { most: FIRMWARE_MOST });
  if (isAppOnly(bytes)) {
    for (const names of besides(path)) {
      const parts = await Promise.all(names.map((n) => read(n, { most: START }))).catch(() => null);
      if (parts) return { bytes: merge(...parts, bytes), merged: true };
    }
  }
  identify(bytes, espChipOf(bytes) ?? C3); // refuses what cannot run
  return { bytes, merged: false };
}

/** Look into the files, because a name says nothing sure. -> { good, bad: [{ path, why }], unchecked } */
export async function checkFirmware(source, list) {
  const some = list.slice(0, CHECKED);
  const has = new Set(source.files.map((f) => f.path));
  const results = await Promise.all(some.map(async (f) => {
    try {
      if (f.size > FIRMWARE_MOST) throw new Error('This file is larger than 16 MB, the most an ESP32-C3 or ESP32-S3 can hold.');
      const start = await source.read(f.path, { only: START });
      if (isAppOnly(start) && besides(f.path).some((names) => names.every((n) => has.has(n)))) return f;
      const chip = espChipOf(start) ?? C3;
      if (identify(start, chip) === 'elf') identify(await source.read(f.path, { only: START_ELF }), chip);
      return f;
    } catch (error) {
      return { ...f, why: error.message };
    }
  }));
  return { good: results.filter((f) => !f.why), bad: results.filter((f) => f.why), unchecked: list.length - some.length };
}

const NOT_OWN = /(^|\/)(\.pio|managed_components|components|libs?|libraries|node_modules|build|tests?)\//i;

/** Folders with the source code of a program. -> [{ kind, folder, about }]. about: the file that may name the chip */
export function sourcesIn(files, path) {
  const all = inside(files, files.some((f) => f.path === path) ? folderOf(path).slice(0, -1) : path);
  const has = new Set(all.map((f) => f.path));
  const found = new Map();
  const add = (kind, folder, about) => !NOT_OWN.test(folder) && !found.has(folder) && found.set(folder, { kind, folder, about });
  const each = (name, action) => all.filter((f) => f.path.split('/').at(-1) === name).forEach((f) => action(folderOf(f.path)));
  each('platformio.ini', (folder) => add('PlatformIO', folder, `${folder}platformio.ini`));
  each('CMakeLists.txt', (folder) => {
    const settings = ['sdkconfig.defaults', 'sdkconfig'].map((n) => folder + n).find((f) => has.has(f));
    if (settings || ['main/CMakeLists.txt', 'main/idf_component.yml'].some((n) => has.has(folder + n))) add('ESP-IDF', folder, settings);
  });
  // the parts of a PlatformIO or ESP-IDF project are not projects of their own
  const within = (folder) => [...found.values()].some((p) => p.kind !== 'Arduino' && folder.startsWith(p.folder));
  all.filter((f) => /\.ino$/i.test(f.path)).forEach((f) => !within(folderOf(f.path)) && add('Arduino', folderOf(f.path)));
  const supported = (p) => (/c3|s3(?!\d)/i.test(p.folder) ? 0 : 1);
  return [...found.values()].sort((a, b) => supported(a) - supported(b) || depth(a.folder) - depth(b.folder) || a.folder.localeCompare(b.folder));
}

const YAMLS = 12; // to look into, because .yaml files are used for many other things
const YAML_MOST = 200_000;

/** ESPHome projects: a .yaml that says esphome: and names an ESP32. In the same form as above, with the text of the file */
export async function esphomeIn(source, path) {
  const supported = (text) => (/c3|s3(?!\d)/i.test(text) ? 0 : 1);
  const list = near(source.files, path, (f) => /\.ya?ml$/i.test(f.path) && f.size < YAML_MOST && !/(^|\/)\.|secrets\.|compose|kibot|mkdocs/i.test(f.path))
    .sort((a, b) => supported(a.path) - supported(b.path) || byPath(a, b)).slice(0, YAMLS);
  const found = await Promise.all(list.map(async (f) => ({ kind: 'ESPHome', folder: folderOf(f.path), about: f.path, text: await source.read(f.path, { most: YAML_MOST }).then((b) => new TextDecoder().decode(b)).catch(() => '') })));
  return found.filter(({ text }) => /^esphome:/m.test(text) && /^esp32:|^\s+platform:\s*ESP32\b/im.test(text)).sort((a, b) => supported(a.text) - supported(b.text));
}

/** Names from a repository end up in commands that people paste into a terminal */
export const quoted = (text) => (/^[\w./][\w./-]*$/.test(text) ? text : `'${text.replaceAll('\'', '\'\\\'\'')}'`);

const DOCKER = 'espressif/idf:release-v5.5';
const chipName = (id) => id.toUpperCase().replace(/^ESP32(?=[A-Z])/, 'ESP32-');

/** How to make the file on one's own computer. text: the project's `about` file, clone: how to get the files if they are not there yet */
export function howToBuild({ kind, folder, about }, text = '', clone) {
  const start = clone ? [`git clone --recursive ${clone.url}`, `cd ${quoted(clone.folder)}`, `git checkout ${clone.commit}`] : [];
  const at = folder ? quoted(folder.replace(/\/$/, '')) : '';
  const cd = at ? [`cd ./${at}`] : [];
  const result = (file) => `${folder}${file}`;
  if (kind === 'ESP-IDF') {
    const chip = /^\s*CONFIG_IDF_TARGET="(\w+)"/m.exec(text)?.[1];
    return {
      commands: [...start, `docker run --rm -v "$PWD:/project" -w /project${at && `/${at}`} -u "$(id -u)" -e HOME=/tmp ${DOCKER} idf.py -DIDF_TARGET=esp32c3 build merge-bin`],
      file: result('build/merged-binary.bin'),
      notes: [...(chip && chip !== 'esp32c3' ? [`Its settings name the ${chipName(chip)}, so it probably does not fit an ESP32-C3.`] : []),
        'This uses Espressif\'s official Docker image. If the project asks for another version of ESP-IDF, put that in place of v5.5.'],
    };
  }
  if (kind === 'ESPHome') {
    const chip = /^\s+variant:\s*["']?(\w+)/m.exec(text)?.[1].toLowerCase() ?? /^\s+board:\s*.*?(c3|c6|s2|s3|h2)/im.exec(text)?.[1].toLowerCase().replace(/^/, 'esp32');
    return {
      commands: [...start, `docker run --rm -v "$PWD"${at && `/${at}`}:/config ghcr.io/esphome/esphome compile ./${quoted(about.slice(folder.length))}`, `find ./${at && `${at}/`}.esphome -name '*.factory.bin'`],
      file: 'the one that the last command names',
      notes: [...(chip && chip !== 'esp32c3' ? [`It names the ${chipName(chip)}, so it probably does not fit an ESP32-C3.`] : []),
        'This uses ESPHome\'s official Docker image. If the file has lines with !secret, first write secrets.yaml next to it, with those names and values.'],
    };
  }
  if (kind === 'PlatformIO') {
    const all = text.split(/^\s*(?=\[)/m).map((s) => ({ name: /^\[env:([^\]\r\n]+)\]/.exec(s)?.[1].trim(), text: s })).filter((s) => s.name);
    const c3 = all.filter((s) => /c3/i.test(s.text));
    const env = quoted((c3[0] ?? all[0])?.name ?? 'NAME');
    const out = `.pio/build/${env}`;
    return {
      commands: [...start, ...cd, `pio run -e ${env}`,
        `pio pkg exec -p tool-esptoolpy -- esptool.py --chip esp32c3 merge_bin -o merged.bin 0x0 ${out}/bootloader.bin 0x8000 ${out}/partitions.bin 0x10000 ${out}/firmware.bin`],
      file: result('merged.bin'),
      notes: [...(all.length && !c3.length ? ['None of its environments names an ESP32-C3, so it probably does not fit this chip.'] : []),
        ...(c3.length > 1 ? [`It has more environments for this chip: ${c3.slice(1, 6).map((s) => s.name).join(', ')}.`] : []),
        'This needs PlatformIO. The second command joins the parts of the program into one file.'],
    };
  }
  return {
    commands: [...start, 'arduino-cli core install esp32:esp32 --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json',
      `arduino-cli compile --fqbn esp32:esp32:esp32c3 --output-dir out ${at ? `./${at}` : '.'}`],
    file: 'the file in "out" that ends in .merged.bin',
    notes: ['This needs arduino-cli. If a library is missing, add it with: arduino-cli lib install "its name".'],
  };
}
