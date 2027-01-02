// The shell of the program: title bar, menus, docks, dialogs, the start page, and the way from one project to another.
// The 3D part loads when it is needed.
import catalog from '../../models3d/models.json';
import { actions, menus, resultItems } from './actions.js';
import { installAgentApi } from './agent-api.js';
import { commands } from './commands.js';
import { bindControls, keyText } from './controls.js';
import { Docks } from './docks.js';
import { $, isWriting, make } from './dom.js';
import { EXPLAIN } from './explain.js';
import { openFolder, openZip } from './files.js';
import { icon } from './icons.js';
import { setUpImport } from './import.js';
import { readSchematicTree, siblingSchematic } from './kicad-sch.js';
import { menuBar, menuButton } from './menu.js';
import { pageState } from './page-state.js';
import { circuitOfBoard, isBoard, isCircuit, isKiCadOther, newCircuit, openProject, programs } from './programs.js';
import { hasOverrides, isOverridesFile, loadOverrides, parseOverrides, saveOverrides } from './overrides.js';
import { convertHint } from './eda-formats.js';
import { CHOICES } from './result-kinds.js';
import { setUpSearch } from './search.js';
import { defaults, readSettings, saveSettings, withRecent } from './settings.js';
import './css/fonts.css';
import './css/tokens.css';
import './css/base.css';
import './css/shell.css';
import './css/start.css';
import './css/bench.css';
import './css/panels.css';

const pictures = import.meta.glob(['../../models3d/preview/*.jpg', '!**/all.jpg'], { query: '?url', import: 'default', eager: true });
const pictureOf = (board) => pictures[`../../models3d/preview/${board}.jpg`];
const store = (() => { try { return localStorage; } catch { return undefined; } })();
let settings = readSettings(store);
let main; // the module with the board, once loaded
let own; // the project from the visitor's files
const onBench = () => document.body.dataset.page === 'bench';
const bench = () => (onBench() ? main?.bench : undefined);

/** Shows an error at its place, with a button that takes it away */
function complain(place, text) {
  place.replaceChildren(text, make('button', { type: 'button', className: 'icon-only', 'aria-label': 'Close', onclick: () => { place.hidden = true; } }, icon('close')));
  place.hidden = false;
}
const failed = (error) => complain(onBench() ? $('program-error') : $('start-error'), error.message);

// ---- start page ----
const card = ({ href, picture, title, text, tags = [] }) => make('a', { className: 'card', href, title: text },
  picture ? make('img', { src: picture, alt: '', loading: 'lazy' }) : null,
  make('strong', { textContent: title }), make('span', { className: 'about', textContent: text }),
  make('span', { className: 'tags' }, ...tags.map((t) => make('i', { textContent: t }))));

$('cards').append(...programs.map((p) => card({ href: `#/${p.id}`, picture: p.picture ?? pictureOf(p.board), title: p.title, text: p.summary, tags: p.tags })));
$('boards').append(...catalog.models.map((m) => card({
  href: `#/board/${m.id}`, picture: pictureOf(m.id), title: m.title, text: `${m.board_mm[0]} × ${m.board_mm[1]} mm`,
  tags: [programs.some((p) => p.board === m.id) ? 'runs programs' : '3D and pins'],
})));

function showRecent() {
  const known = (address) => address.startsWith('#/import?') || programs.some((p) => address === `#/${p.id}`) || catalog.models.some((m) => address === `#/board/${m.id}`);
  const list = [
    ...(own && !own.address.startsWith('#/import?') ? [{ address: own.address, title: own.title, about: 'open now, not saved' }] : []),
    ...settings.recent.filter((r) => known(r.address)).map((r) => ({ ...r, about: r.address.startsWith('#/import?') ? 'from GitHub' : r.address.startsWith('#/board/') ? 'board' : 'example' })),
  ];
  $('recent').hidden = !list.length;
  $('recent-list').replaceChildren(...list.map(({ address, title, about }) => make('li', {}, make('a', { href: address, title }, icon(about === 'board' ? 'part' : 'file'), make('span', { textContent: title }), make('small', { textContent: about })))));
}

