// The start page, the settings, and the way from one project to another. The 3D part loads when it is needed.
import catalog from '../../models3d/models.json';
import { circuitOfBoard, isBoard, isCircuit, newCircuit, openProject, programs } from './programs.js';
import { defaults, readSettings, saveSettings } from './settings.js';
import './style.css';

const pictures = import.meta.glob(['../../models3d/preview/*.jpg', '!**/all.jpg'], { query: '?url', import: 'default', eager: true });
const pictureOf = (board) => pictures[`../../models3d/preview/${board}.jpg`];

const $ = (id) => document.getElementById(id);
const store = (() => { try { return localStorage; } catch { return undefined; } })();
let settings = readSettings(store);
let bench; // the module with the board, once loaded
let own; // the project from the visitor's files

const make = (tag, properties, ...children) => {
  const e = Object.assign(document.createElement(tag), properties);
  e.append(...children);
  return e;
};

// ---- start page ----
const card = ({ href, onclick, picture, title, text, tags = [] }) => make(href ? 'a' : 'button', { className: 'card', ...(href ? { href } : { type: 'button', onclick }) },
  picture ? make('img', { src: picture, alt: '', loading: 'lazy' }) : make('span', { className: 'plus', textContent: '+' }),
  make('strong', { textContent: title }), make('span', { textContent: text }),
  make('span', { className: 'tags' }, ...tags.map((t) => make('i', { textContent: t }))));

$('cards').append(
  ...programs.map((p) => card({ href: `#/${p.id}`, picture: p.picture ?? pictureOf(p.board), title: p.title, text: p.summary, tags: p.tags })),
  card({ onclick: () => useOwn({ circuit: newCircuit, ...own?.files }, !own?.files.circuit), title: 'Your own circuit', text: 'Write it as a SPICE circuit, or open one, or open a KiCad board. The pins of the chip connect by name, and every wire can be measured.', tags: ['.cir', '.kicad_pcb'] }),
  card({ onclick: () => $('file').click(), title: 'Your own firmware', text: 'Open an ESP32-C3 program from Arduino or ESP-IDF, or drop it here. It stays on this device.', tags: ['.bin', '.elf'] }),
);
$('boards').append(...catalog.models.map((m) => card({
  href: `#/board/${m.id}`, picture: pictureOf(m.id), title: m.title, text: `${m.board_mm[0]} × ${m.board_mm[1]} mm`,
  tags: [programs.some((p) => p.board === m.id) ? 'runs programs' : '3D and pins'],
})));

// ---- which page ----
async function show() {
  const id = location.hash.replace(/^#\/?/, '');
  const known = programs.some((p) => p.id === id);
  const boardId = catalog.models.find((m) => id === `board/${m.id}`)?.id;
  if (!known && !boardId && !(id === 'own' && own)) {
    if (id) history.replaceState(null, '', '#/');
    document.body.dataset.page = 'start';
    document.title = 'LabWired: run real firmware on a 3D board';
    bench?.leave();
    return;
  }
  document.body.dataset.page = 'bench';
  bench ??= await import('./main.js');
  bench.apply(settings);
  if (known) bench.chooseById(id);
  else if (boardId) bench.chooseBoard(boardId);
  else bench.chooseFile(own);
}
addEventListener('hashchange', show);

/** Show a project made from the visitor's files. Throws if the files cannot be used */
function useOwn(files, edit = false) {
  own = openProject(files);
  $('program-error').hidden = $('start-error').hidden = true;
  if (edit) editCircuit();
  if (location.hash === '#/own') show();
  else location.hash = '#/own';
}

async function open(list) {
  if (!list.length) return;
  const place = document.body.dataset.page === 'bench' ? $('program-error') : $('start-error');
  // a new program keeps the circuit that is open, and the other way round
  const files = location.hash === '#/own' && own ? { ...own.files } : {};
  let name;
  let fromBoard = false;
  try {
    for (const file of list) {
      name = file.name;
      if (isBoard(name)) {
        files.circuit = circuitOfBoard(name, await file.text());
        fromBoard = true;
      } else if (isCircuit(name)) files.circuit = { name, text: await file.text() };
      else files.firmware = { name, bytes: new Uint8Array(await file.arrayBuffer()) };
      openProject(files); // so that the message names the right file
    }
    useOwn(files, fromBoard); // a board needs a look: what is not simulated, and what is plugged in
  } catch (error) {
    place.textContent = `${name}: ${error.message}`;
    place.hidden = false;
  }
}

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
$('edit-circuit').addEventListener('click', editCircuit);
$('add-circuit').addEventListener('click', () => useOwn({ ...(location.hash === '#/own' ? own?.files : {}), circuit: newCircuit }, true));
$('circuit-use').addEventListener('click', () => {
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
$('open').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async (e) => {
  await open([...e.target.files]);
  e.target.value = ''; // so that the same file can be opened again after a new build
});
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  open([...e.dataTransfer.files]);
});

// ---- settings and panels ----
const toggles = [...document.querySelectorAll('.toggle')];
function use(next) {
  settings = next;
  saveSettings(store, settings);
  document.documentElement.dataset.theme = settings.theme;
  $('set-theme').value = settings.theme;
  $('set-detail').value = settings.detail;
  for (const button of toggles) {
    const open = !settings.closed.includes(button.dataset.panel);
    button.setAttribute('aria-expanded', open);
    $(button.dataset.panel).hidden = !open;
  }
  bench?.apply(settings);
}
for (const button of toggles) {
  button.addEventListener('click', () => {
    const { panel } = button.dataset;
    const { closed } = settings;
    use({ ...settings, closed: closed.includes(panel) ? closed.filter((c) => c !== panel) : [...closed, panel] });
  });
}
$('settings-open').addEventListener('click', () => $('settings').showModal());
$('set-theme').addEventListener('change', (e) => use({ ...settings, theme: e.target.value }));
$('set-detail').addEventListener('change', (e) => use({ ...settings, detail: e.target.value }));
$('set-reset').addEventListener('click', () => use(defaults()));
use(settings);
show();
