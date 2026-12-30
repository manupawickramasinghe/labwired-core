// Packages for footprints without a CAD model, from their own pads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3, Matrix4, Vector3 } from 'three';
import { readShape } from '../src/kicad-shape.js';
import { buildPart } from '../src/part-build.js';
import { fill, markOf, readingWay, threeDigits } from '../src/part-marks.js';

/** pads: [[number, x, y, width, height, drill]] in mm, body: [width, height] of the drawing */
function build(name, ref, pads, { value = 'x', body, side = 'F', ...flags } = {}) {
  const drawing = body ? `(fp_rect (start ${-body[0] / 2} ${-body[1] / 2}) (end ${body[0] / 2} ${body[1] / 2}) (layer "${side}.Fab") (stroke (width 0.1)))` : '';
  const text = `(kicad_pcb (gr_rect (start 100 100) (end 160 160) (layer "Edge.Cuts") (stroke (width 0.1))) (footprint "x:${name}" (layer "${side}.Cu") (at 130 130) (property "Reference" "${ref}") (property "Value" "${value}") ${drawing}
    ${pads.map(([n, x, y, w, h, drill]) => `(pad "${n}" ${drill ? 'thru_hole' : 'smd'} rect (at ${x} ${y}) (size ${w} ${h}) ${drill ? `(drill ${drill})` : ''} (layers "${drill ? '*' : side}.Cu"))`).join(' ')}))`;
  const surfaces = buildPart({ ...readShape(text).parts[0], ...flags });
  const boxOf = (...roles) => surfaces.filter((s) => roles.includes(s.role)).reduce((all, { geometry }) => { geometry.computeBoundingBox(); return all.union(geometry.boundingBox); }, new Box3());
  const mm = (roles) => { const { min, max } = boxOf(...roles); return [min, max].map((v) => v.toArray().map((x) => Number((x * 1000).toFixed(2)))); };
  return { surfaces, mm, roles: [...new Set(surfaces.map((s) => s.role))].sort(), corners: (role) => surfaces.filter((s) => s.role === role).flatMap(({ geometry: { attributes: { position: p } } }) => Array.from({ length: p.count }, (_, i) => new Vector3().fromBufferAttribute(p, i).multiplyScalar(1000))) };
}
const row = (count, pitch, x, more = [1.5, 0.6], from = 1, way = 1) => Array.from({ length: count }, (_, i) => [`${from + i}`, x, way * (i - (count - 1) / 2) * pitch, ...more]);

test('a chip with leads: its body lies between the pads, and each lead ends on its pad', () => {
  const pads = [...row(4, 1.27, -2.7), ...row(4, 1.27, 2.7, [1.5, 0.6], 5, -1)];
  const chip = build('ODD-8', 'U1', pads, { body: [3.9, 4.9] });
  assert.deepEqual(chip.roles, ['body', 'lead', 'mark']);
  const [low, high] = chip.mm(['body']);
  assert.ok(Math.abs(high[0] - low[0] - 3.9) < 0.01 && Math.abs(high[1] - low[1] - 4.9) < 0.01 && high[2] > 1 && high[2] < 3);
  const feet = chip.corners('lead').filter((p) => p.z < 0.05);
  for (const [n, x, y, w, h] of pads) assert.ok(feet.some((p) => Math.abs(p.x - x) <= w / 2 && Math.abs(-p.y - y) <= h / 2), `lead ${n}`);
  assert.ok(feet.every((p) => pads.some(([, x, y, w, h]) => Math.abs(p.x - x) <= w / 2 && Math.abs(-p.y - y) <= h / 2)), 'and no lead anywhere else');
  const [[mx, , bottom], [, my]] = chip.mm(['mark']);
  assert.ok(mx < 0 && my > 0 && bottom === high[2], 'the mark is on top, at pin 1');
});

test('without a drawing the body comes from the pads', () => {
  const chip = build('ODD-8', 'U1', [...row(4, 1.27, -2.7), ...row(4, 1.27, 2.7, [1.5, 0.6], 5, -1)]);
  const [low, high] = chip.mm(['body']);
  assert.ok(high[0] - low[0] < 5.41 && high[0] - low[0] > 3, 'between the rows');
});

test('small parts have metal ends, headers have pins, and pins reach through the board', () => {
  const resistor = build('odd', 'R1', [['1', -1.5, 0, 1, 1.6], ['2', 1.5, 0, 1, 1.6]], { body: [3.2, 1.6] });
  assert.deepEqual(resistor.surfaces.map((s) => s.finish).sort(), ['ceramic', 'res', 'tin']);
  assert.deepEqual(resistor.mm(['lead']).map((p) => p[0]), [-1.6, 1.6]);
  const header = build('odd', 'J1', row(5, 2.54, 0, [1.7, 1.7, 1]));
  const [low, high] = header.mm(['lead']);
  assert.ok(low[2] <= -2.5 && high[2] > 8);
  assert.ok(Math.abs(high[1] - low[1] - (4 * 2.54 + 0.64)) < 0.02);
});

