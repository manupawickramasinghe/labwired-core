// Programs that come with the viewer, and programs that people open.
import blinkElf from '../../examples/esp32c3-blinky/firmware/esp32c3_blinky.elf?url';
import dromUrl from '../../crates/core/roms/esp32c3/esp32c3_drom.bin?url';
import iromUrl from '../../crates/core/roms/esp32c3/esp32c3_rom.bin?url';
import s3DromUrl from '../../crates/core/roms/esp32s3/esp32s3_drom.bin?url';
import s3IromUrl from '../../crates/core/roms/esp32s3/esp32s3_rom.bin?url';
import { heat as espurnaHeat } from '../projects/espurna-v2/heat.js';
import espurnaBoard from '../projects/espurna-v2/board.cir?raw';
import espurnaPicture from '../projects/espurna-v2/picture.jpg';
import espurnaFlash from '../projects/espurna-v2/firmware.bin?url';
import espurnaSystem from '../projects/espurna-v2/system.yaml?raw';
import armBlink from '../../tests/fixtures/stm32f103-blinky.elf?url';
import arm4Blink from '../../tests/fixtures/stm32f401-blinky.elf?url';
import wchBlink from '../../tests/fixtures/ch32v203c8t6-blink.elf?url';
import wchSmallBlink from '../../tests/fixtures/ch32v003f4p6-blink.elf?url';
import bluePillPicture from '../projects/blue-pill/picture.jpg';
import ch32Picture from '../projects/ch32v003/picture.jpg';
import bluePillBoard from '../projects/blue-pill/board.kicad_pcb?raw';
import ch32Board from '../projects/ch32v003/board.kicad_pcb?raw';
import stripPicture from '../projects/rgb-strip/picture.jpg';
import stripBoard from '../projects/rgb-strip/board.kicad_pcb?raw';
import stripFlash from '../projects/rgb-strip/firmware.bin?url';
import c3 from '../../configs/chips/esp32c3.yaml?raw';
import { isStripLed, stripsOf } from './strips.js';
import { devicesOf, idOf, inputsOf, isDisplay, mayShow } from './board-devices.js';
import { C3, NO_CHIP, S3, listOf, oneOf } from './chips.js';
import { EXAMPLE, NOTHING, chipOf, connectCircuit, noiseButton } from './circuit.js';
import { programFor } from './firmware.js';
import { circuitFromBoard, joinsOf } from './kicad-parts.js';
import { applyPinNames } from './kicad-sch.js';
import { readShape } from './kicad-shape.js';
import { readBoard } from './kicad.js';
import { idle, summarizeBoard, summaryNote } from './no-chip.js';
import {
  applyOverridesSummary,
  applyOverridesToBoard,
  applyOverridesToCircuit,
  bareChipSuggestion,
  compatibilityHint,
  hasOverrides,
} from './overrides.js';
import { partsOf } from './own-board.js';
import { suppliesOf } from './supplies.js';

// LabWired's own descriptions of the sensors: what can be set on each
const sensors = import.meta.glob('../../configs/devices/{bme280,bmp280,bme680,sht30,sht31,sht40,aht20,dht20,scd41,sgp40,sgp41,sps30,ens160,mpu6050,mpu9250,icm42688,icm20948,bmi160,bmi270,bno055,adxl345,bh1750,veml7700,tsl2591,vl53l0x,mlx90614,as5600,ds3231,tmp117}.yaml', { query: '?raw', import: 'default', eager: true });
const withInputs = (circuit) => ({ ...circuit, devices: circuit.devices.map((d) => ({ ...d, inputs: isDisplay(d.type) ? [] : inputsOf(sensors[`../../configs/devices/${d.type}.yaml`]) })) });

/** LabWired's description of each chip, fetched when it is needed */
const chipFiles = import.meta.glob('../../configs/chips/{esp32s3,esp8266,stm32f103r8,stm32f105rb,stm32f401cc,stm32f401ce,stm32f407ve,rp2040,nrf52840,ch32v203c8t6,ch32v003f4p6,ch32v003j4m6,attiny402,attiny816}.yaml', { query: '?raw', import: 'default' });
/** The file of a chip other than the ESP32-C3, whose file is always here: see c3 */
const fileOf = (chip) => chipFiles[`../../configs/chips/${chip.file}.yaml`]();
/** What runs without a program of the visitor: it switches this pin */
const BLINKS = { esp32c3: [blinkElf, 'GPIO8'], stm32f103c8: [armBlink, 'PA5'], stm32f401ce: [arm4Blink, 'PA5'], ch32v203c8: [wchBlink, 'PC13'], ch32v003f4: [wchSmallBlink, 'PC0'] };

