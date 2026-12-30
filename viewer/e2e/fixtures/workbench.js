// The smallest page with the results and the instruments: it shows how a page puts them together, and the page tests use it.
//   workbench.html?project=blue-pill&theme=light     then window.workbench
import catalog from '../../../models3d/models.json';
import { Board } from '../../src/board.js';
import { Commands } from '../../src/commands.js';
import { CopperPanel, copperElements } from '../../src/copper-panel.js';
import { Instruments, meterElements } from '../../src/instruments.js';
import { Oscilloscope, scopeElements } from '../../src/oscilloscope.js';
import { ProbePanel, probeElements } from '../../src/probe-panel.js';
import { circuitOfBoard, openProject, programs } from '../../src/programs.js';
import { Results } from '../../src/results.js';
import { BoardScene } from '../../src/scene.js';

const $ = (id) => document.getElementById(id);
const models = import.meta.glob('../../../models3d/glb/*.glb', { query: '?url', import: 'default', eager: true });
const asked = new URLSearchParams(location.search);
document.documentElement.dataset.theme = asked.get('theme') ?? 'dark';

let [program, board, running, id] = [{}, null, false, 0];
const scene = new BoardScene($('view'));
const shown = () => (scene.board === board ? scene : null);
const level = (gpio) => board.level(gpio);

const instruments = new Instruments({ ...meterElements($('meters')), scope: new Oscilloscope(scopeElements($('dock'))) });
const copper = new CopperPanel(copperElements($('copper')));
const results = new Results($('stage'), { canvas: $('view'), copper, scene: shown, program: () => program, waves: () => instruments.waves, level, changed: () => commands.changed() });
const toggle = document.createElement('button');
toggle.textContent = 'Probe';
const probe = new ProbePanel({ ...probeElements($('probe')), toggle, label: $('label'), view: $('view') }, {
  copper, model: () => board.model, program: () => program, scene: shown, waves: () => instruments.waves,
  keep: (red, black) => { instruments.addMeter('V', { red, black, mode: 'dc' }); instruments.addTrace({ red, black }); },
});
scene.onDraw = () => results.place();
$('view').addEventListener('pointermove', (e) => { if (probe.on && !e.buttons) probe.hover(e.offsetX, e.offsetY); });
$('view').addEventListener('click', (e) => { if (probe.on) probe.put(e.offsetX, e.offsetY, e.shiftKey); });
toggle.addEventListener('click', () => { results.probing = probe.on; });

const commands = new Commands();
commands.add(...results.commands());
const buttons = new Map(commands.list().map((c) => [c.id, Object.assign(document.createElement('button'), { textContent: c.title, title: c.hint, onclick: () => commands.run(c.id) })]));
$('bar').append(...buttons.values(), toggle);
commands.watch(() => { for (const c of commands.list()) { buttons.get(c.id).disabled = Boolean(c.disabled); buttons.get(c.id).setAttribute('aria-pressed', c.checked); } });

const worker = new Worker(new URL('../../src/engine.worker.js', import.meta.url), { type: 'module' });
let drawn = 0;
worker.onmessage = ({ data }) => {
  if (data.id !== id) return;
  if (data.type === 'error') throw new Error(data.message);
  if (data.type === 'ready') {
    instruments.start(data.waveforms);
    copper.start(data.waveforms);
    results.start();
    pause(false);
  }
  if (data.type !== 'state' || !running) return;
  for (const gpio of board.gpios) if (gpio in data.levels) board.setLevel(gpio, data.levels[gpio]);
  instruments.add(data.waves);
  if (performance.now() - drawn < 66) return;
  drawn = performance.now();
  instruments.draw();
  results.update();
  probe.update();
};

/** Opens a project of the viewer, or one from openProject(), and waits for its board */
async function open(next) {
  running = false;
  worker.postMessage({ type: 'pause', id: (id += 1) });
  results.open(); // before the board changes
  program = next;
  board = new Board(program.ownBoard?.model ?? catalog.models.find((m) => m.id === program.board));
  copper.open(program.copper);
  await scene.load(board, program.ownBoard?.build ?? models[`../../../models3d/glb/${program.board}.glb`]);
  instruments.open(program.circuit);
  probe.open();
  commands.changed();
}
async function run() {
  const parts = await program.parts();
  worker.postMessage({ type: 'load', id: (id += 1), engineUrl: new URL('/engine/', location.href).href, gpios: board.gpios, values: {}, program: { system: copper.system() ?? program.system, chip: program.chip, displays: [], ...parts } });
}
function pause(paused = true) {
  running = !paused;
  scene.setRunning(running);
  worker.postMessage(paused ? { type: 'pause' } : { type: 'run', cyclesPerSecond: asked.has('slow') ? program.slowMotion : program.clockHz });
}

window.workbench = { commands, copper, instruments, open, pause, probe, results, run, scene, press: (signal, seconds) => worker.postMessage({ type: 'press', signal, cycles: seconds * program.clockHz }), openBoard: (name, text, more = '', firmware) => {
  const circuit = circuitOfBoard(name, text);
  return open(openProject({ firmware, circuit: { ...circuit, text: circuit.text.replace(/\.end$/, more) } }));
} };
await open(programs.find((p) => p.id === (asked.get('project') ?? 'blue-pill')));
document.documentElement.dataset.ready = 'true';
