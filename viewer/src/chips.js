// The chips that programs and circuits can run on, besides what LabWired itself knows about them (configs/chips).
//
// A pin is a number on an ESP32 (GPIO8 is 8) and a name on the others ('PA5').

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const port = (letter, ...bits) => bits.map((bit) => `P${letter}${bit}`);
const nordicPort = (num, count) => Array.from({ length: count }, (_, i) => `P${num}.${String(i).padStart(2, '0')}`);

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
  // ESP8266EX Datasheet v7.0: 80 MHz Xtensa LX106, 96 KiB DRAM, GPIO0-16, single 10-bit SAR ADC (TOUT/A0, 0-1 V only).
  // Boot straps: GPIO0 HIGH for flash boot (LOW for UART download), GPIO2 HIGH at boot, GPIO15 LOW at boot.
  {
    id: 'esp8266', name: 'ESP8266', file: 'esp8266', family: 'esp8266',
    part: /ESP[-_ ]?8266|ESP[-_ ]?(?:12[EF]?|07)(?![\dA-Z])/i,
    ram: 96 * 1024, clockHz: 80_000_000, pins: range(0, 16), adc: ['A0'], adcMaxVolts: 1.0,
    pull: 30_000, drive: () => 33,
    bootNotes: { 0: 'HIGH for flash boot, LOW for UART download', 2: 'must be HIGH at boot', 15: 'must be LOW at boot', A0: '0–1 V ADC input range only' },
  },
  // STM32F407VE (DS8626): 168 MHz Cortex-M4, 512 KB flash, 192 KB total SRAM (128 KB main at 0x2000_0000 + 64 KB CCM at 0x1000_0000)
  {
    id: 'stm32f407ve', name: 'STM32F407VE', file: 'stm32f407ve', family: 'arm',
    part: /STM32F407VE/i, ram: 192 * 1024, mainRam: 128 * 1024, clockHz: 168_000_000,
    pins: [...port('A', ...range(0, 15)), ...port('B', ...range(0, 15)), ...port('C', ...range(0, 15)), ...port('D', ...range(0, 15)), ...port('E', ...range(0, 15))],
    adc: [...port('A', ...range(0, 7)), 'PB0', 'PB1', ...port('C', ...range(0, 5))],
    pull: 40_000, drive: weakPortC,
  },
  // RP2040 Datasheet r13: 125 MHz dual Cortex-M0+, 264 KB SRAM, GP0-GP29, ADC0-3 on GP26-GP29, 170 ohm default output (4 mA)
  {
    id: 'rp2040', name: 'RP2040', file: 'rp2040', family: 'arm',
    part: /RP2040/i, ram: 264 * 1024, clockHz: 125_000_000,
    pins: range(0, 29).map((i) => `GP${i}`), adc: ['GP26', 'GP27', 'GP28', 'GP29'],
    pull: 50_000, drive: () => 170,
  },
  // nRF52840 PS v1.11: 64 MHz Cortex-M4F, 256 KB RAM, P0.00-P0.31 & P1.00-P1.15, SAADC AIN0-7, 200 ohm typical standard drive
  {
    id: 'nrf52840', name: 'nRF52840', file: 'nrf52840', family: 'arm',
    part: /nRF52840/i, ram: 256 * 1024, clockHz: 64_000_000,
    pins: [...nordicPort(0, 32), ...nordicPort(1, 16)],
    adc: ['P0.02', 'P0.03', 'P0.04', 'P0.05', 'P0.28', 'P0.29', 'P0.30', 'P0.31'],
    pull: 13_000, drive: () => 200,
  },
  // CH32V003J4M6 SOP-8 (DS0 V1.8): 9 bonded GPIO signals on 6 I/O pads
  {
    id: 'ch32v003j4', name: 'CH32V003J4', file: 'ch32v003j4m6', family: 'wch',
    part: /CH32V003J4/i, ram: 2 * 1024, clockHz: 48_000_000,
    pins: ['PA1', 'PA2', 'PC1', 'PC2', 'PC4', 'PD1', 'PD4', 'PD5', 'PD6'],
    adc: ['PA1', 'PA2', 'PC4', 'PD4', 'PD5', 'PD6'],
    pull: 45_000, drive: usual,
  },
  // STM32F105RB connectivity line (DS6014): 72 MHz Cortex-M3, 128 KB flash, 64 KB SRAM, LQFP64 (51 GPIOs, 16 ADC channels)
  {
    id: 'stm32f105rb', name: 'STM32F105RB', file: 'stm32f105rb', family: 'arm',
    part: /STM32F105RB/i, ram: 64 * 1024, clockHz: 72_000_000,
    pins: [...port('A', ...range(0, 15)), ...port('B', ...range(0, 15)), ...port('C', ...range(0, 15)), 'PD0', 'PD1', 'PD2'],
    adc: [...port('A', ...range(0, 7)), 'PB0', 'PB1', ...port('C', ...range(0, 5))],
    pull: 40_000, drive: weakPortC,
  },
  // ATtiny402 (DS40002318): 20 MHz AVRxt tinyAVR 0-series, 4 KB flash, 256 B SRAM, SOIC-8 (PA0-3, PA6-7)
  {
    id: 'attiny402', name: 'ATtiny402', file: 'attiny402', family: 'avr',
    part: /AT[-_ ]?TINY[-_ ]?402(?![\dA-Z])/i, ram: 256, clockHz: 20_000_000,
    pins: ['PA0', 'PA1', 'PA2', 'PA3', 'PA6', 'PA7'],
    adc: ['PA0', 'PA1', 'PA2', 'PA3', 'PA6', 'PA7'],
    pull: 35_000, drive: () => 33,
  },
  // ATtiny816 (DS40001934): 20 MHz AVRxt tinyAVR 1-series, 8 KB flash, 512 B SRAM, SOIC-20 (18 GPIOs, 12 ADC channels)
  {
    id: 'attiny816', name: 'ATtiny816', file: 'attiny816', family: 'avr',
    part: /AT[-_ ]?TINY[-_ ]?816(?![\dA-Z])/i, ram: 512, clockHz: 20_000_000,
    pins: [...port('A', ...range(0, 7)), ...port('B', ...range(0, 5)), ...port('C', ...range(0, 3))],
    adc: [...port('A', ...range(0, 7)), 'PB0', 'PB1', 'PB4', 'PB5'],
    pull: 35_000, drive: () => 33,
  },
];
export const C3 = CHIPS[0];
export const S3 = CHIPS[1];
export const ESP8266 = CHIPS.find((c) => c.id === 'esp8266');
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
  if (chip === C3 || chip === S3 || chip === ESP8266) {
    const gpio = /^(?:gpio|io)(\d+)$/i.exec(text)?.[1];
    return gpio === undefined ? undefined : chip.pins.find((pin) => pin === Number(gpio));
  }
  if (chip?.id === 'rp2040') {
    const gp = /^(?:gpio|gp|io)(\d+)$/i.exec(text)?.[1];
    return gp === undefined ? undefined : chip.pins.find((pin) => pin === `GP${Number(gp)}`);
  }
  if (chip?.id === 'nrf52840') {
    const match = /^(P[01])[._](\d{1,2})(?!\d)/i.exec(text);
    if (!match) return undefined;
    const norm = `${match[1].toUpperCase()}.${match[2].padStart(2, '0')}`;
    return chip.pins.find((pin) => pin === norm);
  }
  const name = /^(P[A-I]\d{1,2})(?!\d)/i.exec(text)?.[1].toUpperCase();
  return chip.pins.find((pin) => pin === name);
}
/** For LabWired's logic probe */
export const wireOf = (pin) => {
  if (typeof pin === 'number') return { kind: 'gpio', peripheral: 'gpio', pin };
  const nrf = /^P([01])\.(\d{2})$/.exec(pin);
  if (nrf) return { kind: 'gpio', peripheral: `gpio${nrf[1]}`, pin: Number(nrf[2]) };
  const rp = /^GP(\d+)$/.exec(pin);
  if (rp) return { kind: 'gpio', peripheral: 'sio', pin: Number(rp[1]) };
  return { kind: 'gpio', peripheral: `gpio${pin[1].toLowerCase()}`, pin: Number(pin.slice(2)) };
};
