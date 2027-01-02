// Reads a SPICE circuit from a file, and connects it to the pins of the chip: an ESP32-C3, or what "* chip" says.
//
// A pin connects by the name of its node: GPIO8, or PA5 on an STM32 or CH32. A circuit with other names, such as one made from a KiCad
// board, says what belongs together in comments: "* pin GPIO8 = LED" and "* pin 3V3 = VCC".
// "* pin EN = RESET" is the chip's enable pin: held low, it switches the chip off.
// "* chip none" is a circuit alone: its nodes are never pins, whatever they are called.
import { externalDevices, readDevices, withoutPullUp } from './board-devices.js';
import { externalStrips, readStrips } from './strips.js';
import { C3, NO_CHIP, S3, chipCalled, labelOf, listOf, names as chipNames, pinCalled, routeOf } from './chips.js';
import { colourText } from './own-board.js';
import { heatParts, wavesOf } from './own-heat.js';

const SUPPLY = /^\+?(3v3|3\.3v|v3v3|v33|vdd3v3)$/i;
const VDD = /^(vdd|vcc)$/i; // for chips whose own pin is called that
/** This line in a circuit says that it may be empty: a board that is only looked at */
export const NOTHING = '* nothing to simulate';
const CHIP = /^\*\s*chip\s+(\S.*?)\s*$/i;
// From the ESP32-C3 datasheet v2.5. Table 5-7: 335 mA at most while the radio sends. Table 5-9: 1 uA when switched off. What the processor takes is in
// configs/chips/esp32c3.yaml, and the simulator says how much it was in each step. All are taken as resistances at
// 3.3 V, so that an empty supply gives no current.
const AMPS = { run: 0.028, send: 0.335, off: 1e-6 };
// Table 5-4: EN counts as low below a quarter of the supply, and as high above three quarters. Taken at 3.3 V.
const EN = /^(chip_)?(en|pu)$/i;
const EN_SWITCH = 'vt=1.65 vh=0.825';
const RESET_VOLTS = 2.51; // supply_monitor in configs/chips/esp32c3.yaml
const SEND_SECONDS = 0.001; // about one short frame at 1 Mbit/s
const DEFAULT_STEP = 1e-5;
const MOST_WAVES = 64;
// Nodes, plus the currents of sources and coils. The simulator refuses more than 128 if nobody says otherwise, and takes 1024 at most. Its time grows
// with nearly the third power of the size: a step of 512 took 5 ms here, so more would look like a page that hangs
const MOST_UNKNOWNS = 512;
const NODES = { R: 2, C: 2, L: 2, V: 2, I: 2, D: 2, K: 0, F: 2, H: 2, W: 2, Q: 3, J: 3, M: 4, E: 4, G: 4 };
const SCALES = { meg: 1e6, t: 1e12, g: 1e9, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };

/** "10u" -> 0.00001; null if it is not a number */
export function number(text = '') {
  const [, digits, scale] = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(meg|[tgkmunpf])?[a-z]*$/i.exec(text) ?? [];
  return digits === undefined ? null : Number((Number(digits) * (SCALES[scale?.toLowerCase()] ?? 1)).toPrecision(15));
}

/** SPICE takes the first line as a title. LabWired's own circuits may start with a part, so look at what it says */
function isTitle(line) {
  const [name, ...rest] = line.split(/\s+/);
  if (/^[*.+]/.test(name)) return false;
  if (/^[RCL]/i.test(name)) return number(rest[2]) === null;
  if (/^[VI]/i.test(name)) return number(rest[2]) === null && !/^(dc|ac|sin|pulse|pwl|exp|sffm|am|trnoise)\b/i.test(rest[2] ?? '');
  return !(/^[DQMJSKEGFHWX]/i.test(name) && /\d/.test(name) && rest.length >= 3);
}

/** Nodes with such names belong to the copper of a board, see copper-circuit.js. The instruments don't list them */
export const COPPER_NODE = 'cu_';

