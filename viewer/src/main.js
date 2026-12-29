import catalog from '../../models3d/models.json';
import { Board } from './board.js';
import { circuitError } from './circuit.js';
import { programs } from './programs.js';
import { SerialText } from './serial.js';
import { SCALE, degreesText, heatColour, heatOf, powerText } from './heat.js';
import { Instruments } from './instruments.js';
import { brightness } from './own-board.js';
import { withUnit } from './waves.js';
import { supplyText } from './supply.js';
import { BoardScene } from './scene.js';

const files = import.meta.glob('../../models3d/glb/*.glb', { query: '?url', import: 'default', eager: true });
const $ = (id) => document.getElementById(id);

const element = (tag, properties, ...children) => {
  const e = Object.assign(document.createElement(tag), properties);
  e.append(...children);
  return e;
};
const levels = [['Off', null], ['Low', 0], ['High', 1]];
let model;
let board;
let labels = [];
let scene;
try {
  scene = new BoardScene($('view'));
} catch (error) {
  $('status').textContent = `The 3D view could not start: ${error.message}`;
  throw error;
}

/** One line of the pin list: what is on the pin, and a choice of levels */
function pinRow(gpio) {
  const users = Object.values(model.parts).filter((p) => p.gpio === gpio).map((p) => p.name);
  const row = element('fieldset', { className: 'pin' },
    element('legend', { textContent: `GPIO${gpio}` }),
    ...(users.length ? [element('span', { className: 'use', textContent: users.join(', ') })] : []),
    element('span', { className: 'levels' }, ...levels.map(([text, level]) => element('label', {},
      element('input', { type: 'radio', name: `gpio${gpio}`, checked: level === null, onchange: () => board.setLevel(gpio, level) }), text))));
  row.dataset.pin = model.pins.find((p) => p.gpio === gpio)?.name ?? `GPIO${gpio}`;
  return row;
}

/** A program may start to drive pins before its 3D board is there */
const showLeds = () => scene.board === board && board.leds.forEach((led) => scene.setLed(led.key, board.brightness(led)));

