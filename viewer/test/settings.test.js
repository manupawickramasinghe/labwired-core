import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaults, readSettings, saveSettings } from '../src/settings.js';

const box = (text) => ({ text, getItem() { return this.text; }, setItem(_, t) { this.text = t; } });

test('settings come back as they were saved', () => {
  const storage = box(null);
  saveSettings(storage, { theme: 'dark', detail: 'light', closed: ['project'] });
  assert.deepEqual(readSettings(storage), { theme: 'dark', detail: 'light', closed: ['project'] });
});

test('missing, broken or strange settings fall back to the defaults', () => {
  for (const text of [null, '{', '5', 'null', '{"theme":"pink","detail":3,"closed":"x"}']) assert.deepEqual(readSettings(box(text)), defaults());
  assert.deepEqual(readSettings(undefined), defaults());
});

test('storage that refuses does not stop the page', () => {
  const blocked = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } };
  assert.deepEqual(readSettings(blocked), defaults());
  saveSettings(blocked, defaults());
});
