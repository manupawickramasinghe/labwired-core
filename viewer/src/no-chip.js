// What the simulator runs when a board has no chip that is known here. It always wants a processor, so it gets the smallest
// one it has, at 1 MHz, connected to nothing, with a program that only sleeps. One clock cycle is 1 µs, the shortest step of
// a circuit, so no step is missed, and nearly all the time goes into the circuit.
import { elfOf } from './image.js';
import { NO_CHIP } from './chips.js';
import { findOtherChip, whyNoChip } from './kicad-chip.js';
import { isPlug } from './kicad-parts.js';
import { isSupplyName, voltsOfNet } from './net-names.js';

// RISC-V: wfi (wait for an interrupt, and none comes), and back to it
const SLEEP = [0x73, 0x00, 0x50, 0x10, 0x6f, 0xf0, 0xdf, 0xff];

/** file: the text of configs/chips/<NO_CHIP.file>.yaml -> what new Machine() wants besides the system */
export const idle = (file) => ({
  chip: file.replace(/^cpu_hz:.*$/m, `cpu_hz: ${NO_CHIP.clockHz}`),
  firmware: elfOf([{ at: 0x08000000, bytes: Uint8Array.from(SLEEP) }], false),
});

/**
 * Plain connection summary for an opened KiCad board:
 * -> { connectedPins, modeledParts, unmodeledOnSuppliesOrPins, chipFound, whyNoProgram, warning }
 */
export function summarizeBoard(board, simulated, left, { deviceLines = [], stripLines = [], supplies = null } = {}) {
  const signalPins = new Set(
    [...simulated.text.matchAll(/^\* pin (\S+) =/gm)].map((m) => m[1]).filter((p) => !/^(3V3|EN)$/i.test(p)),
  );
  const extraRefs = new Set();
  for (const line of deviceLines) {
    const match = /^\*\s*device\s+(\S+)\s*=\s*\S+\s*(.*)$/i.exec(line);
    if (!match) continue;
    extraRefs.add(board.parts.find((p) => p.ref.replace(/\W/g, '_') === match[1])?.ref ?? match[1]);
    for (const pin of match[2].matchAll(/\b(?:sda|scl)=((?:gpio|io)\d+)\b/gi)) signalPins.add(pin[1].toUpperCase());
  }
  for (const line of stripLines) {
    const match = /^\*\s*leds\s+([^=]+)=\s*\S+\s*(.*)$/i.exec(line);
    if (!match) continue;
    for (const ref of match[1].trim().split(/\s+/).filter(Boolean)) extraRefs.add(ref);
    for (const pin of match[2].matchAll(/\bdata=((?:gpio|io)\d+)\b/gi)) signalPins.add(pin[1].toUpperCase());
  }

  const connectedPins = simulated.chip ? signalPins.size : 0;
  const modeledParts = new Set([...simulated.made.keys(), ...extraRefs]).size;
  const supplyNets = new Set([
    ...(supplies?.feeds ?? []).map((f) => f.net),
    ...(supplies?.unread ?? []).map((u) => u.net),
    ...(supplies?.made ?? []).map((m) => m.net),
  ]);
  const isSupplyOrPin = (net) => {
    if (!net || /^unconnected-/i.test(net)) return false;
    if (supplyNets.has(net) || voltsOfNet(net) !== null || isSupplyName(net)) return true;
    const pin = simulated.chip ? simulated.wired.get(net) : undefined;
    return Boolean(pin && pin !== 'GND');
  };
  const partByRef = new Map(board.parts.map((p) => [p.ref, p]));
  const unmodeledOnSuppliesOrPins = left
    .filter((l) => l.fitted && !isPlug(l.ref))
    .map((l) => {
      const part = partByRef.get(l.ref);
      const on = [...new Set((part?.pads ?? []).map((pad) => pad.net).filter(isSupplyOrPin))];
      return on.length ? { ref: l.ref, value: l.value, why: l.why, on } : null;
    })
    .filter(Boolean);

  const other = simulated.chip ? undefined : findOtherChip(board.parts);
  const chipFound = simulated.chip
    ? { ref: simulated.chip, name: simulated.kind.name, runnable: true }
    : other
      ? { ref: other.ref, name: other.value || other.fields?.MPN || 'unknown chip', runnable: false }
      : null;
  const whyNoProgram = simulated.chip ? null : whyNoChip(board.parts);
  const warning = connectedPins === 0
    ? simulated.chip
      ? `0 pins of ${simulated.chip} (${simulated.kind.name}) are connected to simulated parts.`
      : `0 chip pins connected: ${chipFound ? `${chipFound.ref} (${chipFound.name}) cannot run programs here yet` : 'no runnable chip was found on this board'}. Only the modeled circuit runs.`
    : null;
  return { connectedPins, modeledParts, unmodeledOnSuppliesOrPins, chipFound, whyNoProgram, warning };
}

/** One concise sentence describing a summarizeBoard() result */
export function summaryNote(summary) {
  const { connectedPins, modeledParts, unmodeledOnSuppliesOrPins: unmodeled, warning } = summary;
  const shown = unmodeled.slice(0, 6).map((p) => p.ref).join(', ');
  const more = unmodeled.length > 6 ? ` and ${unmodeled.length - 6} more` : '';
  const bits = [
    `${connectedPins} chip ${connectedPins === 1 ? 'pin' : 'pins'} connected`,
    `${modeledParts} ${modeledParts === 1 ? 'part' : 'parts'} modeled`,
    ...(unmodeled.length ? [`${unmodeled.length} unmodeled on supplies or pins (${shown}${more})`] : []),
  ];
  return `${bits.join(', ')}.${warning ? ` Warning: ${warning}` : ''}`;
}
