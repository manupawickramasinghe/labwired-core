import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, numbers, one, parse } from '../src/sexpr.js';

test('lists, words and quoted text', () => {
  assert.deepEqual(parse('\uFEFF(a 1 "b c" (d "e)(" -2.5) (d))\n'), ['a', '1', 'b c', ['d', 'e)(', '-2.5'], ['d']]);
  assert.deepEqual(parse(String.raw`(a "say \"hi\"\n" "back\\slash" "")`), ['a', 'say "hi"\n', 'back\\slash', '']);
});

test('text that is cut short, or is something else, gives null', () => {
  for (const text of ['', 'hello', '(a (b)', '(a))', '(a) (b)', '(a "b', 'x (a)', '(a) x']) assert.equal(parse(text), null, text);
});

test('finding lists inside a list', () => {
  const list = parse('(pad "1" (at 1 -2 90) (net "A") (net "B"))');
  assert.deepEqual(numbers(one(list, 'at')), [1, -2, 90]);
  assert.deepEqual(all(list, 'net').map((n) => n[1]), ['A', 'B']);
  assert.deepEqual(one(list, 'nothing'), []);
});

test('a large file is read quickly, and deep nesting does not overflow', () => {
  const many = `(a ${'(segment (start 1.5 2.5) (end 3 4) (net "GND")) '.repeat(60_000)})`;
  const from = performance.now();
  assert.equal(parse(many).length, 60_001);
  assert.ok(performance.now() - from < 3000);
  assert.ok(parse('('.repeat(50_000) + 'a' + ')'.repeat(50_000)));
});
