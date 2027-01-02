// The part of the start page that brings in a whole project: from GitHub, a .zip or a folder.
import { boardsIn, checkFirmware, esphomeIn, firmwareIn, howToBuild, readProgram, sourcesIn, withC3First } from './candidates.js';
import { addressOf, downloads, nameOf, openRepository, pageOf, readAddress, readFile } from './github.js';
import { readSchematicTree, siblingSchematic } from './kicad-sch.js';
import { circuitOfBoard } from './programs.js';

const SHOWN = 8; // of a long list
const $ = (id) => document.getElementById(id);
const fileName = (path) => path.split('/').at(-1);
const size = (bytes) => (bytes < 1e6 ? `${Math.ceil(bytes / 1000)} kB` : `${(bytes / 1e6).toFixed(1)} MB`);
// text from a repository only ever becomes text or a checked link, never HTML
const make = (tag, properties, ...children) => {
  const e = Object.assign(document.createElement(tag), properties);
  e.append(...children);
  return e;
};
const link = (href, textContent) => make('a', { href, textContent, target: '_blank', rel: 'noopener noreferrer' });
const list = (items) => make('ul', {}, ...items.map((i) => make('li', {}, i)));

/** use(files, { address, from }): open the project. from: where its files came from, in words */
export function setUpImport(use) {
  let turn = 0; // a newer import makes an older one stop
  let hardware; // where the files on offer come from
  let firmware;
  let missing = false; // the program has to come from this computer, for the board that is chosen
  let kept; // that board as a circuit, while a .zip is opened for its program

  function say(status, error = '') {
    $('import-status').textContent = status;
    $('import-error').textContent = error;
    $('import-error').hidden = !error;
  }
  /** Runs one step, unless a newer one has begun by the time it is done */
  async function step(status, action) {
    const mine = (turn += 1);
    const current = () => mine === turn;
    say(status);
    $('import-go').disabled = $('import-open').disabled = true;
    try {
      await action(current);
    } catch (error) {
      if (current()) say('', error.message);
    } finally {
      if (current()) $('import-go').disabled = $('import-open').disabled = false;
    }
  }
  function clear() {
    $('import-choice').hidden = true;
    $('import-found').replaceChildren();
    $('import-notes').replaceChildren();
    $('import-build').replaceChildren();
    missing = false;
    kept = undefined;
    $('import').scrollIntoView();
  }

  const placeOf = (source, path) => (source?.place && path ? { ...source.place, path } : undefined);
  const said = (label, place) => (place ? [`${label} from ${nameOf(place)}, commit ${place.commit.slice(0, 7)}`] : []);

  // a problem with one file has to say which one
  const named = (f, action) => action().catch((error) => { throw new Error(`${fileName(f.path)}: ${error.message}`); });
  const circuitFrom = (hw) => named(hw, async () => {
    const pcbText = new TextDecoder().decode(await hw.read(hw.path));
    const entry = siblingSchematic(hw.path);
    const findFile = (path) => hw.files?.find((f) => f.path.toLowerCase() === path.toLowerCase())?.path;
    const top = entry && findFile(entry);
    const schematic = top ? await readSchematicTree(top, async (path) => {
      const actual = findFile(path);
      if (!actual) throw new Error(`missing schematic ${path}`);
      return new TextDecoder().decode(await hw.read(actual));
    }) : undefined;
    return circuitOfBoard(fileName(hw.path), pcbText, schematic);
  });
  const waiting = () => (missing ? pick(hardware, $('import-hw-file').value) : undefined);

  /** hw, fw: { path, place, read(path, limits) }, or undefined */
  async function load(hw, fw, current) {
    say(`Getting ${[hw, fw].filter(Boolean).map((f) => fileName(f.path)).join(' and ')}…`);
    const [circuit, program] = await Promise.all([
      hw ? circuitFrom(hw) : kept,
      fw && named(fw, () => readProgram(fw)),
    ]);
    if (!current()) return;
    const files = { ...(circuit && { circuit }), ...(program && { firmware: { name: fileName(fw.path), bytes: program.bytes } }) };
    const places = { hw: hw?.place, fw: fw?.place };
    // an address can only bring back what is on GitHub
    const all = (hw ? hw.place : !kept) && (!fw || fw.place);
    use(files, { address: all ? addressOf(places) : undefined, from: [...said('Board', places.hw), ...said(program?.merged ? 'Program, joined with the bootloader and partition table next to it,' : 'Program', places.fw)].join('. ') });
    say('');
  }
  const pick = (source, path) => (path ? { path, place: placeOf(source, path), read: source.read, files: source.files } : undefined);

  const chipLabel = (f) => (f.chip ? `, ${f.chip}` : f.c3 === false ? ', circuit only (no known chip)' : '');
  const options = (files, none) => [...files.map((f) => make('option', { value: f.path, textContent: `${f.path} (${size(f.size)}${chipLabel(f)})` })), make('option', { value: '', textContent: none })];

  /** Look through the files, then go on if there is nothing to decide */
  async function choose(hw, fw, current, one) {
    [hardware, firmware] = [hw, fw];
    say('Looking through the files…');
    let boards = hw ? boardsIn(hw.files, hw.path) : [];
    // in one shared repository the link leads to the board, so the program can be anywhere in it
    const path = one && !/\.(bin|elf)$/i.test(fw.path) ? undefined : fw.path;
    const found = firmwareIn(fw.files, path, boards);
    const [{ good, bad, unchecked }, looked] = await Promise.all([
      checkFirmware(fw, found),
      boards.length > 1 ? withC3First(hw, boards) : boards,
    ]);
    if (!current()) return;
    boards = looked.length === 1 && good.length === 1 && looked[0].c3 === undefined ? await withC3First(hw, looked) : looked;
    if (!current()) return;
    // the only board that can run is no choice
    const able = boards.every((b) => b.c3 !== undefined) ? boards.filter((b) => b.c3) : boards;
    if (able.length === 1 && good.length === 1) return load(pick(hw, able[0].path), pick(fw, good[0].path), current);
    if (!hw?.place && !boards.length && good.length === 1) return load(undefined, pick(fw, good[0].path), current);

    const parts = [hw, ...(one ? [] : [fw])].filter(Boolean);
    say('');
    $('import-hw-file').replaceChildren(...options(boards, kept ? 'The board from before' : 'No board of my own: use the ESP32-C3 SuperMini'));
    $('import-fw-file').replaceChildren(...options(good, 'No program yet: run the Blink example'));
    $('import-found').replaceChildren(...parts.map((s) => make('p', {}, s.place ? link(pageOf(s.place, 'tree'), `${s.name}, commit ${s.place.commit.slice(0, 7)}`) : make('b', { textContent: s.name }), `: ${s.files.length} files`)));
    $('import-notes').replaceChildren(...[
      ...(hw && !boards.length ? ['No KiCad board (.kicad_pcb) was found.'] : []),
      ...(boards.length && !able.length ? ['None of these boards has a chip that can run programs here yet. You can still open any board to simulate its circuit.'] : []),
      ...(good.length ? [] : ['No ready-built ESP32-C3 or ESP32-S3 program was found.']),
      ...(unchecked ? [`Only the ${found.length - unchecked} likeliest of ${found.length} program files were checked. To see others, import a link to their folder.`] : []),
      ...(parts.some((s) => s.cut) ? ['GitHub did not list all files, because there are too many. Import a link to the right folder instead.'] : []),
    ].map((t) => make('p', { textContent: t })));
    if (bad.length) {
      $('import-notes').append(make('details', {}, make('summary', { textContent: `${bad.length} program ${bad.length === 1 ? 'file' : 'files'} cannot run here` }),
        list(bad.map((f) => `${f.path}: ${f.why.split('. ')[0].replace(/\.$/, '')}`))));
    }
    $('import-choice').hidden = !boards.length && !good.length;
    if (!good.length) await help(fw, path, current);
  }

  /** There is no program to run, so say how to get one */
  async function help(source, path, current) {
    const [project, ...others] = [...sourcesIn(source.files, path), ...await esphomeIn(source, path)];
    if (!current()) return;
    const place = source.place;
    // both answers are extras: without them the rest still helps
    const [ready, about] = await Promise.all([
      place ? downloads(place).catch(() => []) : [],
      project?.text ?? (project?.about ? source.read(project.about, { most: 1e6 }).then((b) => new TextDecoder().decode(b)).catch(() => '') : ''),
    ]);
    if (!current()) return;
    const parts = [];
    if (ready.length) {
      parts.push(make('h3', { textContent: 'Files from the releases' }),
        make('p', { textContent: 'If there is a program for the ESP32-C3 or ESP32-S3 among these, download it, then open it below. GitHub does not let this page fetch it for you.' }),
        list(ready.slice(0, SHOWN).map((a) => link(a.url, a.name))));
      if (ready.length > SHOWN) parts.push(make('p', {}, link(`${pageOf({ ...place, commit: undefined })}/releases`, `All ${ready.length} files`)));
    }
    if (project) {
      const { commands, file, notes } = howToBuild(project, about, place && { url: `${pageOf({ ...place, commit: undefined })}.git`, folder: place.repo, commit: place.commit });
      parts.push(make('h3', { textContent: `Source code for ${project.kind}${project.folder || project.text ? ` in ${project.text ? project.about : project.folder}` : ''}` }),
        make('p', { textContent: 'This page cannot turn source code into a program. You can do that on your own computer, in a terminal on Linux, macOS or WSL. It runs the project\'s own build scripts, so do it only if you trust the project.' }),
        make('pre', { textContent: commands.join('\n'), tabIndex: 0 }),
        make('p', { textContent: `Then open this file below: ${file}` }),
        ...notes.map((t) => make('p', { className: 'hint', textContent: t })));
      if (others.length) parts.push(make('p', { className: 'hint', textContent: `Other projects here: ${others.slice(0, SHOWN).map((p) => `${(p.text ? p.about : p.folder) || 'top folder'} (${p.kind})`).join(', ')}${others.length > SHOWN ? ` and ${others.length - SHOWN} more` : ''}. For one of these, import a link to its folder.` }));
    }
    if (!project && !ready.length) parts.push(make('p', { textContent: 'No Arduino, PlatformIO, ESP-IDF or ESPHome project was found either. If you have the program as a file, open it below.' }));
    parts.push(make('button', { type: 'button', textContent: 'Open the program file…', onclick: () => $('file').click() }));
    $('import-build').replaceChildren(...parts);
    missing = true;
  }

  $('import-form').addEventListener('submit', (e) => {
    e.preventDefault();
    clear();
    const [hw, fw] = [$('import-hw').value.trim(), $('import-fw').value.trim()];
    step('Asking GitHub for the list of files…', async (current) => {
      if (!hw && !fw) throw new Error('Paste a link to a repository on GitHub first.');
      const [a, b] = await Promise.all([hw && openRepository(hw), fw && fw !== hw && openRepository(fw)]);
      if (current()) await choose(a || undefined, b || a, current, !b);
    });
  });
  $('import-choice').addEventListener('submit', (e) => {
    e.preventDefault();
    step('', async (current) => {
      const [hw, fw] = [pick(hardware, $('import-hw-file').value), pick(firmware, $('import-fw-file').value)];
      if (!hw && !fw) throw new Error('Choose a board, a program, or both.');
      await load(hw, fw, current);
    });
  });

  return {
    /** A .zip or a folder, as { name, files, read } */
    files: (opening) => {
      const board = waiting();
      clear();
      return step('Reading the files…', async (current) => {
        const source = await opening;
        kept = board && await circuitFrom(board);
        if (current()) await choose(source, source, current, true);
      });
    },
    /** An address such as #/import?hw=owner/repo/board.kicad_pcb@commit. Asks GitHub for just those files */
    address: (hash) => {
      clear();
      return step('Getting the files from GitHub…', async (current) => {
        const { hw, fw } = readAddress(hash);
        const at = (place) => place && { path: place.path, place, read: (path, limits) => readFile({ ...place, path }, limits) };
        await load(at(hw), at(fw), current);
      });
    },
    /** The board that a program from this computer belongs to, as a circuit. Undefined if none waits */
    board: async () => (waiting() ? circuitFrom(waiting()) : undefined),
    stop: () => { turn += 1; say(''); $('import-go').disabled = $('import-open').disabled = false; },
  };
}
