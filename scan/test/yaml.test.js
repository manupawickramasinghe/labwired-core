import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readYaml } from '../yaml.js';

const plain = (text) => JSON.parse(JSON.stringify(readYaml(text)));

test('the settings file of the plan', () => {
  assert.deepEqual(plain(`# boardscan.yaml
loads:
  - {from: NO, to: NEUTRAL, volts_ac: 230, amps: 10}
mains: [LINE, NEUTRAL, NO, COM]   # NO is a net here, and not "false"
air_celsius: 40
expect:
  - {net: "+3V3", min: 3.2, max: 3.4}
matched:
  - {nets: [USB_DP, USB_DM], ohms: 90, max_difference_mm: 2}
ignore: []
`), {
    loads: [{ from: 'NO', to: 'NEUTRAL', volts_ac: 230, amps: 10 }], mains: ['LINE', 'NEUTRAL', 'NO', 'COM'], air_celsius: 40,
    expect: [{ net: '+3V3', min: 3.2, max: 3.4 }], matched: [{ nets: ['USB_DP', 'USB_DM'], ohms: 90, max_difference_mm: 2 }], ignore: [],
  });
});

test('lists and maps written over several lines, quotes and empty values', () => {
  assert.deepEqual(plain(`ignore:
- rule: kicad/drc/clearance
  parts: [U2]
  reason: "two ends: of the sensor # 1"
-
  rule: 'it''s'
a:
b: true
c: ~
d: {}
`), { ignore: [{ rule: 'kicad/drc/clearance', parts: ['U2'], reason: 'two ends: of the sensor # 1' }, { rule: "it's" }], a: null, b: true, c: null, d: {} });
  assert.deepEqual(plain('\n# nothing\n'), {});
});

test('what it does not know is refused with the line, never guessed', () => {
  for (const [text, line] of [['a: &x 1', 1], ['a: *x', 1], ['a: |\n  b', 1], ['a: 1\na: 2', 2], ['a: [1, 2', 1], ['a: 1\n   b: 2', 2], ['\ta: 1', 1], ['just words', 1], ['a: "x" y', 1], ['a: [1] 2', 1], ['x: {a: 1, a: 2}', 1], ['a: !!js 1', 1]]) {
    assert.throws(() => readYaml(text), new RegExp(`line ${line}`), text);
  }
  const odd = readYaml('__proto__: {ignore: 1}');
  assert.equal(odd.ignore, undefined);
  assert.equal({}.ignore, undefined);
});
