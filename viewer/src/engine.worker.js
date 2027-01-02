// Runs the simulator off the page's own thread, so the 3D view stays smooth.
import { Machine } from './machine.js';

const TICK_MS = 16;
const WORK_MS = 12; // leave time to hear "pause"

let engine, machine, program, gpios, speed, timer, last;
let held = []; // [{ signal, until }]: pressed buttons, and the cycle at which each is let go
let values = {}; // what the page set for good, such as the supply; it lasts through a restart
let measured = new Map(); // 'component channel' -> { component, channel, value }; it lasts through a restart too
let shown = new Map(); // display -> the generation of the picture that the page has
let looked = 0;
let id; // of the run that the page asked for last; replies carry it, so the page can ignore late ones

async function ensureEngine(engineUrl) {
  const url = new URL('labwired_wasm.js', engineUrl).href;
  try {
    engine ??= await import(/* @vite-ignore */ url).then(async (e) => (await e.default(), e));
  } catch (error) {
    throw new Error(`the simulator is not installed (${error.message}). See viewer/README.md`);
  }
  return engine;
}

async function load(message) {
  await ensureEngine(message.engineUrl);
  if (message.id !== id) return; // another program was asked for meanwhile
  ({ program, gpios, values } = message);
  measured = new Map((message.measured ?? []).map((m) => [`${m.component} ${m.channel}`, m]));
  restart();
}

async function handleSpice(data) {
  const { reqId, op, engineUrl, netlist, node, arg } = data;
  try {
    const mod = await ensureEngine(engineUrl);
    const fnName = op === 'ac' ? 'spice_ac' : op === 'parts' ? 'spice_parts' : op === 'op' ? 'spice_op' : null;
    if (!fnName) throw new Error(`Unknown spice operation "${op}"`);
    if (typeof mod[fnName] !== 'function') {
      postMessage({ type: 'spice', reqId, ok: false, reason: `This WASM engine build does not include ${fnName}. Rebuild the engine to enable AC and sensitivity analysis.` });
      return;
    }
    const raw = op === 'op' ? mod.spice_op(netlist) : mod[fnName](netlist, node, arg);
    postMessage({ type: 'spice', reqId, ok: true, raw });
  } catch (error) {
    postMessage({ type: 'spice', reqId, ok: false, reason: error?.message ?? String(error) });
  }
}

function restart() {
  machine?.free();
  machine = undefined;
  held = [];
  machine = new Machine(engine.WasmSimulator, program, gpios);
  for (const [signal, value] of Object.entries(values)) machine.set(signal, value);
  machine.measure([...measured.values()]);
  shown = new Map((program.displays ?? []).map((name) => [name, null]));
  postMessage({ type: 'ready', id, waveforms: machine.waveforms });
}

const LOOK_MS = 100;
/** The pictures that changed: [{ name, width, height, bytes }] */
function pictures() {
  if (!shown.size || performance.now() - looked < LOOK_MS) return [];
  looked = performance.now();
  return [...shown].flatMap(([name, generation]) => {
    const picture = machine.display(name, generation);
    if (!picture) return [];
    shown.set(name, picture.generation);
    return [{ name, ...picture }];
  });
}

function tick() {
  const now = performance.now();
  // never try to catch up after the tab was asleep
  let budget = Math.round((speed * Math.min(now - last, 100)) / 1000);
  last = now;
  let text = '';
  const levels = {};
  while (budget > 0 && performance.now() - now < WORK_MS) {
    const part = Math.min(budget, 20_000);
    const seen = machine.step(part);
    budget -= part;
    text += seen.text;
    Object.assign(levels, seen.levels);
    for (const { signal } of held.filter((h) => h.until <= machine.cycles)) machine.set(signal, values[signal] ?? 0);
    held = held.filter((h) => h.until > machine.cycles);
  }
  postMessage({ type: 'state', id, cycles: machine.cycles, text, levels, waves: machine.waves(), held: held.map((h) => h.signal), pictures: pictures(), supply: machine.supply() });
}

function pause() {
  clearInterval(timer);
  timer = undefined;
}

const guarded = (work) => async (...args) => {
  try {
    await work(...args);
  } catch (error) {
    pause();
    postMessage({ type: 'error', id, message: error.message ?? String(error) });
  }
};

onmessage = guarded(async ({ data }) => {
  if (data.type === 'spice') {
    await handleSpice(data);
    return;
  }
  if (data.id !== undefined) id = data.id;
  if (data.type === 'load') await load(data);
  if (data.type === 'restart') restart();
  if (data.type === 'pause') pause();
  if (data.type === 'press' && machine) {
    machine.set(data.signal, data.value ?? 1);
    held = [...held.filter((h) => h.signal !== data.signal), { signal: data.signal, until: machine.cycles + data.cycles }];
  }
  if (data.type === 'set') {
    values[data.signal] = data.value;
    if (!held.some((h) => h.signal === data.signal)) machine?.set(data.signal, data.value);
  }
  if (data.type === 'measure') {
    measured.set(`${data.component} ${data.channel}`, { component: data.component, channel: data.channel, value: data.value });
    machine?.measure([measured.get(`${data.component} ${data.channel}`)]);
  }
  if (data.type === 'run') {
    speed = data.cyclesPerSecond;
    last = performance.now();
    timer ??= setInterval(guarded(tick), TICK_MS);
  }
});
