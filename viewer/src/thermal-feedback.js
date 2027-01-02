// Coupled electro-thermal fixed-point feedback solver (F35).
// Reuses viewer/src/board-heat.js for 2D board thermal spreading when a grid is supplied,
// or solves a lumped thermal resistance network otherwise.
// Updates:
//   - Copper resistance: R(T) = R_ref * (1 + alpha_Cu * (T - T_ref)), alpha_Cu = 0.00393 / K
//   - MOSFET Rds(on)(T): Rds(T) = Rds_ref * (1 + alpha_mosfet * (T - T_ref)), +0.5% / K
//   - Diode Vf(T):       Vf(T)  = max(0, Vf_ref + beta_diode * (T - T_ref)), -2 mV / K
//   - Optional enclosure ambient rise (constant °C or enclosure R_th * P_total)
//   - Optional per-element heatsink thermal resistance R_th
// Converges when max |T_new - T_prev| < tolerance_c (default 0.05 °C), or flags thermal runaway.
import { bodiesOn, powerOn, spread, warmest } from './board-heat.js';

export const ALPHA_CU = 0.00393; // 1/K, copper temperature coefficient of resistance
export const ALPHA_MOSFET = 0.005; // +0.5%/K for MOSFET Rds(on)(T)
export const BETA_DIODE_V_PER_K = -0.002; // -2 mV/K for silicon diode Vf(T)
export const DEFAULT_T_REF_C = 25;
export const DEFAULT_TOLERANCE_C = 0.05;
export const DEFAULT_MAX_ITERATIONS = 50;
export const DEFAULT_MAX_TEMP_C = 300;
export const DEFAULT_CONVECTION_H = 10; // W/(m² K), still air

/** Copper resistance at temperature temp_c. */
export function copperResistance(rRefOhm, tempC, tRefC = DEFAULT_T_REF_C, alpha = ALPHA_CU) {
  return rRefOhm * Math.max(0.01, 1 + alpha * (tempC - tRefC));
}

/** MOSFET on-resistance Rds(on) at temperature temp_c. */
export function mosfetRdsOn(rdsRefOhm, tempC, tRefC = DEFAULT_T_REF_C, alpha = ALPHA_MOSFET) {
  return rdsRefOhm * Math.max(0.01, 1 + alpha * (tempC - tRefC));
}

/** Diode forward voltage Vf at temperature temp_c. */
export function diodeVf(vfRefV, tempC, tRefC = DEFAULT_T_REF_C, beta = BETA_DIODE_V_PER_K) {
  return Math.max(0, vfRefV + beta * (tempC - tRefC));
}

/** Effective thermal resistance (K/W) from element to internal ambient, including optional heatsink. */
function effectiveRth(el) {
  const base = Number.isFinite(el.r_th_k_per_w) && el.r_th_k_per_w >= 0 ? el.r_th_k_per_w : null;
  const hs = Number.isFinite(el.heatsink_r_th_k_per_w) && el.heatsink_r_th_k_per_w >= 0 ? el.heatsink_r_th_k_per_w : null;
  const jc = Number.isFinite(el.r_th_jc_k_per_w) && el.r_th_jc_k_per_w >= 0 ? el.r_th_jc_k_per_w : null;
  if (jc !== null && hs !== null) return jc + hs;
  if (base !== null && hs !== null) {
    return base + hs > 0 ? (base * hs) / (base + hs) : 0;
  }
  return hs ?? base ?? 0;
}