test('what the simulator needs: LEDs have a lens, buttons a plunger', () => {
  const two = [['1', -2, 0, 1, 1], ['2', 2, 0, 1, 1]];
  assert.ok(build('odd', 'D1', two, { led: true }).roles.includes('led'));
  assert.ok(build('odd', 'D1', [...row(2, 3, -2.4), ...row(2, 3, 2.4)], { led: true, body: [5, 5] }).roles.includes('led'));
  assert.ok(build('odd', 'D1', [['1', 0, 0, 1.8, 1.8, 0.9], ['2', 2.54, 0, 1.8, 1.8, 0.9]], { led: true }).roles.includes('led'));
  const button = build('odd', 'SW1', two, { button: true });
  assert.ok(button.mm(['plunger'])[1][2] - button.mm(['plunger'])[0][2] >= 0.5, 'enough to press');
  assert.ok(build('SW_Cherry_MX_1.00u_PCB', 'SW1', [['1', -3.8, -2.5, 2.2, 2.2, 1.5], ['2', 2.5, -5, 2.2, 2.2, 1.5]], { button: true, body: [14, 14] }).roles.includes('plunger'));
});

test('test points, holes and marks of the board house get no part', () => {
  const one = [['1', 0, 0, 1, 1]];
  for (const [name, ref] of [['TestPoint_Pad_D1.0mm', 'TP1'], ['MountingHole_3.2mm_M3_Pad', 'H1'], ['Fiducial_1mm', 'FID1'], ['SolderJumper-2_P1.3mm_Open', 'JP1'], ['NetTie-2_SMD', 'NT1']]) assert.deepEqual(build(name, ref, one).surfaces, [], name);
  assert.deepEqual(build('odd', 'J1', one).surfaces, []); // a pad for a wire
});

test('no package is a plain block, whatever the footprint', () => {
  const smd = [...row(6, 1, -5), ...row(6, 1, 5, [1.5, 0.6], 7, -1)];
  const tht = smd.map((p) => [...p.slice(0, 3), 1.6, 1.6, 0.9]);
  const names = ['odd', 'Relay_x', 'HLK-x', 'TerminalBlock_x', 'USB_C_x', 'Crystal_x', 'CP_Radial_x', 'Buzzer_x', 'JST_x', 'ESP32-S9-MINI-1', 'OLED_x', 'DIP-12', 'QFN-12', 'PinSocket_x', 'D_x'];
  for (const name of names) for (const ref of ['U1', 'J1', 'K1', 'D1', 'L1', 'Q1']) for (const pads of [smd, tht, smd.slice(0, 2), tht.slice(0, 2), tht.slice(0, 3)]) for (const side of ['F', 'B']) {
    const { surfaces } = build(name, ref, pads, { body: [9, 8], side });
    assert.ok(surfaces.length >= 2, `${name} ${ref} has a body and something else`);
    for (const { geometry } of surfaces) assert.ok([...geometry.attributes.position.array, ...geometry.attributes.normal.array].every(Number.isFinite), `${name} ${ref}`);
  }
});

test('resistors and coils carry the code for their value', () => {
  const codes = [[330, '331'], [10_000, '103'], [4700, '472'], [1e6, '105'], [100, '101'], [47, '470'], [10, '100'], [4.7, '4R7'], [1, '1R0'], [0.1, 'R1'], [0.05, 'R05'], [0, '0'], [5100, '512'], [null, '']];
  for (const [ohms, code] of codes) assert.equal(threeDigits(ohms), code, `${ohms}`);
  assert.equal(threeDigits(4.7e-6, 1e-6), '4R7');
  const mark = (ref, value, footprint = 'x:R_0805') => markOf({ ref, value, footprint });
  assert.deepEqual([mark('R1', '330'), mark('R1', '4k7 1%'), mark('R1', '330', 'x:R_0402_1005Metric'), mark('R1', 'unknown')], ['331', '472', '', '']);
  assert.deepEqual([mark('U1', 'STM32F103C8Tx'), mark('C1', '100n'), mark('J1', 'USB'), mark('U1', '~'), mark('L1', '10uH')], ['STM32F103C8Tx', '', '', '', '100']);
});

test('letters on tall parts read upright from the first view, however the part is turned, and chips keep their first pin', () => {
  for (const side of [1, -1]) for (const turn of [0, 90, 180, 270]) for (const [w, d] of [[34, 20], [20, 34], [19, 18]]) {
    const place = new Matrix4().makeRotationY((turn * Math.PI) / 180).premultiply(new Matrix4().makeRotationX(side > 0 ? 0 : Math.PI));
    const way = (readingWay([w, d], 0.015, place, side) * Math.PI) / 180;
    const right = new Vector3(Math.cos(way), 0, -Math.sin(way)).transformDirection(place);
    // to the right in the picture, or running up or down by a quarter turn if only that side has room
    assert.ok(right.dot(new Vector3(0.95 * side, 0, -0.42)) > 0.4, `${w} x ${d} turned by ${turn} on side ${side}`);
    if (w / d < 1.1 && d / w < 1.1) assert.ok(right.x * side > 0.99);
  }
  const back = new Matrix4().makeRotationY(Math.PI);
  assert.deepEqual([readingWay([7, 7], 0.0014, back, 1), readingWay([4, 5], 0.0014, back, 1)], [0, -90]);
});

test('long names are broken so that the letters stay large', () => {
  const width = (t) => t.length * 0.6;
  assert.deepEqual(fill('ESP32-C3-MINI-1', 10, 10, width).lines.join(''), 'ESP32-C3-MINI-1');
  assert.ok(fill('ESP32-C3-MINI-1', 10, 10, width).lines.length > 1);
  assert.equal(fill('ESP32-C3-MINI-1', 20, 1.2, width).lines.length, 1);
  assert.equal(fill('NE555', 10, 10, width).lines.length, 1);
});
