// The checks before running: for each rule a tiny board with the mistake, one without it, and one where nobody can know.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findProblems, unfedRails, voltsOfName } from '../mcp/problems.js';
import { board, openPretended, part } from './mcp-project.js';

const MINI = 'ESP32-C3-SuperMini';
const chip = (nets, more = {}) => part('U1', 'ESP32-C3 SuperMini', { 2: ['GND', 'GND'], 3: ['+3V3', '3V3'], ...Object.fromEntries(Object.entries(nets).map(([gpio, net]) => [`${10 + Number(gpio)}`, [net, `IO${gpio}`]])), ...more }, MINI);
const module_ = (pads) => part('U1', 'ESP32-C3-WROOM-02', { 1: ['+3V3', '3V3'], 9: ['GND', 'GND'], ...pads }, 'ESP32-C3-WROOM-02');
const look = (...parts) => findProblems(openPretended({ board: board(...parts, part('C99', '100n', { 1: '+3V3', 2: 'GND' })) }).project);
const kinds = (found) => found.findings.map((f) => `${f.severity} ${f.problem} ${f.refs.join(' ')}`);
const skipped = (found, check) => found.checks.find((c) => c.check.includes(check)).not_checked.join('; ');
const led = (ref, plus, minus) => part(ref, 'LED red', { 1: [minus, 'K'], 2: [plus, 'A'] });

test('every finding says what is wrong, what to do and what it rests on', () => {
  const [finding] = look(chip({ 8: 'OUT' }), led('D1', '+3V3', 'GND')).findings;
  assert.deepEqual(Object.keys(finding).sort(), ['do', 'net', 'pin', 'problem', 'refs', 'rests_on', 'says', 'severity']);
  assert.match(finding.says, /D1 has no resistor in series, from \+3V3 to GND\. Nothing limits the current/);
});

test('an LED without a resistor, at a supply, at a pin, in a row, and behind a transistor', () => {
  assert.deepEqual(kinds(look(chip({}), led('D1', '+3V3', 'GND'))), ['error led-without-resistor D1']);
  const atPin = look(chip({ 8: 'OUT' }), led('D1', 'OUT', 'GND'));
  assert.deepEqual(kinds(atPin), ['warning led-without-resistor D1']);
  assert.match(atPin.findings[0].says, /OUT \(GPIO8\) to GND\. Only the pin itself limits the current, with about 34 ohm/);
  assert.deepEqual(kinds(look(chip({}), led('D1', '+12V', 'M'), led('D2', 'M', 'GND'))), ['error led-without-resistor D1 D2']);
  const low = part('Q1', '2N7002', { 1: ['OUT', 'G'], 2: ['GND', 'S'], 3: ['LOW', 'D'] }, 'SOT-23');
  assert.deepEqual(kinds(look(chip({ 8: 'OUT' }), low, led('D1', '+3V3', 'LOW'))), ['error led-without-resistor D1']);
});

test('an LED with a resistor is fine, on either side or in a row, and one that cannot light too', () => {
  const r = part('R1', '330', { 1: 'OUT', 2: 'M' });
  for (const parts of [[r, led('D1', 'M', 'GND')], [r, led('D1', '+3V3', 'M')], [r, led('D1', 'M', 'N'), led('D2', 'N', 'GND')], [led('D1', '+3V3', '+3V3')], [led('D1', 'GND', 'OUT')]]) assert.deepEqual(kinds(look(chip({ 8: 'OUT' }), ...parts)), [], parts.join());
});

test('nothing is said about an LED next to a part without a model', () => {
  const found = look(chip({ 8: 'OUT' }), part('U2', 'XYZ1234', { 1: 'M', 2: 'GND' }), led('D1', '+3V3', 'M'));
  assert.deepEqual(kinds(found), []);
  assert.match(skipped(found, 'LEDs'), /D1: it is not known what U2 next to it does/);
});

const sensor = part('U2', 'BME280', { 1: ['+3V3', 'VDD'], 2: ['GND', 'GND'], 3: ['SDA', 'SDI'], 4: ['SCL', 'SCK'], 5: ['GND', 'SDO'] });
test('an I2C bus without pull-up resistors', () => {
  const [sda, scl] = [part('R1', '4k7', { 1: '+3V3', 2: 'SDA' }), part('R2', '4k7', { 1: '+3V3', 2: 'SCL' })];
  const two = { 6: 'SDA', 7: 'SCL' };
  assert.deepEqual(kinds(look(chip(two), sensor, sda, scl)), []);
  const one = look(chip(two), sensor, sda);
  assert.deepEqual(kinds(one), ['warning i2c-without-pull-up U2']);
  assert.match(one.findings[0].says, /SCL on GPIO7/);
  const unclear = look(chip(two), sensor, sda, part('R2', 'see note', { 1: '+3V3', 2: 'SCL' }));
  assert.deepEqual([kinds(unclear), skipped(unclear, 'I2C')], [[], 'SCL (GPIO7): R2 on this line has no known value']);
});

