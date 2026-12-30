import catalog from '../../models3d/models.json';
import { Board } from './board.js';
import { deviceNote, isDisplay } from './board-devices.js';
import { coloursOf } from './strips.js';
import { CopperPanel } from './copper-panel.js';
import { ProbePanel } from './probe-panel.js';
import { BoardHeatPanel } from './board-heat-panel.js';
import { labelOf } from './chips.js';
import { circuitError } from './circuit.js';
import { programs } from './programs.js';
import { SerialText } from './serial.js';
import { SCALE, degreesText, heatColour, heatOf, powerText } from './heat.js';
import { Instruments } from './instruments.js';
import { Limits, limitText } from './limits.js';
import { drawDisplay } from './display.js';
import { brightness, lightOfData } from './own-board.js';
import { withUnit } from './waves.js';
import { pressable } from './press.js';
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
    element('legend', { textContent: labelOf(gpio) }),
    ...(users.length ? [element('span', { className: 'use', textContent: users.join(', ') })] : []),
    element('span', { className: 'levels' }, ...levels.map(([text, level]) => element('label', {},
      element('input', { type: 'radio', name: `gpio${gpio}`, checked: level === null, onchange: () => board.setLevel(gpio, level) }), text))));
  row.dataset.pin = model.pins.find((p) => p.gpio === gpio)?.name ?? labelOf(gpio);
  return row;
}

/** A program may start to drive pins before its 3D board is there */
const showLeds = () => scene.board === board && board.leds.forEach((led) => scene.setLed(led.key, board.brightness(led), board.colour(led)));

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
  setPresses();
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
scene.onDraw = () => {
  placeLabels();
  placePresses();
};
$('show-labels').addEventListener('change', (e) => {
  placeLabels(); // before they show, or they flash in the corner for a moment
  $('labels').hidden = !e.target.checked;
});
$('reset').addEventListener('click', () => scene.resetView());
$('turn').addEventListener('click', () => scene.turnOver());

$('view').addEventListener('pointermove', (e) => {
  if (probe.on) return void (e.buttons || probe.hover(e.offsetX, e.offsetY));
  const name = e.buttons ? null : scene.partAt(e.offsetX, e.offsetY);
  const button = state === 'running' && presses.some((p) => p.name === name);
  $('view').style.cursor = button ? 'pointer' : '';
  $('part').textContent = button ? `${name}: press and hold` : name ?? '';
  $('part').hidden = !name;
});
$('view').addEventListener('pointerleave', () => (probe.on ? probe.leave() : ($('part').hidden = true)));

