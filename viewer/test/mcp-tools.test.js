// The tools that only read, and how they take mistakes, with an engine that only pretends.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Session, KEPT_SECONDS } from '../mcp/session.js';
import { toolsFor } from '../mcp/tools.js';
import { mistakes } from '../src/schema.js';
import { board, openPretended, part } from './mcp-project.js';

const PADS = { 2: ['GND', 'GND'], 3: ['+3V3', '3V3'], 6: ['SDA', 'IO6'], 7: ['SCL', 'IO7'], 8: ['DATA', 'IO8'], 9: ['BTN', 'IO9'], 10: ['ONLY', 'IO10'], 11: ['', 'IO5'] };
const session = openPretended({ board: board(
  part('U1', 'ESP32-C3 SuperMini', PADS, 'ESP32-C3-SuperMini'), part('R1', '10k', { 1: '+3V3', 2: 'BTN' }), part('SW1', 'Push', { 1: 'BTN', 2: 'GND' }), part('U2', 'BME280', { 1: ['+3V3', 'VDD'], 2: ['GND', 'GND'], 3: ['SDA', 'SDI'], 4: ['SCL', 'SCK'] }),
  part('D1', 'WS2812B', { 1: ['+5V', 'VDD'], 2: ['N1', 'DOUT'], 3: ['GND', 'VSS'], 4: ['DATA', 'DIN'] }), part('D2', 'WS2812B', { 1: ['+5V', 'VDD'], 2: ['', 'DOUT'], 3: ['GND', 'VSS'], 4: ['N1', 'DIN'] }),
  part('C1', '10u', { 1: '+5V', 2: 'GND' }), part('U9', 'XYZ1234', { 1: 'ONLY', 2: 'GND', 3: '+3V3' }), part('J1', 'plug', { 1: '+5V', 2: 'GND' }),
) });
const find = (name, on = session) => toolsFor(on).find((t) => t.name === name);
/** The answer, which has to be as the tool describes it */
const use = async (name, args, on = session) => {
  const tool = find(name, on);
  const { structuredContent, ...answer } = await tool.handler(args);
  if (tool.outputSchema) assert.deepEqual(mistakes(tool.outputSchema, structuredContent), [], name);
  return { ...answer, data: structuredContent };
};

test('every tool has a title, a description, both schemas and an example that is right', async () => {
  for (const tool of toolsFor(session).filter((t) => !t.hidden)) {
    for (const key of ['title', 'description', 'inputSchema', 'outputSchema', 'annotations']) assert.ok(tool[key], `${tool.name} ${key}`);
    // a wrong argument shows the example, so the example has to pass
    const said = await tool.handler({ nonsense: 1 }).then(() => '', (error) => error.message);
    const example = JSON.parse(/Such as (\{.*\})\.$/.exec(said)[1]);
    assert.deepEqual(mistakes(tool.inputSchema, example), [], tool.name);
    assert.match(said, new RegExp(`^${tool.name}: .*there is no "nonsense" here`));
  }
});

test('without a project, a tool says how to open one', async () => {
  const closed = Object.create(Session.prototype);
  for (const tool of toolsFor(closed).filter((t) => !['help', 'open_project', 'scan_board', 'run_board_test', 'ac_sweep', 'part_sensitivity', 'impedance_map', 'pdn_impedance', 'thermal_feedback', 'compare_boards', 'supply_tree', 'export_circuit', 'check_creepage'].includes(t.name))) await assert.rejects(tool.handler({}), /No project is open\. Use open_project first, such as \{"example":"blue-pill"\}/, tool.name);
  assert.match((await use('help', {}, closed)).text, /The way to work/);
  assert.match((await use('help', { topic: 'circuit' }, closed)).text, /VPLUG VBUS 0 5/);
});

test('describe says what is on each pin, and what is only half simulated', async () => {
  const { text, data } = await use('describe', {});
  assert.deepEqual([data.title, data.kind, data.size_mm, data.chip], ['Test board', 'board', [40, 60], { name: 'ESP32-C3', ref: 'U1', own_program: false }]);
  assert.deepEqual(data.pins.map((p) => [p.pin, p.net, p.node, p.on_it]), [
    ['3V3', '+3V3', '+3V3', ['R1 10k', 'U2 BME280', 'U9 XYZ1234']], ['GPIO6', 'SDA', null, ['U2 BME280']], ['GPIO7', 'SCL', null, ['U2 BME280']], ['GPIO8', 'DATA', null, ['D1 WS2812B']],
    ['GPIO9', 'BTN', 'BTN', ['R1 10k', 'SW1 Push']], ['GPIO10', 'ONLY', null, ['U9 XYZ1234']],
  ]);
  assert.deepEqual([data.parts, data.controls, data.sensors[0].id, data.strips], [{ all: 9, simulated: 7, data_only: ['U2', 'D1', 'D2'] }, ['press_SW1', 'wifi_burst'], 'U2', [{ id: 'D1', type: 'ws2812', data: 'GPIO8', leds: 2 }]]);
  assert.match(text, /NOT simulated: U9 XYZ1234 \(type of part not known\)/);
  assert.match(text, /Nothing in this circuit feeds \+5V, so it is at 0 V/);
  assert.match(text, /safe on mains/);
});

