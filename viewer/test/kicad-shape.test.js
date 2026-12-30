import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawSide } from '../src/kicad-draw.js';
import { readShape } from '../src/kicad-shape.js';

const EDGE = '(layer "Edge.Cuts") (stroke (width 0.1))';
const SQUARE = `(gr_rect (start 100 100) (end 140 120) ${EDGE})`; // 40 x 20 mm, so its middle is 120, 110
const shape = (...items) => readShape(`(kicad_pcb (general (thickness 1.2)) ${items.join('\n')})`);
const near = (a, b, by = 1e-6) => assert.ok(a.length === b.length && a.every((v, i) => (Array.isArray(v) ? v.every((x, k) => Math.abs(x - b[i][k]) < by) : Math.abs(v - b[i]) < by)), `${JSON.stringify(a)} is not ${JSON.stringify(b)}`);
const area = (p) => Math.abs(p.reduce((s, [x, y], i) => { const [nx, ny] = p[(i + 1) % p.length]; return s + x * ny - nx * y; }, 0)) / 2;
const sorted = (points) => [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);

test('an outline from lines in any order and direction, moved to the middle', () => {
  const line = (a, b) => `(gr_line (start ${a}) (end ${b}) ${EDGE})`;
  const s = shape(line('0 0', '30 0'), line('30 10', '0 10'), line('0 10', '0 0'), line('30 10', '30 0'));
  assert.deepEqual([s.width, s.height, s.thickness, s.holes.length], [30, 10, 1.2, 0]);
  near(sorted(s.outline), [[-15, -5], [-15, 5], [15, -5], [15, 5]]);
});

test('round corners, and a hole in the board', () => {
  // 20 x 20 with corners of 4 mm
  const k = 4 - 4 / Math.SQRT2;
  const s = shape(
    `(gr_line (start 4 0) (end 16 0) ${EDGE})`, `(gr_arc (start 16 0) (mid ${20 - k} ${k}) (end 20 4) ${EDGE})`, `(gr_line (start 20 4) (end 20 16) ${EDGE})`,
    `(gr_arc (start 16 20) (mid ${20 - k} ${20 - k}) (end 20 16) ${EDGE})`, `(gr_line (start 16 20) (end 4 20) ${EDGE})`, `(gr_arc (start 4 20) (mid ${k} ${20 - k}) (end 0 16) ${EDGE})`,
    `(gr_line (start 0 16) (end 0 4) ${EDGE})`, `(gr_arc (start 0 4) (mid ${k} ${k}) (end 4 0) ${EDGE})`, `(gr_circle (center 10 10) (end 13 10) ${EDGE})`,
  );
  const exact = 400 - (4 - Math.PI) * 16;
  assert.ok(Math.abs(area(s.outline) / exact - 1) < 0.005, `${area(s.outline)} for ${exact}`);
  assert.equal(s.holes.length, 1);
  assert.ok(Math.abs(area(s.holes[0]) / (9 * Math.PI) - 1) < 0.01);
});

test('a board without an outline says what to draw', () => {
  assert.throws(() => shape('(gr_line (start 0 0) (end 1 1) (layer "F.SilkS"))'), /Edge\.Cuts/);
  assert.throws(() => readShape('(kicad_pcb'), /not a whole/);
});

test('a turned footprint: its pads turn once, not twice', () => {
  // at 120, 110 and turned by 90 degrees: what was to the right is now above
  const s = shape(SQUARE, '(footprint "x:R" (layer "F.Cu") (at 120 110 90) (property "Reference" "R1") (pad "1" smd rect (at 5 0 90) (size 2 1) (layers "F.Cu" "F.Mask")))');
  near(sorted(s.front.pads[0]), [[-0.5, -6], [-0.5, -4], [0.5, -6], [0.5, -4]]);
  assert.equal(s.back.pads.length, 0);
  near(s.parts[0].box, [-0.5, -6, 0.5, -4]);
  assert.equal(s.parts[0].ref, 'R1');
});

