// The chips that programs and circuits can run on, besides what LabWired itself knows about them (configs/chips).
//
// A pin is a number on an ESP32 (GPIO8 is 8) and a name on the others ('PA5').

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const port = (letter, ...bits) => bits.map((bit) => `P${letter}${bit}`);

// From the ESP32-C3 datasheet v2.5. Table 5-4: 45 kohm pull resistors; with its strongest setting (40 mA) a pin gives
// 40 mA at 0.66 V below the supply and takes 28 mA at 0.495 V, about 17 ohm. Table 2-1, note 4: the strength that
// each pin starts with. A pin of 20 mA is taken as twice the resistance, and one of 10 mA as four times.
const C3_DRIVE = { 2: 68, 3: 68, 4: 68, 5: 68, 18: 17, 19: 17 };
// From the ESP32-S3 Series Datasheet v1.9. Section 4.4 DC Characteristics (3.3 V, 25 °C; Table 5-4 in v2.x):
// 45 kohm typical pull-up/pull-down resistors (R_PU / R_PD); at maximum drive strength (PAD_DRIVER = 3, 40 mA),
// a pin sources 40 mA with V_OH >= 2.64 V (0.66 V below supply) and sinks 28 mA at V_OL = 0.495 V, about 17 ohm.
// Table 2-1 / IO MUX default drive strengths: GPIO17 and GPIO18 start at 10 mA (68 ohm), GPIO19 and GPIO20
// (USB D-/D+) start at 40 mA (17 ohm), and all other GPIOs start at 20 mA (34 ohm).
const S3_DRIVE = { 17: 68, 18: 68, 19: 17, 20: 17 };

// STM32F103x8 (DS5319, tables 35 and 37), STM32F401xB/xC and xD/xE (tables "I/O static characteristics" and "Output
// voltage characteristics") and CH32V203 (V2.7, the tables of the same names) say the same: pull resistors of 40 kohm, and
// an output that loses at most 0.4 V at 8 mA. That is the worst case, 50 ohm; most pins are better. PC13 to PC15 of the
// STM32 give 3 mA only, taken as the same 0.4 V.
const usual = () => 50;
const weakPortC = (pin) => (/^PC1[345]$/.test(pin) ? 133 : 50);
const blackPill = { family: 'arm', clockHz: 84_000_000, pins: [...port('A', ...range(0, 15)), ...port('B', ...range(0, 10), ...range(12, 15)), ...port('C', 13, 14, 15)], adc: [...port('A', ...range(0, 7)), 'PB0', 'PB1'], pull: 40_000, drive: weakPortC };

/**
 * file: in configs/chips. part: finds it in the value of a part or in a circuit's "* chip" line. family: whose programs it runs.
 * ram: bytes, to tell for which chip a program was built. pull, drive(pin): ohms. adc: the pins that can measure
 */
