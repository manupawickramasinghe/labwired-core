// Coupled electro-thermal feedback solver (F35): analytical verification, board-heat coupling, runaway detection, and MCP tool.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Session } from '../mcp/session.js';
import { toolsFor } from '../mcp/tools.js';
import { gridOf } from '../src/board-heat.js';
import { mistakes } from '../src/schema.js';
import {
  ALPHA_CU,
  ALPHA_MOSFET,
  BETA_DIODE_V_PER_K,
  copperResistance,
  diodeVf,
  mosfetRdsOn,
  solveThermalFeedback,
} from '../src/thermal-feedback.js';

const near = (actual, expected, tol, label = '') => {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} is not within ${tol} of ${expected}`);
};

const boardOf = (w, h) => {
  const box = ([x1, y1, x2, y2]) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
  return [
    { width: w, height: h, thickness: 1.6, middle: [100, 100], outline: box([-w / 2, -h / 2, w / 2, h / 2]), holes: [], drills: [] },
    { layers: [{ thickness: 0.035 }, { thickness: 0.035 }], nets: [{ name: 'GND', pads: [], tracks: [], vias: [], fills: [{ layer: 0, polygon: box([-w / 2, -h / 2, w / 2, h / 2]).map(([x, y]) => [x + 100, y + 100]) }] }] },
  ];
};

test('device temperature coefficient models match textbook values', () => {
  near(copperResistance(1.0, 125, 25), 1 + ALPHA_CU * 100, 1e-12, 'copper +100 K');
  near(mosfetRdsOn(0.01, 125, 25), 0.01 * (1 + ALPHA_MOSFET * 100), 1e-12, 'MOSFET +50% at +100 K');
  near(diodeVf(0.7, 75, 25), 0.7 + BETA_DIODE_V_PER_K * 50, 1e-12, 'diode -100 mV at +50 K');
  assert.equal(diodeVf(0.7, 500, 25), 0, 'diode Vf clamped at 0 V');
});

test('coupled copper feedback converges within < 0.05 C to exact analytical steady state', () => {
  // Exact closed form: T - T_amb = (R_th * P0) / (1 - alpha_Cu * R_th * P0)
  const rRef = 0.1;
  const amps = 10;
  const rTh = 5;
  const tAmb = 25;
  const p0 = amps * amps * rRef; // 10 W
  const expectedRise = (rTh * p0) / (1 - ALPHA_CU * rTh * p0);
  const expectedTemp = tAmb + expectedRise; // 87.22775 C

  const res = solveThermalFeedback({
    elements: [{ ref: 'TRACE', kind: 'copper', r_ref_ohm: rRef, amps, r_th_k_per_w: rTh }],
    ambient_c: tAmb,
    t_ref_c: tAmb,
    tolerance_c: 0.05,
  });

  assert.equal(res.converged, true);
  assert.equal(res.runaway, false);
  assert.ok(res.iterations.at(-1).max_delta_c < 0.05);
  // Error vs exact analytical steady state is well below 0.05 C
  near(res.elements[0].temperature_c, expectedTemp, 0.05, 'coupled copper T_steady');
  // Must be noticeably hotter than uncoupled (75 C)
  assert.ok(res.elements[0].temperature_c > tAmb + rTh * p0 + 10);
});

test('thermal runaway is detected for unstable copper and MOSFET feedback loops', () => {
  // Loop gain: alpha_Cu * R_th * P0 = 0.00393 * 3 * 100 = 1.179 > 1 -> immediate runaway
  const fastRunaway = solveThermalFeedback({
    elements: [{ ref: 'HOT_TRACE', kind: 'copper', r_ref_ohm: 1.0, amps: 10, r_th_k_per_w: 3 }],
    ambient_c: 25,
    max_temp_c: 300,
  });
  assert.equal(fastRunaway.converged, false);
  assert.equal(fastRunaway.runaway, true);
  assert.match(fastRunaway.reason, /runaway/i);
  assert.ok(fastRunaway.iterations.length >= 1);
  assert.ok(fastRunaway.iterations[0].temperatures.HOT_TRACE > 300);

  // Moderate loop gain (> 1, detected via growing delta even with high max_temp_c)
  const slowRunaway = solveThermalFeedback({
    elements: [{ ref: 'Q1', kind: 'mosfet', rds_ref_ohm: 0.05, amps: 15, r_th_k_per_w: 18.6 }], // 0.005 * 18.6 * 11.25 = 1.04625 > 1
    ambient_c: 25,
    max_temp_c: 5000,
    max_iterations: 40,
  });
  assert.equal(slowRunaway.converged, false);
  assert.equal(slowRunaway.runaway, true);
  assert.ok(slowRunaway.iterations.length >= 4);
  assert.ok(slowRunaway.iterations.at(-1).max_temp_c > slowRunaway.iterations[0].max_temp_c);
});

test('diode negative feedback, enclosure ambient rise, and heatsink cooling work together', () => {
  // Constant-current silicon diode: Vf drops with T, so final power is lower than at 25 C
  const diodeRes = solveThermalFeedback({
    elements: [{ ref: 'D1', kind: 'diode', vf_ref_v: 0.8, amps: 2.0, r_th_k_per_w: 40 }],
    ambient_c: 25,
  });
  assert.equal(diodeRes.converged, true);
  assert.ok(diodeRes.elements[0].vf_v < 0.8);
  assert.ok(diodeRes.elements[0].watts < 1.6);

  // Exact diode steady state: Vf = 0.8 - 0.002*(T - 25), T = 25 + 40 * 2 * Vf
  // => dT = 80*(0.8 - 0.002*dT) => dT*(1 + 0.16) = 64 => dT = 55.1724 C, T = 80.1724 C
  near(diodeRes.elements[0].temperature_c, 25 + 64 / 1.16, 0.05, 'diode analytical T_steady');

  // Enclosure ambient rise raises equilibrium temperature; heatsink lowers it
  const bare = solveThermalFeedback({
    elements: [{ ref: 'Q1', kind: 'mosfet', rds_ref_ohm: 0.02, amps: 8, r_th_k_per_w: 25 }],
    ambient_c: 25,
  });
  const enclosed = solveThermalFeedback({
    elements: [{ ref: 'Q1', kind: 'mosfet', rds_ref_ohm: 0.02, amps: 8, r_th_k_per_w: 25 }],
    ambient_c: 25,
    enclosure_r_th_k_per_w: 10,
  });
  const cooled = solveThermalFeedback({
    elements: [{ ref: 'Q1', kind: 'mosfet', rds_ref_ohm: 0.02, amps: 8, r_th_k_per_w: 25, heatsink_r_th_k_per_w: 10 }],
    ambient_c: 25,
    enclosure_r_th_k_per_w: 10,
  });
  assert.equal(enclosed.converged, true);
  assert.ok(enclosed.ambient_eff_c > 25);
  assert.ok(enclosed.max_temp_c > bare.max_temp_c);
  assert.ok(cooled.max_temp_c < enclosed.max_temp_c);
});

test('coupled 2D board-heat.js solver converges and heatsink cools the hotspot', () => {
  const grid = gridOf(...boardOf(50, 40));
  const bare = solveThermalFeedback({
    grid,
    h: 10,
    ambient_c: 25,
    elements: [{ ref: 'Q1', kind: 'mosfet', rds_ref_ohm: 0.05, amps: 5, box: [-5, -5, 5, 5] }],
  });
  const withHs = solveThermalFeedback({
    grid,
    h: 10,
    ambient_c: 25,
    elements: [{ ref: 'Q1', kind: 'mosfet', rds_ref_ohm: 0.05, amps: 5, box: [-5, -5, 5, 5], heatsink_r_th_k_per_w: 5 }],
  });
  assert.equal(bare.converged, true);
  assert.equal(withHs.converged, true);
  assert.ok(bare.warmer instanceof Float64Array);
  assert.ok(bare.board_max_c > 25 + 1.25 * 10);
  assert.ok(withHs.max_temp_c < bare.max_temp_c - 5, `heatsink should cool significantly: ${withHs.max_temp_c} vs ${bare.max_temp_c}`);
});

test('thermal_feedback MCP tool validates schemas and reports convergence or runaway', async () => {
  const closed = Object.create(Session.prototype);
  const tool = toolsFor(closed).find((t) => t.name === 'thermal_feedback');
  assert.ok(tool);

  const ok = await tool.handler({
    elements: [{ ref: 'TRACE', kind: 'copper', r_ref_ohm: 0.1, amps: 10, r_th_k_per_w: 5 }],
    ambient_c: 25,
  });
  assert.deepEqual(mistakes(tool.outputSchema, ok.structuredContent), []);
  assert.equal(ok.structuredContent.converged, true);
  assert.equal(ok.structuredContent.runaway, false);
  near(ok.structuredContent.max_temp_c, 87.228, 0.05);

  const bad = await tool.handler({
    elements: [{ ref: 'TRACE', kind: 'copper', r_ref_ohm: 1.0, amps: 10, r_th_k_per_w: 3 }],
    ambient_c: 25,
  });
  assert.deepEqual(mistakes(tool.outputSchema, bad.structuredContent), []);
  assert.equal(bad.structuredContent.runaway, true);
  assert.match(bad.text, /RUNAWAY/i);
});