async function get(url) {
  const reply = await fetch(url);
  if (!reply.ok) throw new Error(`a file is missing from this page (${reply.status})`);
  return new Uint8Array(await reply.arrayBuffer());
}

const ROMS = {
  [C3.id]: { flash: 'esp32c3_flash', irom: 'esp32c3_irom', drom: 'esp32c3_drom', iromUrl, dromUrl },
  [S3.id]: { flash: 'esp32s3_flash', irom: 'esp32s3_irom', drom: 'esp32s3_drom', iromUrl: s3IromUrl, dromUrl: s3DromUrl },
};

/** An ESP-IDF or Arduino program starts from the chip's own boot ROM */
export const fromFlash = async (flash, chip = C3) => {
  const rom = ROMS[chip.id] ?? ROMS[C3.id];
  return {
    blobs: { [rom.flash]: flash, [rom.irom]: await get(rom.iromUrl), [rom.drom]: await get(rom.dromUrl) },
  };
};

/** The page has no files for the simulator to open, so put the circuit into the description itself */
const withCircuit = (system, file, circuit) => {
  const line = `netlist: ${file}`;
  if (!system.includes(line)) throw new Error(`the project does not use ${file}`);
  return system.replace(line, () => `netlist_text: ${JSON.stringify(circuit)}`);
};

/** The ESP32-C3 SuperMini without anything around it: only its own BOOT button, and its RST button starts the chip afresh */
const { system: bareSystem, circuit: { buttons: bareButtons } } = connectCircuit('* pin GPIO9 = BOOT\nS1 BOOT 0 press_BOOT ron=0.05 roff=1e9\n.tran 100u');
const bare = { system: bareSystem, buttons: bareButtons, coldReset: true };

export const programs = [
  {
    id: 'blink',
    title: 'Blink',
    summary: 'The smallest program: the blue LED on the board blinks, in slow motion.',
    tags: ['ESP32-C3', 'LED'],
    board: 'esp32-c3-supermini',
    note: 'This program prints LED ON when it sets GPIO8 high. On this board the blue LED lights when GPIO8 is low, so the light and the text are opposite, as on the real board.',
    ...bare,
    chip: c3,
    parts: async () => ({ firmware: await get(blinkElf) }),
    clockHz: 160_000_000,
    slowMotion: 200_000, // cycles a second: about one blink a second
  },
  {
    id: 'espurna-v2',
    title: 'ESPurna v2: mains meter and relay',
    summary: 'A real ESP-IDF program measures a simulated 230 V circuit and switches a heater.',
    tags: ['ESP32-C3', 'ESP-IDF', 'circuit', 'oscilloscope'],
    picture: espurnaPicture,
    board: 'espurna-h-v2',
    note: 'A real ESP-IDF program measuring a simulated 230 V circuit. It starts in about 6 seconds, then prints a reading every 5. A simulation cannot show that a board is safe on mains.',
    system: withCircuit(espurnaSystem, './board.cir', espurnaBoard),
    netlist: espurnaBoard,
    chip: c3,
    clockHz: 160_000_000,
    slowMotion: 2_000_000,
    startFast: true,
    parts: async () => fromFlash(await get(espurnaFlash)),
    circuit: {
      buttons: [{ label: 'Press the wall button', signal: 'ui.button.pressed', seconds: 0.08 }, noiseButton('ui.quiet.on')],
      lamps: [{ label: 'Relay', gpio: 10 }, { label: 'Status LED', gpio: 7 }],
      supply: { signal: 'ui.supply.drop', volts: 3.3 }, // the signal takes volts off the chip's supply
      hz: 50,
      heat: espurnaHeat,
      limits: [['board.v(v33)', 'Supply of the chip'], ['board.v(ad)', 'GPIO3'], ['board.v(isns)', 'GPIO4'], ['board.v(btn)', 'GPIO6'], ['board.v(rly)', 'GPIO10']],
      nodes: [
        ['board.v(l)', 'Mains live'],
        ['board.v(nn)', 'Mains neutral'],
        ['board.v(lo)', 'Relay output'],
        ['board.v(p)', 'Supply module, DC +'],
        ['board.v(m)', 'Supply module, DC -'],
        ['board.v(e)', 'Earth'],
        ['board.v(v33)', '3.3 V rail'],
        ['board.v(rly)', 'GPIO10, relay'],
        ['board.v(btn)', 'GPIO6, button'],
        ['board.v(ad)', 'GPIO3, V_SENSE'],
        ['board.v(isns)', 'GPIO4, I_SENSE'],
        ['board.v(ao)', 'Current sensor output'],
        ['board.v(vref)', 'Voltage sensor reference'],
        ['board.v(p1)', 'Voltage sensor input A'],
        ['board.v(m1)', 'Voltage sensor input B'],
        ['board.v(out)', 'Op amp output'],
      ],
      wires: [
        ['board.i(VAM)', 'Heater'],
        ['board.i(VL)', 'Mains, whole board'],
      ],
      // what is connected when the project opens
      meters: [
        { unit: 'V', red: 'board.v(l)', black: 'board.v(nn)', mode: 'ac' },
        { unit: 'A', red: 'board.i(VAM)', mode: 'ac' },
      ],
      scope: [{ red: 'board.v(ad)' }, { red: 'board.v(isns)' }],
    },
  },
];

