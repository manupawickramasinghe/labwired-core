import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectCircuit, readCircuit } from '../src/circuit.js';
import { CopperCircuit, conductances } from '../src/copper-circuit.js';
import { Waves } from '../src/waves.js';

// IN: a plug with two pins, the chip and R1. OUT: R1, a coil and a plug that is not used
const TEXT = '* pin 3V3 = IN\nR1 IN OUT 10\nL1 OUT 0 1\nVSOURCE IN 0 5\nRLOAD IN 0 100';
const board = { nodes: { IN: 'IN', OUT: 'OUT' }, owners: { r1: 'R1', l1: 'L1' }, chip: 'U1' };
const terminal = (ref, pad) => ({ ref, pads: [pad] });
const chain = (n, each) => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => Math.abs(i - j) * each));
const nets = () => [
  { name: 'IN', terminals: [terminal('J1', '1'), terminal('J1', '2'), terminal('U1', '3'), terminal('R1', '1')], ohms: chain(4, 0.1) },
  { name: 'OUT', terminals: [terminal('R1', '2'), terminal('L1', '1'), terminal('J2', '1')], ohms: chain(3, 0.2) },
];

test('conductances: a triangle of resistors from the resistances between its corners', () => {
  // 1, 2 and 3 ohm in a triangle: between the corners 1 beside 5, 2 beside 4 and 3 beside 3
  const found = conductances([[0, 5 / 6, 3 / 2], [5 / 6, 0, 8 / 6], [3 / 2, 8 / 6, 0]]);
  [[0, 1, 1], [1, 2, 1 / 2], [0, 2, 1 / 3]].forEach(([i, j, siemens]) => assert.ok(Math.abs(found[i][j] - siemens) < 1e-9, `${found[i][j]} for ${siemens}`));
});

test('the copper goes in between the parts; the net keeps its name at the chip, and what is added sits on the plug', () => {
  const circuit = new CopperCircuit(TEXT, board, nets());
  const { text, included, full } = circuit.withCopper(new Map([['IN', 0.002], ['OUT', 0.0009]])); // OUT lost less than 1 mV
  assert.deepEqual([included, full], [['IN'], []]);
  const line = (name) => text.split('\n').find((l) => l.startsWith(`${name} `));
  const [r1, source, load] = ['R1', 'VSOURCE', 'RLOAD'].map((name) => line(name).split(' ')[1]);
  assert.equal(new Set([r1, source, load, 'IN']).size, 4); // each at its own place
  assert.equal(line('L1'), 'L1 OUT 0 1');
  // the pads are in a row, 0.1 ohm apart: so three resistors, and none that skips a pad
  const copper = text.split('\n').filter((l) => l.startsWith('Rcu_')).map((l) => l.split(' '));
  assert.deepEqual(copper.map(([, , , ohms]) => Number(ohms)), [0.1, 0.1, 0.1]);
  const joined = (a, b) => copper.some(([, x, y]) => (x === a && y === b) || (x === b && y === a));
  assert.ok(joined(source, load) && joined(load, 'IN') && joined('IN', r1));
  assert.equal(connectCircuit(text).circuit.nodes.some(([, label]) => /cu_/.test(label)), false); // not in the lists of the meters
  assert.equal(readCircuit(text).supply, 'IN');
});

test('a net for which there is no room is named, and pads that no copper joins stay together', () => {
  const many = Array.from({ length: 120 }, (_, i) => `RX${i} X${i} 0 1k`).join('\n');
  const lost = new Map([['IN', 0.002], ['OUT', 0.003]]);
  const { included, full } = new CopperCircuit(`${TEXT}\n${many}`, board, nets()).withCopper(lost);
  assert.deepEqual([included, full], [['OUT'], ['IN']]);
  const [first, out] = nets();
  out.ohms = out.ohms.map((row, i) => row.map((r, j) => (i === j ? 0 : Infinity)));
  const { text } = new CopperCircuit(TEXT, board, [first, out]).withCopper(lost);
  assert.match(text, /^L1 OUT 0 1$/m);
  // and pads that lie on each other are one place
  out.ohms = [[0, 0, 1], [0, 0, 1], [1, 1, 0]];
  assert.match(new CopperCircuit(TEXT, board, [first, out]).withCopper(lost).text, /^R1 \S+ cu_OUT_1 10\nL1 cu_OUT_1 0 1$/m);
});