test('the enable and boot pins of a plain module', () => {
  const pads = { 2: ['EN', 'EN'], 7: ['IO8', 'IO8'], 8: ['BOOT', 'IO9'], 16: ['IO2', 'IO2'] };
  const up = (n, net) => part(`R${n}`, '10k', { 1: '+3V3', 2: net });
  const good = [up(1, 'EN'), up(2, 'IO8'), up(3, 'IO2'), part('C1', '1u', { 1: 'EN', 2: 'GND' }), part('SW1', 'Boot', { 1: 'BOOT', 2: 'GND' })];
  assert.deepEqual(kinds(look(module_(pads), ...good)), []);
  const bare = look(module_(pads), ...good.slice(3));
  assert.deepEqual(bare.findings.map((f) => [f.severity, f.pin]), [['error', 'EN'], ['advice', 'GPIO2'], ['advice', 'GPIO8']]);
  assert.ok(bare.findings.every((f) => /datasheet v2\.5, Table/i.test(f.rests_on)));
  const low = look(module_(pads), ...good, part('R9', '10k', { 1: 'BOOT', 2: 'GND' }));
  assert.match(low.findings[0].says, /R9 pulls GPIO9 low/);
  const unclear = look(module_(pads), ...good.slice(1), part('U5', 'XYZ', { 1: 'EN', 2: 'GND' }));
  assert.deepEqual([kinds(unclear), skipped(unclear, 'enable')], [[], 'EN: it is not known what U5 does to it']);
  const header = look(module_(pads), ...good.slice(0, 2), part('J1', 'pins', { 1: 'IO2', 2: 'GND' }).replace('(property', '(attr dnp) (property'));
  assert.deepEqual([kinds(header), skipped(header, 'enable')], [[], 'GPIO2: it is not known what J1 does to it'], 'headers are soldered on later');
  assert.match(skipped(look(chip({})), 'enable'), /small board of its own/);
});

test('5 V on a pin of 3.3 V, directly and through resistors', () => {
  const r = (n, ohms, a, b) => part(`R${n}`, ohms, { 1: a, 2: b });
  const up = look(chip({ 4: 'IN' }), r(1, '10k', '+5V', 'IN'));
  assert.deepEqual(kinds(up), ['error too-much-voltage R1']);
  assert.match(up.findings[0].says, /GPIO4 gets 5 V: R1 pulls it up to 5 V while nothing drives it low, known from the name of the net \+5V/);
  assert.deepEqual(kinds(look(chip({ 4: '+5V' }))), ['error too-much-voltage ']);
  assert.deepEqual(kinds(look(chip({ 4: 'IN' }), r(1, '10k', '+5V', 'IN'), r(2, '20k', 'IN', 'GND'))), [], 'a divider to 3.33 V');
  assert.match(look(chip({ 4: 'IN' }), r(1, '10k', '+5V', 'IN'), r(2, '30k', 'IN', 'GND')).findings[0].says, /GPIO4 gets 3\.75 V/);
  assert.deepEqual(kinds(look(chip({ 4: 'IN' }), r(1, '10k', '+3V3', 'IN'))), []);
  const unclear = look(chip({ 4: 'IN' }), r(1, '10k', '+5V', 'IN'), part('U2', 'XYZ1234', { 1: 'IN', 2: 'GND' }));
  assert.deepEqual([kinds(unclear), skipped(unclear, 'voltage')], [[], 'GPIO4: R1 joins it to 5 V, but it is not known what U2 does there']);
});

test('the data of a WS2812 on 5 V', () => {
  const strip = (supply, value = 'WS2812B') => part('D1', value, { 1: [supply, 'VDD'], 2: ['', 'DOUT'], 3: ['GND', 'VSS'], 4: ['OUT', 'DIN'] });
  assert.deepEqual(kinds(look(chip({ 8: 'OUT' }), strip('+5V'))), ['warning led-data-too-low D1']);
  assert.deepEqual(kinds(look(chip({ 8: 'OUT' }), strip('+3V3'))), []);
  for (const [supply, value, why] of [['VLED', 'WS2812B', /D1: its supply voltage is not known/], ['+5V', 'SK6812', /D1: no figure/]]) {
    const found = look(chip({ 8: 'OUT' }), strip(supply, value));
    assert.deepEqual(kinds(found), []);
    assert.match(skipped(found, 'data level'), why);
  }
});

test('a circuit without a board is checked as far as it goes, and other chips say what is not known', () => {
  const of = (circuit) => findProblems(openPretended({ circuit }).project);
  assert.deepEqual(kinds(of('V1 3V3 0 3.3\nD1 GPIO8 0 LED\nR1 GPIO4 five 1k\nV2 five 0 5\n.model LED D(IS=1e-18 N=2)')), ['error too-much-voltage R1', 'warning led-without-resistor D1']);
  assert.deepEqual(kinds(of('V1 3V3 0 3.3\nVAC mains 0 SIN(0 325 50)\nR1 mains GPIO4 1meg')), [], 'mains has no steady voltage');
  assert.match(skipped(of('V1 3V3 0 3.3\nR1 GPIO4 0 1k'), 'enable'), /a circuit does not say/);
});

