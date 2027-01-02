// The workbench: one board, its circuit and its program. start.js opens projects here, and actions.js holds the commands for it.
import * as THREE from 'three';
import catalog from '../../models3d/models.json';
import { Board, pinPosition } from './board.js';
import { labelOf } from './chips.js';
import { checksOf } from './check-circuit.js';
import { circuitError } from './circuit.js';
import { commands } from './commands.js';
import { contentsOf, partOfMesh } from './contents.js';
import { ControlsPanel } from './controls-panel.js';
import { CopperPanel, copperElements } from './copper-panel.js';
import { $, make } from './dom.js';
import { EXPLAIN } from './explain.js';
import { Explorer } from './explorer.js';
import { degreesText, heatOf, powerText } from './heat.js';
import { Highlight } from './highlight.js';
import { Inspector } from './inspector.js';
import { Instruments, meterElements } from './instruments.js';
import { readCopper } from './kicad-copper.js';
import { levelText, levelsOf } from './levels.js';
import { Limits, limitText } from './limits.js';
import { Messages } from './messages.js';
import { setUpMessages } from './messages-panel.js';
import { Pace, paceText } from './pace.js';
import { Oscilloscope, scopeElements } from './oscilloscope.js';
import { OverridePanel, overrideElements } from './override-panel.js';
import { PinNames } from './pin-names.js';
import { Presses } from './presses.js';
import { ProbePanel, probeElements } from './probe-panel.js';
import { programs } from './programs.js';
import { buildImpedanceGroup, computeImpedanceOverlay } from './lines/impedance-overlay.js';
import { Results } from './results.js';
import { BoardScene } from './scene.js';
import { SchematicView, buildSchematicTree } from './schematic-view.js';
import { Selection } from './selection.js';
import { SerialText } from './serial.js';
import { SpicePanel, spiceElements } from './spice-panel.js';
import { SessionRecorder } from './test-runner.js';
import { mountViewAids } from './view-aids.js';
import { withUnit } from './waves.js';
import './css/schematic.css';

const files = import.meta.glob('../../models3d/glb/*.glb', { query: '?url', import: 'default', eager: true });
const MAX_SERIAL = 20_000;
const REFRESH_MS = 66;
const VOLTS_MS = 500;
const HEAT_MS = 1000; // temperatures are averages, and do not hurry
const STILL = 5; // pixels: a pointer that moved more turned the board
const PIN_REACH = 1.3; // mm around the middle of a header pin

