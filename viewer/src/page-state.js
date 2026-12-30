// What the page shows now, as plain data: for agents and for tests. The names are those of STATE in agent-api.js.
import { RESULTS } from './result-choice.js';
import { reading } from './waves.js';

const LEVEL = { bad: 'error', warning: 'warning', info: 'info' };

/** bench: from main.js, or undefined on the start page */
export function pageState(bench) {
  if (!bench) return { project: null, simulation: { state: 'idle', chip_ms: 0 }, selection: null, result: { id: 'none' }, readings: [], serial: { text: '' }, messages: [] };
  const { program, selection: { current }, results, instruments, about } = bench;
  const { waves } = instruments;
  const { title } = RESULTS.find((r) => r.name === results.current);
  return {
    project: {
      title: program.title,
      kind: !program.files ? 'example' : program.copper ? 'board' : 'circuit',
      chip: bench.chip,
      files: Object.values(program.files ?? {}).filter(Boolean).map((f) => f.name),
      not_simulated: (program.left ?? []).map(({ ref, why }) => ({ ref, why })),
    },
    simulation: { state: bench.state, chip_ms: about.seconds * 1000, speed: about.pace, supply_volts: about.supplyVolts ?? null, error: about.error ?? null },
    selection: current && { kind: current.kind, name: current.id },
    result: { id: results.current, ...(results.current === 'none' ? {} : { title }) },
    readings: !program.circuit ? [] : instruments.meters.map((meter) => ({
      name: meter.output.getAttribute('aria-label').replace(/ reading$/, ''),
      value: waves?.samples.length ? reading(waves, meter, program.circuit.hz) : null,
      unit: meter.unit,
      mode: meter.mode,
      ...(waves ? {} : { why: 'Run the program to measure.' }),
    })),
    serial: { text: about.serial },
    messages: about.messages.map(({ level, text, ref, about: word }) => ({ level: LEVEL[level], text: ref ?? word ? `${ref ?? word}: ${text}` : text })),
  };
}
