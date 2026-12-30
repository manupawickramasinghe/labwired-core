// The colours of the results: even to the eye, also for colour-blind people.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHANNELS, inkOn, labOf, rgbAt, rgbFrom } from '../src/colour-scales.js';

const NAMES = ['amount', 'warm'];
const PLACES = Array.from({ length: 21 }, (_, i) => i / 20);
const away = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));

// How red-blind, green-blind and blue-blind people see linear light: Machado, Oliveira and Fernandes, 2009, at full strength
const BLIND = {
  red: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  green: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  blue: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
const asSeen = (rgb, matrix) => {
  const light = rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return matrix.map((row) => Math.min(1, Math.max(0, row.reduce((sum, m, k) => sum + m * light[k], 0)))).map((v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
};

test('the way to a colour and back is the same: white, grey and red', () => {
  assert.deepEqual(rgbFrom(1, 0, 0), [255, 255, 255]);
  assert.deepEqual(rgbFrom(0, 0, 0), [0, 0, 0]);
  const [l, a, b] = labOf([255, 0, 0]); // 0.62796, 0.22486, 0.12585 in the paper on OKLab
  assert.ok(away([l, a, b], [0.62796, 0.22486, 0.12585]) < 1e-4);
  assert.deepEqual(rgbFrom(l, Math.hypot(a, b) - 1e-5, (Math.atan2(b, a) * 180) / Math.PI), [255, 0, 0]);
});

test('lightness rises in even steps', () => {
  for (const name of NAMES) {
    const light = PLACES.map((t) => labOf(rgbAt(name, t))[0]);
    const steps = light.slice(1).map((l, i) => l - light[i]);
    const even = (light.at(-1) - light[0]) / steps.length;
    assert.ok(light.at(-1) - light[0] > 0.6, `${name} uses most of the way from dark to light`);
    for (const step of steps) assert.ok(Math.abs(step - even) < 0.12 * even, `${name}: a step of ${step}, and ${even} on average`);
  }
});

test('equal steps look about equally different, and none is lost', () => {
  for (const name of NAMES) {
    const seen = PLACES.map((t) => labOf(rgbAt(name, t)));
    const steps = seen.slice(1).map((lab, i) => away(lab, seen[i]));
    assert.ok(Math.max(...steps) < 2.2 * Math.min(...steps), `${name}: ${steps.map((s) => s.toFixed(3))}`);
  }
});

test('colour-blind people see the same order', () => {
  for (const name of NAMES) {
    for (const [kind, matrix] of Object.entries(BLIND)) {
      const light = PLACES.map((t) => labOf(asSeen(rgbAt(name, t), matrix))[0]);
      for (let i = 1; i < light.length; i++) assert.ok(light[i] > light[i - 1] + 0.008, `${name}, ${kind}-blind, at ${PLACES[i]}`);
    }
  }
});

test('beyond the ends the end colours stay, and lines on a colour can be seen', () => {
  for (const name of NAMES) {
    assert.deepEqual(rgbAt(name, -3), rgbAt(name, 0));
    assert.deepEqual(rgbAt(name, 7), rgbAt(name, 1));
    assert.equal(inkOn(rgbAt(name, 0)), '#ffffff');
    assert.equal(inkOn(rgbAt(name, 1)), '#14171b');
  }
});

test('the four channels of the oscilloscope can be told apart, also by colour-blind people', () => {
  const rgb = CHANNELS.map((c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16)));
  for (const see of [(c) => c, ...Object.values(BLIND).map((m) => (c) => asSeen(c, m))]) {
    rgb.forEach((a, i) => rgb.slice(i + 1).forEach((b, k) => assert.ok(away(labOf(see(a)), labOf(see(b))) > 0.1, `${CHANNELS[i]} and ${CHANNELS[i + 1 + k]}: ${away(labOf(see(a)), labOf(see(b)))}`)));
  }
});
