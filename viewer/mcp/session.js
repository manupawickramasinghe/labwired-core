// One open project for an AI agent: a board or circuit with a program, run and measured in Node with the same engine
// and the same modules as the page. Knows nothing about MCP.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { devicesOf, idOf, inputsOf, isDisplay } from '../src/board-devices.js';
import { NO_CHIP, S3, C3, labelOf, listOf, oneOf, pinCalled } from '../src/chips.js';
import { NOTHING, chipOf, circuitError, connectCircuit, readCircuit } from '../src/circuit.js';
import { CopperCircuit } from '../src/copper-circuit.js';
import { NetCopper } from '../src/copper-loss.js';
import { Extremes, coilNodes, furthest } from '../src/extremes.js';
import { programFor } from '../src/firmware.js';
import { heatOf } from '../src/heat.js';
import { readCopper } from '../src/kicad-copper.js';
import { circuitFromBoard, isPlug, joinsOf } from '../src/kicad-parts.js';
import { applyPinNames, readSchematicTreeSync, siblingSchematic } from '../src/kicad-sch.js';
import { readBoard } from '../src/kicad.js';
import { Limits, limitText, peakText } from '../src/limits.js';
import { Machine } from '../src/machine.js';
import { idle, summarizeBoard, summaryNote } from '../src/no-chip.js';
import {
  applyOverridesSummary,
  applyOverridesToBoard,
  applyOverridesToCircuit,
  bareChipSuggestion,
  compatibilityHint,
  compatibleChips,
  emptyOverrides,
  hasOverrides,
  mergeOverrides,
  overridesFileName,
  parseOverrides,
  validateOverrides,
} from '../src/overrides.js';
import { partsOf } from '../src/own-board.js';
import { coloursOf, isStripLed, stripsOf } from '../src/strips.js';
import { readShape } from '../src/kicad-shape.js';
import { SerialText } from '../src/serial.js';
import { suppliesOf } from '../src/supplies.js';
import { MODES, Waves, reading, thin } from '../src/waves.js';
import { EXAMPLES, ours } from './examples.js';
import { onOpening, unfedRails } from './problems.js';

const PART_MS = 5; // the chip runs in such pieces, and in between this program can hear its input
export const KEPT_SECONDS = 0.2; // of the waveforms
export const MOST_REAL_MS = 50_000; // many MCP clients give up after a minute
const MOST_BYTES = 32 * 1024 * 1024;
const MOST_SERIAL = 1_000_000;
const BURST = 'wifi_burst';