test('currents: from coils, sources and voltages, and the rest because nothing gets lost at a node', () => {
  const circuit = new CopperCircuit(TEXT, board, nets());
  const channels = ['board.v(IN)', 'board.v(OUT)', 'board.i(L1)', 'board.i(VSOURCE)'];
  circuit.follow(channels);
  // 5 V: 0.3 A through R1 and the coil, 0.05 A in the load. The source gives 0.4 A, so 0.05 A is left for the chip
  const waves = new Waves(channels);
  waves.add(Array.from({ length: 100 }, (_, k) => ({ t: k * 1e-4, values: [5, 2, 0.3, -0.4] })));
  const squares = circuit.squares(waves.last(0.005));
  const amps = (name) => squares.get(name).map((row, i) => Number(Math.sqrt(row[i]).toFixed(9)));
  assert.deepEqual(amps('IN'), [0.4, 0.05, 0.05, 0.3]); // plug pin 1, pin 2, chip, R1
  assert.deepEqual(amps('OUT'), [0.3, 0.3, 0]);
  assert.ok(squares.get('IN')[0][3] < 0); // in at the source, out at R1
});

test('a current that nothing tells is unknown, and so is its net', () => {
  const circuit = new CopperCircuit('* pin GPIO1 = IN\nR1 IN OUT 0.01\nQ1 OUT IN 0 NPN', board, nets());
  circuit.follow(['board.v(IN)', 'board.v(OUT)']);
  assert.deepEqual([...circuit.nets.values()].map((net) => net.unknown), [['R1', 'J1', 'U1'], ['R1', 'J2']]);
  assert.equal(circuit.squares([{ t: 0, values: [1, 1] }, { t: 1, values: [1, 1] }]).size, 0);
});

test('the last moments of the waves, once there are enough', () => {
  const waves = new Waves(['a']);
  waves.add([0, 1, 2].map((k) => ({ t: k / 1000, values: [k] })));
  assert.equal(waves.last(0.02), null);
  waves.add(Array.from({ length: 40 }, (_, k) => ({ t: (k + 3) / 1000, values: [k] })));
  assert.equal(waves.last(0.02).length, 20);
});

test('one picture of currents that turn and of one that does not', () => {
  // 10 V AC over 10 ohm, and 5 V DC over 5 ohm. The plug is where V1 and V2 are connected
  const text = 'V1 A 0 SIN(0 10 50)\nR1 A 0 10\nV2 B 0 5\nR2 B 0 5\n';
  const net = (name, ...refs) => ({ name, terminals: refs.map((ref) => ({ ref, pads: ['1'] })), ohms: refs.map((_, i) => refs.map((__, k) => (i === k ? 0 : 0.01))) });
  const circuit = new CopperCircuit(text, { nodes: { A: 'A', B: 'B' }, owners: { r1: 'R1', r2: 'R2' }, chip: 'U1' }, [net('A', 'J1', 'R1'), net('B', 'J2', 'R2')]);
  circuit.follow(['board.v(A)', 'board.v(B)', 'board.i(V1)', 'board.i(V2)']);
  const samples = Array.from({ length: 200 }, (_, k) => { const v = 10 * Math.sin((2 * Math.PI * k) / 200 + 0.3); return { t: k * 1e-4, values: [v, 5, -v / 10, -1] }; });
  const moment = circuit.moment(samples);
  const rounded = (name) => moment.get(name).amps.map((x) => Math.round(Math.abs(x) * 1000) / 1000);
  assert.equal(moment.get('A').steady, false);
  assert.deepEqual(rounded('A'), [1, 1], 'at its peak');
  assert.ok(Math.abs(moment.get('A').amps[0] + moment.get('A').amps[1]) < 1e-9, 'what goes in comes out');
  assert.equal(moment.get('B').steady, true);
  assert.deepEqual(moment.get('B').amps.map((x) => Math.round(x * 1000) / 1000), [1, -1], 'in at the plug, out into the resistor');
});
