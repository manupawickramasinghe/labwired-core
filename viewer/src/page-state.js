// What the page shows now, as plain data: for agents and for tests. The names are those of STATE in agent-api.js.

const LEVEL = { bad: 'error', warning: 'warning', info: 'info' };

/** A flag of the result: at is { net, part, mm }, as far as it is known */
const flag = (found) => found && { value: found.value, place: [found.at.part, found.at.net].filter(Boolean).join(', ') || (found.at.mm ? `${found.at.mm.join(', ')} mm from the middle` : 'not known') };

/** What the meters and the probe read. Without a value: why */
function readingsOf({ instruments, probe }) {
  const why = instruments.waves ? {} : { why: 'Run the program to measure.' };
  const lead = probe.state();
  const at = lead.red && `${lead.red.net}, ${lead.red.at}${lead.black ? ` to ${lead.black.net}, ${lead.black.at}` : ''}`;
  const probed = { at, ...(lead.note ? { why: lead.note } : why) };
  return [
    ...instruments.state().map(({ name, at: place, unit, value, min, max, average }, i) => ({ name, at: place, value, unit, mode: instruments.meters[i].mode, min, max, average, ...(value === null ? why : {}) })),
    ...(!lead.on || !lead.red ? [] : [
      { name: 'Probe', value: lead.dc, unit: 'V', mode: 'dc', ...probed }, { name: 'Probe AC', value: lead.ac, unit: 'V', mode: 'ac', ...probed },
      { name: 'Probe current', value: lead.amps, unit: 'A', mode: 'rms', ...probed }, { name: 'Probe current density', value: lead.density, unit: 'A/mm²', mode: 'rms', ...probed },
    ]),
  ];
}

/** bench: from main.js, or undefined on the start page */
export function pageState(bench) {
  if (!bench) return { project: null, simulation: { state: 'idle', chip_ms: 0 }, selection: null, result: { id: 'none' }, readings: [], serial: { text: '' }, messages: [] };
  const { program, selection: { current }, about } = bench;
  const { result: id, title, unit, low, high, highest, lowest, note } = bench.results.state();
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
    result: id === 'none' ? { id } : { id, title, unit, range: low === null ? null : { min: low, max: high }, highest: flag(highest), lowest: flag(lowest), note },
    readings: program.circuit ? readingsOf(bench) : [],
    serial: { text: about.serial },
    messages: about.messages.map(({ level, text, ref, about: word }) => ({ level: LEVEL[level], text: ref ?? word ? `${ref ?? word}: ${text}` : text })),
  };
}