test('parts and nets are found by any of their names, and a long list is cut', async () => {
  const refs = async (args) => (await use('list_parts', args)).data.parts.map((p) => p.ref);
  assert.deepEqual(await refs({ filter: 'btn' }), ['U1', 'R1', 'SW1']);
  assert.deepEqual(await refs({ filter: 'WS2812' }), ['D1', 'D2']);
  assert.deepEqual(await refs({ simulated: false }), ['U9', 'J1']);
  const one = (await use('list_parts', { filter: 'SuperMini' })).data.parts[0];
  assert.deepEqual(one.pads.find((p) => p.pad === '11'), { pad: '11', name: 'IO5', net: null }, 'all pads of a single part');
  const short = await use('list_parts', { limit: '2' });
  assert.deepEqual([short.data.all, short.data.parts.length, short.data.parts[0].pads], [9, 2, undefined]);
  assert.match(short.text, /7 more\. Give a "filter"/);
  const nets = (await use('list_nets', { filter: 'gpio' })).data.nets;
  assert.deepEqual(nets.map((n) => n.pin).toSorted(), ['GPIO10', 'GPIO6', 'GPIO7', 'GPIO8', 'GPIO9']);
  assert.match((await use('list_nets', { filter: 'nowhere' })).text, /No net fits/);
});

test('colours of LEDs with a chip inside, before and after data came', async () => {
  assert.match((await use('strips', {})).text, /D1: no data yet/);
  const machine = session.machine;
  session.machine = { display: (id) => (id === 'D1' ? { bytes: [2, 1, 3, 0, 255, 0] } : null) };
  const { text, data } = await use('strips', {});
  session.machine = machine;
  assert.deepEqual(data.strips[0].leds, [{ ref: 'D1', colour: { r: 1, g: 2, b: 3, w: 0 } }, { ref: 'D2', colour: { r: 255, g: 0, b: 0, w: 0 } }]);
  assert.match(text, /D2: red 255 green 0 blue 0/);
});

test('parts whose current is missing are named, but not where only data goes', () => {
  assert.deepEqual(session.withoutCurrent('+5V'), ['D1', 'D2']);
  assert.deepEqual(session.withoutCurrent('+3V3').toSorted(), ['U2', 'U9']);
  assert.deepEqual(session.withoutCurrent('DATA'), []);
  assert.deepEqual([session.missingAt('0'), session.missingAt('+5V')], [[], ['D1', 'D2']]);
  assert.deepEqual(session.endsOf('V3V3'), ['+3V3', '0']);
});

test('a name can be a pin, a net or a pad, and one that cannot be measured says why', () => {
  assert.deepEqual(['gpio9', 'BTN', 'btn', 'R1.2', 'gnd', 'J1.1'].map((name) => session.nodeOf(name)), ['BTN', 'BTN', 'BTN', 'BTN', '0', '+5V']);
  assert.throws(() => session.nodeOf('GPIO4'), /GPIO4 is a pin of the chip, but no simulated part is on it/);
  assert.throws(() => session.nodeOf('nowhere'), /There is no node "nowhere"\. There are: /);
});

test('what an agent nearly got right works, and the rest is explained', async () => {
  await assert.rejects(find('measure').handler({ node: 'BTN' }), /measure: there is no "node" here, only red, black, wire, mode, since\. Such as \{"red"/);
  await assert.rejects(find('run').handler({}), /run: "ms" is missing \(How long/);
  await assert.rejects(find('result').handler({ show: 'heat' }), /"show" must be "temperature", "heat-flow"/);
  await assert.rejects(find('probe').handler({ pad: 1 }), /Say which part too/);
  await assert.rejects(find('measure').handler({ red: 'BTN' }), /Run at least 2 ms first.*Use run\./);
  assert.ok(KEPT_SECONDS > 0);
});

test('a board without anything to simulate, and a wrong example, say what to do', () => {
  assert.throws(() => openPretended({ board: board(part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3' }), part('U9', 'XYZ1234', { 1: 'GND', 2: '+3V3' })) }), /No part next to the chip U1 can be simulated: U9 XYZ1234 .*in "add"/);
  assert.throws(() => session.open({ example: 'nothing' }), /There is no example "nothing"\. There are: blue-pill, ch32v003/);
  assert.throws(() => session.open({}), /"board", of a SPICE circuit as "circuit", or an "example"/);
});

test('a board can be scanned without an open project, but only one in the allowed folder', async () => {
  const closed = Object.assign(Object.create(Session.prototype), { root: import.meta.dirname });
  const scan = find('scan_board', closed);
  assert.match(scan.description, /before you call a KiCad board finished/);
  await assert.rejects(scan.handler({ board: '../../README.md' }), /outside the folder/);
  await assert.rejects(scan.handler({ board: 'nothing.kicad_pcb' }), /There is no file/);
  await assert.rejects(scan.handler({ board: 'mcp-tools.test.js' }), /looks at \.kicad_pcb files/);
});