// ---- running a program ----
let program = {};
const instruments = new Instruments({ meters: $('meters'), scope: $('scope'), channels: $('channels'), freeze: $('freeze'), time: $('scope-time'), more: $('add-channel') });
$('add-voltmeter').addEventListener('click', () => instruments.addMeter('V'));
$('add-ammeter').addEventListener('click', () => instruments.addMeter('A'));
$('add-channel').addEventListener('click', () => instruments.addTrace());
const copper = new CopperPanel({
  section: $('copper'), rows: $('copper-rows'), more: $('copper-more'), put: $('copper-put'), said: $('copper-said'), note: $('copper-note'),
  toggle: $('copper-toggle'), view: $('show-copper'), key: $('copper-key'), full: $('copper-full'),
  what: $('copper-what'), flow: $('flow-toggle'), about: $('copper-about'),
}, (lines, full) => scene.board === board && scene.showCopper(lines, full), (arrows, full) => scene.board === board && scene.showFlow(arrows, full, program.ownBoard?.middle));
const boardHeat = new BoardHeatPanel({
  toggle: $('warm-toggle'), key: $('warm-key'), low: $('warm-low'), high: $('warm-high'), said: $('warm-said'), wind: $('wind'), air: $('air'),
}, {
  copper,
  show: (map, full, arrows) => scene.board === board && scene.showBoardHeat(map, full, arrows),
  others: () => { for (const view of [$('show-heat'), $('show-copper')]) if (view.checked) view.click(); },
});
// only one of the coloured views at a time
for (const [view, other] of [[$('show-heat'), $('show-copper')], [$('show-copper'), $('show-heat')]]) {
  view.addEventListener('click', () => {
    if (!view.checked) return;
    if (boardHeat.on) boardHeat.turn(false);
    if (other.checked) other.click();
  }, { capture: true });
}
$('flow-toggle').addEventListener('click', () => {
  if (boardHeat.on) boardHeat.turn(false);
  if ($('show-heat').checked) $('show-heat').click();
}, { capture: true });
const probe = new ProbePanel({
  toggle: $('probe-toggle'), box: $('probe'), leads: $('probe-leads'), volts: $('probe-volts'), current: $('probe-current'), note: $('probe-note'),
  black: $('probe-black'), clear: $('probe-clear'), keep: $('probe-keep'), label: $('part'), view: $('view'),
}, {
  copper, model: () => model, program: () => program, scene: () => (scene.board === board ? scene : null), waves: () => (program.circuit ? instruments.waves : null),
  keep: (red, black) => {
    instruments.addMeter('V', { red, black, mode: 'dc' });
    instruments.addTrace({ red, black });
  },
});
let serial = new SerialText();
let runId = 0;
const worker = new Worker(new URL('./engine.worker.js', import.meta.url), { type: 'module' });
const MAX_SERIAL = 20_000;
let state = 'idle'; // idle -> loading -> running <-> paused; error