let docks; // from start.js
let complain; // shows an error, from start.js
let applyOverrides; // from start.js
let program = {};
let model;
let board;
let scene;
let state = 'idle'; // idle -> loading -> running <-> paused; error
let contents = { parts: [], nets: [], pins: [] };
try {
  scene = new BoardScene($('view'));
} catch (error) {
  $('status').textContent = `The 3D view could not start: ${error.message}`;
  throw error;
}
const selection = new Selection();
const messages = new Messages();
const pinNames = new PinNames(scene);
const highlight = new Highlight(scene);
let recorder = new SessionRecorder({ name: 'session test' });
let fromSchematic = false;
function setSchematicOpen(open) {
  const pane = $('schematic-pane');
  const toggle = $('schematic-toggle');
  if (!pane) return;
  pane.hidden = !open;
  toggle?.setAttribute('aria-pressed', String(open));
  if (open) {
    schematicView?.setVoltages(volts);
    schematicView?.setSelection(selection.current, { center: true });
  }
  scene.draw?.();
}
const schematicView = $('schematic-pane') ? new SchematicView($('schematic-pane'), {
  onSelect: (kind, id) => {
    fromSchematic = true;
    try { select(kind, id); } catch { /* part/net may only exist in schematic */ } finally { fromSchematic = false; }
  },
  onClose: () => setSchematicOpen(false),
  onOpenFile: () => $('sch-file')?.click(),
}) : null;
$('schematic-toggle')?.addEventListener('click', () => setSchematicOpen($('schematic-pane').hidden));
$('sch-file')?.addEventListener('change', async (e) => {
  const picked = [...(e.target.files ?? [])];
  e.target.value = '';
  if (!picked.length || !schematicView) return;
  const map = new Map();
  for (const f of picked) map.set(f.name, await f.text());
  const root = picked.find((f) => map.get(f.name)?.includes('(sheet '))?.name ?? picked[0].name;
  const tree = buildSchematicTree(root, map);
  if (tree.sheets.size) {
    schematicView.setSheets(tree.sheets, tree.rootPath);
    schematicView.setVoltages(volts);
    schematicView.setSelection(selection.current, { center: false });
    setSchematicOpen(true);
  }
});
function loadProjectSchematics(next) {
  if (!schematicView) return;
  const raw = next?.schematics ?? next?.files?.schematics;
  if (raw instanceof Map || (raw && typeof raw === 'object')) {
    const map = raw instanceof Map ? raw : new Map(Object.entries(raw));
    const entry = next?.schematicPath ?? [...map.keys()][0];
    if (entry) {
      const tree = buildSchematicTree(entry, map);
      if (tree.sheets.size) return schematicView.setSheets(tree.sheets, tree.rootPath);
    }
  }
  const single = next?.schematic ?? next?.files?.schematic;
  if (typeof single === 'string' && single.includes('(kicad_sch')) {
    const tree = buildSchematicTree('root.kicad_sch', new Map([['root.kicad_sch', single]]));
    if (tree.sheets.size) return schematicView.setSheets(tree.sheets, tree.rootPath);
  } else if (single && typeof single.text === 'string') {
    const name = single.name || 'root.kicad_sch';
    const tree = buildSchematicTree(name, new Map([[name, single.text]]));
    if (tree.sheets.size) return schematicView.setSheets(tree.sheets, tree.rootPath);
  }
  schematicView.clear();
}
function saveTestJson() {
  const ms = Number((seconds * 1000).toFixed(3));
  const snapshot = SessionRecorder.fromJSON(recorder.toJSON()).recorder;
  if (ms > 0 && !snapshot.steps.some((s) => s.type === 'run')) snapshot.recordRun(ms);
  for (const [net, text] of volts.entries()) {
    const m = /^(-?\d+(?:\.\d+)?)\s*(m)?V\b/.exec(text);
    if (!m) continue;
    const v = Number(m[1]) * (m[2] === 'm' ? 1e-3 : 1);
    if (Number.isFinite(v)) snapshot.recordVoltage(net, v, { tol_v: 0.1 });
  }
  for (const gpio of board?.gpios ?? []) {
    const lvl = board.level(gpio);
    if (lvl === 0 || lvl === 1) snapshot.recordPinState(labelOf(gpio), lvl === 1 ? 'high' : 'low');
  }
  const base = String(program?.id ?? program?.title ?? 'board').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'board';
  const blob = new Blob([snapshot.toJSON()], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${base}.test.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('save-test-json')?.addEventListener('click', saveTestJson);
const worker = new Worker(new URL('./engine.worker.js', import.meta.url), { type: 'module' });
const spicePending = new Map();
let spiceReqSeq = 0;
function callSpice(op, netlist, node, arg) {
  return new Promise((resolve) => {
    const reqId = ++spiceReqSeq;
    spicePending.set(reqId, resolve);
    worker.postMessage({ type: 'spice', reqId, op, engineUrl: new URL('engine/', document.baseURI).href, netlist, node, arg });
  });
}
const spiceEngine = {
  spice_op: (netlist) => callSpice('op', netlist).then((r) => { if (!r.ok) throw new Error(r.reason); return r.raw; }),
  spice_ac: (netlist, node, freqsJson) => callSpice('ac', netlist, node, freqsJson).then((r) => { if (!r.ok) throw new Error(r.reason); return r.raw; }),
  spice_parts: (netlist, node, freqOrDc) => callSpice('parts', netlist, node, freqOrDc).then((r) => { if (!r.ok) throw new Error(r.reason); return r.raw; }),
};
const spice = new SpicePanel(spiceElements($('spice-analysis')), spiceEngine);
const overrides = new OverridePanel(overrideElements($('overrides-body')), { onApply: (next) => applyOverrides?.(next) });
const onShow = () => scene.board === board; // the 3D model of another board may still be loading

/** A program may start to drive pins before its 3D board is there */
const showLeds = () => onShow() && board.leds.forEach((led) => scene.setLed(led.key, board.brightness(led), board.colour(led)));
const showPicture = (name, canvas) => onShow() && scene.setPicture(name, canvas);
const controls = new ControlsPanel({ post: (message) => worker.postMessage(message), board: () => board, showLeds, picture: showPicture });

// ---- the lists ----
const byHand = () => ['idle', 'error'].includes(state); // while a program is loaded, it drives the pins
function setPin(gpio, level) {
  if (!byHand()) throw new Error('The program drives the pins now.');
  board.setLevel(gpio, level);
}
const explorer = new Explorer(selection, (kind, id) => select(kind, id), setPin);
let volts = new Map(); // id of a net -> text
const heat = new Map(); // reference of a part -> { degrees, watts, note }
const chipName = () => program.chipName ?? (program.parts ? 'ESP32-C3' : model.parts.chip?.name ?? model.title);
const inspector = new Inspector(selection, {
  contents: () => contents,
  about: () => [
    ['Name', program.title],
    ['Board', model.title],
    ['Size', `${model.board_mm[0]} × ${model.board_mm[1]} mm`],
    ['Chip', chipName()],
    ...(program.clockHz ? [['Clock', `${program.clockHz / 1e6} MHz`]] : []),
    ...(contents.parts.length ? [['Parts', String(contents.parts.length)]] : []),
    ...(contents.nets.length ? [['Nets', String(contents.nets.length)]] : []),
    ...(program.copper ? [['Not simulated', `${(program.left ?? []).filter((l) => l.fitted).length} parts, see Messages`]] : []),
    ['3D model', $('credit').textContent],
  ],
  volts: (net) => volts.get(net),
  heat: (part) => heat.get(part),
  lamp: (part) => controls.lampOf(part),
  copper: (name) => {
    const net = copper.nets.find((n) => n.name === name);
    const { volts: lost, watts } = copper.losses.get(name) ?? {};
    return net && { ohms: withUnit(net.ohms[net.most[0]][net.most[1]], 'Ω'), lost: watts === undefined ? '–' : `${withUnit(lost, 'V')}, ${withUnit(watts, 'W')}` };
  },
  level: (gpio) => board.level(gpio),
  byHand,
  set: setPin,
  measure: (wave) => addVoltmeter({ red: wave, mode: 'dc' }),
  trace: (wave) => addTrace({ red: wave }),
  control: (part) => controls.has(part),
  showControls: () => docks.show('controls'),
});
setUpMessages(messages, (part) => select('part', part));

function listContents() {
  const meshes = [];
  if (!program.copper && onShow()) scene.model?.traverse((o) => o.isMesh && meshes.push(o.userData.name ?? o.name));
  contents = contentsOf({ program, model, gpios: board.gpios, meshes });
  explorer.open(contents, (gpio) => board.level(gpio));
  overrides.open(program, contents);
  inspector.draw();
}

const nameOf = (part) => `${part.id}${part.value ? ` ${part.value}` : ''}`;
/** Selects a part, net or pin by its name, and brings its properties to the front. Throws if there is none */
function select(kind, id) {
  const all = contents[`${kind}s`];
  const thing = all.find((t) => t.id === id) ?? all.find((t) => t.id.toLowerCase() === String(id).toLowerCase() || t.header === id);
  if (!thing) throw new Error(`There is no ${kind} "${id}" in this project.`);
  selection.choose(kind, thing.id);
  docks.show('selection', { open: false });
  return thing;
}
let copperRead = null; // { file, nets: Map(name -> net), back: its lowest layer } of the project
/** The copper of the project's board, read when it is needed */
function copperOf({ file }) {
  if (copperRead?.file !== file) {
    const { nets, layers } = readCopper(file);
    copperRead = { file, nets: new Map(nets.map((n) => [n.name, n])), back: layers.length - 1 };
  }
  return copperRead;
}
function showSelected(chosen) {
  const { kind, id } = chosen ?? {};
  $('status-selection').textContent = kind === 'part' ? nameOf(contents.parts.find((p) => p.id === id)) : kind === 'net' ? `Net ${id}` : id ?? '';
  highlight.clear();
  if (!onShow()) return;
  scene.select(kind === 'part' ? id : null);
  if (kind === 'part') return;
  const pin = kind === 'pin' && contents.pins.find((p) => p.id === id);
  const at = pin && model.pins.find((p) => p.gpio === pin.gpio);
  if (at) return highlight.pin(pinPosition(model, at));
  const net = kind === 'net' ? id : pin?.net;
  if (!net || !program.copper || !program.ownBoard) return;
  const { nets, back } = copperOf(program.copper);
  if (nets.has(net)) highlight.net(nets.get(net), program.ownBoard.middle, back);
}
selection.watch((chosen) => {
  copper.watched = chosen?.kind === 'net';
  showSelected(chosen);
  schematicView?.setSelection(chosen, { center: !fromSchematic });
  commands.changed();
});

// ---- the board ----
/** Put another board on the bench: its pins, its names and its 3D model */
async function useBoard({ board: id, ownBoard }) {
  if (model?.id === id) return listContents();
  document.documentElement.dataset.ready = 'false';
  model = ownBoard?.model ?? catalog.models.find((m) => m.id === id);
  const next = (board = new Board(model));
  $('title').textContent = model.title;
  $('size').textContent = `${model.board_mm[0]} × ${model.board_mm[1]} mm`;
  const { credit, license, repo } = model.source;
  $('credit').textContent = license ? `${credit} (${license})` : credit;
  $('credit').title = $('credit').textContent;
  if (repo) $('credit').href = repo;
  else $('credit').removeAttribute('href');
  pinNames.open([]);
  listContents();
  next.onChange((gpio, level) => {
    if (board !== next) return;
    showLeds();
    explorer.showLevel(gpio, level);
    if (selection.current?.kind === 'pin') inspector.update();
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
  pinNames.open(model.pins);
  if (!program.copper) listContents(); // the names of the parts are in the 3D model
  if (program.circuit) drawHeat(program.circuit);
  openPresses();
  if (selection.current) showSelected(selection.current);
  commands.changed();
  document.documentElement.dataset.ready = 'true';
}
mountViewAids($('stage'), scene);
scene.watch(() => {
  pinNames.place();
  presses.place();
  results.place();
});

// ---- the buttons of the 3D board ----
const presses = new Presses({
  scene,
  running: () => state === 'running',
  free: () => state === 'running' && !probe.on,
  down: ({ restart: fresh, signal, seconds: least }) => {
    if (fresh) {
      worker.postMessage({ type: 'pause' });
      return allOff();
    }
    // it stays down for a moment even after a short click: the chip may run slower than life
    recorder.recordPress(signal, Math.round(least * 1000));
    worker.postMessage({ type: 'set', signal, value: 1 });
    worker.postMessage({ type: 'press', signal, cycles: least * cyclesPerSecond() });
  },
  up: ({ restart: fresh, signal }) => {
    if (!fresh) return worker.postMessage({ type: 'set', signal, value: 0 }); // it comes up when the chip has seen it
    presses.show();
    startAgain();
  },
});
const openPresses = () => presses.open(model.parts, program.circuit ?? program);

// ---- instruments and results ----
const instruments = new Instruments({ ...meterElements($('meters')), scope: new Oscilloscope(scopeElements($('scope'))) });
function addVoltmeter(from) {
  instruments.addMeter('V', from);
  docks.show('instruments');
}
function addAmmeter(from) {
  if (!program.circuit.wires.length) throw new Error('No wire of this circuit has a measured current. A 0 V source in a wire measures it.');
  instruments.addMeter('A', from);
  docks.show('instruments');
}
function addTrace(from) {
  instruments.addTrace(from);
  docks.show('scope');
}
const copper = new CopperPanel({ ...copperElements($('copper-list')), section: $('copper') });
let impedanceGroup = null;
let impedanceCache = null; // { file, overlay }
function showImpedance(file) {
  if (impedanceGroup) {
    impedanceGroup.parent?.remove(impedanceGroup);
    impedanceGroup.userData.dispose?.();
    impedanceGroup = null;
  }
  if (!file || !onShow() || !program?.ownBoard) return null;
  if (impedanceCache?.file !== file) impedanceCache = { file, overlay: computeImpedanceOverlay(file) };
  const { model: { board_mm: [, , thickness] }, middle } = program.ownBoard;
  impedanceGroup = buildImpedanceGroup(impedanceCache.overlay, { thickness, middle, THREE });
  scene.scene?.add(impedanceGroup);
  return impedanceCache.overlay;
}
const results = new Results($('stage'), {
  canvas: $('view'), copper, scene: () => (onShow() ? scene : null), program: () => program, waves: () => instruments.waves, level: (gpio) => board.level(gpio),
  impedance: showImpedance,
  changed: () => {
    if (document.activeElement !== $('air')) $('air').value = results.air.value; // it can be set at the legend too
    commands.changed();
  },
});
let aimed = null; // the place of a pad that was named, instead of the one under the pointer
const probeParts = probeElements($('probe'));
const probe = new ProbePanel({ ...probeParts, label: $('part'), view: $('view') }, {
  copper, model: () => model, program: () => program, scene: () => (onShow() ? { pointAt: (x, y) => aimed ?? scene.pointAt(x, y), setNeedle: (...where) => scene.setNeedle(...where) } : null), waves: () => (program.circuit ? instruments.waves : null),
  keep: (red, black) => {
    instruments.addMeter('V', { red, black, mode: 'dc' });
    instruments.addTrace({ red, black });
  },
});
const clearProbe = () => probeParts.clear.click();
function turnProbe(on = !probe.on) {
  probe.turn(on);
  results.probing = on;
  if (on) docks.show('instruments', { open: false });
}
/** Puts a lead on a pad by its name: 'R1.1', or 'IO5' of a header. black: the black lead */
async function probePad(name, black = false) {
  const at = placeOfPad(name);
  if (!at) throw new Error(`There is no pad "${name}". A pad is the reference and its number, such as R1.1, or the name of a header pin.`);
  if (!onShow()) throw new Error('The 3D board is still loading.');
  if (!probe.on) turnProbe(true);
  aimed = at;
  const done = probe.put(0, 0, black);
  aimed = null;
  await done;
}
function placeOfPad(name) {
  const pin = model.pins.find((p) => [p.name, `GPIO${p.gpio}`].includes(name));
  if (pin) {
    const [x, , z] = pinPosition(model, pin);
    return { at: [x * 1000, z * 1000], side: 'front' };
  }
  if (!program.copper || !program.ownBoard) return null;
  const { nets } = copperOf(program.copper);
  const [, ref, number] = /^(.+)\.([^.]+)$/.exec(name) ?? [];
  const pad = [...nets.values()].flatMap((n) => n.pads).find((p) => p.ref === ref && p.number === number);
  if (!pad) return null;
  const [polygon] = pad.polygons;
  const middle = [0, 1].map((i) => polygon.reduce((sum, p) => sum + p[i], 0) / polygon.length - program.ownBoard.middle[i]);
  return { at: middle, side: pad.layers.includes(0) ? 'front' : 'back', ref };
}

// ---- the pointer on the board ----
/** What a click selects: a part, else the net of the copper there, or a header pin */
async function selectAt(x, y) {
  const spot = scene.pointAt(x, y);
  const part = spot?.ref && partOfMesh(scene.partAt(x, y));
  if (part && contents.parts.some((p) => p.id === part.id)) return select('part', part.id);
  if (!spot) return selection.nothing();
  if (program.copper && program.ownBoard) {
    const { middle } = program.ownBoard;
    const found = await copper.find([spot.at[0] + middle[0], spot.at[1] + middle[1]], spot.side);
    return found && contents.nets.some((n) => n.id === found.net) ? select('net', found.net) : selection.nothing();
  }
  const pin = model.pins.find((p) => {
    const [px, , pz] = pinPosition(model, p);
    return Math.hypot(px * 1000 - spot.at[0], pz * 1000 - spot.at[1]) <= PIN_REACH;
  });
  return pin?.gpio === undefined ? selection.nothing() : select('pin', contents.pins.find((p) => p.gpio === pin.gpio).id);
}
let touched = null; // where the pointer went down
$('view').addEventListener('pointerdown', (e) => { touched = !e.button && e.isPrimary ? { x: e.offsetX, y: e.offsetY } : null; });
$('view').addEventListener('pointerup', (e) => {
  const still = touched && Math.hypot(e.offsetX - touched.x, e.offsetY - touched.y) <= STILL;
  touched = null;
  if (!still) return;
  if (probe.on) probe.put(e.offsetX, e.offsetY, e.shiftKey);
  else selectAt(e.offsetX, e.offsetY);
});
let hovering = 0;
$('view').addEventListener('pointermove', (e) => {
  const [x, y, turning] = [e.offsetX, e.offsetY, e.buttons];
  cancelAnimationFrame(hovering);
  hovering = requestAnimationFrame(() => {
    const spot = turning ? null : scene.pointAt(x, y);
    const [width, height] = model.board_mm;
    $('status-place').textContent = spot ? `x ${(spot.at[0] + width / 2).toFixed(1)}, y ${(height / 2 - spot.at[1]).toFixed(1)} mm` : '';
    if (probe.on) return void (turning || probe.hover(x, y));
    const name = spot?.ref ? scene.partAt(x, y) : null;
    const known = Boolean(name && partOfMesh(name));
    const button = state === 'running' && presses.has(name);
    $('view').style.cursor = known ? 'pointer' : '';
    $('part').textContent = button ? `${name}: press and hold` : known ? name : '';
    $('part').hidden = !known;
  });
});
$('view').addEventListener('pointerleave', () => {
  cancelAnimationFrame(hovering);
  $('status-place').textContent = '';
  if (probe.on) probe.leave(); else $('part').hidden = true;
});

// ---- running a program ----
let serial = new SerialText();
let runId = 0;
let limits = null;
let seconds = 0; // of chip time
let supplyVolts; // of the chip
const pace = new Pace();
const STATES = { idle: 'Stopped', loading: 'Loading', running: 'Running', paused: 'Paused', error: 'Stopped by an error' };

function show(next) {
  state = next;
  scene.setRunning(state === 'running');
  $('sim-state').textContent = STATES[state];
  $('sim-state').dataset.state = state;
  if (state !== 'running') {
    pace.forget();
    $('pace').textContent = '';
  }
  controls.setRunning(state === 'running');
  explorer.setByHand(byHand());
  if (selection.current?.kind === 'pin') inspector.draw();
  commands.changed();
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
  messages.set('program', []);
  messages.set('supply', []);
  limits = null;
  seconds = 0;
  volts = new Map();
  explorer.showVolts();
  showDanger();
  allOff();
  controls.dark();
  showLeds();
};

function fail(message) {
  complain($('program-error'), message);
  messages.set('program', [{ level: 'bad', about: 'Program', text: message }]);
  show('error');
}

worker.onmessage = ({ data }) => {
  if (data.type === 'spice') {
    const done = spicePending.get(data.reqId);
    if (done) {
      spicePending.delete(data.reqId);
      done(data);
    }
    return;
  }
  if (data.id !== runId) return; // from a program that was replaced
  if (data.type === 'ready') {
    if (program.circuit) {
      instruments.start(data.waveforms);
      limits = new Limits(data.waveforms, program.circuit.limits);
    }
    copper.start(data.waveforms);
    results.start();
    show('running');
    run();
  } else if (data.type === 'error') {
    const own = program.files?.circuit;
    fail((own && circuitError(data.message, own.text)) || `The program could not run: ${data.message}`);
  } else if (data.type === 'state' && ['running', 'paused'].includes(state) && !presses.held?.restart) {
    for (const gpio of board.gpios) if (gpio in data.levels) board.setLevel(gpio, data.levels[gpio]);
    seconds = data.cycles / program.clockHz;
    $('time').textContent = seconds < 0.1 ? `${(seconds * 1000).toFixed(2)} ms of chip time` : `${seconds.toFixed(2)} s of chip time`;
    if (state === 'running') {
      pace.add(performance.now(), seconds);
      $('pace').textContent = paceText(pace.times);
    }
    showCircuit(data);
    presses.show(data.held);
    controls.showPictures(data.pictures);
    controls.showSupply(data.supply);
    showReset(data.supply);
    supplyVolts = data.supply.routed ? data.supply.vdd_volts : undefined;
    if (data.text) {
      const out = $('serial');
      const atEnd = out.scrollTop + out.clientHeight >= out.scrollHeight - 4;
      out.textContent = (out.textContent + serial.clean(data.text)).slice(-MAX_SERIAL);
      if (atEnd) out.scrollTop = out.scrollHeight;
    }
  }
};
worker.onerror = (e) => {
  for (const done of spicePending.values()) done({ ok: false, reason: e.message });
  spicePending.clear();
  fail(`The program could not run: ${e.message}`);
};

// ---- messages ----
function showNotes() {
  const { left = [], circuit, copper: tracks } = program;
  const note = (about, text) => ({ level: 'info', about, text });
  messages.set('project', [note('Project', program.note), ...board.hints.map((text) => note('Pins', text))]);
  messages.set('left', left.map(({ ref, value, why, fitted }) => ({ level: fitted ? 'warning' : 'info', ref, text: `${value ? `${value}: ` : ''}${fitted ? 'not simulated' : 'not on this board'}, ${why}` })));
  messages.set('checks', checksOf(program)); // before the first run
  messages.set('estimates', [
    ...(circuit?.heat ? [note('Temperature', EXPLAIN.temperature)] : []),
    ...(tracks ? [note('Copper', EXPLAIN.copper)] : []),
    ...(circuit?.devices?.length ? [note('Sensors', EXPLAIN.devices)] : []),
    ...(circuit?.strips?.length ? [note('LED strips', EXPLAIN.strips)] : []),
  ]);
}
/** More voltage than the chip can take. Stays until the program is started again */
function showDanger() {
  const found = limits?.found ?? [];
  $('danger').hidden = !found.length;
  const title = found.length ? 'This voltage could damage a real chip' : '';
  if ($('danger-title').textContent !== title) $('danger-title').textContent = title; // said aloud once, not at each change
  messages.set('limits', found.length ? [...found.map((f) => ({ level: 'bad', about: 'Limit', text: limitText(f) })), { level: 'info', about: 'Limit', text: EXPLAIN.limits }] : []);
}
function showReset({ routed, held_in_reset: held }) {
  messages.set('supply', routed && held ? [{ level: 'warning', about: 'Supply', text: $('chip-state').textContent }] : []);
}

// ---- the circuit around the chip ----
let refresh;
let heldNow = [];
/** The chip reports 60 times a second. Reading and drawing 15 times is enough, and leaves a phone time to breathe */
function showCircuit({ waves: samples, held }) {
  if (!program.circuit) return;
  instruments.add(samples);
  limits.add(samples);
  heldNow = held;
  refresh ??= setTimeout(() => {
    refresh = undefined;
    if (program.circuit) drawCircuit(program.circuit);
  }, REFRESH_MS);
}
function drawCircuit(circuit) {
  instruments.draw();
  probe.update();
  results.update();
  showDanger();
  if (performance.now() - heatDrawn > HEAT_MS) drawHeat(circuit);
  controls.drawLamps(instruments.waves);
  controls.showHeld([...heldNow, presses.held?.signal]);
  if (performance.now() - voltsRead > VOLTS_MS) readVolts(circuit);
}
let voltsRead = 0;
function readVolts(circuit) {
  const { waves } = instruments;
  const samples = waves?.last(1 / circuit.hz);
  if (!samples) return;
  voltsRead = performance.now();
  const levels = levelsOf(samples);
  volts = new Map(contents.nets.flatMap(({ id, wave }) => (wave === undefined ? [] : [[id, wave === null ? '0 V' : levelText(levels[waves.channels.indexOf(wave)])]])));
  explorer.showVolts(volts);
  schematicView?.setVoltages(volts);
  inspector.update();
}
let heatDrawn = 0;
function drawHeat(circuit) {
  heatDrawn = performance.now();
  circuit.heat?.forEach((part, i) => {
    const { watts, celsius } = heatOf(part, instruments.waves, (gpio) => board.level(gpio), results.heat.air);
    const said = { note: part.note, watts: powerText(watts), degrees: degreesText(part, celsius) };
    heat.set(part.ref, said);
    const row = $('heat').children[i];
    row.querySelector('.watts').textContent = said.watts;
    row.querySelector('.degrees').textContent = said.degrees;
  });
}
$('air').addEventListener('input', () => {
  if (!$('air').checkValidity() || !$('air').value) return;
  results.setAir({ air: $('air').valueAsNumber });
  if (program.circuit) drawHeat(program.circuit);
});
$('heat').addEventListener('click', (e) => {
  const ref = e.target.closest('tr')?.dataset.ref;
  if (contents.parts.some((p) => p.id === ref)) select('part', ref);
});
$('copper-list').addEventListener('click', (e) => {
  const net = e.target.closest('tr')?.querySelector('th')?.textContent;
  if (contents.nets.some((n) => n.id === net)) select('net', net);
});

function buildCircuit() {
  const { circuit } = program;
  $('circuit').hidden = !circuit;
  $('no-circuit').hidden = Boolean(circuit);
  $('scope').hidden = !circuit;
  $('scope-empty').hidden = Boolean(circuit);
  controls.open(circuit, program.clockHz);
  heat.clear();
  $('temperature').hidden = !circuit?.heat;
  $('no-tables').hidden = Boolean(circuit?.heat || program.copper);
  $('heat').replaceChildren(...(circuit?.heat ?? []).map(({ ref, name, note }) => make('tr', { className: 'part-heat', title: note, 'data-ref': ref, 'data-command': 'select.part', 'data-args': JSON.stringify({ part: ref }) },
    make('th', { scope: 'row', textContent: name }), make('td', { className: 'degrees number', textContent: '–' }), make('td', { className: 'watts number', textContent: '–' }))));
  if (circuit) instruments.open(circuit);
  spice.open(program);
  overrides.open(program, contents);
  copper.open(program.copper);
  probe.open();
}

function choose(next) {
  worker.postMessage({ type: 'pause', id: ++runId });
  presses.held = null;
  selection.nothing();
  results.open(); // the colours of the project before go away with it
  program = next;
  recorder = new SessionRecorder({
    name: next.title ? `${next.title} test` : 'board test',
    ...(next.id && programs.includes(next) ? { example: next.id } : {}),
  });
  loadProjectSchematics(next);
  useBoard(program);
  openPresses(); // the board may be the same one, with another circuit
  const known = programs.includes(program);
  $('choice').replaceChildren(...[...programs, ...(known ? [] : [program])].map((p) => make('option', { textContent: p.title, selected: p === program })));
  $('project-name').textContent = program.title;
  document.title = `${program.title} - LabWired`;
  buildCircuit();
  showNotes();
  $('speed').value = program.startFast ? 'full' : 'slow';
  $('time').textContent = 'Not started';
  show('idle');
  clear();
  const { circuit } = program;
  docks.show(!circuit ? 'selection' : circuit.strips?.length || circuit.devices?.length ? 'controls' : 'instruments', { open: false }); // what there is to see first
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
      values: controls.values,
      measured: controls.measured,
      program: { system: copper.system() ?? program.system, chip: program.chip, displays: controls.displays, ...parts },
    });
  } catch (error) {
    fail(error.message);
  }
}
function toggleRun() {
  if (state === 'running') {
    worker.postMessage({ type: 'pause' });
    show('paused');
  } else if (state === 'paused') {
    show('running');
    run();
  } else start();
}
function restart() {
  if (program.copper) {
    worker.postMessage({ type: 'pause' });
    return void start(); // the copper may go into the circuit now, or out of it
  }
  clear();
  startAgain();
}
function setSpeed(speed) {
  if (!['slow', 'full'].includes(speed)) throw new Error('The speed is "slow" or "full".');
  $('speed').value = speed;
  if (state === 'running') run();
  pace.forget();
  commands.changed();
}
$('speed').addEventListener('change', () => setSpeed($('speed').value));

// ---- used by start.js and actions.js ----
export const bench = {
  selection, results, probe, controls, pinNames, instruments, spice, schematicView, recorder, setSchematicOpen, saveTestJson, select, toggleRun, restart, setSpeed, turnProbe, probePad, clearProbe, addVoltmeter, addAmmeter, addTrace, setPin,
  showAcSensitivity: () => {
    docks.show('instruments');
    $('spice-panel').open = true;
    spice.focus();
  },
  get state() { return state; },
  get program() { return program; },
  get chip() { return chipName(); },
  get contents() { return contents; },
  get speed() { return $('speed').value; },
  look: (name) => (name === 'fit' ? scene.fit() : scene.view(name)),
  turnOver: () => scene.turnOver(),
  /** A panel came to the front: what is hidden is not kept up to date */
  redraw: () => {
    if (!program.circuit) return;
    instruments.draw();
    results.update();
  },
  /** For pageState() */
  get about() { return { serial: $('serial').textContent, seconds, pace: pace.times, supplyVolts, error: state === 'error' ? $('program-error').textContent : undefined, messages: messages.list }; },
};
/** docks: see docks.js. complain(place, text) shows an error. applyOverrides(next) rebuilds the open project */
export function setUp(from) {
  ({ docks, complain, applyOverrides } = from);
}
export function chooseById(id) {
  if (program.id !== id) choose(programs.find((p) => p.id === id));
  scene.draw();
}
/** A board without a program: to look at, and to set pins by hand */
export function chooseBoard(id) {
  const { title } = catalog.models.find((m) => m.id === id);
  const own = programs.some((p) => p.board === id);
  if (program.id !== `board/${id}`) choose({ id: `board/${id}`, title: own ? 'No program' : title, board: id, note: own ? 'Choose a project above, or open your own.' : 'This chip cannot run programs here yet. You can look around and set pins by hand.' });
  scene.draw();
}
export function chooseFile(opened) {
  if (program !== opened) choose(opened);
  scene.draw();
}
/** Back to the start page: stop, but keep the project as it is */
export function leave() {
  if (state === 'running') toggleRun();
}
export function apply(settings) {
  scene.setDetail(settings.detail);
}

// The tests drive the board through this.
window.labwiredViewer = { get board() { return board; }, scene, bench, schematicView, get recorder() { return recorder; } };
