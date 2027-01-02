// MCP tools for PDN supply impedance (F45) and coupled thermal feedback (F35).
// Kept separate from tools.js to keep merge diffs minimal.
import { existsSync } from 'node:fs';
import { analyzePdn } from '../src/pdn.js';
import { solveThermalFeedback } from '../src/thermal-feedback.js';
import { readInside } from './session.js';

const SCAN_PDN = new URL('../../scan/pdn.js', import.meta.url); // absent in standalone viewer image
const LOOKS = { readOnlyHint: true, openWorldHint: false };

const text = (description, more) => ({ type: 'string', description, ...more });
const number = (description, limits) => ({ type: 'number', description, ...limits });
const whole = (description, limits) => ({ type: 'integer', description, ...limits });
const flag = (description) => ({ type: 'boolean', description });
const oneOf = (choices, description) => ({ type: 'string', enum: choices, description });
const orNull = (type, description) => ({ type: [type, 'null'], description });
const schema = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const answer = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const things = (properties, required) => ({ type: 'array', items: answer(properties, required) });
const WORDS = { type: 'array', items: { type: 'string' } };

const round = (v) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toPrecision(5)) : null);
const fmtHz = (hz) => (hz >= 1e6 ? `${round(hz / 1e6)} MHz` : hz >= 1e3 ? `${round(hz / 1e3)} kHz` : `${round(hz)} Hz`);
const say = (lines, structuredContent) => ({ text: lines.filter(Boolean).join('\n'), structuredContent });

