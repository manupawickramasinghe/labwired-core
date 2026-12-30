// The logic behind the shell: messages, selection, the lists of a project, the pace of the chip, voltages, views and the table of commands.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { actions, menus } from '../src/actions.js';
import { Commands } from '../src/commands.js';
import { contentsOf, matches, partOfMesh } from '../src/contents.js';
import { cornersOf, trianglesOf } from '../src/highlight.js';
import { ICONS } from '../src/icons.js';
import { levelText, levelsOf } from '../src/levels.js';
import { Messages } from '../src/messages.js';
import { Pace, paceText } from '../src/pace.js';
import { Results, canShow } from '../src/result-choice.js';
import { Selection } from '../src/selection.js';
import { axesOf, distanceToSee, scaleFor } from '../src/views.js';

test('messages: the worst first, counted, and one source replaces only its own', () => {
  const messages = new Messages();
  let heard = 0;
  messages.watch(() => { heard += 1; });
  messages.set('notes', [{ level: 'info', text: 'a note' }]);
  messages.set('left', [{ level: 'warning', ref: 'U7', text: 'no model' }]);
  messages.set('limits', [{ level: 'bad', text: 'too much' }]);
  assert.deepEqual(messages.list.map((m) => m.level), ['bad', 'warning', 'info']);
  assert.deepEqual(messages.counts, { bad: 1, warning: 1, info: 1 });
  messages.set('limits', [{ level: 'bad', text: 'too much' }]);
  assert.equal(heard, 3, 'nothing new, nothing to draw');
  messages.set('limits', []);
  assert.deepEqual(messages.list.map((m) => m.source), ['left', 'notes']);
});

test('selection: one thing, and listeners hear only of changes', () => {
  const selection = new Selection();
  const heard = [];
  selection.watch((now) => heard.push(now && `${now.kind} ${now.id}`));
  selection.choose('part', 'R1');
  selection.choose('part', 'R1');
  selection.choose('net', 'R1');
  assert.equal(selection.is('net', 'R1'), true);
  selection.nothing();
  selection.nothing();
  assert.deepEqual(heard, ['part R1', 'net R1', null]);
});