function show(next) {
  state = next;
  scene.setRunning(state === 'running');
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
const cyclesPerSecond = () => ($('speed').value === 'slow' ? program.slowMotion : program.clockHz);
const run = () => worker.postMessage({ type: 'run', cyclesPerSecond: cyclesPerSecond() });
const startAgain = () => {
  worker.postMessage({ type: 'pause' });
  show('loading');
  worker.postMessage({ type: 'restart', id: ++runId });
};
const clear = () => {
  $('serial').textContent = '';
  serial = new SerialText();
  $('program-error').hidden = true;
  limits = null;
  showDanger();
  allOff();
  litUntil = 0;
  board.forgetGlow();
  darkScreens();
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
    if (program.circuit) {
      instruments.start(data.waveforms);
      limits = new Limits(data.waveforms, program.circuit.limits);
    }
    copper.start(data.waveforms);
    boardHeat.start();
    show('running');
    run();
  } else if (data.type === 'error') {
    const own = program.files?.circuit;
    fail((own && circuitError(data.message, own.text)) || `The program could not run: ${data.message}`);
  } else if (data.type === 'state' && ['running', 'paused'].includes(state) && !pressed?.restart) {
    for (const gpio of board.gpios) if (gpio in data.levels) board.setLevel(gpio, data.levels[gpio]);
    const ms = (data.cycles / program.clockHz) * 1000;
    $('time').textContent = ms < 100 ? `${ms.toFixed(2)} ms of chip time` : `${(ms / 1000).toFixed(2)} s of chip time`;
    showCircuit(data);
    showPresses(data.held);
    showPictures(data.pictures);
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

// ---- the buttons of the 3D board ----
let presses = []; // see press.js
let pressed = null; // the one that is held down now
function setPresses() {
  presses.forEach(({ name }) => scene.setPressed(name, false));
  presses = pressable(model.parts, program.circuit ?? program);
  $('presses').replaceChildren(...presses.map((press) => element('button', {
    type: 'button',
    textContent: `${press.name}: hold Space`,
    onkeydown: (e) => {
      if (![' ', 'Enter'].includes(e.key)) return;
      e.preventDefault(); // or it counts as a click too
      if (!e.repeat) hold(press);
    },
    onkeyup: (e) => [' ', 'Enter'].includes(e.key) && letGo(),
    onblur: () => letGo(),
    onclick: () => { hold(press); letGo(); }, // from a screen reader
  })));
  placePresses();
}
function placePresses() {
  presses.forEach(({ name }, i) => {
    const { x, y } = scene.buttonOnScreen(name);
    $('presses').children[i].style.transform = `translate(${x}px, ${y}px) translate(-50%, 14px)`;
  });
}
const showPresses = (held = []) => presses.forEach((press) => scene.setPressed(press.name, press === pressed || held.includes(press.signal)));
function hold(press) {
  if (state !== 'running' || pressed) return;
  pressed = press;
  showPresses();
  if (press.restart) {
    worker.postMessage({ type: 'pause' });
    allOff();
    return;
  }
  // it stays down for a moment even after a short click: the chip may run slower than life
  worker.postMessage({ type: 'set', signal: press.signal, value: 1 });
  worker.postMessage({ type: 'press', signal: press.signal, cycles: press.seconds * cyclesPerSecond() });
}
function letGo() {
  if (!pressed) return;
  const { restart, signal } = pressed;
  pressed = null;
  if (!restart) return worker.postMessage({ type: 'set', signal, value: 0 }); // it comes up when the chip has seen it
  showPresses();
  startAgain();
}
/** A finger covers more than one point */
const NEAR = [[0, 0], [9, 0], [-9, 0], [0, 9], [0, -9]];
let finger = null;
$('view').addEventListener('pointerdown', (e) => {
  if (e.button || pressed || probe.on || state !== 'running') return;
  const names = (e.pointerType === 'touch' ? NEAR : NEAR.slice(0, 1)).map(([x, y]) => scene.partAt(e.offsetX + x, e.offsetY + y));
  const press = presses.find((p) => names.includes(p.name));
  if (!press) return;
  e.stopImmediatePropagation(); // the board stays where it is
  finger = e.pointerId;
  $('view').setPointerCapture(finger);
  hold(press);
}, { capture: true });
for (const over of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  $('view').addEventListener(over, (e) => {
    if (e.pointerId !== finger) return;
    finger = null;
    letGo();
  });
}

// ---- the probe ----
const STILL = 5; // pixels: a pointer that moved more turned the board
let touched = null;
$('view').addEventListener('pointerdown', (e) => { touched = probe.on && !e.button && e.isPrimary ? { x: e.offsetX, y: e.offsetY } : null; });
$('view').addEventListener('pointerup', (e) => {
  if (touched && probe.on && Math.hypot(e.offsetX - touched.x, e.offsetY - touched.y) <= STILL) probe.put(e.offsetX, e.offsetY, e.shiftKey);
  touched = null;
});
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || !$('probe-toggle').offsetParent || e.target.closest?.('input, textarea, select')) return;
  if (e.key === 'p' || e.key === 'P') probe.turn(!probe.on);
  if (e.key === 'Escape' && probe.on) probe.turn(false);
});

