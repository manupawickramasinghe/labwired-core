// Which CAD model a footprint gets, and that its leads stand on the pads.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { readShape } from '../src/kicad-shape.js';
import { findModels, fit, namesFor, padsAsDrawn, placeOf, readPackage } from '../src/part-models.js';

const parts = new URL('../../models3d/parts/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', parts)));
const { models } = JSON.parse(readFileSync(new URL('../../models3d/models.json', import.meta.url)));

/** Every corner of a model in metres, with y up. role: '' for all of it */
function cornersOf(name, role = '') {
  const file = readFileSync(new URL(`glb/${name}.glb`, parts));
  const length = file.readUInt32LE(12);
  const doc = JSON.parse(file.subarray(20, 20 + length));
  const blob = file.subarray(28 + length);
  const read = (i, method, bytes, wide, used = wide) => {
    const { count, bufferView } = doc.accessors[i];
    const from = doc.bufferViews[bufferView].byteOffset;
    return Array.from({ length: count }, (_, row) => Array.from({ length: used }, (_, k) => blob[method](from + (row * wide + k) * bytes)));
  };
  return doc.nodes.filter((n) => n.name.startsWith(role)).flatMap((node) => {
    const points = read(doc.meshes[node.mesh].primitives[0].attributes.POSITION, 'readInt16LE', 2, 4, 3).map((p) => new Vector3(...p));
    const many = node.extensions?.EXT_mesh_gpu_instancing.attributes;
    const places = many
      ? read(many.TRANSLATION, 'readFloatLE', 4, 3).map((at, i) => new Matrix4().compose(new Vector3(...at), new Quaternion(...read(many.ROTATION, 'readFloatLE', 4, 4)[i]), new Vector3(...read(many.SCALE, 'readFloatLE', 4, 3)[i])))
      : [new Matrix4().makeScale(...node.scale)];
    return places.flatMap((place) => points.map((p) => p.clone().applyMatrix4(place)));
  });
}

const footprint = (name, pads, { at = '120 110 0', side = 'F', more = '', ref = 'U1', value = 'x' } = {}) => {
  const turn = Number(at.split(' ')[2] ?? 0);
  return `(footprint "lib:${name}" (layer "${side}.Cu") (at ${at}) (property "Reference" "${ref}") (property "Value" "${value}")
    ${pads.map(([n, x, y, w, h]) => `(pad "${n}" smd rect (at ${x} ${side === 'B' ? -y : y} ${turn}) (size ${w} ${h}) (layers "${side}.Cu"))`).join(' ')} ${more})`;
};
const shapeOf = (...items) => readShape(`(kicad_pcb (general (thickness 1.6)) (gr_rect (start 100 100) (end 140 120) (layer "Edge.Cuts") (stroke (width 0.1))) ${items.join('\n')})`);
const partOf = (...args) => shapeOf(footprint(...args)).parts[0];

/** mm from a point to a polygon, 0 inside */
function beside([x, y], polygon) {
  let [inside, least] = [false, Infinity];
  polygon.forEach(([ax, ay], i) => {
    const [bx, by] = polygon[(i + 1) % polygon.length];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
    least = Math.min(least, Math.hypot(ax + t * (bx - ax) - x, ay + t * (by - ay) - y));
  });
  return inside ? 0 : least;
}

/** The pads of a part that have no corner of its model on them, or within 0.15 mm */
function emptyPads(shape, part, found) {
  const low = found.flatMap((one) => cornersOf(one.name).map((p) => p.applyMatrix4(placeOf(part, one, 1.6))))
    .filter((p) => (part.side === 'front' ? p.y * 1000 < 1.6 + 0.12 : p.y * 1000 > -0.12)).map((p) => [p.x * 1000, p.z * 1000]);
  const [ax, ay, turn] = part.at;
  const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  const numbers = part.own.pads.map((p) => p.number);
  return part.own.pads.filter((p) => p.number && numbers.filter((n) => n === p.number).length < 5).filter(({ at: [x, y] }) => {
    const middle = [ax + x * c + y * s, ay - x * s + y * c];
    const polygon = shape[part.side].pads.find((p) => beside(middle, p) === 0);
    return !low.some((p) => beside(p, polygon) <= 0.15);
  }).map((p) => p.number);
}

test('every model has its original, its licence and an unchanged file', () => {
  const { source, parts: listed } = JSON.parse(readFileSync(new URL('sources.json', parts)));
  const files = readdirSync(new URL('glb/', parts)).map((f) => f.replace(/\.glb$/, ''));
  assert.deepEqual(files.toSorted(), Object.keys(listed).toSorted());
  assert.deepEqual(Object.keys(index).toSorted(), files.toSorted());
  assert.match(source.license, /CC BY-SA 4\.0/);
  for (const [name, { url, sha256, glb_sha256: own }] of Object.entries(listed)) {
    assert.ok(url.includes(`/-/raw/${source.commit}/`) && /^[0-9a-f]{64}$/.test(sha256), name);
    assert.equal(createHash('sha256').update(readFileSync(new URL(`glb/${name}.glb`, parts))).digest('hex'), own, name);
  }
});

