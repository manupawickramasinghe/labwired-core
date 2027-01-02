// PDN supply impedance analyzer (F45): textbook formulas, anti-resonance, cap-removal sensitivity, and MCP tool.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Session } from '../mcp/session.js';
import { toolsFor } from '../mcp/tools.js';
import {
  EPS0,
  MU0,
  PACKAGE_PARASITICS,
  analyzePdn,
  inferPackage,
  planeModel,
  resolveCap,
  viaInductance,
} from '../src/pdn.js';
import { mistakes } from '../src/schema.js';

const nearRel = (actual, expected, relTol, label = '') => {
  const err = Math.abs(actual - expected) / Math.max(1e-30, Math.abs(expected));
  assert.ok(err <= relTol, `${label}: ${actual} differs from ${expected} by ${(err * 100).toFixed(3)}% (> ${(relTol * 100).toFixed(2)}%)`);
};

test('parallel-plate plane capacitance and SRF match textbook formulas', () => {
  // 100 mm x 100 mm = 10000 mm² = 0.01 m², d = 0.1 mm = 1e-4 m, er = 4.4
  const expectedC = (EPS0 * 4.4 * 0.01) / 1e-4; // 3.89584 nF
  const expectedL = MU0 * 1e-4; // 0.12566 nH (square sheet)
  const expectedSrf = 1 / (2 * Math.PI * Math.sqrt(expectedL * expectedC)); // ~227.4 MHz
  const plane = planeModel({ area_mm2: 10_000, separation_mm: 0.1, er: 4.4, loss_tangent: 0 });
  nearRel(plane.c_f, expectedC, 1e-12, 'C_plane');
  nearRel(plane.l_h, expectedL, 1e-12, 'L_plane');
  nearRel(plane.srf_hz, expectedSrf, 1e-12, 'SRF_plane');
});

test('capacitor SRF and package-derived ESL/ESR including mounting via inductance', () => {
  assert.equal(inferPackage('Capacitor_SMD:C_0402_1005Metric'), '0402');
  assert.equal(inferPackage('C_0603_1608Metric'), '0603');
  assert.equal(inferPackage('C_0805_2012Metric'), '0805');
  assert.equal(inferPackage('C_1206_3216Metric'), '1206');
  assert.equal(inferPackage('CP_Elec_6.3x5.4'), 'electrolytic');
  assert.equal(inferPackage('Custom_Unknown'), null);

  // 100 nF 0603 without vias: SRF = 1 / (2*pi*sqrt(0.6 nH * 100 nF)) = 20.547 MHz
  const c0603 = resolveCap({ ref: 'C1', value_f: 100e-9, package: '0603' });
  const expectedSrf = 1 / (2 * Math.PI * Math.sqrt(PACKAGE_PARASITICS['0603'].esl_h * 100e-9));
  nearRel(c0603.srf_hz, expectedSrf, 1e-12, '0603 SRF');
  assert.equal(c0603.esr_ohm, PACKAGE_PARASITICS['0603'].esr_ohm);

  // Adding a 1.6 mm via pair (2 vias, 0.3 mm drill) lowers SRF noticeably
  const lVia = viaInductance({ length_mm: 1.6, drill_mm: 0.3 });
  assert.ok(lVia > 1.0e-9 && lVia < 1.6e-9, `unexpected single via inductance: ${lVia}`);
  const cWithVias = resolveCap({ ref: 'C1', value_f: 100e-9, package: '0603', via_length_mm: 1.6, via_drill_mm: 0.3, via_count: 2 });
  nearRel(cWithVias.mount_l_h, 2 * lVia, 1e-12, 'mount_l_h');
  assert.ok(cWithVias.srf_hz < c0603.srf_hz, 'via inductance must lower SRF');

  // Sweep hits ESR minimum at SRF for a lone capacitor (no plane, no regulator)
  const lone = analyzePdn({
    caps: [{ ref: 'C1', value_f: 100e-9, package: '0603' }],
    plane: null,
    regulator: null,
    f_min_hz: 10e3,
    f_max_hz: 500e6,
    points_per_decade: 80,
  });
  const minPt = lone.sweep.reduce((a, b) => (b.mag < a.mag ? b : a));
  nearRel(minPt.hz, expectedSrf, 0.04, 'sweep minimum at SRF');
  nearRel(minPt.mag, PACKAGE_PARASITICS['0603'].esr_ohm, 0.05, 'sweep minimum equals ESR');
});

