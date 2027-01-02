// Tests for boardscan PDN check (scan/pdn.js) — honest notChecked behavior and real fault/warning detection.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pdnChecks } from '../pdn.js';

const boardWith = ({ stackup = '', footprints = '', sizeMm = [50, 40] } = {}) => {
  const [w, h] = sizeMm;
  return `(kicad_pcb (version 20240108) (generator pcbnew)
    (general (thickness 1.6))
    (layers
      (0 "F.Cu" signal)
      (31 "B.Cu" signal)
      (44 "Edge.Cuts" user)
    )
    (setup
      ${stackup}
    )
    (gr_rect (start 0 0) (end ${w} ${h}) (stroke (width 0.1)) (fill none) (layer "Edge.Cuts"))
    ${footprints}
  )`;
};

const capFootprint = (ref, value, fp, netA, netB, [x, y] = [10, 10]) => `
  (footprint "${fp}" (layer "F.Cu") (at ${x} ${y})
    (property "Reference" "${ref}")
    (property "Value" "${value}")
    (pad "1" smd rect (at -0.8 0) (size 0.8 0.8) (layers "F.Cu") (net 1 "${netA}"))
    (pad "2" smd rect (at 0.8 0) (size 0.8 0.8) (layers "F.Cu") (net 2 "${netB}"))
  )`;

const STATED_STACKUP = `(stackup
  (layer "F.Cu" (type "copper") (thickness 0.035))
  (layer "dielectric 1" (type "core") (thickness 0.2) (material "FR4") (epsilon_r 4.4) (loss_tangent 0.02))
  (layer "B.Cu" (type "copper") (thickness 0.035))
)`;

test('reports notChecked when stackup dielectric thickness or permittivity is missing', () => {
  const pcb = boardWith({
    footprints: capFootprint('C1', '100nF', 'Capacitor_SMD:C_0603_1608Metric', '+3V3', 'GND'),
  });
  const res = pdnChecks(pcb);
  assert.equal(res.findings.length, 0);
  assert.equal(res.pdn.length, 0);
  assert.equal(res.notChecked.length, 1);
  assert.equal(res.notChecked[0].check, 'pdn');
  assert.match(res.notChecked[0].why, /stackup|dielectric/i);
});

test('reports notChecked when no decoupling capacitors are present', () => {
  const pcb = boardWith({ stackup: STATED_STACKUP });
  const res = pdnChecks(pcb);
  assert.equal(res.findings.length, 0);
  assert.equal(res.pdn.length, 0);
  assert.equal(res.notChecked.length, 1);
  assert.equal(res.notChecked[0].check, 'pdn');
  assert.match(res.notChecked[0].why, /decoupling capacitor/i);
});

test('analyzes rail PDN and flags target impedance failure when target_z_ohm is violated', () => {
  const pcb = boardWith({
    stackup: STATED_STACKUP,
    footprints: [
      capFootprint('C1', '10uF', 'Capacitor_SMD:C_0805_2012Metric', '+3V3', 'GND', [10, 10]),
      capFootprint('C2', '100nF', 'Capacitor_SMD:C_0402_1005Metric', '+3V3', 'GND', [15, 10]),
    ].join('\n'),
  });
  const res = pdnChecks(pcb, { target_z_ohm: 0.05 });
  assert.equal(res.notChecked.length, 0);
  assert.equal(res.pdn.length, 1);
  assert.equal(res.pdn[0].rail, '+3V3');
  assert.equal(res.pdn[0].caps.length, 2);
  assert.ok(res.findings.some((f) => f.rule === 'pdn/target-impedance' && f.result === 'fail'));
  assert.ok(res.assumptions.length >= 1);
});

test('accepts stackup fallback from boardscan settings when PCB omits dielectric info', () => {
  const pcb = boardWith({
    footprints: capFootprint('C1', '100nF', 'Capacitor_SMD:C_0603_1608Metric', '+3V3', 'GND'),
  });
  const res = pdnChecks(pcb, {
    stackup: { source: 'fab spec', gaps_mm: [0.2], er: [4.4], loss: [0.02] },
  });
  assert.equal(res.notChecked.length, 0);
  assert.equal(res.pdn.length, 1);
  assert.match(res.assumptions[0], /fab spec/);
});