const pad = (n, net) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net "${net}"))`;
const part = (ref, value, ...pads) => `(footprint "lib:R_0402" (layer "B.Cu") (at 0 0) (property "Reference" "${ref}") (property "Value" "${value}") ${pads.join(' ')})`;

test('a KiCad board as lists: parts with their reason, nets with their voltage, pins with their net', () => {
  const file = `(kicad_pcb (version 20260206) ${part('R10', '1k', pad(1, 'A/B'), pad(2, 'GND'))} ${part('R2', '10k', pad(1, 'A/B'), pad(2, 'unconnected-(R2-Pad2)'))} ${part('U7', 'XYZ', pad(1, 'ALONE'))})`;
  const program = {
    copper: { file, nodes: { 'A/B': 'A_B', GND: '0', ALONE: 'alone' } },
    circuit: { nodes: [['board.v(a_b)', 'A_B']], pins: [['board.v(a_b)', 'GPIO3']] },
    left: [{ ref: 'U7', value: 'XYZ', why: 'type of part not known', fitted: true }],
  };
  const { parts, nets, pins } = contentsOf({ program, model: { pins: [{ name: 'IO3', gpio: 3 }], parts: { led_x: { name: 'D1 LED', gpio: 3 } } }, gpios: [3, 4] });
  assert.deepEqual(parts.map((p) => [p.id, p.value, p.footprint, p.side, p.why]), [['R2', '10k', 'R_0402', 'back', undefined], ['R10', '1k', 'R_0402', 'back', undefined], ['U7', 'XYZ', 'R_0402', 'back', 'type of part not known']]);
  assert.equal(parts[0].kind, 'Resistor');
  assert.deepEqual(nets, [
    { id: 'A/B', wave: 'board.v(a_b)', pads: [{ part: 'R10', number: '1' }, { part: 'R2', number: '1' }] },
    { id: 'ALONE', wave: undefined, pads: [{ part: 'U7', number: '1' }] },
    { id: 'GND', wave: null, pads: [{ part: 'R10', number: '2' }] },
  ]);
  assert.deepEqual(pins, [{ id: 'GPIO3', gpio: 3, header: 'IO3', users: ['D1 LED'], net: 'A/B' }, { id: 'GPIO4', gpio: 4, header: undefined, users: [], net: undefined }]);
});

test('a CAD model gives its parts by the names of its meshes', () => {
  assert.deepEqual(partOfMesh('U5 ESP32-C3 SuperMini: CD1 PWR LED red, tin'), { id: 'U5', value: 'ESP32-C3 SuperMini' });
  assert.deepEqual(partOfMesh('BOOT button, plunger'), { id: 'BOOT button', value: '' });
  for (const bare of ['Board, front', 'PCB FR4 black, pcb', 'Silkscreen top, silk', 'Hole plating, gold', 'C10 not fitted #1, solder']) assert.equal(partOfMesh(bare), null, bare);
  const { parts, nets } = contentsOf({ program: {}, model: { pins: [], parts: {} }, gpios: [], meshes: ['K1 relay, blue', 'K1 relay, tin', 'Board, pcb', 'C2 10u, tin'] });
  assert.deepEqual(parts.map((p) => p.id), ['C2', 'K1']);
  assert.deepEqual(nets, []);
});

test('the filter wants every word, wherever it is', () => {
  assert.equal(matches('R1 330 Resistor', 'res 33'), true);
  assert.equal(matches('R1 330 Resistor', 'res 47'), false);
});

test('voltages: the average, and what alternates around it', () => {
  const samples = Array.from({ length: 1000 }, (_, i) => ({ values: [3.3, 325.27 * Math.sin((i / 1000) * 2 * Math.PI), 2 + Math.sin((i / 1000) * 2 * Math.PI)] }));
  assert.deepEqual(levelsOf(samples).map(levelText), ['3.300 V', '230.0 V AC', '2.000 V + 707.1 mV AC']);
});

test('pace: chip time against real time, over the last moments', () => {
  const pace = new Pace();
  assert.equal(pace.times, null);
  for (let t = 0; t <= 5000; t += 100) pace.add(t, t < 3000 ? 0 : (t - 3000) / 1000 * 0.05);
  assert.ok(Math.abs(pace.times - 0.05) < 0.003, `${pace.times}`);
  pace.add(5100, 0); // started again
  assert.equal(pace.times, null);
  assert.deepEqual([null, 0, 0.00001, 0.0234, 0.1, 1].map(paceText), ['', 'standing still', 'under 0.0001 × real time', '0.02 × real time', '0.10 × real time', '1.00 × real time']);
});

test('views: the whole board is in the picture, and it fills it', () => {
  const size = [0.05, 0.006, 0.043];
  for (const [from, aspect] of [[[0.55, 1.25, 0.85], 1.5], [[0, 1, 1e-4], 0.6], [[0, -1, 1e-4], 2]]) {
    const camera = new PerspectiveCamera(32, aspect, 0.001, 2);
    camera.position.set(...from).normalize().multiplyScalar(distanceToSee(size, from, 32, aspect));
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    let most = 0;
    for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) {
      const p = new Vector3(x * size[0], y * size[1], z * size[2]).project(camera);
      most = Math.max(most, Math.abs(p.x), Math.abs(p.y));
    }
    assert.ok(most < 1 && most > 0.8, `${from}: ${most}`);
  }
});

test('the axes from above, and a scale of round lengths', () => {
  const camera = new PerspectiveCamera(32, 1, 0.001, 2);
  camera.position.set(0, 0.1, 1e-6);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const [x, y, z] = axesOf(camera).map(({ to, near }) => [...to, near].map((v) => Math.round(v)));
  assert.deepEqual([x, y, z].map((a) => a.map((v) => v + 0)), [[1, 0, 0], [0, -1, 0], [0, 0, 1]]);
  assert.deepEqual([0.05, 0.1, 0.3, 1].map((perPixel) => scaleFor(perPixel, 100).mm), [5, 10, 20, 100]);
  assert.equal(scaleFor(0.05, 100).pixels, 100);
});

test('highlight: a frame of 24 short lines, and tracks and areas as triangles', () => {
  const points = cornersOf({ min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } });
  assert.equal(points.length, 24 * 2 * 3);
  assert.ok(points.every((v) => v >= 0 && v <= 1));
  const area = (t) => t.reduce((sum, [a, b, c]) => sum + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2, 0);
  assert.ok(Math.abs(area(trianglesOf({ tracks: [{ a: [0, 0], b: [3, 4], width: 0.5 }] })) - 2.5) < 1e-9);
  assert.ok(Math.abs(area(trianglesOf({ polygons: [[[0, 0], [2, 0], [2, 2], [1, 1], [0, 2]]] })) - 3) < 1e-9);
});

test('results: one at a time, and a reason for what a project cannot show', () => {
  const calls = [];
  const view = { checked: false };
  const results = new Results({
    copper: { where: { view }, show: (what) => calls.push(`copper ${view.checked ? what : 'off'}`) },
    board: { on: false, turn(on) { this.on = on; calls.push(`board ${on}`); } },
    parts: (what) => calls.push(`parts ${what}`),
    changed: () => {},
  });
  const program = { circuit: { heat: [{}] }, copper: {}, ownBoard: {} };
  results.open(program);
  const showing = () => [view.checked, results.board.on, calls.filter((c) => c.startsWith('parts')).at(-1)];
  for (const [name, wanted] of [['heat-flow', [false, true, 'parts null']], ['current-flow', [true, false, 'parts null']], ['parts-heat', [false, false, 'parts watts']], ['temperature', [false, false, 'parts degrees']], ['voltage-drop', [true, false, 'parts null']], ['none', [false, false, 'parts null']]]) {
    results.choose(name);
    assert.equal(results.current, name);
    assert.deepEqual(showing(), wanted, name);
  }
  assert.throws(() => results.choose('rainbow'), /no result "rainbow"/);
  assert.match(canShow('heat-flow', { circuit: {} }), /Only for a KiCad board/);
  assert.match(canShow('parts-heat', {}), /no circuit/);
  assert.equal(canShow('none', {}), true);
});

const table = (bench) => {
  const commands = new Commands();
  const app = { bench: () => bench, files: { canEdit: () => true }, docks: { isOpen: () => true }, search() {}, dialog() {}, theme: () => 'dark', setTheme() {} };
  commands.add(...actions(app));
  return { commands, app };
};

test('the table has every command of DESIGN.md, with an icon that exists', () => {
  const { commands, app } = table();
  const names = commands.list().map((c) => c.id);
  const wanted = {
    file: ['open', 'import', 'edit-circuit', 'start-page'], sim: ['run', 'restart', 'speed'], result: ['none', 'temperature', 'parts-heat', 'heat-flow', 'current-density', 'current-flow', 'voltage-drop'],
    measure: ['probe', 'voltmeter', 'ammeter', 'scope-channel', 'clear'], view: ['fit', 'top', 'bottom', 'three-quarter', 'turn-over', 'pin-names', 'explorer', 'inspector', 'console', 'theme'], select: ['part', 'net', 'pin', 'nothing'], app: ['search', 'settings', 'keys', 'help'],
  };
  for (const [group, ids] of Object.entries(wanted)) for (const id of ids) assert.ok(names.includes(`${group}.${id}`), `${group}.${id}`);
  for (const { id, icon, title } of commands.list()) assert.ok(icon in ICONS && title, id);
  for (const [name, items] of Object.entries(menus(app))) for (const item of items()) if (item.id) assert.ok(names.includes(item.id), `${name}: ${item.id}`);
  const keys = Object.fromEntries(commands.list().map((c) => [c.id, c.keys]));
  assert.deepEqual([keys['sim.run'], keys['measure.probe'], keys['view.fit'], keys['select.nothing'], keys['app.search']], [' ', 'P', 'F', 'Escape', 'Mod+K']);
});

test('without a project the commands say so, and the run command is called what it does', async () => {
  await assert.rejects(table().commands.run('sim.run'), /Open a project first/);
  const bench = { state: 'running', program: { parts() {} }, results: { current: 'none', whyNot: () => 'no circuit' }, pinNames: {}, probe: {}, controls: {} };
  const { commands } = table(bench);
  const run = () => commands.list().find((c) => c.id === 'sim.run');
  assert.deepEqual([run().title, run().icon], ['Pause', 'pause']);
  bench.state = 'paused';
  assert.equal(run().title, 'Continue');
  await assert.rejects(commands.run('result.heat-flow'), /no circuit/);
  await assert.rejects(commands.run('control.pin', { pin: 'GPIO8', level: 'low' }), /The program drives the pins now/);
});