test('the voltage that a name promises, and supplies that nothing feeds', () => {
  for (const [name, volts] of [['+5V', 5], ['/VBUS', 5], ['+3V3', 3.3], ['3.3V', 3.3], ['12V', 12], ['+1V8', 1.8], ['V_SENSE', null], ['5V_EN', null], ['GND', null], [null, null]]) assert.equal(voltsOfName(name), volts, name);
  const open = (...parts) => openPretended({ board: board(chip({}), part('C1', '10u', { 1: '+5V', 2: 'GND' }), ...parts) }).project;
  assert.deepEqual(unfedRails(open()), [{ net: '+5V', node: '+5V', volts: 5 }]);
  assert.match(open().notes.join(' '), /Nothing in this circuit feeds \+5V, so it is at 0 V.*"VPLUG \+5V 0 5"/);
  assert.deepEqual(unfedRails(open(part('U3', 'AMS1117-5.0', { 1: ['GND', 'GND'], 2: ['+5V', 'VO'], 3: ['VIN', 'VI'] }))), []);
});

// an op amp that follows IN, and a regulator for 3.3 V
const amp = (supply) => part('U7', 'MCP6001', { 1: 'OUT', 2: 'GND', 3: 'IN', 4: 'OUT', 5: supply }, 'SOT-23-5');
const divider = [part('R1', '10k', { 1: '+3V3', 2: 'IN' }), part('R2', '10k', { 1: 'IN', 2: 'GND' }), part('R3', '1k', { 1: 'OUT', 2: 'SENSE' })];
const project = (...parts) => openPretended({ board: board(...parts, part('C99', '100n', { 1: '+3V3', 2: 'GND' })) }).project;

test('an op amp on a net that nothing feeds has no supply, and the net with nearly the same name is named', () => {
  const found = look(chip({ 3: 'SENSE' }), amp('+3.3V'), ...divider);
  assert.deepEqual(kinds(found), ['error part-without-supply U7']);
  assert.match(found.findings[0].says, /U7 has no supply: nothing on this board feeds \+3\.3V\. There is another net with nearly the same name, \+3V3\./);
  const { notes, unpowered: [dead] } = project(chip({ 3: 'SENSE' }), amp('+3.3V'), ...divider);
  assert.ok(notes.some((n) => /^U7 has no supply/.test(n)), notes.join(' '));
  // what it drives is not known, also behind a resistor. Its supply and its input are
  assert.deepEqual([dead.ref, dead.certain, [...dead.reach].sort()], ['U7', true, ['out', 'sense']]);
});

test('with a supply there is nothing to say, straight, through a fuse, or from a regulator that is fed', () => {
  assert.deepEqual(kinds(look(chip({ 3: 'SENSE' }), amp('+3V3'), ...divider)), []);
  assert.deepEqual(kinds(look(chip({ 3: 'SENSE' }), amp('VA'), part('FB1', '600R', { 1: '+3V3', 2: 'VA' }), ...divider)), []);
  const regulator = part('U3', 'AMS1117-3.3', { 1: 'GND', 2: 'VREG', 3: '+3V3' }, 'SOT-223');
  assert.deepEqual(kinds(look(chip({ 3: 'SENSE' }), amp('VREG'), regulator, ...divider)), []);
});

test('a supply from a connector or an unknown part may be there: a warning, with what to add', () => {
  const [plugged] = look(chip({ 3: 'SENSE' }), amp('+5V'), part('J1', 'plug', { 1: '+5V', 2: 'GND' }), ...divider).findings;
  assert.deepEqual([plugged.severity, plugged.problem], ['warning', 'part-without-supply']);
  assert.match(plugged.do, /VPLUG \+5V 0 5/);
  assert.equal(look(chip({ 3: 'SENSE' }), amp('VX'), part('U9', 'XYZ1234', { 1: 'VX', 2: 'GND' }), ...divider).findings[0].severity, 'warning');
});

test('a value that disagrees with the part number is said when the board is opened', () => {
  const r8 = part('R8', '1k', { 1: '+3V3', 2: 'GND' }).replace('(property "Value"', '(property "MPN" "0603WAF1002T5E") (property "Value"');
  const found = look(chip({}), r8);
  assert.deepEqual(kinds(found), ['warning value-and-part-number R8']);
  assert.match(found.findings[0].says, /R8 has the value 1k, but its part number 0603WAF1002T5E is one of 10 kohm/);
  assert.ok(project(chip({}), r8).notes.some((n) => /^R8 has the value 1k/.test(n)));
  assert.deepEqual(kinds(look(chip({}), r8.replace('"1k"', '"10k"'))), []);
});