/** One long line instead of "+" lines, and comments for what does not count. Line numbers stay as in the file */
function tidy(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim());
  const first = lines.findIndex(Boolean);
  if (first !== -1 && isTitle(lines[first])) lines[first] = `* ${lines[first]}`;
  let last = -1;
  lines.forEach((line, i) => {
    if (line.startsWith('+')) {
      if (last === -1) throw new Error(`Line ${i + 1} continues a line, but there is none before it.`);
      lines[last] += ` ${line.slice(1).trim()}`;
      lines[i] = '*';
    } else if (/^\.end\b/i.test(line)) {
      lines[i] = '* .end'; // the pins come after it
    } else if (line && !line.startsWith('*')) last = i;
  });
  return lines;
}

/** The nodes of one line, and the signal that works a switch */
export function partOf(tokens) {
  const letter = tokens[0][0].toUpperCase();
  if (letter === 'S') {
    const byName = tokens[4]?.includes('=');
    return { nodes: tokens.slice(1, byName ? 3 : 5), control: byName ? tokens[3] : undefined };
  }
  if (letter === 'X') return { nodes: tokens.slice(1, tokens.findLastIndex((t) => !t.includes('='))) };
  return { nodes: tokens.slice(1, 1 + (NODES[letter] ?? 0)) };
}

const isGround = (node) => /^(0|gnd|ground)$/i.test(node);

/** The chip that a circuit says it is for, or undefined if it does not */
export function chipOf(text) {
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    const said = CHIP.exec(line.trim())?.[1];
    if (!said) continue;
    const chip = chipCalled(said);
    if (!chip) throw new Error(`Line ${i + 1}: "${said}" cannot be simulated here yet. These can: ${listOf(chipNames)}.`);
    return chip;
  }
  return undefined;
}

/**
 * fallback: the chip, if the circuit does not say one
 * -> { chip: see chips.js, lines, devices: see board-devices.js, strips: see strips.js, nodes: [name], wires: [name], elements: Map(name in lower case -> words of its line), pins: Map(pin -> node), supply: node or null, enable: node or null, controls: [name], step: seconds, hz }
 * Only what the page needs to know. The simulator reads the circuit itself, and is the one to say what is wrong in it.
 */
