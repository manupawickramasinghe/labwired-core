// What the simulator runs when a board has no chip that is known here. It always wants a processor, so it gets the smallest
// one it has, at 1 MHz, connected to nothing, with a program that only sleeps. One clock cycle is 1 µs, the shortest step of
// a circuit, so no step is missed, and nearly all the time goes into the circuit.
import { elfOf } from './image.js';
import { NO_CHIP } from './chips.js';

// RISC-V: wfi (wait for an interrupt, and none comes), and back to it
const SLEEP = [0x73, 0x00, 0x50, 0x10, 0x6f, 0xf0, 0xdf, 0xff];

/** file: the text of configs/chips/<NO_CHIP.file>.yaml -> what new Machine() wants besides the system */
export const idle = (file) => ({
  chip: file.replace(/^cpu_hz:.*$/m, `cpu_hz: ${NO_CHIP.clockHz}`),
  firmware: elfOf([{ at: 0x08000000, bytes: Uint8Array.from(SLEEP) }], false),
});