/** Files that hold a circuit, not a program */
export const isCircuit = (name) => /\.(cir|ckt|net|sp|spi|spice)$/i.test(name);
export const isBoard = (name) => /\.kicad_pcb$/i.test(name);
export const isKiCadOther = (name) => /\.kicad_(sch|pro)$/i.test(name);

/** A KiCad board becomes a circuit that can be edited. schematic: optional { pins, files, skipped } from readSchematicTree(). overrides: optional <board>.labwired.json object. left: the parts that are not simulated, and why */
export function circuitOfBoard(name, text, schematic, overrides) {
  const rawBoard = readBoard(text);
  const enriched = schematic ? applyPinNames(rawBoard, schematic.pins, schematic.files, schematic.skipped) : { board: rawBoard, filled: 0, parts: [], sources: [], skipped: [] };
  const board = hasOverrides(overrides) ? applyOverridesToBoard(enriched.board, overrides) : enriched.board;
  const pinNames = { filled: enriched.filled, from: enriched.sources, skipped: enriched.skipped };
  const simulated = circuitFromBoard(board, overrides?.chip === 'none' ? { chip: false } : undefined);
  const { chip, kind, made, nodes, owners } = simulated;
  const devices = devicesOf(board, simulated);
  const strips = kind === C3 ? stripsOf(board, { ...simulated, left: devices.left }) : { lines: [], left: devices.left };
  const lines = [...devices.lines, ...strips.lines];
  let supplies = null;
  if (!chip) {
    supplies = suppliesOf(board, { ...simulated, text: [simulated.text, ...lines].join('\n') });
    lines.push(...supplies.lines);
    if (!/^[a-z]/im.test([simulated.text, ...lines].join('\n'))) lines.push(NOTHING);
  } else if (lines.length && !/^[a-z]/im.test([simulated.text, ...lines].join('\n'))) {
    // a board with nothing but such LEDs is a circuit too
    lines.push('V3V3 3V3 0 3.3');
  }
  const { left } = strips;
  let circuit = simulated.text.replace(/\.end$/, () => [...lines, '.end'].join('\n'));
  if (hasOverrides(overrides)) circuit = applyOverridesToCircuit(circuit, overrides, { board, made, nodes });
  const chipSuggestion = !chip ? bareChipSuggestion(enriched.board) : null;
  const summary = summarizeBoard(board, simulated, left, { deviceLines: devices.lines, stripLines: strips.lines, supplies });
  return {
    name: name.replace(/\.[^.]*$/, '.cir'),
    text: circuit,
    left,
    from: name,
    rawText: text,
    copper: { file: text, nodes, owners, chip, joins: joinsOf(board.parts, left) },
    board: boardOf(name, text, board, made, left.filter((p) => !p.fitted).map((p) => p.ref), kind),
    summary,
    pinNames,
    ...(chipSuggestion ? { chipSuggestion } : {}),
    ...(hasOverrides(overrides) ? { overrides, overridesApplied: true } : {}),
    ...(supplies ? { supplies } : {}),
  };
}