export function readCircuit(text, fallback = C3) {
  const chip = chipOf(text) ?? fallback;
  const isEsp = chip === C3 || chip === S3;
  const isSupply = (name) => SUPPLY.test(name) || (!isEsp && VDD.test(name));
  const lines = tidy(text);
  const nodes = new Map(); // in lower case -> as first written: SPICE does not mind capitals
  const wires = [];
  const elements = new Map();
  const controls = new Map();
  const said = [];
  let step = DEFAULT_STEP;
  let hz;
  lines.forEach((line, i) => {
    const note = /^\*\s*pin\s+(\S+)\s*=\s*(\S+)\s*$/i.exec(line);
    if (note) said.push({ pin: note[1], node: note[2], line: i + 1 });
    const code = line.startsWith('*') ? '' : line.replace(/[;$].*/, '').trim();
    if (!code) return;
    const tokens = code.split(/\s+/);
    if (/^\.tran$/i.test(tokens[0])) step = number(tokens[1]) || step;
    if (!/^[a-z]/i.test(code)) return;
    if (/^lw_/i.test(tokens[0])) throw new Error(`Line ${i + 1}: names that start with "lw_" are used by the viewer. Please choose another.`);
    const { nodes: own, control } = partOf(tokens);
    for (const node of own) if (!isGround(node) && !nodes.has(node.toLowerCase())) nodes.set(node.toLowerCase(), node);
    elements.set(tokens[0].toLowerCase(), tokens);
    if (control) controls.set(control.toLowerCase(), control);
    if (/^[VLEHD]/i.test(tokens[0])) wires.push(tokens[0]);
    const sine = /\bsin\s*\(\s*\S+\s+\S+\s+([^\s)]+)/i.exec(code);
    if (sine) hz ??= number(sine[1]) || undefined;
  });
  if (!nodes.size && !lines.includes(NOTHING)) throw new Error('There are no parts in this circuit. It should be a SPICE circuit, with lines such as "R1 GPIO8 led 330".');

  const pins = new Map();
  let supply = null;
  let enable = null;
  const looksLikePin = (name) => (isEsp ? /^(gpio|io)\d+$/i : /^p[a-i]\d+$/i).test(name);
  const connect = (name, node) => {
    const pin = pinCalled(chip, name);
    if (pin === undefined) {
      throw new Error(
        chip === C3 ? `The ESP32-C3 has no GPIO${/\d+/.exec(name)} for a circuit. It has GPIO0 to 10 and 18 to 21.`
          : chip === S3 ? `The ESP32-S3 has no GPIO${/\d+/.exec(name)} for a circuit. It has GPIO0 to 21 and 33 to 48.`
            : `The ${chip.name} has no pin ${name.toUpperCase()} for a circuit. It has ${listOf(chip.pins)}.`,
      );
    }
    if (pins.has(pin)) throw new Error(`${labelOf(pin)} is connected twice.`);
    pins.set(pin, node);
  };
  if (said.length && chip === NO_CHIP) throw new Error(`Line ${said[0].line}: this circuit says "* chip none", so it has no pins. Take out one of the two.`);
  for (const { pin, node, line } of said) {
    const known = isGround(node) ? '0' : nodes.get(node.toLowerCase());
    if (!known) throw new Error(`Line ${line}: no part is connected to "${node}".`);
    if (looksLikePin(pin)) connect(pin, known);
    else if (isSupply(pin)) supply = known;
    else if (isEsp && EN.test(pin)) enable = known;
    else throw new Error(`Line ${line}: "${pin}" is not a pin. Use ${isEsp ? 'GPIO8, 3V3 or EN' : `${chip.pins[0]} or 3V3`}.`);
  }
  if (!said.length && chip !== NO_CHIP) {
    for (const node of nodes.values()) {
      if (isEsp ? /^gpio\d+$/i.test(node) : looksLikePin(node)) connect(node, node);
      else if (isSupply(node)) supply ??= node;
    }
  }
  const devices = readDevices(lines, C3.pins);
  if (devices.length && chip !== C3) throw new Error(`Sensors and displays work with the ESP32-C3 only for now, not with the ${chip.name}. Take out the lines that start with "* device".`);
  const strips = readStrips(lines, C3.pins);
  if (strips.length && chip !== C3) throw new Error(`LEDs with a chip inside work with the ESP32-C3 only for now, not with the ${chip.name}. Take out the lines that start with "* leds".`);
  return { chip, lines, devices, strips, nodes: [...nodes.values()], wires, elements, pins, supply, enable, controls: [...controls.values()], step, hz };
}

/** Parts that stand for one pin: it drives high, drives low or lets go, and has a pull-up and a pull-down */
const pinParts = ({ drive, pull }, pin, node, rail) => [
  `Slw_high${pin} ${rail} lw_out${pin} lw_level${pin} ron=${drive(pin)} roff=1e12`,
  `Slw_low${pin} lw_out${pin} 0 lw_level${pin} ron=1e12 roff=${drive(pin)}`,
  `Slw_drive${pin} lw_out${pin} ${node} lw_drives${pin} ron=0.1 roff=1e12`,
  `Slw_up${pin} ${rail} ${node} lw_pullup${pin} ron=${pull} roff=1e12`,
  `Slw_down${pin} ${node} 0 lw_pulldown${pin} ron=${pull} roff=1e12`,
];

const ohms = (amps) => Number((3.3 / amps).toPrecision(4));
/**
 * Makes Rlw_run follow the current: 3.3 V / amps. The simulator can set a resistance by a power law, which it calls a
 * photoresistor: ohms = r_ref_ohms * (input / reference_lux) ^ -gamma. With gamma 1, that is what is needed here.
 */
