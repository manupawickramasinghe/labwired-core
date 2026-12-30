// One open project for an AI agent: a board or circuit with a program, run and measured in Node with the same engine
// and the same modules as the page. Knows nothing about MCP.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { devicesOf, inputsOf, isDisplay } from '../src/board-devices.js';
import { C3, labelOf, oneOf, pinCalled } from '../src/chips.js';
import { chipOf, circuitError, connectCircuit, readCircuit } from '../src/circuit.js';
import { CopperCircuit } from '../src/copper-circuit.js';
import { NetCopper } from '../src/copper-loss.js';
import { programFor } from '../src/firmware.js';
import { heatOf } from '../src/heat.js';
import { whyNoChip } from '../src/kicad-chip.js';
import { readCopper } from '../src/kicad-copper.js';
import { circuitFromBoard, isPlug, joinsOf } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { Limits, limitText } from '../src/limits.js';
import { Machine } from '../src/machine.js';
import { partsOf } from '../src/own-board.js';
import { SerialText } from '../src/serial.js';
import { MODES, Waves, reading, thin } from '../src/waves.js';

const PART_MS = 5; // the chip runs in such pieces, and in between this program can hear its input
export const KEPT_SECONDS = 0.2; // of the waveforms
const MOST_REAL_MS = 100_000;
const MOST_BYTES = 32 * 1024 * 1024;
const MOST_SERIAL = 1_000_000;
const BURST = 'wifi_burst';

const ours = (path) => new URL(`../../${path}`, import.meta.url);
const isGround = (name) => /^(0|gnd|ground)$/i.test(name);
const known = (what, name, names) => new Error(`There is no ${what} "${name}". ${names.length ? `There are: ${names.slice(0, 60).join(', ')}.` : 'This project has none.'}`);

/** Reads a file for the agent, only from inside the folder that the person allowed. root: a real path */
export function readInside(root, path) {
  let real;
  try {
    real = realpathSync(resolve(root, path)); // follows symbolic links, so they cannot lead outside
  } catch {
    throw new Error(`There is no file "${path}" in ${root}.`);
  }
  const from = relative(root, real);
  if (from === '..' || from.startsWith(`..${sep}`) || isAbsolute(from)) throw new Error(`"${path}" is outside the folder that this server may read, ${root}. Start it with --root to allow another one.`);
  const about = statSync(real);
  if (!about.isFile()) throw new Error(`"${path}" is not a file.`);
  if (about.size > MOST_BYTES) throw new Error(`"${path}" is larger than 32 MB.`);
  return readFileSync(real);
}

export class Session {
  #serial;
  #text = '';
  #dropped = 0; // characters of the serial text that are no longer kept
  #on = new Map(); // signal -> value; it lasts through a restart
  #sensors = new Map();

  /** WasmSimulator: the engine. root: the only folder to read from */
  constructor(WasmSimulator, root) {
    Object.assign(this, { WasmSimulator, root: realpathSync(root) });
  }

