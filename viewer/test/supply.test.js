import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Board } from '../src/board.js';
import { supplyText } from '../src/supply.js';

const at = (vdd_volts, more = {}) => supplyText({ vdd_volts, held_in_reset: false, reset_volts: 2.51, brown_out_resets: 0, power_on_resets: 1, ...more });

test('says what the supply does to the chip', () => {
  assert.equal(at(3.3), 'Running.'); // the very first start is not a restart
  assert.equal(at(2.7), 'Running, but the datasheet asks for at least 3.0 V.');
  assert.equal(at(2.2, { held_in_reset: true }), 'Held in reset: 2.20 V is below about 2.51 V.');
  assert.equal(at(3.3, { brown_out_resets: 1 }), 'Running. Restarted once by its supply.');
  assert.equal(at(3.3, { brown_out_resets: 2, power_on_resets: 2 }), 'Running. Restarted 3 times by its supply.');
  assert.equal(at(0, { held_in_reset: true, power_on_resets: 0 }), 'Held in reset: 0.00 V is below about 2.51 V.');
});

test('no LED lights without voltage, not even the power LED', () => {
  const { models } = JSON.parse(readFileSync(new URL('../../models3d/models.json', import.meta.url)));
  const board = new Board(models[0]);
  board.setLevel(8, 0);
  const lit = () => board.leds.map((led) => board.isLit(led));
  assert.deepEqual(lit(), [true, true]);
  board.supply = 1.5;
  assert.deepEqual(lit(), [false, false]);
});