test('multi-cap PDN shows anti-resonance peak and removing a cap shifts impedance predictably', () => {
  const res = analyzePdn({
    caps: [
      { ref: 'C_bulk', value_f: 10e-6, package: '1206', esr_ohm: 0.01 },
      { ref: 'C_mid', value_f: 100e-9, package: '0603', esr_ohm: 0.01 },
      { ref: 'C_hf', value_f: 10e-9, package: '0402', esr_ohm: 0.01 },
    ],
    plane: { area_mm2: 2500, separation_mm: 0.2, er: 4.4 },
    regulator: { r_out_ohm: 0.05, l_out_h: 1e-6 },
    delta_v: 0.15,
    delta_i: 1.5, // Z_target = 0.1 Ohm
    f_min_hz: 10e3,
    f_max_hz: 500e6,
    points_per_decade: 60,
  });

  nearRel(res.target_z_ohm, 0.1, 1e-12, 'Z_target = dV/dI');
  assert.ok(res.sweep[0].hz === 10e3 && res.sweep.at(-1).hz >= 499e6);
  assert.ok(res.anti_resonances.length >= 1, 'expected at least one anti-resonance peak between parallel caps');

  // Verify sensitivity ranking matches direct recomputation with top cap removed
  const top = res.sensitivity[0];
  assert.ok(top.worst_delta_ohm > 0, `expected removing ${top.ref} to raise impedance`);
  assert.equal(res.sensitivity.length, 3);
  assert.ok(res.sensitivity[0].worst_delta_ohm >= res.sensitivity[1].worst_delta_ohm);
  assert.ok(res.sensitivity[1].worst_delta_ohm >= res.sensitivity[2].worst_delta_ohm);

  const withoutTop = analyzePdn({
    caps: [
      { ref: 'C_bulk', value_f: 10e-6, package: '1206', esr_ohm: 0.01 },
      { ref: 'C_mid', value_f: 100e-9, package: '0603', esr_ohm: 0.01 },
      { ref: 'C_hf', value_f: 10e-9, package: '0402', esr_ohm: 0.01 },
    ].filter((c) => c.ref !== top.ref),
    plane: { area_mm2: 2500, separation_mm: 0.2, er: 4.4 },
    regulator: { r_out_ohm: 0.05, l_out_h: 1e-6 },
    delta_v: 0.15,
    delta_i: 1.5,
    f_min_hz: 10e3,
    f_max_hz: 500e6,
    points_per_decade: 60,
  });
  nearRel(withoutTop.max_z.mag, top.without_max_z_ohm, 1e-12, 'without_max_z_ohm');
  assert.ok(withoutTop.max_z.mag > res.max_z.mag || top.worst_delta_ohm > 0.05);
});

test('pdn_impedance MCP tool validates schemas and works without an open project', async () => {
  const closed = Object.create(Session.prototype);
  const tool = toolsFor(closed).find((t) => t.name === 'pdn_impedance');
  assert.ok(tool);
  const out = await tool.handler({
    caps: [{ ref: 'C1', value_f: 10e-6, package: '0805' }, { ref: 'C2', value_f: 100e-9, package: '0402' }],
    plane: { area_mm2: 2500, separation_mm: 0.2, er: 4.4 },
    delta_v: 0.15,
    delta_i: 1.0,
  });
  assert.deepEqual(mistakes(tool.outputSchema, out.structuredContent), []);
  assert.equal(out.structuredContent.ok, true);
  nearRel(out.structuredContent.target_z_ohm, 0.15, 1e-5);
  assert.match(out.text, /PDN max \|Z\|/);
});