let opened = 0;
/** What the 3D view needs to show the board itself, or the reason why it cannot */
function boardOf(name, text, board, made, absent, chip) {
  try {
    const shape = readShape(text);
    shape.parts = shape.parts.filter((p) => !absent.includes(p.ref));
    const { leds, warm, parts } = partsOf(board, made, shape.parts);
    for (const part of board.parts.filter((p) => mayShow(p) && !absent.includes(p.ref))) parts[`display_${idOf(part)}`] = { name: `${part.ref} ${part.value}`, turn: part.at[2] };
    const mm = (v) => Number(v.toFixed(2));
    return {
      middle: shape.middle, // of the board in its file
      model: {
        id: `own/${(opened += 1)}`, // each file is another board, whatever its name
        title: board.title || name.replace(/\.[^.]*$/, ''),
        board_mm: [mm(shape.width), mm(shape.height), shape.thickness],
        source: { credit: `Drawn from ${name}. Part models: KiCad libraries, CC BY-SA 4.0` },
        parts,
        pins: [],
        gpios: chip.pins,
      },
      leds,
      warm,
      build: async (look) => (await import('./kicad-model.js')).modelOf(shape, look),
    };
  } catch (error) {
    return { problem: error.message };
  }
}
export const newCircuit = { name: 'my-circuit.cir', text: EXAMPLE };

/**
 * A project from the visitor's own files. They stay in the browser.
 * firmware: { name, bytes }, circuit: { name, text }. One of them may be missing: without firmware, Blink runs.
 * from: where the files came from, if not from this device
 */
export function openProject({ firmware, circuit, overrides: givenOverrides }, from) {
  const overrides = givenOverrides ?? circuit?.overrides;
  const circuitText = circuit?.text && hasOverrides(overrides) && !(circuit.overridesApplied && givenOverrides === undefined)
    ? applyOverridesToCircuit(circuit.text, overrides)
    : circuit?.text;
  const said = circuitText && chipOf(circuitText);
  if (said === NO_CHIP && firmware) {
    const base = circuit?.summary?.whyNoProgram ?? 'This circuit says "* chip none", so it cannot run a program.';
    throw new Error(circuit?.chipSuggestion ? `${base} ${circuit.chipSuggestion.message}` : base);
  }
  // a circuit without pins of another chip and without a "* chip" line is for the chip of the program
  let program;
  try {
    program = firmware && programFor(firmware.bytes, said); // refuses programs for other chips
  } catch (error) {
    let fwChip;
    try { fwChip = programFor(firmware.bytes)?.chip; } catch { /* not identifiable */ }
    const hint = compatibilityHint(said, fwChip);
    throw hint ? new Error(`${error.message} ${hint}`) : error;
  }
  const chip = said ?? program?.chip ?? C3;
  const isNoChip = chip === NO_CHIP;
  const connecting = { fallback: chip, leds: circuit?.board?.leds, warm: circuit?.board?.warm };
  const { system, circuit: around, ...alone } = circuitText ? connectCircuit(circuitText, connecting) : chip === C3 ? bare : { system: JSON.stringify({ name: 'bare', chip: chip.id }) };
  const [blink, blinks] = BLINKS[chip.id] ?? [];
  const board = circuit?.board ?? (chip === C3 || isNoChip ? undefined : plainBoard(chip));
  const pinNote = [
    ...(circuit?.pinNames?.filled ? [`Pin names for ${circuit.pinNames.filled} ${circuit.pinNames.filled === 1 ? 'pad' : 'pads'} came from ${listOf(circuit.pinNames.from)}.`] : []),
    ...(circuit?.pinNames?.skipped?.length ? [`Could not read schematic ${listOf(circuit.pinNames.skipped.map((s) => s.file))}.`] : []),
  ];
  const notes = [
    ...(circuit?.board?.problem ? [`Your board is not shown in 3D: ${circuit.board.problem}`] : []),
    from ? `${from}. The address of this page opens the same files again.` : 'Your files stay on this device.',
    ...pinNote,
    ...(circuit?.chipSuggestion ? [circuit.chipSuggestion.message] : []),
    ...(hasOverrides(overrides) ? [`Overrides: ${applyOverridesSummary(overrides).join('; ')}.`] : []),
    ...(isNoChip ? [
      circuit?.summary?.whyNoProgram ?? 'This circuit says "* chip none", so no program runs here.',
      ...(circuit?.summary ? [summaryNote(circuit.summary)] : []),
    ] : [
      ...(chip === C3 ? [] : [`This runs on ${oneOf(chip)}. Its own current, a reset by a low supply and too much voltage on a pin are not simulated for this chip yet.`]),
      ...(firmware ? [] : [blink ? `The chip runs the Blink example, which switches ${blinks} on and off. Open your own program with "Open file".` : 'Open your program too, with "Open file".']),
      circuitText
        ? 'Pins are connected to the circuit nodes with their names. Other pins are not connected.'
        : chip === C3 ? 'Only the chip and the buttons of its board are simulated: a pin that nothing drives reads low, so a button that relies on an outside pull-up looks pressed.' : 'Only the chip is simulated, without anything around it. If it is another chip, open a circuit with a line such as "* chip CH32V203C8".',
      ...(circuit?.summary?.warning ? [circuit.summary.warning] : []),
    ]),
  ];
  return {
    title: [firmware?.name, circuit?.name].filter(Boolean).join(' + '),
    board: board?.model?.id ?? 'esp32-c3-supermini',
    ownBoard: board?.model && board,
    note: notes.join(' '),
    files: { firmware, circuit, ...(hasOverrides(overrides) ? { overrides } : {}) },
    ...(hasOverrides(overrides) ? { overrides } : {}),
    system,
    netlist: circuitText,
    circuit: around && withInputs(around),
    left: circuit?.left ?? [], // the parts that are not simulated
    summary: circuit?.summary,
    chipName: chip.name,
    ...alone,
    copper: circuit?.copper && { ...circuit.copper, text: circuitText, ...connecting },
    chip: c3,
    clockHz: chip.clockHz,
    slowMotion: SLOW[chip.id] ?? 200_000,
    startFast: Boolean(firmware), // an operating system takes a while to start
    parts: async () => {
      if (isNoChip) return idle(await fileOf(NO_CHIP));
      if (!firmware && !blink) throw new Error(`There is no example for the ${chip.name}. Open your program with "Open file".`);
      if (chip === S3) {
        const chipYaml = await fileOf(S3);
        return program.kind === 'elf'
          ? { chip: chipYaml, firmware: program.bytes }
          : { chip: chipYaml, ...await fromFlash(program.bytes, S3) };
      }
      if (chip !== C3) return { chip: await fileOf(chip), firmware: program?.bytes ?? await get(blink) };
      if (!firmware) return { firmware: await get(blinkElf) };
      return program.kind === 'elf' ? { firmware: program.bytes } : fromFlash(program.bytes);
    },
  };
}
const SLOW = { ch32v003f4: 10_000 }; // its example blinks every 3500 cycles