// ---- the circuit around the chip ----
function buildCircuit() {
  const { circuit } = program;
  copper.open(program.copper);
  probe.open();
  boardHeat.open(program);
  $('heat-toggle').hidden = !circuit?.heat;
  $('heat-key').hidden = !circuit?.heat || !$('show-heat').checked;
  $('circuit').hidden = !circuit;
  $('no-circuit').hidden = Boolean(circuit);
  if (!circuit?.heat && scene.board === board) scene.setHeat(null);
  buildDevices(circuit?.devices ?? [], circuit?.bare ?? []);
  buildStrips(circuit?.strips ?? []);
  if (!circuit) return;
  $('controls').hidden = !circuit.buttons.length && !circuit.lamps.length;
  switched = {};
  $('circuit-buttons').replaceChildren(...circuit.buttons.map(({ label, signal, seconds, stays, inverse = false }) => element('button', {
    type: 'button',
    textContent: label,
    ariaPressed: inverse,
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
// ---- sensors and displays ----
let measured = new Map(); // 'U2 temperature' -> { component, channel, value }: what the visitor set
let screens = new Map(); // name of a display -> its canvas
function buildDevices(devices, bare) {
  measured = new Map();
  screens = new Map();
  $('devices').hidden = !devices.length;
  $('bus-note').hidden = !bare.length;
  $('bus-note').textContent = `No pull-up resistor was found on ${bare.join(' and ')}. This simulation cannot notice that. On the real board the program may not find these parts, unless one of them has the resistors itself.`;
  $('device-list').replaceChildren(...devices.map((device) => {
    const { id, type, inputs } = device;
    const box = element('section', { className: 'device' },
      element('h3', { textContent: `${id} ${type.replace('oled-', '').toUpperCase()}` }), element('p', { className: 'hint', textContent: deviceNote(device) }));
    box.setAttribute('aria-label', id);
    if (isDisplay(type)) {
      screens.set(id, element('canvas', { width: 128, height: 64 }));
      screens.get(id).setAttribute('aria-label', `Picture on ${id}`);
      box.append(screens.get(id));
    }
    box.append(...inputs.map((input) => valueRow(id, input)));
    return box;
  }));
}
function valueRow(component, { key, label, unit, min, max, value }) {
  const limits = { min, max, step: max - min > 1000 ? 1 : 0.1 };
  const set = (e) => {
    const next = e.target.valueAsNumber;
    if (!Number.isFinite(next) || next < min || next > max) return;
    for (const other of [slider, number]) if (other !== e.target) other.value = next;
    measured.set(`${component} ${key}`, { component, channel: key, value: next });
    worker.postMessage({ type: 'measure', component, channel: key, value: next });
  };
  const slider = element('input', { type: 'range', ...limits, value, oninput: set });
  const number = element('input', { type: 'number', ...limits, value: Number(value.toFixed(2)), oninput: set });
  const name = `${label}${unit ? `, ${unit}` : ''}`;
  slider.setAttribute('aria-label', `${component} ${name}, slider`);
  number.setAttribute('aria-label', `${component} ${name}`);
  return element('label', {}, element('span', { textContent: name }), number, slider);
}
// ---- LEDs with a chip inside ----
let strips = new Map(); // name of the first LED -> { strip, dots: [element] }
function buildStrips(found) {
  strips = new Map(found.map((strip) => [strip.id, { strip, dots: strip.leds.map((name) => element('span', { className: 'dot', title: name })) }]));
  $('strips').hidden = !found.length;
  $('strip-list').replaceChildren(...[...strips.values()].map(({ strip, dots }) => {
    const row = element('div', { className: 'strip', role: 'img' }, ...dots);
    row.setAttribute('aria-label', `Colours of ${strip.id}`);
    return element('section', { className: 'device' }, element('h3', { textContent: strip.leds.length > 1 ? `${strip.id} to ${strip.leds.at(-1)}` : strip.id }), element('p', { className: 'hint', textContent: `Data from ${strip.data}${strip.leds.length > 1 ? ', from one LED to the next' : ''}.` }), row);
  }));
}
/** bytes: what the LEDs received, or none to turn them dark */
function drawStrip({ strip, dots }, bytes = []) {
  coloursOf(strip, bytes).forEach((colour, i) => {
    const { level, rgb } = lightOfData(colour);
    dots[i].style.background = level ? `rgb(${rgb.map((v) => Math.round(255 * v * level)).join(' ')})` : '';
    dots[i].title = `${strip.leds[i]}: ${colour ? `red ${colour.r}, green ${colour.g}, blue ${colour.b}${strip.type === 'sk6812' ? `, white ${colour.w}` : ''}` : 'no data yet'}`;
    board.setGlow(`led_${strip.leds[i]}`, level, rgb);
  });
  showLeds();
}
function showPictures(pictures) {
  for (const picture of pictures) {
    if (strips.has(picture.name)) {
      drawStrip(strips.get(picture.name), picture.bytes);
      continue;
    }
    const canvas = screens.get(picture.name);
    if (!canvas) continue;
    drawDisplay(canvas, picture);
    if (scene.board === board) scene.setPicture(picture.name, canvas);
  }
}
function darkScreens() {
  for (const strip of strips.values()) drawStrip(strip);
  for (const [name, canvas] of screens) {
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    if (scene.board === board) scene.setPicture(name, null);
  }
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
  if (!program.circuit?.supply?.enable) board.supply = supply.vdd_volts; // with EN low the board still has its supply
  const text = supplyText(supply, program.circuit?.supply?.enable);
  if ($('chip-state').textContent !== text) {
    $('chip-state').textContent = text;
    showLeds();
  }
}

// ---- more voltage than the chip can take ----
let limits = null;
/** Stays until the program is started again */
function showDanger() {
  const found = limits?.found ?? [];
  $('danger').hidden = !found.length;
  const title = found.length ? 'This voltage could damage a real chip' : '';
  if ($('danger-title').textContent !== title) $('danger-title').textContent = title; // said aloud once, not at each change
  $('danger-list').replaceChildren(...found.map((f) => element('li', { textContent: limitText(f) })));
}

const REFRESH_MS = 66;
let refresh;
/** The chip reports 60 times a second. Reading and drawing 15 times is enough, and leaves a phone time to breathe */
function showCircuit({ waves: samples, held }) {
  if (!program.circuit) return;
  instruments.add(samples);
  limits.add(samples);
  heldNow = held;
  refresh ??= setTimeout(() => {
    refresh = undefined;
    if (program.circuit) drawCircuit(program.circuit, heldNow);
  }, REFRESH_MS);
}
let heldNow = [];
const HEAT_MS = 1000; // temperatures are averages, and do not hurry
let heatDrawn = 0;
function drawHeat(circuit) {
  heatDrawn = performance.now();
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
$('scale').style.background = $('copper-scale').style.background = $('warm-scale').style.background = `linear-gradient(to right, ${SCALE.colours.join(', ')})`;
$('show-heat').addEventListener('change', () => {
  $('heat-key').hidden = !$('show-heat').checked;
  if (program.circuit) drawHeat(program.circuit);
});
$('air').addEventListener('input', () => program.circuit && drawHeat(program.circuit));
let litUntil = 0; // the chip's time up to which the LEDs show their current
function drawLamps(lamps) {
  const { waves } = instruments;
  if (!waves) return; // another program was chosen meanwhile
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
  probe.update();
  boardHeat.update(instruments.waves, circuit, (gpio) => board.level(gpio), program.files?.circuit?.left);
  showDanger();
  copper.update(instruments.waves, circuit.hz);
  if (performance.now() - heatDrawn > HEAT_MS) drawHeat(circuit);
  drawLamps(circuit.lamps);
  circuit.buttons.forEach(({ signal, inverse = false }, i) => $('circuit-buttons').children[i].setAttribute('aria-pressed', inverse !== (held.includes(signal) || pressed?.signal === signal || Boolean(switched[signal]))));
}

function choose(next) {
  worker.postMessage({ type: 'pause', id: ++runId });
  pressed = null;
  program = next;
  useBoard(program);
  setPresses(); // the board may be the same one, with another circuit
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
async function start() {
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
      measured: [...measured.values()],
      program: { system: copper.system() ?? program.system, chip: program.chip, displays: [...screens.keys(), ...strips.keys()], ...parts },
    });
  } catch (error) {
    fail(error.message);
  }
}
$('run').addEventListener('click', () => {
  if (state === 'running') {
    worker.postMessage({ type: 'pause' });
    show('paused');
  } else if (state === 'paused') {
    show('running');
    run();
  } else start();
});
$('restart').addEventListener('click', () => {
  if (program.copper) {
    worker.postMessage({ type: 'pause' });
    return void start(); // the copper may go into the circuit now, or out of it
  }
  clear();
  startAgain();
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
  if (program.id !== `board/${id}`) choose({ id: `board/${id}`, title: own ? 'No program' : title, board: id, note: own ? 'Choose a program above, or open your own.' : 'This chip cannot run programs here yet. You can look around and set pins by hand.' });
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
