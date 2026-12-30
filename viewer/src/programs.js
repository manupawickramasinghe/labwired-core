// Programs that come with the viewer, and programs that people open.
import blinkElf from '../../examples/esp32c3-blinky/firmware/esp32c3_blinky.elf?url';
import dromUrl from '../../crates/core/roms/esp32c3/esp32c3_drom.bin?url';
import iromUrl from '../../crates/core/roms/esp32c3/esp32c3_rom.bin?url';
import { heat as espurnaHeat } from '../projects/espurna-v2/heat.js';
import espurnaBoard from '../projects/espurna-v2/board.cir?raw';
import espurnaPicture from '../projects/espurna-v2/picture.jpg';
import espurnaFlash from '../projects/espurna-v2/firmware.bin?url';
import espurnaSystem from '../projects/espurna-v2/system.yaml?raw';
import c3 from '../../configs/chips/esp32c3.yaml?raw';
import { devicesOf, idOf, inputsOf, isDisplay, mayShow } from './board-devices.js';
import { EXAMPLE, PINS, connectCircuit, noiseButton } from './circuit.js';
import { identify } from './firmware.js';
import { whyNoChip } from './kicad-chip.js';
import { circuitFromBoard, joinsOf } from './kicad-parts.js';
import { readShape } from './kicad-shape.js';
import { readBoard } from './kicad.js';
import { partsOf } from './own-board.js';

// LabWired's own descriptions of the sensors: what can be set on each
const sensors = import.meta.glob('../../configs/devices/{bme280,bmp280,bme680,sht30,sht31,sht40,aht20,dht20,scd41,sgp40,sgp41,sps30,ens160,mpu6050,mpu9250,icm42688,icm20948,bmi160,bmi270,bno055,adxl345,bh1750,veml7700,tsl2591,vl53l0x,mlx90614,as5600,ds3231,tmp117}.yaml', { query: '?raw', import: 'default', eager: true });
const withInputs = (circuit) => ({ ...circuit, devices: circuit.devices.map((d) => ({ ...d, inputs: isDisplay(d.type) ? [] : inputsOf(sensors[`../../configs/devices/${d.type}.yaml`]) })) });

async function get(url) {
  const reply = await fetch(url);
  if (!reply.ok) throw new Error(`a file is missing from this page (${reply.status})`);
  return new Uint8Array(await reply.arrayBuffer());
}

/** An ESP-IDF or Arduino program starts from the chip's own boot ROM */
const fromFlash = async (flash) => ({
  blobs: { esp32c3_flash: flash, esp32c3_irom: await get(iromUrl), esp32c3_drom: await get(dromUrl) },
});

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
export const isBoard = (name) => /\.kicad_(pcb|sch|pro)$/i.test(name);

/** A KiCad board becomes a circuit that can be edited. left: the parts that are not simulated, and why */
export function circuitOfBoard(name, text) {
  const board = readBoard(text);
  const simulated = circuitFromBoard(board);
  const { chip, made, nodes, owners } = simulated;
  if (!chip) throw new Error(whyNoChip(board.parts));
  const { lines, left } = devicesOf(board, simulated);
  const circuit = simulated.text.replace(/\.end$/, () => [...lines, '.end'].join('\n'));
  return {
    name: name.replace(/\.[^.]*$/, '.cir'),
    text: circuit,
    left,
    from: name,
    copper: { file: text, nodes, owners, chip, joins: joinsOf(board.parts, left) },
    board: boardOf(name, text, board, made, left.filter((p) => !p.fitted).map((p) => p.ref)),
  };
}

let opened = 0;
/** What the 3D view needs to show the board itself, or the reason why it cannot */
function boardOf(name, text, board, made, absent) {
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
        source: { credit: `Drawn from ${name}. Parts are simple blocks` },
        parts,
        pins: [],
        gpios: PINS,
      },
      leds,
      warm,
      build: async () => (await import('./kicad-model.js')).modelOf(shape),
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
export function openProject({ firmware, circuit }, from) {
  const kind = firmware && identify(firmware.bytes); // refuses programs for other chips
  const connecting = { leds: circuit?.board?.leds, warm: circuit?.board?.warm };
  const { system, circuit: around, ...alone } = circuit ? connectCircuit(circuit.text, connecting) : bare;
  const notes = [
    ...(circuit?.board?.problem ? [`Your board is not shown in 3D: ${circuit.board.problem}`] : []),
    from ? `${from}. The address of this page opens the same files again.` : 'Your files stay on this device.',
    ...(firmware ? [] : ['The chip runs the Blink example, which switches GPIO8 on and off. Open your own program with "Open file".']),
    circuit
      ? 'Pins are connected to the circuit nodes with their names. Other pins are not connected.'
      : 'Only the chip and the buttons of its board are simulated: a pin that nothing drives reads low, so a button that relies on an outside pull-up looks pressed.',
  ];
  return {
    title: [firmware?.name, circuit?.name].filter(Boolean).join(' + '),
    board: circuit?.board?.model?.id ?? 'esp32-c3-supermini',
    ownBoard: circuit?.board?.model && circuit.board,
    note: notes.join(' '),
    files: { firmware, circuit },
    system,
    circuit: around && withInputs(around),
    ...alone,
    copper: circuit?.copper && { ...circuit.copper, text: circuit.text, ...connecting },
    chip: c3,
    clockHz: 160_000_000,
    slowMotion: 200_000,
    startFast: Boolean(firmware), // an operating system takes a while to start
    parts: async () => {
      if (!firmware) return { firmware: await get(blinkElf) };
      return kind === 'elf' ? { firmware: firmware.bytes } : fromFlash(firmware.bytes);
    },
  };
}