/** For a chip without a board: the bare chip on a small piece of board */
function plainBoard(chip) {
  const text = `(kicad_pcb (version 20260206) (general (thickness 1.6)) (title_block (title "${chip.name}")) (layers (0 "F.Cu" signal) (2 "B.Cu" signal))
    (gr_rect (start 0 0) (end 24 18) (layer "Edge.Cuts") (stroke (width 0.1)))
    (footprint "x:QFN" (layer "F.Cu") (at 12 9) (property "Reference" "U1") (property "Value" "${chip.name}") (pad "1" smd rect (at 0 0) (size 7 7) (layers "F.Cu"))))`;
  return boardOf(`${chip.name}.kicad_pcb`, text, readBoard(text), new Map(), [], chip);
}

/** The examples for other chips are small KiCad boards, opened as any other */
const example = (more, file, text) => ({ ...openProject({ circuit: circuitOfBoard(file, text) }), ...more, files: undefined });
programs.push(
  example({
    id: 'rgb-strip', title: 'Rainbow on eight WS2812 LEDs', summary: 'An Arduino sketch sends colours to a strip of LEDs with a chip inside, over one wire.', tags: ['ESP32-C3', 'WS2812', 'NeoPixel', 'circuit'], picture: stripPicture,
    note: 'An Arduino sketch on an ESP32-C3. First it shows red, green, blue and white, twice, then a rainbow that runs. The LEDs read the bits on GPIO8 from their timing, as real ones do. The board was drawn for this example.',
    startFast: true, parts: async () => fromFlash(await get(stripFlash)),
  }, 'rgb-strip.kicad_pcb', stripBoard),
  example({
    id: 'blue-pill', title: 'Blue Pill: Blink on an STM32', summary: 'An Arduino program on an STM32F103 lights an LED through a resistor.', tags: ['STM32F103', 'LED', 'circuit'], picture: bluePillPicture,
    note: 'An Arduino program on an STM32F103C8, the chip of the Blue Pill. It says LED ON and LED OFF and switches PA5. One second of its time takes several seconds here. The small board was drawn for this example.', startFast: true,
  }, 'blue-pill.kicad_pcb', bluePillBoard),
  example({
    id: 'ch32v003', title: 'CH32V003: Blink on a ten-cent chip', summary: 'The smallest RISC-V chip of WCH blinks an LED, in slow motion.', tags: ['CH32V003', 'RISC-V', 'LED', 'circuit'], picture: ch32Picture,
    note: 'A small C program on a CH32V003F4, in slow motion: it switches PC0 every 3500 clock cycles, too fast to see at full speed. The small board was drawn for this example.',
  }, 'ch32v003.kicad_pcb', ch32Board),
);