/** Returns `[pdn_impedance, thermal_feedback]`. */
export const pdnThermalToolsFor = (session) => [
  {
    name: 'pdn_impedance',
    title: 'PDN supply impedance analysis',
    description: 'Compute complex power delivery network impedance Z_PDN(f) from 10 kHz to 500 MHz using decoupling capacitors (with package ESL/ESR and via inductance), parallel-plate plane capacitance/inductance, and regulator output impedance. Returns target impedance, anti-resonance peaks, and per-capacitor removal sensitivity ranking.',
    inputSchema: schema({
      board: text('Optional path to a .kicad_pcb file inside the allowed root folder (uses stackup and decoupling caps)'),
      caps: {
        type: 'array',
        description: 'Decoupling capacitors (when not using "board")',
        items: schema({
          ref: text('Part reference, such as C1'),
          value_f: number('Capacitance in Farads', { exclusiveMinimum: 0 }),
          package: text('Package size: 0402, 0603, 0805, 1206, or electrolytic'),
          esr_ohm: number('Optional ESR override in Ohms', { minimum: 0 }),
          esl_h: number('Optional ESL override in Henries', { minimum: 0 }),
          via_length_mm: number('Optional mounting via length in mm', { minimum: 0 }),
          via_drill_mm: number('Optional mounting via drill diameter in mm', { exclusiveMinimum: 0 }),
          via_count: whole('Number of mounting vias in series (default 2: power + ground)', { minimum: 1 }),
          count: whole('Number of identical caps in parallel (default 1)', { minimum: 1 }),
        }, ['value_f']),
      },
      plane: schema({
        area_mm2: number('Overlapping plane area in mm²', { exclusiveMinimum: 0 }),
        separation_mm: number('Dielectric separation in mm', { exclusiveMinimum: 0 }),
        er: number('Relative permittivity (e.g. 4.4 for FR-4)', { exclusiveMinimum: 0 }),
        loss_tangent: number('Dielectric loss tangent (default 0.02)', { minimum: 0 }),
        spreading_l_h: number('Optional plane spreading inductance in H', { minimum: 0 }),
      }, ['area_mm2', 'separation_mm', 'er']),
      regulator: schema({
        r_out_ohm: number('Regulator output resistance in Ohms', { minimum: 0 }),
        l_out_h: number('Regulator output inductance in Henries', { minimum: 0 }),
      }),
      target_z_ohm: number('Explicit target impedance in Ohms', { exclusiveMinimum: 0 }),
      delta_v: number('Allowed supply voltage droop in V (used with delta_i)', { exclusiveMinimum: 0 }),
      delta_i: number('Transient load current step in A (used with delta_v)', { exclusiveMinimum: 0 }),
      f_min_hz: number('Start frequency in Hz (default 10 kHz)', { exclusiveMinimum: 0 }),
      f_max_hz: number('Stop frequency in Hz (default 500 MHz)', { exclusiveMinimum: 0 }),
      points_per_decade: whole('Sweep resolution per decade (default 40)', { minimum: 4, maximum: 200 }),
    }),
    outputSchema: answer({
      ok: flag('true when analysis ran; false when required board data was missing'),
      target_z_ohm: orNull('number', 'Target impedance Z_target = dV/dI in Ohms'),
      passes_target: orNull('boolean', 'true if max |Z_PDN| <= target_z_ohm'),
      max_z: {
        type: ['object', 'null'],
        description: 'Worst-case impedance point across sweep',
        properties: { hz: number('Frequency in Hz'), mag: number('Magnitude in Ohms'), over_target: orNull('boolean', 'Exceeds target') },
      },
      plane: {
        type: ['object', 'null'],
        description: 'Parallel-plate plane model summary',
        properties: { c_f: number('Plane capacitance in F'), l_h: number('Plane spreading inductance in H'), srf_hz: orNull('number', 'Plane SRF in Hz') },
      },
      anti_resonances: things({ hz: number('Frequency in Hz'), mag: number('Peak Ohms'), prominence_ratio: number('Peak / neighbor minimum') }),
      sensitivity: things({
        ref: text('Capacitor reference'),
        srf_hz: orNull('number', 'Self-resonant frequency in Hz'),
        worst_delta_ohm: number('Largest impedance increase when removed (Ohms)'),
        worst_delta_hz: number('Frequency of largest increase (Hz)'),
        causes_target_violation: flag('Whether removal pushes max Z above target'),
      }),
      notes: WORDS,
    }, ['ok', 'target_z_ohm', 'passes_target', 'max_z', 'plane', 'anti_resonances', 'sensitivity', 'notes']),
    annotations: LOOKS,
    example: {
      caps: [{ ref: 'C1', value_f: 10e-6, package: '0805' }, { ref: 'C2', value_f: 100e-9, package: '0402' }],
      plane: { area_mm2: 2500, separation_mm: 0.2, er: 4.4 },
      delta_v: 0.15,
      delta_i: 1.0,
    },
    free: true,
    handler: async (args) => {
      let res;
      if (args.board !== undefined) {
        if (!existsSync(SCAN_PDN)) throw new Error('pdn_impedance: board file mode needs scan/pdn.js, which is not present here.');
        const pcb = readInside(session.root, args.board).toString('utf8');
        const { pdnChecks } = await import(SCAN_PDN);
        const checked = pdnChecks(pcb, {
          target_z_ohm: args.target_z_ohm,
          delta_v: args.delta_v,
          delta_i: args.delta_i,
          regulator: args.regulator,
        });
        if (!checked.pdn.length) {
          const why = checked.notChecked.map((n) => n.why).join('; ') || 'insufficient PDN data';
          return say([`pdn_impedance: NOT CHECKED (${why}).`], {
            ok: false, target_z_ohm: null, passes_target: null, max_z: null, plane: null, anti_resonances: [], sensitivity: [], notes: [why],
          });
        }
        res = checked.pdn[0];
      } else {
        res = analyzePdn(args);
      }
      const data = {
        ok: true,
        target_z_ohm: round(res.target_z_ohm),
        passes_target: res.passes_target,
        max_z: { hz: round(res.max_z.hz), mag: round(res.max_z.mag), over_target: res.max_z.over_target },
        plane: res.plane ? { c_f: round(res.plane.c_f), l_h: round(res.plane.l_h), srf_hz: round(res.plane.srf_hz) } : null,
        anti_resonances: res.anti_resonances.slice(0, 10).map((p) => ({
          hz: round(p.hz),
          mag: round(p.mag),
          prominence_ratio: round(p.prominence_ratio),
        })),
        sensitivity: res.sensitivity.map((s) => ({
          ref: s.ref,
          srf_hz: round(s.srf_hz),
          worst_delta_ohm: round(s.worst_delta_ohm),
          worst_delta_hz: round(s.worst_delta_hz),
          causes_target_violation: Boolean(s.causes_target_violation),
        })),
        notes: res.notes ?? [],
      };
      return say([
        `PDN max |Z|: ${round(res.max_z.mag)} ohm at ${fmtHz(res.max_z.hz)}${res.target_z_ohm !== null ? ` (target ${round(res.target_z_ohm)} ohm: ${res.passes_target ? 'within target' : 'EXCEEDS target'})` : ''}.`,
        res.plane && `Plane: C=${round(res.plane.c_f * 1e9)} nF, L=${round(res.plane.l_h * 1e9)} nH${res.plane.srf_hz ? `, SRF=${fmtHz(res.plane.srf_hz)}` : ''}.`,
        res.anti_resonances.length && `Anti-resonance peaks: ${res.anti_resonances.slice(0, 3).map((p) => `${round(p.mag)} ohm @ ${fmtHz(p.hz)}`).join(', ')}.`,
        res.sensitivity.length && `Most critical cap: ${res.sensitivity[0].ref} (removing adds +${round(res.sensitivity[0].worst_delta_ohm)} ohm at ${fmtHz(res.sensitivity[0].worst_delta_hz)}).`,
        ...res.notes,
      ], data);
    },
  },
  {
    name: 'thermal_feedback',
    title: 'Coupled electro-thermal feedback solver',
    description: 'Run coupled electro-thermal fixed-point iteration updating copper resistance (alpha_Cu = 0.00393/K), MOSFET Rds(on)(T) (+0.5%/K), and diode Vf(T) (-2 mV/K) with optional enclosure ambient rise and heatsink R_th. Converges within < 0.05 °C or reports thermal runaway with per-iteration temperatures.',
    inputSchema: schema({
      elements: {
        type: 'array',
        minItems: 1,
        description: 'Self-heating elements',
        items: schema({
          ref: text('Element name, such as Q1 or R_trace'),
          kind: oneOf(['copper', 'mosfet', 'diode', 'fixed'], 'Temperature-coupling model'),
          amps: number('RMS or DC current in A', { minimum: 0 }),
          volts: number('Optional constant voltage in V', { minimum: 0 }),
          watts: number('Static power in W (for fixed kind)', { minimum: 0 }),
          r_ref_ohm: number('Copper resistance at t_ref_c (Ohms)', { exclusiveMinimum: 0 }),
          rds_ref_ohm: number('MOSFET Rds(on) at t_ref_c (Ohms)', { exclusiveMinimum: 0 }),
          switching_w: number('Optional MOSFET switching loss in W', { minimum: 0 }),
          vf_ref_v: number('Diode forward voltage at t_ref_c (V)', { minimum: 0 }),
          r_series_ohm: number('Optional series resistance for constant-voltage diode mode (Ohms)', { exclusiveMinimum: 0 }),
          r_th_k_per_w: number('Thermal resistance to ambient in K/W', { minimum: 0 }),
          heatsink_r_th_k_per_w: number('Optional heatsink thermal resistance in K/W', { minimum: 0 }),
          r_th_jc_k_per_w: number('Optional junction-to-case R_th in K/W (series with heatsink)', { minimum: 0 }),
        }, ['ref', 'kind']),
      },
      ambient_c: number('External ambient temperature in °C (default 25)', { minimum: -55, maximum: 150 }),
      t_ref_c: number('Reference temperature for electrical parameters in °C (default 25)', { minimum: -55, maximum: 150 }),
      enclosure_rise_c: number('Optional fixed ambient rise inside enclosure in °C', { minimum: 0 }),
      enclosure_r_th_k_per_w: number('Optional enclosure thermal resistance in K/W', { minimum: 0 }),
      tolerance_c: number('Convergence threshold in °C (default 0.05)', { exclusiveMinimum: 0, maximum: 10 }),
      max_iterations: whole('Maximum iterations (default 50)', { minimum: 2, maximum: 500 }),
      max_temp_c: number('Thermal runaway cutoff in °C (default 300)', { minimum: 50, maximum: 2000 }),
    }, ['elements']),
    outputSchema: answer({
      converged: flag('true when max |delta T| < tolerance_c'),
      runaway: flag('true when thermal runaway was detected'),
      reason: orNull('string', 'Why solver stopped if not converged'),
      iterations_count: whole('Iterations performed'),
      ambient_eff_c: number('Effective ambient temperature including enclosure rise (°C)'),
      total_watts: number('Total dissipated power at final iteration (W)'),
      max_temp_c: number('Highest element temperature at final iteration (°C)'),
      elements: things({ ref: text('Element'), kind: text('Model'), temperature_c: number('Final °C'), watts: number('Final W') }),
      iterations: things({ iteration: whole('1-based index'), total_watts: number('Total W'), max_delta_c: number('Max |delta T| °C'), max_temp_c: number('Peak °C') }),
    }, ['converged', 'runaway', 'reason', 'iterations_count', 'ambient_eff_c', 'total_watts', 'max_temp_c', 'elements', 'iterations']),
    annotations: LOOKS,
    example: {
      elements: [{ ref: 'TRACE', kind: 'copper', r_ref_ohm: 0.1, amps: 10, r_th_k_per_w: 5 }],
      ambient_c: 25,
    },
    free: true,
    handler: (args) => {
      const res = solveThermalFeedback(args);
      const data = {
        converged: res.converged,
        runaway: res.runaway,
        reason: res.reason,
        iterations_count: res.iterations_count,
        ambient_eff_c: round(res.ambient_eff_c),
        total_watts: round(res.total_watts),
        max_temp_c: round(res.max_temp_c),
        elements: res.elements.map((e) => ({
          ref: e.ref,
          kind: e.kind,
          temperature_c: round(e.temperature_c),
          watts: round(e.watts),
        })),
        iterations: res.iterations.map((it) => ({
          iteration: it.iteration,
          total_watts: round(it.total_watts),
          max_delta_c: round(it.max_delta_c),
          max_temp_c: round(it.max_temp_c),
        })),
      };
      return say([
        res.runaway
          ? `THERMAL RUNAWAY after ${res.iterations_count} iterations: ${res.reason}.`
          : res.converged
            ? `Converged in ${res.iterations_count} iterations (peak ${round(res.max_temp_c)} °C, total ${round(res.total_watts)} W).`
            : `Not converged after ${res.iterations_count} iterations: ${res.reason}.`,
        ...res.elements.map((e) => `- ${e.ref} (${e.kind}): ${round(e.temperature_c)} °C, ${round(e.watts)} W`),
      ], data);
    },
  },
];
