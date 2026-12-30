import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lenient, mistakes } from '../src/schema.js';

const schema = {
  type: 'object', required: ['ms'], additionalProperties: false,
  properties: {
    ms: { type: 'number', exclusiveMinimum: 0, maximum: 100, description: 'How long' }, on: { type: 'boolean' }, mode: { type: 'string', enum: ['dc', 'ac'] }, volts: { type: ['number', 'null'] },
    nodes: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 2 }, tests: { type: 'array', items: { type: 'object', required: ['type'], properties: { type: { type: 'string' }, max: { type: 'number' } } } },
  },
};

test('each mistake is one sentence that names the place', () => {
  assert.deepEqual(mistakes(schema, { ms: 5, on: true, mode: 'dc', volts: null, nodes: ['A'], tests: [{ type: 'x', more: 1 }] }), []);
  assert.deepEqual(mistakes(schema, {}), ['"ms" is missing (How long)']);
  assert.deepEqual(mistakes(schema, { ms: 'fast', node: 1 }), ['there is no "node" here, only ms, on, mode, volts, nodes, tests', '"ms" must be a number, not "fast"']);
  assert.deepEqual(mistakes(schema, { ms: 0 }), ['"ms" must be more than 0, not 0']);
  assert.deepEqual(mistakes(schema, { ms: 101 }), ['"ms" must be at most 100, not 101']);
  assert.deepEqual(mistakes(schema, { ms: 1, mode: 'xy', volts: 'a' }), ['"mode" must be "dc" or "ac", not "xy"', '"volts" must be a number or null, not "a"']);
  assert.deepEqual(mistakes(schema, { ms: 1, nodes: [] }), ['"nodes" needs at least 1']);
  assert.deepEqual(mistakes(schema, { ms: 1, tests: [{ type: 'x' }, { max: 1 }] }), ['"tests[1].type" is missing']);
  assert.deepEqual(mistakes({ type: 'number' }, NaN).length, 1);
});

test('what an agent nearly got right is put right, and nothing else', () => {
  assert.deepEqual(lenient(schema, { ms: '5', on: 'true', nodes: 'A', mode: null, tests: '[{"type":"x","max":"3"}]' }), { ms: 5, on: true, nodes: ['A'], tests: [{ type: 'x', max: 3 }] });
  assert.deepEqual(lenient(schema, { ms: 'fast', on: 'maybe', tests: '[oops' }), { ms: 'fast', on: 'maybe', tests: ['[oops'] });
  assert.deepEqual(lenient(schema, { nodes: [3] }), { nodes: ['3'] });
  assert.deepEqual(lenient(schema, { ms: '' }), { ms: '' }, 'nothing is not 0');
  assert.deepEqual(lenient(schema, { strange: 1 }), { strange: 1 });
});