const FOLLOW = { lw_amps: { resistor: 'Rlw_run', r_ref_ohms: ohms(AMPS.run), reference_lux: AMPS.run, gamma: 1, min_lux: AMPS.off / 2, max_lux: 1 } };
/** The chip as a load on its supply. Below the reset voltage it stops, so a weak supply recovers and it starts again.
 * core: the voltage that the chip works from. EN takes it away, as it does inside the real chip */
const chipParts = (rail, core, enable) => [
  `Vlw_chip ${rail} lw_chip 0`,
  ...(enable ? [`Slw_en ${rail} ${core} ${enable} 0 ${EN_SWITCH} ron=1 roff=1e12`, `Rlw_core ${core} 0 1meg`] : []),
  `Slw_run lw_chip lw_run ${core} 0 vt=${RESET_VOLTS} vh=0.05 ron=0.01 roff=1e9`,
  `Rlw_run lw_run 0 ${ohms(AMPS.run)}`,
  `Rlw_off lw_chip 0 ${ohms(AMPS.off)}`,
  // a reset ends a burst: the radio is off then, and the program begins again. lw_cut remembers it until the button is up
  `Slw_send lw_chip lw_radio lw_send ron=${ohms(AMPS.send)} roff=1e12`,
  'Slw_radio lw_radio 0 lw_cut 0 vt=1 ron=1e12 roff=0.01',
  `Slw_reset ${rail} lw_cut ${core} 0 vt=${RESET_VOLTS} ron=1e12 roff=1k`, // closed below the reset voltage
  'Slw_again lw_cut 0 lw_send ron=1e12 roff=1',
  'Clw_cut lw_cut 0 1n',
];

/**
 * -> { chip, system, circuit }: see chips.js, a description for the simulator, and one for the instruments.
 * leds, warm: of an own board, from partsOf() in own-board.js. fallback: the chip, if the circuit does not say one
 */
