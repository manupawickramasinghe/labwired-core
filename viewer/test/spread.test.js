import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runSensitivity, sensitivityTableHtml } from '../src/spread.js';

test('runSensitivity calls engine.spice_parts, ranks by magnitude, and falls back honestly', async () => {
  const missing = await runSensitivity({}, 'V1 in 0 5\nR1 in out 1k\nR2 out 0 1k\n', 'out', 'dc');
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /spice_parts/i);

  const badFreq = await runSensitivity({ spice_parts: () => '{}' }, 'V1 in 0 5\n', 'out', '-5');
  assert.equal(badFreq.ok, false);
  assert.match(badFreq.reason, /dc|frequency/i);

  let seen;
  const engine = {
    spice_parts(netlist, node, freqOrDc) {
      seen = { netlist, node, freqOrDc };
      return JSON.stringify({
        command: 'parts',
        node,
        frequency: 50,
        base_value: 0.3541156,
        sensitivities: [
          { part: 'RFB', delta_pct: 0.12 },
          { part: 'CA', delta_pct: 0.99 },
          { part: 'RF', delta_pct: -0.45 },
          { part: 'C2A', delta_pct: -0.95 },
        ],
      });
    },
  };
  const res = await runSensitivity(engine, 'netlist', 'AD', 50);
  assert.equal(res.ok, true);
  assert.deepEqual(seen, { netlist: 'netlist', node: 'AD', freqOrDc: '50' });
  assert.deepEqual(res.sensitivities.map((s) => s.part), ['CA', 'C2A', 'RF', 'RFB']);

  const dcRes = await runSensitivity({
    spice_parts(_n, node, freq) {
      assert.equal(freq, 'dc');
      return JSON.stringify({ command: 'parts', node, frequency: 'dc', base_value: 2.5, sensitivities: [{ part: 'R1', delta_pct: -0.5 }, { part: 'R2', delta_pct: 0.5 }] });
    },
  }, 'netlist', 'out');
  assert.equal(dcRes.ok, true);
  assert.equal(dcRes.frequency, 'dc');

  const throwing = await runSensitivity({ spice_parts: () => { throw new Error("'gnd' is at zero"); } }, 'netlist', 'gnd', 'dc');
  assert.equal(throwing.ok, false);
  assert.match(throwing.reason, /zero/i);
});

test('sensitivityTableHtml renders escaped ranked horizontal bars and highlights top contributors', () => {
  const html = sensitivityTableHtml({
    ok: true,
    node: '<out&1>',
    frequency: 50,
    base_value: 0.3541,
    sensitivities: [
      { part: 'CA<x>', delta_pct: 0.99 },
      { part: 'C2A', delta_pct: -0.95 },
      { part: 'RF', delta_pct: -0.2 },
    ],
  });
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<out&1>/);
  assert.match(html, /&lt;out&amp;1&gt;/);
  assert.match(html, /CA&lt;x&gt;/);
  assert.match(html, /\+1% moves it/);
  assert.match(html, /\+0\.9900%/);
  assert.match(html, /-0\.9500%/);
  assert.match(html, /class="[^"]*\btop\b[^"]*"/);
  assert.match(html, /class="[^"]*\bpos\b[^"]*"/);
  assert.match(html, /class="[^"]*\bneg\b[^"]*"/);

  // Ordering check: CA appears before C2A, which appears before RF.
  assert.ok(html.indexOf('CA&lt;x&gt;') < html.indexOf('C2A'));
  assert.ok(html.indexOf('C2A') < html.indexOf('RF'));

  const fallbackHtml = sensitivityTableHtml({ ok: false, reason: '<img src=x onerror=alert(1)>' });
  assert.doesNotMatch(fallbackHtml, /<img/i);
  assert.match(fallbackHtml, /&lt;img src=x onerror=alert\(1\)&gt;/);

  const emptyHtml = sensitivityTableHtml({ ok: true, node: 'out', frequency: 'dc', base_value: 2.5, sensitivities: [] });
  assert.match(emptyHtml, /No passive parts/i);
});