/** Evaluate element power dissipation (W) and updated temperature-dependent parameter at tempC. */
function evaluateElement(el, tempC, tRefC) {
  const kind = el.kind ?? 'fixed';
  if (kind === 'copper') {
    const alpha = Number.isFinite(el.alpha) ? el.alpha : ALPHA_CU;
    const r = copperResistance(Number(el.r_ref_ohm), tempC, tRefC, alpha);
    const watts = Number.isFinite(el.amps)
      ? el.amps * el.amps * r
      : Number.isFinite(el.volts)
        ? (el.volts * el.volts) / r
        : Number(el.watts ?? 0);
    return { watts: Math.max(0, watts), param: { r_ohm: r } };
  }
  if (kind === 'mosfet') {
    const alpha = Number.isFinite(el.alpha) ? el.alpha : ALPHA_MOSFET;
    const rds = mosfetRdsOn(Number(el.rds_ref_ohm), tempC, tRefC, alpha);
    const sw = Number.isFinite(el.switching_w) ? el.switching_w : 0;
    const cond = Number.isFinite(el.amps)
      ? el.amps * el.amps * rds
      : Number.isFinite(el.volts)
        ? (el.volts * el.volts) / rds
        : Number(el.watts ?? 0);
    return { watts: Math.max(0, cond + sw), param: { rds_on_ohm: rds } };
  }
  if (kind === 'diode') {
    const beta = Number.isFinite(el.beta) ? el.beta : BETA_DIODE_V_PER_K;
    const vf = diodeVf(Number(el.vf_ref_v), tempC, tRefC, beta);
    if (Number.isFinite(el.volts) && Number.isFinite(el.r_series_ohm) && el.r_series_ohm > 0) {
      const i = Math.max(0, (el.volts - vf) / el.r_series_ohm);
      return { watts: i * vf, param: { vf_v: vf, amps: i } };
    }
    const i = Number.isFinite(el.amps) ? Math.max(0, el.amps) : 0;
    const rDyn = Number.isFinite(el.r_dyn_ohm) && el.r_dyn_ohm > 0 ? el.r_dyn_ohm : 0;
    return { watts: i * vf + i * i * rDyn, param: { vf_v: vf } };
  }
  return { watts: Math.max(0, Number(el.watts ?? 0)), param: {} };
}

/** Cells in grid inside box [x1, y1, x2, y2], mirroring board-heat.js convention. */
function cellsForBox(grid, [x1, y1, x2, y2]) {
  const { size, columns, rows, from, on } = grid;
  const clamp = (v, k, most) => Math.min(most - 1, Math.max(0, Math.floor((v - from[k]) / size)));
  const [c1, c2] = [clamp(x1, 0, columns), clamp(x2 - 1e-9, 0, columns)];
  const [r1, r2] = [clamp(y1, 1, rows), clamp(y2 - 1e-9, 1, rows)];
  const found = [];
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      if (on[r * columns + c]) found.push(r * columns + c);
    }
  }
  if (found.length) return found;
  let [best, away] = [-1, Infinity];
  on.forEach((is, i) => {
    const d = Math.hypot((i % columns) - (c1 + c2) / 2, Math.floor(i / columns) - (r1 + r2) / 2);
    if (is && d < away) [best, away] = [i, d];
  });
  return best === -1 ? [] : [best];
}

/** Augment board-heat.js bodies with per-element heatsink conductances to ambient. */
function buildBodies(grid, parts, elements, h) {
  const base = parts?.length
    ? bodiesOn(grid, parts, h)
    : { shares: new Map(), cools: new Float64Array(grid.on.length) };
  for (const el of elements) {
    if (!el.box || !(Number.isFinite(el.heatsink_r_th_k_per_w) && el.heatsink_r_th_k_per_w > 0)) continue;
    const cells = cellsForBox(grid, el.box);
    if (!cells.length) continue;
    const gHs = 1 / el.heatsink_r_th_k_per_w;
    for (const i of cells) base.cools[i] += gHs / cells.length;
  }
  return base;
}

