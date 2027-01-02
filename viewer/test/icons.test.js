import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ICONS, icon } from '../src/icons.js';

const NEEDED = [
  'run', 'pause', 'restart', 'step', 'speed', 'stop',
  'open', 'import', 'save', 'edit', 'file', 'github-link', 'start-page',
  'result', 'temperature', 'parts-temperature', 'parts-heat', 'heat-flow', 'current-density', 'current-flow', 'voltage-drop', 'impedance', 'none',
  'probe', 'voltmeter', 'ammeter', 'scope', 'clear',
  'fit', 'view-top', 'view-bottom', 'view-three-quarter', 'turn-over', 'pin-names', 'zoom-in', 'zoom-out',
  'explorer', 'inspector', 'console', 'search', 'settings', 'keys', 'help', 'info', 'theme', 'menu', 'more',
  'part', 'net', 'pin', 'led', 'button', 'sensor', 'display', 'supply', 'strip', 'noise', 'wifi',
  'ok', 'warning', 'error', 'close', 'add', 'chevron-right', 'chevron-down', 'chevron-up',
  'external', 'copy', 'download', 'lock', 'unlock', 'eye', 'eye-off', 'filter', 'freeze', 'cursors', 'trigger',
];

const fakeDocument = () => ({
  createElementNS(ns, tag) {
    const attrs = {};
    const children = [];
    return {
      ns,
      tag,
      attrs,
      children,
      textContent: '',
      setAttribute(name, value) { attrs[name] = String(value); },
      getAttribute(name) { return attrs[name] ?? null; },
      appendChild(child) { children.push(child); return child; },
    };
  },
});

const withFakeDocument = (fn) => {
  const previous = globalThis.document;
  globalThis.document = fakeDocument();
  try {
    return fn();
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
};

test('every needed icon exists and each markup string is unique', () => {
  for (const name of NEEDED) {
    assert.equal(Object.hasOwn(ICONS, name), true, `missing icon "${name}"`);
    assert.equal(typeof ICONS[name], 'string');
    assert.ok(ICONS[name].length > 0, `empty icon "${name}"`);
  }
  const markups = Object.values(ICONS);
  assert.equal(new Set(markups).size, markups.length, 'duplicate icon markup');
});

test('every icon uses 1 to 4 crisp shapes inside 0..16 with no forbidden markup', () => {
  const allowedTags = new Set(['path', 'line', 'circle', 'rect']);
  const forbidden = ['<text', 'url(', 'style', 'http'];
  for (const [name, markup] of Object.entries(ICONS)) {
    const lower = markup.toLowerCase();
    for (const bad of forbidden) {
      assert.equal(lower.includes(bad), false, `${name} contains "${bad}"`);
    }
    const shapes = [...markup.matchAll(/<([a-z]+)\s+([^>]+?)\/>/g)];
    assert.ok(shapes.length >= 1 && shapes.length <= 4, `${name} has ${shapes.length} shapes`);
    assert.equal(shapes.map((m) => m[0]).join(''), markup, `${name} has unexpected markup outside shapes`);

    for (const [raw, tag, attrs] of shapes) {
      assert.equal(allowedTags.has(tag), true, `${name} uses <${tag}>`);
      const values = [...attrs.matchAll(/([a-z][a-z0-9-]*)="([^"]*)"/g)];
      assert.ok(values.length > 0, `${name} has a shape without attributes`);
      for (const [, , value] of values) {
        for (const match of value.matchAll(/[+-]?\d+(?:\.\d+)?/g)) {
          const n = Number(match[0]);
          assert.ok(n >= 0 && n <= 16, `${name}: ${n} in ${raw} is outside 0..16`);
          assert.equal((n * 2) % 1, 0, `${name}: ${n} in ${raw} is not on a whole or half pixel`);
        }
      }
      const map = Object.fromEntries(values.map(([, k, v]) => [k, v]));
      if (tag === 'line') {
        for (const k of ['x1', 'y1', 'x2', 'y2']) {
          const n = Number(map[k]);
          assert.ok(n >= 1.25 && n <= 14.75, `${name}: ${k}=${n} leaves less than 1 px at the edge`);
        }
      } else if (tag === 'rect') {
        const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((k) => Number(map[k]));
        assert.ok(x >= 1.25 && y >= 1.25 && x + w <= 14.75 && y + h <= 14.75, `${name}: rect reaches the edge`);
      } else if (tag === 'circle') {
        const [cx, cy, r] = ['cx', 'cy', 'r'].map((k) => Number(map[k]));
        assert.ok(cx - r >= 1.25 && cy - r >= 1.25 && cx + r <= 14.75 && cy + r <= 14.75, `${name}: circle reaches the edge`);
      }
    }
  }
});

test('icon() builds the SVG element with a tiny document stand-in and rejects unknown names', () => {
  withFakeDocument(() => {
    const plain = icon('run');
    assert.equal(plain.ns, 'http://www.w3.org/2000/svg');
    assert.equal(plain.tag, 'svg');
    assert.deepEqual(plain.attrs, {
      class: 'icon',
      viewBox: '0 0 16 16',
      width: '16',
      height: '16',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    assert.equal(plain.children.some((c) => c.tag === 'title'), false);

    const labelled = icon('temperature', 'Board temperature');
    assert.equal(labelled.attrs.role, 'img');
    assert.equal(labelled.attrs['aria-hidden'], undefined);
    assert.equal(labelled.children[0].ns, 'http://www.w3.org/2000/svg');
    assert.equal(labelled.children[0].tag, 'title');
    assert.equal(labelled.children[0].textContent, 'Board temperature');

    for (const [name, markup] of Object.entries(ICONS)) {
      const svg = icon(name);
      const rebuilt = svg.children
        .map((c) => `<${c.tag} ${Object.entries(c.attrs).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`)
        .join('');
      assert.equal(rebuilt, markup, `${name} did not round-trip through createElementNS`);
    }

    assert.throws(() => icon('missing-icon'), /missing-icon/);
    assert.throws(() => icon('toString'), /toString/);
  });
});
