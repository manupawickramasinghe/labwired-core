import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Board, partName, pinPosition } from '../src/board.js';

const { models } = JSON.parse(readFileSync(new URL('../../models3d/models.json', import.meta.url)));
const c3 = () => new Board(models.find((m) => m.id === 'esp32-c3-supermini'));
const led = (board, key) => board.leds.find((l) => l.key === key);

test('the blue LED is wired to 3.3 V, so it lights when GPIO8 is low', () => {
  const board = c3();
  const blue = led(board, 'led_user');
  assert.equal(board.isLit(blue), false, 'off while nothing drives the pin');
  board.setLevel(8, 1);
  assert.equal(board.isLit(blue), false);
  board.setLevel(8, 0);
  assert.equal(board.isLit(blue), true);
  board.setLevel(8, null);
  assert.equal(board.isLit(blue), false);
});

test('an LED wired to ground lights when its pin is high', () => {
  const model = structuredClone(c3().model);
  model.parts.led_user.active = 'high';
  const board = new Board(model);
  board.setLevel(8, 0);
  assert.equal(board.isLit(led(board, 'led_user')), false);
  board.setLevel(8, 1);
  assert.equal(board.isLit(led(board, 'led_user')), true);
});

test('the power LED does not depend on any pin', () => {
  assert.equal(c3().isLit(led(c3(), 'led_power')), true);
});

test('listeners hear changes only, and can stop listening', () => {
  const board = c3();
  const heard = [];
  const stop = board.onChange((gpio, level) => heard.push([gpio, level]));
  board.setLevel(10, 1);
  board.setLevel(10, 1);
  board.setLevel(10, 0);
  stop();
  board.setLevel(10, 1);
  assert.deepEqual(heard, [[10, 1], [10, 0]]);
});

test('pins the board does not have, and levels that do not exist, are refused', () => {
  assert.throws(() => c3().setLevel(11, 1), /no GPIO11/);
  assert.throws(() => c3().setLevel(8, true), TypeError);
});

test('the C3 SuperMini has 13 GPIOs', () => {
  assert.deepEqual(c3().gpios, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 21]);
});

test('5V is next to the USB connector and GPIO0 is at the far end', () => {
  const { model } = c3();
  const at = (name) => pinPosition(model, model.pins.find((p) => p.name === name));
  assert.ok(at('5V')[2] < -0.009 && at('IO0')[2] > 0.008);
  assert.ok(at('IO5')[0] < 0 && at('5V')[0] > 0);
});

test('part names lose only their finish', () => {
  assert.equal(partName('USB1 USB-C 16-pin receptacle, steel'), 'USB1 USB-C 16-pin receptacle');
  assert.equal(partName('PCB FR4 black, pcb'), 'PCB FR4 black');
});

test('every board: its LEDs, its pins and its hints work, and nothing is guessed', () => {
  assert.equal(models.length, 7);
  for (const model of models) {
    const board = new Board(model);
    for (const gpio of model.gpios ?? []) assert.ok(board.gpios.includes(gpio), `${model.id} ${gpio}`);
    for (const part of Object.values(model.parts)) if (part.gpio !== undefined) assert.ok(board.gpios.includes(part.gpio), `${model.id} ${part.name}`);
    for (const level of [null, 0, 1]) {
      for (const gpio of board.gpios) board.setLevel(gpio, level);
      for (const l of board.leds) {
        const lit = l.on ? l.on === 'always' : l.kind !== 'ws2812' && Boolean(l.active) && level === (l.active === 'low' ? 0 : 1);
        assert.equal(board.isLit(l), lit, `${model.id} ${l.name} at ${level}`);
      }
    }
  }
  const hints = (id) => new Board(models.find((m) => m.id === id)).hints.join(' ');
  assert.equal(hints('esp32-c3-supermini'), 'The LED on GPIO8 lights when the pin is low.');
  assert.match(hints('esp32-s3-supermini'), /^The LED on GPIO48 lights when the pin is high\. The RGB LED on GPIO48 needs data/);
  assert.match(hints('esp32-c6-supermini'), /^The LED on GPIO15 lights when the pin is high/);
  assert.match(hints('esp32-h2-supermini'), /^The LED on GPIO13 lights when the pin is high/);
  const unknown = structuredClone(models.find((m) => m.id === 'esp32-h2-supermini'));
  delete unknown.parts.led_user.active;
  assert.match(new Board(unknown).hints[0], /GPIO13 stays dark here: it is not known/);
});
