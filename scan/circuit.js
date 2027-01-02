// The rules for the circuit that this project already has (viewer/mcp/problems.js), without running the board.
import { existsSync, readFileSync } from 'node:fs';
import { findProblems } from '../viewer/mcp/problems.js';
import { Session } from '../viewer/mcp/session.js';
import { NO_CHIP } from '../viewer/src/chips.js';

const ENGINE = new URL('../viewer/public/engine/', import.meta.url);
const SEVERITY = { error: ['fail', 'high'], warning: ['warning', 'medium'], advice: ['warning', 'low'] };
const nameOf = (check) => `circuit/${check.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

/** The simulator, or null if it is not here */
export async function engine() {
  if (!existsSync(new URL('labwired_wasm_bg.wasm', ENGINE))) return null;
  const { WasmSimulator, initSync } = await import(new URL('labwired_wasm.js', ENGINE));
  initSync({ module: readFileSync(new URL('labwired_wasm_bg.wasm', ENGINE)) });
  return WasmSimulator;
}

/** board: path of a .kicad_pcb. firmware: path or undefined -> { findings, notChecked, assumptions } as in kicad.js */
export async function circuitChecks(board, firmware) {
  const none = (why) => ({ findings: [], notChecked: [{ check: 'circuit', why, important: true }], assumptions: [] });
  const WasmSimulator = await engine();
  if (!WasmSimulator) return none('the simulator is not built yet. Run "npm run fetch-engine" in the folder viewer');
  let project;
  let session;
  try {
    session = new Session(WasmSimulator, '/'); // the person named these files, so they may be anywhere
    session.open({ board, firmware });
    project = session.project;
  } catch (error) {
    return none(error.message);
  } finally {
    session?.machine?.free();
  }
  const { findings, checks } = findProblems(project);
  const missing = project.left.filter((l) => l.fitted && !/^connector/.test(l.why));
  const said = findings.map((f) => f.says);
  const inside = project.notes.filter((n) => !/^No firmware was given|^Nothing in this circuit feeds/.test(n) && !said.some((s) => n.startsWith(s)));
  return {
    findings: findings.map((f) => {
      const [result, severity] = SEVERITY[f.severity];
      const [, first, rest] = /^(.*?[^.]\.)(?: (.*))?$/s.exec(f.says) ?? [null, f.says];
      return {
        rule: `circuit/${f.problem}`, result, severity, parts: f.refs, nets: f.net ? [f.net] : [], found: first, limit: null, why: rest || f.rests_on,
        fix: /open the project again/.test(f.do) ? 'Connect it to a supply, or make sure that a connector feeds it.' : f.do, basis: f.rests_on, image: null, count: 1,
        places: f.refs.map((ref) => project.parts.find((p) => p.ref === ref)).filter(Boolean).map((p) => ({ x_mm: p.at[0], y_mm: p.at[1], what: `${p.ref} ${p.value}`, ref: p.ref })),
      };
    }),
    notChecked: [
      ...(project.read.chip === NO_CHIP ? [{ check: 'circuit/firmware', why: project.summary?.whyNoProgram ?? 'no runnable chip on this board, so firmware and MCU pin rules were not checked', important: true }] : []),
      ...checks.flatMap((c) => c.not_checked.map((why) => ({ check: nameOf(c.check), why, important: false }))),
      ...(missing.length ? [{ check: 'circuit/parts', why: `${missing.length} fitted ${missing.length > 1 ? 'parts have' : 'part has'} no model, so what ${missing.length > 1 ? 'they do' : 'it does'} is not known: ${missing.map((l) => `${l.ref} ${l.value}`).join(', ')}`, important: false }] : []),
    ],
    assumptions: inside,
  };
}