export const CHIPS = [
  { id: 'esp32c3', name: 'ESP32-C3', file: 'esp32c3', family: 'c3', part: /(ESP(32)?|XIAO|WEMOS|LOLIN)[-_ ]?C3/i, clockHz: 160_000_000, pins: [...range(0, 10), ...range(18, 21)], adc: range(0, 4), pull: 45_000, drive: (pin) => C3_DRIVE[pin] ?? 34 }, // GPIO11 to 17 are used by the flash memory
  // ESP32-S3 Series Datasheet v1.9: GPIO22-25 do not exist, and GPIO26-32 are used by embedded/in-package flash on
  // standard modules. (On Octal-PSRAM -R8/-R16V modules, GPIO35-37 are also wired internally to PSRAM.)
  // ADC1_CH0-9 map to GPIO1-10 (matching configs/chips/esp32s3.yaml); ADC2 (GPIO11-20) is not modeled yet.
  // Core clock matches configs/chips/esp32s3.yaml (240 MHz).
  { id: 'esp32s3', name: 'ESP32-S3', file: 'esp32s3', family: 's3', part: /(ESP(32)?|XIAO|WEMOS|LOLIN|ATOM)[-_ ]?S3(?!\d)/i, clockHz: 240_000_000, pins: [...range(0, 21), ...range(33, 48)], adc: range(1, 10), pull: 45_000, drive: (pin) => S3_DRIVE[pin] ?? 34 },
  // a chip file with more pins than this package has
  { id: 'stm32f103c8', name: 'STM32F103C8', file: 'stm32f103r8', family: 'arm', part: /STM32F103C8|BLUE[-_ ]?PILL/i, ram: 20 * 1024, clockHz: 72_000_000, pins: [...port('A', ...range(0, 15)), ...port('B', ...range(0, 15)), ...port('C', 13, 14, 15)], adc: [...port('A', ...range(0, 7)), 'PB0', 'PB1'], pull: 40_000, drive: weakPortC },
  { id: 'stm32f401cc', name: 'STM32F401CC', file: 'stm32f401cc', part: /STM32F401CC/i, ram: 64 * 1024, ...blackPill },
  { id: 'stm32f401ce', name: 'STM32F401CE', file: 'stm32f401ce', part: /STM32F401CE/i, ram: 96 * 1024, ...blackPill },
  { id: 'ch32v203c8', name: 'CH32V203C8', file: 'ch32v203c8t6', family: 'wch', part: /CH32V203C8/i, ram: 20 * 1024, clockHz: 144_000_000, pins: [...port('A', ...range(0, 15)), ...port('B', ...range(0, 15)), ...port('C', 13, 14, 15), 'PD0', 'PD1'], adc: [...port('A', ...range(0, 7)), 'PB0', 'PB1'], pull: 40_000, drive: usual },
  // CH32V003 datasheet V1.8: 45 kohm, and the same 0.4 V at 8 mA
  { id: 'ch32v003f4', name: 'CH32V003F4', file: 'ch32v003f4p6', family: 'wch', part: /CH32V003F4/i, ram: 2 * 1024, clockHz: 48_000_000, pins: ['PA1', 'PA2', ...port('C', ...range(0, 7)), ...port('D', ...range(0, 7))], adc: ['PA1', 'PA2', 'PC4', 'PD2', 'PD3', 'PD4', 'PD5', 'PD6'], pull: 45_000, drive: usual },
];
export const C3 = CHIPS[0];
export const S3 = CHIPS[1];
/** For a board or a circuit without a chip that is known here: only the circuit runs. It has no pins. See no-chip.js for what the simulator runs meanwhile */
export const NO_CHIP = { id: 'none', name: 'none', file: 'ch32v003f4p6', pins: [], adc: [], clockHz: 1_000_000 };
export const chipCalled = (text) => (/^none$/i.test(text) ? NO_CHIP : CHIPS.find((chip) => chip.part.test(text)));
export const names = CHIPS.map((chip) => chip.name);
/** 'A, B and C' */
export const listOf = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join(''));

/** 'an STM32F103C8', 'a CH32V003F4' */
export const oneOf = (chip) => `${/^[AES]/.test(chip.name) ? 'an' : 'a'} ${chip.name}`;

/** 'GPIO8' or 'PA5' */
export const labelOf = (pin) => (typeof pin === 'number' ? `GPIO${pin}` : pin);
/** As the simulator calls it: 'gpio8' or 'pa5' */
export const routeOf = (pin) => labelOf(pin).toLowerCase();
/** The other way: 'gpio8', 'IO8' or 'pa5', also 'PC13/TAMPER' -> the chip's pin, or undefined. */
export function pinCalled(chip, text) {
  if (chip === C3 || chip === S3) {
    const gpio = /^(?:gpio|io)(\d+)$/i.exec(text)?.[1];
    return gpio === undefined ? undefined : chip.pins.find((pin) => pin === Number(gpio));
  }
  const name = /^(P[A-I]\d{1,2})(?!\d)/i.exec(text)?.[1].toUpperCase();
  return chip.pins.find((pin) => pin === name);
}
/** For LabWired's logic probe */
export const wireOf = (pin) => (typeof pin === 'number' ? { kind: 'gpio', peripheral: 'gpio', pin } : { kind: 'gpio', peripheral: `gpio${pin[1].toLowerCase()}`, pin: Number(pin.slice(2)) });
