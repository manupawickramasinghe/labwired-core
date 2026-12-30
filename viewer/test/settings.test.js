import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaults, readSettings, saveSettings, withRecent } from '../src/settings.js';

const box = (text) => ({ text, getItem() { return this.text; }, setItem(_, t) { this.text = t; } });

test('settings come back as they were saved', () => {
  const storage = box(null);
  const mine = { theme: 'light', detail: 'light', closed: ['explorer'], sizes: { bottom: 300 }, recent: [{ address: '#/blink', title: 'Blink' }] };
  saveSettings(storage, mine);
  assert.deepEqual(readSettings(storage), mine);
});

test('missing, broken or strange settings fall back to the defaults', () => {
  for (const text of [null, '{', '5', 'null', '{"theme":"pink","detail":3,"closed":"x","sizes":7,"recent":{}}']) assert.deepEqual(readSettings(box(text)), defaults());
  assert.deepEqual(readSettings(undefined), defaults());
  assert.equal(defaults().theme, 'dark');
  const odd = readSettings(box('{"closed":["project","inspector",3],"sizes":{"explorer":9000,"moon":5,"bottom":"x"},"recent":[{"address":"javascript:1","title":"x"},{"address":"#/blink"},null]}'));
  assert.deepEqual([odd.closed, odd.sizes, odd.recent], [['inspector'], { explorer: 480 }, []]);
});

test('recent projects: the last one first, each once, not too many', () => {
  let settings = defaults();
  for (const n of [1, 2, 3, 1, 4, 5, 6, 7, 8, 9]) settings = withRecent(settings, { address: `#/p${n}`, title: `P${n}` });
  assert.deepEqual(settings.recent.map((r) => r.title), ['P9', 'P8', 'P7', 'P6', 'P5', 'P4', 'P1', 'P3']);
});

test('storage that refuses does not stop the page', () => {
  const blocked = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } };
  assert.deepEqual(readSettings(blocked), defaults());
  saveSettings(blocked, defaults());
});