test('names of footprints: KiCad old and new, with larger pads, of IPC, of EasyEDA, and only a size', () => {
  const name = (footprint_, ref = 'U1', value = '') => { const { sure, maybe } = namesFor({ footprint: footprint_, ref, value }, index); return sure ?? maybe[0]; };
  for (const [said, want, ref, value] of [
    ['Resistor_SMD:R_0402_1005Metric', 'R_0402_1005Metric'],
    ['Resistor_SMD:R_0603_1608Metric_Pad0.98x0.95mm_HandSolder', 'R_0603_1608Metric'],
    ['Resistors_SMD:R_0805_HandSoldering', 'R_0805_2012Metric', 'R1'],
    ['x:0603', 'C_0603_1608Metric', 'C4'], ['x:C0402', 'C_0402_1005Metric', 'C4'], ['x:LED0603', 'LED_0603_1608Metric', 'D2'], ['x:0805', 'LED_0805_2012Metric', 'D2', 'LED red'],
    ['x:RESC1608X55N', 'R_0603_1608Metric'], ['x:LEDC2012X120N', 'LED_0805_2012Metric'],
    ['Pin_Headers:Pin_Header_Straight_1x04_Pitch2.54mm', 'PinHeader_1x04_P2.54mm_Vertical', 'J1'],
    ['Socket_Strips:Socket_Strip_Straight_1x08_Pitch2.54mm', 'PinSocket_1x08_P2.54mm_Vertical', 'J1'],
    ['Housings_SOIC:SOIC-8_3.9x4.9mm_Pitch1.27mm', 'SOIC-8_3.9x4.9mm_P1.27mm'],
    ['Housings_QFP:LQFP-48_7x7mm_Pitch0.5mm', 'LQFP-48_7x7mm_P0.5mm'], ['x:LQFP-48_L7.0-W7.0-P0.50-LS9.0-BL', 'LQFP-48_7x7mm_P0.5mm'],
    ['Package_DFN_QFN:QFN-32-1EP_5x5mm_P0.5mm_EP3.1x3.1mm_ThermalVias', 'QFN-32-1EP_5x5mm_P0.5mm_EP3.45x3.45mm'],
    ['x:SOT-23-3_L2.9-W1.3-P1.90-LS2.4-BR', 'SOT-23'], ['x:SOT-23-5_HandSoldering', 'SOT-23-5'], ['Package_TO_SOT_SMD:SOT-223-3_TabPin2', 'SOT-223'],
    ['LED_SMD:LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm', 'LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm'], ['RF_Module:ESP32-WROOM-32', 'ESP32-WROOM-32'], ['Espressif:ESP32-S3-WROOM-1U', 'ESP32-S3-WROOM-1'],
  ]) assert.equal(name(said, ref, value), want, said);
  assert.equal(name('x:MountingHole_3.2mm', 'H1'), undefined);
  assert.equal(name('Connector_PinHeader_1.27mm:PinHeader_1x01_P1.27mm_Vertical', 'J1'), undefined); // not the one with 2.54 mm
});

test('what a package name says', () => {
  assert.deepEqual(readPackage('TSSOP-20_4.4x6.5mm_P0.65mm'), { family: 'so', pins: 20, size: [4.4, 6.5], pitch: 0.65 });
  assert.deepEqual(readPackage('QFN-32-1EP_5x5mm_P0.5mm_EP3.7x3.7mm'), { family: 'qfn', pins: 32, size: [5, 5], pitch: 0.5 });
  assert.deepEqual(readPackage('SOIC-8_L4.9-W3.9-P1.27-LS6.0-BL'), { family: 'so', pins: 8, size: [3.9, 4.9], pitch: 1.27 });
  assert.equal(readPackage('R_0402_1005Metric'), null);
});

test('a model is turned and shifted until its leads stand on the pads with the same numbers', () => {
  const pads = index['SOIC-8_3.9x4.9mm_P1.27mm'].pads;
  const same = (more) => fit(pads, padsAsDrawn(partOf('x', more ? pads.map(more) : pads)));
  assert.deepEqual([same().quarters, same().shift], [0, [0, 0]]);
  const quarter = same(([n, x, y, w, h]) => [n, y + 1, -x + 2, h, w]); // against the clock, and moved
  assert.equal(quarter.quarters, 1);
  assert.ok(Math.hypot(quarter.shift[0] - 1, quarter.shift[1] - 2) < 1e-6);
  assert.equal(same(([n, x, y, w, h]) => [n, -x, -y, w, h]).quarters, 2);
  assert.equal(same(([n, x, y, w, h]) => [n, x * 1.6, y, w, h]), null); // a wider package
  assert.equal(same(([n, x, y, w, h]) => [n, x, -y, w, h]), null); // numbered the wrong way round: no real part fits
});