test('pads, holes and vias of every kind', () => {
  const pad = (kind, more) => `(pad "1" ${kind} (at 0 0) (size 4 2) ${more})`;
  const one = (kind, more) => shape(SQUARE, `(footprint "x:y" (layer "F.Cu") (at 120 110) ${pad(kind, more)})`);
  const oval = one('thru_hole oval', '(drill oval 2 1) (layers "*.Cu")');
  assert.ok(Math.abs(area(oval.front.pads[0]) / (4 + Math.PI) - 1) < 0.02);
  assert.equal(oval.back.pads.length, 1);
  near(Object.values(oval.drills[0]), [0, 0, 2, 1, 0]);
  const rounded = one('smd roundrect', '(roundrect_rratio 0.25) (layers "B.Cu")');
  assert.ok(Math.abs(area(rounded.back.pads[0]) / (8 - (4 - Math.PI) * 0.25) - 1) < 0.01);
  assert.equal(rounded.front.pads.length, 0);
  assert.equal(one('smd rect', '(layers "F.Paste")').front.pads.length, 0);
  const hole = shape(SQUARE, '(footprint "x:y" (layer "F.Cu") (at 120 110) (pad "" np_thru_hole circle (at 0 0) (size 3 3) (drill 3) (layers "*.Cu")))');
  assert.deepEqual([hole.drills.length, hole.front.pads.length, hole.parts.length], [1, 0, 0]);
});

test('vias are under the solder mask, unless the board or the via says otherwise', () => {
  const via = (more = '', ...board) => {
    const s = shape(SQUARE, `(via (at 121 110) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") ${more})`, ...board);
    assert.equal(s.drills[0].x, 1);
    return [s.front, s.back].map(({ pads, zones }) => [pads.length, zones.length].join()).join(' ');
  };
  const [covered, bare] = ['0,1', '1,0'];
  assert.equal(via(), `${covered} ${covered}`);
  assert.equal(via('(tenting none)'), `${bare} ${bare}`);
  assert.equal(via('(tenting front)'), `${covered} ${bare}`);
  assert.equal(via('(tenting (front no) (back yes))'), `${bare} ${covered}`);
  assert.equal(via('', '(setup (tenting back))'), `${bare} ${covered}`);
  assert.equal(via('', '(setup (pcbplotparams (viasonmask true)))'), `${bare} ${bare}`);
});

test('what a part model needs: its place, its pads without the turn of the footprint, and the models it names', () => {
  const s = shape(SQUARE, `(footprint "x:R_0603" (layer "B.Cu") (at 121 112 90) (property "Reference" "R1")
    (fp_rect (start -2 -1) (end 2 1) (layer "B.Fab") (stroke (width 0.1)))
    (pad "1" smd rect (at 5 0 90) (size 2 1) (layers "B.Cu") (pinfunction "A")) (pad "2" thru_hole oval (at -5 1 180) (size 3 1) (drill oval 2 0.8) (layers "*.Cu"))
    (model "\${KICAD8_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0603_1608Metric.wrl" (offset (xyz 1 2 3)) (scale (xyz 1 1 2)) (rotate (xyz 0 0 -90)))
    (model "C:/old/thing.step" (at (xyz 0.1 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0))) (model "gone.step" (hide yes)))`);
  const [{ at, models, own }] = s.parts;
  assert.deepEqual(at, [1, 2, 90]);
  assert.deepEqual(models, [
    { name: 'R_0603_1608Metric', offset: [1, 2, 3], rotate: [0, 0, -90], scale: [1, 1, 2] },
    { name: 'thing', offset: [2.54, 0, 0], rotate: [0, 0, 0], scale: [1, 1, 1] },
  ]);
  assert.deepEqual([own.box, own.drawn], [[-2, -1, 2, 1], true]);
  assert.deepEqual(own.pads, [
    { number: '1', name: 'A', kind: 'smd', shape: 'rect', at: [5, 0], size: [2, 1], turn: 0, drill: null },
    { number: '2', name: '', kind: 'thru_hole', shape: 'oval', at: [-5, 1], size: [3, 1], turn: 90, drill: [2, 0.8] },
  ]);
});