/**
 * Run coupled electro-thermal fixed-point iteration.
 *
 * Options:
 * - elements: [{ ref, kind: 'copper'|'mosfet'|'diode'|'fixed', box?, ... }]
 * - ambient_c: external ambient temperature °C (default 25)
 * - t_ref_c: reference temperature for electrical specs °C (default 25)
 * - enclosure_rise_c: constant ambient rise inside enclosure °C (default 0)
 * - enclosure_r_th_k_per_w: enclosure thermal resistance K/W (adds P_total * R_th to ambient) (default 0)
 * - tolerance_c: convergence threshold max |T_new - T_prev| °C (default 0.05)
 * - max_iterations: iteration cap (default 50)
 * - max_temp_c: thermal runaway cutoff °C (default 300)
 * - grid: optional 2D board grid from board-heat.js gridOf()
 * - h: convection W/(m² K) for 2D board solver (default 10)
 * - parts: optional tall parts list for bodiesOn() in 2D board solver
 */
export function solveThermalFeedback({
  elements = [],
  ambient_c = DEFAULT_T_REF_C,
  t_ref_c = DEFAULT_T_REF_C,
  enclosure_rise_c = 0,
  enclosure_r_th_k_per_w = 0,
  tolerance_c = DEFAULT_TOLERANCE_C,
  max_iterations = DEFAULT_MAX_ITERATIONS,
  max_temp_c = DEFAULT_MAX_TEMP_C,
  grid = null,
  h = DEFAULT_CONVECTION_H,
  parts = [],
} = {}) {
  if (!Array.isArray(elements) || !elements.length) {
    throw new Error('thermal feedback requires a non-empty elements array.');
  }
  const normalized = elements.map((el, i) => ({
    ...el,
    ref: el.ref || `E${i + 1}`,
    kind: el.kind ?? 'fixed',
  }));
  for (const el of normalized) {
    if (el.kind === 'copper' && !(Number.isFinite(el.r_ref_ohm) && el.r_ref_ohm > 0)) {
      throw new Error(`copper element ${el.ref} requires positive r_ref_ohm.`);
    }
    if (el.kind === 'mosfet' && !(Number.isFinite(el.rds_ref_ohm) && el.rds_ref_ohm > 0)) {
      throw new Error(`mosfet element ${el.ref} requires positive rds_ref_ohm.`);
    }
    if (el.kind === 'diode' && !(Number.isFinite(el.vf_ref_v) && el.vf_ref_v >= 0)) {
      throw new Error(`diode element ${el.ref} requires non-negative vf_ref_v.`);
    }
  }

  const bodies = grid ? buildBodies(grid, parts, normalized, h) : null;
  const elementCells = grid
    ? normalized.map((el) => (el.box ? cellsForBox(grid, el.box) : null))
    : null;

  const baseAmb = ambient_c + enclosure_rise_c;
  const temps = new Float64Array(normalized.length).fill(baseAmb);
  let prevField = null;
  let lastWarmer = null;
  const history = [];
  let growingStreak = 0;
  let prevMaxDelta = Infinity;
  let converged = false;
  let runaway = false;
  let reason = null;

  for (let iter = 1; iter <= max_iterations; iter++) {
    const evals = normalized.map((el, i) => evaluateElement(el, temps[i], t_ref_c));
    const totalWatts = evals.reduce((sum, e) => sum + e.watts, 0);
    const ambientEffC = baseAmb + totalWatts * enclosure_r_th_k_per_w;

    const nextTemps = new Float64Array(normalized.length);
    let boardMaxC = null;

    if (grid) {
      const boardSources = normalized
        .map((el, i) => (el.box && evals[i].watts > 0 ? { ref: el.ref, box: el.box, watts: evals[i].watts } : null))
        .filter(Boolean);
      const power = powerOn(grid, boardSources, bodies);
      const warmer = spread(grid, power, h, prevField, bodies);
      prevField = warmer;
      lastWarmer = warmer;
      boardMaxC = ambientEffC + warmest(grid, warmer).warmer;

      for (let i = 0; i < normalized.length; i++) {
        const cells = elementCells[i];
        if (cells?.length) {
          let sumT = 0;
          for (const idx of cells) sumT += warmer[idx];
          const boardRise = sumT / cells.length;
          const jcRise = Number.isFinite(normalized[i].r_th_jc_k_per_w) ? evals[i].watts * normalized[i].r_th_jc_k_per_w : 0;
          nextTemps[i] = ambientEffC + boardRise + jcRise;
        } else {
          nextTemps[i] = ambientEffC + evals[i].watts * effectiveRth(normalized[i]);
        }
      }
    } else {
      for (let i = 0; i < normalized.length; i++) {
        nextTemps[i] = ambientEffC + evals[i].watts * effectiveRth(normalized[i]);
      }
    }

    let maxDelta = 0;
    let maxTemp = -Infinity;
    const tempMap = {};
    const powerMap = {};
    const paramMap = {};
    for (let i = 0; i < normalized.length; i++) {
      const d = Math.abs(nextTemps[i] - temps[i]);
      if (d > maxDelta) maxDelta = d;
      if (nextTemps[i] > maxTemp) maxTemp = nextTemps[i];
      tempMap[normalized[i].ref] = nextTemps[i];
      powerMap[normalized[i].ref] = evals[i].watts;
      paramMap[normalized[i].ref] = evals[i].param;
    }

    history.push({
      iteration: iter,
      ambient_eff_c: ambientEffC,
      total_watts: totalWatts,
      max_delta_c: maxDelta,
      max_temp_c: maxTemp,
      temperatures: tempMap,
      powers: powerMap,
      ...(boardMaxC !== null ? { board_max_c: boardMaxC } : {}),
    });

    if (!Number.isFinite(maxTemp) || !Number.isFinite(totalWatts) || maxTemp > max_temp_c) {
      runaway = true;
      reason = `thermal runaway: temperature exceeded ${max_temp_c} °C (reached ${Number.isFinite(maxTemp) ? maxTemp.toFixed(1) : 'non-finite'} °C at iteration ${iter})`;
      for (let i = 0; i < normalized.length; i++) temps[i] = nextTemps[i];
      break;
    }

    if (maxDelta < tolerance_c) {
      converged = true;
      for (let i = 0; i < normalized.length; i++) temps[i] = nextTemps[i];
      break;
    }

    if (iter >= 2 && maxDelta >= prevMaxDelta * 0.999 && maxDelta > tolerance_c * 2) {
      growingStreak++;
    } else {
      growingStreak = 0;
    }
    prevMaxDelta = maxDelta;
    for (let i = 0; i < normalized.length; i++) temps[i] = nextTemps[i];

    if (growingStreak >= 4) {
      runaway = true;
      reason = `thermal runaway: temperature step kept growing for ${growingStreak} consecutive iterations (last delta ${maxDelta.toFixed(2)} °C)`;
      break;
    }
  }

  if (!converged && !runaway) {
    const first = history[0]?.max_temp_c ?? baseAmb;
    const last = history.at(-1)?.max_temp_c ?? baseAmb;
    const prev = history.at(-2)?.max_temp_c ?? first;
    if (last > prev && last - first > 1) {
      runaway = true;
      reason = `thermal runaway: temperatures did not converge within ${max_iterations} iterations and are still rising (${last.toFixed(1)} °C)`;
    } else {
      reason = `did not converge within ${max_iterations} iterations (last delta ${history.at(-1).max_delta_c.toFixed(3)} °C)`;
    }
  }

  const final = history.at(-1);
  const elementsOut = normalized.map((el, i) => ({
    ref: el.ref,
    kind: el.kind,
    temperature_c: temps[i],
    watts: final.powers[el.ref],
    ...evaluateElement(el, temps[i], t_ref_c).param,
  }));

  return {
    converged,
    runaway,
    reason,
    iterations_count: history.length,
    ambient_eff_c: final.ambient_eff_c,
    total_watts: final.total_watts,
    max_temp_c: final.max_temp_c,
    ...(final.board_max_c !== undefined ? { board_max_c: final.board_max_c } : {}),
    elements: elementsOut,
    iterations: history,
    ...(lastWarmer ? { warmer: lastWarmer } : {}),
  };
}
