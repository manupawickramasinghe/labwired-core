// The copper in the circuit must not take away what the page shows of the parts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CopperCircuit } from '../src/copper-circuit.js';
import { connectCircuit } from '../src/circuit.js';

test('a part keeps its temperature and an LED its light when the copper is in the circuit', () => {
  const text = 'V1 IN 0 5\nR1 IN GPIO3 10k\nR2 IN 0 100\nR3 IN A 1k\nD1 A 0 LED\n.model LED D(IS=1e-18 N=2)\n.end';
  const parts = {
    leds: [{ ref: 'D1', element: 'D1', word: 'red' }],
    warm: [{ ref: 'R2', value: '100', footprint: 'R_0805', id: '100', led: false, elements: ['R2'] }],
  };
  const net = { name: 'IN', terminals: [{ ref: 'J1' }, { ref: 'R2' }], ohms: [[0, 0.05], [0.05, 0]] };
  const owners = { v1: 'J1', r1: 'J1', r2: 'R2', r3: 'J1', d1: 'D1' };
  const { text: withCopper, included } = new CopperCircuit(text, { nodes: { IN: 'IN' }, owners, chip: null }, [net]).withCopper(new Map([['IN', 1]]));
  assert.deepEqual(included, ['IN']);
  assert.match(withCopper, /^R2 cu_IN_1 0/m);
  const [plain, copper] = [text, withCopper].map((t) => connectCircuit(t, parts).circuit);
  assert.equal(plain.heat.length, 1);
  assert.deepEqual(copper.heat, plain.heat);
  assert.deepEqual(copper.lamps, plain.lamps);
});
