// MCP tools backed by `labwired-spice` (ac_sweep, part_sensitivity).
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Session } from '../mcp/session.js';
import { toolsFor } from '../mcp/tools.js';
import { mistakes } from '../src/schema.js';

const made = [];
after(() => { for (const folder of made) rmSync(folder, { recursive: true, force: true }); });

const RC_NETLIST = 'V1 in 0 AC 1\nR1 in out 1k\nC1 out 0 1u\n';
const RC_FC = 1 / (2 * Math.PI * 1000 * 1e-6);

function makeFakeSpice() {
  const folder = mkdtempSync(join(tmpdir(), 'viewer-spice-fake-'));
  made.push(folder);
  const script = join(folder, 'fake-spice.js');
  writeFileSync(script, `#!/usr/bin/env node
const args = process.argv.slice(2);
const cmd = args[1];
const fc = 1 / (2 * Math.PI * 1000 * 1e-6);
if (cmd === 'ac') {
  const node = args[3];
  let freqs;
  if (args[4] === '--sweep') {
    const [, start, stop, count] = [args[5], Number(args[6]), Number(args[7]), Number(args[8])];
    freqs = [];
    for (let k = 0; ; k += 1) {
      const f = start * Math.pow(10, k / count);
      if (f > stop * (1 + 1e-9)) break;
      freqs.push(f);
    }
  } else {
    freqs = args.slice(4).map(Number);
  }
  const points = freqs.map((hz) => {
    const ratio = hz / fc;
    const mag = 1 / Math.hypot(1, ratio);
    return { hz, mag, db: 20 * Math.log10(mag), phase_deg: -Math.atan(ratio) * (180 / Math.PI) };
  });
  process.stdout.write(JSON.stringify({ command: 'ac', node, points }));
} else if (cmd === 'parts') {
  const node = args[3];
  const freq = args[4] === 'dc' ? 'dc' : Number(args[4]);
  process.stdout.write(JSON.stringify({
    command: 'parts',
    node,
    frequency: freq,
    base_value: freq === 'dc' ? 1.0 : 0.70710678,
    sensitivities: [{ part: 'R1', delta_pct: -0.5 }, { part: 'C1', delta_pct: -0.5 }],
  }));
} else {
  process.exit(2);
}
`);
  chmodSync(script, 0o755);
  return { folder, script };
}

function closedSession(root) {
  return Object.assign(Object.create(Session.prototype), { root });
}

async function withEnv(key, value, fn) {
  const prev = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete process.env[key];
    else process.env[key] = prev;
  }
}

const find = (name, session) => toolsFor(session).find((t) => t.name === name);

test('ac_sweep and part_sensitivity are registered with valid schemas and work without an open project', async () => {
  const { folder, script } = makeFakeSpice();
  const session = closedSession(folder);
  const sweep = find('ac_sweep', session);
  const sens = find('part_sensitivity', session);
  assert.ok(sweep && sens);

  await withEnv('LABWIRED_SPICE', script, async () => {
    const sweepRes = await sweep.handler({
      netlist: RC_NETLIST,
      node: 'out',
      sweep: { kind: 'dec', start_hz: 1, stop_hz: 10_000, points: 40 },
    });
    assert.deepEqual(mistakes(sweep.outputSchema, sweepRes.structuredContent), []);
    assert.equal(sweepRes.structuredContent.ok, true);
    assert.ok(Math.abs(sweepRes.structuredContent.bode.high_3db_hz / RC_FC - 1) < 0.001);
    assert.match(sweepRes.text, /-3 dB/i);

    const explicitRes = await sweep.handler({ netlist: RC_NETLIST, node: 'out', frequencies: [50, 1000] });
    assert.deepEqual(mistakes(sweep.outputSchema, explicitRes.structuredContent), []);
    assert.equal(explicitRes.structuredContent.points.length, 2);

    const sensRes = await sens.handler({ netlist: RC_NETLIST, node: 'out', frequency: 159.15 });
    assert.deepEqual(mistakes(sens.outputSchema, sensRes.structuredContent), []);
    assert.equal(sensRes.structuredContent.ok, true);
    assert.deepEqual(sensRes.structuredContent.sensitivities.map((s) => s.part), ['R1', 'C1']);
    assert.match(sensRes.text, /R1/);
  });
});

test('spice tools read circuit files only inside session.root and reject ambiguous inputs', async () => {
  const { folder, script } = makeFakeSpice();
  writeFileSync(join(folder, 'rc.cir'), RC_NETLIST);
  const session = closedSession(folder);
  const sweep = find('ac_sweep', session);
  const sens = find('part_sensitivity', session);

  await withEnv('LABWIRED_SPICE', script, async () => {
    const fromFile = await sweep.handler({ circuit: 'rc.cir', node: 'out', frequencies: [100] });
    assert.equal(fromFile.structuredContent.ok, true);
    await assert.rejects(sweep.handler({ circuit: '../outside.cir', node: 'out', frequencies: [100] }), /No file|outside/i);
    await assert.rejects(sweep.handler({ node: 'out', frequencies: [100] }), /netlist.*circuit/i);
    await assert.rejects(sweep.handler({ netlist: RC_NETLIST, circuit: 'rc.cir', node: 'out', frequencies: [100] }), /not both/i);
    await assert.rejects(sweep.handler({ netlist: RC_NETLIST, node: 'out' }), /frequencies.*sweep/i);
    await assert.rejects(sweep.handler({ netlist: RC_NETLIST, node: 'out', frequencies: [100], sweep: { kind: 'dec', start_hz: 10, stop_hz: 100, points: 5 } }), /not both/i);
    await assert.rejects(sens.handler({ netlist: RC_NETLIST, node: 'out', frequency: 'invalid' }), /frequency/i);
  });
});

test('spice tools report not checked honestly when labwired-spice is unavailable', async () => {
  const { folder } = makeFakeSpice();
  const session = closedSession(folder);
  const sweep = find('ac_sweep', session);
  const sens = find('part_sensitivity', session);

  await withEnv('LABWIRED_SPICE', '/nowhere/labwired-spice', async () => {
    const s1 = await sweep.handler({ netlist: RC_NETLIST, node: 'out', frequencies: [100] });
    assert.deepEqual(mistakes(sweep.outputSchema, s1.structuredContent), []);
    assert.equal(s1.structuredContent.ok, false);
    assert.equal(s1.structuredContent.not_checked.check, 'spice');
    assert.equal(s1.structuredContent.not_checked.important, false);
    assert.match(s1.text, /not checked/i);

    const s2 = await sens.handler({ netlist: RC_NETLIST, node: 'out', frequency: 'dc' });
    assert.deepEqual(mistakes(sens.outputSchema, s2.structuredContent), []);
    assert.equal(s2.structuredContent.ok, false);
    assert.equal(s2.structuredContent.not_checked.check, 'spice');
    assert.match(s2.text, /not checked/i);
  });
});
