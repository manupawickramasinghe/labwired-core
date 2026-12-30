// Projects that come with LabWired, for an agent that has no board at hand. Paths are from the top folder of the repository.
import { existsSync } from 'node:fs';

export const ours = (path) => new URL(`../../${path}`, import.meta.url);

// The page drives the relay of this circuit by a voltage source. Here the pin GPIO10 drives it, like the pins of any other circuit
const ESPURNA_PINS = ['* pin 3V3 = V33', '* pin GPIO3 = AD', '* pin GPIO4 = ISNS', '* pin GPIO6 = BTN', '* pin GPIO10 = RLY', '.tran 20u'].join('\n');

const ALL = {
  'blue-pill': {
    about: 'a small board with an STM32F103C8 that blinks an LED through a resistor',
    board: 'viewer/projects/blue-pill/board.kicad_pcb', firmware: 'tests/fixtures/stm32f103-blinky.elf',
  },
  ch32v003: {
    about: 'a small board with a CH32V003F4 that blinks an LED, very fast',
    board: 'viewer/projects/ch32v003/board.kicad_pcb', firmware: 'tests/fixtures/ch32v003f4p6-blink.elf',
  },
  'espurna-v2': {
    about: 'a circuit on 230 V with an ESP32-C3 that measures voltage and current and switches a heater',
    circuit: 'viewer/projects/espurna-v2/board.cir', firmware: 'viewer/projects/espurna-v2/firmware.bin',
    add: ESPURNA_PINS, change: (circuit) => circuit.replace(/^VRLY .*$/m, '*'),
  },
  'rgb-strip': {
    about: 'an ESP32-C3 SuperMini that sends a rainbow to eight WS2812B LEDs',
    board: 'viewer/projects/rgb-strip/board.kicad_pcb', firmware: 'viewer/projects/rgb-strip/firmware.bin',
  },
};
/** name -> { about, board or circuit, firmware, add?, change? }, those whose files are all here */
export const EXAMPLES = Object.fromEntries(Object.entries(ALL).filter(([, e]) => [e.board ?? e.circuit, e.firmware].every((path) => existsSync(ours(path)))));
