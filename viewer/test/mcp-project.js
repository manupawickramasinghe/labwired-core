// A project as the MCP server opens it, but with an engine that only pretends: no chip runs, and every wave is 0 V.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session } from '../mcp/session.js';

export class NoEngine {
  static new_from_config(system) { return Object.assign(new NoEngine(), { waves: (JSON.parse(system).cosim_models?.[0]?.config.trace ?? []).map((name) => ({ name: `board.${name}` })) }); }
  watch_logic_signals(wires) { return wires.map(() => ({})); }
  analog_channels() { return this.waves; }
  supply_status() { return { routed: false }; }
  get_display() { return null; }
  set_cosim_signal() {}
  set_inputs() {}
  free() {}
}
/** A part: pads { 1: 'GND', 2: ['OUT', 'its name'] } */
export const part = (ref, value, pads, footprint = 'x', at = '0 0') => `(footprint "lib:${footprint}" (layer "F.Cu") (at ${at}) (property "Reference" "${ref}") (property "Value" "${value}")
  ${Object.entries(pads).map(([n, net], i) => `(pad "${n}" smd rect (at ${i * 2} 0) (size 1 1) (layers "F.Cu") ${[net].flat()[0] ? `(net "${[net].flat()[0]}")` : ''} ${Array.isArray(net) ? `(pinfunction "${net[1]}")` : ''})`).join(' ')})`;
export const board = (...parts) => `(kicad_pcb (version 20260206) (general (thickness 1.6)) (title_block (title "Test board")) (layers (0 "F.Cu" signal) (2 "B.Cu" signal)) (setup)
  (gr_rect (start -10 -10) (end 30 50) (layer "Edge.Cuts") (stroke (width 0.1))) ${parts.join('\n')})`;

/** files: { board or circuit: text }. -> a Session with that project open */
export function openPretended({ board: pcb, circuit }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'labwired-project-')));
  const [name, text] = pcb ? ['a.kicad_pcb', pcb] : ['a.cir', circuit];
  writeFileSync(join(root, name), text);
  try {
    const session = new Session(NoEngine, root);
    session.open({ [pcb ? 'board' : 'circuit']: name });
    return session;
  } finally {
    rmSync(root, { recursive: true });
  }
}