// ---- which page ----
function startPage() {
  document.body.dataset.page = 'start';
  document.title = 'LabWired: run real firmware on a 3D board';
  main?.leave();
  showRecent();
  commands.changed();
}
async function show() {
  const id = location.hash.replace(/^#\/?/, '');
  if (id.startsWith('import?') && own?.address !== location.hash) {
    startPage();
    importer.address(location.hash);
    return;
  }
  const known = programs.find((p) => p.id === id);
  const boardOf = catalog.models.find((m) => id === `board/${m.id}`);
  if (!known && !boardOf && !((id === 'own' || own?.address === location.hash) && own)) {
    if (id) history.replaceState(null, '', '#/');
    startPage();
    return;
  }
  importer.stop(); // the visitor has moved on
  document.body.dataset.page = 'bench';
  if (!main) {
    const loaded = await import('./main.js');
    if (!main) loaded.setUp({ docks, complain, applyOverrides: applyLiveOverrides });
    main = loaded;
  }
  main.apply(settings);
  if (known) main.chooseById(id);
  else if (boardOf) main.chooseBoard(boardOf.id);
  else main.chooseFile(own);
  if (id !== 'own') use(withRecent(settings, { address: location.hash, title: known?.title ?? boardOf?.title ?? own.title }));
  commands.changed();
}
addEventListener('hashchange', show);

/** Show a project made from the visitor's files. Throws if the files cannot be used */
function useOwn(files, edit = false, { address = '#/own', from } = {}) {
  own = { ...openProject(files, from), address };
  $('program-error').hidden = $('start-error').hidden = true;
  if (edit) editCircuit();
  if (location.hash === address) show();
  else if (!onBench() && location.hash.startsWith('#/import')) location.replace(address); // the way back leads to the start page
  else location.hash = address;
}
const importer = setUpImport((files, source) => useOwn(files, Boolean(files.circuit?.from), source));
/** On the page of the visitor's own files, imported or not */
const onOwn = () => Boolean(own) && ['#/own', own.address].includes(location.hash);

function applyLiveOverrides(nextOverrides) {
  if (!onOwn()) return;
  const active = hasOverrides(nextOverrides) ? nextOverrides : undefined;
  const prevCircuit = own.files?.circuit;
  const circuit = prevCircuit?.rawText
    ? circuitOfBoard(prevCircuit.from ?? prevCircuit.name, prevCircuit.rawText, undefined, active)
    : prevCircuit;
  useOwn({ ...own.files, circuit, overrides: active }, false, { address: own.address });
}

async function open(list) {
  if (!list.length) return;
  const place = onBench() ? $('program-error') : $('start-error');
  // a new program keeps the circuit that is open, and the other way round
  const files = onOwn() ? { ...own.files } : {};
  let name;
  let fromBoard = false;
  try {
    const zip = list.find((f) => /\.zip$/i.test(f.name));
    if (zip) return importFiles(openZip(zip));
    if (place === $('start-error')) files.circuit = await importer.board();
    fromBoard = Boolean(files.circuit?.from) && place === $('start-error');
    const overrideFiles = list.filter((f) => isOverridesFile(f.name));
    for (const ovr of overrideFiles) {
      name = ovr.name;
      files.overrides = parseOverrides(await ovr.text());
    }
    const rest = list.filter((f) => !isOverridesFile(f.name));
    const schematics = rest.filter((f) => /\.kicad_sch$/i.test(f.name));
    const hasBoard = rest.some((f) => isBoard(f.name));
    const schByName = new Map(schematics.map((f) => [f.name.toLowerCase(), f]));
    const findUploadedSch = (path) => schByName.get(path.split('/').at(-1).toLowerCase());
    for (const file of rest) {
      name = file.name;
      if (isBoard(name)) {
        const expected = siblingSchematic(name);
        const top = (expected && findUploadedSch(expected)) ?? (schematics.length === 1 && rest.filter((f) => isBoard(f.name)).length === 1 ? schematics[0] : undefined);
        const schematic = top ? await readSchematicTree(top.name, (p) => {
          const match = findUploadedSch(p);
          if (!match) throw new Error(`missing schematic ${p}`);
          return match.text();
        }) : undefined;
        const boardOverrides = files.overrides ?? loadOverrides(name, store);
        if (files.overrides) saveOverrides(name, files.overrides, store);
        files.circuit = circuitOfBoard(name, await file.text(), schematic, boardOverrides ?? undefined);
        if (boardOverrides) files.overrides = boardOverrides;
        fromBoard = true;
      } else if (isKiCadOther(name)) {
        if (hasBoard) continue;
        throw new Error(/\.kicad_sch$/i.test(name) ? 'This is a KiCad schematic. Open the board file (.kicad_pcb) instead, because it says which pins are connected.' : 'Open the .kicad_pcb file of the project.');
      } else if (isCircuit(name)) files.circuit = { name, text: await file.text() };
      else {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const hint = convertHint(name, bytes.subarray(0, 65536));
        if (hint) throw new Error(hint);
        files.firmware = { name, bytes };
      }
      openProject(files); // so that the message names the right file
    }
    if (overrideFiles.length && !hasBoard && files.circuit?.rawText) {
      const boardKey = files.circuit.from ?? files.circuit.name;
      saveOverrides(boardKey, files.overrides, store);
      files.circuit = circuitOfBoard(boardKey, files.circuit.rawText, undefined, files.overrides);
    }
    useOwn(files, fromBoard); // a board needs a look: what is not simulated, and what is plugged in
  } catch (error) {
    complain(place, name ? `${name}: ${error.message}` : error.message);
  }
}

function importFiles(source) {
  const working = importer.files(source); // before the page changes, because that stops an import
  if (onBench()) location.hash = '#/';
  return working;
}
$('folder').addEventListener('change', (e) => {
  if (e.target.files.length) importFiles(openFolder([...e.target.files]));
  e.target.value = '';
});
$('file').addEventListener('change', async (e) => {
  await open([...e.target.files]);
  e.target.value = ''; // so that the same file can be opened again after a new build
});
let dragged = 0;
const dragging = (on) => { dragged = on ? dragged + 1 : 0; document.body.toggleAttribute('data-drop', on); };
addEventListener('dragenter', (e) => e.dataTransfer?.types.includes('Files') && dragging(true));
addEventListener('dragleave', () => { dragged -= 1; if (dragged <= 0) dragging(false); });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  dragging(false);
  open([...e.dataTransfer.files]);
});

