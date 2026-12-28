import catalog from '../../models3d/models.json';
import { Board } from './board.js';
import { openProgram, programs } from './programs.js';
import { SerialText } from './serial.js';
import { Waves, drawScope } from './waves.js';
import { BoardScene } from './scene.js';
import './style.css';

const files = import.meta.glob('../../models3d/glb/*.glb', { query: '?url', import: 'default', eager: true });
const $ = (id) => document.getElementById(id);

const model = catalog.models[0];
const board = new Board(model);
const levels = [['Off', null], ['Low', 0], ['High', 1]];

$('title').textContent = model.title;
$('size').textContent = `${model.board_mm[0]} × ${model.board_mm[1]} mm`;
$('credit').textContent = `${model.source.credit} (${model.source.license})`;
$('credit').href = model.source.repo;

for (const gpio of board.gpios) {
  const pin = model.pins.find((p) => p.gpio === gpio);
  const users = Object.values(model.parts).filter((p) => p.gpio === gpio).map((p) => p.name);
  const row = document.createElement('fieldset');
  row.className = 'pin';
  const legend = document.createElement('legend');
  legend.textContent = `GPIO${gpio}`;
  row.append(legend);
  if (users.length) row.append(Object.assign(document.createElement('span'), { className: 'use', textContent: users.join(', ') }));
  const set = Object.assign(document.createElement('span'), { className: 'levels' });
  for (const [text, level] of levels) {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: `gpio${gpio}`, checked: level === null });
    input.addEventListener('change', () => board.setLevel(gpio, level));
    label.append(input, text);
    set.append(label);
  }
  row.append(set);
  row.dataset.pin = pin.name;
  $('pins').append(row);
}

let scene;
try {
  scene = new BoardScene($('view'));
  await scene.load(board, files[`../../models3d/glb/${model.id}.glb`]);
} catch (error) {
  $('status').textContent = `The 3D view could not start: ${error.message}`;
  throw error;
}
$('status').remove();

const showLeds = () => board.leds.forEach((led) => scene.setLed(led.key, board.isLit(led)));
board.onChange((gpio, level) => {
  showLeds();
  const index = levels.findIndex(([, l]) => l === level);
  document.getElementsByName(`gpio${gpio}`)[index].checked = true;
});
showLeds();

const labels = model.pins.map((pin) => {
  const tag = Object.assign(document.createElement('span'), { className: 'tag', textContent: pin.name });
  $('labels').append(tag);
  return { pin, tag };
});
function placeLabels() {
  if (!$('show-labels').checked) return;
  // names stand outside the board, whichever way it is turned
  const placed = labels.map(({ pin, tag }) => ({ pin, tag, ...scene.pinOnScreen(pin) }));
  const middle = (side) => {
    const own = placed.filter((l) => Math.sign(l.pin.at[0]) === side);
    return own.reduce((sum, l) => sum + l.x, 0) / own.length;
  };
  const leftSide = middle(-1) < middle(1) ? -1 : 1;
  for (const { pin, tag, x, y, front } of placed) {
    const left = Math.sign(pin.at[0]) === leftSide;
    tag.style.transform = `translate(${x + (left ? -18 : 18)}px, ${y}px) translate(${left ? '-100%' : '0'}, -50%)`;
    tag.hidden = !front;
  }
}
scene.onDraw = placeLabels;
$('show-labels').addEventListener('change', (e) => {
  placeLabels(); // before they show, or they flash in the corner for a moment
  $('labels').hidden = !e.target.checked;
});
$('reset').addEventListener('click', () => scene.resetView());

$('view').addEventListener('pointermove', (e) => {
  const name = e.buttons ? null : scene.partAt(e.offsetX, e.offsetY);
  $('part').textContent = name ?? '';
  $('part').hidden = !name;
});
$('view').addEventListener('pointerleave', () => ($('part').hidden = true));

// ---- running a program ----
const examples = programs.filter((p) => p.board === model.id);
let program = examples[0];
let waves;
let serial = new SerialText();
let runId = 0;
const worker = new Worker(new URL('./engine.worker.js', import.meta.url), { type: 'module' });
const MAX_SERIAL = 20_000;
let state = 'idle'; // idle -> loading -> running <-> paused; error

function show(next) {
  state = next;
  $('run').textContent = { idle: 'Run', loading: 'Loading…', running: 'Pause', paused: 'Continue', error: 'Run' }[state];
  $('run').disabled = state === 'loading';
  $('restart').disabled = !['running', 'paused'].includes(state);
  for (const button of $('circuit-buttons').children) button.disabled = state !== 'running';
  // while a program is loaded, it drives the pins
  const byHand = ['idle', 'error'].includes(state);
  for (const row of $('pins').children) row.disabled = !byHand;
  $('pins-hint').textContent = byHand
    ? 'Set a pin by hand, or run the program. The blue LED lights when GPIO8 is low.'
    : 'The program drives the pins. Off means that nothing drives the pin.';
}
const allOff = () => board.gpios.forEach((gpio) => board.setLevel(gpio, null));
const run = () => worker.postMessage({ type: 'run', cyclesPerSecond: $('speed').value === 'slow' ? program.slowMotion : program.clockHz });
const clear = () => {
  $('serial').textContent = '';
  serial = new SerialText();
  $('program-error').hidden = true;
  allOff();
};

function fail(message) {
  $('program-error').textContent = message;
  $('program-error').hidden = false;
  show('error');
}