/** Put another board on the bench: its pins, its names and its 3D model */
async function useBoard({ board: id, ownBoard }) {
  if (model?.id === id) return;
  document.documentElement.dataset.ready = 'false';
  model = ownBoard?.model ?? catalog.models.find((m) => m.id === id);
  const next = (board = new Board(model));
  $('title').textContent = model.title;
  $('size').textContent = `${model.board_mm[0]} × ${model.board_mm[1]} mm`;
  const { credit, license, repo } = model.source;
  $('credit').textContent = license ? `${credit} (${license})` : credit;
  if (repo) $('credit').href = repo;
  else $('credit').removeAttribute('href');
  $('pins').replaceChildren(...board.gpios.map(pinRow));
  $('labels').replaceChildren();
  labels = [];
  next.onChange((gpio, level) => {
    if (board !== next) return;
    showLeds();
    document.getElementsByName(`gpio${gpio}`)[levels.findIndex(([, l]) => l === level)].checked = true;
  });
  $('status').textContent = 'Loading the 3D board…';
  $('status').hidden = false;
  try {
    if (!(await scene.load(next, ownBoard?.build ?? files[`../../models3d/glb/${id}.glb`]))) return;
  } catch (error) {
    if (board === next) $('status').textContent = `The 3D model could not be loaded: ${error.message}`;
    return;
  }
  $('status').hidden = true;
  showLeds();
  labels = model.pins.map((pin) => {
    const tag = element('span', { className: 'tag', textContent: pin.name });
    $('labels').append(tag);
    return { pin, tag };
  });
  if (program.circuit) drawHeat(program.circuit);
  $('names').hidden = !labels.length;
  placeLabels();
  document.documentElement.dataset.ready = 'true';
}
function placeLabels() {
  if (!$('show-labels').checked || !labels.length) return;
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
$('turn').addEventListener('click', () => scene.turnOver());

$('view').addEventListener('pointermove', (e) => {
  const name = e.buttons ? null : scene.partAt(e.offsetX, e.offsetY);
  $('part').textContent = name ?? '';
  $('part').hidden = !name;
});
$('view').addEventListener('pointerleave', () => ($('part').hidden = true));

// ---- running a program ----
let program = {};
const instruments = new Instruments({ meters: $('meters'), scope: $('scope'), channels: $('channels'), freeze: $('freeze'), time: $('scope-time'), more: $('add-channel') });
$('add-voltmeter').addEventListener('click', () => instruments.addMeter('V'));
$('add-ammeter').addEventListener('click', () => instruments.addMeter('A'));
$('add-channel').addEventListener('click', () => instruments.addTrace());
let serial = new SerialText();
let runId = 0;
const worker = new Worker(new URL('./engine.worker.js', import.meta.url), { type: 'module' });
const MAX_SERIAL = 20_000;
let state = 'idle'; // idle -> loading -> running <-> paused; error

function show(next) {
  state = next;
  $('run').textContent = { idle: 'Run', loading: 'Loading…', running: 'Pause', paused: 'Continue', error: 'Run' }[state];
  $('run').disabled = state === 'loading' || !program.parts;
  $('restart').disabled = !['running', 'paused'].includes(state);
  for (const button of [...$('circuit-buttons').children, $('dip')]) button.disabled = state !== 'running';
  // while a program is loaded, it drives the pins
  const byHand = ['idle', 'error'].includes(state);
  for (const row of $('pins').children) row.disabled = !byHand;
  $('pins-hint').textContent = byHand
    ? ['Set a pin by hand.', ...board.hints].join(' ')
    : 'The program drives the pins. Off means that nothing drives the pin.';
}
const allOff = () => board.gpios.forEach((gpio) => board.setLevel(gpio, null));
const run = () => worker.postMessage({ type: 'run', cyclesPerSecond: $('speed').value === 'slow' ? program.slowMotion : program.clockHz });
const clear = () => {
  $('serial').textContent = '';
  serial = new SerialText();
  $('program-error').hidden = true;
  allOff();
  litUntil = 0;
  program.circuit?.lamps.forEach(({ led }) => led && board.setGlow(`led_${led}`, 0));
  showLeds();
};

function fail(message) {
  $('program-error').textContent = message;
  $('program-error').hidden = false;
  show('error');
}

worker.onmessage = ({ data }) => {
  if (data.id !== runId) return; // from a program that was replaced
  if (data.type === 'ready') {
    if (program.circuit) instruments.start(data.waveforms);
    show('running');
    run();
  } else if (data.type === 'error') {
    const own = program.files?.circuit;
    fail((own && circuitError(data.message, own.text)) || `The program could not run: ${data.message}`);
  } else if (data.type === 'state' && ['running', 'paused'].includes(state)) {
    for (const [gpio, level] of Object.entries(data.levels)) board.setLevel(Number(gpio), level);
    const ms = (data.cycles / program.clockHz) * 1000;
    $('time').textContent = ms < 100 ? `${ms.toFixed(2)} ms of chip time` : `${(ms / 1000).toFixed(2)} s of chip time`;
    showCircuit(data);
    showSupply(data.supply);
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
function buildCircuit() {
  const { circuit } = program;
  $('heat-toggle').hidden = !circuit?.heat;
  $('heat-key').hidden = !circuit?.heat || !$('show-heat').checked;
  $('circuit').hidden = !circuit;
  $('no-circuit').hidden = Boolean(circuit);
  if (!circuit?.heat && scene.board === board) scene.setHeat(null);
  if (!circuit) return;
  $('controls').hidden = !circuit.buttons.length && !circuit.lamps.length;
  switched = {};
  $('circuit-buttons').replaceChildren(...circuit.buttons.map(({ label, signal, seconds, stays }) => element('button', {
    type: 'button',
    textContent: label,
    onclick: () => {
      // held for a time on the chip's clock: a click is over too soon for a chip that runs slower than life
      if (!stays) return worker.postMessage({ type: 'press', signal, cycles: seconds * program.clockHz });
      switched[signal] = switched[signal] ? 0 : 1;
      worker.postMessage({ type: 'set', signal, value: switched[signal] });
    },
  })));
  instruments.open(circuit);
  $('supply').hidden = !circuit.supply;
  $('supply-tools').hidden = !circuit.supply?.signal;
  setVolts(circuit.supply?.volts ?? 3.3);
  $('chip-state').textContent = '–';
  $('temperature').hidden = !circuit.heat;
  $('heat').replaceChildren(...(circuit.heat ?? []).map(({ name, note }) => element('details', { className: 'part-heat' },
    element('summary', {}, element('b', { textContent: name }), element('span', { className: 'degrees', textContent: '–' }), element('span', { className: 'watts', textContent: '–' })),
    element('p', { className: 'hint', textContent: note }))));
  $('lamps').replaceChildren(...circuit.lamps.map(({ label }) => element('div', {}, element('dt', { textContent: label }), element('dd', { textContent: '–' }))));
}
// ---- the chip's supply ----
let switched = {}; // signal -> 1 while a switch of the circuit is on
const dropped = () => (program.circuit?.supply?.signal ? { [program.circuit.supply.signal]: program.circuit.supply.volts - $('volts').valueAsNumber } : {});
function setVolts(volts) {
  $('volts').value = volts;
  $('volts-now').textContent = `${$('volts').valueAsNumber.toFixed(2)} V`;
  for (const [signal, value] of Object.entries(dropped())) worker.postMessage({ type: 'set', signal, value });
}
$('volts').addEventListener('input', () => setVolts($('volts').valueAsNumber));
$('volts-reset').addEventListener('click', () => setVolts(program.circuit.supply.volts));
$('dip').addEventListener('click', () => {
  const { signal, volts } = program.circuit.supply;
  worker.postMessage({ type: 'press', signal, value: volts - 2.2, cycles: 0.005 * program.clockHz });
});
function showSupply(supply) {
  if (!supply.routed || supply.vdd_volts == null) return;
  board.supply = supply.vdd_volts;
  const text = supplyText(supply);
  if ($('chip-state').textContent !== text) {
    $('chip-state').textContent = text;
    showLeds();
  }
}

const REFRESH_MS = 66;
let refresh;
/** The chip reports 60 times a second. Reading and drawing 15 times is enough, and leaves a phone time to breathe */
function showCircuit({ waves: samples, held }) {
  if (!program.circuit) return;
  instruments.add(samples);
  heldNow = held;
  refresh ??= setTimeout(() => {
    refresh = undefined;
    if (program.circuit) drawCircuit(program.circuit, heldNow);
  }, REFRESH_MS);
}
let heldNow = [];
function drawHeat(circuit) {
  const air = $('air').valueAsNumber;
  const colours = {};
  circuit.heat?.forEach((part, i) => {
    const { watts, celsius } = heatOf(part, instruments.waves, (gpio) => board.level(gpio), air);
    const known = Number.isFinite(air) ? heatColour(celsius) : null;
    if (known) colours[part.ref] = known;
    const row = $('heat').children[i];
    row.querySelector('.watts').textContent = powerText(watts);
    row.querySelector('.degrees').textContent = degreesText(part, Number.isFinite(air) ? celsius : null);
    row.style.setProperty('--heat', known ?? 'transparent');
  });
  if (scene.board === board) scene.setHeat($('show-heat').checked && circuit.heat ? colours : null);
}
$('scale').style.background = `linear-gradient(to right, ${SCALE.colours.join(', ')})`;
$('show-heat').addEventListener('change', () => {
  $('heat-key').hidden = !$('show-heat').checked;
  if (program.circuit) drawHeat(program.circuit);
});
$('air').addEventListener('input', () => program.circuit && drawHeat(program.circuit));
let litUntil = 0; // the chip's time up to which the LEDs show their current
function drawLamps(lamps) {
  const { waves } = instruments;
  if (waves.end < litUntil) litUntil = 0; // started again
  const passed = waves.end > litUntil;
  lamps.forEach(({ gpio, led, wire, visible }, i) => {
    const text = $('lamps').children[i].lastChild;
    if (!wire) return void (text.textContent = board.level(gpio) === 1 ? 'On' : 'Off');
    if (!passed) return;
    // the average since the last look, as an eye would see it: fast PWM looks dim, a slow blink blinks
    const amps = waves.average([wire], (i) => Math.max(i, 0), litUntil);
    const level = brightness(amps);
    board.setGlow(`led_${led}`, visible ? level : 0);
    text.textContent = level ? withUnit(amps, 'A') : 'Off';
  });
  if (passed) litUntil = waves.end;
  if (lamps.some(({ wire }) => wire)) showLeds();
}
function drawCircuit(circuit, held) {
  instruments.draw();
  drawHeat(circuit);
  drawLamps(circuit.lamps);
  circuit.buttons.forEach(({ signal }, i) => $('circuit-buttons').children[i].setAttribute('aria-pressed', held.includes(signal) || Boolean(switched[signal])));
}

function choose(next) {
  worker.postMessage({ type: 'pause', id: ++runId });
  program = next;
  useBoard(program);
  $('program-note').textContent = program.note;
  $('edit-circuit').hidden = !program.files?.circuit;
  const known = programs.includes(program);
  $('choice').replaceChildren(...[...programs, ...(known ? [] : [program])].map((p) => element('option', { textContent: p.title, selected: p === program })));
  $('project-name').textContent = program.title;
  document.title = `${program.title} - LabWired`;
  buildCircuit();
  $('speed').value = program.startFast ? 'full' : 'slow';
  $('time').textContent = 'Not started';
  show('idle');
  clear();
}

$('choice').addEventListener('change', (e) => {
  const next = programs[e.target.selectedIndex];
  if (next) location.hash = `#/${next.id}`;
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
        values: { ...switched, ...dropped() },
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

// ---- used by the start page and the settings ----
export function chooseById(id) {
  if (program.id !== id) choose(programs.find((p) => p.id === id));
  scene.draw();
}
/** A board without a program: to look at, and to set pins by hand */
export function chooseBoard(id) {
  const { title } = catalog.models.find((m) => m.id === id);
  const own = programs.some((p) => p.board === id);
  if (program.id !== `board/${id}`) choose({ id: `board/${id}`, title: own ? 'No program' : title, board: id, note: own ? 'Choose a program above, or open your own.' : 'Programs run on the ESP32-C3 for now. On this board you can look around and set pins by hand.' });
  scene.draw();
}
export function chooseFile(opened) {
  if (program !== opened) choose(opened);
  scene.draw();
}
/** Back to the start page: stop, but keep the project as it is */
export function leave() {
  if (state === 'running') $('run').click();
}
export function apply(settings) {
  scene.setDetail(settings.detail);
}

// The tests drive the board through this.
window.labwiredViewer = { get board() { return board; }, scene };