test('what the board house was asked for', () => {
  const stackup = (layers, finish) => shape(SQUARE, `(setup (stackup ${layers} (copper_finish "${finish}")))`).looks;
  assert.deepEqual(stackup('(layer "F.SilkS" (color "White")) (layer "F.Mask" (color "Black"))', 'ENIG'), { mask: 'Black', silk: 'White', finish: 'ENIG' });
  assert.deepEqual(stackup('(layer "F.Cu")', 'None'), {});
});

test('tracks and filled areas, on the outer layers only', () => {
  const s = shape(SQUARE, '(segment (start 100 110) (end 140 110) (width 0.5) (layer "F.Cu") (net 1))', '(segment (start 1 1) (end 2 2) (width 1) (layer "In1.Cu"))',
    '(zone (net 1) (layer "B.Cu") (polygon (pts (xy 0 0) (xy 9 9))) (filled_polygon (layer "B.Cu") (pts (xy 110 105) (xy 130 105) (xy 130 115))))');
  assert.deepEqual(s.front.copper, [{ points: [[-20, 0], [20, 0]], width: 0.5 }]);
  assert.equal(s.back.copper.length, 0);
  assert.deepEqual(s.back.zones, [[[-10, -5], [10, -5], [10, 5]]]);
});

test('lettering: references filled in, hidden texts left out, the back mirrored', () => {
  const text = (kind, words, more = '') => `(${kind} "${words}" (at 0 1 90) (layer "F.SilkS") (effects (font (size 1 0.8) (thickness 0.2))) ${more})`;
  const s = shape(SQUARE, `(footprint "x:y" (layer "F.Cu") (at 120 110) (property "Value" "10k") ${text('property "Reference"', 'R7')} ${text('fp_text user', '${REFERENCE}=${VALUE}')} ${text('fp_text user', 'gone', '(hide yes)')} ${text('property "Old"', 'gone', 'hide')} (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu")))`,
    '(gr_text "BACK" (at 121 110) (layer "B.SilkS") (effects (font (size 1 1)) (justify left mirror)))');
  assert.deepEqual(s.front.silk.map((t) => t.text), ['R7', 'R7=10k']);
  assert.deepEqual(s.front.silk[0], { text: 'R7', at: [0, 1, 90], size: [0.8, 1], width: 0.2, mirror: false, justify: 'center' });
  assert.deepEqual([s.back.silk[0].mirror, s.back.silk[0].justify, s.back.silk[0].at[0]], [true, 'left', 1]);
});

test('drawing goes from the mask up: copper, lettering, pads, holes', () => {
  const s = shape(SQUARE, '(segment (start 100 110) (end 140 110) (width 0.5) (layer "F.Cu"))', '(gr_text "HI" (at 120 110) (layer "F.SilkS") (effects (font (size 1 1))))', '(via (at 121 110) (size 0.6) (drill 0.3) (tenting none))');
  const calls = [];
  const state = {};
  const g = new Proxy(state, {
    get: (_, name) => (name in state ? state[name] : (...args) => calls.push([name, state.fillStyle, args])),
    set: (_, name, value) => { state[name] = value; return true; },
  });
  drawSide(g, s, 'front', 10, { mask: 'mask', copper: 'copper', pad: 'pad', silk: 'silk', drill: 'drill' });
  assert.deepEqual(calls[0], ['setTransform', undefined, [10, 0, 0, 10, 200, 100]]);
  const steps = calls.filter(([name]) => ['fillRect', 'stroke', 'fillText', 'fill'].includes(name)).map(([name, colour]) => `${name} ${name === 'stroke' ? '' : colour}`.trim());
  assert.deepEqual(steps, ['fillRect mask', 'stroke', 'fillText silk', 'fill pad', 'fill drill']);
});
