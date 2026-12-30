import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSupplyName, voltsOfNet } from '../src/net-names.js';

test('the volts that a name says, and nothing where it does not', () => {
  for (const [name, volts] of [['+5V', 5], ['/power/+3V3', 3.3], ['VCC_3V3', 3.3], ['3.3VA', 3.3], ['-12V', -12], ['VBUS', 5], ['+24V', 24], ['5V_USB', 5]]) assert.equal(voltsOfNet(name), volts, name);
  for (const name of ['5V_EN', '3V3_PG', 'VBUS_DET', 'SDA_3V3', 'GND', 'VBAT', 'LED', 'Net-(U1-5V)', 'unconnected-(U1-3V3-Pad2)', '', null, '1000V']) assert.equal(voltsOfNet(name), null, String(name));
  for (const name of ['VIN', 'VBAT', '+BATT', 'VMOTOR']) assert.ok(isSupplyName(name), name);
  for (const name of ['+5V', 'VIN_SENSE', 'SDA']) assert.ok(!isSupplyName(name), name);
});