export function connectCircuit(text, { leds = [], warm = [], fallback } = {}) {
  const read = readCircuit(text, fallback);
  const { chip, lines, devices, strips, nodes, wires, elements, pins, supply, enable, controls, step, hz } = read;
  if (!nodes.length) return { chip, system: JSON.stringify({ name: 'own-circuit', chip: chip.id }), circuit: { empty: true, buttons: [], devices, strips, bare: [], lamps: [], pins: [], limits: [], hz: 500, nodes: [], wires: [], meters: [], scope: [] } };
  const bare = withoutPullUp(devices, read, number);
  const rail = supply ?? 'lw_rail';
  const inputs = {};
  const outputs = {};
  const probes = {};
  const parts = supply || chip === NO_CHIP ? [] : ['Vlw_rail lw_rail 0 3.3'];
  for (const pin of chip.pins.filter((p) => pins.has(p))) {
    const [node, route] = [pins.get(pin), routeOf(pin)];
    parts.push(...pinParts(chip, pin, node, rail));
    inputs[`lw_level${pin}`] = `board.gpio_pad.${route}`;
    inputs[`lw_drives${pin}`] = `board.gpio_driven.${route}`;
    inputs[`lw_pullup${pin}`] = `board.gpio_pull_up.${route}`;
    inputs[`lw_pulldown${pin}`] = `board.gpio_pull_down.${route}`;
    const volts = node === '0' ? null : `v(${node})`;
    if (!volts) continue; // ground: nothing to measure
    outputs[`lw_in${pin}`] = `board.gpio_in.${route}`;
    probes[`lw_in${pin}`] = volts;
    if (chip.adc.includes(pin)) {
      outputs[`lw_adc${pin}`] = `board.analog.${route}_volts`;
      probes[`lw_adc${pin}`] = volts;
    }
  }
  // like SPICE's own GMIN: a node that hangs in the air has a voltage too
  nodes.forEach((node, i) => parts.push(`Rlw_leak${i} ${node} 0 1e12`));
  // the current, the reset by a low supply and the limits are only known for the ESP32-C3 so far
  const isC3 = chip === C3;
  const fed = isC3 && Boolean(supply) && supply !== '0';
  if (fed) {
    const core = enable ? 'lw_core' : supply;
    outputs.lw_vdd = 'board.power.vdd_volts';
    probes.lw_vdd = `v(${core})`;
    parts.push(...chipParts(supply, core, enable));
    inputs.lw_send = 'ui.lw_send.on';
    inputs.lw_amps = 'board.chip.current_a';
  }
  for (const control of controls) inputs[control] = `ui.${control}.on`;
  if (!Object.keys(probes).length) probes.lw_first = `v(${nodes[0]})`; // the simulator wants at least one

  const names = new Map([...pins].map(([pin, node]) => [node, labelOf(pin)]));
  const listed = nodes.filter((node) => !node.startsWith(COPPER_NODE));
  const lamps = leds.filter((led) => elements.has(led.element.toLowerCase()))
    .map((led) => ({ led: led.ref, label: `${led.ref} LED, ${colourText(led)}`, wire: elements.get(led.element.toLowerCase())[0], visible: led.word !== 'infrared' }));
  if (fed) elements.set('vlw_chip', ['Vlw_chip', supply, 'lw_chip', '0']);
  const same = new Map(nodes.map((node) => [node.toLowerCase(), node]));
  // a piece of copper has nearly the voltage of the net it belongs to, and is not measured itself
  const netOf = (node) => (node.startsWith(COPPER_NODE) ? node.slice(COPPER_NODE.length).replace(/_\d+$/, '') : node);
  const hot = heatParts(warm, elements, { number, volts: (node) => (isGround(node) ? null : `board.v(${same.get(netOf(node).toLowerCase())})`), wire: (name) => `board.i(${name})` });
  // the light of the LEDs comes first, and the rest as far as there is room
  const lit = new Set(lamps.map(({ wire }) => wire));
  const all = [...listed.map((node) => ['v', node]), ...wires.map((wire) => ['i', wire])];
  const first = all.filter(([kind, name]) => kind === 'i' && lit.has(name));
  const kept = new Set([...new Set([...first, ...all])].slice(0, MOST_WAVES));
  const seen = all.filter((wave) => kept.has(wave));
  // the voltages that must not be too high for the chip, also in a circuit with too many nodes to show them all
  const watched = [...(supply ? [[supply, 'Supply of the chip']] : []), ...[...pins].map(([pin, node]) => [node, labelOf(pin)])].filter(([node]) => node !== '0');
  const limits = isC3 ? watched : [];
  // the output of a regulator is measured inside its model, which costs the solver nothing
  const inside = [...wavesOf(hot)].filter((name) => name.includes('#')).map((name) => name.replace(/^board\./, ''));
  const trace = [...new Set([...seen.map(([kind, name]) => `${kind}(${name})`), ...watched.map(([node]) => `v(${node})`), ...(fed ? ['i(Vlw_chip)'] : []), ...inside])];
  const period = hz >= 20 && hz <= 1000 ? hz : 500; // the meters look at one period of this
  const heat = hot.filter((part) => [...wavesOf([part])].every((name) => trace.includes(name.replace(/^board\./, '')))).map((part) => ({ ...part, seconds: 1 / period }));
  const label = (node) => (names.has(node) && names.get(node).toLowerCase() !== node.toLowerCase() ? `${node} (${names.get(node)})` : node);
  const shown = (kind) => seen.filter(([k]) => k === kind).map(([k, name]) => [`board.${k}(${name})`, k === 'v' ? label(name) : name]);
  const board = {
    id: 'board',
    adapter: 'analog',
    step_ns: Math.round(Math.min(Math.max(step, 1e-6), 1e-4) * 1e9),
    inputs,
    outputs,
    config: { netlist_text: [...lines, ...parts, '.end'].join('\n'), vdd: 3.3, substeps: 1, max_unknowns: MOST_UNKNOWNS, ...(fed ? { photoresistors: FOLLOW } : {}), probes, trace },
  };
  // without a chip, a supply is the best thing to look at first
  const source = chip === NO_CHIP ? [...elements.values()].find(([name, node]) => /^V/i.test(name) && listed.includes(node))?.[1] : undefined;
  const pin = [...pins.values()].find((node) => node !== '0') ?? source ?? nodes[0];
  const other = listed.find((node) => node !== pin && node !== supply && !names.has(node));
  return {
    chip,
    // JSON is YAML too
    system: JSON.stringify({ name: 'own-circuit', chip: chip.id, external_devices: [...externalDevices(devices), ...externalStrips(strips)], cosim_models: [board] }),
    circuit: {
      buttons: [...controls.map((name) => {
        if (/^quiet$/i.test(name)) return noiseButton(`ui.${name}.on`);
        const press = /^press_?/i.test(name);
        return { label: press ? `Press ${name.replace(/^press_?/i, '') || 'button'}` : name, signal: `ui.${name}.on`, ...(press ? { seconds: 0.1 } : { stays: true }) };
      }), ...(fed ? [{ label: 'Wi-Fi burst: 335 mA for 1 ms', signal: 'ui.lw_send.on', seconds: SEND_SECONDS }] : [])],
      devices,
      strips,
      bare,
      lamps: lamps.map((lamp) => ({ ...lamp, wire: `board.i(${lamp.wire})` })),
      supply: fed ? { volts: 3.3, enable: Boolean(enable) } : undefined,
      pins: watched.map(([node, name]) => [`board.v(${node})`, name]),
      limits: limits.map(([node, name]) => [`board.v(${node})`, name]),
      heat: heat.length ? heat : undefined,
      hz: period,
      nodes: shown('v'),
      wires: [...(fed ? [['board.i(Vlw_chip)', 'The chip']] : []), ...shown('i')],
      meters: [{ unit: 'V', red: `board.v(${pin})`, mode: 'dc' }],
      scope: [pin, ...(other ? [other] : [])].map((node) => ({ red: `board.v(${node})` })),
    },
  };
}

