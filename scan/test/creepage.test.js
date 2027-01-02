import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creepageChecks } from '../creepage.js';
import { resultOf, textOf } from '../result.js';

const EDGE = '(layer "Edge.Cuts") (stroke (width 0.1))';
const padAt = (ref, net, x, y, w = 2, h = 2, layers = '"F.Cu" "F.Mask"') =>
  `(footprint "x:P" (layer "F.Cu") (at ${x} ${y}) (property "Reference" "${ref}") (pad "1" smd rect (at 0 0) (size ${w} ${h}) (layers ${layers}) (net "${net}")))`;
const board = (items) =>
  `(kicad_pcb (version 20240108) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (gr_rect (start 0 0) (end 40 20) ${EDGE}) ${items.join('\n')})`;
const SETTINGS = { ignore: [], mains: [], loads: [], air: 25, stackup: null, matched: [], radio: [], later: [] };

test('mains board below threshold fails and clears mains-spacing from not_checked', () => {
  const pcb = board([
    padAt('J1', 'AC_L', 18, 10),
    padAt('J2', 'GND', 22, 10),
  ]);
  const run = creepageChecks(pcb, { standard: 'iec-62368-1-reinforced' });
  assert.deepEqual(run.replaces, ['mains-spacing']);
  assert.equal(run.notChecked.length, 0);
  assert.equal(run.findings.length, 1);
  assert.equal(run.findings[0].rule, 'mains/clearance');
  assert.equal(run.findings[0].result, 'fail');
  assert.match(run.findings[0].basis, /Not a safety certification/i);

  const res = resultOf({ version: '0.1.0', board: 'mains.kicad_pcb', files: [], kicad: null, settings: SETTINGS, runs: [run] });
  assert.equal(res.verdict, 'faults found');
  assert.equal(res.not_checked.some((n) => n.check === 'mains-spacing'), false);
  assert.doesNotMatch(`${textOf(res)}${JSON.stringify(res)}`, /\b(safe|certified|guaranteed)\b/i);
});

test('mains board passing standard with milled slot clears mains-spacing with no finding', () => {
  const pcb = board([
    `(gr_rect (start 19.5 4) (end 20.5 16) ${EDGE})`,
    padAt('J1', 'MAINS', 16, 10),
    padAt('J2', 'GND', 24, 10),
  ]);
  const run = creepageChecks(pcb, { standard: 'iec-62368-1-reinforced' });
  assert.equal(run.findings.length, 0);
  assert.equal(run.notChecked.length, 0);
  assert.deepEqual(run.replaces, ['mains-spacing']);
  assert.match(run.assumptions[0], /Not a safety certification/i);

  const res = resultOf({ version: '0.1.0', board: 'slot.kicad_pcb', files: [], kicad: null, settings: SETTINGS, runs: [run] });
  assert.equal(res.verdict, 'no fault found');
  assert.equal(res.not_checked.some((n) => n.check === 'mains-spacing'), false);
});

test('board without mains nets or without outline reports honestly in not_checked without false pass', () => {
  const lvOnly = board([padAt('J1', '+3V3', 10, 10), padAt('J2', 'GND', 20, 10)]);
  const lvRun = creepageChecks(lvOnly);
  assert.equal(lvRun.findings.length, 0);
  assert.equal(lvRun.notChecked.length, 1);
  assert.equal(lvRun.notChecked[0].check, 'mains-spacing');
  assert.match(lvRun.notChecked[0].why, /No mains nets/);

  const resLv = resultOf({ version: '0.1.0', board: 'lv.kicad_pcb', files: [], kicad: null, settings: SETTINGS, runs: [lvRun] });
  // Replaces static LATER entry instead of duplicating it
  assert.equal(resLv.not_checked.filter((n) => n.check === 'mains-spacing').length, 1);

  const noOutline = `(kicad_pcb (version 20240108) (layers (0 "F.Cu" signal)) ${padAt('J1', 'AC_L', 10, 10)} ${padAt('J2', 'GND', 20, 10)})`;
  const noOutlineRun = creepageChecks(noOutline);
  assert.equal(noOutlineRun.findings.length, 0);
  assert.equal(noOutlineRun.notChecked.length, 1);
  assert.equal(noOutlineRun.notChecked[0].check, 'mains-spacing');
  assert.match(noOutlineRun.notChecked[0].why, /Edge\.Cuts/);
});