test('the model line of the file counts, with its shift, turn and scale', () => {
  const pads = index['R_0603_1608Metric'].pads;
  const line = (path, more = '') => `(model "${path}" ${more})`;
  const [found] = findModels(partOf('strange', pads, { more: line('${KICAD8_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0603_1608Metric.wrl', '(offset (xyz 1 2 3)) (scale (xyz 1 1 2)) (rotate (xyz 0 0 90))') }), index);
  assert.deepEqual([found.name, found.how, found.offset, found.rotate, found.scale], ['R_0603_1608Metric', 'file', [1, 2, 3], [0, 0, 90], [1, 1, 2]]);
  // KiCad's order: 2 mm up the page is -y in the file, and its turn runs with the clock
  const at = (x, y, z) => new Vector3(x / 1000, z / 1000, -y / 1000).applyMatrix4(placeOf({ at: [0, 0, 0], side: 'front' }, found, 1.6)).multiplyScalar(1000).toArray().map((v) => Number(v.toFixed(6)) + 0);
  assert.deepEqual(at(0, 0, 0), [1, 4.6, -2]);
  assert.deepEqual(at(1, 0, 0), [1, 4.6, -1]);
  assert.deepEqual(at(0, 0, 1), [1, 6.6, -2]);
  assert.equal(findModels(partOf('strange', pads, { more: line('mine.step') }), index).length, 0); // nothing known about it
});

test('a model that would stand beside the pads is moved onto them, for libraries differ in where they start', () => {
  const pads = index['ESP32-C3-WROOM-02'].pads;
  const told = (offset, turn = 0, more = pads) => findModels(partOf('x', more, { more: `(model "a/ESP32-C3-WROOM-02.STEP" (offset (xyz ${offset} 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 ${turn})))` }), index)[0];
  assert.deepEqual([told('-9 -7').offset, told('-9 -7').quarters, told('-9 -7').how], [[0, 0, 0], 0, 'file']);
  // but not if the footprint starts elsewhere itself, and the file says so
  const moved = pads.map(([n, x, y, w, h]) => [n, x + 9, y + 7, w, h]);
  assert.deepEqual([told('9 -7', 0, moved).offset, told('9 -7', 0, moved).shift], [[9, -7, 0], [0, 0]]);
  const turned = pads.map(([n, x, y, w, h]) => [n, -y, x, h, w]); // with the clock
  assert.deepEqual([told('0 0', 90, turned).rotate, told('0 0', 90, turned).quarters], [[0, 0, 90], 0]);
  assert.equal(told('0 0', 0, turned).quarters, 3);
});

test('without a name the pads tell, and other footprints stay without a model', () => {
  const quiet = (name) => findModels(partOf('IC_ABC', index[name].pads), index)[0]?.name;
  assert.equal(quiet('LQFP-64_10x10mm_P0.5mm'), 'LQFP-64_10x10mm_P0.5mm');
  assert.equal(quiet('TSSOP-20_4.4x6.5mm_P0.65mm'), 'TSSOP-20_4.4x6.5mm_P0.65mm');
  assert.equal(findModels(partOf('R_1206_3216Metric', index['R_0805_2012Metric'].pads, { ref: 'R1' }), index)[0].name, 'R_0805_2012Metric'); // a wrong name
  assert.deepEqual(findModels(partOf('thing', [['1', 0, 0, 5, 5], ['2', 9, 0, 5, 5]]), index), []);
});

test('in every model the leads stand on the pads, on both sides of the board and turned', () => {
  const coin = 'BatteryHolder_Keystone_3034_1x20mm'; // its middle pad touches the coin, not the holder
  for (const [i, [name, { pads }]] of Object.entries(index).entries()) {
    for (const [side, at] of [['F', '120 110 0'], ['B', `118 111 ${[90, 180, 37][i % 3]}`]]) {
      const shape = shapeOf(footprint(name, pads, { side, at }));
      const found = findModels(shape.parts[0], index);
      assert.equal(found[0]?.name, name, name);
      assert.deepEqual(emptyPads(shape, shape.parts[0], found), name === coin ? ['2'] : [], `${name} on ${side} at ${at}`);
    }
  }
});

test('the example boards: every part has a CAD model, and its leads stand on the pads', () => {
  const [mini] = models;
  const all = { ...index, 'ESP32-C3-SuperMini': { pads: mini.pins.map(({ name, at: [x, y] }) => [name, x, y - mini.board_mm[1] / 2, 1.6, 1.6]) } };
  for (const board of ['blue-pill', 'ch32v003', 'rgb-strip']) {
    const shape = readShape(readFileSync(new URL(`../projects/${board}/board.kicad_pcb`, import.meta.url), 'utf8'));
    for (const part of shape.parts) {
      const [found, ...more] = findModels(part, all);
      assert.ok(found && !more.length, `${board} ${part.ref}`);
      if (found.name === 'ESP32-C3-SuperMini') {
        // the first pad is 5V: on the right, next to the USB connector
        const usb = new Vector3(0, 0, -0.011).applyMatrix4(placeOf(part, found, 1.6));
        assert.ok(usb.z * 1000 < part.at[1] - 9, 'the USB connector points away from the LEDs');
      } else assert.deepEqual(emptyPads(shape, part, [found]), [], `${board} ${part.ref}`);
    }
  }
});