const ROUNDED = 5e-5; // the times that the tools give have five digits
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

  /** board, circuit, firmware: paths. example: a name in EXAMPLES instead. add: lines of a circuit for what is plugged into the board from outside. overrides: optional <board>.labwired.json object */
  open({ example, add: more = '', overrides: givenOverrides, ...paths }) {
    const own = EXAMPLES[example];
    if (example && !own) throw new Error(`There is no example "${example}". There are: ${Object.keys(EXAMPLES).join(', ')}.`);
    if (example && (paths.board || paths.circuit)) throw new Error('Give an example, or a board or circuit of your own, not both.');
    const { board, circuit } = own ?? paths;
    const firmware = paths.firmware ?? own?.firmware;
    const add = [own?.add, more].filter(Boolean).join('\n');
    if (board && circuit) throw new Error('Give a board or a circuit, not both. What is plugged into a board goes into "add".');
    if (!board && !circuit) throw new Error('Give the path of a .kicad_pcb file as "board", of a SPICE circuit as "circuit", or an "example". Paths start at the folder that this server may read.');
    const fileOf = (path, isOurs) => (isOurs ? readFileSync(ours(path)) : readInside(this.root, path));
    let overrides = emptyOverrides();
    if (givenOverrides !== undefined) {
      const checked = validateOverrides(givenOverrides);
      if (!checked.ok) throw new Error(`Invalid overrides: ${checked.errors.join(' ')}`);
      overrides = checked.overrides;
    } else if (board && !own) {
      try {
        overrides = parseOverrides(fileOf(overridesFileName(board), false).toString());
      } catch { /* no sibling .labwired.json */ }
    }
    const openSource = { example, add: more, ...paths };
    const next = { left: [], notes: [], name: example ?? board ?? circuit, kind: own ? 'example' : board ? 'board' : 'circuit', files: [board ?? circuit, firmware].filter(Boolean), title: '', overrides, openSource };
    let text;
    if (board) {
      const file = fileOf(board, own).toString();
      const rawRead = readBoard(file);
      const schEntry = siblingSchematic(board);
      let firstSch = null;
      if (schEntry) {
        try { firstSch = fileOf(schEntry, own).toString(); } catch { firstSch = null; }
      }
      const schTree = firstSch !== null ? readSchematicTreeSync(schEntry, (path) => (path === schEntry ? firstSch : fileOf(path, own).toString())) : null;
      const enriched = schTree ? applyPinNames(rawRead, schTree.pins, schTree.files, schTree.skipped) : { board: rawRead, filled: 0, parts: [], sources: [], skipped: [] };
      const read = hasOverrides(overrides) ? applyOverridesToBoard(enriched.board, overrides) : enriched.board;
      const pinNames = { filled: enriched.filled, from: enriched.sources, skipped: enriched.skipped };
      const made = circuitFromBoard(read, overrides.chip === 'none' ? { chip: false } : undefined);
      const isNoChip = !made.chip;
      const devices = devicesOf(read, made);
      const { lines, left } = made.kind === C3 ? stripsOf(read, { ...made, left: devices.left }) : { lines: [], left: devices.left };
      const known = [...devices.lines, ...lines];
      let supplies = null;
      if (isNoChip) {
        supplies = suppliesOf(read, { ...made, text: [made.text, ...known].join('\n') }, add);
        known.push(...supplies.lines);
      } else if (known.length && !/^[a-z]/im.test([made.text, ...known].join('\n'))) {
        // a board with nothing but LEDs with a chip inside is a circuit too
        known.push('V3V3 3V3 0 3.3');
      }
      const body = made.text.replace(/\.end$/, () => [...known, add].join('\n'));
      const hasParts = /^[a-z]/im.test(body) || hasOverrides(overrides);
      if (!hasParts && !isNoChip) throw new Error(`No part next to the chip ${made.chip} can be simulated${left.length ? `: ${left.slice(0, 20).map((l) => `${l.ref} ${l.value} (${l.why})`).join('; ')}` : ''}. Give at least one line of a circuit in "add", such as "V3V3 3V3 0 3.3".`);
      text = made.text.replace(/\.end$/, () => [...known, add, ...(hasParts ? [] : [NOTHING]), '.end'].join('\n'));
      if (hasOverrides(overrides)) text = applyOverridesToCircuit(text, overrides, { board: read, made: made.made, nodes: made.nodes });
      const summary = summarizeBoard(read, made, left, { deviceLines: devices.lines, stripLines: lines, supplies });
      if (pinNames.filled) next.notes.push(`Pin names for ${pinNames.filled} ${pinNames.filled === 1 ? 'pad' : 'pads'} came from ${listOf(pinNames.from)}.`);
      if (pinNames.skipped.length) next.notes.push(`Could not read schematic ${listOf(pinNames.skipped.map((s) => s.file))}.`);
      const suggestion = !made.chip ? bareChipSuggestion(enriched.board) : null;
      if (suggestion) next.notes.push(suggestion.message);
      const { leds, warm } = partsOf(read, made.made, read.parts);
      Object.assign(next, { file, made, left, leds, warm, parts: read.parts, title: read.title, summary, supplies, pinNames });
    } else {
      text = [fileOf(circuit, own), add].map(String).map(own?.change ?? String).join('\n');
      if (hasOverrides(overrides)) text = applyOverridesToCircuit(text, overrides);
    }
    if (hasOverrides(overrides)) next.notes.push(`Overrides: ${applyOverridesSummary(overrides).join('; ')}.`);
    const program = firmware && new Uint8Array(fileOf(firmware, own && !paths.firmware));
    const said = chipOf(text);
    if (said === NO_CHIP && program) throw new Error(next.summary?.whyNoProgram ?? 'This circuit says "* chip none", so it cannot run a program.');
    let found;
    try {
      found = program && programFor(program, said);
    } catch (error) {
      let fwChip;
      try { fwChip = programFor(program)?.chip; } catch { /* not identifiable */ }
      const hint = compatibilityHint(said, fwChip);
      throw hint ? new Error(`${error.message} ${hint}`) : error;
    }
    const chip = said ?? found?.chip ?? C3;
    if (!found && chip !== C3 && chip !== NO_CHIP) throw new Error(`Give a program for the ${chip.name} too, as "firmware": an .elf, .hex or .bin file.`);
    if (chip === NO_CHIP) {
      next.notes.push(next.summary?.whyNoProgram ?? 'This circuit says "* chip none", so no program runs here.');
      if (next.summary) next.notes.push(summaryNote(next.summary));
      if (next.supplies?.unread.length) next.notes.push(`Not fed: ${listOf(next.supplies.unread.map((u) => u.net))} (voltage not known or mains).`);
    } else {
      if (!found) next.notes.push('No firmware was given, so the chip runs the Blink example, which switches GPIO8.');
      if (chip !== C3) next.notes.push(`This is ${oneOf(chip)}. Its own current, a reset by a low supply and too much voltage on a pin are not simulated for this chip yet.`);
      if (next.summary?.warning) next.notes.push(next.summary.warning);
    }
    const { system, circuit: around } = connectCircuit(text, { leds: next.leds, warm: next.warm, fallback: chip });
    const read = readCircuit(text, chip);
    const chipYaml = readFileSync(ours(`configs/chips/${chip.file}.yaml`), 'utf8');
    const roms = {
      [C3.id]: ['esp32c3_flash', 'esp32c3_irom', 'crates/core/roms/esp32c3/esp32c3_rom.bin', 'esp32c3_drom', 'crates/core/roms/esp32c3/esp32c3_drom.bin'],
      [S3.id]: ['esp32s3_flash', 'esp32s3_irom', 'crates/core/roms/esp32s3/esp32s3_rom.bin', 'esp32s3_drom', 'crates/core/roms/esp32s3/esp32s3_drom.bin'],
    };
    const rom = roms[chip.id];
    next.program = {
      system,
      ...(chip === NO_CHIP ? idle(chipYaml) : {
        chip: chipYaml,
        ...(found?.kind !== 'flash' ? { firmware: found?.bytes ?? readFileSync(ours('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf')) }
          : { blobs: { [rom[0]]: found.bytes, [rom[1]]: readFileSync(ours(rom[2])), [rom[3]]: readFileSync(ours(rom[4])) } }),
      }),
    };
    next.sensors = around.devices.map(({ id, type }) => ({ id, type, inputs: isDisplay(type) ? [] : inputsOf(readFileSync(ours(`configs/devices/${type}.yaml`), 'utf8')) }));
    next.controls = new Map([...read.controls.map((name) => [name, `ui.${name}.on`]), ...(around.supply ? [[BURST, 'ui.lw_send.on']] : [])]);
    if (around.bare.length) next.notes.push(`No pull-up resistor was found on ${around.bare.join(' and ')}. This simulation cannot notice that, but on the real board the bus may not work.`);
    next.dataOnly = (next.parts ?? []).filter((p) => around.strips.some((s) => s.leds.includes(p.ref)) || around.devices.some((d) => d.id === idOf(p))).map((p) => p.ref);
    const unfed = unfedRails({ ...next, read, around });
    if (unfed.length) next.notes.push(`Nothing in this circuit feeds ${listOf(unfed.map((u) => u.net))}, so ${unfed.length > 1 ? 'they are' : 'it is'} at 0 V. If ${unfed.length > 1 ? 'one of them' : 'it'} is fed from outside, open the project again with "add", such as "VPLUG ${unfed[0].node} 0 ${unfed[0].volts}".`);
    const stepNs = JSON.parse(system).cosim_models?.[0]?.step_ns;
    const opened = { ...next, text, around, read, period: 1 / around.hz, step: stepNs ? stepNs / 1e9 : read.step };
    const { notes, unpowered } = onOpening(opened);
    next.notes.push(...notes);
    const last = this.project;
    const [on, sensors] = [this.#on, this.#sensors];
    Object.assign(this, { project: { ...opened, unpowered, coils: coilNodes(read.elements, (name) => next.made?.owners[name.toLowerCase()] ?? name) } });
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

  /** Current overrides and compatible alternate chips for the open project. */
  getOverrides() {
    this.#needsProject();
    const chip = this.project.read.chip;
    return {
      chip: chip.name,
      file_name: overridesFileName(this.project.name),
      compatible_chips: compatibleChips(chip).map((c) => c.name),
      overrides: this.project.overrides ?? emptyOverrides(),
    };
  }

  /** Merges (or replaces when `reset: true`) overrides on the open project and restarts simulation. */
  setOverrides(patch, { reset = false } = {}) {
    this.#needsProject();
    const base = reset ? emptyOverrides() : (this.project.overrides ?? emptyOverrides());
    const nextOverrides = mergeOverrides(base, patch);
    this.open({ ...this.project.openSource, overrides: nextOverrides });
    return {
      chip: this.project.read.chip.name,
      overrides: this.project.overrides,
      notes: this.project.notes,
    };
  }

  restart() {
    this.#needsProject();
    const machine = new Machine(this.WasmSimulator, this.project.program, this.project.read.chip.pins);
    this.machine?.free();
    this.machine = machine;
    this.waves = new Waves(machine.waveforms, KEPT_SECONDS);
    this.extremes = new Extremes(machine.waveforms, this.project.step);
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
    if (!this.project) throw new Error('No project is open. Use open_project first, such as {"example":"blue-pill"}.');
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
      this.extremes.add(samples);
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
    return [...this.limits?.found.map(limitText) ?? [], ...this.#peaks().filter((p) => p.coil).map((p) => p.text)];
  }

  /** Voltages at the chip that were beyond its limits for one or two steps of the calculation only. That may be real or not, so it is neither a fail nor a pass */
  get unsure() {
    return this.#peaks().filter((p) => !p.coil).map((p) => p.text);
  }

  #peaks() {
    return (this.project?.around.limits ?? []).flatMap(([wave, pin]) => [1, -1].map((sign) => ({ coil: this.#coilAt(wave), text: peakText(pin, sign, this.extremes.of(wave, sign)) }))).filter((p) => p.text);
  }

  /** The part whose coil makes the voltage of this waveform jump, or undefined */
  #coilAt(wave) {
    return this.project.coils.get(/^board\.v\((.*)\)$/.exec(wave ?? '')?.[1].toLowerCase());
  }

  // ---- names ----
  /** 'GPIO4', a net of the board, a node of the circuit or a pad such as 'R1.1' -> its node. '0' is ground */
  nodeOf(name) {
    this.#needsProject();
    const { read, made, parts } = this.project;
    if (isGround(name)) return '0';
    const same = (other) => other.toLowerCase() === name.toLowerCase();
    const pin = pinCalled(read.chip, name);
    const net = Object.keys(made?.nodes ?? {}).find((n) => same(n) || same(n.replace(/^\//, '')));
    const [, ref, pad] = /^(.+)\.([^.]+)$/.exec(name) ?? [];
    const touched = parts?.find((p) => p.ref.toLowerCase() === ref?.toLowerCase())?.pads.find((p) => p.number === pad)?.net;
    const node = read.nodes.find(same) ?? made?.nodes[net] ?? read.pins.get(pin) ?? made?.nodes[touched];
    if (!node && pin !== undefined) throw new Error(`${labelOf(pin)} is a pin of the chip, but no simulated part is on it, so it has no voltage here. The tool pins shows its level once the program moved it.`);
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

  /** Parts on this net whose current is missing here: those without a model, and sensors and LEDs of which only the data is simulated. A connector takes no current itself */
  withoutCurrent(net) {
    const { left, parts, dataOnly } = this.project;
    const isGone = (p) => left.some((l) => l.ref === p.ref && l.fitted) && !isPlug(p.ref);
    const isData = (pad) => (pad.name ? /^[~{]*(D|DI|DO|DIN|DOUT|DATA_?IN|DATA_?OUT|D_IN|D_OUT|IN|OUT)\}?$/i.test(pad.name.trim()) : ['2', '4'].includes(pad.number)); // of an LED with a chip inside
    return (parts ?? []).filter((p) => p.pads.some((pad) => pad.net === net && (isGone(p) || (dataOnly.includes(p.ref) && !(isStripLed(p) && isData(pad)))))).map((p) => p.ref);
  }

  /** The same for a node, so they are missing in every measurement there */
  missingAt(node) {
    const { made } = this.project;
    return !made || node === '0' ? [] : [...new Set(Object.keys(made.nodes).filter((net) => made.nodes[net] === node).flatMap((net) => this.withoutCurrent(net)))];
  }

  /** The nodes at both ends of a wire. None for the chip, whose own current does not depend on others */
  endsOf(wire) {
    const own = this.project.read.elements.get(this.#wireOf(wire).slice('board.i('.length, -1).toLowerCase());
    return own && own[0] !== 'Vlw_chip' ? own.slice(1, 3) : [];
  }

  #tooEarly() {
    return new Error(`Run at least ${Math.ceil(this.project.period * 1000)} ms first: that is one period of this circuit. Use run.`);
  }

  // ---- measuring ----
  /** The waveforms at the two leads, null for ground */
  #leads({ red, black, wire }) {
    this.#needsProject();
    if (wire === undefined && red === undefined) throw new Error('Say where to measure: "red", and "black" if not against ground, or "wire" for a current.');
    return wire === undefined ? { red: this.#waveOf(red), black: black === undefined ? null : this.#waveOf(black) } : { red: this.#wireOf(wire), black: null };
  }

  /** mode: dc, ac, rms or pp over the last period, or min or max, see extreme(). wire: measure a current there instead of a voltage */
  measure({ mode = 'dc', since, ...where }) {
    if (mode === 'min' || mode === 'max') return this.extreme({ ...where, mode, since }).value;
    if (since !== undefined) throw new Error('"since" is for the modes min and max only. The others look at the last period.');
    const lead = this.#leads(where);
    const { period } = this.project;
    const sign = lead.red === null ? -1 : 1; // the red lead on ground
    const pair = lead.red === null ? { red: lead.black, black: null } : lead;
    if (pair.red === null) return 0;
    const read = (m) => reading(this.waves, { ...pair, mode: m }, 1 / period);
    if (read('dc') === null) throw this.#tooEarly();
    if (mode in MODES) return mode === 'dc' ? sign * read('dc') : read(mode);
    throw new Error(`"${mode}" is not known. Use dc, ac, rms, pp, min or max.`);
  }

  /**
   * The highest or lowest value since the start of the chip, or since a time of it in ms. mode: 'max' or 'min'
   * -> { value, at_ms, held: what lasted for three steps of the calculation, or null, coil: the part whose coil makes the voltage jump here, or null, since_ms: from when
   *      on it is known, whole: false if something is missing since the time that was asked for, early: true if the value may be from just before that time,
   *      brief: true if it lasted for one or two steps only }
   */
  extreme({ mode, since = 0, ...where }) {
    const { red, black } = this.#leads(where);
    if (since * (1 - ROUNDED) > this.ms) throw new Error(`"since" is ${since} ms, but the chip has only run ${Number(this.ms.toPrecision(5))} ms.`);
    const sign = mode === 'max' ? 1 : -1;
    const ends = where.wire === undefined ? [] : this.endsOf(where.wire);
    const coil = [red, black, ...ends.map((node) => `board.v(${node})`)].map((wave) => this.#coilAt(wave)).find(Boolean) ?? null;
    if (red === null && black === null) return { value: 0, at_ms: since, held: 0, coil, since_ms: since, whole: true, early: false, brief: false };
    let [found, from] = [null, since];
    if (red === null || black === null) {
      const turned = red === null ? -1 : 1; // against ground on the red lead
      const seen = this.extremes.of(red ?? black, sign * turned, since / 1000);
      found = seen && { ...seen, value: turned * seen.value, held: seen.held && turned * seen.held };
    } else {
      // between two nodes only the last moments are kept
      const { t, v } = this.waves.between(red, black);
      const first = t.findIndex((x) => x > since / 1000);
      found = first === -1 ? null : furthest(t.slice(first), v.slice(first), sign);
      if (found && first === 0 && t[0] - Math.max(since / 1000, this.extremes.start) > 1.5 * this.project.step) [found.whole, from] = [false, t[0] * 1000];
    }
    if (!found) throw this.#tooEarly();
    const brief = found.held === null || Math.abs(found.value - found.held) > 0.01 * Math.abs(found.value); // a slow wave differs a little from one step to the next too
    return { value: found.value, at_ms: found.at * 1000, held: found.held, coil, since_ms: from, whole: found.whole, early: found.early, brief };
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
      project.copper = board;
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

  /** What the pictures and results are made of: the last period of the board's currents. -> { nets: Map(name -> NetCopper), currents: CopperCircuit, samples, squares, copper: from readCopper() } */
  currents() {
    const nets = this.#copperNets();
    const samples = this.waves.last(this.project.period);
    if (!samples) throw this.#tooEarly();
    const { currents, copper } = this.project;
    return { nets, currents, samples, squares: currents.squares(samples), copper };
  }

  /** The outline and the places of the parts, see kicad-shape.js. Without the parts that are not fitted */
  get shape() {
    this.#needsProject();
    const { project } = this;
    if (!project.file) throw new Error('This project is a circuit without a board. Open a .kicad_pcb file for this.');
    if (!project.shape) {
      const shape = readShape(project.file);
      project.shape = { ...shape, parts: shape.parts.filter((p) => !project.left.some((l) => l.ref === p.ref && !l.fitted)) };
    }
    return project.shape;
  }

  /** The LEDs with a chip inside -> [{ id, type, data, leds: [{ ref, colour: { r, g, b, w } or null }] }] */
  strips() {
    this.#needsProject();
    return this.project.around.strips.map((strip) => {
      const colours = coloursOf(strip, this.machine.display(strip.id)?.bytes);
      return { id: strip.id, type: strip.type, data: strip.data, leds: strip.leds.map((ref, i) => ({ ref, colour: colours[i] })) };
    });
  }

  /** -> [{ net, ohms, from, to, watts, volts, degrees, unknown }], the greatest loss first */
  copper() {
    const nets = this.#copperNets();
    const squares = this.#squares();
    const lost = [...nets.values()].filter(({ net }) => !net.name.startsWith('unconnected-')).map((copper) => {
      const { name, ohms, most: [a, b], terminals, unfilled, apart } = copper.summary;
      const pin = ({ ref, pads }) => `${ref}.${pads.join('/')}`;
      const own = squares?.get(name);
      const without = this.withoutCurrent(name);
      const unknown = [...this.project.currents.nets.values()].find((net) => net.name === name)?.unknown ?? [];
      return { net: name, ohms: ohms[a][b], from: pin(terminals[a]), to: pin(terminals[b]), unfilled, apart, ...(own ? copper.under(own) : { watts: null, volts: null, degrees: null }), unknown, without };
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
    const gone = left.find((l) => l.ref === part.ref) ?? (this.project.dataOnly.includes(part.ref) ? { why: 'only its data is' } : undefined);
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
    if (square !== undefined && !gone) found.amps = Math.sqrt(Math.max(0, square));
    else found.why = gone ? `The current is not known: ${part.ref} is not simulated (${gone.why}).` : 'The current into this pad is not known: the simulator does not show it for every part on this net.';
    return found;
  }

  /** -> [{ ref, watts: [low, high], celsius: [low, high], atLeast, note }] */
  heat(air = 25) {
    this.#needsProject();
    return (this.project.around.heat ?? []).map((part) => ({ ref: part.ref, name: part.name, atLeast: Boolean(part.atLeast), note: part.note, ...heatOf(part, this.waves, (gpio) => this.levels[gpio], air) }));
  }
}
