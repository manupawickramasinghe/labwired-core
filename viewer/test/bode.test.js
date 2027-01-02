import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodeSummary, bodeSvg, runBode } from '../src/bode.js';

const RC_FC = 1 / (2 * Math.PI * 1000 * 1e-6);

function rcPoints(startHz = 1, stopHz = 100_000, pointsPerDec = 40) {
  const out = [];
  for (let k = 0; ; k += 1) {
    const hz = startHz * Math.pow(10, k / pointsPerDec);
    if (hz > stopHz * (1 + 1e-9)) break;
    const ratio = hz / RC_FC;
    const mag = 1 / Math.hypot(1, ratio);
    out.push({ hz, mag, db: 20 * Math.log10(mag), phase_deg: -Math.atan(ratio) * (180 / Math.PI) });
  }
  return out;
}

function bandpassPoints() {
  const f0 = 1000;
  const q = 2;
  const out = [];
  for (let k = 0; k <= 240; k += 1) {
    const hz = 10 * Math.pow(10, k / 60);
    const x = hz / f0 - f0 / hz;
    const mag = 1 / Math.hypot(1, q * x);
    out.push({ hz, mag, db: 20 * Math.log10(mag), phase_deg: -Math.atan(q * x) * (180 / Math.PI) });
  }
  return out;
}

test('bodeSummary computes low-pass and band-pass -3 dB crossings by log interpolation', () => {
  const lp = bodeSummary(rcPoints());
  assert.ok(Math.abs(lp.dc_gain - 1) < 1e-3);
  assert.ok(Math.abs(lp.passband_db) < 1e-3);
  assert.equal(lp.low_3db_hz, null);
  assert.ok(lp.high_3db_hz !== null && Math.abs(lp.high_3db_hz / RC_FC - 1) < 0.001);
  assert.ok(lp.bandwidth_3db_hz !== null && Math.abs(lp.bandwidth_3db_hz / RC_FC - 1) < 0.001);

  const bp = bodeSummary(bandpassPoints());
  assert.ok(Math.abs(bp.peak_hz / 1000 - 1) < 0.02);
  assert.ok(bp.low_3db_hz !== null && bp.high_3db_hz !== null);
  assert.ok(Math.abs(bp.bandwidth_3db_hz / 500 - 1) < 0.02);
});

test('bodeSummary handles empty, zero-magnitude, and unsorted points honestly', () => {
  const empty = bodeSummary([]);
  assert.equal(empty.passband_gain, null);
  assert.equal(empty.high_3db_hz, null);

  const zero = bodeSummary([{ hz: 10, mag: 0, db: null, phase_deg: 0 }]);
  assert.equal(zero.passband_gain, 0);
  assert.equal(zero.passband_db, null);
  assert.equal(zero.low_3db_hz, null);
  assert.equal(zero.high_3db_hz, null);

  const pts = rcPoints();
  const rev = bodeSummary([...pts].reverse());
  assert.ok(Math.abs(rev.high_3db_hz / RC_FC - 1) < 0.001);
});

test('runBode calls engine.spice_ac and falls back honestly on older WASM', async () => {
  const missing = await runBode({}, 'V1 in 0 AC 1\nR1 in out 1k\n', 'out', { kind: 'dec', start_hz: 10, stop_hz: 1000, points: 10 });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /spice_ac/i);

  const nullEngine = await runBode(null, 'V1 in 0 AC 1\n', 'out', [100]);
  assert.equal(nullEngine.ok, false);
  assert.match(nullEngine.reason, /spice_ac/i);

  const badSweep = await runBode({ spice_ac: () => '{}' }, 'V1 in 0 AC 1\n', 'out', { kind: 'dec', start_hz: 100, stop_hz: 10, points: 10 });
  assert.equal(badSweep.ok, false);
  assert.match(badSweep.reason, /start|stop|sweep/i);

  let seen;
  const pts = rcPoints(1, 10_000, 40);
  const engine = {
    spice_ac(netlist, node, freqsJson) {
      seen = { netlist, node, freqs: JSON.parse(freqsJson) };
      return JSON.stringify({ command: 'ac', node, points: pts });
    },
  };
  const sweep = { kind: 'dec', start_hz: 1, stop_hz: 10_000, points: 40 };
  const res = await runBode(engine, 'V1 in 0 AC 1\nR1 in out 1k\nC1 out 0 1u\n', 'out', sweep);
  assert.equal(res.ok, true);
  assert.equal(res.node, 'out');
  assert.deepEqual(seen.freqs, sweep);
  assert.ok(Math.abs(res.summary.high_3db_hz / RC_FC - 1) < 0.002);

  const throwing = await runBode({ spice_ac: () => { throw new Error('the circuit has no node \'nope\''); } }, 'R1 a 0 1k\n', 'nope', [50]);
  assert.equal(throwing.ok, false);
  assert.match(throwing.reason, /no node/i);
});

test('bodeSvg renders escaped dual magnitude/phase log-axis SVG with -3 dB marker and no scripts', () => {
  const pts = rcPoints();
  const summary = bodeSummary(pts);
  const svg = bodeSvg(pts, { title: '<script>alert("x&y")</script>', summary });
  assert.match(svg, /^<svg\b/);
  assert.match(svg, /<\/svg>$/);
  assert.match(svg, /role="img"/);
  assert.doesNotMatch(svg, /<script/i);
  assert.match(svg, /&lt;script&gt;alert\(&quot;x&amp;y&quot;\)&lt;\/script&gt;/);
  assert.match(svg, /dB/);
  assert.match(svg, /deg/);
  assert.match(svg, /-3 dB/);
  assert.match(svg, /100 Hz/);
  assert.match(svg, /1 kHz/);
  assert.doesNotMatch(svg, /\bNaN\b/);

  // Log axis spacing check: 10 Hz -> 100 Hz -> 1 kHz decade lines must be equally spaced.
  const decadeXs = [...svg.matchAll(/data-decade="(\d+)" x1="([\d.]+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.ok(decadeXs.length >= 4, `expected decade gridlines, got ${decadeXs.length}`);
  const step0 = decadeXs[1][1] - decadeXs[0][1];
  const step1 = decadeXs[2][1] - decadeXs[1][1];
  assert.ok(Math.abs(step0 - step1) < 0.2, `expected log-spaced decades, got ${step0} vs ${step1}`);

  const emptySvg = bodeSvg([], { title: '<b>empty</b>' });
  assert.match(emptySvg, /No AC points/i);
  assert.doesNotMatch(emptySvg, /<b>/);
  assert.doesNotMatch(emptySvg, /\bNaN\b/);
});
