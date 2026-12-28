import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plain } from '../src/plain.js';

test('maps become objects at every depth, and other values stay as they are', () => {
  const answer = new Map([['cursor', 2], ['edges', [new Map([['ch', 0], ['state', 'z']])]], ['initial', [null]]]);
  assert.deepEqual(plain(answer), { cursor: 2, edges: [{ ch: 0, state: 'z' }], initial: [null] });
  assert.equal(plain(7), 7);
  assert.equal(plain(null), null);
  const bytes = new Uint8Array([1, 2]);
  assert.equal(plain(bytes), bytes);
});