/** A circuit's noise is on until its "quiet" switch is: the button shows the noise, not the switch */
export const noiseButton = (signal) => ({ label: 'Sensor noise', signal, stays: true, inverse: true });

/** What the simulator says about a circuit, in words for this page */
export function circuitError(message, text) {
  const said = /analog co-sim model 'board': (.*)$/s.exec(message)?.[1];
  if (!said) return null;
  const unknown = /^element `(.*)` needs ngspice/s.exec(said)?.[1];
  if (unknown) {
    const at = text.split(/\r?\n/).findIndex((l) => l.trim().startsWith(unknown.split(/\s+/)[0]));
    return `Line ${at + 1}: "${unknown}" cannot be simulated in the browser. The command line can, with ngspice.`;
  }
  const [, line, why] = /^netlist line (\d+): (.*)$/s.exec(said) ?? [];
  if (line && Number(line) <= text.split(/\r?\n/).length) return `Line ${line}: ${why}`;
  return `The circuit cannot be calculated: ${said.replace(/; use `adapter.*| Try a smaller `substeps`.*/s, '')}`;
}

/** A small circuit to start from */
export const EXAMPLE = `* My circuit. A node called GPIO8 is that pin of the chip, and 3V3 is its supply.
V1 3V3 0 3.3

* a filter that smooths GPIO8
R2 GPIO8 smooth 10k
C1 smooth 0 100n

* an LED that lights when GPIO8 is low
R1 3V3 led 330
D1 led GPIO8 LED
.model LED D(IS=1e-18 N=2)

* a button to ground. It becomes a button on this page, and the chip has its own pull-up
S1 GPIO9 0 press_BOOT ron=0.05 roff=1e9

* time between two calculations
.tran 10u
.end
`;