  /** board, circuit, firmware: paths. add: lines of a circuit for what is plugged into the board from outside */
  open({ board, circuit, firmware, add = '' }) {
    if (board && circuit) throw new Error('Give a board or a circuit, not both. What is plugged into a board goes into "add".');
    if (!board && !circuit) throw new Error('Give the path of a .kicad_pcb file as "board", or of a SPICE circuit as "circuit".');
    const next = { left: [], notes: [] };
    let text;
    if (board) {
      const file = readInside(this.root, board).toString();
      const read = readBoard(file);
      const made = circuitFromBoard(read);
      if (!made.chip) throw new Error(whyNoChip(read.parts));
      const { lines, left } = devicesOf(read, made);
      text = made.text.replace(/\.end$/, () => [...lines, add, '.end'].join('\n'));
      const { leds, warm } = partsOf(read, made.made, read.parts);
      Object.assign(next, { file, made, left, leds, warm, parts: read.parts });
    } else text = `${readInside(this.root, circuit)}\n${add}`;
    const program = firmware && new Uint8Array(readInside(this.root, firmware));
    const said = chipOf(text);
    const found = program && programFor(program, said);
    const chip = said ?? found?.chip ?? C3;
    if (!found && chip !== C3) throw new Error(`Give a program for the ${chip.name} too, as "firmware": an .elf, .hex or .bin file.`);
    if (!found) next.notes.push('No firmware was given, so the chip runs the Blink example, which switches GPIO8.');
    if (chip !== C3) next.notes.push(`This is ${oneOf(chip)}. Its own current, a reset by a low supply and too much voltage on a pin are not simulated for this chip yet.`);
    const { system, circuit: around } = connectCircuit(text, { leds: next.leds, warm: next.warm, fallback: chip });
    const read = readCircuit(text, chip);
    next.program = {
      system,
      chip: readFileSync(ours(`configs/chips/${chip.file}.yaml`), 'utf8'),
      ...(found?.kind !== 'flash' ? { firmware: found?.bytes ?? readFileSync(ours('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf')) }
        : { blobs: { esp32c3_flash: found.bytes, esp32c3_irom: readFileSync(ours('crates/core/roms/esp32c3/esp32c3_rom.bin')), esp32c3_drom: readFileSync(ours('crates/core/roms/esp32c3/esp32c3_drom.bin')) } }),
    };
    next.sensors = around.devices.map(({ id, type }) => ({ id, type, inputs: isDisplay(type) ? [] : inputsOf(readFileSync(ours(`configs/devices/${type}.yaml`), 'utf8')) }));
    next.controls = new Map([...read.controls.map((name) => [name, `ui.${name}.on`]), ...(around.supply ? [[BURST, 'ui.lw_send.on']] : [])]);
    if (around.bare.length) next.notes.push(`No pull-up resistor was found on ${around.bare.join(' and ')}. This simulation cannot notice that, but on the real board the bus may not work.`);
    const last = this.project;
    const [on, sensors] = [this.#on, this.#sensors];
    Object.assign(this, { project: { ...next, text, around, read, period: 1 / around.hz } });
    [this.#on, this.#sensors] = [new Map(), new Map()];
    try {
      this.restart();
    } catch (error) {
      // a circuit that does not work must not take the project before with it
      this.project = last;
      [this.#on, this.#sensors] = [on, sensors];
      throw new Error(circuitError(error.message ?? String(error), text) ?? error.message ?? String(error));
    }
  }

  restart() {
    this.#needsProject();
    const machine = new Machine(this.WasmSimulator, this.project.program, this.project.read.chip.pins);
    this.machine?.free();
    this.machine = machine;
    this.waves = new Waves(machine.waveforms, KEPT_SECONDS);
    this.limits = new Limits(machine.waveforms, this.project.around.limits);
    this.levels = {};
    this.#serial = new SerialText();
    this.#text = '';
    this.#dropped = 0;
    this.told = 0; // how much of the text run() has shown
    for (const [signal, value] of this.#on) machine.set(signal, value);
    machine.measure([...this.#sensors.values()]);
  }

  #needsProject() {
    if (!this.project) throw new Error('No project is open. Use open_project first.');
  }

  /** Clock cycles of the chip in a second */
  get clock() { return this.project.read.chip.clockHz; }

  /** The chip's time since its start, in ms */
  get ms() {
    return this.machine ? (this.machine.cycles / this.clock) * 1000 : 0;
  }

  /** Runs the chip. until: stops as soon as this gives something true. -> how many ms it ran */
  async run(ms, until = () => false) {
    this.#needsProject();
    const [from, started] = [this.ms, performance.now()];
    while (this.ms - from < ms - 1e-6 && !until() && performance.now() - started < MOST_REAL_MS) {
      const seen = this.machine.step(Math.max(1, Math.round((Math.min(PART_MS, ms - (this.ms - from)) * this.clock) / 1000)));
      Object.assign(this.levels, seen.levels);
      this.#text += this.#serial.clean(seen.text);
      const over = this.#text.length - MOST_SERIAL;
      if (over > 0) [this.#text, this.#dropped] = [this.#text.slice(over), this.#dropped + over];
      const samples = this.machine.waves();
      this.waves.add(samples);
      this.limits.add(samples);
      await new Promise((next) => { setImmediate(next); });
    }
    return this.ms - from;
  }

  /** What the program printed from position `since`. -> { text, next, missed: characters that were no longer kept } */
  serial(since = 0, most = Infinity) {
    const from = Math.max(0, since - this.#dropped);
    const text = this.#text.slice(from, from + most);
    return { text, next: this.#dropped + from + text.length, missed: Math.max(0, this.#dropped - since) };
  }

  get warnings() {
    return this.limits?.found.map(limitText) ?? [];
  }

  // ---- names ----
  /** 'GPIO4', a net of the board or a node of the circuit -> its node. '0' is ground */
  nodeOf(name) {
    this.#needsProject();
    const { read, made } = this.project;
    if (isGround(name)) return '0';
    const own = read.nodes.find((n) => n.toLowerCase() === name.toLowerCase());
    const node = own ?? made?.nodes[name] ?? made?.nodes[`/${name}`] ?? read.pins.get(pinCalled(read.chip, name));
    if (!node) throw known('node', name, read.nodes);
    return node;
  }

  /** The waveform of a node, null for ground */
  #waveOf(name) {
    const node = this.nodeOf(name);
    if (node === '0') return null;
    const wave = `board.v(${node})`;
    if (!this.waves.channels.includes(wave)) throw new Error(`The voltage of "${name}" is not recorded: ${this.project.read.nodes.includes(node) ? 'the simulator records at most 64 waves of a circuit' : 'no simulated part is connected to it'}.`);
    return wave;
  }

  #wireOf(name) {
    const names = this.project.around.wires.map(([wave]) => wave.slice('board.i('.length, -1));
    const own = names.find((n) => n.toLowerCase() === (/^chip$/i.test(name) ? 'vlw_chip' : name.toLowerCase()));
    if (!own) throw known('wire', name, names.map((n) => (n === 'Vlw_chip' ? 'chip' : n)));
    return `board.i(${own})`;
  }

  /** Parts on this node that are on the real board but have no model, so they are missing in every measurement here. A connector takes no current itself */
  missingAt(node) {
    const { left, parts, made } = this.project;
    if (!parts || node === '0') return [];
    return left.filter((l) => l.fitted && !isPlug(l.ref) && parts.some((p) => p.ref === l.ref && p.pads.some((pad) => made.nodes[pad.net] === node))).map((l) => l.ref);
  }

  // ---- measuring ----
  /** mode: dc, ac, rms, pp, min or max, over the last period. wire: measure a current there instead of a voltage */
  measure({ red, black, wire, mode = 'dc' }) {
    this.#needsProject();
    const period = this.project.period;
    if (wire === undefined && red === undefined) throw new Error('Say where to measure: "red", and "black" if not against ground, or "wire" for a current.');
    const lead = wire === undefined ? { red: this.#waveOf(red), black: black === undefined ? null : this.#waveOf(black) } : { red: this.#wireOf(wire), black: null };
    const sign = lead.red === null ? -1 : 1; // the red lead on ground
    const pair = lead.red === null ? { red: lead.black, black: null } : lead;
    if (pair.red === null) return 0;
    const read = (m) => reading(this.waves, { ...pair, mode: m }, 1 / period);
    if (read('dc') === null) throw new Error(`Run at least ${Math.ceil(period * 1000)} ms first: that is one period of this circuit.`);
    if (mode in MODES) return mode === 'dc' ? sign * read('dc') : read(mode);
    const { v } = this.waves.between(pair.red, pair.black, period);
    const ends = [Math.min(...v), Math.max(...v)].map((x) => x * sign).sort((a, b) => a - b);
    if (mode === 'min') return ends[0];
    if (mode === 'max') return ends[1];
    throw new Error(`"${mode}" is not known. Use dc, ac, rms, pp, min or max.`);
  }

  /** The last ms of some nodes: [{ name, t: [ms], v: [volts] }]. The lowest and highest value of each stretch stay in */
  waveform(names, ms, points) {
    this.#needsProject();
    return names.map((name) => {
      const wave = this.#waveOf(name);
      if (wave === null) throw new Error('Ground has no waveform: it is 0 V.');
      const { t, v } = this.waves.between(wave, null, ms / 1000);
      const kept = thin(v, points);
      return { name, t: kept.map((i) => t[i] * 1000), v: kept.map((i) => v[i]) };
    });
  }

  /** pin -> 'high', 'low' or 'not driven', for the pins that are part of the circuit or that the program moved */
  get pins() {
    this.#needsProject();
    const { pins, chip } = this.project.read;
    return chip.pins.filter((gpio) => pins.has(gpio) || this.levels[gpio] != null)
      .map((gpio) => ({ pin: labelOf(gpio), level: { 0: 'low', 1: 'high' }[this.levels[gpio]] ?? 'not driven', node: pins.get(gpio) ?? null }));
  }

  // ---- hands ----
  #control(name) {
    this.#needsProject();
    const { controls } = this.project;
    const own = [...controls.keys()].find((n) => n.toLowerCase() === name.toLowerCase());
    if (!own) throw known('button or switch', name, [...controls.keys()]);
    return controls.get(own);
  }

  async press(name, ms) {
    const signal = this.#control(name);
    this.machine.set(signal, 1);
    try {
      return await this.run(ms);
    } finally {
      this.machine.set(signal, this.#on.get(signal) ?? 0);
    }
  }

  switch(name, on) {
    const signal = this.#control(name);
    this.#on.set(signal, on ? 1 : 0);
    this.machine.set(signal, on ? 1 : 0);
  }

  setSensor(id, channel, value) {
    this.#needsProject();
    const { sensors } = this.project;
    const sensor = sensors.find((s) => s.id.toLowerCase() === id.toLowerCase());
    if (!sensor) throw known('sensor', id, sensors.map((s) => s.id));
    const input = sensor.inputs.find((i) => i.key === channel);
    if (!input) throw known(`value of ${sensor.id} called`, channel, sensor.inputs.map((i) => i.key));
    if (!(value >= input.min && value <= input.max)) throw new Error(`${sensor.id} ${channel} goes from ${input.min} to ${input.max} ${input.unit}.`);
    const set = { component: sensor.id, channel, value };
    this.#sensors.set(`${sensor.id} ${channel}`, set);
    this.machine.measure([set]);
  }

  // ---- the board ----
  #copperNets() {
    this.#needsProject();
    const { project } = this;
    if (!project.file) throw new Error('This project is a circuit without a board. Open a .kicad_pcb file for this.');
    if (!project.nets) {
      const board = readCopper(project.file);
      const joins = joinsOf(project.parts, project.left);
      project.nets = new Map(board.nets.filter((net) => net.pads.length > 1).map((net) => [net.name, new NetCopper(net, board, (ref) => joins[ref])]));
      project.assumed = board.assumed;
      project.currents = new CopperCircuit(project.text, project.made, [...project.nets.values()].map((net) => net.summary));
      project.currents.follow(this.waves.channels);
    }
    return project.nets;
  }

  /** Map(net name -> products of its currents, see CopperCircuit), or null before a whole period has run */
  #squares() {
    this.#copperNets();
    const samples = this.waves.last(this.project.period);
    return samples && this.project.currents.squares(samples);
  }

  /** -> [{ net, ohms, from, to, watts, volts, degrees, unknown }], the greatest loss first */
  copper() {
    const nets = this.#copperNets();
    const squares = this.#squares();
    const lost = [...nets.values()].filter(({ net }) => !net.name.startsWith('unconnected-')).map((copper) => {
      const { name, ohms, most: [a, b], terminals, unfilled, apart } = copper.summary;
      const pin = ({ ref, pads }) => `${ref}.${pads.join('/')}`;
      const own = squares?.get(name);
      const unknown = [...this.project.currents.nets.values()].find((net) => net.name === name)?.unknown ?? [];
      return { net: name, ohms: ohms[a][b], from: pin(terminals[a]), to: pin(terminals[b]), unfilled, apart, ...(own ? copper.under(own) : { watts: null, volts: null, degrees: null }), unknown };
    });
    return lost.sort((x, y) => (y.watts ?? -1) - (x.watts ?? -1) || y.ohms - x.ohms);
  }

  /** What a probe on a pad shows. volts: the average, volts_ac: RMS without it, or mains would read 0 V. amps: RMS into that pin, null if the simulator cannot tell */
  probe(ref, pad) {
    this.#needsProject();
    const { parts, made, left } = this.project;
    if (!parts) throw new Error('This project is a circuit without a board, so it has no pads. Use measure instead.');
    const part = parts.find((p) => p.ref.toLowerCase() === ref.toLowerCase());
    if (!part) throw known('part', ref, parts.map((p) => p.ref));
    const own = part.pads.find((p) => p.number.toLowerCase() === String(pad).toLowerCase());
    if (!own) throw known(`pad of ${part.ref} called`, pad, [...new Set(part.pads.map((p) => p.number))]);
    const node = made.nodes[own.net] ?? null;
    const found = { ref: part.ref, pad: own.number, name: own.name, net: own.net || null, node, missing: node ? this.missingAt(node) : [], volts: null, volts_ac: null, amps: null, why: null };
    if (!own.net) return { ...found, why: 'This pad is not connected.' };
    const gone = left.find((l) => l.ref === part.ref);
    if (node === '0') found.volts = found.volts_ac = 0;
    else {
      try {
        found.volts = this.measure({ red: node });
        found.volts_ac = this.measure({ red: node, mode: 'ac' });
      } catch (error) {
        return { ...found, why: error.message };
      }
    }
    const terminals = this.#copperNets().get(own.net)?.terminals ?? [];
    const place = terminals.findIndex((t) => t.ref === part.ref && t.pads.includes(own.number));
    const square = place === -1 ? undefined : this.#squares()?.get(own.net)?.[place][place];
    if (square !== undefined) found.amps = Math.sqrt(Math.max(0, square));
    else found.why = gone ? `The current is not known: ${part.ref} is not simulated (${gone.why}).` : 'The current into this pad is not known: the simulator does not show it for every part on this net.';
    return found;
  }

  /** -> [{ ref, watts: [low, high], celsius: [low, high], atLeast, note }] */
  heat(air = 25) {
    this.#needsProject();
    return (this.project.around.heat ?? []).map((part) => ({ ref: part.ref, name: part.name, atLeast: Boolean(part.atLeast), note: part.note, ...heatOf(part, this.waves, (gpio) => this.levels[gpio], air) }));
  }
}