worker.onmessage = ({ data }) => {
  if (data.id !== runId) return; // from a program that was replaced
  if (data.type === 'ready') {
    waves = new Waves(data.waveforms);
    show('running');
    run();
  } else if (data.type === 'error') {
    fail(`The program could not run: ${data.message}`);
  } else if (data.type === 'state' && ['running', 'paused'].includes(state)) {
    for (const [gpio, level] of Object.entries(data.levels)) board.setLevel(Number(gpio), level);
    const ms = (data.cycles / program.clockHz) * 1000;
    $('time').textContent = ms < 100 ? `${ms.toFixed(2)} ms of chip time` : `${(ms / 1000).toFixed(2)} s of chip time`;
    showCircuit(data);
    if (data.text) {
      const out = $('serial');
      const atEnd = out.scrollTop + out.clientHeight >= out.scrollHeight - 4;
      out.textContent = (out.textContent + serial.clean(data.text)).slice(-MAX_SERIAL);
      if (atEnd) out.scrollTop = out.scrollHeight;
    }
  }
};
worker.onerror = (e) => fail(`The program could not run: ${e.message}`);

// ---- the circuit around the chip ----
const element = (tag, properties, ...children) => {
  const e = Object.assign(document.createElement(tag), properties);
  e.append(...children);
  return e;
};
function buildCircuit() {
  const { circuit } = program;
  $('circuit').hidden = !circuit;
  if (!circuit) return;
  $('circuit-buttons').replaceChildren(...circuit.buttons.map(({ label, signal, seconds }) => element('button', {
    type: 'button',
    textContent: label,
    // held for a time on the chip's clock: a click is over too soon for a chip that runs slower than life
    onclick: () => worker.postMessage({ type: 'press', signal, cycles: seconds * program.clockHz }),
  })));
  $('meters').replaceChildren(...[...circuit.meters, ...circuit.lamps].map(({ label }) => element('div', {}, element('dt', { textContent: label }), element('dd', { textContent: '–' }))));
  $('scope-key').replaceChildren(...circuit.scope.map(({ label, color }) => element('span', { className: 'key', textContent: label, style: `--key: ${color}` })), ` 0 to ${circuit.range[1]} V, last 40 ms`);
}
const REFRESH_MS = 66;
let refresh;
/** The chip reports 60 times a second. Reading and drawing 15 times is enough, and leaves a phone time to breathe */
function showCircuit({ waves: samples, held }) {
  if (!program.circuit) return;
  waves.add(samples);
  heldNow = held;
  refresh ??= setTimeout(() => {
    refresh = undefined;
    if (program.circuit && waves.channels.length) drawCircuit(program.circuit, heldNow);
  }, REFRESH_MS);
}
let heldNow = [];
function drawCircuit(circuit, held) {
  drawScope($('scope'), waves, circuit.scope, circuit.range);
  const values = [
    ...circuit.meters.map(({ show, unit, digits }) => {
      const rms = waves.rms(show);
      return rms === null ? '–' : `${rms.toFixed(digits)} ${unit}`;
    }),
    ...circuit.lamps.map(({ gpio }) => (board.level(gpio) === 1 ? 'On' : 'Off')),
  ];
  values.forEach((text, i) => ($('meters').children[i].lastChild.textContent = text));
  circuit.buttons.forEach(({ signal }, i) => $('circuit-buttons').children[i].setAttribute('aria-pressed', held.includes(signal)));
}

function choose(next) {
  worker.postMessage({ type: 'pause', id: ++runId });
  program = next;
  $('program-note').textContent = program.note;
  const known = examples.includes(program);
  $('choice').replaceChildren(...[...examples, ...(known ? [] : [program])].map((p) => element('option', { textContent: p.title, selected: p === program })));
  buildCircuit();
  $('speed').value = program.startFast ? 'full' : 'slow';
  $('time').textContent = 'Not started';
  show('idle');
  clear();
}

async function open(file) {
  try {
    if (!file) return;
    choose(openProgram(file.name, new Uint8Array(await file.arrayBuffer())));
  } catch (error) {
    $('program-error').textContent = `${file.name}: ${error.message}`;
    $('program-error').hidden = false;
  }
}
$('open').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async (e) => {
  await open(e.target.files[0]);
  e.target.value = ''; // so that the same file can be opened again after a new build
});
$('choice').addEventListener('change', (e) => choose(examples[e.target.selectedIndex] ?? program));
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  open(e.dataTransfer.files[0]);
});
$('run').addEventListener('click', async () => {
  if (state === 'running') {
    worker.postMessage({ type: 'pause' });
    show('paused');
  } else if (state === 'paused') {
    show('running');
    run();
  } else {
    clear();
    show('loading');
    try {
      const chosen = program;
      const parts = await chosen.parts();
      if (chosen !== program || state !== 'loading') return; // another file was opened meanwhile
      worker.postMessage({
        type: 'load',
        id: ++runId,
        engineUrl: new URL('engine/', document.baseURI).href,
        gpios: board.gpios,
        program: { system: program.system, chip: program.chip, ...parts },
      });
    } catch (error) {
      fail(error.message);
    }
  }
});
$('restart').addEventListener('click', () => {
  worker.postMessage({ type: 'pause' });
  show('loading');
  clear();
  worker.postMessage({ type: 'restart', id: ++runId });
});
$('speed').addEventListener('change', () => state === 'running' && run());
choose(examples[0]);

// The tests drive the board through this.
window.labwiredViewer = { board, scene };
document.documentElement.dataset.ready = 'true';