// ---- the circuit as text ----
function editCircuit() {
  const { name, text, left = [], from } = own.files.circuit ?? newCircuit;
  $('circuit-left').hidden = !left.length;
  $('circuit-left').open = Boolean(left.length);
  $('circuit-left-title').textContent = `${left.length} ${left.length === 1 ? 'part' : 'parts'} of ${from} not simulated`;
  $('circuit-left-list').replaceChildren(...left.map((p) => make('li', {}, make('b', { textContent: p.ref }), ` ${p.value}: ${p.why}`)));
  $('circuit-name').textContent = name;
  $('circuit-text').value = text;
  $('circuit-error').hidden = true;
  $('circuit-editor').showModal();
}
$('circuit-use').addEventListener('click', () => {
  if ($('circuit-text').value === own.files.circuit.text) return $('circuit-editor').close(); // an imported project keeps its address
  try {
    useOwn({ ...own.files, circuit: { ...own.files.circuit, name: $('circuit-name').textContent, text: $('circuit-text').value } });
    $('circuit-editor').close();
  } catch (error) {
    $('circuit-error').textContent = error.message;
    $('circuit-error').hidden = false;
  }
});
$('circuit-save').addEventListener('click', () => {
  const href = URL.createObjectURL(new Blob([$('circuit-text').value], { type: 'text/plain' }));
  make('a', { href, download: $('circuit-name').textContent }).click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
});
$('circuit-cancel').addEventListener('click', () => $('circuit-editor').close());

// ---- settings ----
function use(next) {
  settings = next;
  saveSettings(store, settings);
  document.documentElement.dataset.theme = settings.theme;
  $('set-theme').value = settings.theme;
  $('set-detail').value = settings.detail;
  docks.use(settings);
  main?.apply(settings);
}
const change = (what) => {
  use({ ...settings, ...what });
  commands.changed();
};
$('set-theme').addEventListener('change', (e) => change({ theme: e.target.value }));
$('set-detail').addEventListener('change', (e) => change({ detail: e.target.value }));
$('set-reset').addEventListener('click', () => change({ ...defaults(), recent: settings.recent }));

// ---- docks, commands, menus, keys ----
const docks = new Docks({ changed: change, shown: () => {
  bench()?.redraw();
  commands.changed();
} });
use(settings);

const things = (text) => {
  const { contents } = bench() ?? {};
  if (!contents) return [];
  const has = (...said) => text.toLowerCase().split(/\s+/).every((word) => said.join(' ').toLowerCase().includes(word));
  return [['part', 'Part'], ['net', 'Net'], ['pin', 'Pin']].flatMap(([kind, group]) => contents[`${kind}s`]
    .filter((t) => has(t.id, t.value ?? '', t.header ?? '', group))
    .map((t) => ({ title: `${t.id}${t.value ? ` ${t.value}` : ''}`, group, icon: kind, run: () => commands.run(`select.${kind}`, { [kind]: t.id }) })));
};
const search = setUpSearch(commands, things, failed);
commands.add(...actions({
  bench,
  docks,
  search: () => search.open(),
  dialog: (id) => $(id).showModal(),
  theme: () => settings.theme,
  setTheme: (theme) => change({ theme }),
  files: {
    open: () => $('file').click(),
    folder: () => $('folder').click(),
    focusImport: () => {
      if (onBench()) {
        location.hash = '#/';
        startPage();
      }
      $('import').scrollIntoView({ block: 'nearest' });
      $('import-hw').focus({ preventScroll: true });
    },
    newCircuit: () => useOwn({ ...(onOwn() ? own.files : {}), circuit: newCircuit }, true),
    canEdit: () => onOwn() && Boolean(own.files.circuit),
    edit: editCircuit,
    start: () => { location.hash = '#/'; },
  },
}));
installAgentApi({ commands, state: () => pageState(bench()) });
menuBar($('menus'), menus({ bench, theme: () => settings.theme }), commands, failed);
menuButton($('result-choice'), resultItems, commands, failed);
bindControls(document, commands, failed);
commands.watch(() => {
  const now = CHOICES.find((r) => r.name === (bench()?.results.name ?? 'none'));
  const button = $('result-choice');
  if (button.dataset.result === now.name) return;
  button.dataset.result = now.name;
  button.replaceChildren(icon(now.name === 'none' ? 'result' : now.name), make('span', {}, make('span', { className: 'word', textContent: 'Results: ' }), now.title), icon('chevron-down'));
});
$('search-open').append(make('kbd', { textContent: keyText('Mod+K') }));
$('project-switch').append(icon('chevron-down'));
$('keys-list').append(make('tbody', {}, ...[
  ...commands.list().filter((c) => c.keys).map((c) => [c.id === 'sim.run' ? 'Run, pause or continue' : c.title, keyText(c.keys)]),
  ['Turn the board', 'Drag'], ['Closer or further away', 'Scroll'], ['Select a part, a net or a pin', 'Click'], ['Hold a button of the board', 'Press and hold'], ['Place the black lead of the probe', 'Shift+Click'],
].map(([title, keys]) => make('tr', {}, make('th', { scope: 'row', textContent: title }), make('td', {}, make('kbd', { textContent: keys }))))));

addEventListener('keydown', (e) => {
  if (e.defaultPrevented || document.querySelector('dialog[open]') || (isWriting(e.target) && !e.ctrlKey && !e.metaKey)) return;
  // the space bar works the control that has the focus
  if (e.key === ' ' && e.target.closest?.('button, a, summary, input, [role=row], [role=tab], [role=separator]')) return;
  if (commands.press(e)) e.preventDefault();
});

// ---- explanations ----
const about = make('div', { id: 'explain', popover: 'auto', role: 'note' });
document.body.append(about);
for (const button of document.querySelectorAll('[data-explain]')) {
  button.append(icon('info'));
  button.classList.add('icon-only');
  button.setAttribute('aria-label', 'What this means');
  button.title = 'What this means';
  button.addEventListener('click', (e) => {
    e.preventDefault(); // it stands in a heading that folds
    about.textContent = EXPLAIN[button.dataset.explain];
    about.showPopover({ source: button });
    const at = button.getBoundingClientRect();
    about.style.left = `${Math.max(8, Math.min(at.left, innerWidth - about.offsetWidth - 8))}px`;
    about.style.top = `${Math.min(at.bottom + 4, innerHeight - about.offsetHeight - 8)}px`;
  });
}
show();
